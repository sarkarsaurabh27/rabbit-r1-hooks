import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ShimConfig } from "./types.js";

const REQUIRED_TOP = ["token", "listen", "qr", "protocol", "pairing", "wire", "backend"] as const;

export function loadConfig(path: string): ShimConfig {
  const abs = resolve(path);
  let raw: string;
  try {
    raw = readFileSync(abs, "utf8");
  } catch {
    throw new Error(
      `Config not found at ${abs}. Copy shim.config.example.json to shim.config.json and edit it.`,
    );
  }
  const cfg = JSON.parse(raw) as ShimConfig;

  for (const key of REQUIRED_TOP) {
    if (!(key in cfg)) throw new Error(`Config is missing required key: "${key}"`);
  }
  if (!cfg.token || cfg.token.startsWith("REPLACE_WITH")) {
    throw new Error("Config `token` is unset. Generate one: openssl rand -hex 32");
  }
  if (!Array.isArray(cfg.protocol.supported) || cfg.protocol.supported.length === 0) {
    throw new Error("Config `protocol.supported` must be a non-empty array, e.g. [3, 4]");
  }
  return cfg;
}
