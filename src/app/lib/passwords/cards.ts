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
 *
 * Since 3828b the records, their shape check, the code rules and every writer
 * run in the core's cards module (`core/src/cards/passwords/cards.rs`, card
 * 0.134.5); this file keeps the names, the event, the mirroring, the sync
 * registration and what needs the device or the app language: today's date
 * in the device's zone, the search and the cards' order by name (ICU), the
 * day badge. The vault's screen waits for the module in its chunk loader.
 */

import { yearIfOther } from "@/app/lib/date-field-format";
import { definePot, registerJsonArrayPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";
import type { PaletteTone } from "@/app/lib/palette-color";
import type { BarcodeFormat } from "@/app/lib/barcode-encode";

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

function notifyChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_CARDS_CHANGED_EVENT));
}

// ── The core (3828b, card 0.134.5) ──────────────────────────────────────────
//
// Values cross as JSON text both ways, so the stored bytes and the mirrored
// item keep their member order and a lone surrogate. The ids are drawn here,
// exactly where the web always drew them.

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

const ask = <T>(q: Record<string, unknown>): T => core(() => queryCard<T>(CoreCard.Passwords, { cards: q }));
const act = <T>(a: Record<string, unknown>): T => core(() => actCard<T>(CoreCard.Passwords, { cards: a }));
const parsed = <T>(text: string | null): T | undefined => (text === null ? undefined : (JSON.parse(text) as T));

interface Saved {
  entry: string | null;
  /** A write was tried — the change event goes out then (as `saveAll` did). */
  wrote: boolean;
}

function landed<T extends VaultCardItem>(done: Saved): T | undefined {
  if (done.wrote) notifyChanged();
  const item = parsed<T>(done.entry);
  if (item) syncUpsert(POT_VAULT_CARD, item);
  return item;
}

// ── Shapes ───────────────────────────────────────────────────────────────────

export function isVaultCodeFormat(v: unknown): v is VaultCodeFormat {
  return ask<boolean>({ q: "isFormat", value: t(v) });
}

/** Can this code be shown as it says — a barcode format the value fits, or any QR text? */
export function isShowableCode(code: VaultCode): boolean {
  return ask<boolean>({ q: "showable", code: t(code) });
}

/** A real calendar day (`2026-02-30` is not). */
export function isIsoDate(v: unknown): v is string {
  return ask<boolean>({ q: "isDate", value: t(v) });
}

export function isClockTime(v: unknown): v is string {
  return ask<boolean>({ q: "isTime", value: t(v) });
}

/** Shape check for what is read back or arrives from another device. */
export function isVaultCardItem(v: unknown): v is VaultCardItem {
  if (v === undefined) return false;
  return ask<boolean>({ q: "isItem", value: t(v) });
}

// ── Store ────────────────────────────────────────────────────────────────────

export function loadVaultCards(): VaultCardItem[] {
  return JSON.parse(ask<{ text: string }>({ q: "list" }).text) as VaultCardItem[];
}

export function getVaultCard(id: string): VaultCardItem | undefined {
  return parsed<VaultCardItem>(ask<string | null>({ q: "get", id: t(id) }));
}

/**
 * A typed code as it is kept: spaces out of a barcode number (they are only
 * for reading), the format „Strichcode" resolved to the one that fits.
 * `null` when it cannot be shown.
 */
export function normalizeCode(value: string, format: VaultCodeFormat | "barcode"): VaultCode | null {
  return parsed<VaultCode>(ask<string | null>({ q: "normalize", value: t(value), format: t(format) })) ?? null;
}

/** Create a card — `undefined` if name/code are not usable or the store did not take it. */
export function addVaultCard(input: VaultCardInput): VaultCard | undefined {
  const text = t(input);
  if (!ask<boolean>({ q: "usableCard", input: text })) return undefined;
  return landed<VaultCard>(act<Saved>({ op: "addCard", input: text, id: t(crypto.randomUUID()) }));
}

export function updateVaultCard(id: string, input: VaultCardInput): VaultCard | undefined {
  return landed<VaultCard>(act<Saved>({ op: "updateCard", id: t(id), input: t(input) }));
}

/** Create a ticket — `undefined` if a field is not usable or the store did not take it. */
export function addVaultTicket(input: VaultTicketInput): VaultTicket | undefined {
  const text = t(input);
  if (!ask<boolean>({ q: "usableTicket", input: text })) return undefined;
  return landed<VaultTicket>(act<Saved>({ op: "addTicket", input: text, id: t(crypto.randomUUID()) }));
}

export function updateVaultTicket(id: string, input: VaultTicketInput): VaultTicket | undefined {
  return landed<VaultTicket>(act<Saved>({ op: "updateTicket", id: t(id), input: t(input) }));
}

export function removeVaultCard(id: string): boolean {
  const done = act<{ removed: boolean; wrote: boolean }>({ op: "remove", id: t(id) });
  if (done.wrote) notifyChanged();
  if (!done.removed) return false;
  syncRemove(POT_VAULT_CARD, id);
  return true;
}

// ── The list ─────────────────────────────────────────────────────────────────

/** Today as `YYYY-MM-DD` on this device's clock. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export interface VaultCardSections {
  /** Coming tickets, the next first. */
  tickets: VaultTicket[];
  /** Cards by name. */
  cards: VaultCard[];
  /** Past tickets, the latest first. */
  past: VaultTicket[];
}

/**
 * Sort and split; `query` matches name and place (as the entries' search
 * matches name and address). The search and the cards' order by name are the
 * app language's (ICU, here); which tickets are coming or past and their order
 * is the core's.
 */
export function vaultCardSections(items: VaultCardItem[], query: string, locale: string, today = localToday()): VaultCardSections {
  const q = query.trim().toLocaleLowerCase(locale);
  const hit = (e: VaultCardItem) =>
    !q || [e.name, e.kind === "ticket" ? e.place : undefined].filter(Boolean).join(" ").toLocaleLowerCase(locale).includes(q);
  const shown = items.filter(hit);
  const split = ask<{ tickets: number[]; cards: number[]; past: number[] }>({ q: "sections", items: t(shown), today: t(today) });
  const pick = <T,>(at: number[]) => at.map((i) => shown[i] as T);
  return {
    tickets: pick<VaultTicket>(split.tickets),
    cards: pick<VaultCard>(split.cards).sort((a, b) => a.name.localeCompare(b.name, locale)),
    past: pick<VaultTicket>(split.past),
  };
}

/** A ticket is past from the day after its date — on the day itself it still stands at the top. */
export function isPastTicket(ticket: VaultTicket, today = localToday()): boolean {
  return ask<boolean>({ q: "isPast", ticket: t(ticket), today: t(today) });
}

/** For the filter pills: cards, and the tickets still to come (past ones stand folded and are not counted). */
export function countVaultCards(items: VaultCardItem[], today = localToday()): { cards: number; tickets: number } {
  return ask<{ cards: number; tickets: number }>({ q: "count", items: t(items), today: t(today) });
}

/** A ticket's day for its list badge, „Sa 14.11." — written in the app language (0.1.84), with the year when it is not this one. */
export function shortDay(date: string, locale: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  const wd = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(day).replace(/\.$/, "");
  const dm = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", ...yearIfOther(day) }).format(day);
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
    // A remote card may arrive before the cards module stands (card 0.134.5).
    accept: async (item) => {
      await whenCards();
      return isVaultCardItem(item);
    },
  });
}
