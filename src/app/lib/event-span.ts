/**
 * Mehrtägige Termine — reine Spannen-Logik für CalendarEvent (Card 5.4.4).
 *
 * Ein Termin hat ein Start-Datum (`date`) und optional ein End-Datum
 * (`endDate`, letzter Tag der Spanne, inklusiv). Start-Uhr (`startTime`) und
 * Dauer (`duration`/`customDurationMinutes`) beschreiben dabei ein
 * TAGES-Fenster, das an JEDEM Tag der Spanne gilt — kein durchgehender Balken
 * von Anfang bis Ende. „Schulung 3.–5. August, 9–17" ist also drei Mal 9–17
 * mit freien Nächten dazwischen, nicht ein Block über 56 Stunden.
 *
 * Drei Formen, die diese Datei auseinanderhält:
 *
 *   A  Tagesfenster              startMin … endMin an jedem Tag der Spanne.
 *   B  Tagesfenster über Nacht   Endet das Fenster nach 24:00 (20:00 + 10 Std),
 *                                läuft es in den Folgetag: erster Tag ab 20:00
 *                                bis Mitternacht, Folgetag 00:00–06:00 und
 *                                abends wieder ab 20:00. Der letzte Tag der
 *                                Spanne läuft nur noch aus und fängt abends
 *                                nicht erneut an.
 *   C  Durchgehend               Ein Block von Anfang bis Ende, Nächte
 *                                inklusive (`spanMode: 'continuous'`). Zwei
 *                                Quellen: ganztägig über mehrere Tage
 *                                (`duration === 'allday'`, Card 5.26) und der
 *                                .ics-Import — Google/Outlook meinen mit einer
 *                                Spanne immer durchgehend (Card 5.19).
 *
 * Bestandsdaten: Ein Termin ohne `endDate` ist eintägig wie bisher. Read-Path,
 * kein Migrations-Schreiblauf. Einzige Ableitung: eine Dauer über 24 Stunden
 * ohne `endDate` — so legte der alte .ics-Import Mehrtages-Termine ab — wird
 * als durchgehende Spanne gelesen statt am Tagesende abgeschnitten.
 *
 * Die Wiederholung (Card 5.5) bleibt daneben bestehen und wiederholt die ganze
 * Spanne: eine Spanne ist „drei Tage am Stück", eine Wiederholung „jeden
 * Dienstag".
 */

import type { CalendarEvent } from "../types";
import { expandRecurrence } from "./rrule";
import { parseDate, toDateStr } from "./calendar-grid";

export const MINUTES_PER_DAY = 1440;

/**
 * Sicherheitsnetz gegen kaputte Daten (Tippfehler im Jahr, fremder Import).
 * Kein Bedien-Limit: die Bereichs-Expansion schneidet ohnehin auf das sichtbare
 * Fenster zu, die Kappung greift nur bei Aufrufern, die alle Stücke wollen.
 */
export const MAX_SPAN_DAYS = 3660;

/** Ein Stück eines Termins an genau einem Kalendertag. */
export interface DaySegment {
  /** Tag, an dem dieses Stück liegt (YYYY-MM-DD). */
  date: string;
  /** Startdatum der Instanz — bei Serien das expandierte Vorkommen. */
  instanceDate: string;
  /** Beginn im Tag, Minuten ab 00:00 (0…1439). Bei ganztägig 0. */
  startMin: number;
  /** Ende im Tag, Minuten ab 00:00 (1…1440; 1440 = Mitternacht). */
  endMin: number;
  /** Ganztägig — gehört über das Zeitraster, nicht hinein. */
  allDay: boolean;
  /** Hier beginnt das Fenster (Tagesfenster-Anfang bzw. Spannen-Anfang). */
  startsHere: boolean;
  /** Hier endet das Fenster. */
  endsHere: boolean;
}

/** Die aufgelöste Spanne einer Instanz — Zwischenform für die Segmente. */
export interface ResolvedSpan {
  /** Erster Tag der Spanne. */
  startDate: string;
  /** Letzter Tag der Spanne (inklusiv, nie vor `startDate`). */
  endDate: string;
  /** Kalendertage der Spanne (>= 1). */
  dayCount: number;
  /** Beginn im Tag, Minuten ab 00:00. */
  startMin: number;
  /**
   * Ende im Tag, Minuten ab 00:00. Beim Tagesfenster das Ende des Fensters
   * (bei Überlauf am Folgetag), beim durchgehenden Termin das Ende am letzten
   * Tag der Spanne.
   */
  endMin: number;
  /** Tagesfenster läuft über Mitternacht (Form B). */
  overnight: boolean;
  /** Durchgehender Block statt Tagesfenster (Form C). */
  continuous: boolean;
  /** Ganztägig ohne Uhrzeiten. */
  allDay: boolean;
}

/** Minuten einer HH:mm-Uhrzeit ab 00:00. Unlesbares zählt als 00:00. */
export function toMinutes(time: string | undefined): number {
  if (!time) return 0;
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h)) return 0;
  return Math.max(0, Math.min(MINUTES_PER_DAY - 1, h * 60 + (Number.isFinite(m) ? m : 0)));
}

/** Minuten ab 00:00 als HH:mm. 1440 wird zu „24:00" (Tagesende). */
export function fromMinutes(min: number): string {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Ein Datum um `offset` Kalendertage verschieben (YYYY-MM-DD rein und raus). */
export function shiftDate(date: string, offset: number): string {
  const d = parseDate(date);
  d.setDate(d.getDate() + offset);
  return toDateStr(d);
}

/** Ganze Kalendertage von `from` bis `to` (negativ, wenn `to` davor liegt). */
export function daysBetween(from: string, to: string): number {
  const a = parseDate(from);
  const b = parseDate(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  // Über die Kalender-Felder rechnen statt über Millisekunden: die
  // Zeitumstellung macht einen Tag 23 bzw. 25 Stunden lang.
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** Dauer in Minuten aus dem Dauer-Feld. Ganztägig zählt hier als 0. */
export function durationMinutesOf(
  duration: CalendarEvent["duration"],
  customMinutes?: number,
): number {
  switch (duration) {
    case "15min": return 15;
    case "30min": return 30;
    case "1h": return 60;
    case "2h": return 120;
    case "allday": return 0;
    case "custom": return customMinutes ?? 60;
  }
}

/**
 * Was eine Spanne ausmacht — bewusst schmaler als `CalendarEvent`, damit auch
 * ein Formular-Entwurf oder ein Import-Zwischenstand hineingeht.
 */
export type SpanInput = Pick<CalendarEvent, "date" | "startTime" | "duration"> &
  Partial<Pick<CalendarEvent, "endDate" | "customDurationMinutes" | "spanMode">>;

/** Spanne plus Wiederholung — was die Bereichs-Expansion braucht. */
export type ExpandInput = SpanInput & Partial<Pick<CalendarEvent, "rrule" | "exdates" | "skipDays">>;

/** Trägt der Termin ein End-Datum, das nach seinem Start-Datum liegt? */
export function hasSpan(ev: Pick<CalendarEvent, "date" | "endDate">): boolean {
  return !!ev.endDate && ev.endDate > ev.date;
}

/**
 * Löst die Spanne einer Instanz auf. `instanceDate` ist das Startdatum des
 * Vorkommens (bei Serien aus `expandRecurrence`); die Spanne wandert dabei
 * mit — eine Wiederholung wiederholt die ganze Spanne, nicht nur ihren
 * ersten Tag.
 */
export function resolveSpan(ev: SpanInput, instanceDate?: string): ResolvedSpan {
  const startDate = instanceDate || ev.date;
  const allDay = ev.duration === "allday";
  const startMin = allDay ? 0 : toMinutes(ev.startTime);

  // Die Spanne wandert mit dem Vorkommen: der Abstand Start→Ende bleibt gleich.
  let endDate = startDate;
  if (ev.endDate && ev.endDate > ev.date) {
    const offset = Math.min(daysBetween(ev.date, ev.endDate), MAX_SPAN_DAYS - 1);
    endDate = shiftDate(startDate, Math.max(0, offset));
  }

  let continuous = allDay || ev.spanMode === "continuous";
  let rawDuration = allDay ? MINUTES_PER_DAY : Math.max(0, durationMinutesOf(ev.duration, ev.customDurationMinutes));

  if (!hasSpan(ev) && !allDay && rawDuration > MINUTES_PER_DAY) {
    // Bestand: So legte der alte .ics-Import einen Mehrtages-Termin ab — als
    // einen Tag mit 56 Stunden Dauer. Als durchgehende Spanne gelesen kommt
    // wieder das heraus, was im Ursprungs-Kalender stand.
    const total = startMin + rawDuration;
    const extraDays = Math.floor((total - 1) / MINUTES_PER_DAY);
    endDate = shiftDate(startDate, extraDays);
    continuous = true;
    return {
      startDate,
      endDate,
      dayCount: extraDays + 1,
      startMin,
      endMin: total - extraDays * MINUTES_PER_DAY,
      overnight: false,
      continuous: true,
      allDay: false,
    };
  }

  // Ein Tagesfenster ist höchstens 24 Stunden lang — alles darüber wäre
  // mehrdeutig gegenüber dem End-Datum.
  rawDuration = Math.min(rawDuration, MINUTES_PER_DAY);
  if (rawDuration <= 0) rawDuration = allDay ? MINUTES_PER_DAY : 60;

  let dayCount = Math.max(1, Math.min(daysBetween(startDate, endDate) + 1, MAX_SPAN_DAYS));
  if (dayCount === 1) endDate = startDate;

  const absoluteEnd = startMin + rawDuration;
  const overnight = !continuous && absoluteEnd > MINUTES_PER_DAY;
  let endMin = allDay
    ? MINUTES_PER_DAY
    : absoluteEnd > MINUTES_PER_DAY
      ? absoluteEnd - MINUTES_PER_DAY
      : absoluteEnd;

  // Durchgehend und um Mitternacht zu Ende: dann ist der letzte Tag gar nicht
  // mehr belegt — die Spanne endet am Abend davor.
  if (continuous && !allDay && endMin === 0 && dayCount > 1) {
    dayCount -= 1;
    endDate = shiftDate(startDate, dayCount - 1);
    endMin = MINUTES_PER_DAY;
  }

  return { startDate, endDate, dayCount, startMin, endMin, overnight, continuous, allDay };
}

/**
 * Alle Tages-Stücke EINER Instanz, chronologisch. `instanceDate` ist das
 * Startdatum des Vorkommens (bei Serien aus `expandRecurrence`).
 *
 * Ausgefallene Tage (`skipDays`, Card 5.4.4) sind hier bewusst NICHT gefiltert —
 * das macht die Bereichs-Expansion, damit ein Aufrufer die volle Form der
 * Spanne sehen kann.
 */
export function eventSegments(ev: SpanInput, instanceDate?: string): DaySegment[] {
  const span = resolveSpan(ev, instanceDate);
  const out: DaySegment[] = [];
  const push = (date: string, startMin: number, endMin: number, startsHere: boolean, endsHere: boolean) => {
    if (endMin <= startMin) return;
    out.push({ date, instanceDate: span.startDate, startMin, endMin, allDay: span.allDay, startsHere, endsHere });
  };

  // C — durchgehend: ein Block über die Spanne, Nächte inklusive.
  if (span.continuous) {
    if (span.dayCount === 1 && span.endMin <= span.startMin && !span.allDay) {
      // Ein Tag, Ende am Folgetag (z.B. 22:00–02:00 aus einem Import).
      push(span.startDate, span.startMin, MINUTES_PER_DAY, true, false);
      push(shiftDate(span.startDate, 1), 0, span.endMin, false, true);
      return out;
    }
    if (span.dayCount === 1) {
      push(span.startDate, span.startMin, span.allDay ? MINUTES_PER_DAY : span.endMin, true, true);
      return out;
    }
    for (let i = 0; i < span.dayCount; i++) {
      const date = shiftDate(span.startDate, i);
      const isFirst = i === 0;
      const isLast = i === span.dayCount - 1;
      const from = isFirst ? span.startMin : 0;
      const to = isLast ? span.endMin : MINUTES_PER_DAY;
      push(date, from, to, isFirst, isLast);
    }
    return out;
  }

  // B — Tagesfenster über Mitternacht. Ein Fenster beginnt an jedem Tag der
  // Spanne außer dem letzten: der läuft nur noch aus (CEO/Aras, Schritt C).
  // Bei einer eintägigen Spanne gibt es genau ein Fenster — die Nachtschicht,
  // deren Auslauf am Tag nach der Spanne liegt.
  if (span.overnight) {
    const windowDays = span.dayCount === 1 ? 1 : span.dayCount - 1;
    for (let i = 0; i < windowDays; i++) {
      const date = shiftDate(span.startDate, i);
      push(date, span.startMin, MINUTES_PER_DAY, true, false);
      push(shiftDate(date, 1), 0, span.endMin, false, true);
    }
    return out.sort((a, b) => (a.date === b.date ? a.startMin - b.startMin : a.date < b.date ? -1 : 1));
  }

  // A — Tagesfenster an jedem Tag der Spanne.
  for (let i = 0; i < span.dayCount; i++) {
    push(shiftDate(span.startDate, i), span.startMin, span.endMin, true, true);
  }
  return out;
}

/**
 * Alle Tages-Stücke eines Termins im Bereich [rangeStart, rangeEnd] —
 * Wiederholung (Card 5.5) und Spanne zusammen aufgelöst, ausgefallene Tage
 * herausgefiltert.
 *
 * Zwei Töpfe, zwei Bedeutungen (Audit P7-2): `exdates` nimmt ein ganzes
 * VORKOMMEN heraus (`instanceStartsInRange`), `skipDays` nur einen TAG einer
 * Spanne — fällt der erste Tag aus, bleiben die übrigen stehen (Card 5.25).
 * Der Tages-Filter liest beide: vor 3196 lagen ausgefallene Tage in `exdates`.
 */
export function expandEventSegments(
  ev: ExpandInput,
  rangeStart: string,
  rangeEnd: string,
): DaySegment[] {
  const exSet = skippedDaySet(ev);
  const out: DaySegment[] = [];
  for (const instanceDate of instanceStartsInRange(ev, rangeStart, rangeEnd)) {
    for (const seg of eventSegments(ev, instanceDate)) {
      if (seg.date < rangeStart || seg.date > rangeEnd) continue;
      if (exSet.has(seg.date)) continue;
      out.push(seg);
    }
  }
  return out.sort((a, b) => (a.date === b.date ? a.startMin - b.startMin : a.date < b.date ? -1 : 1));
}

/**
 * Die Tage, an denen ein Stück des Termins nicht erscheint: die ausgefallenen
 * Tage (`skipDays`) und — Bestand von vor 3196 — die `exdates`.
 */
export function skippedDaySet(ev: Pick<ExpandInput, "exdates" | "skipDays">): Set<string> {
  return new Set([...(ev.exdates ?? []), ...(ev.skipDays ?? [])]);
}

/**
 * Die ausgefallenen Tage nach einem Verschieben um `delta` Tage (Audit P7-12):
 * sie hängen an ihrem Tag der Spanne, nicht am Kalenderdatum — „Training 3.–7.,
 * der 4. fällt aus" auf 4.–8. verschoben heißt: der 5. fällt aus.
 */
export function shiftSkipDays(skipDays: string[] | undefined, delta: number): string[] | undefined {
  if (!skipDays || skipDays.length === 0) return undefined;
  return delta === 0 ? skipDays : skipDays.map((d) => shiftDate(d, delta));
}

function sortedUnique(days: string[]): string[] | undefined {
  return days.length > 0 ? [...new Set(days)].sort() : undefined;
}

/**
 * Die ausgefallenen Tage EINES Vorkommens (Start `instanceDate`), auf `newDate`
 * verschoben — für ein Vorkommen, das als eigener Termin weiterlebt („Nur
 * dieser"). `exdates` innerhalb der Spanne nach ihrem ersten Tag sind Bestand
 * von vor 3196 und zählen als ausgefallene Tage.
 */
export function occurrenceSkipDays(
  master: ExpandInput,
  instanceDate: string,
  newDate: string,
): string[] | undefined {
  const span = resolveSpan(master, instanceDate);
  if (span.dayCount <= 1) return undefined;
  const inSpan = (d: string) => d >= span.startDate && d <= span.endDate;
  const days = [
    ...(master.skipDays ?? []).filter(inSpan),
    ...(master.exdates ?? []).filter((d) => d > span.startDate && inSpan(d)),
  ];
  return shiftSkipDays(sortedUnique(days), daysBetween(instanceDate, newDate));
}

/**
 * `after` (ein Termin nach Verschieben/Bearbeiten von `before`, ganze Serie
 * bzw. Einzeltermin) mit seinen ausgefallenen Tagen am richtigen Ort (Audit
 * P7-12): sie rücken um dieselbe Strecke wie der Anfang. Bei einem Einzeltermin
 * werden `exdates` von vor 3196 zu `skipDays` und nur die Tage behalten, die
 * noch in der Spanne liegen. Die `exdates` einer Serie (ganze Vorkommen) setzt
 * der Aufrufer selbst.
 */
export function withMovedSkipDays<T extends ExpandInput>(before: ExpandInput, after: T): T {
  const legacy = before.rrule ? [] : (before.exdates ?? []);
  const shifted = shiftSkipDays(sortedUnique([...(before.skipDays ?? []), ...legacy]), daysBetween(before.date, after.date)) ?? [];
  if (after.rrule) {
    // Ein Einzeltermin, der zur Serie wird: seine alten `exdates` waren Tage,
    // keine Vorkommen.
    return { ...after, ...(before.rrule ? {} : { exdates: undefined }), skipDays: shifted.length > 0 ? shifted : undefined };
  }
  const span = resolveSpan(after);
  const moved = span.dayCount > 1 ? shifted.filter((d) => d >= span.startDate && d <= span.endDate) : [];
  return { ...after, exdates: undefined, skipDays: moved.length > 0 ? moved : undefined };
}

/**
 * Die Startdaten aller Vorkommen, die in den Bereich hineinreichen. Eine
 * Spanne, die vor `rangeStart` beginnt, zählt mit — sonst fiele ein laufender
 * mehrtägiger Termin aus der Ansicht, sobald sein erster Tag hinter dem
 * Fenster liegt.
 */
export function instanceStartsInRange(
  ev: ExpandInput,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  const span = resolveSpan(ev);
  // Vorlauf = Länge der Spanne. Bei Nacht-Überlauf ragt das Stück einen
  // weiteren Tag hinein.
  const lookBack = span.dayCount - 1 + (span.overnight ? 1 : 0);
  const paddedStart = shiftDate(rangeStart, -lookBack);
  if (!ev.rrule) {
    return ev.date >= paddedStart && ev.date <= rangeEnd ? [ev.date] : [];
  }
  return expandRecurrence(ev.date, ev.rrule, paddedStart, rangeEnd, ev.exdates);
}

/**
 * Die Kalendertage, an denen ein Termin im Bereich sichtbar ist — einmal je
 * Tag, unabhängig davon, aus wie vielen Stücken der Tag besteht.
 */
export function eventDatesInRange(
  ev: ExpandInput,
  rangeStart: string,
  rangeEnd: string,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const seg of expandEventSegments(ev, rangeStart, rangeEnd)) {
    if (seen.has(seg.date)) continue;
    seen.add(seg.date);
    out.push(seg.date);
  }
  return out;
}

/** Liegt an diesem Tag ein Stück des Termins? */
export function occursOn(ev: ExpandInput, date: string): boolean {
  return expandEventSegments(ev, date, date).length > 0;
}

// ── Anzeige-Kopien ──────────────────────────────────────────────────────────
// Die Ansichten rechnen Position und Höhe seit jeher aus `date`, `startTime`
// und `duration`. Statt jede dieser Stellen umzubauen, bekommt jedes Tages-
// Stück eine Anzeige-Kopie, in der genau diese drei Felder das Stück
// beschreiben — die Rechnungen stimmen damit unverändert weiter. Die `id`
// bleibt die des echten Termins: Antippen, Bearbeiten und Löschen treffen
// immer die ganze Spanne, nie „diesen einen Tag" (anders als bei einer Serie).

/** Ein Termin, wie ihn eine Ansicht an EINEM Tag zeigt. */
export interface DisplayEvent extends CalendarEvent {
  /**
   * Nur an Anzeige-Kopien aus der Spannen-Expansion gesetzt, nie gespeichert.
   * Trägt den Tag, das Zeitfenster und die Randlage des Stücks.
   */
  segment?: DaySegment;
  /**
   * 2076 (0.1.68): set only on the display entry of a cancelled appointment
   * whose cancellation is not over there yet (the Nachklang) — never stored.
   * The views draw it struck through, with the sign instead of the colour.
   */
  withdrawal?: "in-delivery" | "not-delivered";
}

/** Minuten → Dauer-Feld: kanonische Werte behalten ihren Union-Wert. */
export function durationFromMinutes(mins: number): Pick<CalendarEvent, "duration" | "customDurationMinutes"> {
  switch (mins) {
    case 15: return { duration: "15min" };
    case 30: return { duration: "30min" };
    case 60: return { duration: "1h" };
    case 120: return { duration: "2h" };
    default: return { duration: "custom", customDurationMinutes: mins };
  }
}

/**
 * Anzeige-Kopie für ein Tages-Stück. Beschreibt das Stück selbst schon der
 * gespeicherte Termin (eintägig, kein Überlauf), kommt der Termin unverändert
 * zurück — dann bleibt auch die Objekt-Gleichheit erhalten, auf die Bestands-
 * Pfade sich verlassen.
 */
export function segmentToDisplayEvent(ev: CalendarEvent, seg: DaySegment): DisplayEvent {
  if (seg.allDay) {
    return seg.date === ev.date && seg.startsHere && seg.endsHere
      ? ev
      : { ...ev, date: seg.date, segment: seg };
  }
  const mins = seg.endMin - seg.startMin;
  const unchanged =
    seg.date === ev.date &&
    seg.startsHere &&
    seg.endsHere &&
    toMinutes(ev.startTime) === seg.startMin &&
    durationMinutesOf(ev.duration, ev.customDurationMinutes) === mins;
  if (unchanged) return ev;
  return {
    ...ev,
    date: seg.date,
    startTime: fromMinutes(seg.startMin),
    ...durationFromMinutes(mins),
    segment: seg,
  };
}

/**
 * Alle Anzeige-Kopien eines Termins im Bereich — Wiederholung, Spanne und
 * ausgefallene Tage in einem Durchgang. Das ist der eine Weg, auf dem eine
 * Ansicht ihre Termine je Tag bekommt.
 */
export function expandEventDisplay(
  ev: CalendarEvent,
  rangeStart: string,
  rangeEnd: string,
): DisplayEvent[] {
  return expandEventSegments(ev, rangeStart, rangeEnd).map((seg) => segmentToDisplayEvent(ev, seg));
}
