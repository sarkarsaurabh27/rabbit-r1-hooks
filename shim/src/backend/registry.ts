import type { ShimConfig } from "../types.js";
import type { AgentBackend } from "./types.js";
import { EchoBackend } from "./echo.js";
import { ClaudeCodeBackend } from "./claude-code.js";
import { CodexBackend } from "./codex.js";

// Pick the backend named by config.backend.kind. Add new backends (ollama,
// custom) here — each just implements AgentBackend.
export function createBackend(cfg: ShimConfig): AgentBackend {
  const kind = cfg.backend.kind;
  switch (kind) {
    case "echo":
      return new EchoBackend();
    case "claude-code":
      return new ClaudeCodeBackend(cfg.backend.claudeCode ?? {});
    case "codex":
      return new CodexBackend(cfg.backend.codex ?? {});
    default:
      throw new Error(
        `Unknown backend.kind "${kind}". Valid: echo, claude-code, codex (add ollama/custom in registry.ts).`,
      );
  }
}
