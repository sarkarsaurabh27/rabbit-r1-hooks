import QRCode from "qrcode";
import type { ShimConfig } from "./types.js";

// Max ~2900 bytes for QR v40-L (mirrors scripts/r1-openclaw.sh's guard).
const QR_MAX_BYTES = 2900;

export interface GatewayQrPayload {
  type: "clawdbot-gateway";
  version: 1;
  ips: string[];
  port: number;
  token: string;
  protocol: "ws" | "wss";
}

export function buildQrPayload(cfg: ShimConfig): GatewayQrPayload {
  return {
    type: "clawdbot-gateway",
    version: 1,
    ips: cfg.qr.ips,
    port: cfg.qr.port,
    token: cfg.token,
    protocol: cfg.qr.protocol,
  };
}

export async function emitQr(cfg: ShimConfig, pngPath?: string): Promise<void> {
  const payload = buildQrPayload(cfg);
  const json = JSON.stringify(payload);
  if (Buffer.byteLength(json, "utf8") > QR_MAX_BYTES) {
    throw new Error(
      `QR payload is ${Buffer.byteLength(json, "utf8")} bytes (> ${QR_MAX_BYTES}). Token likely corrupt — regenerate: openssl rand -hex 32`,
    );
  }
  console.log("\nScan this with your R1 (swipe left > click to scan):\n");
  console.log(await QRCode.toString(json, { type: "terminal", small: true }));
  console.log(`payload: ${json}\n`);
  if (pngPath) {
    await QRCode.toFile(pngPath, json);
    console.log(`saved PNG: ${pngPath}`);
  }
}
