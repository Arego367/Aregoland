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
 *
 * Since 3828c the records, their shape check and every writer run in the
 * core's cards module (`core/src/cards/passwords/passkeys.rs`, card 0.134.5);
 * this file keeps the names, the event, the mirroring and the sync
 * registration. The Android copy (`passkey-sync.ts`) and the vault feed await
 * the module before they read.
 */

import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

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

// ── The core (3828c, card 0.134.5) ──────────────────────────────────────────

const t = (v: unknown): string | undefined => JSON.stringify(v);

/** A TypeError the record code throws stays a TypeError for the caller. */
function core<T>(run: () => T): T {
  try {
    return run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const at = msg.indexOf("TypeError: ");
    if (at >= 0) throw new TypeError(msg.slice(at + "TypeError: ".length));
    throw err;
  }
}

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Passwords, { passkeys: q }));
const act = <T>(a: Record<string, unknown>): T => core(() => actCard<T>(CoreCard.Passwords, { passkeys: a }));

export function isVaultPasskey(v: unknown): v is VaultPasskey {
  if (v === undefined) return false;
  return ask<boolean>({ q: "isPasskey", value: t(v) });
}

export function loadPasskeys(): VaultPasskey[] {
  return JSON.parse(ask<{ text: string }>({ q: "list" }).text) as VaultPasskey[];
}

/** The passkeys of one entry (usually one). */
export function passkeysOf(entryId: string, list?: VaultPasskey[]): VaultPasskey[] {
  const q = list === undefined ? { q: "of", entryId: t(entryId) } : { q: "of", entryId: t(entryId), list: t(list) };
  return JSON.parse(ask<{ text: string }>(q).text) as VaultPasskey[];
}

/** Store a passkey made on this device (Android provider, 597cw). `undefined` if refused. */
export function addPasskey(p: Omit<VaultPasskey, "updatedAt">): VaultPasskey | undefined {
  const done = act<{ entry: string | null; wrote: boolean }>({ op: "add", input: t(p) });
  if (done.wrote) notifyChanged();
  if (done.entry === null) return undefined;
  const record = JSON.parse(done.entry) as VaultPasskey;
  syncUpsert(POT_VAULT_PASSKEY, record);
  return record;
}

/** Delete one passkey — on every device, in the extension and in the backup. */
export function removePasskey(id: string): boolean {
  const done = act<{ removed: boolean; wrote: boolean }>({ op: "remove", id: t(id) });
  if (done.wrote) notifyChanged();
  if (!done.removed) return false;
  syncRemove(POT_VAULT_PASSKEY, id);
  return true;
}

/** Deleting an entry takes its passkeys along. */
export function removePasskeysOf(entryId: string): boolean {
  const done = act<{ ok: boolean; wrote: boolean; removedIds: string[] }>({ op: "removeOf", entryId: t(entryId) });
  if (done.wrote) notifyChanged();
  for (const id of done.removedIds) syncRemove(POT_VAULT_PASSKEY, JSON.parse(id) as string);
  return done.ok;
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
    // A remote passkey may arrive before the cards module stands (card 0.134.5).
    accept: async (item) => {
      await whenCards();
      return isVaultPasskey(item);
    },
  });
}
