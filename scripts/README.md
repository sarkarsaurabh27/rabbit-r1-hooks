# Connecting a Rabbit R1 to OpenClaw (the part the blog leaves out)

This documents how to actually get a **Rabbit R1 paired to a local OpenClaw
gateway** — including the one gotcha that the official guide doesn't mention and
that will otherwise stop you cold: a **WebSocket protocol-version mismatch**
between current OpenClaw and shipped R1 firmware.

Official blog (original context):
<https://www.rabbit.tech/blog/connect-your-r1-to-openclaw>

`r1-openclaw.sh` in this folder is the same script the blog's `curl … | bash`
one-liner runs. You can run it directly instead of piping a remote script into
your shell.

---

## TL;DR

```bash
# 1. Pin OpenClaw to the last release that speaks the R1's protocol (v3)
npm install -g openclaw@2026.5.7

# 2. Keep it from drifting back to a v4 build
openclaw config set update.checkOnStart false
openclaw config set update.auto.enabled false

# 3. Configure the gateway + print the pairing QR
bash scripts/r1-openclaw.sh

# 4. On the R1: swipe left → "click to scan" → scan the QR (opens as a PNG)
#    Pairing is auto-approved by the script's wait loop.
```

---

## The gotcha: protocol v3 vs v4

The R1 and the OpenClaw gateway speak a versioned WebSocket protocol and must
agree on a version at connect time. Current OpenClaw **floors the gateway at
protocol v4**, but shipped R1 firmware speaks **only v3**, so the gateway hangs
up on the very device it's meant to serve.

Symptom in the gateway log (and "gateway unreachable" on the R1):

```
[ws] protocol mismatch  client=Rabbit R1 node v20260416.0  min=3 max=3  expected=4 probeMin=4
[ws] closed before connect  reason=bye
```

Key point: the R1 **does** reach the gateway over the network — this is *not* a
firewall, IP, or Wi-Fi problem. It's rejected one step later, at the handshake.

The floor is **hard-coded in the gateway binary**, not a config value
(`expectedProtocol: 4`, `minimumProbeProtocol: 4`), so no flag or setting on a
v4 build will accept a v3 R1.

### Version boundary (verified against the published npm tarballs)

| OpenClaw version | Released   | Gateway protocol |
|------------------|------------|------------------|
| … `2026.5.7`     | 2026-05-07 | **v3** ✅ works with R1 |
| `2026.5.12` …    | 2026-05-14 | v4 ❌ rejects v3 R1 |

`2026.5.7` is the **last release that speaks v3**. R1 firmware `v20260416.0`
(Apr 16 2026) predates the v4 bump, which is why it only offers v3.

> When Rabbit ships R1 firmware that speaks v4, this downgrade becomes
> unnecessary — go back to the latest OpenClaw (`npm install -g openclaw@latest`).

---

## Prerequisites

- An **OpenClaw gateway already set up** on this computer, with a model/agent
  provider configured (so the R1 has something to talk to). See openclaw.ai.
- **Node.js + npm** (OpenClaw is an npm global package).
- R1 on the **same Wi-Fi/LAN** as this computer.
- R1 updated to the latest software.
- Home network only — the script binds the gateway to `0.0.0.0`. Don't run it on
  a host with a publicly routable IP.

---

## Step-by-step

### 1. Pin OpenClaw to the last v3 release

```bash
# (optional) back up your config first — a downgrade reads it as "written by a newer version"
cp -a ~/.openclaw ~/.openclaw.bak

npm install -g openclaw@2026.5.7
openclaw --version            # -> OpenClaw 2026.5.7
```

Confirm the build actually speaks v3:

```bash
grep -rhoE "expectedProtocol: ?[0-9]+" "$(npm root -g)/openclaw/dist" | sort -u
# -> expectedProtocol:3
```

### 2. Pin updates off

So a background check or auto-update doesn't pull you back onto a v4 build:

```bash
openclaw config set update.checkOnStart false
openclaw config set update.auto.enabled false
```

### 3. Run the setup script

```bash
bash scripts/r1-openclaw.sh
```

It will:
1. Bind the gateway to the LAN (`0.0.0.0`) and enable **token auth** (answer the
   prompts with `y`; it generates a fresh token if the existing one is redacted).
2. Restart the (v3) gateway and print a **QR code**, also saved/opened as
   `scripts/gateway-connection.png`.
3. Print the LAN URL (`ws://<your-ip>:18789`) and the token.
4. Wait up to 5 minutes for the R1 and **auto-approve** its pairing request.

> If the QR renders blank in your terminal, scan the **PNG** it saves/opens
> instead — that one is reliable.

### 4. Pair on the R1

On the R1: **swipe left** from the home screen → **"click to scan"** → scan the
QR. With a v3 gateway the handshake now succeeds and the script auto-approves the
device.

---

## Verify it worked

```bash
openclaw devices list
```

You should see `Rabbit R1` under **Paired**, with role `operator` and the R1's
LAN IP, e.g.:

```
Paired
  Rabbit R1   operator   operator.write   192.168.1.99
```

A clean handshake in the gateway log looks like `ready` / pairing-approved —
**not** the `protocol mismatch … closed before connect` from above.

---

## Using it

Once paired there are **no further setup steps** — the R1 acts as an OpenClaw
*operator* node. Talk to the R1 and your turns are routed to whatever
agent/model your OpenClaw gateway is configured to use. Configuring that agent is
ordinary OpenClaw setup, independent of the R1.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| R1 says **"gateway unreachable"**, log shows `protocol mismatch … expected=4` | You're on a v4 OpenClaw. Downgrade to `2026.5.7` (above). |
| R1 can't reach the host at all (no log line appears) | Network, not protocol. Same Wi-Fi? Router AP/client isolation? Full-tunnel VPN blocking LAN? Test from a phone on the same Wi-Fi: open `http://<host-ip>:18789/`. A response = network OK; a timeout = isolation. |
| Gateway not listening on the LAN | `openclaw config get gateway.bind` should be `lan`; confirm `lsof -nP -iTCP:18789 -sTCP:LISTEN` shows `*:18789`. macOS firewall must permit `node` inbound. |
| QR code is blank in the terminal | Scan the saved PNG (`scripts/gateway-connection.png`) instead. |
| `config was last written by a newer OpenClaw` warning | Harmless after a downgrade. To silence it cleanly, restore a v3-era config or re-run setup. |
| `plugin not installed: codex` warning | Leftover config entry from a newer OpenClaw. Harmless; remove the `plugins.entries.codex` config entry if you want it gone. |

---

## Reverting to the latest OpenClaw

```bash
npm install -g openclaw@latest
```

Note: this re-breaks the R1 connection until Rabbit ships v4-capable R1 firmware.
```
```
