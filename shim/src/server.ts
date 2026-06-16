import http from "node:http";
import { WebSocketServer } from "ws";
import type { ShimConfig } from "./types.js";
import { createBackend } from "./backend/registry.js";
import { DeviceTokenStore } from "./protocol/pairing.js";
import { Connection } from "./connection.js";

// Plain `ws` server. For remote, terminate TLS UPSTREAM (Tailscale Serve /
// Cloudflare Tunnel) and keep this loopback — never gate the WS upgrade with
// HTTP auth (the token rides in the connect frame; auth-on-upgrade = Pinata 401).
export async function startServer(cfg: ShimConfig): Promise<void> {
  const backend = createBackend(cfg);
  if (backend.init) await backend.init();
  const devices = new DeviceTokenStore(cfg.pairing.deviceTokenStore);

  const httpServer = http.createServer((_req, res) => {
    res.writeHead(426);
    res.end("Upgrade Required: this endpoint speaks the clawdbot-gateway WS protocol.");
  });
  const wss = new WebSocketServer({ server: httpServer });

  wss.on("connection", (ws) => {
    new Connection(ws, cfg, backend, devices);
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(cfg.listen.port, cfg.listen.host, resolve);
  });
  console.log(
    `r1-shim listening ws://${cfg.listen.host}:${cfg.listen.port}  backend=${backend.kind}  protocols=[${cfg.protocol.supported.join(", ")}]`,
  );
}
