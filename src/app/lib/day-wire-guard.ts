/**
 * Eingangs-Prüfung der Tag-Pakete (2944c #2/#21, 2944e #2).
 *
 * Termin-Einladung, Kind-Wunsch, Verwalter-Antwort, Terminanfrage, Antwort,
 * Rückzug, Gegenvorschlag und die Termine einer Rückholung kamen als
 * `JSON.parse(…) as …` herein und wurden so abgelegt. Ein Paket ohne
 * `startTime` brachte `a.startTime.localeCompare` zum Absturz, eine Anfrage
 * ohne `candidates` `request.candidates.length`, ein Name als Objekt `.trim()`.
 * Der kaputte Eintrag lag danach im Speicher, reiste per Geräte-Sync auf die
 * eigenen anderen Geräte, und der Kalender stürzte dort genauso ab.
 *
 * Darum prüft jede Sorte hier VOR dem Ablegen: Typen, Datums- und Uhrzeit-Form,
 * Dauer, Spannen-Länge, Längen, höchstens {@link SLOT_CANDIDATES_MAX} Fenster. Zurück kommt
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
 */
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { MAX_SPAN_DAYS } from "@/app/lib/event-span";
import type {
  CalendarInviteMessage,
  CalendarProposalMessage,
  CalendarProposalResponseMessage,
  EventAlternativeProposalMessage,
  SlotCandidate,
  SlotRequestMessage,
  SlotResponseMessage,
  SlotWithdrawMessage,
} from "@/app/lib/p2p-manager";

/**
 * Das Urteil für ein Tag-Paket, das die Eingangs-Prüfung nicht passiert.
 * `never`: dasselbe Paket noch einmal geschickt fiele genauso durch.
 */
export const DAY_MALFORMED_WHY =
  "Das Paket hat nicht die Form seiner Sorte (Kennung, Datum, Uhrzeit, Dauer oder Zeit-Fenster fehlen oder sind unbrauchbar; `day-wire-guard.ts`). Dasselbe Paket noch einmal zu schicken ändert daran nichts.";

/** Höchstzahl Zeit-Fenster einer Terminanfrage. */
export const SLOT_CANDIDATES_MAX = 20;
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

const YMD_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// Keine Steuerzeichen in Kennungen — sie landen in Schlüsseln und Selektoren.
// eslint-disable-next-line no-control-regex
const ID_RE = /^[^\u0000-\u001f\u007f]+$/;
const RRULE_RE = /^[A-Z0-9=;,:+\-]+$/i;

const DURATIONS = ["15min", "30min", "1h", "2h", "allday", "custom"] as const;
export type WireDuration = (typeof DURATIONS)[number];

function obj(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/** `YYYY-MM-DD` mit gültigem Monat und Tag (auch 31.02. fällt durch). */
export function isYmd(v: unknown): v is string {
  if (typeof v !== "string" || !YMD_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** `HH:mm`, 00:00–23:59. */
export function isHm(v: unknown): v is string {
  return typeof v === "string" && HM_RE.test(v);
}

/** Eine Kennung (Termin, Gerät, Anfrage): Text, 1–200 Zeichen, keine Steuerzeichen. */
export function isWireId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= WIRE_ID_MAX && ID_RE.test(v);
}

export function isWireDuration(v: unknown): v is WireDuration {
  return typeof v === "string" && (DURATIONS as readonly string[]).includes(v);
}

/** Freitext auf seine Obergrenze gekürzt; kein Text → `undefined`. */
function text(v: unknown, max: number): string | undefined {
  return typeof v === "string" && v ? v.slice(0, max) : undefined;
}

/** Ein empfangener Name — Marke über {@link wireName}, gekürzt. */
export function wireNameCapped(v: unknown): ShareableName {
  return wireName(typeof v === "string" ? v.slice(0, NAME_MAX) : "");
}

function customMinutes(v: unknown): number | undefined | null {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0 || v > CUSTOM_MINUTES_MAX) return null;
  return v;
}

/** Kalendertage von `date` bis `endDate`, beide inklusiv (`YYYY-MM-DD`). */
export function spanDayCount(date: string, endDate: string): number {
  const at = (v: string) => {
    const [y, m, d] = v.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((at(endDate) - at(date)) / 86_400_000) + 1;
}

/**
 * Liegt die Spanne eines Termins in ihrer Grenze ({@link SPAN_DAYS_MAX}, mit
 * Serie {@link RECURRING_SPAN_DAYS_MAX})? Ohne `endDate` (oder nicht nach
 * `date`) gibt es keine Spanne — dann immer ja.
 */
export function isSpanWithinLimit(date: unknown, endDate: unknown, rrule?: unknown): boolean {
  if (!isYmd(date) || !isYmd(endDate) || endDate <= date) return true;
  const max = typeof rrule === "string" && rrule ? RECURRING_SPAN_DAYS_MAX : SPAN_DAYS_MAX;
  return spanDayCount(date, endDate) <= max;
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
  const out: {
    rrule?: string; exdates?: string[]; skipDays?: string[]; endDate?: string;
    spanMode?: "daily" | "continuous"; customDurationMinutes?: number;
  } = {};
  if (o.rrule !== undefined && o.rrule !== null && o.rrule !== "") {
    if (typeof o.rrule !== "string" || o.rrule.length > RRULE_MAX || !RRULE_RE.test(o.rrule)) return null;
    out.rrule = o.rrule;
  }
  if (o.exdates !== undefined && o.exdates !== null) {
    if (!Array.isArray(o.exdates) || o.exdates.length > EXDATES_MAX || !o.exdates.every(isYmd)) return null;
    if (o.exdates.length > 0) out.exdates = [...(o.exdates as string[])];
  }
  // 3196: ausgefallene Tage einer Spanne, getrennt von `exdates` — derselbe Rahmen.
  if (o.skipDays !== undefined && o.skipDays !== null) {
    if (!Array.isArray(o.skipDays) || o.skipDays.length > EXDATES_MAX || !o.skipDays.every(isYmd)) return null;
    if (o.skipDays.length > 0) out.skipDays = [...(o.skipDays as string[])];
  }
  if (o.endDate !== undefined && o.endDate !== null && o.endDate !== "") {
    if (!isYmd(o.endDate) || o.endDate < date) return null;
    // 3005: eine Spanne über ihre Grenze ist abgewiesen, nicht gekürzt — ein
    // still um Jahre kürzerer Termin wäre ein anderer Termin.
    if (!isSpanWithinLimit(date, o.endDate, out.rrule)) return null;
    if (o.endDate > date) out.endDate = o.endDate;
  }
  if (o.spanMode !== undefined && o.spanMode !== null) {
    if (o.spanMode !== "daily" && o.spanMode !== "continuous") return null;
    out.spanMode = o.spanMode;
  }
  const cm = customMinutes(o.customDurationMinutes);
  if (cm === null) return null;
  if (cm !== undefined) out.customDurationMinutes = cm;
  return out;
}

// ── Termin-Einladung ─────────────────────────────────────────────────────────

export function parseCalendarInvite(raw: unknown): CalendarInviteMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.eventId) || !isWireId(o.organizerDeviceId)) return null;
  if (!isYmd(o.date) || !isHm(o.startTime) || !isWireDuration(o.duration)) return null;
  if (o.blocked !== undefined && typeof o.blocked !== "boolean") return null;
  if (o.title !== undefined && o.title !== null && typeof o.title !== "string") return null;
  if (o.splitFrom !== undefined && o.splitFrom !== null && !isWireId(o.splitFrom)) return null;
  const rec = parseRecurrenceFields(o, o.date);
  if (!rec) return null;
  const blocked = o.blocked === true;
  return {
    _t: "calendar_invite",
    eventId: o.eventId,
    title: blocked ? "" : (text(o.title, TITLE_MAX) ?? ""),
    date: o.date,
    startTime: o.startTime,
    duration: o.duration,
    organizerDeviceId: o.organizerDeviceId,
    organizerName: wireNameCapped(o.organizerName),
    ...(blocked ? {} : {
      ...(text(o.note, NOTE_MAX) ? { note: text(o.note, NOTE_MAX) } : {}),
      ...(text(o.address, ADDRESS_MAX) ? { address: text(o.address, ADDRESS_MAX) } : {}),
    }),
    ...(blocked ? { blocked: true } : {}),
    ...rec,
    ...(isWireId(o.splitFrom) ? { splitFrom: o.splitFrom } : {}),
  };
}

// ── Kind-Wunsch und Verwalter-Antwort (1083) ─────────────────────────────────

export function parseCalendarProposal(raw: unknown): CalendarProposalMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.proposalId) || !isWireId(o.childDeviceId)) return null;
  if (!isYmd(o.date) || !isHm(o.startTime) || !isWireDuration(o.duration)) return null;
  if (typeof o.title !== "string") return null;
  const cm = customMinutes(o.customDurationMinutes);
  if (cm === null) return null;
  return {
    _t: "calendar_proposal",
    proposalId: o.proposalId,
    childDeviceId: o.childDeviceId,
    childName: wireNameCapped(o.childName),
    title: o.title.slice(0, TITLE_MAX),
    date: o.date,
    startTime: o.startTime,
    duration: o.duration,
    ...(cm !== undefined ? { customDurationMinutes: cm } : {}),
    ...(text(o.note, NOTE_MAX) ? { note: text(o.note, NOTE_MAX) } : {}),
  };
}

export function parseCalendarProposalResponse(raw: unknown): CalendarProposalResponseMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.proposalId) || !isWireId(o.parentDeviceId)) return null;
  if (typeof o.approved !== "boolean") return null;
  if (o.eventId !== undefined && o.eventId !== null && !isWireId(o.eventId)) return null;
  return {
    _t: "calendar_proposal_response",
    proposalId: o.proposalId,
    parentDeviceId: o.parentDeviceId,
    parentName: wireNameCapped(o.parentName),
    approved: o.approved,
    ...(text(o.declineNote, NOTE_MAX) ? { declineNote: text(o.declineNote, NOTE_MAX) } : {}),
    ...(isWireId(o.eventId) ? { eventId: o.eventId } : {}),
  };
}

// ── Terminanfrage (1080a) ────────────────────────────────────────────────────

export function parseSlotCandidate(raw: unknown): SlotCandidate | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isYmd(o.date) || !isHm(o.start) || !isHm(o.end) || o.start >= o.end) return null;
  return { date: o.date, start: o.start, end: o.end };
}

export function parseSlotRequest(raw: unknown): SlotRequestMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.requestId) || !isWireId(o.requesterDeviceId)) return null;
  if (!Array.isArray(o.candidates) || o.candidates.length === 0 || o.candidates.length > SLOT_CANDIDATES_MAX) return null;
  const candidates: SlotCandidate[] = [];
  for (const c of o.candidates) {
    const parsed = parseSlotCandidate(c);
    if (!parsed) return null;
    candidates.push(parsed);
  }
  if (o.allowCounter !== undefined && typeof o.allowCounter !== "boolean") return null;
  return {
    _t: "slot_request",
    requestId: o.requestId,
    requesterDeviceId: o.requesterDeviceId,
    requesterName: wireNameCapped(o.requesterName),
    candidates,
    ...(text(o.note, NOTE_MAX) ? { note: text(o.note, NOTE_MAX) } : {}),
    ...(typeof o.allowCounter === "boolean" ? { allowCounter: o.allowCounter } : {}),
  };
}

export function parseSlotResponse(raw: unknown): SlotResponseMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.requestId) || !isWireId(o.responderDeviceId)) return null;
  if (o.kind !== "accept" && o.kind !== "decline" && o.kind !== "counter") return null;
  const chosen = o.chosenSlot === undefined || o.chosenSlot === null ? undefined : parseSlotCandidate(o.chosenSlot);
  const counter = o.counterSlot === undefined || o.counterSlot === null ? undefined : parseSlotCandidate(o.counterSlot);
  if (chosen === null || counter === null) return null;
  // Eine Zusage ohne Fenster und ein Gegenvorschlag ohne Fenster sagen nichts.
  if (o.kind === "accept" && !chosen) return null;
  if (o.kind === "counter" && !counter) return null;
  if (o.eventId !== undefined && o.eventId !== null && !isWireId(o.eventId)) return null;
  return {
    _t: "slot_response",
    requestId: o.requestId,
    responderDeviceId: o.responderDeviceId,
    responderName: wireNameCapped(o.responderName),
    kind: o.kind,
    ...(chosen ? { chosenSlot: chosen } : {}),
    ...(counter ? { counterSlot: counter } : {}),
    ...(text(o.note, NOTE_MAX) ? { note: text(o.note, NOTE_MAX) } : {}),
    ...(o.kind === "accept" && isWireId(o.eventId) ? { eventId: o.eventId } : {}),
  };
}

export function parseSlotWithdraw(raw: unknown): SlotWithdrawMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.requestId) || !isWireId(o.requesterDeviceId)) return null;
  return { _t: "slot_withdraw", requestId: o.requestId, requesterDeviceId: o.requesterDeviceId };
}

// ── Konflikt-Gegenvorschlag (1080b) ──────────────────────────────────────────

export function parseEventAlternativeProposal(raw: unknown): EventAlternativeProposalMessage | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.eventId) || !isWireId(o.proposalId) || !isWireId(o.fromDeviceId)) return null;
  if (o.kind !== "counter" && o.kind !== "decline") return null;
  if (o.kind === "counter" && (!isYmd(o.counterDate) || !isHm(o.counterStartTime))) return null;
  if (o.counterDate !== undefined && o.counterDate !== null && !isYmd(o.counterDate)) return null;
  if (o.counterStartTime !== undefined && o.counterStartTime !== null && !isHm(o.counterStartTime)) return null;
  if (o.occurrenceDate !== undefined && o.occurrenceDate !== null && !isYmd(o.occurrenceDate)) return null;
  const minutes = customMinutes(o.counterDurationMinutes);
  if (minutes === null) return null;
  return {
    _t: "event_alternative_proposal",
    eventId: o.eventId,
    proposalId: o.proposalId,
    fromDeviceId: o.fromDeviceId,
    fromName: wireNameCapped(o.fromName),
    kind: o.kind,
    ...(isYmd(o.counterDate) ? { counterDate: o.counterDate } : {}),
    ...(isHm(o.counterStartTime) ? { counterStartTime: o.counterStartTime } : {}),
    ...(minutes !== undefined ? { counterDurationMinutes: minutes } : {}),
    ...(isYmd(o.occurrenceDate) ? { occurrenceDate: o.occurrenceDate } : {}),
    ...(text(o.note, NOTE_MAX) ? { note: text(o.note, NOTE_MAX) } : {}),
  };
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
  const o = obj(raw);
  if (!o) return null;
  if (!isWireId(o.eventId) || !isYmd(o.date) || !isHm(o.startTime) || !isWireDuration(o.duration)) return null;
  if (o.title !== undefined && o.title !== null && typeof o.title !== "string") return null;
  const rec = parseRecurrenceFields(o, o.date);
  if (!rec) return null;
  return {
    eventId: o.eventId,
    title: text(o.title, TITLE_MAX) ?? "",
    date: o.date,
    startTime: o.startTime,
    duration: o.duration,
    ...(text(o.note, NOTE_MAX) ? { note: text(o.note, NOTE_MAX) } : {}),
    ...(text(o.address, ADDRESS_MAX) ? { address: text(o.address, ADDRESS_MAX) } : {}),
    myStatus: o.myStatus,
    ...rec,
  };
}

// ── Anhang-Kopf (11.20) ──────────────────────────────────────────────────────

/** Form einer Anhang-Kennung (`newAttachmentId`: „att-" + 20 Hex). */
export const ATTACHMENT_ID_RE = /^att-[0-9a-f]{20}$/;
/**
 * Höchstzahl Stücke eines Anhangs. Ein Stück trägt 14 000 Zeichen DataURL; 600
 * sind gut 8 MB — weit über einem komprimierten Foto (`compressPhotoToDataUrl`),
 * und der Empfänger legt kein Feld mit vier Milliarden Plätzen mehr an.
 */
export const ATTACHMENT_MAX_CHUNKS = 600;
/** Ein Stück ist höchstens 14 000 Zeichen lang (`sendAttachment`); etwas Luft. */
export const ATTACHMENT_CHUNK_MAX_CHARS = 16_000;
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/i;

export function isAttachmentId(v: unknown): v is string {
  return typeof v === "string" && ATTACHMENT_ID_RE.test(v);
}

/** Der Kopf eines Anhangs, bevor dafür auch nur ein Puffer angelegt wird. */
export function parseAttachmentStart(raw: unknown): {
  senderDeviceId: string; attachmentId: string; mime: string; groupId: string;
  scope?: "group" | "task"; totalChunks: number; ob?: string;
} | null {
  const o = obj(raw);
  if (!o) return null;
  if (!isAttachmentId(o.attachmentId) || !isWireId(o.senderDeviceId) || !isWireId(o.groupId)) return null;
  if (typeof o.mime !== "string" || !MIME_RE.test(o.mime)) return null;
  if (o.scope !== undefined && o.scope !== "group" && o.scope !== "task") return null;
  const n = o.totalChunks;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > ATTACHMENT_MAX_CHUNKS) return null;
  return {
    senderDeviceId: o.senderDeviceId,
    attachmentId: o.attachmentId,
    mime: o.mime,
    groupId: o.groupId,
    ...(o.scope ? { scope: o.scope as "group" | "task" } : {}),
    totalChunks: n,
    // 2950q: the receipt id travels with the head; a malformed one is dropped,
    // not the attachment — it then goes unacknowledged, as before 2950q.
    ...(isWireId(o._ob) ? { ob: o._ob } : {}),
  };
}
