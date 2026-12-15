/**
 * Den ganzen Erinnerungs-Plan neu rechnen — beim Start jeder Sitzung, täglich,
 * beim Wiederkommen der App, bei Zeitzonen- und Sprachwechsel (2944d #2).
 *
 * Vorher wurde der Plan nur nachgezogen, wenn jemand den Kalender-Bildschirm
 * öffnete. Die Horizonte sind aber begrenzt (Termine/Aufgaben 60 Tage,
 * Zeitblöcke 14 Tage, Anstupser 7 Tage): wer eine Woche nur Chat und Alltag
 * benutzte, bekam keine Anstupser mehr, und ein Zeitblock verstummte nach zwei
 * Wochen. Eine neue Zeitzone ließ die alten Wanduhr-Zeiten stehen. Card 326
 * sagte schon „beim App-Start" — jetzt stimmt es.
 *
 * Der Aufruf hängt mit EINER Zeile im Push-Routing (`usePushRouting`); die
 * Logik steht hier.
 *
 * Profil-Wechsel (2944d #5): Vor dem ersten Rechnen wird der Plan für die
 * Identität dieser Sitzung beansprucht (`claimReminderPlan`) — gehört er einem
 * anderen Profil, wird er geräumt, bevor irgendetwas gelesen, gespiegelt oder an
 * den Server gemeldet wird.
 */

import i18n from "@/i18n/i18n";
import type { CalendarEvent, Task } from "@/app/types";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { replanBirthdayReminders } from "@/app/lib/calendar-birthday-sources";
import { loadTimeBlocksRaw } from "@/app/lib/block-dnd";
import { loadTasks } from "@/app/lib/tasks";
import { houseEventReminderItems, houseReminderItems } from "@/app/lib/room-tasks";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { loadSpaces } from "@/app/lib/spaces-domain";
import {
  scheduleReminder,
  cancelReminder,
  scheduleBlockReminder,
  rescheduleAllTaskNudges,
  rescheduleAllTaskReminders,
  dispatchRemindersChanged,
  formatReminderTally,
  type ReminderTally,
} from "@/app/lib/reminder-scheduler";
import { claimReminderPlan, readAllReminders, putReminders, type StoredReminder } from "@/app/lib/reminder-store";
import { renderReminderText } from "@/app/lib/reminder-text";
import { logDiag } from "@/app/lib/diagnostics";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";

/** Wie oft nachgesehen wird, ob ein neuer Tag / eine andere Zone gilt. */
const CHECK_INTERVAL_MS = 5 * 60_000;

function pad2(n: number): string { return n < 10 ? `0${n}` : `${n}`; }

function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Kennung der geltenden Zeitzone. Name UND die Abstände im Januar/Juli: auch
 * eine Umgebung ohne Zonen-Namen erkennt so einen Zonen-Wechsel — die normale
 * Sommer-/Winterzeit-Umstellung dagegen nicht (die rechnen die Wanduhr-Zeiten
 * im Plan ohnehin richtig).
 */
function zoneKey(): string {
  let name = "";
  try { name = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { /* ohne Intl */ }
  const y = new Date().getFullYear();
  return `${name}|${new Date(y, 0, 1).getTimezoneOffset()}|${new Date(y, 6, 1).getTimezoneOffset()}`;
}

/**
 * Jeden Eintrag mit Struktur in der AKTUELLEN Sprache neu schreiben (2944d #17).
 * Service Worker und Android-Wecker haben keinen Wortschatz; sie zeigen den
 * fertigen Text. Das deckt auch Einträge ohne Quelle zum Neu-Planen ab
 * (Buchungen, Stunden-Absagen).
 */
export async function rerenderStoredReminders(): Promise<number> {
  const all = await readAllReminders();
  const changed: StoredReminder[] = [];
  for (const r of all) {
    if (!r?.msg) continue;
    try {
      const { title, body } = renderReminderText(r.msg);
      if (title !== r.title || body !== r.body) changed.push({ ...r, title, body });
    } catch { /* unlesbare Struktur — Eintrag bleibt wie er ist */ }
  }
  if (changed.length > 0) {
    await putReminders(changed);
    dispatchRemindersChanged();
  }
  return changed.length;
}

/**
 * 4894: the own tasks plus the house tasks that remind me — one set under
 * `task-rem:`, so a house task's reminder is replaced and cleared with them.
 */
function withHouseTasks(tasks: Task[]): Task[] {
  let house: Task[] = [];
  try { house = houseReminderItems(loadSpaces().map((s) => s.id)); } catch { /* the own tasks alone */ }
  return house.length ? [...tasks, ...house] : tasks;
}

/**
 * 4699z (card 0.1.121): the house appointments that remind me are planned
 * like my own (the house layer's ids), every other one of the houses — not
 * mine, without rows, deleted — leaves the plan.
 */
export async function replanHouseEventReminders(tally?: ReminderTally): Promise<void> {
  if (!cardsReady()) await whenCards();
  let items: { remind: CalendarEvent[]; cancel: string[] } = { remind: [], cancel: [] };
  try { items = houseEventReminderItems(loadSpaces().map((s) => s.id)); } catch { return; }
  for (const id of items.cancel) {
    try { await cancelReminder(id); } catch { /* nächster */ }
  }
  for (const ev of items.remind) {
    try { await scheduleReminder(ev, tally); } catch { /* nächster */ }
  }
}

/** 4894: a house task changed — its reminders follow (the task set only). */
export async function replanTaskReminders(): Promise<void> {
  if (!cardsReady()) await whenCards();
  await rescheduleAllTaskReminders(() => withHouseTasks(loadTasks()));
}

/**
 * Alles, wofür es eine Quelle gibt, neu planen (in Reihe, best-effort).
 *
 * 3362: the whole plan, not only what changed — card 5.7 needs it at every
 * start: the horizons roll forward with the day, and a new time zone moves
 * every wall-clock time. What it does not need is a line per item; the run
 * counts into one tally and logs ONE line (`kind=items/reminders`).
 */
export async function rescheduleAllReminders(): Promise<void> {
  const tally: ReminderTally = {};
  // 3897a: the appointments are read by the core's cards module.
  if (!cardsReady()) await whenCards();
  const events = loadCalendarEvents();
  for (const ev of events) {
    try { await scheduleReminder(ev, tally); } catch { /* nächster */ }
  }
  try { await replanHouseEventReminders(tally); } catch { /* weiter */ }
  try { await replanBirthdayReminders(tally); } catch { /* weiter */ }
  const blocks = loadTimeBlocksRaw();
  for (const b of blocks) {
    try { await scheduleBlockReminder(b, blocks, tally); } catch { /* nächster */ }
  }
  // 6427: the task list is read when the replan's turn comes, not before —
  // a task added meanwhile (and planned) stays in the set that replaces all.
  try { await rescheduleAllTaskNudges(loadTasks, tally); } catch { /* weiter */ }
  try { await rescheduleAllTaskReminders(() => withHouseTasks(loadTasks()), tally); } catch { /* weiter */ }
  try { await rerenderStoredReminders(); } catch { /* weiter */ }
  logDiag("day", "reminder plan replanned", formatReminderTally(tally));
}

/**
 * Für die Sitzung dieser Identität einrichten. Gibt die Abmelde-Funktion zurück.
 *
 * Gerechnet wird beim Start (nach dem Beanspruchen des Plans), dann wann immer
 * sich Tag, Zeitzone oder Sprache geändert haben — geprüft im 5-Minuten-Takt,
 * beim Sichtbarwerden und beim Fokus. Ein Lauf zur Zeit; was währenddessen
 * anfällt, läuft einmal danach.
 */
export function setupReminderReplan(ownerId: string): () => void {
  let stopped = false;
  let lastKey = "";
  let running = false;
  let again = false;
  let claimed = false;

  const run = async (): Promise<void> => {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        if (!claimed) {
          claimed = true;
          const cleared = await claimReminderPlan(ownerId).catch(() => false);
          if (cleared) logDiag("day", "reminder plan cleared", "reason=other-profile");
        }
        if (stopped) return;
        await rescheduleAllReminders();
      } while (again && !stopped);
    } finally {
      running = false;
    }
  };

  const check = (force = false) => {
    if (stopped) return;
    const key = `${todayKey()}|${zoneKey()}|${i18n.language ?? ""}`;
    if (!force && key === lastKey) return;
    lastKey = key;
    void run();
  };

  const onVisible = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") check();
  };
  const onFocus = () => check();
  const onLanguage = () => check(true);
  // 4894: a house task's reminders follow its change (made here or received).
  let houseTimer: ReturnType<typeof setTimeout> | null = null;
  const onHouseTasks = () => {
    if (houseTimer) clearTimeout(houseTimer);
    houseTimer = setTimeout(() => { houseTimer = null; if (!stopped && claimed) void replanTaskReminders().catch(() => {}); }, 500);
  };

  // 4699z: a house appointment's reminders follow the house (made here or received).
  let houseEventTimer: ReturnType<typeof setTimeout> | null = null;
  const offSpaces = subscribeSpacesChanged(() => {
    if (houseEventTimer) clearTimeout(houseEventTimer);
    houseEventTimer = setTimeout(() => { houseEventTimer = null; if (!stopped && claimed) void replanHouseEventReminders().catch(() => {}); }, 500);
  });

  check(true);
  const timer = setInterval(() => check(), CHECK_INTERVAL_MS);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  if (typeof window !== "undefined") window.addEventListener("focus", onFocus);
  if (typeof window !== "undefined") window.addEventListener("aregoland:room-tasks-changed", onHouseTasks);
  i18n.on("languageChanged", onLanguage);

  return () => {
    stopped = true;
    clearInterval(timer);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    if (typeof window !== "undefined") window.removeEventListener("focus", onFocus);
    if (typeof window !== "undefined") window.removeEventListener("aregoland:room-tasks-changed", onHouseTasks);
    if (houseTimer) clearTimeout(houseTimer);
    if (houseEventTimer) clearTimeout(houseEventTimer);
    offSpaces();
    i18n.off("languageChanged", onLanguage);
  };
}
