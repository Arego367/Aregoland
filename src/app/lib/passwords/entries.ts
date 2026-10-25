/**
 * The password vault's entries (`Tresor-597.html` 1–5): one entry can hold a
 * login (user, password, web address), a 2FA code, or both, plus a note.
 *
 * Storage: `aregoland_passwords`, one JSON array of {@link PasswordEntry}. It
 * lies in the device vault like every other value (0.88), travels to the own
 * devices over the pot `password_entry` (end-to-end, no server holds it) and is
 * backed up in the person's own cloud (category `passwords`). No web site is
 * ever asked for a logo — the row shows a letter tile, so no foreign server
 * learns which services someone uses.
 *
 * Every mutation writes first and mirrors only what was written (1409e, as in
 * `recipes.ts`): a value the full store did not take never travels, and the
 * caller gets `undefined`/`false`.
 *
 * Since 3642z the records and their writers run in the core's cards module
 * (card 0.134.5); the vault's screen waits for it in its chunk loader, the
 * sync receiver and the shell copies (`autofill-sync`, `passkey-sync`,
 * `vault-feed`) await `whenCards()` before they read.
 */

import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";
import type { PaletteTone } from "@/app/lib/palette-color";
import type { OtpAccount } from "./otpauth";

export const PASSWORDS_KEY = localKey("aregoland_passwords", { travels: "pot", pot: "password_entry" });

export interface PasswordEntry {
  id: string;
  /** The only required field: the service's name as the person calls it. */
  name: string;
  username?: string;
  password?: string;
  /** Web address or app the login belongs to (also what autofill matches, 597j). */
  url?: string;
  note?: string;
  otp?: OtpAccount;
  /** Colour of the letter tile — fixed at creation, so it does not jump when others are added. */
  tone: PaletteTone;
  createdAt: string;
  updatedAt: string;
}

export type PasswordEntryInput = Omit<PasswordEntry, "id" | "tone" | "createdAt" | "updatedAt">;

export const POT_PASSWORD_ENTRY = definePot<PasswordEntry>("password_entry");

export const PASSWORDS_CHANGED_EVENT = "aregoland-passwords-changed";

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PASSWORDS_CHANGED_EVENT));
}

// ── The core (3642z, card 0.134.5) ──────────────────────────────────────────
//
// The records, their shape check and every writer run in the core's cards
// module (`core/src/cards/passwords/entries.rs`); this file keeps the names,
// the event, the mirroring and the sync registration. Values cross as JSON
// text both ways, so the stored bytes and the mirrored item keep their member
// order and a lone surrogate. The ids are drawn here, exactly where the web
// always drew them.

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

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Passwords, { entries: q }));
const act = <T>(a: Record<string, unknown>): T => core(() => actCard<T>(CoreCard.Passwords, { entries: a }));
const parsed = <T>(text: string | null): T | undefined => (text === null ? undefined : (JSON.parse(text) as T));

/** Shape check for what is read back or arrives from another device. */
export function isPasswordEntry(v: unknown): v is PasswordEntry {
  if (v === undefined) return false;
  return ask<boolean>({ q: "isEntry", value: t(v) });
}

export function loadPasswordEntries(): PasswordEntry[] {
  return JSON.parse(ask<{ text: string }>({ q: "list" }).text) as PasswordEntry[];
}

export function getPasswordEntry(id: string): PasswordEntry | undefined {
  return parsed<PasswordEntry>(ask<string | null>({ q: "get", id: t(id) }));
}

interface Saved {
  entry: string | null;
  /** A write was tried — the change event goes out then (as `saveAll` did). */
  wrote: boolean;
}

/**
 * Create — `undefined` if the name is empty or the store did not take it.
 * Empty strings are dropped, so a cleared field really disappears; the
 * password is kept exactly as typed; the tile colour is fixed at creation.
 */
export function addPasswordEntry(input: PasswordEntryInput): PasswordEntry | undefined {
  const text = t(input);
  if (!ask<boolean>({ q: "usable", input: text })) return undefined;
  const done = act<Saved>({ op: "add", input: text, id: t(crypto.randomUUID()) });
  if (done.wrote) notifyChanged();
  const entry = parsed<PasswordEntry>(done.entry);
  if (entry) syncUpsert(POT_PASSWORD_ENTRY, entry);
  return entry;
}

/**
 * Replace the editable fields of an entry. A field missing from `input` is
 * removed (the form always sends the whole entry) — `otp: undefined` takes the
 * 2FA code off.
 */
export function updatePasswordEntry(id: string, input: PasswordEntryInput): PasswordEntry | undefined {
  const done = act<Saved>({ op: "update", id: t(id), input: t(input) });
  if (done.wrote) notifyChanged();
  const entry = parsed<PasswordEntry>(done.entry);
  if (entry) syncUpsert(POT_PASSWORD_ENTRY, entry);
  return entry;
}

export function removePasswordEntry(id: string): boolean {
  const done = act<{ removed: boolean; wrote: boolean }>({ op: "remove", id: t(id) });
  if (done.wrote) notifyChanged();
  if (!done.removed) return false;
  syncRemove(POT_PASSWORD_ENTRY, id);
  return true;
}

/** Is this 2FA key already in the vault? („schon im Tresor" in the transfer list) */
export function hasOtpSecret(entries: PasswordEntry[], secret: string): boolean {
  return ask<boolean>({ q: "hasOtp", entries: t(entries), secret: t(secret) });
}

/** The name a scanned or transferred account gets: the issuer, else the account, else `fallback`. */
export function entryNameFor(account: OtpAccount, fallback: string): string {
  return parsed<string>(ask<string | null>({ q: "nameFor", account: t(account), fallback: t(fallback) })) as string;
}

/**
 * Take a Google transfer in one write: one new entry per account. Returns how
 * many landed — 0 when the store refused them (then none travels).
 */
export function importOtpAccounts(accounts: OtpAccount[], fallbackName: string): number {
  if (!accounts.length) return 0;
  const ids = accounts.map(() => t(crypto.randomUUID()));
  const done = act<{ added: string[]; wrote: boolean }>({ op: "import", accounts: t(accounts), fallback: t(fallbackName), ids });
  if (done.wrote) notifyChanged();
  const added = done.added.map((x) => JSON.parse(x) as PasswordEntry);
  for (const entry of added) syncUpsert(POT_PASSWORD_ENTRY, entry);
  return added.length;
}

export type PasswordFilter = "all" | "passwords" | "codes";

export function countPasswordEntries(entries: PasswordEntry[]): Record<PasswordFilter, number> {
  return ask<Record<PasswordFilter, number>>({ q: "count", entries: t(entries) });
}

/**
 * Filter + search (name, user, address, 2FA account), sorted by name. Stays on
 * the web: it lower-cases and sorts in the app language (ICU), which the core
 * does not carry.
 */
export function visiblePasswordEntries(
  entries: PasswordEntry[],
  filter: PasswordFilter,
  query: string,
  locale: string,
): PasswordEntry[] {
  const q = query.trim().toLocaleLowerCase(locale);
  return entries
    .filter((e) => (filter === "passwords" ? !!e.password : filter === "codes" ? !!e.otp : true))
    .filter((e) => {
      if (!q) return true;
      const hay = [e.name, e.username, e.url, e.otp?.account, e.otp?.issuer].filter(Boolean).join(" ");
      return hay.toLocaleLowerCase(locale).includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

// ── Registration at the device distributor ──────────────────────────────────

let wired = false;

export function initPasswordsSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<PasswordEntry>({
    pot: POT_PASSWORD_ENTRY,
    storageKey: PASSWORDS_KEY,
    changeEvents: [PASSWORDS_CHANGED_EVENT],
    // A remote entry may arrive before the cards module stands (card 0.134.5).
    accept: async (item) => {
      await whenCards();
      return isPasswordEntry(item);
    },
  });
}
