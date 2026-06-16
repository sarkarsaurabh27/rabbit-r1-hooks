# Contributing

Thanks for your interest in improving rabbit-r1-hooks!

## Development

All code lives in [`shim/`](shim/).

```bash
cd shim
npm install
npm run typecheck        # tsc --noEmit — keep this green
npm run start:claude     # loopback server with the claude-code backend
npm run client -- "hi"   # simulate the R1 and run one turn (no device needed)
```

The `client` subcommand impersonates the R1 over the same WebSocket protocol, so
you can develop and verify end-to-end without hardware.

## Adding a backend

1. Implement `AgentBackend` (see `src/backend/types.ts`) in `src/backend/<name>.ts`.
   Stream output via `emit({ type: "text-delta", delta })` and return the final
   message. Model your file on `src/backend/codex.ts`.
2. Register it in `src/backend/registry.ts`.
3. Add its config shape to `ShimConfig.backend` in `src/types.ts` and document it
   in `shim.config.example.json`.

## Guidelines

- Keep `npm run typecheck` passing; match the surrounding code style.
- Backends must never touch WS frames, tokens, or pairing — that seam is
  deliberate (see `src/backend/types.ts`).
- Never commit a real `shim.config.json`, QR PNGs, or `.shim-state/` — they carry
  pairing tokens. `.gitignore` already covers them.
- The wire format (`wire.*` in config, the `chat` event shape) is the R1's
  contract — change it only with an on-device or capture-backed reason.

## Reporting issues

Include your OS, Node version, `claude`/`codex` CLI versions, the `backend.kind`,
and the relevant `R1→`/`[backend]` lines from the shim log.
