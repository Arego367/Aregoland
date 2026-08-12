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

import type { CalendarEvent, EventReminder, EventReminderPreset, CalendarBirthday, BirthdayReminderPreset, TimeBlock, TimeBlockReminder, Task } from "@/app/types";
import { resolveBlockOnDate } from "@/app/lib/block-substitute";
import { loadTimeBlocksRaw } from "@/app/lib/block-dnd";
import { reminderMinuteOfDay } from "@/app/types";
import { getTaskNudgeCopy } from "./nudge-copy";
import { expandRecurrence } from "./rrule";
import { expandEventSegments } from "./event-span";
import { logDiag } from "@/app/lib/diagnostics";
import { loadNotifSettings } from "@/app/lib/notif-settings";
import {
  putReminder,
  removeReminder,
  removeRemindersByPrefix,
  type StoredReminder,
} from "@/app/lib/reminder-store";

function parseDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Die Vorlaufzeiten, die eine eingeschaltete Erinnerung haben kann — `none` ist
 * bewusst NICHT dabei.
 *
 * Wozu die Liste: Ob eine Erinnerung eingeschaltet ist, wurde bisher über
 * `preset !== 'none'` entschieden. Ein Termin ohne Erinnerungs-Feld (aus einem
 * Import, von einem älteren Stand oder vom Zweitgerät) hat dort aber gar keinen
 * Wert — und `undefined !== 'none'` ist wahr. Solche Termine galten damit als
 * „Erinnerung an", bekamen mangels Vorlaufzeit 0 ms und klingelten exakt zur
 * Startzeit, obwohl der Nutzer nie etwas eingeschaltet hatte (Support #101).
 * Gegen eine Positiv-Liste geprüft, zählt nur ein echter Wert als „an".
 */
const ACTIVE_REMINDER_PRESETS: ReadonlySet<string> = new Set<EventReminderPreset>([
  "10min", "30min", "1h", "1day", "custom",
]);

/** Ist das eine eingeschaltete Erinnerung? Alles Unbekannte gilt als „aus". */
function isActivePreset(preset: EventReminderPreset | undefined): boolean {
  return typeof preset === "string" && ACTIVE_REMINDER_PRESETS.has(preset);
}

function presetOffsetMs(preset: EventReminderPreset, customMinutes?: number): number {
  switch (preset) {
    case "10min": return 10 * 60_000;
    case "30min": return 30 * 60_000;
    case "1h": return 60 * 60_000;
    case "1day": return 24 * 60 * 60_000;
    case "custom": return (customMinutes ?? 0) * 60_000;
    default: return 0;
  }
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

/**
 * Eine Erinnerung in den lokalen Plan schreiben und den Service Worker (falls
 * vorhanden) anstoßen, damit sein Timer sofort nachzieht.
 */
async function planReminder(sw: ServiceWorker | null, reminder: StoredReminder): Promise<void> {
  await putReminder(reminder);
  sw?.postMessage({ type: "SCHEDULE_REMINDER", reminder });
}

/** Eine Erinnerung aus dem lokalen Plan nehmen (+ Service Worker anstoßen). */
async function unplanReminder(sw: ServiceWorker | null, eventId: string): Promise<void> {
  await removeReminder(eventId);
  sw?.postMessage({ type: "CANCEL_REMINDER", eventId });
}

/** Alle Erinnerungen mit dieser Kennungs-Vorsilbe aus dem Plan nehmen. */
async function unplanReminderPrefix(sw: ServiceWorker | null, prefix: string): Promise<void> {
  await removeRemindersByPrefix(prefix);
  sw?.postMessage({ type: "CANCEL_REMINDER_PREFIX", prefix });
}

/**
 * Signalisiert dem Push-Routing (usePushRouting), dass sich der lokale
 * Erinnerungs-Plan geändert hat → es spiegelt ihn (debounced) dorthin, wo er
 * abgearbeitet wird: in die eigene App-Hülle (Android-Wecker, ohne Netz) und —
 * nur wo das nötig bleibt — als Feuer-Zeitpunkte an den Server. Jede
 * Schedule-/Cancel-Mutation ruft das auf; der Listener bündelt Stoß-Aufrufe
 * (z.B. rescheduleAll*) zu einem Abgleich.
 */
function dispatchRemindersChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event("aregoland:reminders-changed")); } catch { /* egal */ }
}

/** Wie viele Tage voraus Reminder einer Termin-Serie geschedult werden. */
const EVENT_REMINDER_HORIZON_DAYS = 60;

/**
 * Anker-Stunde (lokale Zeit) für Ganztags-Termine. Da ein `allday`-Termin keine
 * Uhrzeit hat, wird die Erinnerung relativ zu dieser nominalen Tageszeit
 * gerechnet (analog {@link BIRTHDAY_NOMINAL_HOUR} und `TASK_REMINDER_ANCHOR_HOUR`).
 */
const ALLDAY_REMINDER_ANCHOR_HOUR = 9;

/**
 * Schedule reminders via the Service Worker (supports multiple reminders).
 *
 * Bei `ev.rrule` werden alle Vorkommen im {@link EVENT_REMINDER_HORIZON_DAYS}-
 * Horizont expandiert (analog zu {@link scheduleTaskReminder}) und je Vorkommen
 * jede Erinnerung geschedult — sonst feuerte bei einer Serie, deren Master-Datum
 * in der Vergangenheit liegt, gar keine Erinnerung mehr. `exdates` werden über
 * {@link expandRecurrence} respektiert. Idempotent: Reminder-IDs sind aus Datum
 * und Index abgeleitet, ein Re-Schedule überschreibt denselben Eintrag.
 */
export async function scheduleReminder(ev: CalendarEvent): Promise<void> {
  // Ersteller-Selbst-Teilnahme (5.66): einen Termin, den ich nur für andere
  // gestellt habe, erinnert mich nicht. Ein schon geplanter Satz wird dabei
  // mit abgeräumt — sonst klingelte er nach dem Abwählen weiter.
  if (ev.organizerAttending === false) {
    await cancelReminder(ev.id);
    return;
  }
  dispatchRemindersChanged(); // 350b: Server-Schedule (echter Push) nachziehen
  // Collect all reminder entries: prefer new reminders array, fallback to legacy single
  // NICHT vorgefiltert: Der Index in dieser Liste steckt in der Reminder-Kennung
  // (`:r<i>`). Würden ausgeschaltete Einträge hier herausfallen, rutschten die
  // übrigen auf eine andere Kennung — der schon geplante Eintrag unter der alten
  // bliebe liegen und dieselbe Erinnerung klingelte zweimal. Ausgeschaltete
  // Einträge werden darum erst in der Schleife übersprungen.
  const reminders: EventReminder[] =
    ev.reminders && ev.reminders.length > 0
      ? ev.reminders
      : isActivePreset(ev.reminder)
        ? [{ preset: ev.reminder, customMinutes: ev.customReminderMinutes }]
        : [];

  if (!reminders.some((r) => isActivePreset(r.preset))) return;
  logDiag("day", "reminder scheduled", `kind=event count=${reminders.length}`);

  const sw = await getSW();
  // Ganztags-Termine haben keine Uhrzeit → Anker-Stunde; sonst die echte Startzeit.
  const allday = ev.duration === "allday";
  const notifBody = allday ? "Ganztägig" : `${ev.startTime} Uhr`;

  // Wann klingelt es? Ein Termin kann heute mehrere Zeitpunkte haben:
  //   • Wiederholung (5.5) — ein Satz je Vorkommen im Horizont.
  //   • Spanne (5.4.4)     — ein Satz je TAG der Spanne, jeweils zur Start-Uhr:
  //     bei einer dreitägigen Schulung will man an jedem Morgen erinnert werden,
  //     nicht nur am ersten.
  // Beides kommt aus derselben Expansion, die auch die Anzeige speist —
  // ausgefallene Tage (`exdates`) fallen dabei schon heraus.
  const today = new Date();
  const horizonEnd = new Date(today);
  horizonEnd.setDate(today.getDate() + EVENT_REMINDER_HORIZON_DAYS);
  const segments = expandEventSegments(ev, toDateStr(today), toDateStr(horizonEnd));
  // Ganztägig: jeder Tag der Spanne (der Block hat keinen eigenen Anfang je Tag).
  // Sonst nur die Fenster-Anfänge — der Auslauf eines Fensters über Mitternacht
  // (00:00–06:00 am Folgetag) ist kein zweiter Termin und weckt niemanden.
  const starts = segments.filter((seg) => allday || seg.startsHere);
  // Datum in die Kennung, sobald es mehr als einen Zeitpunkt gibt. Der einzelne
  // Termin behält das Bestands-Schema (nackte Kennung bzw. `:r<i>`).
  const multi = Boolean(ev.rrule) || starts.length > 1;

  for (const seg of starts) {
    const eventDate = parseDate(seg.date);
    if (allday) {
      eventDate.setHours(ALLDAY_REMINDER_ANCHOR_HOUR, 0, 0, 0);
    } else {
      eventDate.setHours(0, seg.startMin, 0, 0);
    }
    const eventMs = eventDate.getTime();

    for (let i = 0; i < reminders.length; i++) {
      const r = reminders[i];
      if (!isActivePreset(r.preset)) continue;
      const fireAt = eventMs - presetOffsetMs(r.preset, r.customMinutes);
      if (fireAt <= Date.now()) continue;

      const reminderId = multi
        ? `${ev.id}:${seg.date}:r${i}`
        : reminders.length === 1 ? ev.id : `${ev.id}:r${i}`;

      await planReminder(sw, {
        eventId: reminderId,
        title: `Termin: ${ev.title}`,
        body: notifBody,
        fireAt,
      });
    }
  }
}

/** Cancel all scheduled reminders for an event (including multi-reminder and per-occurrence variants) */
export async function cancelReminder(eventId: string): Promise<void> {
  dispatchRemindersChanged();
  const sw = await getSW();
  // Alt-Schema (nackte Kennung) + jede Unter-Kennung (`:r<i>` und
  // `:<datum>:r<i>`) unabhängig von deren Anzahl, über die Vorsilbe.
  await unplanReminder(sw, eventId);
  await unplanReminderPrefix(sw, `${eventId}:`);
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

function slotReminderOffsetMs(offset: SlotReminderOffset): number {
  switch (offset) {
    case '10min': return 10 * 60_000;
    case '30min': return 30 * 60_000;
    case '1h': return 60 * 60_000;
    default: return 10 * 60_000;
  }
}

export interface SlotReminderInfo {
  slotId: string;
  templateId: string;
  spaceId: string;
  title: string;
  startTime: string;   // ISO datetime
}

/** Schedule a reminder for a booked slot */
export async function scheduleSlotReminder(
  slot: SlotReminderInfo,
  offset: SlotReminderOffset = '10min',
): Promise<void> {
  const fireAt = new Date(slot.startTime).getTime() - slotReminderOffsetMs(offset);
  if (fireAt <= Date.now()) return;

  dispatchRemindersChanged();
  await planReminder(await getSW(), {
    eventId: `slot:${slot.slotId}`,
    title: `Buchung: ${slot.title}`,
    body: `Startet um ${new Date(slot.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} Uhr`,
    fireAt,
  });
}

/** Cancel a slot reminder */
export async function cancelSlotReminder(slotId: string): Promise<void> {
  await cancelReminder(`slot:${slotId}`);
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
  const title = info.newStatus === 'cancelled'
    ? `${info.subject} fällt aus`
    : `${info.subject} — Vertretung`;
  const body = info.newStatus === 'cancelled'
    ? `${info.subject} um ${info.startTime} Uhr fällt heute aus.`
    : `${info.subject} um ${info.startTime} Uhr — Vertretung durch ${info.substituteTeacherName ?? '?'}`;

  // Sofort fällig: in den Plan legen und gleich abarbeiten lassen — der halbe
  // Sekunden-Vorlauf gibt dem Abarbeiter (Service Worker bzw. lokaler Läufer)
  // Zeit, den Eintrag zu sehen.
  dispatchRemindersChanged();
  await planReminder(await getSW(), {
    eventId: `cancel:${info.entryId}`,
    title,
    body,
    fireAt: Date.now() + 500,
  });
  await checkReminders();
}

// ── Birthday Reminders ──────────────────────────────────────────────────────

const BIRTHDAY_NOMINAL_HOUR = 9; // wall-clock time we treat the birthday as "starting"

function birthdayPresetOffsetMs(preset: BirthdayReminderPreset, customMinutes?: number): number {
  switch (preset) {
    case '1day': return 24 * 60 * 60_000;
    case '1week': return 7 * 24 * 60 * 60_000;
    case 'custom': return (customMinutes ?? 0) * 60_000;
    default: return 0;
  }
}

function birthdayBody(bd: CalendarBirthday, occYear: number): string {
  const [, dStr] = bd.date.split('-');
  const d = parseInt(dStr, 10);
  const months = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
  const m = parseInt(bd.date.slice(0, 2), 10);
  const dateLabel = `${d}. ${months[m - 1]}`;
  if (bd.year) return `${dateLabel} — ${occYear - bd.year}. Geburtstag`;
  return dateLabel;
}

/** Schedule reminders for a birthday's next upcoming occurrence (this year or next). */
export async function scheduleBirthdayReminder(bd: CalendarBirthday): Promise<void> {
  dispatchRemindersChanged(); // 350b: Server-Schedule (echter Push) nachziehen
  if (!bd.reminders || bd.reminders.length === 0) return;
  logDiag("day", "reminder scheduled", `kind=birthday count=${bd.reminders.length}`);

  const sw = await getSW();
  const now = new Date();
  const m = parseInt(bd.date.slice(0, 2), 10);
  const d = parseInt(bd.date.slice(3, 5), 10);

  let occYear = now.getFullYear();
  const thisYearOcc = new Date(occYear, m - 1, d, BIRTHDAY_NOMINAL_HOUR, 0, 0, 0);
  if (thisYearOcc.getTime() <= now.getTime()) occYear += 1;
  const occMs = new Date(occYear, m - 1, d, BIRTHDAY_NOMINAL_HOUR, 0, 0, 0).getTime();

  const body = birthdayBody(bd, occYear);

  for (let i = 0; i < bd.reminders.length; i++) {
    const r = bd.reminders[i];
    if (r.preset === 'none') continue;
    const fireAt = occMs - birthdayPresetOffsetMs(r.preset, r.customMinutes);
    if (fireAt <= Date.now()) continue;

    const reminderId = `birthday:${bd.id}:${occYear}:r${i}`;

    await planReminder(sw, {
      eventId: reminderId,
      title: `Geburtstag: ${bd.name}`,
      body,
      fireAt,
    });
  }
}

/** Cancel all scheduled reminders for a birthday (across all years and reminder indices). */
export async function cancelBirthdayReminder(birthdayId: string): Promise<void> {
  dispatchRemindersChanged();
  // Die Vorsilbe deckt jedes Jahr und jeden Index ab — unabhängig von der Anzahl.
  await unplanReminderPrefix(await getSW(), `birthday:${birthdayId}:`);
}

// ── Time Block Reminders ────────────────────────────────────────────────────

type TimeBlockReminderPreset = 'none' | '5min' | '10min' | '30min' | '1h' | 'custom';

function blockPresetOffsetMs(preset: TimeBlockReminderPreset, customMinutes?: number): number {
  switch (preset) {
    case '5min': return 5 * 60_000;
    case '10min': return 10 * 60_000;
    case '30min': return 30 * 60_000;
    case '1h': return 60 * 60_000;
    case 'custom': return (customMinutes ?? 0) * 60_000;
    default: return 0;
  }
}

function pad2(n: number): string { return n < 10 ? `0${n}` : `${n}`; }

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Find the next occurrence of a weekly block weekday within the upcoming 14 days that really
 *  brings a reminder. Übersprungen werden: Tage, an denen der Block ausfällt (Ausnahme ohne
 *  Ersatz), und Tage, deren geltender Block gar keine Erinnerung trägt.
 *  Liegt an dem Tag ein Ersatz-Block (5.10.3), zählen SEINE Erinnerungen — zur Startzeit des
 *  Fensters, das er füllt.
 *  App weekday convention: 0=Mo, 1=Di, ..., 6=So. JS Date.getDay(): 0=Sun..6=Sat. */
function nextBlockOccurrence(
  block: TimeBlock,
  weekdayMonZero: number,
  hh: number,
  mm: number,
  allBlocks: TimeBlock[],
): { at: Date; effective: TimeBlock; reminders: TimeBlockReminder[] } | null {
  const jsTargetDow = (weekdayMonZero + 1) % 7;
  const now = new Date();
  for (let offset = 0; offset < 14; offset++) {
    const cand = new Date(now);
    cand.setDate(now.getDate() + offset);
    cand.setHours(hh, mm, 0, 0);
    if (cand.getDay() !== jsTargetDow) continue;
    if (cand.getTime() <= now.getTime()) continue;
    const effective = resolveBlockOnDate(block, toDateStr(cand), allBlocks);
    if (!effective) continue;
    const reminders = effective.reminders ?? [];
    if (reminders.length === 0) continue;
    return { at: cand, effective, reminders };
  }
  return null;
}

/**
 * Schedule the next occurrence of each weekday's reminders for a TimeBlock.
 *
 * `allBlocks` wird nur für die Ersatz-Blöcke der Ausnahmen gebraucht (5.10.3);
 * ohne Angabe kommt der gespeicherte Stand — die Aufrufer haben vorher
 * gespeichert. Die Erinnerungs-IDs hängen immer am ORIGINAL-Block, damit
 * `cancelBlockReminder(block.id)` weiter alles davon einsammelt.
 */
export async function scheduleBlockReminder(block: TimeBlock, allBlocks?: TimeBlock[]): Promise<void> {
  dispatchRemindersChanged(); // 350b: Server-Schedule (echter Push) nachziehen
  const ownReminders = block.reminders ?? [];
  const hasSubstitute = block.exceptions?.some((ex) => !!ex.substituteBlockId) ?? false;
  if (ownReminders.length === 0 && !hasSubstitute) return;
  if (!block.daysOfWeek || block.daysOfWeek.length === 0) return;
  const blocks = allBlocks ?? loadTimeBlocksRaw();
  logDiag("day", "reminder scheduled", `kind=block count=${ownReminders.length}`);

  const sw = await getSW();
  const [hh, mm] = block.startTime.split(':').map(Number);

  for (const dow of block.daysOfWeek) {
    const occ = nextBlockOccurrence(block, dow, hh, mm, blocks);
    if (!occ) continue;
    const occMs = occ.at.getTime();
    const ds = toDateStr(occ.at);

    for (let i = 0; i < occ.reminders.length; i++) {
      const r = occ.reminders[i];
      if (r.preset === 'none') continue;
      const fireAt = occMs - blockPresetOffsetMs(r.preset, r.customMinutes);
      if (fireAt <= Date.now()) continue;

      const reminderId = `block:${block.id}:${ds}:r${i}`;

      await planReminder(sw, {
        eventId: reminderId,
        // Name des Blocks, der an dem Tag wirklich in diesem Fenster steht.
        title: `Zeitblock: ${occ.effective.name}`,
        body: `${block.startTime} Uhr`,
        fireAt,
      });
    }
  }
}

/** Cancel all scheduled reminders for a block across all days and reminder indices. */
export async function cancelBlockReminder(blockId: string): Promise<void> {
  dispatchRemindersChanged();
  // Die Vorsilbe deckt jeden Tag und jeden Index ab — unabhängig von der Anzahl.
  await unplanReminderPrefix(await getSW(), `block:${blockId}:`);
}

// ── Task Nudges ──────────────────────────────────────────────────────────────


const NUDGE_HOUR = 11; // wall-clock Uhrzeit für den täglichen Nudge
const NUDGE_HORIZON_DAYS = 7; // wie viele Tage voraus geschedult wird

function isTaskNudgeEligible(task: Task, todayStr: string): boolean {
  // Snooze-Roll-Over: eine abgelaufene Snooze (snoozedUntil <= heute) gilt wie
  // 'open' — analog zum Anzeige-Filter getOpenTasksForToday (tasks.ts). Der
  // gespeicherte status bleibt 'snoozed' (Roll-Over ist nur ein Filter, keine
  // Mutation), daher hier mitprüfen — sonst bekommt eine snooze-abgelaufene
  // Task nie wieder einen Nudge, bis sie manuell angefasst wird.
  if (task.status === 'snoozed') {
    return !!task.snoozedUntil && task.snoozedUntil.slice(0, 10) <= todayStr;
  }
  if (task.status !== 'open') return false;
  // Nudge nur bei fehlendem oder vergangenem dueDate.
  if (task.dueDate && task.dueDate > todayStr) return false;
  return true;
}

/**
 * Schedule Push-Nudges für einen offenen Task — pro Tag genau einen um
 * NUDGE_HOUR Uhr, NUDGE_HORIZON_DAYS Tage voraus. Tasks mit `status !==
 * 'open'` oder zukünftigem `dueDate` werden übersprungen, Tage vor
 * `snoozedUntil` ebenfalls. Ruft erst {@link cancelTaskNudge}, damit
 * Re-Schedules sauber sind.
 */
export async function scheduleTaskNudge(task: Task): Promise<void> {
  dispatchRemindersChanged(); // 350b: Server-Schedule (echter Push) nachziehen
  await cancelTaskNudge(task.id);

  // Nur planen, wo der Nutzer den Anstupser eingeschaltet hat (Default aus).
  // Steht der Schalter auf aus, hat das `cancelTaskNudge` oben schon geräumt,
  // was ein früherer Stand ungefragt geplant hatte.
  if (!loadNotifSettings().taskNudges) return;

  const now = new Date();
  const todayStr = toDateStr(now);
  if (!isTaskNudgeEligible(task, todayStr)) return;

  const sw = await getSW();
  const snoozeMs = task.snoozedUntil ? new Date(task.snoozedUntil).getTime() : 0;

  for (let offset = 0; offset < NUDGE_HORIZON_DAYS; offset++) {
    const fireDate = new Date(now);
    fireDate.setDate(now.getDate() + offset);
    fireDate.setHours(NUDGE_HOUR, 0, 0, 0);
    const fireMs = fireDate.getTime();
    if (fireMs <= now.getTime()) continue;
    if (fireMs < snoozeMs) continue;

    const dKey = toDateStr(fireDate);
    const copy = getTaskNudgeCopy(task, dKey, now);

    await planReminder(sw, {
      eventId: `task:${task.id}:${dKey}`,
      title: copy.title,
      body: copy.body,
      fireAt: fireMs,
    });
  }
}

/**
 * Cancel alle anstehenden Nudges für eine Task-ID.
 *
 * Über die Vorsilbe `task:<id>:` — sie trifft jeden Tag, auch einen außerhalb
 * des Horizonts stehen gebliebenen. Die frühere Tag-für-Tag-Schleife räumte nur
 * ein Fenster von -1 bis HORIZON+1 und ließ alles davor/dahinter liegen. Die
 * Aufgaben-Erinnerung (`task-rem:…`) hat ihre eigene Vorsilbe und bleibt
 * unberührt.
 */
export async function cancelTaskNudge(taskId: string): Promise<void> {
  dispatchRemindersChanged();
  await unplanReminderPrefix(await getSW(), `task:${taskId}:`);
}

/**
 * Re-schedule alle offenen Tasks. Aufrufer triggert das pro Status-Änderung
 * oder täglich (z.B. via `aregoland-tasks-changed`-Event oder App-Init).
 */
export async function rescheduleAllTaskNudges(tasks: Task[]): Promise<void> {
  // Schalter aus → in EINEM Zug alles unter `task:` räumen, statt Aufgabe für
  // Aufgabe. Das trifft auch Anstupser, deren Aufgabe es gar nicht mehr gibt —
  // und genau die liegen auf den Geräten, die den Schwall schon bekommen haben
  // (Support #101): Der Plan war ungefragt gefüllt, bevor es den Schalter gab.
  // Der Aufruf beim Alltag-Start räumt sie damit einmalig weg.
  if (!loadNotifSettings().taskNudges) {
    await cancelAllTaskNudges();
    return;
  }
  for (const task of tasks) {
    await scheduleTaskNudge(task);
  }
}

/**
 * Jeden Tages-Anstupser aus dem Plan nehmen — über die Vorsilbe `task:`, also
 * für alle Aufgaben und alle Tage auf einmal.
 *
 * Die Vorsilbe trifft die punktuelle Aufgaben-Erinnerung NICHT: deren Kennungen
 * beginnen mit `task-rem:`, und `"task-rem:…".startsWith("task:")` ist falsch.
 */
export async function cancelAllTaskNudges(): Promise<void> {
  dispatchRemindersChanged();
  await unplanReminderPrefix(await getSW(), "task:");
}

// ── Task Reminders (Sub c, 1108c) ───────────────────────────────────────────
//
// Echte, punktuelle Reminder für Aufgaben mit `task.reminder` — ergänzen den
// sanften Tag-Nudge aus `scheduleTaskNudge`. Anker ist `dueDate` zur frei
// wählbaren Uhrzeit `reminder.atMinutes` (ab 485; Legacy-`offsetMinutes` wird
// via reminderMinuteOfDay aufgelöst). Bei `recurrence` wird pro Vorkommen im
// 60-Tage-Horizont je ein Reminder geschedult.

const TASK_REMINDER_HORIZON_DAYS = 60;

/**
 * Baut den fireAt-Zeitpunkt (ms) für ein Task-Vorkommen am Tag `dueDate`.
 * `minuteOfDay` = Uhrzeit in Minuten seit Mitternacht (0–1439).
 */
function taskReminderFireAt(dueDate: string, minuteOfDay: number): number {
  const d = parseDate(dueDate);
  d.setHours(0, minuteOfDay, 0, 0);
  return d.getTime();
}

function taskReminderId(taskId: string, dueDate: string): string {
  return `task-rem:${taskId}:${dueDate}`;
}

function postTaskReminder(sw: ServiceWorker | null, task: Task, dueDate: string, fireAt: number): Promise<void> {
  return planReminder(sw, {
    eventId: taskReminderId(task.id, dueDate),
    title: `Aufgabe: ${task.title}`,
    body: task.description ? task.description.slice(0, 120) : `${dueDate}`,
    fireAt,
  });
}

/**
 * Schedule echten Push-Reminder für einen Task (Sub c, 1108c).
 *
 * Voraussetzungen: `task.reminder` und `task.dueDate` gesetzt. Done-/snoozed-
 * Tasks werden übersprungen. Bei `recurrence` werden alle Vorkommen im
 * 60-Tage-Horizont geschedult (completedDates und in die Zukunft reichende
 * snoozedDates werden respektiert). Auch einmalige Aufgaben werden nur
 * innerhalb dieses Horizonts geschedult, damit {@link cancelTaskReminder} jeden
 * Eintrag wieder abräumen kann (164b).
 *
 * Idempotent: ruft erst {@link cancelTaskReminder}, sodass Re-Schedules sauber
 * sind.
 */
export async function scheduleTaskReminder(task: Task): Promise<void> {
  dispatchRemindersChanged(); // 350b: Server-Schedule (echter Push) nachziehen
  await cancelTaskReminder(task.id);

  if (!task.reminder) return;
  if (!task.dueDate) return;
  if (task.status === 'done') return;
  logDiag("day", "reminder scheduled", `kind=task recurring=${task.recurrence ? 'yes' : 'no'}`);

  const sw = await getSW();
  const now = Date.now();
  const minuteOfDay = reminderMinuteOfDay(task.reminder);

  // Horizont-Grenze (164b): nur innerhalb dieses Fensters schedulen, damit
  // cancelTaskReminder (gleicher -1..HORIZON+1-Sweep) jeden geplanten Eintrag
  // wieder abräumen kann. Die wiederkehrende Aufgabe war schon so begrenzt; die
  // einmalige plante bisher ohne Grenze und konnte so beim Entfernen/
  // Datumswechsel einen verwaisten SW-Eintrag jenseits des Cancel-Fensters
  // hinterlassen. Weiter entfernte Fälligkeiten werden bei der nächsten Mutation
  // bzw. Sync der Aufgabe (reconcileTaskScheduling / tasks-sync) nachgezogen,
  // sobald sie ins Fenster rutschen — ein 60+-Tage-altes SW-Timer würde laut
  // Doku 5.7 ohnehin nicht überleben.
  const today = new Date();
  const horizonEnd = new Date(today);
  horizonEnd.setDate(today.getDate() + TASK_REMINDER_HORIZON_DAYS);
  const endStr = toDateStr(horizonEnd);

  if (task.recurrence) {
    const startStr = toDateStr(today);
    const dates = expandRecurrence(task.dueDate, task.recurrence, startStr, endStr);
    const completed = task.completedDates ?? {};
    for (const date of dates) {
      if ((completed[date] ?? 0) > 0) continue;
      const snoozedUntil = task.snoozedDates?.[date];
      if (snoozedUntil && new Date(snoozedUntil).getTime() > taskReminderFireAt(date, minuteOfDay)) continue;
      const fireAt = taskReminderFireAt(date, minuteOfDay);
      if (fireAt <= now) continue;
      await postTaskReminder(sw, task, date, fireAt);
    }
    return;
  }

  // Fälligkeit jenseits des Horizonts: noch nicht schedulen (siehe oben), sonst
  // bliebe der Eintrag außerhalb des Cancel-Fensters und leakt bei Entfernen/
  // Datumswechsel.
  if (task.dueDate > endStr) return;
  if (task.status === 'snoozed' && task.snoozedUntil) {
    const snoozeMs = new Date(task.snoozedUntil).getTime();
    const fireAt = taskReminderFireAt(task.dueDate, minuteOfDay);
    if (fireAt < snoozeMs) return;
  }
  const fireAt = taskReminderFireAt(task.dueDate, minuteOfDay);
  if (fireAt <= now) return;
  await postTaskReminder(sw, task, task.dueDate, fireAt);
}

/**
 * Cancel alle Aufgaben-Erinnerungen einer Task-ID — über die Vorsilbe
 * `task-rem:<id>:`, also jeden Tag statt nur das -1..HORIZON+1-Fenster.
 */
export async function cancelTaskReminder(taskId: string): Promise<void> {
  dispatchRemindersChanged();
  await unplanReminderPrefix(await getSW(), `task-rem:${taskId}:`);
}

/** Re-schedule echte Reminder für alle Tasks. Aufrufer triggert pro Mutation. */
export async function rescheduleAllTaskReminders(tasks: Task[]): Promise<void> {
  for (const task of tasks) {
    await scheduleTaskReminder(task);
  }
}
