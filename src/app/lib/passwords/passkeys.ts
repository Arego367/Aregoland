/**
 * Passkeys in the vault (597cu, template `Erweiterung-Passkeys-597.html`).
 *
 * A passkey belongs to a vault entry (the entry „GitHub" can hold password,
 * 2FA code and passkey). It is kept beside the entries, not inside them: its
 * own key `aregoland_vault_passkeys` and pot `vault_passkey`, each record
 * naming its entry. An older app on another device then skips the pot instead
 * of reading the entry and dropping an unknown field on its next edit.
 *
 * What a record holds: the site (`rpId`), the account (user name, the site's
 * user handle), the credential id, the private key (P-256, JWK) and when and on
 * which device it was made. It travels end-to-end to the own devices and to
 * the vault device (the extension, which signs with it, 597cv) and lies in the
 * backup with the vault. There is no „last used" — the extension writes
 * nothing back (597al), so it would be wrong.
 *
 * Every mutation writes first and mirrors only what was written.
 */

import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const VAULT_PASSKEYS_KEY = localKey("aregoland_vault_passkeys", { travels: "pot", pot: "vault_passkey" });

export interface VaultPasskey {
  /** = the credential id (base64url) — unique per passkey. */
  id: string;
  /** The vault entry it belongs to. */
  entryId: string;
  /** The site (relying party id), e.g. `github.com`. */
  rpId: string;
  /** The account as the site named it. */
  userName: string;
  /** The site's user handle (base64url) — handed back at sign-in. */
  userHandle: string;
  /** P-256 private key; the public part is in it. */
  privateKey: JsonWebKey;
  createdAt: string;
  /** The device it was made on, as the device list names it. */
  createdOn: string;
  updatedAt: string;
}

export const POT_VAULT_PASSKEY = definePot<VaultPasskey>("vault_passkey");
export const VAULT_PASSKEYS_CHANGED_EVENT = "aregoland-vault-passkeys-changed";

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_PASSKEYS_CHANGED_EVENT));
}

const B64URL = /^[A-Za-z0-9_-]+$/;

export function isVaultPasskey(v: unknown): v is VaultPasskey {
  if (!v || typeof v !== "object") return false;
  const p = v as Record<string, unknown>;
  const k = p.privateKey as Record<string, unknown> | undefined;
  return (
    typeof p.id === "string" && B64URL.test(p.id) &&
    typeof p.entryId === "string" && p.entryId.length > 0 &&
    typeof p.rpId === "string" && p.rpId.includes(".") &&
    typeof p.userName === "string" &&
    typeof p.userHandle === "string" && B64URL.test(p.userHandle) &&
    !!k && k.kty === "EC" && k.crv === "P-256" && typeof k.d === "string" && typeof k.x === "string" && typeof k.y === "string" &&
    typeof p.createdAt === "string" && typeof p.createdOn === "string" && typeof p.updatedAt === "string"
  );
}

export function loadPasskeys(): VaultPasskey[] {
  try {
    const raw = readLocal(VAULT_PASSKEYS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isVaultPasskey) : [];
  } catch {
    return [];
  }
}

function saveAll(list: VaultPasskey[]): boolean {
  const written = writeLocal(VAULT_PASSKEYS_KEY, JSON.stringify(list));
  notifyChanged();
  return written;
}

/** The passkeys of one entry (usually one). */
export function passkeysOf(entryId: string, list = loadPasskeys()): VaultPasskey[] {
  return list.filter((p) => p.entryId === entryId);
}

/** Store a passkey made on this device (Android provider, 597cw). `undefined` if refused. */
export function addPasskey(p: Omit<VaultPasskey, "updatedAt">): VaultPasskey | undefined {
  const record: VaultPasskey = { ...p, rpId: p.rpId.toLowerCase(), updatedAt: new Date().toISOString() };
  if (!isVaultPasskey(record)) return undefined;
  const all = loadPasskeys().filter((x) => x.id !== record.id);
  all.push(record);
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_VAULT_PASSKEY, record);
  return record;
}

/** Delete one passkey — on every device, in the extension and in the backup. */
export function removePasskey(id: string): boolean {
  const before = loadPasskeys();
  const all = before.filter((p) => p.id !== id);
  if (all.length === before.length) return false;
  if (!saveAll(all)) return false;
  syncRemove(POT_VAULT_PASSKEY, id);
  return true;
}

/** Deleting an entry takes its passkeys along. */
export function removePasskeysOf(entryId: string): boolean {
  const mine = passkeysOf(entryId);
  if (!mine.length) return true;
  const all = loadPasskeys().filter((p) => p.entryId !== entryId);
  if (!saveAll(all)) return false;
  for (const p of mine) syncRemove(POT_VAULT_PASSKEY, p.id);
  return true;
}

// ── registration at the device distributor ──────────────────────────────────

let wired = false;

export function initPasskeysSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<VaultPasskey>({
    pot: POT_VAULT_PASSKEY,
    storageKey: VAULT_PASSKEYS_KEY,
    changeEvents: [VAULT_PASSKEYS_CHANGED_EVENT],
    accept: (item) => isVaultPasskey(item),
  });
}
