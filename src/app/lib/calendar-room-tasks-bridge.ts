/**
 * Räume-Aufgaben → Kalender-Bridge (1158d).
 *
 * Erzeugt virtuelle, read-only `CalendarEvent`-Records aus den
 * {@link RoomTask}s, die mir (`myId`) in irgendeinem meiner Räume zugewiesen
 * sind, ein `dueDate` tragen und noch nicht `done` sind. Die Bridge schreibt
 * **nichts** in den `aregoland_calendar_events`-Topf — die virtuellen Events
 * werden in `CalendarScreen` nur in den `eventsMap`-Aggregator gemischt und
 * verschwinden mit einem Status-Wechsel auf `done` automatisch.
 *
 * Quelle ist der bestehende Cross-Raum-Aggregator aus 1158c
 * ({@link loadMyAssignedRoomTasks}) — der filtert bereits auf Mitgliedschaft
 * + `assignedTo.includes(myId)` + `status !== 'done'` und liefert den
 * Raum-Kontext (Name, Gradient-`color`, `template`) mit.
 *
 * Die Render-Variante in `MonthView`/`DaysView` erkennt die Bridge-Events am
 * stabilen ID-Präfix {@link ROOM_TASK_EVENT_PREFIX} und blendet ein
 * `ClipboardCheck`-Icon ein. Tap-Pfad: `CalendarScreen.openDetail` parst die
 * ID via {@link parseRoomTaskEventId} und ruft `onOpenSpaceTasks(spaceId)`
 * auf — Spec-Vorgabe „Tap öffnet die Detail-Sicht aus Sub c (oder springt
 * in den Raum)".
 */

import type { CalendarEvent } from '@/app/types';
import {
  loadMyAssignedRoomTasks,
  loadChildrenAssignedRoomTasksFlat,
  type AggregatedChildRoomTask,
  type AggregatedRoomTask,
} from '@/app/lib/room-tasks-aggregator';

/** Stabiles ID-Präfix für Bridge-Events; muss `:` enthalten, damit Parser eindeutig ist. */
export const ROOM_TASK_EVENT_PREFIX = 'room-task:';

/**
 * 1158f — ID-Präfix für Kind-RoomTask-Bridge-Events im Eltern-Kalender.
 * Eigene Marke, damit `MonthView`/`DaysView` einen anderen Marker (Kind-
 * Avatar) zeigen können und `CalendarScreen.openDetail` weiß, dass der
 * Tap zum Raum des Kindes springen soll. **Muss vor** {@link ROOM_TASK_EVENT_PREFIX}
 * geprüft werden, weil das Präfix mit `room-task` beginnt.
 */
export const ROOM_TASK_CHILD_EVENT_PREFIX = 'room-task-child:';

/**
 * Tailwind-Gradient-Strings aus dem Raum-Storage (z.B. `from-blue-600 to-cyan-500`)
 * auf eine der sechs Kalender-Paletten-Farben (siehe `COLORS` in `CalendarScreen`)
 * abbilden. Hex-Strings werden 1:1 durchgereicht.
 *
 * Fällt auf `teal` zurück, wenn nichts greift — das ist die Farbe, die in
 * 1158c bereits für den Raum-Marker („Aus Räumen") verwendet wird, damit die
 * Welten optisch zusammenpassen.
 */
export function mapRoomGradientToCalendarColor(gradient: string | undefined): string {
  if (!gradient) return 'teal';
  if (gradient.startsWith('#')) return gradient;
  const fromMatch = gradient.match(/from-([a-z]+)-\d+/);
  const base = fromMatch?.[1];
  if (!base) return 'teal';
  const map: Record<string, string> = {
    blue: 'blue',
    sky: 'blue',
    cyan: 'teal',
    teal: 'teal',
    emerald: 'green',
    green: 'green',
    lime: 'green',
    yellow: 'orange',
    amber: 'orange',
    orange: 'orange',
    red: 'pink',
    rose: 'pink',
    pink: 'pink',
    fuchsia: 'purple',
    purple: 'purple',
    violet: 'purple',
    indigo: 'purple',
    gray: 'teal',
    slate: 'teal',
    zinc: 'teal',
    neutral: 'teal',
    stone: 'teal',
  };
  return map[base] ?? 'teal';
}

/**
 * Einen einzelnen `AggregatedRoomTask` in einen virtuellen `CalendarEvent`
 * umsetzen. Voraussetzung: `task.dueDate` ist gesetzt. Wenn nicht, gibt die
 * Funktion `null` zurück — RoomTasks ohne Fälligkeit sind laut Spec
 * absichtlich nicht im Kalender (nur in der „Aus Räumen"-Sektion).
 *
 * 1172b — wiederkehrende RoomTasks materialisieren immer nur ihr *nächstes*
 * Vorkommen: `completeRoomTaskOccurrence` rückt `dueDate` erst beim Erledigen
 * auf das nächste Datum vor (siehe `room-tasks.ts`). Es gibt also fachlich nie
 * mehr als ein Vorkommen, deshalb wird `recurrence` bewusst NICHT als `rrule`
 * durchgereicht — der Kalender zeigt die Task an genau ihrem aktuellen
 * `dueDate`, nicht aufgefächert.
 */
export function roomTaskToCalendarEvent(entry: AggregatedRoomTask): CalendarEvent | null {
  const { task, space } = entry;
  if (!task.dueDate) return null;
  return {
    id: makeRoomTaskEventId(space.id, task.id),
    title: task.title,
    date: task.dueDate,
    startTime: '00:00',
    duration: 'allday',
    reminder: 'none',
    color: mapRoomGradientToCalendarColor(space.color),
  };
}

/**
 * Alle mir zugewiesenen, offenen RoomTasks mit Fälligkeit als virtuelle
 * `CalendarEvent`-Liste. Read-only Source für den `eventsMap`-Aggregator
 * in `CalendarScreen`.
 */
export function buildRoomTaskCalendarEvents(myId: string): CalendarEvent[] {
  if (!myId) return [];
  const out: CalendarEvent[] = [];
  for (const entry of loadMyAssignedRoomTasks(myId)) {
    const ev = roomTaskToCalendarEvent(entry);
    if (ev) out.push(ev);
  }
  return out;
}

/** Stabile, parsbare Event-ID für Bridge-Events. */
export function makeRoomTaskEventId(spaceId: string, taskId: string): string {
  return `${ROOM_TASK_EVENT_PREFIX}${spaceId}:${taskId}`;
}

/** True wenn die ID von einem (eigenen) Bridge-Event stammt. */
export function isRoomTaskEventId(id: string): boolean {
  // Disjunkt mit der Kind-Variante halten, damit Aufrufer die beiden Pfade
  // (Eigenes vs. Kind) sicher unterscheiden können.
  return id.startsWith(ROOM_TASK_EVENT_PREFIX) && !id.startsWith(ROOM_TASK_CHILD_EVENT_PREFIX);
}

/**
 * Bridge-Event-ID in `{ spaceId, taskId }` zerlegen. Liefert `null`, wenn
 * die ID nicht das erwartete Format hat.
 */
export function parseRoomTaskEventId(id: string): { spaceId: string; taskId: string } | null {
  if (!isRoomTaskEventId(id)) return null;
  const rest = id.slice(ROOM_TASK_EVENT_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep < 0) return null;
  const spaceId = rest.slice(0, sep);
  const taskId = rest.slice(sep + 1);
  if (!spaceId || !taskId) return null;
  return { spaceId, taskId };
}

/**
 * 1158f — Kind-RoomTask in einen virtuellen Eltern-Kalender-Event umsetzen.
 * Liefert `null` ohne `dueDate` (Spec-Vorgabe wie bei Eigenen). 1172b: wie bei
 * den eigenen RoomTasks existiert fachlich immer nur das nächste Vorkommen
 * (`dueDate` rückt erst beim Erledigen vor), daher wird `recurrence` bewusst
 * nicht als `rrule` durchgereicht — keine Auffächerung.
 */
export function childRoomTaskToCalendarEvent(
  entry: AggregatedChildRoomTask,
): CalendarEvent | null {
  const { task, space, child } = entry;
  if (!task.dueDate) return null;
  return {
    id: makeRoomTaskChildEventId(child.childId, space.id, task.id),
    title: task.title,
    date: task.dueDate,
    startTime: '00:00',
    duration: 'allday',
    reminder: 'none',
    color: mapRoomGradientToCalendarColor(space.color),
  };
}

/**
 * 1158f — Eltern-Sicht: virtuelle Kalender-Events aus offenen RoomTasks der
 * verknüpften Kinder. Filterung (Raum-Mitgliedschaft von Eltern UND Kind,
 * `dueDate` gesetzt, `status !== 'done'`) wird vom Aggregator vorgenommen.
 *
 * Render-Variante zeigt eine Kind-Markierung neben dem `ClipboardCheck`-Icon
 * (siehe `MonthView`/`DaysView` — Kind-Avatar wird über die ID-Parse-
 * Information rausgereicht).
 */
export function buildChildRoomTaskCalendarEvents(myId: string): CalendarEvent[] {
  if (!myId) return [];
  const out: CalendarEvent[] = [];
  for (const entry of loadChildrenAssignedRoomTasksFlat(myId)) {
    const ev = childRoomTaskToCalendarEvent(entry);
    if (ev) out.push(ev);
  }
  return out;
}

/** Stabile, parsbare Event-ID für Kind-Bridge-Events. */
export function makeRoomTaskChildEventId(
  childId: string,
  spaceId: string,
  taskId: string,
): string {
  return `${ROOM_TASK_CHILD_EVENT_PREFIX}${childId}:${spaceId}:${taskId}`;
}

/** True wenn die ID von einem Kind-Bridge-Event stammt. */
export function isRoomTaskChildEventId(id: string): boolean {
  return id.startsWith(ROOM_TASK_CHILD_EVENT_PREFIX);
}

/**
 * Kind-Bridge-Event-ID in `{ childId, spaceId, taskId }` zerlegen. Liefert
 * `null`, wenn die ID nicht das erwartete Format hat.
 */
export function parseRoomTaskChildEventId(
  id: string,
): { childId: string; spaceId: string; taskId: string } | null {
  if (!isRoomTaskChildEventId(id)) return null;
  const rest = id.slice(ROOM_TASK_CHILD_EVENT_PREFIX.length);
  const firstSep = rest.indexOf(':');
  if (firstSep < 0) return null;
  const childId = rest.slice(0, firstSep);
  const remainder = rest.slice(firstSep + 1);
  const secondSep = remainder.indexOf(':');
  if (secondSep < 0) return null;
  const spaceId = remainder.slice(0, secondSep);
  const taskId = remainder.slice(secondSep + 1);
  if (!childId || !spaceId || !taskId) return null;
  return { childId, spaceId, taskId };
}
