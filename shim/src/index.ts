#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { startServer } from "./server.js";
import { emitQr } from "./qr.js";
import { startCaptureProxy } from "./capture/proxy.js";
import { runTestClient } from "./devtools/test-client.js";

function getFlag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

// Flags that consume the following token as their value — so positional args
// (e.g. the client prompt) aren't confused with a flag's value.
const VALUE_FLAGS = new Set(["--config", "--url", "--protocol", "--png"]);

function getPositionals(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (VALUE_FLAGS.has(a)) {
      i++; // skip this flag's value
      continue;
    }
    if (a.startsWith("--")) continue; // boolean flag
    out.push(a);
  }
  return out;
}

const USAGE = `r1-shim — impersonate an OpenClaw gateway so an R1 can drive any agent

Usage:
  r1-shim start   [--config shim.config.json]            start the shim WS server + print QR
  r1-shim qr      [--config shim.config.json] [--png f]  print the pairing QR only
  r1-shim client  "<prompt>" [--config f] [--url ws://…] [--protocol 3]
                                                         laptop test: simulate the R1 and run one turn
  r1-shim capture <listenPort> <upstreamWsUrl> [outFile] M0: log frames R1<->real gateway

Examples:
  r1-shim start --config shim.config.json
  r1-shim client "What is 2+2?" --config shim.config.claude.json
  r1-shim capture 19000 ws://127.0.0.1:18789 captures/trace.jsonl
`;

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);

  switch (cmd) {
    case "start": {
      const cfg = loadConfig(getFlag(args, "--config") ?? "shim.config.json");
      await startServer(cfg);
      // Save a scannable PNG by default (override path with --png, disable with --no-png).
      const png = args.includes("--no-png") ? undefined : (getFlag(args, "--png") ?? "shim-qr.png");
      await emitQr(cfg, png);
      break;
    }
    case "qr": {
      const cfg = loadConfig(getFlag(args, "--config") ?? "shim.config.json");
      await emitQr(cfg, getFlag(args, "--png"));
      break;
    }
    case "client": {
      const cfg = loadConfig(getFlag(args, "--config") ?? "shim.config.json");
      const prompt =
        getPositionals(args)[0] ?? "Hello from the laptop test client. Reply in one short sentence.";
      const host = cfg.listen.host === "0.0.0.0" ? "127.0.0.1" : cfg.listen.host;
      const url = getFlag(args, "--url") ?? `ws://${host}:${cfg.listen.port}`;
      const proto = Number(getFlag(args, "--protocol") ?? 3); // default: simulate a v3 R1
      await runTestClient({
        url,
        token: cfg.token,
        prompt,
        minProtocol: proto,
        maxProtocol: proto,
        wire: cfg.wire,
      });
      break;
    }
    case "capture": {
      const [portStr, upstream, outFile] = args;
      if (!portStr || !upstream) {
        console.error("capture needs <listenPort> <upstreamWsUrl> [outFile]");
        process.exit(1);
      }
      startCaptureProxy(Number(portStr), upstream, outFile ?? "captures/trace.jsonl");
      break;
    }
    default:
      console.log(USAGE);
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((e: unknown) => {
  console.error("error:", (e as Error).message);
  process.exit(1);
});
