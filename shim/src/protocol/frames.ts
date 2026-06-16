import type { Frame, ReqFrame, ResFrame, EventFrame, ErrorShape } from "../types.js";

// 64 KiB cap on pre-handshake frames. [C]
export const PRE_HANDSHAKE_MAX_BYTES = 64 * 1024;

export function decodeFrame(data: Buffer | ArrayBuffer | Buffer[], maxBytes: number): Frame {
  const text = Array.isArray(data)
    ? Buffer.concat(data).toString("utf8")
    : Buffer.from(data as ArrayBuffer).toString("utf8");
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`frame exceeds max payload (${maxBytes} bytes)`);
  }
  const obj = JSON.parse(text) as unknown;
  if (!obj || typeof obj !== "object" || !("type" in obj)) {
    throw new Error("frame missing `type` discriminator");
  }
  const t = (obj as { type: unknown }).type;
  if (t !== "req" && t !== "res" && t !== "event") {
    throw new Error(`unknown frame type: ${String(t)}`);
  }
  return obj as Frame;
}

export function encodeFrame(frame: Frame): string {
  return JSON.stringify(frame);
}

export function isReq(f: Frame): f is ReqFrame {
  return f.type === "req";
}
export function isRes(f: Frame): f is ResFrame {
  return f.type === "res";
}
export function isEvent(f: Frame): f is EventFrame {
  return f.type === "event";
}

export function res(id: string, payload: unknown): ResFrame {
  return { type: "res", id, ok: true, payload };
}

export function resError(id: string, error: ErrorShape): ResFrame {
  return { type: "res", id, ok: false, error };
}

export function event(name: string, payload: unknown, seq?: number): EventFrame {
  const f: EventFrame = { type: "event", event: name, payload };
  if (seq !== undefined) f.seq = seq;
  return f;
}
