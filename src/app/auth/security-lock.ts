/**
 * Sicherheits-Sperre gegen Geräteverlust/Diebstahl (Aufgabe 574).
 *
 * Nutzer-wählbare „Türschloss"-Schalter — jeder optional, Default AUS. Anders
 * als die App-Sperre (`app-lock.ts`, PIN/Biometrie) gibt es hier NICHTS zu
 * entsperren: die Sperre ist rein zustandsabhängig und **hebt sich von selbst**,
 * sobald die Bedingung wieder erfüllt ist (reversibel). Der Sperrbildschirm
 * (`SecurityGateScreen`) zeigt nur den Grund.
 *
 * Schalter (Aufgabe 574):
 *  1. Kein Internet → App gesperrt (dieser Schritt, 574e).
 *  2. Letzter Kontakt zu lange her → gesperrt (574f, folgt).
 *  4. Selbstlöschung auf signiertes Entkopplungs-Signal (574g, folgt).
 *
 * Eiserne Regel: alles rein lokal. Der Erreichbarkeits-Test pingt nur UNSEREN
 * eigenen Server (`/version`) — er speichert nichts, das ist nur ein „bist du
 * da?". Kein eigener Inhalt, kein Server-Zustand.
 *
 * Speicher (localStorage):
 *   aregoland_security_lock = { offlineLockEnabled }
 */

const STORAGE_KEY = "aregoland_security_lock";

/** Wird gefeuert, wenn der Nutzer die Schalter umstellt — das Gate wertet neu aus. */
export const SECURITY_LOCK_CHANGED_EVENT = "aregoland-security-lock-changed";

export interface SecurityLockSettings {
  /** Schalter 1: kein Internet → App gesperrt. */
  offlineLockEnabled: boolean;
}

const DEFAULTS: SecurityLockSettings = {
  offlineLockEnabled: false,
};

export function getSecurityLockSettings(): SecurityLockSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<SecurityLockSettings>;
    return {
      offlineLockEnabled: !!parsed.offlineLockEnabled,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function setSecurityLockSettings(next: SecurityLockSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  // Live-Nachzug: das Gate (use-security-gate.ts) hängt an diesem Event und
  // wertet sofort neu aus, statt auf den nächsten Tick zu warten.
  try {
    window.dispatchEvent(new CustomEvent(SECURITY_LOCK_CHANGED_EVENT));
  } catch {
    // kein window (SSR/Test) — egal, der Aufrufer hat den State ohnehin lokal.
  }
}

/** Ist mindestens ein geräteverlust-Schalter aktiv? (Sonst nie sperren.) */
export function isAnySecurityLockEnabled(): boolean {
  const s = getSecurityLockSettings();
  return s.offlineLockEnabled;
}

/**
 * Echter Erreichbarkeits-Test (Schalter 1) — nicht nur `navigator.onLine`.
 *
 * `navigator.onLine===false` ist hartes Aus (kein Netz). Bei vermeintlich
 * „online" prüfen wir zusätzlich kurz gegen UNSEREN eigenen Server: erst wenn
 * der antwortet, gilt das Internet als nutzbar (ein verbundenes WLAN ohne
 * Internet, Captive-Portal oder ausgefallener Server zählt sonst fälschlich als
 * „online"). `/version` wird in version-sync.ts ohnehin gepollt; ein
 * Erreichbarkeits-Ping zum eigenen Server ist erlaubt (er speichert nichts).
 */
export async function isServerReachable(timeoutMs = 5000): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      // GET statt HEAD: der Signaling-Server (raw http) bedient nur GET /version.
      // Antwort ist winzig (Versions-Manifest); no-store, damit der Ping echt ist.
      const res = await fetch("/version", { method: "GET", cache: "no-store", signal: ctrl.signal });
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Abbruch (Timeout) oder Netzfehler → nicht erreichbar.
    return false;
  }
}
