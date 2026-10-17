/**
 * The extension's sealed store (597au, `13 Passwords Module.md` 13.9).
 *
 * Everything the extension knows — its device key, the vault copy, the vault
 * channel, the own devices' ids — lies in `chrome.storage.local` sealed with
 * one random data key. The data key itself lies only wrapped:
 *
 * * with a key from the PIN (PBKDF2-SHA-256, 600 000 rounds, own salt) — the
 *   PIN has at least 6 digits (Aras 597as F3 = A);
 * * optionally also with a key from Windows Hello / Touch ID (WebAuthn PRF,
 *   `quick-unlock.ts`) — never instead of the PIN.
 *
 * Unlocked, the data key sits in `chrome.storage.session` only: memory the
 * browser drops when it closes, so closing the browser locks. After
 * {@link AUTO_LOCK_MS} without use it locks by itself; a wrong PIN costs what
 * it costs at the app's own lock (`src/app/auth/app-lock.ts`): 5 free tries,
 * then 30 s doubling up to 15 min.
 *
 * Before pairing there is no PIN yet, and the extension already needs its
 * device key (it shows its QR, opens the parcel from the phone). That key lies
 * in the clear until the PIN is set — then it is sealed like the rest and the
 * clear copy is gone. Nothing of the vault ever lies unsealed.
 *
 * Pure apart from the two stores it is given ({@link KV}) — the smoke drives it
 * in node (`tests/extension-sealed-store.smoke.mjs`).
 */

export interface KV {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export const PIN_MIN_DIGITS = 6;
export const PIN_ROUNDS = 600_000;
export const AUTO_LOCK_MS = 15 * 60_000;
export const FREE_ATTEMPTS = 5;
const BASE_WAIT_MS = 30_000;
const MAX_WAIT_MS = 15 * 60_000;

const K_CLEAR_DEVICE = "device_clear";
const K_SEALED = "sealed";
const K_PIN_WRAP = "pin_wrap";
const K_QUICK_WRAP = "quick_wrap";
const K_FAILURES = "pin_failures";
const S_DATA_KEY = "data_key";
const S_UNTIL = "unlocked_until";

/** The extension's own device identity — software ECDSA P-256, made here. */
export interface DeviceKey {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}

/** What lies sealed. Parts b–d of 597r fill the optional fields. */
export interface SealedState {
  device: DeviceKey;
  channel?: string;
  peers?: string[];
  /** The newest vault snapshot as received (`VaultSnapshot` of vault-material.ts). */
  snapshot?: unknown;
  pairedAt?: number;
}

export type LockState = "unpaired" | "locked" | "unlocked";

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function unb64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function aes(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function seal(raw: Uint8Array, plain: Uint8Array): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aes(raw), plain as BufferSource));
  return `${b64(iv)}.${b64(ct)}`;
}
async function open(raw: Uint8Array, blob: string): Promise<Uint8Array | null> {
  const [iv, ct] = blob.split(".");
  if (!iv || !ct) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) as BufferSource }, await aes(raw), unb64(ct) as BufferSource));
  } catch {
    return null;
  }
}

async function pinKey(pin: string, salt: Uint8Array, rounds: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", enc.encode(pin), { name: "PBKDF2" }, false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: salt as BufferSource, iterations: rounds, hash: "SHA-256" }, base, 256));
}

/** The key Windows Hello / Touch ID stands for: HKDF over the PRF output. */
export async function quickKey(prfOutput: Uint8Array): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", prfOutput as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode("aregoland-extension-quick"), info: enc.encode("v1") }, base, 256));
}

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_MIN_DIGITS},}$`).test(pin);
}

/** Make the device key (ECDSA P-256) and its id — the same fingerprint the app computes. */
export async function makeDeviceKey(deriveId: (jwk: JsonWebKey) => Promise<string>): Promise<DeviceKey> {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { deviceId: await deriveId(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

export type UnlockResult = { ok: true } | { ok: false; reason: "wrong_pin" | "wait" | "no_pin"; waitMs?: number };

export class SealedStore {
  constructor(
    private readonly local: KV,
    private readonly session: KV,
    private readonly now: () => number = () => Date.now(),
    private readonly rounds: number = PIN_ROUNDS,
  ) {}

  async lockState(): Promise<LockState> {
    if (!(await this.local.get(K_PIN_WRAP))) return "unpaired";
    return (await this.dataKey()) ? "unlocked" : "locked";
  }

  /** The device key before the PIN exists (pairing) — made on first ask. */
  async clearDeviceKey(deriveId: (jwk: JsonWebKey) => Promise<string>): Promise<DeviceKey> {
    const stored = (await this.local.get(K_CLEAR_DEVICE)) as DeviceKey | undefined;
    if (stored?.deviceId) return stored;
    const made = await makeDeviceKey(deriveId);
    await this.local.set(K_CLEAR_DEVICE, made);
    return made;
  }

  /**
   * Set the PIN once pairing has gone through: seals `state` (which carries the
   * device key) and drops the clear copy. Unlocks at the same time.
   */
  async setPin(pin: string, state: SealedState): Promise<void> {
    if (!isValidPin(pin)) throw new Error("pin_too_short");
    const dataKey = crypto.getRandomValues(new Uint8Array(32));
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const wrap = await seal(await pinKey(pin, salt, this.rounds), dataKey);
    await this.local.set(K_SEALED, await seal(dataKey, enc.encode(JSON.stringify(state))));
    await this.local.set(K_PIN_WRAP, { salt: b64(salt), rounds: this.rounds, wrap });
    await this.local.remove(K_QUICK_WRAP);
    await this.local.remove(K_CLEAR_DEVICE);
    await this.local.remove(K_FAILURES);
    await this.hold(dataKey);
  }

  /** How long before the next PIN try (ms); 0 = now. */
  async waitMs(): Promise<number> {
    const f = (await this.local.get(K_FAILURES)) as { count: number; until: number } | undefined;
    return f ? Math.min(MAX_WAIT_MS, Math.max(0, f.until - this.now())) : 0;
  }

  async unlock(pin: string): Promise<UnlockResult> {
    const wrap = (await this.local.get(K_PIN_WRAP)) as { salt: string; rounds: number; wrap: string } | undefined;
    if (!wrap) return { ok: false, reason: "no_pin" };
    const wait = await this.waitMs();
    if (wait > 0) return { ok: false, reason: "wait", waitMs: wait };
    const dataKey = await open(await pinKey(pin, unb64(wrap.salt), wrap.rounds), wrap.wrap);
    if (!dataKey) {
      const f = ((await this.local.get(K_FAILURES)) as { count: number } | undefined) ?? { count: 0 };
      const count = f.count + 1;
      const over = count - FREE_ATTEMPTS;
      const waitNow = over > 0 ? Math.min(MAX_WAIT_MS, BASE_WAIT_MS * 2 ** (over - 1)) : 0;
      await this.local.set(K_FAILURES, { count, until: waitNow ? this.now() + waitNow : 0 });
      return waitNow ? { ok: false, reason: "wait", waitMs: waitNow } : { ok: false, reason: "wrong_pin" };
    }
    await this.local.remove(K_FAILURES);
    await this.hold(dataKey);
    return { ok: true };
  }

  /** Windows Hello / Touch ID: wrap the data key also with the PRF key (while unlocked). */
  async enableQuick(prfOutput: Uint8Array, credentialId: string): Promise<boolean> {
    const dataKey = await this.dataKey();
    if (!dataKey) return false;
    await this.local.set(K_QUICK_WRAP, { credentialId, wrap: await seal(await quickKey(prfOutput), dataKey) });
    return true;
  }

  async quickCredential(): Promise<string | null> {
    const q = (await this.local.get(K_QUICK_WRAP)) as { credentialId: string } | undefined;
    return q?.credentialId ?? null;
  }

  async disableQuick(): Promise<void> {
    await this.local.remove(K_QUICK_WRAP);
  }

  async unlockQuick(prfOutput: Uint8Array): Promise<boolean> {
    const q = (await this.local.get(K_QUICK_WRAP)) as { wrap: string } | undefined;
    if (!q) return false;
    const dataKey = await open(await quickKey(prfOutput), q.wrap);
    if (!dataKey) return false;
    await this.hold(dataKey);
    return true;
  }

  async lock(): Promise<void> {
    await this.session.remove(S_DATA_KEY);
    await this.session.remove(S_UNTIL);
  }

  /** Each use pushes the auto lock back. */
  async touch(): Promise<void> {
    if (await this.dataKey()) await this.session.set(S_UNTIL, this.now() + AUTO_LOCK_MS);
  }

  async read(): Promise<SealedState | null> {
    const key = await this.dataKey();
    const blob = (await this.local.get(K_SEALED)) as string | undefined;
    if (!key || !blob) return null;
    const plain = await open(key, blob);
    return plain ? (JSON.parse(dec.decode(plain)) as SealedState) : null;
  }

  async write(state: SealedState): Promise<boolean> {
    const key = await this.dataKey();
    if (!key) return false;
    await this.local.set(K_SEALED, await seal(key, enc.encode(JSON.stringify(state))));
    return true;
  }

  /** Forget everything (removed at the server, or the person resets the extension). */
  async wipe(): Promise<void> {
    for (const k of [K_CLEAR_DEVICE, K_SEALED, K_PIN_WRAP, K_QUICK_WRAP, K_FAILURES]) await this.local.remove(k);
    await this.lock();
  }

  private async hold(dataKey: Uint8Array): Promise<void> {
    await this.session.set(S_DATA_KEY, b64(dataKey));
    await this.session.set(S_UNTIL, this.now() + AUTO_LOCK_MS);
  }

  /** The data key while unlocked and not timed out; a timeout locks right here. */
  private async dataKey(): Promise<Uint8Array | null> {
    const raw = (await this.session.get(S_DATA_KEY)) as string | undefined;
    const until = (await this.session.get(S_UNTIL)) as number | undefined;
    if (!raw) return null;
    if (!until || until <= this.now()) {
      await this.lock();
      return null;
    }
    return unb64(raw);
  }
}
