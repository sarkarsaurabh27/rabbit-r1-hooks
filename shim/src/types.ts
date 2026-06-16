// Shared protocol + config types for the R1 agent shim.
//
// Confidence markers from the reverse-engineered spec are noted inline:
//   [C] confirmed in OpenClaw source/docs, [L] likely, [U] unknown until M0 capture.

// ---------------------------------------------------------------------------
// Wire frames — the clawdbot-gateway WebSocket protocol (JSON text frames).
// GatewayFrame = Union<Req, Res, Event> discriminated by `type`. [C]
// ---------------------------------------------------------------------------

export interface ErrorShape {
  code: string;
  message: string;
  details?: unknown;
  retryable?: boolean;
  retryAfterMs?: number;
}

export interface ReqFrame {
  type: "req";
  id: string;
  method: string;
  params?: unknown;
}

export interface ResFrame {
  type: "res";
  id: string;
  ok: boolean;
  payload?: unknown;
  error?: ErrorShape;
}

export interface EventFrame {
  type: "event";
  event: string;
  payload?: unknown;
  seq?: number;
  stateVersion?: unknown;
}

export type Frame = ReqFrame | ResFrame | EventFrame;

// The R1's `connect` request params (a subset we care about). [C on shape, U on exact values the R1 sends]
export interface ConnectParams {
  minProtocol?: number;
  maxProtocol?: number;
  client?: { id?: string; version?: string; platform?: string; mode?: string };
  role?: string;
  scopes?: string[];
  caps?: string[];
  auth?: {
    token?: string;
    deviceToken?: string;
    bootstrapToken?: string;
    password?: string;
  };
  device?: {
    id?: string;
    publicKey?: string;
    signature?: string;
    signedAt?: number;
    nonce?: string;
  };
  locale?: string;
  userAgent?: string;
}

// ---------------------------------------------------------------------------
// Config (loaded from shim.config.json — see shim.config.example.json)
// ---------------------------------------------------------------------------

export interface WireConfig {
  assistantEvent: string;
  streamKey: string;
  streamValue: string;
  deltaKey: string;
  messageKey: string;
  replaceKey: string;
  lifecycleEvent: string;
  lifecycleFinalKey: string;
}

export interface ShimConfig {
  token: string;
  listen: { host: string; port: number };
  qr: { ips: string[]; port: number; protocol: "ws" | "wss" };
  protocol: {
    supported: number[];
    tickIntervalMs: number;
    maxPayload: number;
    maxBufferedBytes: number;
  };
  pairing: { autoApprove: boolean; deviceTokenStore: string };
  wire: WireConfig;
  backend: {
    kind: string;
    claudeCode?: { model?: string; effort?: string; cliPath?: string; passModel?: boolean };
    codex?: {
      cliPath?: string;
      model?: string;
      sandbox?: "read-only" | "workspace-write" | "danger-full-access";
      cwd?: string;
    };
    [k: string]: unknown;
  };
}
