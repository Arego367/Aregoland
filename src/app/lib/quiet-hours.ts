/**
 * Ruhezeiten / „Nicht stören" (Aufgabe 446f).
 *
 * Zeitfenster, in denen NICHT benachrichtigt wird (z.B. Schule, Schlaf). Pro
 * Fenster: ein Name, Start-/End-Uhrzeit (HH:mm) und die Wochentage, an denen es
 * gilt. Über-Mitternacht-Fenster (z.B. Schlaf 22:00–07:00) werden unterstützt.
 *
 * Zwei Quellen:
 *  - EIGEN (`aregoland_quiet_hours`) — der Nutzer selbst, frei änderbar.
 *  - VERWALTER (`aregoland_quiet_hours_guardian`) — vom Verwalter fürs Kind
 *    gesetzt (Kinderschutz). Das Kind kann sie SEHEN, aber nicht abschalten;
 *    sie kommen Ende-zu-Ende verschlüsselt über den Verwalter-Kanal rein
 *    (`applyGuardianSetting('quiet_hours', …)`).
 *
 * Eine Ruhezeit ist aktiv, wenn IRGENDEIN aktiviertes Fenster (eigen ODER
 * Verwalter) gerade läuft. In der Benachrichtigungs-Logik wirkt das wie der
 * `silent`-Modus (kein Ton/Banner) — siehe `block-dnd.getEffectiveDndForSender`.
 *
 * Wochentag-Konvention wie bei TimeBlock: 0 = Montag … 6 = Sonntag.
 */
import { nativeSetQuietHours } from "@/app/lib/native/bridge";
import { localKey } from "@/app/lib/local-store";
// 3642bh: reading, the guardian rule (987), the window rule and the armed list
// run in the core (`core/src/cards/app/notif.rs`); this file keeps the
// declarations, the reasons, the event and the mirrors into the background.
import { lazyRecord, localAt, notifAct, notifAsk, notifDefaults } from "@/app/lib/notif-core";

export interface QuietWindow {
  id: string;
  /** Anzeigename, z.B. „Schule" oder „Schlaf". */
  label: string;
  /** Startzeit „HH:mm". */
  start: string;
  /** Endzeit „HH:mm". */
  end: string;
  /** Wochentage, an denen das Fenster gilt (0 = Mo … 6 = So). */
  days: number[];
}

export interface QuietHoursSettings {
  enabled: boolean;
  windows: QuietWindow[];
}

export const QUIET_HOURS_KEY = localKey("aregoland_quiet_hours", {
  stays: "unserved",
  why: "Die eigenen Ruhezeiten gehören dem Menschen, kein Topf trägt sie zu seinen anderen Geräten.",
});
export const QUIET_HOURS_GUARDIAN_KEY = localKey("aregoland_quiet_hours_guardian", {
  travels: "guardian",
  how: "Vom Verwalter gesetzte Ruhezeiten kommen über den Verwalter-Kanal auf jedes Kind-Gerät.",
});
/** Wird gefeuert, wenn sich eigene ODER Verwalter-Ruhezeiten ändern. */
export const QUIET_HOURS_CHANGED_EVENT = "aregoland-quiet-hours-changed";

export const QUIET_HOURS_DEFAULTS: QuietHoursSettings = lazyRecord(() => JSON.parse(notifDefaults().quiet) as QuietHoursSettings);

/**
 * Read through the shelf, the guardian's too: a save the store refused
 * counts, and the settings page says the store is full (3642bt, card
 * 0.134.4). Unreadable or no object is the default; a window keeps
 * its fields with fallbacks (start 22:00, end 07:00) and only the days 0..6.
 */
export function loadQuietHours(): QuietHoursSettings {
  if (typeof localStorage === "undefined") return { ...QUIET_HOURS_DEFAULTS };
  return JSON.parse(notifAsk<string>({ q: "quiet" })) as QuietHoursSettings;
}

/**
 * Verwalter-Ruhezeiten — die EINE Lese-Stelle (aktiv?/aktives Fenster/gerüstete
 * Fenster gehen alle hierdurch).
 *
 * 987: Ab FSK 12 (`isChildSelfDetermined`) gibt es keine mehr. Das Kind
 * kann Verwalter-Ruhezeiten nicht abschalten — bliebe ein vor der Hochstufung
 * gesetztes Fenster stehen, wäre das Kind ab 12 dauerhaft in einer Ruhezeit
 * gefangen, die niemand mehr lösen kann (der Verwalter darf sie ab 12 nicht mehr
 * ändern). Der gespeicherte Wert bleibt liegen und greift wieder, falls das Konto
 * je unter 12 zurückfällt. Die EIGENEN Ruhezeiten sind davon unberührt.
 */
export function loadGuardianQuietHours(): QuietHoursSettings {
  if (typeof localStorage === "undefined") return { ...QUIET_HOURS_DEFAULTS };
  return JSON.parse(notifAsk<string>({ q: "guardianQuiet" })) as QuietHoursSettings;
}

export function saveQuietHours(settings: QuietHoursSettings): void {
  if (typeof localStorage === "undefined") return;
  notifAct({ op: "saveQuiet", record: JSON.stringify(settings) });
  notifyChanged();
}

/** Vom Verwalter-Kanal aufgerufen (applyGuardianSetting). */
export function saveGuardianQuietHours(settings: QuietHoursSettings): void {
  if (typeof localStorage === "undefined") return;
  notifAct({ op: "saveGuardianQuiet", record: JSON.stringify(settings) });
  notifyChanged();
}

/**
 * Läuft `w` gerade? Berücksichtigt Wochentage und Über-Mitternacht-Fenster.
 * Ein über Mitternacht laufendes Fenster (start >= end) gehört zu seinem
 * START-Tag: 22:00–07:00 mit „Mo" aktiv heißt Mo 22:00 bis Di 07:00.
 */
export function isWindowActive(w: QuietWindow, now: Date = new Date()): boolean {
  return notifAsk<boolean>({ q: "windowActive", window: w, at: localAt(now) });
}

/** Sind gerade Ruhezeiten aktiv (eigen ODER Verwalter)? */
export function isQuietHoursActive(now: Date = new Date()): boolean {
  return notifAsk<boolean>({ q: "quietActive", at: localAt(now) });
}

/**
 * Die aktuell „scharfen" Fenster (eigen + Verwalter, jeweils nur wenn aktiviert)
 * als schlanke Liste für die Hintergrund-Pfade (Android-Hülle / Service-Worker),
 * die selbst gegen die Uhrzeit prüfen.
 */
export function armedQuietWindows(): { start: string; end: string; days: number[] }[] {
  return JSON.parse(notifAsk<string>({ q: "armed" })) as { start: string; end: string; days: number[] }[];
}

/**
 * Schiebt die scharfen Ruhezeit-Fenster in die Hintergrund-Pfade:
 *  - Android-Hülle (SharedPreferences via NativeBridge) → der FCM-Dienst
 *    unterdrückt die Nachrichten-Benachrichtigung am gesperrten Gerät.
 *  - Web-Service-Worker (IndexedDB) → derselbe Effekt für Desktop/PWA.
 * No-Op, wo es die jeweilige Hülle nicht gibt.
 */
export function syncQuietHoursToBackground(): void {
  const payload = JSON.stringify(armedQuietWindows());
  try {
    nativeSetQuietHours(payload);
  } catch {
    /* keine native Hülle */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      void navigator.serviceWorker.ready.then((reg) => {
        reg.active?.postMessage({ type: "SET_QUIET_HOURS", windows: payload });
      });
    }
  } catch {
    /* kein Service-Worker */
  }
}

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(QUIET_HOURS_CHANGED_EVENT));
  } catch {
    /* SSR / kein window */
  }
  syncQuietHoursToBackground();
}
