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

import type { CalendarEvent, EventReminder, EventReminderPreset, CalendarBirthday, TimeBlock, TimeBlockReminder, Task, TaskStatus } from "@/app/types";
import { resolveBlockOnDate } from "@/app/lib/block-substitute";
import { loadTimeBlocksRaw } from "@/app/lib/block-dnd";
import { reminderMinuteOfDay } from "@/app/types";
import { expandRecurrence } from "./rrule";
import { expandEventSegments } from "./event-span";
import { birthdayDateInYear, birthdayReminderDate } from "./calendar-birthdays";
import type { BirthdayReminderRule } from "@/app/lib/day-layout";
import { logDiag } from "@/app/lib/diagnostics";
import { loadNotifSettings } from "@/app/lib/notif-settings";
import { loadIdentity } from "@/app/auth/identity";
import { memberStatusOn, ownDeviceIds, ownMemberIndex } from "@/app/lib/tasks";
import {
  applyReminderChanges,
  type ReminderText,
  type StoredReminder,
} from "@/app/lib/reminder-store";
import { renderReminderText } from "@/app/lib/reminder-text";
import { i18nReady } from "@/i18n/i18n";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";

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

/** 3412: does this event carry a switched-on reminder (new list or legacy single)? */
export function eventHasActiveReminder(ev: CalendarEvent): boolean {
  return ev.reminders && ev.reminders.length > 0
    ? ev.reminders.some((r) => isActivePreset(r.preset))
    : isActivePreset(ev.reminder);
}

function presetOffsetMinutes(preset: EventReminderPreset, customMinutes?: number): number {
  switch (preset) {
    case "10min": return 10;
    case "30min": return 30;
    case "1h": return 60;
    // An untouched „Eigene" row carries no number: the form showed 15, so that is what it means.
    case "custom": return customMinutes || 15;
    default: return 0;
  }
}

/**
 * Zeitpunkt „so lange vor `start`" (2944d #25). Tages-Vorläufe zählen in
 * KALENDER-Tagen zur selben Wanduhr-Zeit, nicht in festen 24 h: über eine
 * Sommer-/Winterzeit-Umstellung hinweg läge „1 Tag vorher" sonst eine Stunde
 * daneben.
 */
function fireAtBefore(start: Date, days: number, minutes: number): number {
  const d = new Date(start);
  if (days) d.setDate(d.getDate() - days);
  return d.getTime() - minutes * 60_000;
}

function eventFireAt(start: Date, r: EventReminder): number {
  if (r.preset === "1day") return fireAtBefore(start, 1, 0);
  return fireAtBefore(start, 0, presetOffsetMinutes(r.preset, r.customMinutes));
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

/** Alles unter diesen Kennungen/Vorsilben durch `put` ersetzen (Neu-Planen). */
function replacePlan(removeIds: readonly string[], removePrefixes: readonly string[], put: readonly StoredReminder[]): Promise<void> {
  return commit({ removeIds, removePrefixes, put, keepDueAt: Date.now() });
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
export async function scheduleReminder(ev: CalendarEvent, tally?: ReminderTally): Promise<void> {
  // The day pieces come from the core's cards module (card 5, card 0.134.5).
  if (!cardsReady()) await whenCards();
  // 2944d #1: Ein Neu-Planen ERSETZT den bisherigen Satz dieses Termins — die
  // nackte Kennung und jede Unter-Kennung (`:r<i>`, `:<datum>:r<i>`). Vorher
  // wurde nur eingetragen: wer eine von zwei Erinnerungen strich, die Regel
  // änderte oder die Erinnerung ganz abschaltete, behielt die alten Einträge,
  // und sie klingelten weiter.
  const removeIds = [ev.id];
  const removePrefixes = [`${ev.id}:`];
  // Ersteller-Selbst-Teilnahme (5.66): einen Termin, den ich nur für andere
  // gestellt habe, erinnert mich nicht — der Satz wird nur abgeräumt.
  if (ev.organizerAttending === false) {
    await replacePlan(removeIds, removePrefixes, []);
    return;
  }
  // Collect all reminder entries: prefer new reminders array, fallback to legacy single
  // NICHT vorgefiltert: Der Index in dieser Liste steckt in der Reminder-Kennung
  // (`:r<i>`). Würden ausgeschaltete Einträge hier herausfallen, rutschten die
  // übrigen auf eine andere Kennung. Ausgeschaltete Einträge werden darum erst
  // in der Schleife übersprungen.
  const reminders: EventReminder[] =
    ev.reminders && ev.reminders.length > 0
      ? ev.reminders
      : isActivePreset(ev.reminder)
        ? [{ preset: ev.reminder, customMinutes: ev.customReminderMinutes }]
        : [];

  const put: StoredReminder[] = [];
  if (reminders.some((r) => isActivePreset(r.preset))) {
    // Ganztags-Termine haben keine Uhrzeit → Anker-Stunde; sonst die echte Startzeit.
    const allday = ev.duration === "allday";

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
    const now = Date.now();

    for (const seg of starts) {
      const eventDate = parseDate(seg.date);
      if (allday) {
        eventDate.setHours(ALLDAY_REMINDER_ANCHOR_HOUR, 0, 0, 0);
      } else {
        eventDate.setHours(0, seg.startMin, 0, 0);
      }
      // Der Text nennt die Start-Uhr DIESES Tages (bei einer Spanne kann sie
      // vom ersten Tag abweichen).
      const msg: ReminderText = allday
        ? { k: "event", title: ev.title, allday: true }
        : { k: "event", title: ev.title, allday: false, time: minToHHMM(seg.startMin) };

      for (let i = 0; i < reminders.length; i++) {
        const r = reminders[i];
        if (!isActivePreset(r.preset)) continue;
        const fireAt = eventFireAt(eventDate, r);
        if (fireAt <= now) continue;

        const reminderId = multi
          ? `${ev.id}:${seg.date}:r${i}`
          : reminders.length === 1 ? ev.id : `${ev.id}:r${i}`;
        put.push(entry(reminderId, fireAt, msg));
      }
    }
    noteScheduled("event", put.length, tally);
  }
  await replacePlan(removeIds, removePrefixes, put);
}

/** Cancel all scheduled reminders for an event (including multi-reminder and per-occurrence variants) */
export async function cancelReminder(eventId: string): Promise<void> {
  // Alt-Schema (nackte Kennung) + jede Unter-Kennung (`:r<i>` und
  // `:<datum>:r<i>`) unabhängig von deren Anzahl, über die Vorsilbe.
  await commit({ removeIds: [eventId], removePrefixes: [`${eventId}:`] });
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
  await commit({
    put: [entry(`cancel:${info.entryId}`, Date.now() + 500, {
      k: 'cancel',
      subject: info.subject,
      time: info.startTime,
      status: info.newStatus,
      ...(info.substituteTeacherName ? { teacher: info.substituteTeacherName } : {}),
    })],
  });
}

// ── Birthday Reminders ──────────────────────────────────────────────────────

const BIRTHDAY_NOMINAL_HOUR = 9; // wall-clock time we treat the birthday as "starting"

/** Der Geburtstag im Jahr `year` um die Nominal-Stunde — der 29. Februar rückt
 *  in Nicht-Schaltjahren auf den 28. (wie im Raster, `calendar-birthdays.ts`). */
function birthdayOccurrence(mmdd: string, year: number): Date | null {
  const iso = birthdayDateInYear(mmdd, year);
  if (!iso) return null;
  const d = parseDate(iso);
  d.setHours(BIRTHDAY_NOMINAL_HOUR, 0, 0, 0);
  return d;
}

/**
 * Plan the reminders of one birthday's next occurrence (this year or next).
 * The lead times are the ones of Settings → Alltag → Geburtstage — they hold
 * for every birthday alike (3300f); a birthday no longer carries its own.
 */
export async function scheduleBirthdayReminder(bd: CalendarBirthday, rules: readonly BirthdayReminderRule[]): Promise<void> {
  // Ersetzt den bisherigen Satz (jedes Jahr, jeder Index) — ein gestrichener
  // oder geänderter Vorlauf klingelt nicht weiter (2944d #1, wie beim Termin).
  const prefix = `birthday:${bd.id}:`;
  await replacePlan([], [prefix], birthdayPlan(bd, rules));
}

function birthdayPlan(bd: CalendarBirthday, rules: readonly BirthdayReminderRule[]): StoredReminder[] {
  const put: StoredReminder[] = [];
  const now = new Date();
  let occYear = now.getFullYear();
  let occ = birthdayOccurrence(bd.date, occYear);
  if (occ && occ.getTime() <= now.getTime()) {
    occYear += 1;
    occ = birthdayOccurrence(bd.date, occYear);
  }
  if (!occ || rules.length === 0) return put;
  const msg: ReminderText = {
    k: 'birthday',
    name: bd.name,
    date: bd.date,
    ...(bd.year ? { age: occYear - bd.year } : {}),
  };
  for (let i = 0; i < rules.length; i++) {
    const fireAt = birthdayReminderDate(occ, rules[i]).getTime();
    if (fireAt <= Date.now()) continue;
    put.push(entry(`birthday:${bd.id}:${occYear}:r${i}`, fireAt, msg));
  }
  return put;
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
  const put = birthdays.flatMap((bd) => birthdayPlan(bd, rules));
  noteScheduled("birthday", put.length, tally);
  await replacePlan([], ["birthday:"], put);
}

/** Cancel all scheduled reminders for a birthday (across all years and reminder indices). */
export async function cancelBirthdayReminder(birthdayId: string): Promise<void> {
  // Die Vorsilbe deckt jedes Jahr und jeden Index ab — unabhängig von der Anzahl.
  await commit({ removePrefixes: [`birthday:${birthdayId}:`] });
}

// ── Time Block Reminders ────────────────────────────────────────────────────

type TimeBlockReminderPreset = 'none' | '5min' | '10min' | '30min' | '1h' | 'custom';

function blockPresetMinutes(preset: TimeBlockReminderPreset, customMinutes?: number): number {
  switch (preset) {
    case '5min': return 5;
    case '10min': return 10;
    case '30min': return 30;
    case '1h': return 60;
    case 'custom': return customMinutes || 15;
    default: return 0;
  }
}

function pad2(n: number): string { return n < 10 ? `0${n}` : `${n}`; }

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function minToHHMM(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

function clockOf(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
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
export async function scheduleBlockReminder(block: TimeBlock, allBlocks?: TimeBlock[], tally?: ReminderTally): Promise<void> {
  // Ersetzt den bisherigen Satz des Blocks (jeder Tag, jeder Index, 2944d #1).
  const prefix = `block:${block.id}:`;
  const put: StoredReminder[] = [];
  const ownReminders = block.reminders ?? [];
  const hasSubstitute = block.exceptions?.some((ex) => !!ex.substituteBlockId) ?? false;
  if ((ownReminders.length > 0 || hasSubstitute) && block.daysOfWeek && block.daysOfWeek.length > 0) {
    const blocks = allBlocks ?? loadTimeBlocksRaw();
    const [hh, mm] = block.startTime.split(':').map(Number);

    for (const dow of block.daysOfWeek) {
      const occ = nextBlockOccurrence(block, dow, hh, mm, blocks);
      if (!occ) continue;
      const ds = toDateStr(occ.at);
      // Name des Blocks, der an dem Tag wirklich in diesem Fenster steht.
      const msg: ReminderText = { k: 'block', name: occ.effective.name, time: block.startTime };

      for (let i = 0; i < occ.reminders.length; i++) {
        const r = occ.reminders[i];
        if (r.preset === 'none') continue;
        const fireAt = fireAtBefore(occ.at, 0, blockPresetMinutes(r.preset, r.customMinutes));
        if (fireAt <= Date.now()) continue;
        put.push(entry(`block:${block.id}:${ds}:r${i}`, fireAt, msg));
      }
    }
    noteScheduled("block", put.length, tally);
  }
  await replacePlan([], [prefix], put);
}

/** Cancel all scheduled reminders for a block across all days and reminder indices. */
export async function cancelBlockReminder(blockId: string): Promise<void> {
  // Die Vorsilbe deckt jeden Tag und jeden Index ab — unabhängig von der Anzahl.
  await commit({ removePrefixes: [`block:${blockId}:`] });
}

// ── Task Nudges ──────────────────────────────────────────────────────────────

const NUDGE_HOUR = 11; // wall-clock Uhrzeit für den täglichen Nudge
const NUDGE_HORIZON_DAYS = 7; // wie viele Tage voraus geschedult wird

/**
 * MEIN Stand einer Aufgabe (2944d #15) — derselbe Blick wie die Tagesansicht
 * (`effectiveStatus` in DayView): bei einer geteilten Aufgabe zählt mein
 * Mitglieder-Eintrag (konto-weit über `ownMemberIndex`, je Vorkommen über
 * `memberStatusOn`), nicht der Aufgaben-Status. Vorher stupste ein Teilnehmer,
 * der längst abgehakt hatte, weiter an, solange die anderen offen waren.
 *
 * `null` = ich nehme nicht teil: geteilte Aufgabe, in deren Teilnehmern ich
 * nicht stehe — der Urheber, der sie nur für andere gestellt hat (5.66). Den
 * stupst nichts an und den erinnert nichts.
 */
function myTaskStatus(task: Task, date?: string): TaskStatus | null {
  const members = task.invitedMembers ?? [];
  if (members.length === 0) return task.status;
  const me = loadIdentity()?.deviceId ?? "";
  const idx = ownMemberIndex(members, me, ownDeviceIds());
  if (idx < 0) return null;
  return memberStatusOn(members[idx], date);
}

function isTaskNudgeEligible(task: Task, todayStr: string): boolean {
  const status = myTaskStatus(task);
  if (status === null) return false;
  // Snooze-Roll-Over: eine abgelaufene Snooze (snoozedUntil <= heute) gilt wie
  // 'open' — analog zum Tagesfilter der Anzeige (DayView `dayTaskItems`). Der
  // gespeicherte status bleibt 'snoozed' (Roll-Over ist nur ein Filter, keine
  // Mutation), daher hier mitprüfen — sonst bekommt eine snooze-abgelaufene
  // Task nie wieder einen Nudge, bis sie manuell angefasst wird.
  if (status === 'snoozed') {
    return !!task.snoozedUntil && task.snoozedUntil.slice(0, 10) <= todayStr;
  }
  if (status !== 'open') return false;
  // Nudge nur bei fehlendem oder vergangenem dueDate.
  if (task.dueDate && task.dueDate > todayStr) return false;
  return true;
}

/** Die Tages-Anstupser einer Aufgabe im Horizont (ohne zu schreiben). */
function buildTaskNudges(task: Task, now: Date): StoredReminder[] {
  const todayStr = toDateStr(now);
  if (!isTaskNudgeEligible(task, todayStr)) return [];
  const snoozeMs = task.snoozedUntil ? new Date(task.snoozedUntil).getTime() : 0;
  const out: StoredReminder[] = [];
  for (let offset = 0; offset < NUDGE_HORIZON_DAYS; offset++) {
    const fireDate = new Date(now);
    fireDate.setDate(now.getDate() + offset);
    fireDate.setHours(NUDGE_HOUR, 0, 0, 0);
    const fireMs = fireDate.getTime();
    if (fireMs <= now.getTime()) continue;
    if (fireMs < snoozeMs) continue;
    const dKey = toDateStr(fireDate);
    // Struktur statt fertigem Satz (2944d #17): der Text folgt der Sprache.
    out.push(entry(`task:${task.id}:${dKey}`, fireMs, {
      k: 'nudge', taskId: task.id, title: task.title, createdAt: task.createdAt, day: dKey,
    }));
  }
  return out;
}

/**
 * Schedule Push-Nudges für einen offenen Task — pro Tag genau einen um
 * NUDGE_HOUR Uhr, NUDGE_HORIZON_DAYS Tage voraus. Tasks, die für MICH nicht
 * offen sind, oder mit zukünftigem `dueDate` werden übersprungen, Tage vor
 * `snoozedUntil` ebenfalls. Ersetzt den bisherigen Satz in einem Zug.
 */
export async function scheduleTaskNudge(task: Task): Promise<void> {
  // Nur planen, wo der Nutzer den Anstupser eingeschaltet hat (Default aus).
  // Steht der Schalter auf aus, räumt das Ersetzen mit leerem Satz, was ein
  // früherer Stand ungefragt geplant hatte.
  const put = loadNotifSettings().taskNudges ? buildTaskNudges(task, new Date()) : [];
  await replacePlan([], [`task:${task.id}:`], put);
}

/**
 * Cancel alle anstehenden Nudges für eine Task-ID.
 *
 * Über die Vorsilbe `task:<id>:` — sie trifft jeden Tag, auch einen außerhalb
 * des Horizonts stehen gebliebenen. Die Aufgaben-Erinnerung (`task-rem:…`) hat
 * ihre eigene Vorsilbe und bleibt unberührt.
 */
export async function cancelTaskNudge(taskId: string): Promise<void> {
  await commit({ removePrefixes: [`task:${taskId}:`] });
}

/**
 * Re-schedule alle Tasks in EINEM Zug: alles unter `task:` wird durch den
 * frisch gerechneten Satz ersetzt. Das trifft auch Anstupser, deren Aufgabe es
 * gar nicht mehr gibt (Support #101) — und bei ausgeschaltetem Schalter ist der
 * neue Satz leer, also wird alles geräumt.
 */
export async function rescheduleAllTaskNudges(tasks: Task[], tally?: ReminderTally): Promise<void> {
  const now = new Date();
  const put = loadNotifSettings().taskNudges ? tasks.flatMap((t) => buildTaskNudges(t, now)) : [];
  if (tally) tally["task-nudge"] = { items: tasks.length, reminders: put.length };
  await replacePlan([], ["task:"], put);
}

/**
 * Jeden Tages-Anstupser aus dem Plan nehmen — über die Vorsilbe `task:`, also
 * für alle Aufgaben und alle Tage auf einmal.
 *
 * Die Vorsilbe trifft die punktuelle Aufgaben-Erinnerung NICHT: deren Kennungen
 * beginnen mit `task-rem:`, und `"task-rem:…".startsWith("task:")` ist falsch.
 */
export async function cancelAllTaskNudges(): Promise<void> {
  await commit({ removePrefixes: ["task:"] });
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

function taskReminderEntry(task: Task, dueDate: string, fireAt: number): StoredReminder {
  return entry(`task-rem:${task.id}:${dueDate}`, fireAt, {
    k: 'task',
    title: task.title,
    date: dueDate,
    ...(task.description ? { description: task.description.slice(0, 120) } : {}),
  });
}

/**
 * Die Aufgaben-Erinnerungen einer Aufgabe im Horizont (ohne zu schreiben).
 *
 * Voraussetzungen: `task.reminder` und `task.dueDate` gesetzt; für MICH nicht
 * erledigt (2944d #15 — bei geteilten Aufgaben zählt mein Eintrag, je Vorkommen
 * bei einer Serie; wer nicht teilnimmt, bekommt keine). Bei `recurrence` alle
 * Vorkommen im 60-Tage-Horizont (completedDates und in die Zukunft reichende
 * snoozedDates werden respektiert). Auch einmalige Aufgaben nur innerhalb
 * dieses Horizonts — weiter entfernte zieht das tägliche Neu-Planen nach.
 */
function buildTaskReminders(task: Task): StoredReminder[] {
  if (!task.reminder || !task.dueDate) return [];
  const mine = myTaskStatus(task);
  if (mine === null) return [];
  const now = Date.now();
  const minuteOfDay = reminderMinuteOfDay(task.reminder);
  const today = new Date();
  const horizonEnd = new Date(today);
  horizonEnd.setDate(today.getDate() + TASK_REMINDER_HORIZON_DAYS);
  const endStr = toDateStr(horizonEnd);
  const out: StoredReminder[] = [];

  if (task.recurrence) {
    if (task.status === 'done') return [];
    const dates = expandRecurrence(task.dueDate, task.recurrence, toDateStr(today), endStr);
    const completed = task.completedDates ?? {};
    for (const date of dates) {
      if ((completed[date] ?? 0) > 0) continue;
      if (myTaskStatus(task, date) === 'done') continue;
      const fireAt = taskReminderFireAt(date, minuteOfDay);
      const snoozedUntil = task.snoozedDates?.[date];
      if (snoozedUntil && new Date(snoozedUntil).getTime() > fireAt) continue;
      if (fireAt <= now) continue;
      out.push(taskReminderEntry(task, date, fireAt));
    }
    return out;
  }

  if (mine === 'done') return [];
  if (task.dueDate > endStr) return [];
  const fireAt = taskReminderFireAt(task.dueDate, minuteOfDay);
  if (mine === 'snoozed' && task.snoozedUntil && fireAt < new Date(task.snoozedUntil).getTime()) return [];
  if (fireAt <= now) return [];
  out.push(taskReminderEntry(task, task.dueDate, fireAt));
  return out;
}

/**
 * Schedule echten Push-Reminder für einen Task (Sub c, 1108c). Ersetzt den
 * bisherigen Satz der Aufgabe (Vorsilbe `task-rem:<id>:`) in einem Zug.
 */
export async function scheduleTaskReminder(task: Task): Promise<void> {
  // The series' days come from the core's cards module (card 5).
  if (!cardsReady()) await whenCards();
  const put = buildTaskReminders(task);
  if (put.length > 0) logDiag("day", "reminder scheduled", `kind=task recurring=${task.recurrence ? 'yes' : 'no'}`);
  await replacePlan([], [`task-rem:${task.id}:`], put);
}

/**
 * Cancel alle Aufgaben-Erinnerungen einer Task-ID — über die Vorsilbe
 * `task-rem:<id>:`, also jeden Tag statt nur das -1..HORIZON+1-Fenster.
 */
export async function cancelTaskReminder(taskId: string): Promise<void> {
  await commit({ removePrefixes: [`task-rem:${taskId}:`] });
}

/**
 * Re-schedule echte Reminder für alle Tasks in EINEM Zug — alles unter
 * `task-rem:` wird ersetzt, auch Einträge gelöschter Aufgaben.
 */
export async function rescheduleAllTaskReminders(tasks: Task[], tally?: ReminderTally): Promise<void> {
  if (!cardsReady()) await whenCards();
  const put = tasks.flatMap(buildTaskReminders);
  if (tally) tally["task"] = { items: tasks.length, reminders: put.length };
  await replacePlan([], ["task-rem:"], put);
}
