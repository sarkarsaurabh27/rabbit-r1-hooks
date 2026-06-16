// The clean internal seam between the shim's protocol layer and "the thing that
// answers". Backends NEVER see WS frames, tokens, nonces, pairing, or seq —
// that keeps all protocol forgery isolated so a capture-driven re-map of the
// wire format never touches backend code.

export interface AgentRequest {
  /** The user's utterance (transcribed text), normalized from `agent`/`sessions.send`. */
  prompt: string;
  messages?: { role: "user" | "assistant" | "system"; content: string }[];
  model?: string;
  sessionKey?: string;
  locale?: string;
  /** Present only on the Talk/PCM firmware path. */
  audio?: { pcm: Buffer; sampleRate: number };
}

export type AgentChunk =
  | { type: "text-delta"; delta: string; replace?: boolean }
  | { type: "tool"; phase: "start" | "update" | "end"; name: string; data?: unknown }
  | { type: "audio"; pcm: Buffer; sampleRate: number }
  | { type: "error"; message: string };

export interface AgentResult {
  finalMessage: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  model?: string;
}

export interface AgentContext {
  connId: string;
  deviceId: string;
  sessionKey?: string;
  protocolVersion: number;
  log: (msg: string, meta?: unknown) => void;
}

export interface AgentBackend {
  readonly kind: string;
  init?(): Promise<void>;
  /**
   * Run one user turn. Stream incremental output via `emit`; return the final
   * message. `signal` fires on cancelTurn / request timeout / WS close.
   */
  run(
    req: AgentRequest,
    ctx: AgentContext,
    emit: (chunk: AgentChunk) => void,
    signal: AbortSignal,
  ): Promise<AgentResult>;
  health?(): Promise<{ ok: boolean; detail?: string }>;
  close?(): Promise<void>;
}

export type BackendFactory = (cfg: Record<string, unknown>) => AgentBackend;
