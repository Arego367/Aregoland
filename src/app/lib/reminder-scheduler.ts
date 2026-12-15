/**
 * Erinnerungs-Planer.
 *
 * Schreibt den Plan (Kennung, Titel, Text, Zeitpunkt) in den lokalen
 * Erinnerungs-Speicher auf dem Gerät (`reminder-store.ts`, IndexedDB). Wer ihn
 * abarbeitet, hängt an der Umgebung — der Plan ist überall derselbe:
 *  - **eigene Apps** (Android-Hülle, PC): die Plattform bzw. der lokale Läufer,
 *    ganz ohne Netz (siehe `reminder-sync.ts` / `reminder-runner.ts`);
 *  - **Browser/PWA**: der Service Worker, der dieselbe Datenbank liest.
 *
 * Der Service Worker wird zusätzlich benachrichtigt, damit sein eigener Timer
 * sofort nachzieht — er ist aber nicht mehr der Besitzer des Plans. Vorher war
 * er es: in unseren eigenen Apps gibt es keinen, und dort blieb der Plan darum
 * leer (Erinnerungen feuerten nie).
 */

import type { CalendarEvent, CalendarBirthday, TimeBlock, Task } from "@/app/types";
import { loadTimeBlocksRaw } from "@/app/lib/block-dnd";
import type { BirthdayReminderRule } from "@/app/lib/day-layout";
import { logDiag } from "@/app/lib/diagnostics";
import { loadNotifSettings } from "@/app/lib/notif-settings";
import { loadIdentity } from "@/app/auth/identity";
import { ownDeviceIds } from "@/app/lib/tasks";
import {
  applyReminderChanges,
  type ReminderText,
  type StoredReminder,
} from "@/app/lib/reminder-store";
import { renderReminderText } from "@/app/lib/reminder-text";
import { reminderZoneTable } from "@/app/lib/local-zone";
import { askDay } from "@/app/lib/day-core";
import { i18nReady } from "@/i18n/i18n";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";

// ── The plan's rules in the core (cover 4021) ──
//
// Which entries a source puts into the plan — an appointment's, a birthday's,
// a time block's, a task's nudges and reminders, a cancelled lesson's notice —
// is answered by card 5's core (`core/src/cards/day/reminders.rs`, part
// `reminders`): `{removeIds, removePrefixes, put, keepDueAt}`, each entry
// `{eventId, fireAt, msg}`. This file is the adapter: it hands in what only
// the platform knows — the zone's offsets (`local-zone.ts`), my device ids,
// the switch for nudges, a stored stamp as the engine parses it, the stored
// blocks (the planner resolves a day's standing block itself, 4460bq) — puts
// the words in the app's language to each entry (`reminder-text.ts`), writes
// the change (IndexedDB, `reminder-store.ts`) and tells the service worker.

/** A planner's answer from the core. */
interface PlanChange {
  removeIds: string[];
  removePrefixes: string[];
  put: Array<{ eventId: string; fireAt: number; msg: ReminderText }>;
  keepDueAt?: number;
  noted?: number;
  tally?: { items: number; reminders: number };
}

function plan(q: string, args: Record<string, unknown>): PlanChange {
  return askDay<PlanChange>("reminders", q, { ...args, zone: reminderZoneTable(Date.now()) });
}

/** My device id and all my own (profiles, linked devices) — whose state a shared task's is. */
function mine(): { me: string; own: string[] } {
  return { me: loadIdentity()?.deviceId ?? "", own: [...ownDeviceIds()] };
}

/** `new Date(stamp)` of every stored stamp the task rules read, as this engine parses it. */
function stampParses(tasks: readonly Task[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const add = (v: unknown) => {
    if (v === undefined || v === null || typeof v === "number" || typeof v === "boolean" || (typeof v === "object" && !Array.isArray(v))) return;
    const t = String(v);
    const ms = new Date(t).getTime();
    out[t] = Number.isNaN(ms) ? null : ms;
  };
  for (const task of tasks) {
    add(task?.snoozedUntil);
    const dates = task?.snoozedDates;
    if (dates && typeof dates === "object") for (const v of Object.values(dates)) add(v);
  }
  return out;
}

/**
 * 6427: every plan change runs in one line — planned AND written before the
 * next one is planned. A whole-set replan (`task-rem:`, `task:`) replaces
 * every entry under its prefix; planned from a list read earlier and written
 * after a single task's plan, it wiped that task's fresh reminder (kind,
 * a sub-task added 12 s after the start, while the start's replan ran).
 */
let planLine: Promise<unknown> = Promise.resolve();

/** The core's change made and written (in the line): the entries with their words, then the signal. */
function commitPlan(make: () => PlanChange): Promise<PlanChange> {
  const run = async (): Promise<PlanChange> => {
    const c = make();
    await commit({
      removeIds: c.removeIds,
      removePrefixes: c.removePrefixes,
      put: c.put.map((e) => entry(e.eventId, e.fireAt, e.msg)),
      ...(c.keepDueAt !== undefined ? { keepDueAt: c.keepDueAt } : {}),
    });
    return c;
  };
  const next = planLine.then(run, run);
  planLine = next.catch(() => {});
  return next;
}

/** 6427: a whole-set replan's tasks — a reader is read when its turn in the line comes. */
type TaskSource = readonly Task[] | (() => Task[]);
function readTasks(src: TaskSource): Task[] {
  return typeof src === "function" ? src() : [...src];
}

async function cardsFirst(): Promise<void> {
  if (!cardsReady()) await whenCards();
}

/**
 * 3412: does this event carry a switched-on reminder (new list or legacy
 * single)? Only a real lead time counts as „on" — a reminder field that is
 * missing (an import, an older state, the second device) is „off" (Support
 * #101; the rule is the core's).
 */
export function eventHasActiveReminder(ev: CalendarEvent): boolean {
  return askDay<boolean>("reminders", "active", { ev });
}

/**
 * Der aktive Service Worker — oder `null`, wenn keiner registriert ist.
 *
 * Bewusst `getRegistration()` statt `ready`: `ready` wartet auf eine
 * Registrierung, die in unseren eigenen Apps NIE kommt (Android-WebView kennt
 * die Schnittstelle gar nicht, das eingebettete Bundle registriert bewusst
 * keinen). Das Versprechen löste sich dort nie auf — alles dahinter im
 * Planen-Pfad blieb für immer stehen. `getRegistration()` antwortet sofort.
 */
async function getSW(): Promise<ServiceWorker | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg?.active ?? null;
  } catch {
    return null;
  }
}

/** Ein Plan-Eintrag: Struktur + fertiger Text in der aktuellen Sprache. */
function entry(eventId: string, fireAt: number, msg: ReminderText): StoredReminder {
  const { title, body } = renderReminderText(msg);
  return { eventId, title, body, fireAt, msg };
}

/**
 * Eine Plan-Änderung schreiben (eine Transaktion) und ERST DANACH Bescheid
 * geben (2944d #20) — vorher ging das Änderungs-Signal vor dem Schreiben raus,
 * und der Abgleich bzw. der lokale Läufer las noch den alten Stand (eine
 * Absage-Meldung kam am PC bis zu 30 s zu spät).
 *
 * Der Service Worker bekommt nur noch den Anstoß „Plan prüfen": den Plan
 * schreibt die Seite selbst in dieselbe Datenbank. Früher schickte sie jede
 * Änderung zusätzlich als Nachricht, die der Worker parallel ein zweites Mal
 * schrieb — beim Neu-Planen (räumen + eintragen) konnte sein Räumen danach
 * den frisch eingetragenen Satz löschen.
 */
async function commit(change: {
  removeIds?: readonly string[];
  removePrefixes?: readonly string[];
  put?: readonly StoredReminder[];
  keepDueAt?: number;
}): Promise<void> {
  // 3715d: a plan made before the language bundle is in (right after the start)
  // rendered the humanized key („Event title") — and the Service Worker shows
  // the stored text while the page is closed. Rendered again once it stands.
  if (change.put?.length) {
    await i18nReady.catch(() => {});
    change = { ...change, put: change.put.map((r) => (r.msg ? { ...r, ...renderReminderText(r.msg) } : r)) };
  }
  await applyReminderChanges(change);
  const sw = await getSW();
  sw?.postMessage({ type: "CHECK_REMINDERS" });
  dispatchRemindersChanged();
}

/**
 * 3362: one replan run's count per kind — `items` sources planned, `reminders`
 * entries they put into the plan. The app-wide replan (`reminder-replan.ts`)
 * runs at every start and logged one „reminder scheduled" per event and time
 * block (38 lines on support #17); with a tally handed in, the schedule
 * functions count into it and the run writes ONE line. Without one — a single
 * save — the line per item stays.
 */
export type ReminderTally = Record<string, { items: number; reminders: number }>;

function noteScheduled(kind: string, count: number, tally?: ReminderTally): void {
  if (!tally) {
    logDiag("day", "reminder scheduled", `kind=${kind} count=${count}`);
    return;
  }
  const t = (tally[kind] ??= { items: 0, reminders: 0 });
  t.items++;
  t.reminders += count;
}

/** 3362: the one diagnostic line of a replan run — `kind=items/reminders`. */
export function formatReminderTally(tally: ReminderTally): string {
  const kinds = Object.keys(tally);
  return kinds.length === 0 ? "none" : kinds.map((k) => `${k}=${tally[k].items}/${tally[k].reminders}`).join(" ");
}

/**
 * Signalisiert dem Push-Routing (usePushRouting), dass sich der lokale
 * Erinnerungs-Plan geändert hat → es spiegelt ihn (debounced) dorthin, wo er
 * abgearbeitet wird: in die eigene App-Hülle (Android-Wecker, ohne Netz) und —
 * nur wo das nötig bleibt — als Feuer-Zeitpunkte an den Server. Der lokale
 * Läufer (PC-App) sieht dabei sofort nach. Jede Mutation ruft das NACH dem
 * Schreiben auf; der Listener bündelt Stoß-Aufrufe zu einem Abgleich.
 */
export function dispatchRemindersChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event("aregoland:reminders-changed")); } catch { /* egal */ }
}

/**
 * Plan an appointment's reminders (supports multiple reminders).
 *
 * A series plans every occurrence in the 60-day horizon, a span every day of
 * it at its start time (the expansion the view uses, `exdates` left out),
 * an all-day appointment at 09:00, „1 Tag vorher" at the same wall-clock time
 * of the day before (2944d #25). A replan REPLACES the appointment's set — the
 * bare id and every sub-id (`:r<i>`, `:<date>:r<i>`), 2944d #1 — and keeps
 * what is already due; an organiser who does not attend (5.66) gets nothing.
 * The ids keep their index in the reminder list, a switched-off row included.
 */
export async function scheduleReminder(ev: CalendarEvent, tally?: ReminderTally): Promise<void> {
  // The day pieces and the plan come from the core's cards module (card 5, card 0.134.5).
  await cardsFirst();
  const c = await commitPlan(() => plan("planEvent", { ev }));
  if (c.noted !== undefined) noteScheduled("event", c.noted, tally);
}

/** Cancel all scheduled reminders for an event (including multi-reminder and per-occurrence variants) */
export async function cancelReminder(eventId: string): Promise<void> {
  // Alt-Schema (nackte Kennung) + jede Unter-Kennung (`:r<i>` und
  // `:<datum>:r<i>`) unabhängig von deren Anzahl, über die Vorsilbe — die der
  // Kern bildet: eine Kennung im Namensraum des Plans selbst (`task`,
  // `birthday`, …) weist er ab, damit sie keine fremden Einträge löscht (4021e).
  await cardsFirst();
  await commitPlan(() => plan("cancelEvent", { id: eventId }));
}

/** Fällige Erinnerungen jetzt prüfen (Service Worker; in den eigenen Apps
 *  erledigt das der lokale Läufer bzw. der Android-Wecker). */
export async function checkReminders(): Promise<void> {
  const sw = await getSW();
  if (!sw) return;
  sw.postMessage({ type: "CHECK_REMINDERS" });
}

// ── Booking Slot Reminders ──────────────────────────────────────────────────

export type SlotReminderOffset = '10min' | '30min' | '1h';

export interface SlotReminderInfo {
  slotId: string;
  templateId: string;
  spaceId: string;
  title: string;
  startTime: string;   // ISO datetime
}

// ── Timetable Cancellation Notifications ──────────────────────────────────

export interface CancellationNotification {
  entryId: string;
  spaceId: string;
  subject: string;
  startTime: string;   // HH:mm
  newStatus: 'cancelled' | 'substitution';
  substituteTeacherName?: string;
}

/** Fire an immediate push notification for a timetable cancellation/substitution */
export async function notifyCancellation(info: CancellationNotification): Promise<void> {
  // Sofort fällig: in den Plan legen und gleich abarbeiten lassen — der halbe
  // Sekunden-Vorlauf gibt dem Abarbeiter (Service Worker bzw. lokaler Läufer)
  // Zeit, den Eintrag zu sehen. `commit` stößt beide nach dem Schreiben an.
  await cardsFirst();
  await commitPlan(() => plan("planCancellation", { info }));
}

// ── Birthday Reminders ──────────────────────────────────────────────────────

/**
 * Plan the reminders of one birthday's next occurrence (this year or next, at
 * 09:00; 29 February on the 28th in a common year). The lead times are the
 * ones of Settings → Alltag → Geburtstage — they hold for every birthday alike
 * (3300f). Replaces the birthday's set (every year, every index, 2944d #1).
 */
export async function scheduleBirthdayReminder(bd: CalendarBirthday, rules: readonly BirthdayReminderRule[]): Promise<void> {
  await cardsFirst();
  await commitPlan(() => plan("planBirthday", { bd, rules }));
}

/**
 * The whole birthday plan at once: every reminder of every shown birthday,
 * and nothing else under `birthday:` — a birthday that went (contact removed,
 * birthdays switched off) stops reminding with it.
 */
export async function replanAllBirthdayReminders(
  birthdays: readonly CalendarBirthday[],
  rules: readonly BirthdayReminderRule[],
  tally?: ReminderTally,
): Promise<void> {
  await cardsFirst();
  const c = await commitPlan(() => plan("planBirthdays", { birthdays, rules }));
  noteScheduled("birthday", c.noted ?? 0, tally);
}

/** Cancel all scheduled reminders for a birthday (across all years and reminder indices). */
export async function cancelBirthdayReminder(birthdayId: string): Promise<void> {
  // Die Vorsilbe deckt jedes Jahr und jeden Index ab — unabhängig von der Anzahl
  // (the core's, 4460bq).
  await cardsFirst();
  await commitPlan(() => plan("cancelBirthday", { id: birthdayId }));
}

// ── Time Block Reminders ────────────────────────────────────────────────────

/**
 * Schedule the next occurrence of each weekday's reminders for a TimeBlock:
 * on each weekday the next day within 14 that really reminds — a day the block
 * pauses (an exception without substitute) or whose block carries no reminder
 * is skipped; a substitute (5.10.3) reminds with ITS reminders at the start of
 * the window it fills. The ids hang on the ORIGINAL block, so
 * `cancelBlockReminder(block.id)` keeps collecting all of them.
 *
 * `allBlocks` is only needed for the substitutes; without it the stored state
 * counts — the callers saved before.
 */
export async function scheduleBlockReminder(block: TimeBlock, allBlocks?: TimeBlock[], tally?: ReminderTally): Promise<void> {
  await cardsFirst();
  // Which block stands in this block's window on each day the core looks at:
  // part 8's rule, asked by the planner itself (4460bq).
  const c = await commitPlan(() => plan("planBlock", { block, blocks: allBlocks ?? loadTimeBlocksRaw() }));
  if (c.noted !== undefined) noteScheduled("block", c.noted, tally);
}

/** Cancel all scheduled reminders for a block across all days and reminder indices. */
export async function cancelBlockReminder(blockId: string): Promise<void> {
  // Die Vorsilbe deckt jeden Tag und jeden Index ab — unabhängig von der Anzahl.
  await cardsFirst();
  await commitPlan(() => plan("cancelBlock", { id: blockId }));
}

// ── Task Nudges ──────────────────────────────────────────────────────────────
//
// A daily nudge at 11:00, 7 days ahead, for a task that is open FOR ME
// (2944d #15: in a shared task my member entry counts, the organiser who
// only set it for others gets none, 5.66) — an expired snooze counts as open,
// a future due date or a running snooze holds it back. Only where the person
// switched nudges on (default off); off, the replace clears what an earlier
// state planned unasked.

/**
 * Schedule the nudges of one task; replaces its set in one go.
 */
export async function scheduleTaskNudge(task: Task): Promise<void> {
  await cardsFirst();
  await commitPlan(() => plan("planNudge", { task, on: loadNotifSettings().taskNudges, ...mine(), parses: stampParses([task]) }));
}

/**
 * Cancel alle anstehenden Nudges für eine Task-ID.
 *
 * Über die Vorsilbe `task:<id>:` — sie trifft jeden Tag, auch einen außerhalb
 * des Horizonts stehen gebliebenen. Die Aufgaben-Erinnerung (`task-rem:…`) hat
 * ihre eigene Vorsilbe und bleibt unberührt.
 */
export async function cancelTaskNudge(taskId: string): Promise<void> {
  await cardsFirst();
  await commitPlan(() => plan("cancelNudge", { id: taskId }));
}

/**
 * Re-schedule alle Tasks in EINEM Zug: alles unter `task:` wird durch den
 * frisch gerechneten Satz ersetzt. Das trifft auch Anstupser, deren Aufgabe es
 * gar nicht mehr gibt (Support #101) — und bei ausgeschaltetem Schalter ist der
 * neue Satz leer, also wird alles geräumt.
 */
export async function rescheduleAllTaskNudges(src: TaskSource, tally?: ReminderTally): Promise<void> {
  await cardsFirst();
  const c = await commitPlan(() => {
    const tasks = readTasks(src);
    return plan("planNudges", { tasks, on: loadNotifSettings().taskNudges, ...mine(), parses: stampParses(tasks) });
  });
  if (tally && c.tally) tally["task-nudge"] = c.tally;
}

/**
 * Jeden Tages-Anstupser aus dem Plan nehmen — über die Vorsilbe `task:`, also
 * für alle Aufgaben und alle Tage auf einmal.
 *
 * Die Vorsilbe trifft die punktuelle Aufgaben-Erinnerung NICHT: deren Kennungen
 * beginnen mit `task-rem:`, und `"task-rem:…".startsWith("task:")` ist falsch.
 */
export async function cancelAllTaskNudges(): Promise<void> {
  await cardsFirst();
  await commitPlan(() => plan("cancelNudges", {}));
}

// ── Task Reminders (Sub c, 1108c) ───────────────────────────────────────────
//
// Echte, punktuelle Reminder für Aufgaben mit `task.reminder` — ergänzen den
// sanften Tag-Nudge. Anker ist `dueDate` zur frei wählbaren Uhrzeit
// `reminder.atMinutes` (ab 485; Legacy-`offsetMinutes` relativ zu 09:00). Bei
// `recurrence` je Vorkommen im 60-Tage-Horizont eine Erinnerung — erledigte
// und über die Zeit hinaus verschobene Tage nicht; für MICH erledigt (2944d
// #15, je Vorkommen bei einer Serie) oder ohne Teilnahme gar keine.

/**
 * Schedule echten Push-Reminder für einen Task (Sub c, 1108c). Ersetzt den
 * bisherigen Satz der Aufgabe (Vorsilbe `task-rem:<id>:`) in einem Zug.
 */
export async function scheduleTaskReminder(task: Task): Promise<void> {
  // The series' days and the plan come from the core's cards module (card 5).
  await cardsFirst();
  const c = await commitPlan(() => plan("planTaskReminder", { task, ...mine(), parses: stampParses([task]) }));
  if (c.put.length > 0) logDiag("day", "reminder scheduled", `kind=task recurring=${task.recurrence ? 'yes' : 'no'}`);
}

/**
 * Cancel alle Aufgaben-Erinnerungen einer Task-ID — über die Vorsilbe
 * `task-rem:<id>:`, also jeden Tag statt nur das -1..HORIZON+1-Fenster.
 */
export async function cancelTaskReminder(taskId: string): Promise<void> {
  await cardsFirst();
  await commitPlan(() => plan("cancelTaskReminder", { id: taskId }));
}

/**
 * 5267w: what the planner WOULD put for these tasks — read only, nothing is
 * scheduled (the test mode's `calendar.task-deadline` reads the creator's
 * „not done in time" notice from it).
 */
export async function previewTaskReminders(tasks: Task[]): Promise<PlanChange["put"]> {
  await cardsFirst();
  return plan("planTaskReminders", { tasks, ...mine(), parses: stampParses(tasks) }).put ?? [];
}

/**
 * Re-schedule echte Reminder für alle Tasks in EINEM Zug — alles unter
 * `task-rem:` wird ersetzt, auch Einträge gelöschter Aufgaben.
 */
export async function rescheduleAllTaskReminders(src: TaskSource, tally?: ReminderTally): Promise<void> {
  await cardsFirst();
  const c = await commitPlan(() => {
    const tasks = readTasks(src);
    return plan("planTaskReminders", { tasks, ...mine(), parses: stampParses(tasks) });
  });
  if (tally && c.tally) tally["task"] = c.tally;
}
