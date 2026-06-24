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
 *  1. Kein Internet → App gesperrt (574e).
 *  2. Letzter Kontakt zu lange her → gesperrt (574f).
 *  4. Selbstlöschung auf signiertes Entkopplungs-Signal (574g) — der Schalter
 *     lebt nur als Einstellung hier; die Mechanik liegt in `device-revocation.ts`.
 *
 * Wichtig: Schalter 4 ist KEINE Sperre (er hat nichts mit dem Gate zu tun),
 * sondern eine reine Opt-in-Erlaubnis, dass dieses Gerät sich bei einem gültigen,
 * signierten Verlust-Signal selbst löscht. Er fließt deshalb NICHT in
 * `isAnySecurityLockEnabled()` ein (das steuert nur das Sperr-Gate).
 *
 * Eiserne Regel: alles rein lokal. Der Erreichbarkeits-Test pingt nur UNSEREN
 * eigenen Server (`/version`) — er speichert nichts, das ist nur ein „bist du
 * da?". Kein eigener Inhalt, kein Server-Zustand.
 *
 * Speicher (localStorage):
 *   aregoland_security_lock   = { offlineLockEnabled, lastContactLockEnabled, lastContactWindowMs, selfDestructEnabled }
 *   aregoland_last_contact    = Zeitstempel (ms) des letzten gültigen Server-/Geräte-Kontakts
 */

const STORAGE_KEY = "aregoland_security_lock";
const LAST_CONTACT_KEY = "aregoland_last_contact";

/** Standard-Fenster für Schalter 2 (1 Tag), wenn der Nutzer noch nichts gewählt hat. */
const DEFAULT_CONTACT_WINDOW_MS = 86_400_000;

/** Wird gefeuert, wenn der Nutzer die Schalter umstellt — das Gate wertet neu aus. */
export const SECURITY_LOCK_CHANGED_EVENT = "aregoland-security-lock-changed";

/**
 * Wird gefeuert, sobald ein gültiger Kontakt registriert wurde (Schalter 2). Das
 * Gate hängt daran und öffnet sich sofort — ein frischer Kontakt beweist sowohl
 * Erreichbarkeit (Schalter 1) als auch Frische (Schalter 2), daher braucht es
 * danach keinen Netz-Ping.
 */
export const SECURITY_CONTACT_EVENT = "aregoland-security-contact";

export interface SecurityLockSettings {
  /** Schalter 1: kein Internet → App gesperrt. */
  offlineLockEnabled: boolean;
  /** Schalter 2: letzter gültiger Kontakt zu lange her → App gesperrt. */
  lastContactLockEnabled: boolean;
  /** Schalter 2: erlaubtes Fenster ohne Kontakt in Millisekunden. */
  lastContactWindowMs: number;
  /**
   * Schalter 4: dieses Gerät darf sich bei einem gültigen, signierten
   * Entkopplungs-/Verlust-Signal selbst löschen. Reine Opt-in-Erlaubnis; die
   * Prüfung läuft in `device-revocation.ts`. KEINE Sperre.
   */
  selfDestructEnabled: boolean;
}

const DEFAULTS: SecurityLockSettings = {
  offlineLockEnabled: false,
  lastContactLockEnabled: false,
  lastContactWindowMs: DEFAULT_CONTACT_WINDOW_MS,
  selfDestructEnabled: false,
};

export function getSecurityLockSettings(): SecurityLockSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<SecurityLockSettings>;
    const windowMs = Number(parsed.lastContactWindowMs);
    return {
      offlineLockEnabled: !!parsed.offlineLockEnabled,
      lastContactLockEnabled: !!parsed.lastContactLockEnabled,
      lastContactWindowMs:
        Number.isFinite(windowMs) && windowMs > 0 ? windowMs : DEFAULT_CONTACT_WINDOW_MS,
      selfDestructEnabled: !!parsed.selfDestructEnabled,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/**
 * Schalter 4: ist die Selbstlöschung auf signiertes Verlust-Signal eingeschaltet?
 * Getrennt von `isAnySecurityLockEnabled()` — Schalter 4 ist keine Sperre.
 */
export function isSelfDestructEnabled(): boolean {
  return getSecurityLockSettings().selfDestructEnabled;
}

export function setSecurityLockSettings(next: SecurityLockSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  // Beim Einschalten von Schalter 2 sofort einen Kontakt-Stempel setzen, falls
  // noch keiner existiert — sonst würde „seit Anbeginn kein Kontakt" die App
  // augenblicklich sperren (Abwesenheit eines Bezugspunkts ist KEIN Verlust).
  if (next.lastContactLockEnabled && getLastContactStamp() <= 0) {
    recordContact();
  }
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
  return s.offlineLockEnabled || s.lastContactLockEnabled;
}

// ── Schalter 2: letzter gültiger Kontakt ──────────────────────────────────────

let lastStampAt = 0;

/**
 * Schreibt „jetzt" als Zeitstempel des letzten gültigen Kontakts (Schalter 2).
 *
 * Wird an den OHNEHIN laufenden Erfolgs-Stellen aufgerufen (device-sync-WS
 * `onopen`, `presence_update`) — KEIN eigenes Polling, keine Extra-Anfrage. Rein
 * lokaler Schreibvorgang. Gedrosselt (max. ~alle 2 s), damit häufige Presence-
 * Antworten den localStorage nicht hämmern; für Fenster von Minuten bis Tagen
 * ist das mehr als fein genug. Feuert `SECURITY_CONTACT_EVENT`, damit ein
 * gesperrtes Gate sich sofort wieder öffnet.
 */
export function recordContact(): void {
  const now = Date.now();
  if (now - lastStampAt < 2000) return;
  lastStampAt = now;
  try {
    localStorage.setItem(LAST_CONTACT_KEY, String(now));
  } catch {
    // Quota o.ä. — der Stempel ist best-effort.
  }
  try {
    window.dispatchEvent(new CustomEvent(SECURITY_CONTACT_EVENT));
  } catch {
    // kein window (SSR/Test) — egal.
  }
}

/** Zeitstempel (ms) des letzten gültigen Kontakts, oder 0 wenn noch keiner. */
export function getLastContactStamp(): number {
  try {
    const raw = localStorage.getItem(LAST_CONTACT_KEY);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/**
 * Schalter 2: ist der letzte gültige Kontakt länger her als das Fenster?
 *
 * Rein lokaler Zeitstempel-Vergleich (kein Netz). Gibt es noch keinen Stempel
 * (frisch installiert, gerade eingeschaltet), wird JETZT einer gesetzt und
 * `false` zurückgegeben — fehlender Bezugspunkt sperrt nie (Abwesenheit ist kein
 * Verlust; das deckt sich mit der Abgrenzung zu Schalter 4).
 */
export function isContactStale(windowMs: number): boolean {
  const last = getLastContactStamp();
  if (last <= 0) {
    recordContact();
    return false;
  }
  return Date.now() - last >= windowMs;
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
