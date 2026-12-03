/**
 * The vault device's key material and wire frames (597am, `13 Passwords
 * Module.md` 13.8) — shared by the own full devices (`vault-feed.ts`) and the
 * browser extension (597r), so both read exactly the same thing.
 *
 * * **Channel** = HKDF(EUDI hash, „aregoland-vault-feed-channel") — the meeting
 *   point of the `vtrtc:` pair rooms. Handed to the extension at pairing as
 *   this derived value; the hash itself never leaves the full devices (it is
 *   the account's recovery key).
 * * **Vault key** = HKDF(account secret, „aregoland-vault-device-key") — one
 *   way: holding it opens the vault snapshots and nothing else (not the device
 *   sync of the other pots, not the cloud backup). It follows the account
 *   secret's rotation by itself: every full device derives it anew and hands it
 *   over again whenever it meets the extension (frame `key`, sealed to the
 *   extension's public key).
 *
 * Frames (JSON, `v: 1`):
 *   full → vault  `key`   the vault key, sealed for the extension's device key
 *   full → vault  `snap`  the whole vault minus notes, AES-GCM with the vault key
 *   vault → full  `want`  „send me key and snapshot" — the ONLY thing a vault
 *                         device may say; everything else from it is dropped.
 *
 * Glue only (4460ab): the derivations and the sealing (WebCrypto), the wire's
 * constants and types. What the snapshot holds and the `want`-only gate are
 * card 13's part `feed` in the core (3828e, `vault-feed.ts` asks it); what the
 * extension reads from `key` and `snap` frames is its own,
 * `extension/src/vault-frames.ts` — it carries no core.
 */

import type { PasswordEntry } from "./entries";
import type { VaultPasskey } from "./passkeys";

export const VAULT_ROOM_PREFIX = "vtrtc:";

/** Inbox message type of the pairing parcel to the extension (`vault-pairing.ts`). */
export const VAULT_ANCHOR_TYPE = "vault_device_anchor";
export const VAULT_ANCHOR_VERSION = 1;

/** What the extension finds in its inbox, sealed to its device key. */
export interface VaultAnchor {
  v: 1;
  kind: "vault";
  channel: string;
  peers: string[];
  pair_code: string;
  from: string;
}
export const VAULT_FRAME_VERSION = 1;

const enc = new TextEncoder();

async function hkdf(input: string, salt: string, bits: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", enc.encode(input), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode(salt), info: enc.encode("v1") }, base, bits),
  );
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export async function deriveVaultChannelId(eudiHash: string): Promise<string> {
  const bytes = await hkdf(eudiHash, "aregoland-vault-feed-channel", 256);
  return b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}

export async function deriveVaultKeyBytes(accountSecret: string): Promise<Uint8Array> {
  return hkdf(accountSecret, "aregoland-vault-device-key", 256);
}

/** What the extension gets of an entry: everything it shows or fills — never the note. */
export type VaultItem = Omit<PasswordEntry, "note">;

/** An own filter as the extension gets it (597aw): name and the picked entries among `items`. */
export interface VaultSnapshotFilter {
  id: string;
  name: string;
  entryIds: string[];
}

export interface VaultSnapshot {
  v: 1;
  /** When the sender made it (ms) — the extension keeps the newest. */
  at: number;
  items: VaultItem[];
  /** 597aw: the own filters (only their password entries) — absent from older senders. */
  filters?: VaultSnapshotFilter[];
  /** 597aw: built-in filters taken out of the menu. */
  hiddenFilters?: string[];
  /** 597cv: the passkeys — the extension signs in with them (it never makes or changes one). */
  passkeys?: VaultPasskey[];
}

export type VaultFrame =
  | { v: 1; t: "key"; env: string }
  | { v: 1; t: "snap"; iv: string; ct: string }
  | { v: 1; t: "want" };

async function aesKey(keyBytes: Uint8Array, use: KeyUsage): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "AES-GCM" }, false, [use]);
}

export async function sealSnapshot(keyBytes: Uint8Array, snapshot: VaultSnapshot): Promise<VaultFrame> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(keyBytes, "encrypt"), enc.encode(JSON.stringify(snapshot)));
  return { v: 1, t: "snap", iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export function keyToText(keyBytes: Uint8Array): string {
  return b64(keyBytes);
}
