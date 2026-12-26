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
 *
 * The rules run in the core (`core/src/cards/day/mod.rs`, part `span`, card 5 in the
 * cards module); this file is their adapter (`day-core.ts`) with the same
 * names and signatures. The constants, the types and the building of the
 * display copies stay here (object identity cannot cross the border).
 */

import type { CalendarEvent } from "../types";
import { askDay, spanFields } from "./day-core";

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
  return askDay<number>("span", "toMinutes", { time });
}

/** Minuten ab 00:00 als HH:mm. 1440 wird zu „24:00" (Tagesende). */
export function fromMinutes(min: number): string {
  return askDay<string>("span", "fromMinutes", { min });
}

/**
 * Ein Datum um `offset` Kalendertage verschieben (YYYY-MM-DD rein und raus) —
 * über die lokalen Kalender-Felder, so dass die Zeitumstellung keinen Tag
 * verschiebt.
 */
export function shiftDate(date: string, offset: number): string {
  return askDay<string>("span", "shift", { date, offset });
}

/** Ganze Kalendertage von `from` bis `to` (negativ, wenn `to` davor liegt). */
export function daysBetween(from: string, to: string): number {
  return askDay<number>("span", "between", { from, to });
}

/** Dauer in Minuten aus dem Dauer-Feld. Ganztägig zählt hier als 0. */
export function durationMinutesOf(
  duration: CalendarEvent["duration"],
  customMinutes?: number,
): number {
  return askDay<number>("span", "durationMinutes", { duration, customMinutes });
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
  return askDay<boolean>("span", "hasSpan", { ev: spanFields(ev) });
}

/**
 * Löst die Spanne einer Instanz auf. `instanceDate` ist das Startdatum des
 * Vorkommens (bei Serien aus `expandRecurrence`); die Spanne wandert dabei
 * mit — eine Wiederholung wiederholt die ganze Spanne, nicht nur ihren
 * ersten Tag. Eine Dauer über 24 Stunden ohne End-Datum (so legte der alte
 * .ics-Import Mehrtages-Termine ab) wird als durchgehende Spanne gelesen.
 */
export function resolveSpan(ev: SpanInput, instanceDate?: string): ResolvedSpan {
  return askDay<ResolvedSpan>("span", "resolve", { ev: spanFields(ev), instanceDate });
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
  return askDay<DaySegment[]>("span", "segments", { ev: spanFields(ev), instanceDate });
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
  return askDay<DaySegment[]>("span", "expand", { ev: spanFields(ev), rangeStart, rangeEnd });
}

/**
 * Die Tage, an denen ein Stück des Termins nicht erscheint: die ausgefallenen
 * Tage (`skipDays`) und — Bestand von vor 3196 — die `exdates`.
 */
export function skippedDaySet(ev: Pick<ExpandInput, "exdates" | "skipDays">): Set<string> {
  return new Set(askDay<string[]>("span", "skipped", { ev: spanFields(ev) }));
}

/**
 * Die ausgefallenen Tage nach einem Verschieben um `delta` Tage (Audit P7-12):
 * sie hängen an ihrem Tag der Spanne, nicht am Kalenderdatum — „Training 3.–7.,
 * der 4. fällt aus" auf 4.–8. verschoben heißt: der 5. fällt aus.
 */
export function shiftSkipDays(skipDays: string[] | undefined, delta: number): string[] | undefined {
  return askDay<string[] | undefined>("span", "shiftSkip", { skipDays, delta });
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
  return askDay<string[] | undefined>("span", "occurrenceSkip", { master: spanFields(master), instanceDate, newDate });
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
  return askDay<T>("span", "withMoved", { before: spanFields(before), after });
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
  return askDay<string[]>("span", "starts", { ev: spanFields(ev), rangeStart, rangeEnd });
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
  return askDay<string[]>("span", "dates", { ev: spanFields(ev), rangeStart, rangeEnd });
}

/** Liegt an diesem Tag ein Stück des Termins? */
export function occursOn(ev: ExpandInput, date: string): boolean {
  return askDay<boolean>("span", "occursOn", { ev: spanFields(ev), date });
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
  return askDay<Pick<CalendarEvent, "duration" | "customDurationMinutes">>("span", "durationFrom", { mins });
}

/** What the core says a piece changes (`null`: the appointment itself). */
type DisplayPatch = null | { allDay: true } | { startTime: string; dur: Pick<CalendarEvent, "duration" | "customDurationMinutes"> };

function displayCopy(ev: CalendarEvent, seg: DaySegment, patch: DisplayPatch): DisplayEvent {
  if (patch === null) return ev;
  if ("allDay" in patch) return { ...ev, date: seg.date, segment: seg };
  return { ...ev, date: seg.date, startTime: patch.startTime, ...patch.dur, segment: seg };
}

/**
 * Anzeige-Kopie für ein Tages-Stück. Beschreibt das Stück selbst schon der
 * gespeicherte Termin (eintägig, kein Überlauf), kommt der Termin unverändert
 * zurück — dann bleibt auch die Objekt-Gleichheit erhalten, auf die Bestands-
 * Pfade sich verlassen.
 */
export function segmentToDisplayEvent(ev: CalendarEvent, seg: DaySegment): DisplayEvent {
  return displayCopy(ev, seg, askDay<DisplayPatch>("span", "displayOne", { ev: spanFields(ev), seg }));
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
  const pieces = askDay<Array<[DaySegment, DisplayPatch]>>("span", "display", { ev: spanFields(ev), rangeStart, rangeEnd });
  return pieces.map(([seg, patch]) => displayCopy(ev, seg, patch));
}

/** One source of the Alltag day map: its records and whether they are fanned out (recurrence, span). */
export interface DayMapSource {
  list: readonly CalendarEvent[];
  expand: boolean;
}

/**
 * What stands on each day of the Alltag views (`eventsMap`, 4477gz): the core
 * (card 5 `frame` `dayMap`) names for each day the sources' places in order —
 * an expanded record's pieces in the range, a one-time record without a piece
 * at its day, an unexpanded record at its `date`. Only the members the rules
 * read cross; the entries are the callers' own records or their display
 * copies, as `segmentToDisplayEvent` makes them.
 */
export function buildDayMap(sources: readonly DayMapSource[], rangeStart: string, rangeEnd: string): Map<string, DisplayEvent[]> {
  const sent = sources.map((s) => ({ expand: s.expand, list: s.list.map((ev) => (s.expand ? spanFields(ev) : { date: ev.date })) }));
  const days = askDay<Array<[string, Array<[number, number, DaySegment | null, DisplayPatch]>]>>("frame", "dayMap", { sources: sent, rangeStart, rangeEnd });
  const m = new Map<string, DisplayEvent[]>();
  for (const [date, places] of days) m.set(date, places.map((place) => displayAt(sources, place)));
  return m;
}

/** A place the core named, `[source, index, piece, change]`: the record itself, or its display copy for the piece. */
type DayPlace = [number, number, DaySegment | null, DisplayPatch];

function displayAt(sources: readonly DayMapSource[], [s, i, seg, patch]: DayPlace): DisplayEvent {
  const ev = sources[s].list[i];
  return seg === null ? ev : displayCopy(ev, seg, patch);
}

/** Two appointments whose windows overlap on a day (the Alltag conflict pill, audit P6-4). */
export interface DayConflict {
  date: string;
  a: DisplayEvent;
  b: DisplayEvent;
  kind: "fixed_vs_flexible" | "fixed_vs_fixed" | "flexible_vs_flexible";
  key: string;
}

/**
 * The conflicts over `days` days from `from` (4477hl): the core (card 5
 * `frame` `conflicts`) fans the sources out, keeps what holds the person's
 * time and names every overlapping pair that was not dismissed; `a`/`b` are
 * the callers' records or their display copies.
 */
export function findConflicts(sources: readonly CalendarEvent[][], from: string, days: number, dismissed: ReadonlySet<string>): DayConflict[] {
  const src = sources.map((list) => ({ list, expand: true }));
  const sent = sources.map((list) => ({ list: list.map((ev) => ({
    ...spanFields(ev), id: ev.id, withdrawal: (ev as DisplayEvent).withdrawal, revoked: ev.revoked,
    organizerAttending: ev.organizerAttending, priority: ev.priority,
  })) }));
  const found = askDay<Array<{ date: string; a: DayPlace; b: DayPlace; kind: DayConflict["kind"]; key: string }>>(
    "frame", "conflicts", { sources: sent, from, days, dismissed: [...dismissed] });
  return found.map((c) => ({ date: c.date, a: displayAt(src, c.a), b: displayAt(src, c.b), kind: c.kind, key: c.key }));
}

/** What the search of Alltag asks for (5.22); an empty member does not narrow. */
export interface EventSearch {
  query: string;
  /** The range, YYYY-MM-DD each. */
  from: string;
  to: string;
  /** Label names. */
  labels: readonly string[];
  /** Whether an invited device belongs to a chosen person; null when nobody is chosen. */
  invited: ((deviceId: string) => boolean) | null;
}

/**
 * The appointments the search finds, by day (5.22): the core (card 5 `frame`
 * `search`) compares title, note, address and label and names the day each hit
 * stands on — in a range the first day it takes place there.
 */
export function searchEvents(events: readonly CalendarEvent[], ask: EventSearch): { ev: CalendarEvent; date: string }[] {
  const { invited } = ask;
  const sent = events.map((ev) => ({
    ...spanFields(ev), title: ev.title, note: ev.note, address: ev.address, label: ev.label,
    asked: invited !== null && (ev.invitees ?? []).some((i) => invited(i.deviceId)),
  }));
  const hits = askDay<Array<[number, string]>>("frame", "search", {
    events: sent, query: ask.query, from: ask.from, to: ask.to, labels: [...ask.labels], people: invited !== null });
  return hits.map(([i, date]) => ({ ev: events[i], date }));
}
