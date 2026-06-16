import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Persistent deviceId -> deviceToken store.
//
// The shim IS the gateway, so pairing is synchronous: we mint a deviceToken
// inline in the same `hello-ok` turn. There is NO ~175ms race here — that race
// only existed for an out-of-process CLI approving against a real gateway.
export class DeviceTokenStore {
  private map = new Map<string, string>(); // deviceId -> deviceToken

  constructor(private readonly path: string) {
    try {
      const obj = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
      for (const [k, v] of Object.entries(obj)) this.map.set(k, v);
    } catch {
      // no store yet — start empty
    }
  }

  /** Returns an existing token for the device, or mints + persists a new one. */
  ensure(deviceId: string): string {
    const existing = this.map.get(deviceId);
    if (existing) return existing;
    const token = randomBytes(32).toString("hex");
    this.map.set(deviceId, token);
    this.flush();
    return token;
  }

  /** True if `token` is the known token for `deviceId` (reconnect fast-path). */
  validate(deviceId: string, token: string): boolean {
    return this.map.get(deviceId) === token;
  }

  private flush(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const obj: Record<string, string> = {};
    for (const [k, v] of this.map) obj[k] = v;
    writeFileSync(this.path, JSON.stringify(obj, null, 2));
  }
}
