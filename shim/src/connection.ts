import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import type { ConnectParams, Frame, ReqFrame, ShimConfig } from "./types.js";
import type { AgentBackend } from "./backend/types.js";
import {
  decodeFrame,
  encodeFrame,
  event,
  isReq,
  PRE_HANDSHAKE_MAX_BYTES,
  res,
  resError,
} from "./protocol/frames.js";
import { DeviceTokenStore } from "./protocol/pairing.js";
import { Router } from "./router.js";

type State = "challenge" | "await-connect" | "ready" | "closed";

const log = (connId: string, msg: string, meta?: unknown) =>
  console.log(`[conn ${connId.slice(0, 8)}] ${msg}`, meta ?? "");

// Negotiate DOWN to the highest version both sides support — do NOT floor at 4.
// A shipped R1 was observed declaring minProtocol:3; flooring would reject it.
function negotiateProtocol(supported: number[], p: ConnectParams): number | null {
  const min = p.minProtocol ?? Math.min(...supported);
  const max = p.maxProtocol ?? Math.max(...supported);
  const candidates = supported.filter((v) => v >= min && v <= max).sort((a, b) => b - a);
  return candidates[0] ?? null;
}

export class Connection {
  readonly connId = randomUUID();
  private state: State = "challenge";
  private nonce = randomUUID();
  private tick?: NodeJS.Timeout;
  private router?: Router;

  constructor(
    private readonly ws: WebSocket,
    private readonly cfg: ShimConfig,
    private readonly backend: AgentBackend,
    private readonly devices: DeviceTokenStore,
  ) {
    ws.on("message", (data) => this.onMessage(data as Buffer));
    ws.on("close", () => this.onClose());
    ws.on("error", (e) => log(this.connId, "ws error", e));
    // Gateway speaks first: emit the connect.challenge event. [C]
    this.send(event("connect.challenge", { nonce: this.nonce, ts: Date.now() }));
  }

  private send(frame: Frame): void {
    this.ws.send(encodeFrame(frame));
  }

  private onMessage(data: Buffer): void {
    let frame: Frame;
    try {
      const max = this.state === "ready" ? this.cfg.protocol.maxPayload : PRE_HANDSHAKE_MAX_BYTES;
      frame = decodeFrame(data, max);
    } catch (e) {
      log(this.connId, "bad frame", (e as Error).message);
      return;
    }

    if (this.state === "await-connect" || this.state === "challenge") {
      if (isReq(frame) && frame.method === "connect") {
        this.handleConnect(frame);
      } else {
        log(this.connId, "expected `connect` first; ignoring", frame.type);
      }
      return;
    }

    if (this.state === "ready") {
      // Live frame logging so you can SEE exactly what the R1 sends after pairing.
      // This is how we learn the real inbound method/params (the [U] unknown).
      if (isReq(frame)) {
        log(this.connId, `R1→ req method=${frame.method}`, JSON.stringify(frame.params ?? {}).slice(0, 400));
      } else if (frame.type === "event") {
        log(this.connId, `R1→ event ${frame.event}`, JSON.stringify(frame.payload ?? {}).slice(0, 200));
      } else if (frame.type === "res") {
        log(this.connId, `R1→ res id=${frame.id} ok=${frame.ok}`);
      }
      this.router?.dispatch(frame);
    }
  }

  private handleConnect(req: ReqFrame): void {
    const params = (req.params ?? {}) as ConnectParams;

    // Auth: token rides in the connect frame at params.auth.token (NOT a header). [C]
    const tok = params.auth?.token;
    const deviceToken = params.auth?.deviceToken;
    const deviceId = params.device?.id ?? params.client?.id ?? "unknown-device";

    const tokenOk = tok === this.cfg.token;
    const reconnectOk = !!deviceToken && this.devices.validate(deviceId, deviceToken);
    if (!tokenOk && !reconnectOk) {
      this.send(
        resError(req.id, {
          code: "NOT_LINKED",
          message: "auth token missing or mismatched",
          details: { code: "AUTH_TOKEN_MISMATCH" },
        }),
      );
      return;
    }

    const protocol = negotiateProtocol(this.cfg.protocol.supported, params);
    if (protocol === null) {
      this.send(
        resError(req.id, {
          code: "INVALID_REQUEST",
          message: "no common protocol version",
          details: {
            code: "PROTOCOL_MISMATCH",
            supported: this.cfg.protocol.supported,
            requested: { min: params.minProtocol, max: params.maxProtocol },
          },
        }),
      );
      return;
    }

    // Pairing is synchronous: mint (or reuse) the deviceToken inline. [C/L]
    const issuedDeviceToken = this.cfg.pairing.autoApprove
      ? this.devices.ensure(deviceId)
      : (deviceToken ?? "");

    this.send(
      res(req.id, {
        type: "hello-ok",
        protocol,
        server: { version: "r1-shim/0.1.0", connId: this.connId },
        features: {
          methods: ["agent", "sessions.send", "agent.wait", "talk.session.create"],
          events: [this.cfg.wire.assistantEvent, this.cfg.wire.lifecycleEvent, "tick", "heartbeat"],
        },
        snapshot: {},
        auth: { role: "node", scopes: [], deviceToken: issuedDeviceToken, issuedAtMs: Date.now() },
        policy: {
          maxPayload: this.cfg.protocol.maxPayload,
          maxBufferedBytes: this.cfg.protocol.maxBufferedBytes,
          tickIntervalMs: this.cfg.protocol.tickIntervalMs,
        },
      }),
    );

    this.state = "ready";
    this.router = new Router(this.cfg, this.backend, protocol, deviceId, this.connId, (f) =>
      this.send(f),
    );
    this.startLiveness();
    log(this.connId, `ready: protocol v${protocol}, device ${deviceId}`);
  }

  // Emit tick/heartbeat so the R1 (which closes on gateway silence) stays alive.
  // We deliberately do NOT close the R1 for its own silence — an idle-but-healthy
  // session should survive. [C on direction]
  private startLiveness(): void {
    const ms = this.cfg.protocol.tickIntervalMs;
    this.tick = setInterval(() => {
      this.send(event("tick", { ts: Date.now() }));
      this.send(event("heartbeat", {}));
    }, ms);
  }

  private onClose(): void {
    this.state = "closed";
    if (this.tick) clearInterval(this.tick);
    this.router?.abortAll();
    log(this.connId, "closed");
  }
}
