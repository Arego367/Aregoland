/**
 * The vault header (`0 App Module.md` 0.88): which locks hold the data key, and
 * what has already been brought over from plaintext.
 *
 * It lies in the clear under its own name — it has to be readable before
 * anything can be decrypted — and holds no secret except in the `none` slot,
 * whose whole point is to say that there is no lock. Everything that matters
 * for integrity is covered by `mac`, checked as soon as a slot has opened.
 */

import { hkdfSha256, hmacSha256, constantTimeEqual } from './sync-crypto';

export const VAULT_HEADER_KEY = 'aregoland_vault';

/**
 * A slot: the data key locked by one provider. `kind` names the provider; the
 * other fields belong to that provider alone.
 */
export interface VaultSlot {
  kind: string;
  [field: string]: unknown;
}

export interface VaultMigration {
  /** `localStorage` brought over; from here on a plaintext entry is not accepted. */
  local: boolean;
  /** IndexedDB databases brought over, by name. */
  idb: Record<string, true>;
}

export interface VaultHeader {
  v: 1;
  /** Random id of this vault — changes only when a new vault is created. */
  id: string;
  created: number;
  slots: VaultSlot[];
  migrated: VaultMigration;
  mac: string;
}

const encoder = new TextEncoder();
const HKDF_SALT = encoder.encode('aregoland/vault/v1');

/** The subkey for one use of the data key (HKDF-SHA-256, label per use). */
export function vaultSubkey(dek: Uint8Array, label: VaultKeyLabel): Uint8Array {
  return hkdfSha256(dek, HKDF_SALT, encoder.encode(`aregoland/vault/v1/${label}`), 32);
}

export type VaultKeyLabel = 'local-value' | 'local-name' | 'header' | 'idb' | 'idb-index';

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** What the MAC covers: every field except `mac`, in a fixed order. */
function macInput(h: Omit<VaultHeader, 'mac'>): Uint8Array {
  const idb = Object.keys(h.migrated.idb).sort();
  return encoder.encode(JSON.stringify([h.v, h.id, h.created, h.slots, h.migrated.local, idb]));
}

export function signHeader(dek: Uint8Array, h: Omit<VaultHeader, 'mac'>): VaultHeader {
  const mac = hmacSha256(vaultSubkey(dek, 'header'), macInput(h));
  return { ...h, mac: bytesToBase64(mac) };
}

export function headerMacValid(dek: Uint8Array, h: VaultHeader): boolean {
  const expected = hmacSha256(vaultSubkey(dek, 'header'), macInput(h));
  const got = base64ToBytes(h.mac);
  return got !== null && constantTimeEqual(expected, got);
}

/** Parse the stored header; `null` when absent, `"invalid"` when unreadable. */
export function parseHeader(raw: string | null): VaultHeader | null | 'invalid' {
  if (raw === null) return null;
  try {
    const h = JSON.parse(raw) as Partial<VaultHeader>;
    if (h.v !== 1 || typeof h.id !== 'string' || typeof h.created !== 'number' || typeof h.mac !== 'string') return 'invalid';
    if (!Array.isArray(h.slots) || h.slots.some((s) => !s || typeof s !== 'object' || typeof (s as VaultSlot).kind !== 'string')) return 'invalid';
    const m = h.migrated;
    if (!m || typeof m.local !== 'boolean' || !m.idb || typeof m.idb !== 'object') return 'invalid';
    return h as VaultHeader;
  } catch {
    return 'invalid';
  }
}

export function serializeHeader(h: VaultHeader): string {
  return JSON.stringify(h);
}
