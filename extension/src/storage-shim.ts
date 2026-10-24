/**
 * An in-memory `localStorage` for the engine page (597av).
 *
 * The engine reuses the app's own signaling line and pair-room mesh
 * (`src/app/lib/signaling-mux.ts`, `device-sync-mesh.ts`), so the extension
 * speaks exactly the protocol the own devices speak. Those modules use
 * `localStorage`, and take the device identity from here (`heldIdentity`,
 * through `stand-ins/haus-identity.ts`, 3724). Here that store is only memory: the
 * extension's private key is put in while unlocked and gone when the engine
 * stops (lock, browser closed). Nothing lands on disk unsealed.
 *
 * Imported FIRST by the engine, before any app module reads the store.
 */

import type { UserIdentity } from "@/app/auth/identity";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number { return this.map.size; }
  clear(): void { this.map.clear(); }
  getItem(key: string): string | null { return this.map.has(key) ? this.map.get(key)! : null; }
  key(i: number): string | null { return [...this.map.keys()][i] ?? null; }
  removeItem(key: string): void { this.map.delete(key); }
  setItem(key: string, value: string): void { this.map.set(key, String(value)); }
}

export const memoryStorage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: memoryStorage, configurable: true });

const IDENTITY_KEY = "aregoland_identity";

/** The extension's device identity in the shape the app's modules read. */
export function holdIdentity(device: { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }): void {
  memoryStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId: device.deviceId,
    displayName: "",
    publicKeyJwk: device.publicKeyJwk,
    privateKeyJwk: device.privateKeyJwk,
    createdAt: new Date(0).toISOString(),
  }));
}

/**
 * The identity `holdIdentity` put in, or null while locked — what the app's
 * modules get as the own identity in the extension (`stand-ins/haus-identity.ts`).
 */
export function heldIdentity(): UserIdentity | null {
  const raw = memoryStorage.getItem(IDENTITY_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserIdentity;
  } catch {
    return null;
  }
}

export function dropEverything(): void {
  memoryStorage.clear();
}
