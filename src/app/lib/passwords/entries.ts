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
 */

import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { PALETTE_TONES, isPaletteTone, type PaletteTone } from "@/app/lib/palette-color";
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

function isOtpAccount(v: unknown): v is OtpAccount {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.secret === "string" &&
    o.secret.length > 0 &&
    typeof o.account === "string" &&
    typeof o.issuer === "string" &&
    (o.algorithm === "SHA1" || o.algorithm === "SHA256" || o.algorithm === "SHA512") &&
    (o.digits === 6 || o.digits === 8) &&
    (o.period === 30 || o.period === 60)
  );
}

/** Shape check for what is read back or arrives from another device. */
export function isPasswordEntry(v: unknown): v is PasswordEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  const optString = (x: unknown) => x === undefined || typeof x === "string";
  return (
    typeof e.id === "string" &&
    typeof e.name === "string" &&
    optString(e.username) &&
    optString(e.password) &&
    optString(e.url) &&
    optString(e.note) &&
    (e.otp === undefined || isOtpAccount(e.otp)) &&
    isPaletteTone(e.tone) &&
    typeof e.createdAt === "string" &&
    typeof e.updatedAt === "string"
  );
}

export function loadPasswordEntries(): PasswordEntry[] {
  try {
    const raw = readLocal(PASSWORDS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isPasswordEntry) : [];
  } catch {
    return [];
  }
}

function saveAll(entries: PasswordEntry[]): boolean {
  const written = writeLocal(PASSWORDS_KEY, JSON.stringify(entries));
  notifyChanged();
  return written;
}

export function getPasswordEntry(id: string): PasswordEntry | undefined {
  return loadPasswordEntries().find((e) => e.id === id);
}

/** Empty strings are dropped, so a cleared field really disappears. */
function clean(input: Partial<PasswordEntryInput>): Partial<PasswordEntryInput> {
  const out: Partial<PasswordEntryInput> = {};
  for (const k of ["name", "username", "password", "url", "note"] as const) {
    const v = input[k];
    if (v === undefined) continue;
    const trimmed = k === "password" ? v : v.trim();
    if (trimmed) out[k] = trimmed;
  }
  if (input.otp) out.otp = input.otp;
  return out;
}

function nextTone(entries: PasswordEntry[]): PaletteTone {
  return PALETTE_TONES[entries.length % PALETTE_TONES.length];
}

/** Create — `undefined` if the name is empty or the store did not take it. */
export function addPasswordEntry(input: PasswordEntryInput): PasswordEntry | undefined {
  const fields = clean(input);
  if (!fields.name) return undefined;
  const all = loadPasswordEntries();
  const now = new Date().toISOString();
  const entry: PasswordEntry = {
    ...fields,
    name: fields.name,
    id: crypto.randomUUID(),
    tone: nextTone(all),
    createdAt: now,
    updatedAt: now,
  };
  all.push(entry);
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_PASSWORD_ENTRY, entry);
  return entry;
}

/**
 * Replace the editable fields of an entry. A field missing from `input` is
 * removed (the form always sends the whole entry) — `otp: undefined` takes the
 * 2FA code off.
 */
export function updatePasswordEntry(id: string, input: PasswordEntryInput): PasswordEntry | undefined {
  const fields = clean(input);
  if (!fields.name) return undefined;
  const all = loadPasswordEntries();
  const idx = all.findIndex((e) => e.id === id);
  if (idx < 0) return undefined;
  const { id: keepId, tone, createdAt } = all[idx];
  const next: PasswordEntry = {
    ...fields,
    name: fields.name,
    id: keepId,
    tone,
    createdAt,
    updatedAt: new Date().toISOString(),
  };
  all[idx] = next;
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_PASSWORD_ENTRY, next);
  return next;
}

export function removePasswordEntry(id: string): boolean {
  const before = loadPasswordEntries();
  const all = before.filter((e) => e.id !== id);
  if (all.length === before.length) return false;
  if (!saveAll(all)) return false;
  syncRemove(POT_PASSWORD_ENTRY, id);
  return true;
}

/** Is this 2FA key already in the vault? („schon im Tresor" in the transfer list) */
export function hasOtpSecret(entries: PasswordEntry[], secret: string): boolean {
  return entries.some((e) => e.otp?.secret === secret);
}

/** The name a scanned or transferred account gets: the issuer, else the account, else `fallback`. */
export function entryNameFor(account: OtpAccount, fallback: string): string {
  return account.issuer || account.account || fallback;
}

/**
 * Take a Google transfer in one write: one new entry per account. Returns how
 * many landed — 0 when the store refused them (then none travels).
 */
export function importOtpAccounts(accounts: OtpAccount[], fallbackName: string): number {
  if (!accounts.length) return 0;
  const all = loadPasswordEntries();
  const now = new Date().toISOString();
  const added: PasswordEntry[] = [];
  for (const otp of accounts) {
    const entry: PasswordEntry = {
      id: crypto.randomUUID(),
      name: entryNameFor(otp, fallbackName),
      otp,
      tone: nextTone([...all, ...added]),
      createdAt: now,
      updatedAt: now,
    };
    added.push(entry);
  }
  if (!saveAll([...all, ...added])) return 0;
  for (const entry of added) syncUpsert(POT_PASSWORD_ENTRY, entry);
  return added.length;
}

export type PasswordFilter = "all" | "passwords" | "codes";

export function countPasswordEntries(entries: PasswordEntry[]): Record<PasswordFilter, number> {
  return {
    all: entries.length,
    passwords: entries.filter((e) => e.password).length,
    codes: entries.filter((e) => e.otp).length,
  };
}

/** Filter + search (name, user, address, 2FA account), sorted by name. */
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
    accept: (item) => isPasswordEntry(item),
  });
}
