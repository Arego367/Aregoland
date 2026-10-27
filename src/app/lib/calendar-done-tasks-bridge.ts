/**
 * Erledigte Aufgaben → Kalender-Bridge (Forgejo #63).
 *
 * Erzeugt virtuelle, read-only `CalendarEvent`-Records aus ERLEDIGTEN
 * persönlichen Aufgaben, verankert am ERLEDIGUNGSTAG — damit eine abgehakte
 * Aufgabe im Kalender wiederauffindbar bleibt („wie die Termine"), statt
 * komplett zu verschwinden. Die Bridge schreibt **nichts** in den
 * `aregoland_calendar_events`-Topf; die virtuellen Events werden in
 * `CalendarScreen` nur in den `eventsMap`-Aggregator gemischt (Monatsansicht +
 * Tage-Ganztagszeile). Muster analog zur RoomTask-Bridge
 * (`calendar-room-tasks-bridge.ts`).
 *
 * Erledigungstag:
 *  - Einmalige Aufgabe: lokales Kalenderdatum von `completedAt` (Rückfall
 *    `updatedAt` für Altbestand ohne Anker — best effort, gleiche Semantik wie
 *    die Alltag-Tagesansicht).
 *  - Wiederkehrende Aufgabe: jedes Datum in `completedDates` mit Zähler > 0 —
 *    dort ist das Vorkommen-Datum der Erledigungs-Anker.
 *
 * Sub-Aufgaben (`parentTaskId`) bleiben draußen (sie sind Detail ihres
 * Parents, der selbst als erledigt erscheint). Listen-Aufgaben (`listId`)
 * ebenfalls — die Alltag-Tagesansicht führt sie nicht als Tages-Aufgaben
 * (Listen sind persistente Sammlungen; abgehakte Items bleiben dort sichtbar),
 * und eine abgehakte Einkaufsliste würde den Monat mit Häkchen fluten.
 * Die Render-Variante in
 * `MonthView`/`DaysView` erkennt die Bridge-Events am ID-Präfix
 * {@link DONE_TASK_EVENT_PREFIX} und stellt sie abgehakt dar (Haken +
 * Durchstreichung, gedämpft); Tap springt in den Alltag-Tab des Tages.
 *
 * 3897b: the bridge's rule runs in the core (card 5,
 * `core/src/cards/day/tasks.rs`); the id helpers stay here — the views ask
 * them per entry, and the core reads the same form.
 */

import type { CalendarEvent, Task } from '@/app/types';
import { askDay } from '@/app/lib/day-core';
import { toDateStr } from '@/app/lib/calendar-grid';

/** Stabiles ID-Präfix für Bridge-Events; enthält `:`, damit der Parser eindeutig ist. */
export const DONE_TASK_EVENT_PREFIX = 'done-task:';

/** Stabile, parsbare Event-ID: `done-task:<datum>:<taskId>` (Datum zuerst —
 *  Task-IDs dürfen `:` enthalten, das Datum ist formatfest). */
export function makeDoneTaskEventId(taskId: string, date: string): string {
  return `${DONE_TASK_EVENT_PREFIX}${date}:${taskId}`;
}

/** True wenn die ID von einem Erledigt-Bridge-Event stammt. */
export function isDoneTaskEventId(id: string): boolean {
  return id.startsWith(DONE_TASK_EVENT_PREFIX);
}

/** Bridge-Event-ID in `{ taskId, date }` zerlegen; `null` bei fremdem Format. */
export function parseDoneTaskEventId(id: string): { taskId: string; date: string } | null {
  if (!isDoneTaskEventId(id)) return null;
  const rest = id.slice(DONE_TASK_EVENT_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep < 0) return null;
  const date = rest.slice(0, sep);
  const taskId = rest.slice(sep + 1);
  if (!taskId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { taskId, date };
}

/** Lokales Erledigungs-Kalenderdatum einer einmaligen Done-Aufgabe — `null`,
 *  wenn kein Zeitstempel vorliegt. UTC-Stempel → lokales Datum (nicht die
 *  ISO-Zeichenkette schneiden), gleiche Semantik wie die Alltag-Tagesansicht. */
export function taskCompletionDay(task: Task): string | null {
  const stamp = task.completedAt ?? task.updatedAt;
  if (!stamp) return null;
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return null;
  return toDateStr(d);
}

/**
 * Alle erledigten Aufgaben mit Erledigungstag im Bereich
 * `[rangeStart, rangeEnd]` (YYYY-MM-DD inklusiv) als virtuelle
 * `CalendarEvent`-Liste. Read-only Source für den `eventsMap`-Aggregator.
 * 3897b: the rule runs in the core (`core/src/cards/day/tasks.rs`); the local
 * day of a stamp is this platform's answer when the core asks.
 */
export function buildDoneTaskCalendarEvents(rangeStart: string, rangeEnd: string): CalendarEvent[] {
  const days: Record<string, string | null> = {};
  for (;;) {
    const done = askDay<{ need: { k: string; t: string }[] } | { ret: CalendarEvent[] }>("tasks", "doneEvents", { rangeStart, rangeEnd, clock: { walls: {}, days, parses: {} } });
    if (!("need" in done)) return done.ret;
    for (const n of done.need) {
      const d = new Date(n.t);
      days[n.t] = Number.isNaN(d.getTime()) ? null : toDateStr(d);
    }
  }
}
