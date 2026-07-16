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

import type { CalendarEvent, CalendarBirthday, Task } from '@/app/types';
import { loadCalendarEvents } from '@/app/lib/calendar-events-store';
import {
  loadTasks,
  loadTaskLists,
  expandTaskOccurrences,
  parseTaskOccurrenceId,
  isTaskVisible,
} from '@/app/lib/tasks';
import { expandRecurrence } from '@/app/lib/rrule';
import {
  getMonthGrid,
  computeRollingDates,
  toDateStr,
} from '@/app/lib/calendar-grid';
import { nativeSetDayWidgetData } from '@/app/lib/native/bridge';
import {
  loadDayWidgetFilter,
  DAY_COLLAPSE_DEFAULT_EVENT,
  type DayWidgetFilter,
} from '@/app/lib/day-preferences';

const BIRTHDAYS_KEY = 'aregoland_calendar_birthdays';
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

function readBirthdays(): CalendarBirthday[] {
  try {
    const raw = localStorage.getItem(BIRTHDAYS_KEY);
    return raw ? (JSON.parse(raw) as CalendarBirthday[]) : [];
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

const WEEKDAY_LONG = [
  'Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag',
];
const MONTH_LONG = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

function dayLabel(d: Date): string {
  return `${WEEKDAY_LONG[d.getDay()]}, ${d.getDate()}. ${MONTH_LONG[d.getMonth()]}`;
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
    if (ev.rrule) {
      const dates = expandRecurrence(ev.date, ev.rrule, iso, iso, ev.exdates);
      if (dates.length === 0) continue;
    } else if (ev.date !== iso) {
      continue;
    }
    if (hidePastBeforeMin !== null) {
      const dur = eventDurationMinutes(ev);
      if (dur !== null) {
        const endMin = hhmmToMinutes(ev.startTime) + dur;
        if (endMin <= hidePastBeforeMin) continue; // schon vorbei
      }
    }
    out.push(ev);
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
 *  Roll-Over-Logik von getOpenTasksForToday, die alle nie abgehakten Alt-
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
  const birthdays = readBirthdays();
  const allTasks = loadTasks();
  const taskLists = loadTaskLists();
  const config = loadDaysConfig();
  const filter: DayWidgetFilter = loadDayWidgetFilter();

  const now = new Date();
  const todayIso = toDateStr(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  // ── Tage („Heute" + rollierende Tage nach Tage-Konfiguration) ──
  const count = Math.max(1, Math.min(7, config.count || 1));
  const rolling = computeRollingDates(now, count, config.selectedDays);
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
      const evs = eventsForDay(events, iso, hidePastBeforeMin);
      const bdays = birthdaysForDay(birthdays, iso);
      if (evs.length > 0 || bdays.length > 0) {
        items.push({ kind: 'header', title: 'Termine', role: 'event' });
        for (const ev of evs) {
          items.push({
            kind: 'event',
            lead: ev.duration === 'allday' ? '' : ev.startTime,
            title: ev.title,
          });
        }
        for (const b of bdays) items.push({ kind: 'birthday', title: b.name });
      }
    }

    // Aufgaben/Listen einmal für den Tag holen, dann trennen. Listen-Aufgaben
    // (mit `listId`) und freistehende Aufgaben sind getrennt schaltbar.
    const dayTasks = tasksForDay(iso, todayIso, allTasks, events);
    if (filter.tasks) {
      const free = dayTasks.filter((t) => !t.listId);
      if (free.length > 0) {
        items.push({ kind: 'header', title: 'Aufgaben', role: 'task' });
        for (const t of free) items.push({ kind: 'task', title: t.title });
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
        items.push({ kind: 'header', title: l.title, role: 'list' });
        for (const t of ts) items.push({ kind: 'list', title: t.title });
      }
      // Auffang: Aufgaben mit einer `listId`, deren Liste (noch) nicht in
      // loadTaskLists steht (Sync-Race, gerade gelöschte Liste) — sammeln unter
      // einem generischen „Listen"-Abschnitt statt sie stumm fallenzulassen.
      const orphaned: Task[] = [];
      for (const [listId, ts] of byList) {
        if (!covered.has(listId)) orphaned.push(...ts);
      }
      if (orphaned.length > 0) {
        items.push({ kind: 'header', title: 'Listen', role: 'list' });
        for (const t of orphaned) items.push({ kind: 'list', title: t.title });
      }
    }

    return { date: iso, dayLabel: dayLabel(d), items };
  });

  // ── Monats-Raster (aktueller Monat) ──
  const year = now.getFullYear();
  const month = now.getMonth();
  const grid = getMonthGrid(year, month);
  const monthStart = toDateStr(new Date(year, month, 1));
  const monthEnd = toDateStr(new Date(year, month + 1, 0));

  // Markierungs-Titel für den ganzen Monat vorrechnen: je Tag den Titel des
  // ersten Eintrags merken (Priorität Termin > Aufgabe > Geburtstag), damit das
  // Monats-Widget lesbaren Text statt nur Punkte zeigen kann. Titel gekappt,
  // damit der Schnappschuss klein bleibt (RemoteViews kürzt visuell selbst).
  const keepFirst = (map: Map<string, string>, key: string, title: string) => {
    if (!map.has(key)) map.set(key, title.trim().slice(0, 40));
  };
  // Der Widget-Filter (Termine/Aufgaben/Listen) gilt auch fürs Monats-Raster,
  // damit beide Widgets denselben Auswahl-Wunsch spiegeln (Forgejo #58). Das
  // Monats-Raster kennt keine getrennte Listen-Markierung — Aufgaben-Marken
  // erscheinen, sobald Aufgaben ODER Listen gewünscht sind.
  const showTaskMarks = filter.tasks || filter.lists;
  const eventTitles = new Map<string, string>();
  if (filter.events) {
    for (const ev of events) {
      if (ev.rrule) {
        for (const d of expandRecurrence(ev.date, ev.rrule, monthStart, monthEnd, ev.exdates)) {
          keepFirst(eventTitles, d, ev.title);
        }
      } else if (ev.date >= monthStart && ev.date <= monthEnd) {
        keepFirst(eventTitles, ev.date, ev.title);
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

  // Wochentags-Kopf (Montag zuerst — getMonthGrid ist Montag-basiert).
  const weekdays = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  const theme = resolveThemeColors();
  const snapshot = {
    updatedAt: Date.now(),
    ...(theme ? { theme } : {}),
    days,
    month: {
      label: `${MONTH_LONG[month]} ${year}`,
      weekdays,
      cells,
    },
  };
  return JSON.stringify(snapshot);
}

/** Baut den Alltag-Schnappschuss und spiegelt ihn an die native Hülle. No-Op
 *  im Browser (die Brücke prüft die Android-Hülle selbst). */
export function pushDayWidgetSnapshot(): void {
  try {
    nativeSetDayWidgetData(buildSnapshot());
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
    DAY_COLLAPSE_DEFAULT_EVENT, // Widget-Filter (Termine/Aufgaben/Listen) geändert
    'storage',
  ];
  for (const e of events) window.addEventListener(e, onChange);
  const onVisible = () => {
    if (document.visibilityState === 'visible') schedulePush();
  };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    for (const e of events) window.removeEventListener(e, onChange);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
