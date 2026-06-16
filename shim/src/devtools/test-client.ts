import { WebSocket } from "ws";
import type { WireConfig } from "../types.js";

// A laptop-only WS client that impersonates the R1 against our own shim, so the
// full pair -> turn -> stream path can be exercised without the device:
//   challenge -> connect(auth, vMin/vMax) -> hello-ok -> agent(prompt) -> render events
// It speaks the same frames the shim's connection.ts/router.ts expect, and
// renders the assistant stream using the SAME wire.* keys the encoder emits.
export interface TestClientOpts {
  url: string;
  token: string;
  prompt: string;
  minProtocol: number;
  maxProtocol: number;
  wire: WireConfig;
  deviceId?: string;
  timeoutMs?: number;
}

const err = (...a: unknown[]) => console.error("[client]", ...a);

export async function runTestClient(o: TestClientOpts): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(o.url, { maxPayload: 64 * 1024 * 1024 });
    let lastCumulative = "";
    let n = 0;
    const nextId = () => `c${++n}`;
    const send = (f: unknown) => ws.send(JSON.stringify(f));

    const timeout = setTimeout(() => {
      err(`timeout after ${o.timeoutMs ?? 120000}ms`);
      ws.close();
      reject(new Error("test-client timeout"));
    }, o.timeoutMs ?? 120000);

    const finish = (code: number) => {
      clearTimeout(timeout);
      ws.close();
      if (code === 0) resolve();
      else reject(new Error(`test-client failed (code ${code})`));
    };

    ws.on("open", () => err(`connected ${o.url}`));
    ws.on("error", (e) => {
      err("ws error:", (e as Error).message);
      clearTimeout(timeout);
      reject(e as Error);
    });

    ws.on("message", (data: Buffer) => {
      let f: Record<string, any>;
      try {
        f = JSON.parse(data.toString("utf8"));
      } catch {
        return;
      }

      // 1) gateway speaks first: challenge -> we send connect
      if (f.type === "event" && f.event === "connect.challenge") {
        err(`challenge (nonce=${String(f.payload?.nonce).slice(0, 8)}) → connect v${o.minProtocol}-${o.maxProtocol}`);
        send({
          type: "req",
          id: nextId(),
          method: "connect",
          params: {
            minProtocol: o.minProtocol,
            maxProtocol: o.maxProtocol,
            client: { id: o.deviceId ?? "test-r1", version: "test-client", platform: "laptop", mode: "node" },
            device: { id: o.deviceId ?? "test-r1" },
            auth: { token: o.token },
            locale: "en-US",
          },
        });
        return;
      }

      // 2) hello-ok -> send the user turn
      if (f.type === "res" && f.payload?.type === "hello-ok") {
        err(`hello-ok: protocol v${f.payload.protocol}, server ${f.payload.server?.version}`);
        err(`prompt: ${JSON.stringify(o.prompt)}`);
        err("──────── assistant stream ────────");
        send({ type: "req", id: nextId(), method: "agent", params: { prompt: o.prompt } });
        return;
      }

      // connect/auth failure
      if (f.type === "res" && f.ok === false) {
        err("error res:", JSON.stringify(f.error));
        finish(1);
        return;
      }

      if (f.type !== "event") return;

      // 3) the R1 render event ("chat"): nested run payload with state + message.
      if (f.event === o.wire.assistantEvent) {
        const state = f.payload?.state;
        const text = String(f.payload?.message?.content?.[0]?.text ?? "");
        if (state === "delta") {
          const delta = text.startsWith(lastCumulative) ? text.slice(lastCumulative.length) : text;
          lastCumulative = text;
          process.stdout.write(delta);
        } else if (state === "final") {
          if (text.startsWith(lastCumulative)) process.stdout.write(text.slice(lastCumulative.length));
          process.stdout.write("\n");
          err("──────── final ────────");
          err(text || lastCumulative);
          finish(0);
        } else if (state === "error") {
          process.stdout.write("\n");
          err("backend error:", f.payload?.errorMessage ?? f.payload?.code);
          finish(1);
        }
        return;
      }
      // tick/heartbeat: ignored
    });
  });
}
