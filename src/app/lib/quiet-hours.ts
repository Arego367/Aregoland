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
import { isChildSelfDetermined } from "@/app/lib/child-lock";
import { writeLocal, localKey } from "@/app/lib/local-store";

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

export const QUIET_HOURS_DEFAULTS: QuietHoursSettings = { enabled: false, windows: [] };

function parse(raw: string | null): QuietHoursSettings {
  try {
    const o = JSON.parse(raw ?? "{}");
    if (!o || typeof o !== "object") return { ...QUIET_HOURS_DEFAULTS };
    const windows = Array.isArray(o.windows)
      ? o.windows
          .filter((w: unknown): w is QuietWindow => !!w && typeof w === "object")
          .map((w: QuietWindow) => ({
            id: String(w.id ?? ""),
            label: typeof w.label === "string" ? w.label : "",
            start: typeof w.start === "string" ? w.start : "22:00",
            end: typeof w.end === "string" ? w.end : "07:00",
            days: Array.isArray(w.days) ? w.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [],
          }))
      : [];
    return { enabled: !!o.enabled, windows };
  } catch {
    return { ...QUIET_HOURS_DEFAULTS };
  }
}

export function loadQuietHours(): QuietHoursSettings {
  if (typeof localStorage === "undefined") return { ...QUIET_HOURS_DEFAULTS };
  return parse(localStorage.getItem(QUIET_HOURS_KEY));
}

/**
 * Verwalter-Ruhezeiten — die EINE Lese-Stelle (aktiv?/aktives Fenster/gerüstete
 * Fenster gehen alle hierdurch).
 *
 * 987: Ab FSK 12 ({@link isChildSelfDetermined}) gibt es keine mehr. Das Kind
 * kann Verwalter-Ruhezeiten nicht abschalten — bliebe ein vor der Hochstufung
 * gesetztes Fenster stehen, wäre das Kind ab 12 dauerhaft in einer Ruhezeit
 * gefangen, die niemand mehr lösen kann (der Verwalter darf sie ab 12 nicht mehr
 * ändern). Der gespeicherte Wert bleibt liegen und greift wieder, falls das Konto
 * je unter 12 zurückfällt. Die EIGENEN Ruhezeiten sind davon unberührt.
 */
export function loadGuardianQuietHours(): QuietHoursSettings {
  if (typeof localStorage === "undefined") return { ...QUIET_HOURS_DEFAULTS };
  if (isChildSelfDetermined()) return { ...QUIET_HOURS_DEFAULTS };
  return parse(localStorage.getItem(QUIET_HOURS_GUARDIAN_KEY));
}

export function saveQuietHours(settings: QuietHoursSettings): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(QUIET_HOURS_KEY, JSON.stringify(settings));
  notifyChanged();
}

/** Vom Verwalter-Kanal aufgerufen (applyGuardianSetting). */
export function saveGuardianQuietHours(settings: QuietHoursSettings): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(QUIET_HOURS_GUARDIAN_KEY, JSON.stringify(settings));
  notifyChanged();
}

function timeToMinutes(t: string): number {
  const [h, m] = (t ?? "").split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Läuft `w` gerade? Berücksichtigt Wochentage und Über-Mitternacht-Fenster.
 * Ein über Mitternacht laufendes Fenster (start >= end) gehört zu seinem
 * START-Tag: 22:00–07:00 mit „Mo" aktiv heißt Mo 22:00 bis Di 07:00.
 */
export function isWindowActive(w: QuietWindow, now: Date = new Date()): boolean {
  if (!w.days || w.days.length === 0) return false;
  const start = timeToMinutes(w.start);
  const end = timeToMinutes(w.end);
  const mins = now.getHours() * 60 + now.getMinutes();
  // JS getDay(): 0 = So … 6 = Sa → unsere Konvention 0 = Mo … 6 = So.
  const jsDay = now.getDay();
  const today = jsDay === 0 ? 6 : jsDay - 1;
  const yesterday = (today + 6) % 7;

  if (start === end) return false; // leeres Fenster
  if (start < end) {
    return w.days.includes(today) && mins >= start && mins < end;
  }
  // Über Mitternacht: heute nach dem Start ODER gestern-gestartetes läuft noch.
  return (
    (w.days.includes(today) && mins >= start) ||
    (w.days.includes(yesterday) && mins < end)
  );
}

/** Sind gerade Ruhezeiten aktiv (eigen ODER Verwalter)? */
export function isQuietHoursActive(now: Date = new Date()): boolean {
  const own = loadQuietHours();
  if (own.enabled && own.windows.some((w) => isWindowActive(w, now))) return true;
  const guardian = loadGuardianQuietHours();
  if (guardian.enabled && guardian.windows.some((w) => isWindowActive(w, now))) return true;
  return false;
}

/**
 * Liefert das gerade aktive Fenster (für eine UI-Anzeige „Ruhezeit: Schlaf"),
 * eigen bevorzugt, sonst Verwalter — oder null.
 */
export function activeQuietWindow(now: Date = new Date()): { window: QuietWindow; source: "self" | "guardian" } | null {
  const own = loadQuietHours();
  if (own.enabled) {
    const w = own.windows.find((win) => isWindowActive(win, now));
    if (w) return { window: w, source: "self" };
  }
  const guardian = loadGuardianQuietHours();
  if (guardian.enabled) {
    const w = guardian.windows.find((win) => isWindowActive(win, now));
    if (w) return { window: w, source: "guardian" };
  }
  return null;
}

/**
 * Die aktuell „scharfen" Fenster (eigen + Verwalter, jeweils nur wenn aktiviert)
 * als schlanke Liste für die Hintergrund-Pfade (Android-Hülle / Service-Worker),
 * die selbst gegen die Uhrzeit prüfen.
 */
export function armedQuietWindows(): { start: string; end: string; days: number[] }[] {
  const out: { start: string; end: string; days: number[] }[] = [];
  const own = loadQuietHours();
  if (own.enabled) for (const w of own.windows) out.push({ start: w.start, end: w.end, days: w.days });
  const guardian = loadGuardianQuietHours();
  if (guardian.enabled) for (const w of guardian.windows) out.push({ start: w.start, end: w.end, days: w.days });
  return out;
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
  // 459f: Ruhezeiten ändern den server-seitigen Push-Filter → Token neu registrieren.
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-push-prefs-changed"));
  } catch {
    /* kein window */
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
