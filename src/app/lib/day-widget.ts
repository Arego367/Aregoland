// Alltag-Homescreen-Widget — Schnappschuss-Erzeugung (Aufgabe 697).
//
// Zwei native Android-Widgets („Heute" + „Monat", desktop/tauri-plugin-
// aregolandnative) rendern die Alltag-Daten auf dem Startbildschirm. Sie haben
// keinen Zugriff auf localStorage der WebView — deshalb rechnet die App hier
// einen kompakten JSON-Schnappschuss aus den lokalen Quellen (Termine,
// Geburtstage, Aufgaben, Tage-Konfiguration) und spiegelt ihn über die native
// Brücke in app-private SharedPreferences (kein Server — eiserne Regel).
//
// Farben kommen als aufgelöste #RRGGBB aus den Theme-Rollen mit, damit das
// Widget dem Nutzer-Erscheinungsbild (Hell/Dunkel, Akzent) folgt — RemoteViews
// kann kein CSS. Schema siehe DayWidgetShared.kt.
//
// 2944d #13 (Entscheidung Aras): Der Schnappschuss liegt in einfachen
// app-privaten SharedPreferences und das Widget steht offen auf dem Startbild-
// schirm. Termin-/Aufgaben-Namen stehen darum nur drin, wenn der Nutzer
// „Namen im Widget zeigen" bewusst einschaltet (Default AUS) — sonst neutrale
// Wörter („Termin", „Aufgabe"). Bei gesperrtem Gerät geht ein LEERER
// Schnappschuss raus; bei einem Kind-Konto, dessen Benachrichtigungen der
// Verwalter festgelegt hat, bleiben die Namen aus.
//
// 2944d #17: Alle Texte (Tages-Köpfe, Abschnitte, „aktualisiert", „+N mehr")
// entstehen hier in der App-Sprache — das Widget hat keinen Wortschatz.

import type { CalendarEvent, CalendarBirthday, Task } from '@/app/types';
import { loadCalendarEvents, inMyCalendar } from '@/app/lib/calendar-events-store';
import {
  loadTasks,
  loadTaskLists,
  expandTaskOccurrences,
  parseTaskOccurrenceId,
  isTaskVisible,
} from '@/app/lib/tasks';
import { expandRecurrence } from '@/app/lib/rrule';
import { expandEventDisplay, eventDatesInRange } from '@/app/lib/event-span';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import {
  getMonthGrid,
  computeRollingDates,
  toDateStr,
} from '@/app/lib/calendar-grid';
import { nativeSetDayWidgetData } from '@/app/lib/native/bridge';
import {
  loadDayWidgetFilter,
  DAY_PREFERENCES_EVENT,
  type DayWidgetFilter,
} from '@/app/lib/day-preferences';
import i18n from '@/i18n/i18n';
import { appLocale, formatClockStamp } from '@/app/lib/clock-format';
import { loadNotifSettings } from '@/app/lib/notif-settings';
import { isChildAccount } from '@/app/lib/child-lock';
import { isGuardianLocked, GUARDIAN_LOCKS_EVENT } from '@/app/lib/guardian-locks';
import { isDeviceLocked, DEVICE_LOCK_CHANGED_EVENT } from '@/app/auth/device-lock';
import { shownBirthdays, BIRTHDAY_SOURCE_EVENTS } from '@/app/lib/calendar-birthday-sources';

const DAYS_CONFIG_KEY = 'aregoland_calendar_days_config';

interface DaysConfig {
  count: number;
  selectedDays: number[];
  startHour: number;
  endHour: number;
}

const DEFAULT_DAYS_CONFIG: DaysConfig = {
  count: 3,
  selectedDays: [0, 1, 2, 3, 4, 5, 6],
  startHour: 0,
  endHour: 24,
};

function loadDaysConfig(): DaysConfig {
  try {
    const raw = localStorage.getItem(DAYS_CONFIG_KEY);
    if (!raw) return DEFAULT_DAYS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<DaysConfig>;
    return { ...DEFAULT_DAYS_CONFIG, ...parsed };
  } catch {
    return DEFAULT_DAYS_CONFIG;
  }
}

/** The birthdays Alltag shows (3300f): from contacts and entered by hand, none while switched off. */
function readBirthdays(): CalendarBirthday[] {
  try {
    return shownBirthdays();
  } catch {
    return [];
  }
}

// ── Theme-Rollen → #RRGGBB auflösen ──────────────────────────────────────────
// RemoteViews kann kein CSS/OKLCH — der Web-Kern löst jede Rolle zur Laufzeit in
// echtes sRGB auf. getComputedStyle liefert die Rolle im modernen Chromium als
// `oklch(…)`-String (die Serialisierung bleibt im Farbraum, wird NICHT zu rgb
// konvertiert); erst ein Canvas rasterisiert den Wert zuverlässig in 8-Bit-sRGB
// (Hell/Dunkel + Akzent automatisch mit-gerechnet).

function toHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')).join('');
}

/**
 * Löst die Theme-Rollen in `#RRGGBB` auf. Liefert `null`, wenn das Theme noch
 * nicht angewendet ist (Rollen-Variablen leer) — dann bleibt `theme` aus dem
 * Schnappschuss weg und das native Widget nutzt seine sicheren Fallback-Farben,
 * statt ein unsichtbares Ganz-Schwarz zu zeigen.
 */
function resolveThemeColors(): Record<string, string> | null {
  if (getComputedStyle(document.documentElement).getPropertyValue('--background').trim() === '') {
    return null;
  }
  const roles: Record<string, string> = {
    bg: 'var(--background)',
    surface: 'var(--surface)',
    text: 'var(--text)',
    textMuted: 'var(--text-muted)',
    accent: 'var(--accent)',
    event: 'var(--icon-violet)',
    task: 'var(--icon-green)',
    list: 'var(--icon-amber)',
    birthday: 'var(--icon-pink)',
  };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const probe = document.createElement('span');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  document.documentElement.appendChild(probe);

  const out: Record<string, string> = {};
  try {
    for (const [key, expr] of Object.entries(roles)) {
      probe.style.color = expr;
      const computed = getComputedStyle(probe).color; // z.B. "oklch(0.2 0.02 277)"
      ctx.fillStyle = '#000000';
      ctx.fillStyle = computed; // ungültig → bleibt #000000
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      out[key] = toHex(r, g, b);
    }
  } finally {
    probe.remove();
  }
  return out;
}

// ── Datums-Helfer ─────────────────────────────────────────────────────────────

const RAW = { interpolation: { escapeValue: false } } as const;

function t(key: string, vars?: Record<string, unknown>): string {
  return i18n.t(key, { ...RAW, ...(vars ?? {}) }) as string;
}

function fmt(d: Date, opts: Intl.DateTimeFormatOptions, fallback: string): string {
  try {
    return d.toLocaleDateString(appLocale(), opts);
  } catch {
    return fallback;
  }
}

/** „Sonntag, 6. Juli" in der App-Sprache. */
function dayLabel(d: Date): string {
  return fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }, toDateStr(d));
}

/** „Juli 2026" in der App-Sprache. */
function monthLabel(d: Date): string {
  return fmt(d, { month: 'long', year: 'numeric' }, `${d.getMonth() + 1}/${d.getFullYear()}`);
}

/** Kurze Wochentags-Namen ab Montag („Mo" … „So") in der App-Sprache. */
function weekdayShortNames(): string[] {
  // 2024-01-01 war ein Montag.
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(2024, 0, 1 + i);
    return fmt(d, { weekday: 'short' }, String(i)).replace(/\.$/, '');
  });
}

/**
 * Dürfen Termin-/Aufgaben-Namen ins Widget? (2944d #13)
 *
 * Nur mit dem eigenen Schalter (Default AUS). Beim Kind-Konto, dessen
 * Benachrichtigungs-Einstellungen der Verwalter festgelegt hat, bleiben sie aus
 * — der Schalter ist dort auch gesperrt (NotificationsTab).
 */
export function widgetTitlesAllowed(): boolean {
  if (!loadNotifSettings().widgetTitles) return false;
  if (isChildAccount() && isGuardianLocked('notifications')) return false;
  return true;
}

// ── Termine/Aufgaben/Geburtstage für einen Tag ───────────────────────────────

/** Dauer eines Termins in Minuten (für die „schon vorbei"-Prüfung). Ganztägige
 *  Termine liefern `null` — sie gelten den ganzen Tag als aktuell. */
function eventDurationMinutes(ev: CalendarEvent): number | null {
  switch (ev.duration) {
    case 'allday': return null;
    case '15min': return 15;
    case '30min': return 30;
    case '1h': return 60;
    case '2h': return 120;
    // Fehlt die Dauer bei 'custom', lieber NICHT ausblenden (könnte noch laufen)
    // — `null` behandelt den Termin den ganzen Tag als aktuell.
    case 'custom': return ev.customDurationMinutes != null ? Math.max(0, ev.customDurationMinutes) : null;
    default: return 0;
  }
}

/** HH:mm → Minuten seit Mitternacht; ungültig → 0. */
function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

/**
 * Termine eines Tages, sortiert (ganztägig zuerst, dann nach Startzeit).
 * `hidePastBeforeMin`: für HEUTE die aktuelle Uhrzeit in Minuten — bereits
 * beendete Termine (Ende ≤ jetzt) werden ausgeblendet; laufende und kommende
 * bleiben, ganztägige immer (Forgejo #58). Für andere Tage `null`.
 */
function eventsForDay(
  events: CalendarEvent[],
  iso: string,
  hidePastBeforeMin: number | null,
): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const ev of events) {
    // Wiederholung und Spanne (5.4.4) in einem: ein mehrtägiger Termin steht an
    // jedem Tag seiner Spanne im Widget, mit dem Zeitfenster DIESES Tages.
    for (const disp of expandEventDisplay(ev, iso, iso)) {
      if (hidePastBeforeMin !== null) {
        const dur = eventDurationMinutes(disp);
        if (dur !== null) {
          const endMin = hhmmToMinutes(disp.startTime) + dur;
          if (endMin <= hidePastBeforeMin) continue; // schon vorbei
        }
      }
      out.push(disp);
    }
  }
  out.sort((a, b) => {
    if (a.duration === 'allday' && b.duration !== 'allday') return -1;
    if (b.duration === 'allday' && a.duration !== 'allday') return 1;
    return a.startTime.localeCompare(b.startTime);
  });
  return out;
}

/** Offene Aufgaben für einen Tag — gespiegelt an der App-Tagesansicht (DayView
 *  5.37), nur ohne die dort zusätzlich gezeigten Erledigten. Wiederkehrende
 *  Aufgaben liefern ausschließlich das Vorkommen GENAU dieses Tages — NICHT die
 *  frühere Roll-Over-Logik von getOpenTasksForToday (2944 entfallen), die alle nie abgehakten Alt-
 *  Vorkommen seit Serienstart mitrollt und damit Einträge zeigt, die in der App
 *  nirgends sichtbar sind (Forgejo #63). Heute rollen nur einmalige überfällige
 *  Aufgaben mit (wie in der App); künftige Tage zeigen exakt dort Fälliges.
 *  Sub-Aufgaben (parentTaskId) bleiben draußen — die App zeigt sie nur genestet
 *  unter ihrem Parent, nie als eigene Zeile. Bewusste Abweichung: Listen-
 *  Aufgaben bleiben tages-gebunden (Widget = Tages-Agenda), während die App-
 *  Listen-Bubbles ihre Items datumsunabhängig als persistente Sammlung zeigen. */
function tasksForDay(
  iso: string,
  todayIso: string,
  allTasks: Task[],
  events: CalendarEvent[],
): Task[] {
  const isToday = iso === todayIso;
  const out: Task[] = [];
  for (const t of allTasks) {
    if (t.parentTaskId) continue; // Sub-Aufgaben: in der App nur genestet
    if (t.recurrence) continue; // Serien unten je Tages-Vorkommen
    if (isToday) {
      if (t.status === 'open') {
        if (!t.dueDate || t.dueDate <= iso) out.push(t);
      } else if (t.status === 'snoozed') {
        if (t.snoozedUntil && t.snoozedUntil.slice(0, 10) <= iso) out.push(t);
      }
    } else if (t.dueDate === iso && t.status !== 'done') {
      out.push(t);
    }
  }
  const occurrenceMasters = allTasks.filter((t) => !t.parentTaskId);
  for (const occ of expandTaskOccurrences(occurrenceMasters, iso, iso)) {
    if (occ.status === 'done') continue;
    if (
      isToday &&
      occ.status === 'snoozed' &&
      !(occ.snoozedUntil && occ.snoozedUntil.slice(0, 10) <= iso)
    ) {
      continue; // heute weggedrückt — kommt erst am Snooze-Datum wieder
    }
    out.push(occ);
  }
  // Trigger-gesperrte Aufgaben (dependsOn-Schwelle nicht erreicht) verbirgt die
  // App — das Widget genauso, sonst zeigt es Unsichtbares. Stichtag ist wie in
  // der App-Tagesansicht der jeweilige Tag (Zeit-Trigger können bis zu einem
  // Folgetag aufgehen). Termine gehen mit rein — Termin-Blocker (805).
  return out.filter((t) => {
    const masterId = parseTaskOccurrenceId(t.id)?.masterId ?? t.id;
    const master = allTasks.find((m) => m.id === masterId) ?? t;
    return isTaskVisible(master, allTasks, iso, events);
  });
}

function birthdaysForDay(birthdays: CalendarBirthday[], iso: string): CalendarBirthday[] {
  const mmdd = iso.slice(5);
  return birthdays.filter((b) => b.date === mmdd);
}

// ── Schnappschuss bauen ───────────────────────────────────────────────────────

interface WidgetItem {
  // `header` ist eine Abschnitts-Überschrift („Termine"/„Aufgaben"/Listen-Name),
  // damit das Widget die Sektionen der App-Tagesansicht abbildet statt alles in
  // eine flache Liste zu werfen (Forgejo #58). `role` färbt die Überschrift in
  // die Kategorie-Farbe (Termin/Aufgabe/Liste).
  kind: 'event' | 'birthday' | 'task' | 'list' | 'header';
  lead?: string;
  title: string;
  role?: 'event' | 'task' | 'list';
}

/** Exportiert für den Smoke-Test (tests/day-widget.smoke.mjs) — die App selbst
 *  geht nur über `pushDayWidgetSnapshot()`. */
export function buildSnapshot(): string {
  const events = loadCalendarEvents();
  // Nur für andere gestellt (5.66, 3336): nicht meine Zeit, nicht als Zeile im
  // Widget. Als Termin-Blocker einer Aufgabe (805) zählt er weiter mit.
  const myEvents = events.filter(inMyCalendar);
  const birthdays = readBirthdays();
  const allTasks = loadTasks();
  const taskLists = loadTaskLists();
  const config = loadDaysConfig();
  const filter: DayWidgetFilter = loadDayWidgetFilter();

  const now = new Date();
  const todayIso = toDateStr(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  // Namen nur mit Erlaubnis (2944d #13) — sonst ein neutrales Wort je Art.
  const named = widgetTitlesAllowed();
  const nameOr = (title: string, neutral: string) => (named ? title : neutral);
  const neutralEvent = t('day.widget.neutralEvent');
  const neutralBirthday = t('day.widget.neutralBirthday');
  const neutralTask = t('day.widget.neutralTask');
  const neutralList = t('day.widget.neutralList');

  // ── Tage („Heute" + rollierende Tage nach Tage-Konfiguration) ──
  // 2944d #12: EIN Tag mehr als gezeigt — nach Mitternacht (App zu) blendet das
  // Widget den abgelaufenen Tag aus und rückt auf; ohne Vorrat stünde dort bis
  // zum nächsten App-Start der gestrige Tag. Gezeigt werden `showDays`.
  const count = Math.max(1, Math.min(7, config.count || 1));
  const rolling = computeRollingDates(now, count + 1, config.selectedDays);
  const days = rolling.map((d) => {
    const iso = toDateStr(d);
    // Nur für HEUTE vergangene Termine ausblenden (Forgejo #58).
    const hidePastBeforeMin = iso === todayIso ? nowMin : null;
    // Nach Abschnitten gruppiert wie die App-Tagesansicht (5.37): erst „Termine"
    // (mit Geburtstagen), dann „Aufgaben" (freistehend), dann je Liste ein
    // eigener Abschnitt mit dem Listen-Namen. Jeder nicht-leere Abschnitt bekommt
    // eine Überschrift-Zeile, damit Termin/Aufgabe/Liste klar getrennt sind
    // statt alles in eine flache Liste zu kippen (Forgejo #58).
    const items: WidgetItem[] = [];

    if (filter.events) {
      const evs = eventsForDay(myEvents, iso, hidePastBeforeMin);
      const bdays = birthdaysForDay(birthdays, iso);
      if (evs.length > 0 || bdays.length > 0) {
        items.push({ kind: 'header', title: t('day.eventsTitle'), role: 'event' });
        for (const ev of evs) {
          items.push({
            kind: 'event',
            lead: ev.duration === 'allday' ? '' : formatClockStamp(ev.startTime),
            title: nameOr(ev.title, neutralEvent),
          });
        }
        for (const b of bdays) items.push({ kind: 'birthday', title: nameOr(b.name, neutralBirthday) });
      }
    }

    // Aufgaben/Listen einmal für den Tag holen, dann trennen. Listen-Aufgaben
    // (mit `listId`) und freistehende Aufgaben sind getrennt schaltbar.
    const dayTasks = tasksForDay(iso, todayIso, allTasks, events);
    if (filter.tasks) {
      const free = dayTasks.filter((t) => !t.listId);
      if (free.length > 0) {
        items.push({ kind: 'header', title: t('day.freestandingTasksTitle'), role: 'task' });
        for (const task of free) items.push({ kind: 'task', title: nameOr(task.title, neutralTask) });
      }
    }
    if (filter.lists) {
      const byList = new Map<string, Task[]>();
      for (const t of dayTasks) {
        if (!t.listId) continue;
        const bucket = byList.get(t.listId);
        if (bucket) bucket.push(t);
        else byList.set(t.listId, [t]);
      }
      // In stabiler Listen-Reihenfolge (loadTaskLists), je Liste ein Abschnitt.
      const covered = new Set<string>();
      for (const l of taskLists) {
        const ts = byList.get(l.id);
        if (!ts || ts.length === 0) continue;
        covered.add(l.id);
        items.push({ kind: 'header', title: nameOr(l.title, neutralList), role: 'list' });
        for (const task of ts) items.push({ kind: 'list', title: nameOr(task.title, neutralTask) });
      }
      // Auffang: Aufgaben mit einer `listId`, deren Liste (noch) nicht in
      // loadTaskLists steht (Sync-Race, gerade gelöschte Liste) — sammeln unter
      // einem generischen „Listen"-Abschnitt statt sie stumm fallenzulassen.
      const orphaned: Task[] = [];
      for (const [listId, ts] of byList) {
        if (!covered.has(listId)) orphaned.push(...ts);
      }
      if (orphaned.length > 0) {
        items.push({ kind: 'header', title: t('day.listsTitle'), role: 'list' });
        for (const task of orphaned) items.push({ kind: 'list', title: nameOr(task.title, neutralTask) });
      }
    }

    return { date: iso, dayLabel: dayLabel(d), items };
  });

  // Wochentags-Kopf (Montag zuerst — getMonthGrid ist Montag-basiert).
  const weekdays = weekdayShortNames();

  // ── Monats-Raster (aktueller Monat + der nächste) ──
  // 2944s (4): Der nächste Monat reist mit — nach einem Monatswechsel zeigt das
  // Widget ihn, ohne dass die App erst geöffnet werden muss
  // (MonthWidgetProvider wählt den Monat, der heute enthält).
  const monthBlock = (year: number, month: number) => {
    const grid = getMonthGrid(year, month);
    const monthStart = toDateStr(new Date(year, month, 1));
    const monthEnd = toDateStr(new Date(year, month + 1, 0));

    // Markierungs-Titel für den ganzen Monat vorrechnen: je Tag den Titel des
    // ersten Eintrags merken (Priorität Termin > Aufgabe > Geburtstag), damit das
    // Monats-Widget lesbaren Text statt nur Punkte zeigen kann. Titel gekappt,
    // damit der Schnappschuss klein bleibt (RemoteViews kürzt visuell selbst).
    // Ohne Namens-Erlaubnis (2944d #13) trägt die Zelle nur ihre Marke.
    const keepFirst = (map: Map<string, string>, key: string, title: string) => {
      if (!map.has(key)) map.set(key, named ? title.trim().slice(0, 40) : '');
    };
    // Der Widget-Filter (Termine/Aufgaben/Listen) gilt auch fürs Monats-Raster,
    // damit beide Widgets denselben Auswahl-Wunsch spiegeln (Forgejo #58). Das
    // Monats-Raster kennt keine getrennte Listen-Markierung — Aufgaben-Marken
    // erscheinen, sobald Aufgaben ODER Listen gewünscht sind.
    const showTaskMarks = filter.tasks || filter.lists;
    const eventTitles = new Map<string, string>();
    if (filter.events) {
      for (const ev of myEvents) {
        for (const d of eventDatesInRange(ev, monthStart, monthEnd)) {
          keepFirst(eventTitles, d, ev.title);
        }
      }
    }
    const taskTitles = new Map<string, string>();
    if (showTaskMarks) {
      for (const t of allTasks) {
        if (t.status === 'done') continue;
        if (t.listId ? !filter.lists : !filter.tasks) continue;
        if (t.recurrence && t.dueDate) {
          for (const d of expandRecurrence(t.dueDate, t.recurrence, monthStart, monthEnd)) {
            // Bereits abgehakte Vorkommen sind erledigt — keine Marke (Forgejo #63).
            if ((t.completedDates?.[d] ?? 0) > 0) continue;
            keepFirst(taskTitles, d, t.title);
          }
        } else if (t.dueDate && t.dueDate >= monthStart && t.dueDate <= monthEnd) {
          keepFirst(taskTitles, t.dueDate, t.title);
        }
      }
    }
    const birthdayTitles = new Map<string, string>(); // Schlüssel MM-DD
    if (filter.events) {
      for (const b of birthdays) keepFirst(birthdayTitles, b.date, b.name);
    }

    const cells = grid.flat().map((cell) => {
      if (!cell) return { day: 0 };
      const iso = toDateStr(cell);
      let mark = '';
      let title = '';
      const ev = eventTitles.get(iso);
      const tk = taskTitles.get(iso);
      const bd = birthdayTitles.get(iso.slice(5));
      if (ev !== undefined) { mark = 'event'; title = ev; }
      else if (tk !== undefined) { mark = 'task'; title = tk; }
      else if (bd !== undefined) { mark = 'birthday'; title = bd; }
      return { day: cell.getDate(), iso, mark, title };
    });
    return {
      label: monthLabel(new Date(year, month, 1)),
      weekdays,
      cells,
    };
  };


  const theme = resolveThemeColors();
  const snapshot = {
    updatedAt: Date.now(),
    ...(theme ? { theme } : {}),
    showDays: count,
    days,
    month: monthBlock(now.getFullYear(), now.getMonth()),
    nextMonth: (() => { const n = new Date(now.getFullYear(), now.getMonth() + 1, 1); return monthBlock(n.getFullYear(), n.getMonth()); })(),
    // Die Sätze des Widgets selbst (2944d #17). `{time}`/`{n}` setzt das Widget ein.
    texts: {
      title: t('day.widget.title'),
      empty: t('day.widget.empty'),
      updated: t('day.widget.updated', { time: '{time}' }),
      more: t('day.widget.more', { n: '{n}' }),
      entriesOne: t('day.widget.entriesOne'),
      entriesMany: t('day.widget.entriesMany', { n: '{n}' }),
      nothingPlanned: t('day.widget.nothingPlanned'),
    },
  };
  return JSON.stringify(snapshot);
}

/** Baut den Alltag-Schnappschuss und spiegelt ihn an die native Hülle. No-Op
 *  im Browser (die Brücke prüft die Android-Hülle selbst). Gesperrtes Gerät →
 *  LEERER Schnappschuss (2944d #13): das Widget zeigt dann nichts. */
export function pushDayWidgetSnapshot(): void {
  try {
    if (isDeviceLocked()) {
      void nativeSetDayWidgetData('');
      return;
    }
    // The snapshot's days (series, spans) come from the core's cards module
    // (card 5, card 0.134.5): until it stands the widget keeps what it shows.
    if (!cardsReady()) {
      void whenCards().then(pushDayWidgetSnapshot, () => undefined);
      return;
    }
    void nativeSetDayWidgetData(buildSnapshot());
  } catch {
    // Widget-Spiegelung ist best-effort; ein Fehler darf die App nie stören.
  }
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePush(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(pushDayWidgetSnapshot, 800);
}

/**
 * Beim App-Start einmal spiegeln und danach bei jeder Alltag-Änderung (Termine/
 * Aufgaben/Listen/Geburtstage/Tage-Konfiguration), Theme-Wechsel und beim
 * Sichtbarwerden (Tageswechsel) neu spiegeln. Liefert eine Aufräum-Funktion.
 */
export function setupDayWidgetSync(): () => void {
  pushDayWidgetSnapshot();

  const onChange = () => schedulePush();
  const events = [
    'aregoland-tasks-changed',
    'aregoland-task-lists-changed',
    'aregoland-calendar-changed',
    'aregoland-calendar-events-changed',
    'aregoland:room-tasks-changed',
    'aregoland-theme-updated',
    DAY_PREFERENCES_EVENT, // Widget-Filter (Termine/Aufgaben/Listen) geändert
    'storage',
    // 2944d #14: Geburtstage vom Zweitgerät und die Tage-Anzahl; seit 3300f
    // auch Kontakt-Geburtstage und der Schalter „Geburtstage zeigen".
    ...BIRTHDAY_SOURCE_EVENTS,
    'aregoland-calendar-days-config-changed',
    // 2944d #13: Namens-Schalter, Geräte-Sperre, Verwalter-Festlegung.
    'aregoland:notifications-changed',
    DEVICE_LOCK_CHANGED_EVENT,
    GUARDIAN_LOCKS_EVENT,
  ];
  for (const e of events) window.addEventListener(e, onChange);
  // 2944d #17: Texte in der neuen Sprache.
  i18n.on('languageChanged', onChange);
  const onVisible = () => {
    if (document.visibilityState === 'visible') schedulePush();
  };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    for (const e of events) window.removeEventListener(e, onChange);
    i18n.off('languageChanged', onChange);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
