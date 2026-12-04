/**
 * Eingangs-Prüfung der Tag-Pakete (2944c #2/#21, 2944e #2).
 *
 * Termin-Einladung, Kind-Wunsch, Verwalter-Antwort, Gegenvorschlag und die
 * Termine einer Rückholung kamen als `JSON.parse(…) as …` herein und wurden so
 * abgelegt. Ein Paket ohne `startTime` brachte `a.startTime.localeCompare` zum
 * Absturz, ein Name als Objekt `.trim()`. (Die Terminanfrage gibt es seit 3300g
 * nicht mehr — ihre Pakete verwirft der Empfang ungeprüft, `p2p-manager.ts`.)
 * Der kaputte Eintrag lag danach im Speicher, reiste per Geräte-Sync auf die
 * eigenen anderen Geräte, und der Kalender stürzte dort genauso ab.
 *
 * Darum prüft jede Sorte hier VOR dem Ablegen: Typen, Datums- und Uhrzeit-Form,
 * Dauer, Spannen-Länge, Längen. Zurück kommt
 * ein frisches Objekt mit genau den bekannten Feldern, oder `null`.
 *
 * Was abgewiesen und was gekürzt wird:
 *  - STRUKTUR (Kennungen, Datum, Uhrzeit, Dauer, Sorte) wird abgewiesen — ein
 *    Termin ohne gültiges Datum ist kein Termin.
 *  - FREITEXT (Titel, Notiz, Ort, Name) wird auf seine Obergrenze gekürzt — eine
 *    zu lange Notiz ist kein Grund, die ganze Einladung zu verlieren.
 *
 * Namen laufen durch {@link wireName}: ein empfangener Name ist der
 * Schnappschuss des Absenders, nie meiner (0.1.60).
 *
 * Reine Funktionen ohne Speicher-Zugriff — darum auch aus dem Smoke prüfbar
 * (`tests/day-wire-guard.smoke.mjs`).
 *
 * N2 (cover 4023, card 5 5.78): the packet readers run in the core's cards
 * module (`core/src/cards/day/wire.rs`, part `wire`) — this file asks it; a
 * foreign packet crosses through {@link foreign}. Before the cards module
 * stands a packet reader throws `CoreNotReady` (card 0.134.5); the receive
 * handlers wait for `whenCards()` first. Since 4098 the small field checks
 * (`isYmd` … `parseRecurrenceFields`) are asked of the core too — their web
 * twin is gone: `loadInvitations` reads the stored invitations in the core
 * (part `invitations`, with `wire::is_*`), and no other caller had them. The
 * vectors (`day-wire.json`) are written through these askers.
 */
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { MAX_SPAN_DAYS } from "@/app/lib/event-span";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { askDay } from "@/app/lib/day-core";
import type {
  CalendarInviteMessage,
  CalendarProposalMessage,
  CalendarProposalResponseMessage,
  EventAlternativeProposalMessage,
} from "@/app/lib/p2p-manager";

/**
 * Das Urteil für ein Tag-Paket, das die Eingangs-Prüfung nicht passiert.
 * `never`: dasselbe Paket noch einmal geschickt fiele genauso durch.
 */
export const DAY_MALFORMED_WHY =
  "Das Paket hat nicht die Form seiner Sorte (Kennung, Datum, Uhrzeit, Dauer oder Zeit-Fenster fehlen oder sind unbrauchbar; `day-wire-guard.ts`). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";

export const WIRE_ID_MAX = 200;
export const TITLE_MAX = 300;
export const NOTE_MAX = 2000;
export const ADDRESS_MAX = 300;
export const NAME_MAX = 200;
export const RRULE_MAX = 500;
export const EXDATES_MAX = 400;
/** Eine Woche — länger ist kein Tages-Fenster mehr (mehrtägig läuft über `endDate`). */
export const CUSTOM_MINUTES_MAX = 7 * 24 * 60;
/**
 * Längste Spanne (`date` … `endDate`, Kalendertage inklusiv) eines empfangenen
 * Termins: das Sicherheitsnetz der Spannen-Logik ({@link MAX_SPAN_DAYS}, gut
 * zehn Jahre). Darüber ist es kein Termin mehr, sondern kaputte Daten.
 */
export const SPAN_DAYS_MAX = MAX_SPAN_DAYS;
/**
 * Längste Spanne eines WIEDERKEHRENDEN empfangenen Termins (3005): zwei Monate
 * — reicht für „Sommerferien jedes Jahr" (6–7 Wochen). Die Kosten einer Serie
 * mit Spanne wachsen im Quadrat: die Bereichs-Expansion schaut um die
 * Spannen-Länge zurück, und jedes Vorkommen darin bringt alle seine Tage mit.
 * Täglich mit {@link SPAN_DAYS_MAX} Tagen waren das 3660 × 3660 ≈ 13 Mio.
 * Tages-Stücke je Kalender-Ansicht — der Kalender stand eine Minute still, auf
 * jedem eigenen Gerät (Geräte-Sync). Mit 62 Tagen höchstens 62 × 62.
 */
export const RECURRING_SPAN_DAYS_MAX = 62;

const DURATIONS = ["15min", "30min", "1h", "2h", "allday", "custom"] as const;
export type WireDuration = (typeof DURATIONS)[number];

const ESC = "\u0000";

/**
 * A foreign value as it crosses to the core: keys starting with U+0000 get
 * one more in front — a sender's `{"\u0000u":1}` is never read as the
 * border's `undefined` mark (`day-core.ts`) — and `levels` = how deep the
 * rules look (1 = only the value's own type): a container at the last level
 * crosses empty, so a huge nested packet is not copied for nothing. An own
 * `__proto__` member stays a member.
 */
export function foreign(v: unknown, levels: number): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return levels <= 1 ? [] : v.map((x) => foreign(x, levels - 1));
  const out: Record<string, unknown> = {};
  if (levels <= 1) return out;
  for (const k of Object.keys(v)) {
    const key = k.startsWith(ESC) ? ESC + k : k;
    Object.defineProperty(out, key, { value: foreign((v as Record<string, unknown>)[k], levels - 1), enumerable: true, writable: true, configurable: true });
  }
  return out;
}

/** A packet read by the core (part `wire`): a fresh record, or `null`. */
function packet<T>(q: string, raw: unknown): T | null {
  return askDay<T | null>("wire", q, { raw: foreign(raw, 3) });
}

/** One field check of the core (part `wire`); a foreign value crosses through {@link foreign}. */
function field<T>(q: string, args: Record<string, unknown>): T {
  return askDay<T>("wire", q, args);
}

/** `YYYY-MM-DD` mit gültigem Monat und Tag (auch 31.02. fällt durch). */
export function isYmd(v: unknown): v is string {
  return field<boolean>("isYmd", { v: foreign(v, 1) });
}

/** `HH:mm`, 00:00–23:59. */
export function isHm(v: unknown): v is string {
  return field<boolean>("isHm", { v: foreign(v, 1) });
}

/** Eine Kennung (Termin, Gerät, Anfrage): Text, 1–200 Zeichen, keine Steuerzeichen. */
export function isWireId(v: unknown): v is string {
  return field<boolean>("isWireId", { v: foreign(v, 1) });
}

export function isWireDuration(v: unknown): v is WireDuration {
  return field<boolean>("isWireDuration", { v: foreign(v, 1) });
}

/** Ein empfangener Name — Marke über {@link wireName}, gekürzt. */
export function wireNameCapped(v: unknown): ShareableName {
  return wireName(field<string>("nameCapped", { v: foreign(v, 1) }));
}

/** Kalendertage von `date` bis `endDate`, beide inklusiv (`YYYY-MM-DD`). */
export function spanDayCount(date: string, endDate: string): number {
  return field<number>("spanDayCount", { date: foreign(date, 1), endDate: foreign(endDate, 1) });
}

/**
 * Liegt die Spanne eines Termins in ihrer Grenze ({@link SPAN_DAYS_MAX}, mit
 * Serie {@link RECURRING_SPAN_DAYS_MAX})? Ohne `endDate` (oder nicht nach
 * `date`) gibt es keine Spanne — dann immer ja.
 */
export function isSpanWithinLimit(date: unknown, endDate: unknown, rrule?: unknown): boolean {
  return field<boolean>("spanWithin", { date: foreign(date, 1), endDate: foreign(endDate, 1), rrule: foreign(rrule, 1) });
}

/**
 * Die Wiederholungs- und Spannen-Felder eines Termins (2944c #9). `null` =
 * vorhanden, aber kaputt — dann wird das ganze Paket abgewiesen, statt still
 * einen Einzeltermin daraus zu machen.
 */
export function parseRecurrenceFields(o: Record<string, unknown>, date: string): {
  rrule?: string;
  exdates?: string[];
  skipDays?: string[];
  endDate?: string;
  spanMode?: "daily" | "continuous";
  customDurationMinutes?: number;
} | null {
  return field("recurrence", { o: foreign(o, 3), date: foreign(date, 1) });
}

// ── Termin-Einladung ─────────────────────────────────────────────────────────

export function parseCalendarInvite(raw: unknown): CalendarInviteMessage | null {
  return packet("invite", raw);
}

// ── Kind-Wunsch und Verwalter-Antwort (1083) ─────────────────────────────────

export function parseCalendarProposal(raw: unknown): CalendarProposalMessage | null {
  return packet("proposal", raw);
}

export function parseCalendarProposalResponse(raw: unknown): CalendarProposalResponseMessage | null {
  return packet("proposalResponse", raw);
}

// ── Konflikt-Gegenvorschlag (1080b) ──────────────────────────────────────────

export function parseEventAlternativeProposal(raw: unknown): EventAlternativeProposalMessage | null {
  return packet("alternative", raw);
}

// ── Rückholung: eigener Termin aus der Einladungs-Kopie des Kontakts (901c) ──

/**
 * 2944c #21: ein zurückgeholter eigener Termin. Vorher wurden Datum und Uhrzeit
 * nur abgeschnitten (`slice`) und die Dauer ungeprüft übernommen — bis zu 200
 * kaputte Termine je Antwort landeten als EIGENE Termine im Kalender.
 */
export function parseResyncOwnEvent(raw: unknown): {
  eventId: string; title: string; date: string; startTime: string; duration: WireDuration;
  note?: string; address?: string; myStatus?: unknown;
  rrule?: string; exdates?: string[]; skipDays?: string[]; endDate?: string;
  spanMode?: "daily" | "continuous"; customDurationMinutes?: number;
} | null {
  const item = packet<NonNullable<ReturnType<typeof parseResyncOwnEvent>>>("resyncOwn", raw);
  // `myStatus` is carried, not read: the core answers its place, the value
  // is the sender's own (it crossed cut to the depth the rules look at).
  if (item) item.myStatus = (raw as { myStatus?: unknown }).myStatus;
  return item;
}

// ── Anhang-Kopf (11.20) ──────────────────────────────────────────────────────

/**
 * Form einer Anhang-Kennung (`newAttachmentId`: „att-" + 20 Hex). The core's
 * head reader holds the rule for what arrives (`is_attachment_id`,
 * `core/src/cards/circle/attachment_head.rs`); this twin stays as storage
 * glue: `putReceivedAttachment` checks the key right before the IndexedDB
 * write (4460df).
 */
export const ATTACHMENT_ID_RE = /^att-[0-9a-f]{20}$/;
/**
 * Pieces of one attachment at most (the core's `ATTACHMENT_MAX_CHUNKS`, which
 * the head reader applies): a piece carries 14 000 characters of data URL, 600
 * are some 8 MB — far above a compressed photo — and the receiver no longer
 * lays an array of four billion places.
 */
export const ATTACHMENT_MAX_CHUNKS = 600;
/* 4931u: a chunk's length bound (16,000 characters) is the core's (`core/src/cards/app/attach_rx.rs`). */

/**
 * The head of an attachment, before a single buffer is laid for it. Card 11
 * (4006): the reader runs in the core's start module
 * (`core/src/cards/circle/attachment_head.rs`) — the line asks it from the
 * first connection on: the id in attachment form, sender and container as
 * wire ids, the mime as a mime, the kind `group`/`task`, 1…600 pieces; a
 * malformed receipt id (2950q) is dropped, not the attachment.
 */
export function parseAttachmentStart(raw: unknown): {
  senderDeviceId: string; attachmentId: string; mime: string; groupId: string;
  scope?: "group" | "task"; totalChunks: number; ob?: string;
} | null {
  const text = JSON.stringify(raw);
  if (text === undefined) return null;
  return JSON.parse(queryCard<string>(CoreCard.Circle, { attachmentHead: { q: "read", head: text } })) as ReturnType<typeof parseAttachmentStart>;
}
