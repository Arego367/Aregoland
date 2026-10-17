/**
 * Customer cards and tickets in the vault (597ay, `Tickets-Karten-597.html`
 * Fassung 2; Aras 597as: in the vault, with the filters „Karten" and „Tickets").
 *
 * A card is a name and one code (a number shown as barcode or QR); a ticket is
 * what, when, where and one code per person (seat). They lie beside the
 * password entries, not in them: their own key `aregoland_vault_cards` and
 * their own pot `vault_card`. An older app on another device then skips the
 * pot (sync-engine: unknown pot → wanted after the update) instead of reading
 * a card as a password entry and dropping its fields on the next edit.
 *
 * Synced to the own devices end-to-end and backed up in the person's own cloud
 * with the passwords (category `passwords`). Nothing is deleted by itself — a
 * past ticket only moves into „Vergangen".
 *
 * Every mutation writes first and mirrors only what was written (as in
 * `entries.ts`).
 */

import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { PALETTE_TONES, isPaletteTone, type PaletteTone } from "@/app/lib/palette-color";
import { encodeBarcode, isBarcodeFormat, pickBarcodeFormat, type BarcodeFormat } from "@/app/lib/barcode-encode";
import { qrFits } from "@/app/lib/qr-encode";

export const VAULT_CARDS_KEY = localKey("aregoland_vault_cards", { travels: "pot", pot: "vault_card" });

export type VaultCodeFormat = BarcodeFormat | "qr";

/** What the till or the entrance scans. */
export interface VaultCode {
  value: string;
  format: VaultCodeFormat;
}

export interface VaultCard {
  id: string;
  kind: "card";
  name: string;
  code: VaultCode;
  tone: PaletteTone;
  createdAt: string;
  updatedAt: string;
}

export interface TicketSeat {
  code: VaultCode;
  /** „Block C · Reihe 12 · Platz 7" — optional. */
  seat?: string;
}

export interface VaultTicket {
  id: string;
  kind: "ticket";
  /** What it is for: „Coldplay", „Kino: Dune". */
  name: string;
  /** Day of the event, `YYYY-MM-DD` — the list sorts by it. */
  date: string;
  /** Start, `HH:MM` — optional. */
  time?: string;
  /** Doors open, `HH:MM` — optional. */
  doors?: string;
  place?: string;
  /** One code per person; at least one. */
  seats: TicketSeat[];
  tone: PaletteTone;
  createdAt: string;
  updatedAt: string;
}

export type VaultCardItem = VaultCard | VaultTicket;

export type VaultCardInput = Pick<VaultCard, "name" | "code">;
export type VaultTicketInput = Pick<VaultTicket, "name" | "date" | "time" | "doors" | "place" | "seats">;

export const POT_VAULT_CARD = definePot<VaultCardItem>("vault_card");

export const VAULT_CARDS_CHANGED_EVENT = "aregoland-vault-cards-changed";

/** A QR code holds at most this much here (the largest version at level M is ~2300 bytes). */
const MAX_CODE_LENGTH = 2000;
const MAX_SEATS = 20;
const MAX_TEXT = 200;

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_CARDS_CHANGED_EVENT));
}

// ── Shapes ───────────────────────────────────────────────────────────────────

export function isVaultCodeFormat(v: unknown): v is VaultCodeFormat {
  return v === "qr" || isBarcodeFormat(v);
}

/** Can this code be shown as it says — a barcode format the value fits, or any QR text? */
export function isShowableCode(code: VaultCode): boolean {
  if (!code.value || code.value.length > MAX_CODE_LENGTH) return false;
  // 3384k: the QR limit is in UTF-8 bytes (level M, as the show view draws it).
  return code.format === "qr" ? qrFits(code.value, "M") : encodeBarcode(code.value, code.format) !== null;
}

function isVaultCode(v: unknown): v is VaultCode {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return typeof c.value === "string" && c.value.length > 0 && c.value.length <= MAX_CODE_LENGTH && isVaultCodeFormat(c.format);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A real calendar day (`2026-02-30` is not). */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isClockTime(v: unknown): v is string {
  return typeof v === "string" && TIME_RE.test(v);
}

const optString = (x: unknown) => x === undefined || typeof x === "string";

/** Shape check for what is read back or arrives from another device. */
export function isVaultCardItem(v: unknown): v is VaultCardItem {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  if (typeof e.id !== "string" || typeof e.name !== "string" || !e.name) return false;
  if (!isPaletteTone(e.tone) || typeof e.createdAt !== "string" || typeof e.updatedAt !== "string") return false;
  if (e.kind === "card") return isVaultCode(e.code);
  if (e.kind !== "ticket") return false;
  return (
    isIsoDate(e.date) &&
    (e.time === undefined || isClockTime(e.time)) &&
    (e.doors === undefined || isClockTime(e.doors)) &&
    optString(e.place) &&
    Array.isArray(e.seats) &&
    e.seats.length > 0 &&
    e.seats.length <= MAX_SEATS &&
    e.seats.every((s) => !!s && typeof s === "object" && isVaultCode((s as TicketSeat).code) && optString((s as TicketSeat).seat))
  );
}

// ── Store ────────────────────────────────────────────────────────────────────

export function loadVaultCards(): VaultCardItem[] {
  try {
    const raw = readLocal(VAULT_CARDS_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter(isVaultCardItem) : [];
  } catch {
    return [];
  }
}

function saveAll(items: VaultCardItem[]): boolean {
  const written = writeLocal(VAULT_CARDS_KEY, JSON.stringify(items));
  notifyChanged();
  return written;
}

export function getVaultCard(id: string): VaultCardItem | undefined {
  return loadVaultCards().find((e) => e.id === id);
}

function nextTone(items: VaultCardItem[]): PaletteTone {
  return PALETTE_TONES[items.length % PALETTE_TONES.length];
}

const clip = (s: string | undefined) => {
  const v = (s ?? "").trim().slice(0, MAX_TEXT);
  return v || undefined;
};

/**
 * A typed code as it is kept: spaces out of a barcode number (they are only
 * for reading), the format „Strichcode" resolved to the one that fits.
 * `null` when it cannot be shown.
 */
export function normalizeCode(value: string, format: VaultCodeFormat | "barcode"): VaultCode | null {
  if (format === "qr") {
    const v = value.trim();
    return v && v.length <= MAX_CODE_LENGTH && qrFits(v, "M") ? { value: v, format: "qr" } : null;
  }
  const v = value.replace(/\s+/g, "");
  if (!v) return null;
  const resolved = format === "barcode" ? pickBarcodeFormat(v) : format;
  const code: VaultCode = { value: v, format: resolved };
  return isShowableCode(code) ? code : null;
}

function cleanCard(input: VaultCardInput): Pick<VaultCard, "name" | "code"> | null {
  const name = clip(input.name);
  if (!name || !isVaultCode(input.code) || !isShowableCode(input.code)) return null;
  return { name, code: input.code };
}

function cleanTicket(input: VaultTicketInput): VaultTicketInput | null {
  const name = clip(input.name);
  if (!name || !isIsoDate(input.date)) return null;
  if (input.time !== undefined && !isClockTime(input.time)) return null;
  if (input.doors !== undefined && !isClockTime(input.doors)) return null;
  if (!input.seats.length || input.seats.length > MAX_SEATS) return null;
  const seats: TicketSeat[] = [];
  for (const s of input.seats) {
    if (!isVaultCode(s.code) || !isShowableCode(s.code)) return null;
    const seat = clip(s.seat);
    seats.push(seat ? { code: s.code, seat } : { code: s.code });
  }
  const out: VaultTicketInput = { name, date: input.date, seats };
  if (input.time) out.time = input.time;
  if (input.doors) out.doors = input.doors;
  const place = clip(input.place);
  if (place) out.place = place;
  return out;
}

function insert(item: VaultCardItem, all: VaultCardItem[]): VaultCardItem | undefined {
  all.push(item);
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_VAULT_CARD, item);
  return item;
}

function replace(id: string, build: (old: VaultCardItem) => VaultCardItem | null): VaultCardItem | undefined {
  const all = loadVaultCards();
  const idx = all.findIndex((e) => e.id === id);
  if (idx < 0) return undefined;
  const next = build(all[idx]);
  if (!next) return undefined;
  all[idx] = next;
  if (!saveAll(all)) return undefined;
  syncUpsert(POT_VAULT_CARD, next);
  return next;
}

/** Create a card — `undefined` if name/code are not usable or the store did not take it. */
export function addVaultCard(input: VaultCardInput): VaultCard | undefined {
  const fields = cleanCard(input);
  if (!fields) return undefined;
  const all = loadVaultCards();
  const now = new Date().toISOString();
  return insert({ ...fields, kind: "card", id: crypto.randomUUID(), tone: nextTone(all), createdAt: now, updatedAt: now }, all) as
    | VaultCard
    | undefined;
}

export function updateVaultCard(id: string, input: VaultCardInput): VaultCard | undefined {
  const fields = cleanCard(input);
  if (!fields) return undefined;
  return replace(id, (old) =>
    old.kind === "card" ? { ...fields, kind: "card", id: old.id, tone: old.tone, createdAt: old.createdAt, updatedAt: new Date().toISOString() } : null,
  ) as VaultCard | undefined;
}

/** Create a ticket — `undefined` if a field is not usable or the store did not take it. */
export function addVaultTicket(input: VaultTicketInput): VaultTicket | undefined {
  const fields = cleanTicket(input);
  if (!fields) return undefined;
  const all = loadVaultCards();
  const now = new Date().toISOString();
  return insert({ ...fields, kind: "ticket", id: crypto.randomUUID(), tone: nextTone(all), createdAt: now, updatedAt: now }, all) as
    | VaultTicket
    | undefined;
}

export function updateVaultTicket(id: string, input: VaultTicketInput): VaultTicket | undefined {
  const fields = cleanTicket(input);
  if (!fields) return undefined;
  return replace(id, (old) =>
    old.kind === "ticket" ? { ...fields, kind: "ticket", id: old.id, tone: old.tone, createdAt: old.createdAt, updatedAt: new Date().toISOString() } : null,
  ) as VaultTicket | undefined;
}

export function removeVaultCard(id: string): boolean {
  const before = loadVaultCards();
  const all = before.filter((e) => e.id !== id);
  if (all.length === before.length) return false;
  if (!saveAll(all)) return false;
  syncRemove(POT_VAULT_CARD, id);
  return true;
}

// ── The list ─────────────────────────────────────────────────────────────────

/** Today as `YYYY-MM-DD` on this device's clock. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** A ticket is past from the day after its date — on the day itself it still stands at the top. */
export function isPastTicket(t: VaultTicket, today = localToday()): boolean {
  return t.date < today;
}

function ticketKey(t: VaultTicket): string {
  return `${t.date} ${t.time ?? "99:99"}`;
}

export interface VaultCardSections {
  /** Coming tickets, the next first. */
  tickets: VaultTicket[];
  /** Cards by name. */
  cards: VaultCard[];
  /** Past tickets, the latest first. */
  past: VaultTicket[];
}

/** Sort and split; `query` matches name and place (as the entries' search matches name and address). */
export function vaultCardSections(items: VaultCardItem[], query: string, locale: string, today = localToday()): VaultCardSections {
  const q = query.trim().toLocaleLowerCase(locale);
  const hit = (e: VaultCardItem) =>
    !q || [e.name, e.kind === "ticket" ? e.place : undefined].filter(Boolean).join(" ").toLocaleLowerCase(locale).includes(q);
  const shown = items.filter(hit);
  const tickets = shown.filter((e): e is VaultTicket => e.kind === "ticket");
  return {
    tickets: tickets.filter((t) => !isPastTicket(t, today)).sort((a, b) => ticketKey(a).localeCompare(ticketKey(b))),
    cards: shown.filter((e): e is VaultCard => e.kind === "card").sort((a, b) => a.name.localeCompare(b.name, locale)),
    past: tickets.filter((t) => isPastTicket(t, today)).sort((a, b) => ticketKey(b).localeCompare(ticketKey(a))),
  };
}

/** For the filter pills: cards, and the tickets still to come (past ones stand folded and are not counted). */
export function countVaultCards(items: VaultCardItem[], today = localToday()): { cards: number; tickets: number } {
  return {
    cards: items.filter((e) => e.kind === "card").length,
    tickets: items.filter((e) => e.kind === "ticket" && !isPastTicket(e, today)).length,
  };
}

/** A ticket's day for its list badge, „Sa 14.11." — written in the app language (0.1.84). */
export function shortDay(date: string, locale: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  const wd = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(day).replace(/\.$/, "");
  const dm = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric" }).format(day);
  return `${wd} ${dm}`;
}

/** A number in groups of four, to read out at the till. */
export function groupedNumber(value: string): string {
  return value.replace(/(.{4})(?=.)/g, "$1 ");
}

// ── Registration at the device distributor ──────────────────────────────────

let wired = false;

export function initVaultCardsSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<VaultCardItem>({
    pot: POT_VAULT_CARD,
    storageKey: VAULT_CARDS_KEY,
    changeEvents: [VAULT_CARDS_CHANGED_EVENT],
    accept: (item) => isVaultCardItem(item),
  });
}
