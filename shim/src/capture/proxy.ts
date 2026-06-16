import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { WebSocketServer, WebSocket } from "ws";

// M0 capture proxy: sits between the R1 and a REAL OpenClaw gateway and logs
// every frame verbatim to JSONL. This is how you resolve the [U] unknowns
// (which inbound path the R1 uses, the exact response event + payload keys, the
// negotiated protocol version, the verbatim connect frame).
//
// Usage: r1-shim capture <listenPort> <upstreamWsUrl> [outFile]
//   1. Run a real gateway (scripts/r1-openclaw.sh) — note its ws://IP:18789.
//   2. r1-shim capture 19000 ws://127.0.0.1:18789 captures/trace.jsonl
//   3. Point the QR's ips/port at THIS proxy, scan, speak one sentence.
//   4. Read captures/trace.jsonl — the inbound method after hello-ok and the
//      outbound event the R1 renders are your ground truth.
export function startCaptureProxy(listenPort: number, upstreamUrl: string, outFile: string): void {
  mkdirSync(dirname(outFile), { recursive: true });
  const logLine = (dir: "r1->gw" | "gw->r1", raw: string) => {
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* keep raw */
    }
    appendFileSync(outFile, JSON.stringify({ ts: Date.now(), dir, frame: parsed }) + "\n");
    const f = parsed as { type?: string; method?: string; event?: string };
    console.log(`${dir}  ${f.type ?? "?"}  ${f.method ?? f.event ?? ""}`);
  };

  const wss = new WebSocketServer({ port: listenPort });
  console.log(`capture proxy: ws://0.0.0.0:${listenPort}  ->  ${upstreamUrl}`);
  console.log(`logging to ${outFile}\n`);

  wss.on("connection", (client) => {
    const upstream = new WebSocket(upstreamUrl);
    const pending: string[] = [];

    client.on("message", (d) => {
      const raw = d.toString();
      logLine("r1->gw", raw);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(raw);
      else pending.push(raw);
    });
    upstream.on("open", () => {
      for (const m of pending) upstream.send(m);
      pending.length = 0;
    });
    upstream.on("message", (d) => {
      const raw = d.toString();
      logLine("gw->r1", raw);
      if (client.readyState === WebSocket.OPEN) client.send(raw);
    });

    const closeBoth = () => {
      if (client.readyState === WebSocket.OPEN) client.close();
      if (upstream.readyState === WebSocket.OPEN) upstream.close();
    };
    client.on("close", closeBoth);
    upstream.on("close", closeBoth);
    client.on("error", closeBoth);
    upstream.on("error", (e) => {
      console.error("upstream error:", (e as Error).message);
      closeBoth();
    });
  });
}
