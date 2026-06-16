# rabbit-r1-hooks

Drive a **Rabbit R1** with **Claude Code**, **Codex**, or any local agent — instead of
the stock cloud assistant.

The R1 is a thin WebSocket client that speaks the documented `clawdbot-gateway`
(OpenClaw) protocol. This repo gives you two ways to take that over:

1. **`shim/`** — a WebSocket server that *impersonates* an OpenClaw gateway and
   routes each spoken turn to a pluggable backend (`claude-code`, `codex`, `echo`,
   or your own). You don't modify the R1; you just give it a gateway that answers
   with whatever agent you want. **This is the main project.**
2. **`scripts/`** — `r1-openclaw.sh` plus notes for connecting the R1 to a *real*
   OpenClaw gateway, including the one firmware gotcha that breaks the official
   flow (see below).

```
R1 ──ws──▶ shim (impersonates clawdbot-gateway)
              ├─ chat.send  ─────────────▶ AgentBackend.run(prompt) ──▶ local CLI
              │                              ├─ claude-code  (Claude Code CLI)
              │                              ├─ codex        (OpenAI Codex CLI)
              │                              └─ echo         (smoke test)
              └─ streams back `chat` events the R1 renders
```

No API keys live in this repo — the `claude-code` and `codex` backends drive the
**locally installed CLIs** and reuse their existing auth (Claude / ChatGPT login).

---

## Quick start (shim → Claude Code)

```bash
cd shim
npm install
cp shim.config.example.json shim.config.json
#   edit shim.config.json:
#   - token : openssl rand -hex 32   (any secret; the QR carries it)
#   - qr.ips: your machine's LAN IP  (e.g. 192.168.1.50)
#   - backend.kind: "claude-code"    (or "codex")
npm run start            # starts the gateway, writes/opens shim-qr.png
```

On the R1: **swipe left → "click to scan" → scan `shim-qr.png`**. Speak a sentence;
the reply streams back from your local agent.

Test the whole path **without the device** first:

```bash
npm run start:claude                      # loopback server, claude-code backend
npm run client -- "What is 2 + 2?"        # simulates the R1 and runs one turn
```

See [`shim/README.md`](shim/README.md) for architecture and the protocol details.

---

## Backends

| `backend.kind` | Drives | Auth | Notes |
|----------------|--------|------|-------|
| `claude-code`  | local `claude` CLI (`claude -p --output-format stream-json`) | Claude subscription via the CLI | Default. Streams token deltas. |
| `codex`        | local `codex` CLI (`codex exec --json`) | ChatGPT login / API key via the CLI | Set `backend.codex.model` to one your account allows. |
| `echo`         | nothing — repeats your prompt | none | Smoke-test the pair→stream→render path. |

Add your own by implementing `AgentBackend` and registering it in
`shim/src/backend/registry.ts`.

---

## The firmware gotcha (if you use the real OpenClaw gateway)

Current OpenClaw **floors its gateway at WebSocket protocol v4**, but shipped R1
firmware speaks **only v3** — so a current gateway rejects the R1 at the handshake
("gateway unreachable", `protocol mismatch … expected=4`). The shim avoids this by
negotiating **down to v3**. If you instead want the real gateway, pin OpenClaw to
its last v3 release (`2026.5.7`). Full write-up + fix:
[`scripts/README.md`](scripts/README.md).

---

## Repo layout

```
shim/      the gateway-impersonating WebSocket server + backends   (main project)
scripts/   r1-openclaw.sh and the OpenClaw v3/v4 downgrade notes
```

## Status

Working: pairing handshake (v3/v4 negotiation), `chat.send` routing, streamed
`chat` render events, and the `claude-code` / `codex` / `echo` backends — all
verified against a real R1. The wire format (`chat` event + `message` payload)
was reverse-engineered from the OpenClaw gateway and confirmed on-device.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Saurabh Sarkar

> **Authorization note:** this software impersonates a gateway endpoint by design.
> Only point it at hardware you own and gateways you're authorized to use. Use is
> at your own risk.
