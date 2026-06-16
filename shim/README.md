# r1-agent-shim

A WebSocket server that **impersonates an OpenClaw (`clawdbot-gateway`) gateway** so a
Rabbit R1 can drive **Claude Code / Codex / any agent** instead of OpenClaw.

You don't hack the R1. The R1 is a dumb WS client speaking a documented JSON
protocol. This shim speaks that protocol and routes each user turn to a pluggable
`AgentBackend`.

```
R1 ──wss:443 (TLS via Tailscale/Cloudflare)──▶ [tunnel] ──ws:127.0.0.1:18789──▶
   SHIM:  challenge → connect(auth) → hello-ok → tick/heartbeat → route turn
          └── config-driven event encoder (the [U] wire format) ──┐
                                                                   ▼
                                          AgentBackend.run(req, ctx, emit, signal)
                                          ├─ echo (M1 smoke test)
                                          ├─ claude-code (M2, stub)
                                          └─ codex / ollama / custom (M4)
```

## Status: working on-device

What works (verified against a real R1): pairing handshake with **protocol-down
negotiation** (v3/v4), inline deviceToken mint, tick/heartbeat liveness, the
R1's real **`chat.send` → `chat` event** turn cycle, streamed rendering, QR emit,
the **M0 capture proxy**, a laptop **`client`** that simulates the R1, and three
backends: **`claude-code`** (local Claude Code CLI), **`codex`** (local OpenAI
Codex CLI), and **`echo`**.

Resolved unknowns:
- `src/backend/claude-code.ts` / `codex.ts` — implemented; they drive the local
  CLIs (`claude -p` / `codex exec --json`) and reuse the CLI's own auth.
- `wire.*` — the render contract is **confirmed**: the R1 sends `chat.send`
  (`{message}`) and renders a `chat` event with a nested
  `{ state, message:{ role, content:[{type:"text",text}] } }` payload. Still
  config-driven, so you can adjust without recompiling.

Not yet done: the Talk/PCM audio path (`talk.*`) and a TTS return stream (M3).

## Why these design choices (from the reverse-engineering pass)

- **Negotiate protocol DOWN, never floor at v4.** A shipped R1 was seen speaking
  v3; a v4-only server would reject the very device it serves.
- **Pairing is synchronous and free.** The "~175 ms pairing window" only ever
  applied to an out-of-process CLI approving against a *real* gateway. The shim
  *is* the gateway — it mints the deviceToken inline in `hello-ok`.
- **Token rides in the `connect` frame, never an HTTP header.** Any tunnel that
  auth-gates the WS upgrade returns 401 before the gateway sees the token (the
  Pinata failure). Tailscale Serve / plain `cloudflared` forward it un-gated.

## Quick start

```bash
cd shim
npm install
cp shim.config.example.json shim.config.json
# set token (must match the QR) and qr.ips to your machine's LAN IP:
#   openssl rand -hex 32
npm run start            # starts the WS server + prints the pairing QR
```

Then on the R1: swipe left → "click to scan" → scan the QR. With the `echo`
backend it repeats whatever you say — that proves the full pair→stream→render
path before any real agent is wired in.

## M0 — resolve the unknowns (do this first for real use)

The one thing that can't be derived from docs: the exact response event the R1
renders and which inbound path it uses. Capture it against a real gateway:

```bash
# 1. Stand up a real OpenClaw gateway (repo root):
bash ../scripts/r1-openclaw.sh        # note its ws://IP:18789

# 2. Put this proxy in the middle:
npm run capture -- 19000 ws://127.0.0.1:18789 captures/trace.jsonl

# 3. Point the gateway's QR ips/port at the proxy (port 19000), scan, speak once.
# 4. Read captures/trace.jsonl:
#    - the inbound `req` method right after hello-ok  -> set router path
#    - the outbound `event` the R1 renders + its keys -> set wire.* in config
#    - the negotiated `protocol` in hello-ok          -> confirm v3 vs v4
```

## Roadmap

| Milestone | Scope |
|-----------|-------|
| **M0** | Capture real frames (feasibility gate) — `capture` proxy ✅ |
| **M1** | Echo shim that pairs + streams ✅ (this scaffold) |
| **M2** | Claude Code backend (Managed Agents / Messages API) |
| **M3** | TTS (`talk.event`) + tool stream + cancel/timeout |
| **M4** | Codex / Ollama / custom backends + registry |
| **M5** | Secure remote deploy (Tailscale, sandboxed agent, audit log, kill switch) |

## Layout

```
src/
  index.ts            CLI: start | qr | capture
  config.ts           load/validate shim.config.json
  server.ts           ws server (plain ws; TLS terminates upstream)
  connection.ts       per-conn FSM: challenge→connect→hello-ok + liveness
  router.ts           inbound method → AgentBackend; deltas → events; sentence buffer
  qr.ts               build + render the clawdbot-gateway QR payload
  protocol/
    frames.ts         req/res/event codec + helpers
    encoder.ts        config-driven outbound wire encoder (the [U] knobs)
    pairing.ts        deviceId → deviceToken store
  backend/
    types.ts          AgentBackend / AgentRequest / AgentChunk / AgentResult
    registry.ts       pick backend by config.backend.kind
    echo.ts           M1 smoke-test backend
    claude-code.ts    M2 stub with the integration sketch
  capture/proxy.ts    M0 logging WS proxy
```

> Authorization note: only point this at hardware you own and gateways you're
> authorized to use. It impersonates a gateway endpoint by design.
