import { spawn } from "node:child_process";
import type { AgentBackend, AgentChunk, AgentContext, AgentRequest, AgentResult } from "./types.js";

// Drive the OpenAI Codex CLI (`codex exec --json`) in headless, streaming mode.
// Reuses the CLI's own auth (ChatGPT login or API key), like the claude-code
// backend reuses the Claude CLI's.
//
// Event protocol (codex exec --json emits JSONL, each line `{id, msg:{type,…}}`):
//   {msg:{type:"task_started"}}
//   {msg:{type:"agent_message_delta", delta:"…"}}        ← streaming text
//   {msg:{type:"agent_message", message:"…"}}            ← full assistant message
//   {msg:{type:"task_complete", last_agent_message:"…"}} ← terminal
//   {msg:{type:"error" | "stream_error", message:"…"}}   ← failure
// reasoning / exec_command_* events are intentionally ignored.
interface CodexConfig {
  /** Path/name of the CLI binary. Default "codex". */
  cliPath?: string;
  /** Model id (-m). Note: ChatGPT-plan accounts only allow certain models. */
  model?: string;
  /** Sandbox policy. Default "read-only" (safe for a Q&A assistant). */
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  /** Working root (-C). Defaults to the shim's cwd. */
  cwd?: string;
  /** Extra raw CLI args appended verbatim. */
  extraArgs?: string[];
}

export class CodexBackend implements AgentBackend {
  readonly kind = "codex";
  private readonly cx: CodexConfig;

  constructor(cfg: Record<string, unknown>) {
    this.cx = (cfg ?? {}) as CodexConfig;
  }

  async health(): Promise<{ ok: boolean; detail?: string }> {
    const bin = this.cx.cliPath ?? "codex";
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
    const bin = this.cx.cliPath ?? "codex";
    const args = ["exec", "--json", "--skip-git-repo-check", "-s", this.cx.sandbox ?? "read-only"];
    const model = req.model ?? this.cx.model;
    if (model) args.push("-m", model);
    if (this.cx.cwd) args.push("-C", this.cx.cwd);
    if (this.cx.extraArgs?.length) args.push(...this.cx.extraArgs);
    args.push(req.prompt);

    ctx.log(`codex: spawning ${bin} exec --json${model ? ` -m ${model}` : ""}`);

    return await new Promise<AgentResult>((resolve, reject) => {
      const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });

      let finalText = "";
      let streamed = "";
      let stderr = "";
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

      const handle = (line: Record<string, any>) => {
        const msg = line.msg;
        if (!msg || typeof msg.type !== "string") return;
        switch (msg.type) {
          case "agent_message_delta": {
            const t: string = msg.delta ?? "";
            if (t) {
              streamed += t;
              emit({ type: "text-delta", delta: t });
            }
            break;
          }
          case "agent_message": {
            // Full assistant message — keep as the authoritative final text.
            if (typeof msg.message === "string") finalText = msg.message;
            break;
          }
          case "task_complete": {
            if (typeof msg.last_agent_message === "string" && msg.last_agent_message) {
              finalText = msg.last_agent_message;
            }
            break;
          }
          case "error":
          case "stream_error": {
            // stream_error retries; only the terminal "error" is fatal.
            if (msg.type === "error") errored = msg.message ?? "codex error";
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
            continue;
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
          resolve({ finalMessage: finalText || streamed, model });
          return;
        }
        const finalMessage = finalText || streamed;
        if (errored && !finalMessage) {
          reject(new Error(`codex error: ${errored}`));
          return;
        }
        if (code !== 0 && !finalMessage) {
          reject(new Error(`codex exited ${code}: ${(errored ?? stderr).slice(0, 500) || "no output"}`));
          return;
        }
        if (!streamed && finalMessage) emit({ type: "text-delta", delta: finalMessage });
        ctx.log(`codex: done (${finalMessage.length} chars)`);
        resolve({ finalMessage, model });
      });
    });
  }
}
