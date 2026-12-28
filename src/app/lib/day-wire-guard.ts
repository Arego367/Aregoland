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
 * handlers wait for `whenCards()` first. The small field checks (`isYmd` …
 * `parseRecurrenceFields`) run inside the core only (`wire::is_*`).
 */
import { wireName } from "@/app/lib/shareable-name";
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
