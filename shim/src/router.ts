import { randomUUID } from "node:crypto";
import type { Frame, ReqFrame, ShimConfig } from "./types.js";
import type { AgentBackend, AgentChunk, AgentRequest } from "./backend/types.js";
import { isReq, res, resError } from "./protocol/frames.js";
import { WireEncoder } from "./protocol/encoder.js";

// Maps inbound R1 requests to AgentBackend turns and backend output back to the
// R1's assistant-stream events.
//
// [U] Which inbound method the firmware actually uses after the user speaks
// (text `agent`/`sessions.send` vs the Talk PCM path) is unconfirmed until M0.
// We REACT to whatever arrives — the shim never initiates a turn.
export class Router {
  private turns = new Map<string, AbortController>();

  constructor(
    private readonly cfg: ShimConfig,
    private readonly backend: AgentBackend,
    private readonly protocolVersion: number,
    private readonly deviceId: string,
    private readonly connId: string,
    private readonly send: (f: Frame) => void,
  ) {}

  dispatch(frame: Frame): void {
    if (!isReq(frame)) return; // res/events from the R1 are acks/telemetry for now
    const req = frame;
    switch (req.method) {
      case "chat.send": // the method a real R1 actually sends (text in `message`)
      case "agent":
      case "sessions.send":
        this.runTurn(req);
        break;
      case "chat.abort": {
        // Cancel the in-flight turn for this session, if any.
        for (const ac of this.turns.values()) ac.abort();
        this.turns.clear();
        this.send(res(req.id, { ok: true }));
        break;
      }
      case "chat.subscribe":
      case "chat.history":
        // R1 subscribes / asks for history — ack with an empty set; renders come as events.
        this.send(res(req.id, { ok: true, messages: [] }));
        break;
      case "talk.session.create":
      case "talk.session.appendAudio":
      case "talk.session.startTurn":
      case "talk.session.endTurn":
        // [U] Talk/PCM path — needs STT + capture before implementing. Ack for now.
        this.send(res(req.id, { ok: true }));
        break;
      case "node.invoke.result":
        this.send(res(req.id, { ok: true }));
        break;
      default:
        // Be permissive: unknown methods get a benign ok so the R1 doesn't stall.
        this.send(res(req.id, { ok: true, note: `unhandled method ${req.method}` }));
    }
  }

  private runTurn(req: ReqFrame): void {
    const params = (req.params ?? {}) as {
      prompt?: string;
      text?: string;
      message?: string; // chat.send carries the utterance here
      messages?: AgentRequest["messages"];
      model?: string;
      sessionKey?: string;
      locale?: string;
    };
    const prompt = params.prompt ?? params.text ?? params.message ?? "";
    if (!prompt) {
      this.send(resError(req.id, { code: "INVALID_REQUEST", message: "no prompt/text/message in params" }));
      return;
    }

    const sessionKey = params.sessionKey ?? "main";
    const runId = randomUUID();

    // Ack the request immediately, then stream the answer as `chat` events. [C — the load-bearing pair]
    this.send(res(req.id, { ok: true, runId }));

    const ac = new AbortController();
    this.turns.set(req.id, ac);

    const encoder = new WireEncoder(this.cfg.wire, this.protocolVersion, runId, sessionKey);
    const buffer = new SentenceBuffer();
    const emit = (chunk: AgentChunk) => {
      if (chunk.type === "text-delta") {
        // Sentence-buffer so a future TTS stage gets speakable chunks. [L]
        for (const piece of buffer.push(chunk.delta)) this.send(encoder.delta(piece));
      } else if (chunk.type === "error") {
        this.send(encoder.error("BACKEND_ERROR", chunk.message));
      }
      // tool/audio chunks: wire up in M3 (tool stream / talk.event TTS).
    };

    const req2: AgentRequest = {
      prompt,
      messages: params.messages,
      model: params.model,
      sessionKey: params.sessionKey,
      locale: params.locale,
    };

    this.backend
      .run(
        req2,
        {
          connId: this.connId,
          deviceId: this.deviceId,
          sessionKey: params.sessionKey,
          protocolVersion: this.protocolVersion,
          log: (m, meta) => console.log(`[backend] ${m}`, meta ?? ""),
        },
        emit,
        ac.signal,
      )
      .then((result) => {
        for (const piece of buffer.flush()) this.send(encoder.delta(piece));
        this.send(encoder.final(result.finalMessage));
      })
      .catch((e: unknown) => {
        this.send(encoder.error("BACKEND_ERROR", (e as Error).message));
      })
      .finally(() => this.turns.delete(req.id));
  }

  abortAll(): void {
    for (const ac of this.turns.values()) ac.abort();
    this.turns.clear();
  }
}

// Accumulates deltas and flushes on sentence/clause boundaries.
class SentenceBuffer {
  private buf = "";
  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    let m: RegExpExecArray | null;
    const re = /[^.!?…\n]*[.!?…\n]+\s*/g;
    let lastIndex = 0;
    while ((m = re.exec(this.buf)) !== null) {
      out.push(m[0]);
      lastIndex = re.lastIndex;
    }
    if (lastIndex > 0) this.buf = this.buf.slice(lastIndex);
    return out;
  }
  flush(): string[] {
    if (!this.buf) return [];
    const out = [this.buf];
    this.buf = "";
    return out;
  }
}
