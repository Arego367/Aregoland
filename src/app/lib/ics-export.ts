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
import { resolveSpan, shiftDate, fromMinutes } from "@/app/lib/event-span";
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
    .replace(/\r\n/g, "\\n")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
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
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Aktueller Zeitstempel als YYYYMMDDTHHMMSSZ (UTC). */
function nowStampUtc(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** Minute-genaues Addieren zu HH:mm; Tag-Übertrag liefert {time, dayOffset}. */
function addMinutes(time: string, minutes: number): { time: string; dayOffset: number } {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const dayOffset = Math.floor(total / (24 * 60));
  const rem = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  return { time: `${pad(Math.floor(rem / 60))}:${pad(rem % 60)}`, dayOffset };
}

function durationToMinutes(dur: CalendarEvent["duration"], custom?: number): number {
  switch (dur) {
    case "15min": return 15;
    case "30min": return 30;
    case "1h":    return 60;
    case "2h":    return 120;
    case "allday": return 0;
    case "custom": return custom ?? 60;
  }
}

/** RFC-5545 Line Folding: Zeilen > 75 Oktette werden mit CRLF + Space gefaltet. */
function foldLine(line: string): string {
  // Wir gehen von ASCII-vergleichbarem Charset aus; Umlaute sind UTF-8 mehrbyte-codiert,
  // werden hier aber pragmatisch wie ASCII gefaltet (Charcount). Für unseren Consumer-Mix
  // (Google/Outlook/Apple) hat sich das in der Praxis als robust erwiesen.
  if (line.length <= 75) return line;
  const parts: string[] = [];
  let i = 0;
  while (i < line.length) {
    const chunk = i === 0 ? line.slice(i, i + 75) : line.slice(i, i + 74);
    parts.push(chunk);
    i += chunk.length;
  }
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
  lines.push(`UID:${ev.uid}`);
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
  if (ev.rrule) lines.push(`RRULE:${ev.rrule}`);
  if (ev.exdates && ev.exdates.length > 0) {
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
  const minutes = durationToMinutes(ev.duration, ev.customDurationMinutes);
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
  // Notiz). expandRecurrence respektiert exdates und kappt unendliche Serien am
  // rangeEnd, sodass kein Muster und kein Enddatum nach außen dringt.
  if (shielded && ev.rrule) {
    const occurrences = expandRecurrence(ev.date, ev.rrule, rangeStart, rangeEnd, ev.exdates);
    const out: string[] = [];
    for (const occ of occurrences) {
      const { dtstart, dtend, isAllDay } = eventTimes(ev, occ);
      out.push(...buildVEvent({
        uid: `${baseUid.replace(/@aregoland$/, "")}-${dateBasic(occ)}@aregoland`,
        dtstart,
        dtend,
        isDate: isAllDay,
      }, dtstamp));
    }
    return out;
  }

  // Tages-Fenster über mehrere Tage (5.4.4): „3.–5. August, 9–17" heißt bei uns
  // drei Mal 9–17 mit freien Nächten. In .ics gibt es dafür keine EINE Spanne —
  // DTSTART/DTEND bedeuten dort immer durchgehend. Wir schreiben darum ein
  // VEVENT je Tag der Spanne (eigene UID je Tag). Gewählt gegen die tägliche
  // RRULE mit UNTIL, weil ein Termin Spanne UND Wiederholung tragen darf
  // („jede Woche drei Tage am Stück"): das RRULE-Feld ist dann schon belegt,
  // und jeder Tag bekommt hier stattdessen dieselbe Wiederholung mit seinem
  // eigenen Startdatum. So sieht der Empfänger in Google/Outlook genau die
  // Zeiten, die der Nutzer bei uns sieht.
  const span = resolveSpan(ev);
  const startDays = span.continuous || span.dayCount === 1
    ? [ev.date]
    : Array.from({ length: span.dayCount }, (_, i) => shiftDate(ev.date, i));

  const out: string[] = [];
  for (const day of startDays) {
    const { dtstart, dtend, isAllDay } = eventTimes(ev, day);
    out.push(...buildVEvent({
      uid: startDays.length > 1 ? `${baseUid.replace(/@aregoland$/, "")}-${dateBasic(day)}@aregoland` : baseUid,
      dtstart,
      dtend,
      isDate: isAllDay,
      summary: shielded ? undefined : ev.title,
      description: shielded ? undefined : ev.note,
      location:    shielded ? undefined : ev.address,
      rrule: ev.rrule,
      exdates: ev.exdates,
      exdateValueIsDate: isAllDay,
      exdateTime: ev.startTime,
    }, dtstamp));
  }
  return out;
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
    description: `Raum: ${se.spaceName}`,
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

function buildBirthdayVevent(bd: CalendarBirthday, dtstamp: string, rangeStart: string): string[] {
  const md = bd.date; // "MM-DD"
  // Anker-Jahr: bevorzugt der Geburtsjahr (für korrekte Alters-Anzeige in fremden Kalendern),
  // sonst rangeStart-Jahr.
  const anchorYear = bd.year ?? parseInt(rangeStart.slice(0, 4), 10);
  const dtstart = dateBasic(`${anchorYear}-${md}`);
  const dtend = dateBasic(addDays(`${anchorYear}-${md}`, 1));
  return buildVEvent({
    uid: `birthday-${bd.id}@aregoland`,
    dtstart,
    dtend,
    isDate: true,
    summary: `🎂 ${bd.name}`,
    description: bd.note,
    rrule: "FREQ=YEARLY",
  }, dtstamp);
}

function buildBlockVevent(
  block: TimeBlock,
  dtstamp: string,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  if (!block.daysOfWeek || block.daysOfWeek.length === 0) return [];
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
  const anchorIso = `${anchorDate.getUTCFullYear()}-${pad(anchorDate.getUTCMonth() + 1)}-${pad(anchorDate.getUTCDate())}`;

  const byday = block.daysOfWeek.map(blockDayToByDay).join(",");
  const untilStamp = `${dateBasic(rangeEnd)}T235959`;
  const rrule = `FREQ=WEEKLY;BYDAY=${byday};UNTIL=${untilStamp}`;

  const dtstart = dateTimeBasic(anchorIso, block.startTime);
  const endMinutes = (parseInt(block.endTime.split(":")[0], 10) * 60 + parseInt(block.endTime.split(":")[1], 10))
                    - (parseInt(block.startTime.split(":")[0], 10) * 60 + parseInt(block.startTime.split(":")[1], 10));
  const { time: endTime, dayOffset } = addMinutes(block.startTime, Math.max(0, endMinutes));
  const dtend = dateTimeBasic(dayOffset > 0 ? addDays(anchorIso, dayOffset) : anchorIso, endTime);

  // Ausnahmen → EXDATE (nur die Anfangs-Tage; Ausnahme-Bereiche werden expandiert)
  const exdates: string[] = [];
  if (block.exceptions && block.exceptions.length > 0) {
    for (const ex of block.exceptions) {
      let cur = ex.startDate;
      while (cur <= ex.endDate) {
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
  const startMin = parseInt(block.startTime.split(":")[0], 10) * 60 + parseInt(block.startTime.split(":")[1], 10);
  const endMin = parseInt(block.endTime.split(":")[0], 10) * 60 + parseInt(block.endTime.split(":")[1], 10);
  const { time: endTime, dayOffset } = addMinutes(block.startTime, Math.max(0, endMin - startMin));

  const lines: string[] = [];
  for (const ex of block.exceptions) {
    if (!ex.substituteBlockId) continue;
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
