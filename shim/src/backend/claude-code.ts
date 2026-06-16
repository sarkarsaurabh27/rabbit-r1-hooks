import { spawn } from "node:child_process";
import type { AgentBackend, AgentChunk, AgentContext, AgentRequest, AgentResult } from "./types.js";

// M2: drive the locally-installed Claude Code CLI (`claude`) in headless,
// streaming mode. This is the laptop-native path — it reuses the CLI's own
// auth (Claude subscription), so no ANTHROPIC_API_KEY is required.
//
// Wire format (confirmed against claude 2.x):
//   claude -p "<prompt>" --output-format stream-json --include-partial-messages --verbose
// emits newline-delimited JSON. The bits we care about:
//   {type:"stream_event", event:{type:"content_block_delta",
//                                delta:{type:"text_delta", text:"…"}}}   ← stream text
//   {type:"result", subtype:"success", is_error:false, result:"<final>"} ← terminal
//   {type:"system", subtype:"init", model:"…"}                           ← model id
// thinking_delta blocks are intentionally ignored so chain-of-thought never
// reaches the TTS/render path.
interface ClaudeCodeConfig {
  /** Model id. Only passed to the CLI when passModel is true (CLI model ids
   *  differ from API ids, so we default to the CLI's own default). */
  model?: string;
  effort?: string; // reserved; the CLI has no direct effort flag yet
  /** Path/name of the CLI binary. Default "claude". */
  cliPath?: string;
  /** Pass --model to the CLI. Default false (use the CLI's configured default). */
  passModel?: boolean;
  /** e.g. "default" | "plan" | "acceptEdits" | "bypassPermissions". Omitted by default. */
  permissionMode?: string;
  /** Extra raw CLI args appended verbatim (escape hatch). */
  extraArgs?: string[];
}

export class ClaudeCodeBackend implements AgentBackend {
  readonly kind = "claude-code";
  private readonly cc: ClaudeCodeConfig;

  constructor(cfg: Record<string, unknown>) {
    this.cc = (cfg ?? {}) as ClaudeCodeConfig;
  }

  async health(): Promise<{ ok: boolean; detail?: string }> {
    const bin = this.cc.cliPath ?? "claude";
    return new Promise((resolve) => {
      const child = spawn(bin, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.on("error", (e) => resolve({ ok: false, detail: `cannot exec ${bin}: ${e.message}` }));
      child.on("close", (code) =>
        resolve(code === 0 ? { ok: true, detail: out.trim() } : { ok: false, detail: `exit ${code}` }),
      );
    });
  }

  async run(
    req: AgentRequest,
    ctx: AgentContext,
    emit: (chunk: AgentChunk) => void,
    signal: AbortSignal,
  ): Promise<AgentResult> {
    const bin = this.cc.cliPath ?? "claude";
    const args = [
      "-p",
      req.prompt,
      "--output-format",
      "stream-json",
      "--include-partial-messages",
      "--verbose",
    ];
    const model = req.model ?? this.cc.model;
    if (this.cc.passModel && model) args.push("--model", model);
    if (this.cc.permissionMode) args.push("--permission-mode", this.cc.permissionMode);
    if (this.cc.extraArgs?.length) args.push(...this.cc.extraArgs);

    ctx.log(`claude-code: spawning ${bin} -p <prompt> (stream-json)`);

    return await new Promise<AgentResult>((resolve, reject) => {
      const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });

      let finalText = "";
      let streamed = "";
      let stderr = "";
      let resolvedModel = model;
      let errored: string | undefined;
      let buf = "";

      const onAbort = () => {
        try {
          child.kill("SIGTERM");
        } catch {
          /* already gone */
        }
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort);

      const handle = (obj: Record<string, any>) => {
        switch (obj.type) {
          case "stream_event": {
            const ev = obj.event;
            if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta") {
              const t: string = ev.delta.text ?? "";
              if (t) {
                streamed += t;
                emit({ type: "text-delta", delta: t });
              }
            }
            break;
          }
          case "assistant": {
            // Fallback source of text if partial deltas weren't emitted.
            if (!streamed && Array.isArray(obj.message?.content)) {
              const text = obj.message.content
                .filter((b: any) => b?.type === "text")
                .map((b: any) => b.text)
                .join("");
              if (text) finalText ||= text;
            }
            break;
          }
          case "system": {
            if (obj.subtype === "init" && typeof obj.model === "string") resolvedModel = obj.model;
            break;
          }
          case "result": {
            if (typeof obj.result === "string") finalText = obj.result;
            if (obj.is_error) errored = typeof obj.result === "string" ? obj.result : obj.subtype;
            break;
          }
        }
      };

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let obj: Record<string, any>;
          try {
            obj = JSON.parse(line);
          } catch {
            continue; // non-JSON noise (shouldn't happen with stream-json)
          }
          handle(obj);
        }
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (d: string) => (stderr += d));

      child.on("error", (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(new Error(`failed to spawn ${bin}: ${e.message}`));
      });

      child.on("close", (code) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          resolve({ finalMessage: finalText || streamed, model: resolvedModel });
          return;
        }
        const finalMessage = finalText || streamed;
        if (errored && !finalMessage) {
          reject(new Error(`claude reported error: ${errored}`));
          return;
        }
        if (code !== 0 && !finalMessage) {
          reject(new Error(`claude exited ${code}: ${stderr.slice(0, 500) || "no output"}`));
          return;
        }
        // If nothing streamed (e.g. older CLI without partials), emit once so
        // the R1 still renders the answer.
        if (!streamed && finalMessage) emit({ type: "text-delta", delta: finalMessage });
        ctx.log(`claude-code: done (${finalMessage.length} chars)`);
        resolve({ finalMessage, model: resolvedModel });
      });
    });
  }
}
