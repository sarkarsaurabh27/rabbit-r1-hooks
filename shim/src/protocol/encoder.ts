import type { EventFrame, WireConfig } from "../types.js";
import { event } from "./frames.js";

// WireEncoder turns backend output into the events a real R1 renders.
//
// Format CONFIRMED from the OpenClaw gateway source (chat-*.js / server-chat-*.js):
// the gateway broadcasts an event named `wire.assistantEvent` (default "chat")
// carrying a nested run payload:
//
//   delta : { runId, sessionKey, seq, state:"delta",
//             message:{ role:"assistant", content:[{type:"text", text}], timestamp } }
//   final : { runId, sessionKey, seq, state:"final", message:{…same shape…} }
//   error : { runId, sessionKey, seq, state:"error", errorMessage }
//
// `text` in a delta is the CUMULATIVE assistant text so far (the R1 replaces its
// bubble with it), so we accumulate here and emit the running total.
export class WireEncoder {
  private seq = 0;
  private cumulative = "";

  constructor(
    private readonly wire: WireConfig,
    private readonly protocolVersion: number,
    private readonly runId: string,
    private readonly sessionKey: string,
  ) {}

  private get name(): string {
    return this.wire.assistantEvent || "chat";
  }

  private chat(state: string, extra: Record<string, unknown>): EventFrame {
    return event(
      this.name,
      { runId: this.runId, sessionKey: this.sessionKey, seq: this.seq, state, ...extra },
      this.seq++,
    );
  }

  private assistantMessage(text: string) {
    return { role: "assistant", content: [{ type: "text", text }], timestamp: Date.now() };
  }

  /** A streamed delta. `deltaText` is incremental; we emit the cumulative total. */
  delta(deltaText: string, replace = false): EventFrame {
    if (replace) this.cumulative = deltaText;
    else this.cumulative += deltaText;
    return this.chat("delta", { message: this.assistantMessage(this.cumulative) });
  }

  /** Terminal event carrying the final assistant message. */
  final(message: string): EventFrame {
    this.cumulative = message;
    return this.chat("final", { message: this.assistantMessage(message) });
  }

  error(code: string, message: string): EventFrame {
    return this.chat("error", { errorMessage: message, code });
  }
}
