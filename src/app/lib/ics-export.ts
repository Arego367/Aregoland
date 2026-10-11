/**
 * .ics-Datei-Export — generiert RFC-5545 iCalendar-Dateien aus dem persönlichen
 * Kalender (Events, Geburtstage, Zeitblöcke) inkl. Layer-Auswahl und Zeitraum.
 *
 * Designprinzipien:
 *   - Wiederkehrende Events werden als RRULE übernommen, **nicht** expandiert.
 *   - Privacy-Shield-Events (siehe 5.16): SUMMARY/LOCATION/DESCRIPTION werden
 *     weggelassen — der Slot bleibt als „belegt" sichtbar, der Inhalt nicht.
 *   - Zeiten werden als Wand-Uhr-Werte ohne TZID emittiert (Floating Time),
 *     symmetrisch zu unserem .ics-Import (`ics-import.ts`).
 *   - Geburtstage werden als ganztägige VEVENTs mit RRULE:FREQ=YEARLY angelegt.
 *   - Zeitblöcke werden pro `daysOfWeek`-Wochentag als wöchentliches VEVENT mit
 *     RRULE:FREQ=WEEKLY;BYDAY=… angelegt; Ausnahmen werden als EXDATE eingetragen.
 */

import type {
  CalendarEvent,
  CalendarBirthday,
  TimeBlock,
} from "@/app/types";
import type { SubscribedEvent } from "@/app/lib/calendar-subscriptions";
import { expandRecurrence } from "@/app/lib/rrule";
import {
  resolveSpan, shiftDate, fromMinutes, toMinutes, durationMinutesOf, instanceStartsInRange, skippedDaySet,
} from "@/app/lib/event-span";
import { exceptionOn, resolveBlockOnDate } from "@/app/lib/block-substitute";

const PRODID = "-//Aregoland//Kalender 1.0//DE";
const CRLF = "\r\n";

export type ExportContentType = "events" | "birthdays" | "blocks";

export interface SpaceEventSnapshot {
  spaceId: string;
  spaceName: string;
  postId: string;
  title: string;
  date: string;       // YYYY-MM-DD
  time: string;       // HH:mm, "00:00" für ganztägig
  location?: string;
}

export interface IcsExportInput {
  /** Eigene Termine (CalendarEvent-Storage). */
  ownEvents: CalendarEvent[];
  /** Termine aus Räumen (Posts mit badge=event), gruppiert nach spaceId. */
  spaceEvents: SpaceEventSnapshot[];
  /** Termine aus abonnierten Community-Kalendern, gruppiert nach spaceId. */
  subscribedEvents: Array<SubscribedEvent & { spaceId: string }>;
  /** Geburtstage. */
  birthdays: CalendarBirthday[];
  /** Zeitblöcke. */
  blocks: TimeBlock[];
  /** Inhaltstypen, die exportiert werden sollen. */
  contentTypes: Set<ExportContentType>;
  /** IDs der ausgewählten Layer — siehe {@link LayerId}. */
  selectedLayerIds: Set<string>;
  /** Zeitraum-Filter — YYYY-MM-DD, inklusiv. */
  rangeStart: string;
  rangeEnd: string;
}

/** Stabile Layer-IDs für die Auswahl-UI. */
export const PERSONAL_LAYER_ID = "personal";
export const spaceLayerId = (spaceId: string) => `space:${spaceId}`;
export const subscriptionLayerId = (spaceId: string) => `sub:${spaceId}`;

// ── Escaping / Formatting ────────────────────────────────────────────────────

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\n|\r/g, "\\n") // a lone CR would end the line, too
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    // Other control characters are not allowed in TEXT (RFC 5545 §3.3.11).
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/**
 * An RRULE goes out only when it is made of the characters a recurrence rule
 * has (letters, digits, `=;,+-:`). The rule can come from a foreign file
 * (import keeps it raw); one carrying a line break would otherwise inject its
 * own properties into the exported VEVENT (2944b #17).
 */
function safeRRule(rrule: string | undefined): string | undefined {
  if (!rrule) return undefined;
  const r = rrule.trim().replace(/^RRULE:/i, "");
  return /^[A-Za-z0-9=;,+\-:]+$/.test(r) ? r : undefined;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

/** YYYYMMDD aus YYYY-MM-DD. */
function dateBasic(iso: string): string {
  return iso.replace(/-/g, "");
}

/** YYYYMMDDTHHMMSS aus YYYY-MM-DD + HH:mm. */
function dateTimeBasic(date: string, time: string): string {
  return `${dateBasic(date)}T${time.replace(":", "")}00`;
}

/** Heute + N Tage als YYYY-MM-DD. */
function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d + days); // setUTCFullYear keeps years 0..99
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Aktueller Zeitstempel als YYYYMMDDTHHMMSSZ (UTC). */
function nowStampUtc(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** Minute-genaues Addieren zu HH:mm; Tag-Übertrag liefert {time, dayOffset}. */
function addMinutes(time: string, minutes: number): { time: string; dayOffset: number } {
  const total = toMinutes(time) + minutes;
  const dayOffset = Math.floor(total / (24 * 60));
  const rem = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return { time: `${pad(Math.floor(rem / 60))}:${pad(rem % 60)}`, dayOffset };
}

/** UTF-8 length of one code point (a lone surrogate goes out as U+FFFD = 3). */
function utf8Length(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp < 0x80) return 1;
  if (cp < 0x800) return 2;
  if (cp < 0x10000) return 3;
  return 4;
}

/**
 * RFC-5545 Line Folding: Zeilen > 75 OKTETTE werden mit CRLF + Space gefaltet
 * (die Folgezeile trägt das Leerzeichen, also 74 Oktette Inhalt). Gezählt wird
 * in UTF-8-Bytes und geschnitten nur zwischen ganzen Zeichen — nach UTF-16-
 * Einheiten gezählt wurden Zeilen mit Umlauten zu lang, und ein Emoji konnte
 * mitten im Ersatzpaar zerschnitten werden (2944b #17).
 */
function foldLine(line: string): string {
  if (line.length <= 25) return line; // ≤ 25 UTF-16 units are ≤ 75 octets
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const len = utf8Length(ch);
    if (bytes + len > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
      limit = 74;
    }
    current += ch;
    bytes += len;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

// ── VEVENT-Builder ────────────────────────────────────────────────────────────

interface VEventInput {
  uid: string;
  dtstart: string;
  dtend?: string;
  /** Setzt VALUE=DATE statt VALUE=DATE-TIME. */
  isDate?: boolean;
  summary?: string;
  description?: string;
  location?: string;
  rrule?: string;
  exdates?: string[];
  /** EXDATE-Werte als YYYY-MM-DD (für ganztägig) oder YYYY-MM-DD + Originalzeit. */
  exdateValueIsDate?: boolean;
  /** Startzeit HH:mm der Instanz — bei getakteten Events Pflicht, damit der
   *  EXDATE-Wert exakt mit der RRULE-Instanz übereinstimmt (RFC 5545). */
  exdateTime?: string;
}

function buildVEvent(ev: VEventInput, dtstamp: string): string[] {
  const lines: string[] = ["BEGIN:VEVENT"];
  lines.push(`UID:${escapeText(ev.uid)}`);
  lines.push(`DTSTAMP:${dtstamp}`);
  if (ev.isDate) {
    lines.push(`DTSTART;VALUE=DATE:${ev.dtstart}`);
    if (ev.dtend) lines.push(`DTEND;VALUE=DATE:${ev.dtend}`);
  } else {
    lines.push(`DTSTART:${ev.dtstart}`);
    if (ev.dtend) lines.push(`DTEND:${ev.dtend}`);
  }
  if (ev.summary) lines.push(`SUMMARY:${escapeText(ev.summary)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
  if (ev.location) lines.push(`LOCATION:${escapeText(ev.location)}`);
  const rrule = safeRRule(ev.rrule);
  if (rrule) lines.push(`RRULE:${rrule}`);
  // EXDATE only next to a rule — without one it means nothing (or the wrong thing).
  if (rrule && ev.exdates && ev.exdates.length > 0) {
    const exdateTime = ev.exdateTime ?? "00:00";
    const fmt = ev.exdateValueIsDate
      ? (d: string) => dateBasic(d)
      : (d: string) => dateTimeBasic(d, exdateTime);
    const value = ev.exdates.map(fmt).join(",");
    lines.push(ev.exdateValueIsDate
      ? `EXDATE;VALUE=DATE:${value}`
      : `EXDATE:${value}`);
  }
  lines.push("END:VEVENT");
  return lines;
}

// ── Filter-Helpers ────────────────────────────────────────────────────────────

/** Unser TimeBlock-Modell: 0=Mo..6=So → RFC-5545 BYDAY. */
function blockDayToByDay(day: number): string {
  const map = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
  return map[day] ?? "MO";
}

/** Date in Range? Ein Event mit RRULE wird inkludiert, sofern seine erste
 *  Occurrence vor rangeEnd liegt (Bestand vor rangeStart-Wiederholungen einbeziehen). */
function eventInRange(ev: CalendarEvent, rangeStart: string, rangeEnd: string): boolean {
  if (ev.date > rangeEnd) return false;
  if (ev.rrule) return true;
  // Mehrtägig (5.4.4): ein Termin, der vor dem Fenster beginnt und hineinreicht,
  // gehört dazu — sonst fehlte im Export genau die laufende Schulung.
  return resolveSpan(ev).endDate >= rangeStart;
}

/** Geburtstag liegt im Bereich, wenn der MM-DD-Tag in irgendeinem Jahr zwischen
 *  rangeStart und rangeEnd vorkommt. Vereinfacht: prüfe für jedes Jahr im Range. */
function birthdayInRange(bd: CalendarBirthday, rangeStart: string, rangeEnd: string): boolean {
  const startYear = parseInt(rangeStart.slice(0, 4), 10);
  const endYear = parseInt(rangeEnd.slice(0, 4), 10);
  const md = bd.date; // "MM-DD"
  for (let y = startYear; y <= endYear; y++) {
    const date = `${y}-${md}`;
    if (date >= rangeStart && date <= rangeEnd) return true;
  }
  return false;
}

// ── Main Generator ────────────────────────────────────────────────────────────

export function generateIcs(input: IcsExportInput): string {
  const dtstamp = nowStampUtc();
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  // Termine — eigene
  if (input.contentTypes.has("events") && input.selectedLayerIds.has(PERSONAL_LAYER_ID)) {
    for (const ev of input.ownEvents) {
      if (!eventInRange(ev, input.rangeStart, input.rangeEnd)) continue;
      lines.push(...buildEventVevent(ev, dtstamp, input.rangeStart, input.rangeEnd));
    }
  }

  // Termine — Räume (pro Layer)
  if (input.contentTypes.has("events")) {
    for (const se of input.spaceEvents) {
      if (!input.selectedLayerIds.has(spaceLayerId(se.spaceId))) continue;
      if (se.date < input.rangeStart || se.date > input.rangeEnd) continue;
      lines.push(...buildSpaceEventVevent(se, dtstamp));
    }
  }

  // Termine — abonnierte Community-Kalender
  if (input.contentTypes.has("events")) {
    for (const se of input.subscribedEvents) {
      if (!input.selectedLayerIds.has(subscriptionLayerId(se.spaceId))) continue;
      if (se.event_date < input.rangeStart || se.event_date > input.rangeEnd) continue;
      lines.push(...buildSubscribedEventVevent(se, dtstamp));
    }
  }

  // Geburtstage
  if (input.contentTypes.has("birthdays") && input.selectedLayerIds.has(PERSONAL_LAYER_ID)) {
    for (const bd of input.birthdays) {
      if (!birthdayInRange(bd, input.rangeStart, input.rangeEnd)) continue;
      lines.push(...buildBirthdayVevent(bd, dtstamp, input.rangeStart));
    }
  }

  // Zeitblöcke
  if (input.contentTypes.has("blocks") && input.selectedLayerIds.has(PERSONAL_LAYER_ID)) {
    for (const block of input.blocks) {
      lines.push(...buildBlockVevent(block, dtstamp, input.rangeStart, input.rangeEnd));
      lines.push(...buildSubstituteVevents(block, input.blocks, dtstamp, input.rangeStart, input.rangeEnd));
    }
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}

/**
 * DTSTART/DTEND eines Events für ein konkretes Datum (Wand-Uhr, Floating Time).
 *
 * `date` ist der Tag, an dem dieses VEVENT beginnt. Bei einem durchgehenden
 * mehrtägigen Termin (5.4.4) reicht DTEND bis zum letzten Tag der Spanne;
 * beim Tages-Fenster beschreibt jeder Aufruf nur EINEN Tag (der Aufrufer
 * schreibt dann ein VEVENT je Tag, siehe `buildEventVevent`).
 */
function eventTimes(ev: CalendarEvent, date: string): { dtstart: string; dtend: string; isAllDay: boolean } {
  const isAllDay = ev.duration === "allday";
  const span = resolveSpan(ev, date);
  if (isAllDay) {
    // DTEND ist bei VALUE=DATE exklusiv (RFC 5545): der Tag NACH dem letzten.
    const lastDay = span.continuous ? span.endDate : date;
    return { dtstart: dateBasic(date), dtend: dateBasic(addDays(lastDay, 1)), isAllDay };
  }
  const minutes = durationMinutesOf(ev.duration, ev.customDurationMinutes);
  const dtstart = dateTimeBasic(date, ev.startTime);
  if (span.continuous && span.dayCount > 1) {
    // Durchgehend: ein Block bis zur Bis-Uhr am letzten Tag der Spanne.
    return { dtstart, dtend: dateTimeBasic(span.endDate, fromMinutes(span.endMin)), isAllDay };
  }
  const { time: endTime, dayOffset } = addMinutes(ev.startTime, minutes);
  const dtend = dateTimeBasic(dayOffset > 0 ? addDays(date, dayOffset) : date, endTime);
  return { dtstart, dtend, isAllDay };
}

function buildEventVevent(
  ev: CalendarEvent,
  dtstamp: string,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  const shielded = ev.shielded === true;
  const baseUid = ev.id.startsWith("ics:") ? ev.id.slice(4) : `${ev.id}@aregoland`;

  // Abgeschirmte wiederkehrende Termine (Aufgabe 166, Aras-Entscheidung): der
  // Empfänger der .ics-Datei darf NUR sehen, dass eine Zeit belegt ist — niemals
  // das WANN/den Takt. Deshalb wird die Serie KEINE RRULE/EXDATE mitschreiben,
  // sondern im Export-Fenster [rangeStart, rangeEnd] in einzelne, anonyme
  // Belegt-Blöcke aufgelöst (jede Instanz ein eigener VEVENT, ohne Titel/Ort/
  // Notiz). Die Bereichs-Expansion respektiert exdates und kappt unendliche
  // Serien am rangeEnd, sodass kein Muster und kein Enddatum nach außen dringt.
  //
  // Tages-Fenster über mehrere Tage (5.4.4): „3.–5. August, 9–17" heißt bei uns
  // drei Mal 9–17 mit freien Nächten. In .ics gibt es dafür keine EINE Spanne —
  // DTSTART/DTEND bedeuten dort immer durchgehend. Darum ein VEVENT je Tag der
  // Spanne (eigene UID je Tag). Trägt so ein Termin AUCH eine Wiederholung,
  // kann kein Tag dieselbe RRULE tragen: BYDAY/BYMONTHDAY und EXDATE gehören zum
  // ersten Tag und lägen für Tag 2, 3 … daneben (2944b #16). Dann wird — wie
  // beim abgeschirmten Termin — im Export-Fenster in einzelne Tage aufgelöst.
  const span = resolveSpan(ev);
  const multiWindow = !span.continuous && span.dayCount > 1;
  // Ausgefallene Tage einer Spanne (`skipDays`, 3196; Bestand in `exdates`).
  const exSet = skippedDaySet(ev);
  const plainUid = baseUid.replace(/@aregoland$/, "");

  if (ev.rrule && (shielded || multiWindow)) {
    const out: string[] = [];
    for (const occ of instanceStartsInRange(ev, rangeStart, rangeEnd)) {
      for (const day of windowStartDays(ev, occ)) {
        if (day < rangeStart || day > rangeEnd || exSet.has(day)) continue;
        const { dtstart, dtend, isAllDay } = eventTimes(ev, day);
        out.push(...buildVEvent({
          uid: `${plainUid}-${dateBasic(day)}@aregoland`,
          dtstart,
          dtend,
          isDate: isAllDay,
          summary: shielded ? undefined : ev.title,
          description: shielded ? undefined : ev.note,
          location: shielded ? undefined : ev.address,
        }, dtstamp));
      }
    }
    return out;
  }

  // Ohne Wiederholung: ein VEVENT je Fenster-Tag; ein ausgefallener Tag
  // (exdates, Card 5.25) fehlt einfach.
  const startDays = multiWindow
    ? windowStartDays(ev, ev.date).filter((day) => !exSet.has(day))
    : [ev.date];

  const out: string[] = [];
  for (const day of startDays) {
    const { dtstart, dtend, isAllDay } = eventTimes(ev, day);
    out.push(...buildVEvent({
      uid: multiWindow ? `${plainUid}-${dateBasic(day)}@aregoland` : baseUid,
      dtstart,
      dtend,
      isDate: isAllDay,
      summary: shielded ? undefined : ev.title,
      description: shielded ? undefined : ev.note,
      location:    shielded ? undefined : ev.address,
      rrule: multiWindow ? undefined : ev.rrule,
      exdates: multiWindow ? undefined : ev.exdates,
      exdateValueIsDate: isAllDay,
      exdateTime: ev.startTime,
    }, dtstamp));
  }
  return out;
}

/**
 * The days on which a daily window of the occurrence starting at
 * `instanceDate` begins. One for a single-day or continuous event; one per day
 * of the span for a daily window — except that an overnight window does not
 * start again on the last day, which only runs out (5.4.4 form B).
 */
function windowStartDays(ev: CalendarEvent, instanceDate: string): string[] {
  const span = resolveSpan(ev, instanceDate);
  if (span.continuous || span.dayCount === 1) return [instanceDate];
  const count = span.overnight ? span.dayCount - 1 : span.dayCount;
  return Array.from({ length: count }, (_, i) => shiftDate(instanceDate, i));
}

function buildSpaceEventVevent(se: SpaceEventSnapshot, dtstamp: string): string[] {
  const isAllDay = !se.time || se.time === "00:00";
  let dtstart: string;
  let dtend: string;
  if (isAllDay) {
    dtstart = dateBasic(se.date);
    dtend = dateBasic(addDays(se.date, 1));
  } else {
    dtstart = dateTimeBasic(se.date, se.time);
    const { time: endTime, dayOffset } = addMinutes(se.time, 60);
    dtend = dateTimeBasic(dayOffset > 0 ? addDays(se.date, dayOffset) : se.date, endTime);
  }
  return buildVEvent({
    uid: `space-${se.spaceId}-${se.postId}@aregoland`,
    dtstart,
    dtend,
    isDate: isAllDay,
    summary: se.title,
    description: `Haus: ${se.spaceName}`,
    location: se.location,
  }, dtstamp);
}

function buildSubscribedEventVevent(
  se: SubscribedEvent & { spaceId: string },
  dtstamp: string,
): string[] {
  const time = se.event_time && se.event_time.length >= 4 ? se.event_time : "00:00";
  const isAllDay = !se.event_time;
  let dtstart: string;
  let dtend: string;
  if (isAllDay) {
    dtstart = dateBasic(se.event_date);
    dtend = dateBasic(addDays(se.event_date, 1));
  } else {
    dtstart = dateTimeBasic(se.event_date, time);
    const { time: endTime, dayOffset } = addMinutes(time, 60);
    dtend = dateTimeBasic(dayOffset > 0 ? addDays(se.event_date, dayOffset) : se.event_date, endTime);
  }
  return buildVEvent({
    uid: `sub-${se.spaceId}-${se.post_id}@aregoland`,
    dtstart,
    dtend,
    isDate: isAllDay,
    summary: se.title,
    location: se.event_location ?? undefined,
  }, dtstamp);
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function buildBirthdayVevent(bd: CalendarBirthday, dtstamp: string, rangeStart: string): string[] {
  const md = bd.date; // "MM-DD"
  if (!/^\d{2}-\d{2}$/.test(md)) return [];
  // Anker-Jahr: bevorzugt der Geburtsjahr (für korrekte Alters-Anzeige in fremden Kalendern),
  // sonst rangeStart-Jahr.
  let anchorYear = bd.year ?? parseInt(rangeStart.slice(0, 4), 10);
  // 29. Februar: DTSTART muss ein echtes Datum sein (20270229 gibt es nicht).
  // Anker im letzten Schaltjahr davor, und die Regel nennt „letzter Tag im
  // Februar" — so steht der Geburtstag auch in Nicht-Schaltjahren da (am 28.),
  // statt nur alle vier Jahre.
  const leapDay = md === "02-29";
  if (leapDay) while (!isLeapYear(anchorYear)) anchorYear -= 1;
  const anchor = `${String(anchorYear).padStart(4, "0")}-${md}`;
  return buildVEvent({
    uid: `birthday-${bd.id}@aregoland`,
    dtstart: dateBasic(anchor),
    dtend: dateBasic(addDays(anchor, 1)),
    isDate: true,
    summary: `🎂 ${bd.name}`,
    description: bd.note,
    rrule: leapDay ? "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" : "FREQ=YEARLY",
  }, dtstamp);
}

/**
 * Length of a block in minutes. A block whose end lies before its start runs
 * over midnight (22:00–06:00 = 8 h); end = start is no block at all (0).
 */
function blockMinutes(block: TimeBlock): number {
  const diff = toMinutes(block.endTime) - toMinutes(block.startTime);
  return diff < 0 ? diff + 24 * 60 : diff;
}

function buildBlockVevent(
  block: TimeBlock,
  dtstamp: string,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (!block.daysOfWeek || block.daysOfWeek.length === 0) return [];
  const minutes = blockMinutes(block);
  if (minutes <= 0) return []; // nie aktiv — nichts zu exportieren
  // Anker: erster Tag im rangeStart-Range an dem block aktiv ist.
  // Wir mappen unser daysOfWeek-Schema (0=Mo..6=So) auf JS Date.getDay() (0=So..6=Sa)
  const jsTargets = new Set(block.daysOfWeek.map(d => (d + 1) % 7));
  const [ys, ms, ds] = rangeStart.split("-").map(Number);
  const anchorDate = new Date(Date.UTC(ys, ms - 1, ds));
  let safety = 0;
  while (!jsTargets.has(anchorDate.getUTCDay()) && safety < 7) {
    anchorDate.setUTCDate(anchorDate.getUTCDate() + 1);
    safety++;
  }
  const anchorIso = `${pad(anchorDate.getUTCFullYear(), 4)}-${pad(anchorDate.getUTCMonth() + 1)}-${pad(anchorDate.getUTCDate())}`;
  // Kein Block-Tag im Fenster (z.B. Fenster von einem Tag) → kein Eintrag;
  // sonst stünde ein DTSTART hinter dem eigenen UNTIL.
  if (!jsTargets.has(anchorDate.getUTCDay()) || anchorIso > rangeEnd) return [];

  const byday = block.daysOfWeek.map(blockDayToByDay).join(",");
  const untilStamp = `${dateBasic(rangeEnd)}T235959`;
  const rrule = `FREQ=WEEKLY;BYDAY=${byday};UNTIL=${untilStamp}`;

  const dtstart = dateTimeBasic(anchorIso, block.startTime);
  const { time: endTime, dayOffset } = addMinutes(block.startTime, minutes);
  const dtend = dateTimeBasic(dayOffset > 0 ? addDays(anchorIso, dayOffset) : anchorIso, endTime);

  // Ausnahmen → EXDATE (nur die Anfangs-Tage; Ausnahme-Bereiche werden expandiert)
  const exdates: string[] = [];
  if (block.exceptions && block.exceptions.length > 0) {
    for (const ex of block.exceptions) {
      // Nur der Teil im Export-Fenster: eine Ausnahme bis 9999 lief sonst über
      // Millionen Tage (2944b #17). Vor dem Anker gibt es kein Vorkommen.
      if (!isIsoDay(ex.startDate) || !isIsoDay(ex.endDate)) continue;
      let cur = ex.startDate < anchorIso ? anchorIso : ex.startDate;
      const last = ex.endDate > rangeEnd ? rangeEnd : ex.endDate;
      while (cur <= last) {
        // nur Tage in Block-daysOfWeek-Set werden EXDATEd
        const [y, m, d] = cur.split("-").map(Number);
        const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        if (jsTargets.has(js)) exdates.push(cur);
        cur = addDays(cur, 1);
      }
    }
  }

  return buildVEvent({
    uid: `block-${block.id}@aregoland`,
    dtstart,
    dtend,
    isDate: false,
    summary: `⏱ ${block.name}`,
    rrule,
    exdates: exdates.length > 0 ? exdates : undefined,
    exdateValueIsDate: false,
    exdateTime: block.startTime,
  }, dtstamp);
}

/**
 * Ersatz-Blöcke der Unterbrechungen (5.10.3) als eigene Einträge.
 *
 * Die Serie des Original-Blocks lässt diese Tage per EXDATE aus — ohne diese
 * Einträge fehlte im ausgelieferten Kalender genau das, was in der App an den
 * Tagen steht. Ein Eintrag PRO TAG statt einer zweiten Wochen-Serie: die Tage
 * stehen so exakt da, wo die App sie zeigt, auch wenn sich Ausnahmen
 * überschneiden — und jeder Fremd-Kalender versteht einen einzelnen Termin.
 */
function buildSubstituteVevents(
  block: TimeBlock,
  allBlocks: TimeBlock[],
  dtstamp: string,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (!block.daysOfWeek || block.daysOfWeek.length === 0) return [];
  if (!block.exceptions?.some((ex) => ex.substituteBlockId)) return [];

  const jsTargets = new Set(block.daysOfWeek.map((d) => (d + 1) % 7));
  const minutes = blockMinutes(block);
  if (minutes <= 0) return [];
  const { time: endTime, dayOffset } = addMinutes(block.startTime, minutes);

  const lines: string[] = [];
  for (const ex of block.exceptions) {
    if (!ex.substituteBlockId) continue;
    if (!isIsoDay(ex.startDate) || !isIsoDay(ex.endDate)) continue;
    let cur = ex.startDate < rangeStart ? rangeStart : ex.startDate;
    const last = ex.endDate > rangeEnd ? rangeEnd : ex.endDate;
    while (cur <= last) {
      const [y, m, d] = cur.split("-").map(Number);
      const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      if (jsTargets.has(js)) {
        const effective = resolveBlockOnDate(block, cur, allBlocks);
        // Bei sich überschneidenden Ausnahmen gewinnt die erste passende —
        // dieser Tag gehört also nur dann hierher, wenn es diese hier ist.
        if (effective && exceptionOn(block, cur)?.id === ex.id) {
          lines.push(...buildVEvent({
            uid: `blocksub-${block.id}-${ex.id}-${cur}@aregoland`,
            dtstart: dateTimeBasic(cur, block.startTime),
            dtend: dateTimeBasic(dayOffset > 0 ? addDays(cur, dayOffset) : cur, endTime),
            isDate: false,
            summary: `⏱ ${effective.name}`,
          }, dtstamp));
        }
      }
      cur = addDays(cur, 1);
    }
  }
  return lines;
}

/** A plain YYYY-MM-DD string (loops over exception ranges need a real bound). */
function isIsoDay(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// ── Range Presets ────────────────────────────────────────────────────────────

export type RangePreset = "thisYear" | "last12" | "next12" | "custom";

export function presetRange(preset: RangePreset, today = new Date()): { start: string; end: string } {
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (preset === "thisYear") {
    return { start: `${today.getFullYear()}-01-01`, end: `${today.getFullYear()}-12-31` };
  }
  if (preset === "last12") {
    const start = new Date(today); start.setFullYear(start.getFullYear() - 1);
    return { start: fmt(start), end: fmt(today) };
  }
  if (preset === "next12") {
    const end = new Date(today); end.setFullYear(end.getFullYear() + 1);
    return { start: fmt(today), end: fmt(end) };
  }
  return { start: fmt(today), end: fmt(today) };
}
