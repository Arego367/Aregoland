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
//
// 4027 (card 5 part 10): the days and month grids run in the core's cards
// module (part `widget`, `core/src/cards/day/widget.rs`, asked in the tasks'
// session — the task store and whether a task is visible are the tasks
// part's). Stays here: the local day and minute of now, whether names may
// show, the section titles and neutral words, the birthdays Alltag shows,
// the theme's colours, the day and month labels, the weekday names, every
// start time in the app language, the widget's sentences, the time stamp,
// the locked device's empty snapshot and the bridge.

import type { CalendarBirthday } from '@/app/types';
import { askInTaskSession } from '@/app/lib/tasks';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import { parseDate, toDateStr } from '@/app/lib/calendar-grid';
import { nativeSetDayWidgetData } from '@/app/lib/native/bridge';
import { DAY_PREFERENCES_EVENT } from '@/app/lib/day-preferences';
import i18n from '@/i18n/i18n';
import { appLocale, formatClockStamp } from '@/app/lib/clock-format';
import { loadNotifSettings } from '@/app/lib/notif-settings';
import { isChildAccount } from '@/app/lib/child-lock';
import { isGuardianLocked, GUARDIAN_LOCKS_EVENT } from '@/app/lib/guardian-locks';
import { isDeviceLocked, DEVICE_LOCK_CHANGED_EVENT } from '@/app/auth/device-lock';
import { shownBirthdays, BIRTHDAY_SOURCE_EVENTS } from '@/app/lib/calendar-birthday-sources';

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

interface WidgetMonth {
  year: number;
  month: number;
  cells: Array<{ day: number; iso?: string; mark?: string; title?: string }>;
}

/** What the core computes of the snapshot (part `widget`). */
interface WidgetDays {
  showDays: number;
  days: Array<{ date: string; items: WidgetItem[] }>;
  month: WidgetMonth;
  nextMonth: WidgetMonth;
}

/** Exportiert für den Smoke-Test (tests/day-widget.smoke.mjs) — die App selbst
 *  geht nur über `pushDayWidgetSnapshot()`. */
export function buildSnapshot(): string {
  const now = new Date();
  const core = askInTaskSession<WidgetDays>('widget', 'snapshot', {
    today: toDateStr(now),
    nowMin: now.getHours() * 60 + now.getMinutes(),
    year: now.getFullYear(),
    month: now.getMonth(),
    // Namen nur mit Erlaubnis (2944d #13) — sonst ein neutrales Wort je Art.
    named: widgetTitlesAllowed(),
    texts: {
      events: t('day.eventsTitle'),
      tasks: t('day.freestandingTasksTitle'),
      lists: t('day.listsTitle'),
      neutralEvent: t('day.widget.neutralEvent'),
      neutralBirthday: t('day.widget.neutralBirthday'),
      neutralTask: t('day.widget.neutralTask'),
      neutralList: t('day.widget.neutralList'),
    },
    birthdays: readBirthdays(),
  });

  // Wochentags-Kopf (Montag zuerst — das Monats-Raster ist Montag-basiert).
  const weekdays = weekdayShortNames();
  const monthBlock = (m: WidgetMonth) => ({ label: monthLabel(new Date(m.year, m.month, 1)), weekdays, cells: m.cells });
  const theme = resolveThemeColors();
  const snapshot = {
    updatedAt: Date.now(),
    ...(theme ? { theme } : {}),
    showDays: core.showDays,
    // Die Startzeit in der App-Sprache; ganztägige tragen keine.
    days: core.days.map((d) => ({
      date: d.date,
      dayLabel: dayLabel(parseDate(d.date)),
      items: d.items.map((it) => (it.kind === 'event' ? { ...it, lead: formatClockStamp(it.lead) } : it)),
    })),
    month: monthBlock(core.month),
    nextMonth: monthBlock(core.nextMonth),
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
