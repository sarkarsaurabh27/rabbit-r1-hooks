import type { AgentBackend, AgentChunk, AgentContext, AgentRequest, AgentResult } from "./types.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// M1 smoke-test backend: streams the user's prompt back word-by-word so you can
// verify the full pair -> stream -> render path against a real R1 before any
// real agent is wired in.
export class EchoBackend implements AgentBackend {
  readonly kind = "echo";

  async run(
    req: AgentRequest,
    ctx: AgentContext,
    emit: (chunk: AgentChunk) => void,
    signal: AbortSignal,
  ): Promise<AgentResult> {
    const reply = `You said: ${req.prompt}`;
    const words = reply.split(" ");
    let acc = "";
    for (let i = 0; i < words.length; i++) {
      if (signal.aborted) break;
      const piece = (i === 0 ? "" : " ") + words[i];
      acc += piece;
      emit({ type: "text-delta", delta: piece });
      await sleep(60);
    }
    ctx.log(`echo replied (${reply.length} chars)`);
    return { finalMessage: acc, model: "echo" };
  }
}
