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
 *
 * Ausnahme von „hebt sich von selbst" — die **Eskalation von Schalter 2**
 * (1011c, `lastContactEudiEnabled`, Default AUS): wer sie einschaltet, will
 * gerade NICHT, dass die Sperre von allein aufgeht. Sonst reichte es, ein
 * gestohlenes Gerät wieder online zu bringen, und die Tage-Sperre fiele. Ist sie
 * an und das Fenster läuft ab, **rastet** die Sperre ein (`aregoland_last_contact_locked`)
 * und geht nur noch über den lokal verglichenen EUDI-Hash auf
 * (`AccountLockedModal`). Der Riegel liegt bewusst im Speicher und nicht nur im
 * Arbeitsspeicher: sonst wäre ein Neustart der Weg daran vorbei.
 *
 * Schalter 1 bleibt davon unberührt und hebt sich weiter von selbst — die zwei
 * Sperren sind unabhängig.
 *
 * Der frühere „Schalter 4" (Selbstlöschung auf signiertes Entkopplungs-Signal,
 * 574g) ist seit 685 KEIN Opt-in mehr: ein aus dem Konto entferntes Gerät
 * säubert sich immer (Aras-Entscheidung). Die Mechanik lebt unverändert in
 * `device-revocation.ts`; hier gibt es dazu keine Einstellung mehr. Ein evtl.
 * noch gespeichertes `selfDestructEnabled`-Feld wird schlicht ignoriert.
 *
 * Eiserne Regel: alles rein lokal. Der Erreichbarkeits-Test pingt nur UNSEREN
 * eigenen Server (`/version`) — er speichert nichts, das ist nur ein „bist du
 * da?". Kein eigener Inhalt, kein Server-Zustand.
 *
 * Speicher (localStorage):
 *   aregoland_security_lock        = { offlineLockEnabled, lastContactLockEnabled, lastContactWindowMs, lastContactEudiEnabled }
 *   aregoland_last_contact         = Zeitstempel (ms) des letzten gültigen Server-/Geräte-Kontakts
 *   aregoland_last_contact_locked  = Zeitstempel (ISO) — die eskalierte Tage-Sperre ist eingerastet
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const STORAGE_KEY = localKey("aregoland_security_lock", {
  stays: "device",
  why: "Die Diebstahl-Schalter schützen dieses Gerät und hängen an seinem Netz- und Kontakt-Zustand.",
});
const LAST_CONTACT_KEY = localKey("aregoland_last_contact", {
  stays: "device",
  why: "Zeitpunkt des letzten Server- oder Geräte-Kontakts DIESES Geräts.",
});
const LAST_CONTACT_LATCH_KEY = localKey("aregoland_last_contact_locked", {
  stays: "device",
  why: "Eingerasteter Tage-Sperr-Riegel dieses Geräts, der den Neustart bewusst übersteht.",
});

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
   * Eskalation von Schalter 2 (1011c): Die Tage-Sperre öffnet sich NICHT mehr
   * von selbst, sondern verlangt den lokal verglichenen EUDI-Hash. Default AUS.
   * Einschalten geht nur mit FSK 18 und nachgewiesenem Hash-Besitz — das
   * entscheidet die Oberfläche (`SecuritySettingsTab`), nicht dieses Modul: hier
   * steht nur, was gilt, nicht wer es setzen darf.
   */
  lastContactEudiEnabled: boolean;
}

const DEFAULTS: SecurityLockSettings = {
  offlineLockEnabled: false,
  lastContactLockEnabled: false,
  lastContactWindowMs: DEFAULT_CONTACT_WINDOW_MS,
  lastContactEudiEnabled: false,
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
      lastContactEudiEnabled: !!parsed.lastContactEudiEnabled,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/**
 * `false` = nicht abgelegt (Speicher voll/gesperrt, 2941j). Dann passiert auch
 * sonst nichts — kein Stempel, kein gelöster Riegel —, und der Aufrufer lässt
 * den Schalter stehen, statt eine Sperre anzuzeigen, die beim Neustart fehlt.
 */
export function setSecurityLockSettings(next: SecurityLockSettings): boolean {
  if (!writeLocal(STORAGE_KEY, JSON.stringify(next))) return false;
  // Beim Einschalten von Schalter 2 sofort einen Kontakt-Stempel setzen, falls
  // noch keiner existiert — sonst würde „seit Anbeginn kein Kontakt" die App
  // augenblicklich sperren (Abwesenheit eines Bezugspunkts ist KEIN Verlust).
  if (next.lastContactLockEnabled && getLastContactStamp() <= 0) {
    recordContact();
  }
  // Wird die Tage-Sperre oder ihre Eskalation ausgeschaltet, fällt auch ein
  // eingerasteter Riegel. Sonst bliebe ein Riegel zu einer Sperre stehen, die es
  // nicht mehr gibt — und der einzige Weg daran vorbei wäre der Hash, obwohl der
  // Nutzer die Sperre gerade abgeschaltet hat. Umschalten ist nur aus der
  // ENTsperrten App möglich (der Riegel legt die ganze App still), es öffnet
  // also keine Hintertür.
  if (!next.lastContactLockEnabled || !next.lastContactEudiEnabled) {
    clearLastContactLatch();
  }
  // Live-Nachzug: das Gate (use-security-gate.ts) hängt an diesem Event und
  // wertet sofort neu aus, statt auf den nächsten Tick zu warten.
  try {
    window.dispatchEvent(new CustomEvent(SECURITY_LOCK_CHANGED_EVENT));
  } catch {
    // kein window (SSR/Test) — egal, der Aufrufer hat den State ohnehin lokal.
  }
  return true;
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
  // 2941j: nur drosseln, solange die Uhr vorwärts läuft — nach einem
  // Zurückstellen muss der nächste echte Kontakt den Stempel heilen können.
  if (now >= lastStampAt && now - lastStampAt < 2000) return;
  lastStampAt = now;
  writeLocal(LAST_CONTACT_KEY, String(now));
  try {
    window.dispatchEvent(new CustomEvent(SECURITY_CONTACT_EVENT));
  } catch {
    // kein window (SSR/Test) — egal.
  }
}

/** Zeitstempel (ms) des letzten gültigen Kontakts, oder 0 wenn noch keiner. */
function getLastContactStamp(): number {
  try {
    const raw = localStorage.getItem(LAST_CONTACT_KEY);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Wie weit der letzte Kontakt „in der Zukunft" liegen darf, ehe die Uhr als zurückgestellt gilt (2941j). */
const CLOCK_BACK_TOLERANCE_MS = 10 * 60_000;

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
  const now = Date.now();
  // 2941j: Uhr zurückgestellt? Dann war „jetzt minus Stempel" negativ und die
  // Sperre griff NIE — wer das Gerät hat, stellt die Uhr vor den letzten Kontakt
  // und ist durch. Ein Stempel deutlich in der Zukunft zählt darum als
  // abgelaufen. Die Spanne fängt das übliche Nachstellen einer Uhr (Sekunden bis
  // Minuten) ab; heilt sich wie jedes Ablaufen mit dem nächsten Kontakt.
  if (last - now > CLOCK_BACK_TOLERANCE_MS) return true;
  return now - last >= windowMs;
}

// ── Eskalation von Schalter 2: der eingerastete Riegel (1011c) ────────────────

/**
 * Ist die eskalierte Tage-Sperre eingerastet?
 *
 * Der Riegel ist der Kern der Eskalation. Ohne ihn hinge die Sperre weiter am
 * Zustand „letzter Kontakt zu alt" — und der ist in dem Moment vorbei, in dem
 * das Gerät wieder online geht (`recordContact()` läuft an den ohnehin
 * vorhandenen Erfolgs-Stellen). Genau das soll die Eskalation verhindern: ein
 * Diebesgerät ans Netz zu hängen darf die Sperre nicht aufheben. Der Riegel
 * liegt darum im Speicher (überlebt Neustart) und geht NUR über den Hash weg.
 */
export function isLastContactLatched(): boolean {
  try {
    return localStorage.getItem(LAST_CONTACT_LATCH_KEY) !== null;
  } catch {
    return false;
  }
}

/** Riegel einlegen — idempotent, der erste Zeitpunkt bleibt stehen. */
export function latchLastContactLock(): void {
  try {
    if (localStorage.getItem(LAST_CONTACT_LATCH_KEY) === null) {
      writeLocal(LAST_CONTACT_LATCH_KEY, new Date().toISOString());
    }
  } catch {
    // Quota o.ä. — dann bleibt es beim reinen Zustands-Vergleich.
  }
}

/** Riegel aufheben. Ruft NICHT von selbst auf — nur der Hash-Nachweis tut das. */
function clearLastContactLatch(): void {
  try {
    localStorage.removeItem(LAST_CONTACT_LATCH_KEY);
  } catch {
    // nichts zu tun
  }
}

/**
 * Der Nutzer hat sich am eingerasteten Riegel ausgewiesen.
 *
 * Der Vergleich selbst läuft im `AccountLockedModal` — rein lokal über
 * `verifyUnlockInput()` gegen das Entsperr-Geheimnis (1061: nicht mehr gegen den
 * Konto-Anker `eudi_hash`, den der Server kennt). Hier wird nur das Ergebnis
 * verbucht: Riegel weg UND ein frischer Kontakt-Stempel. Der Stempel muss sein,
 * sonst wäre der letzte Kontakt weiterhin zu alt und die Sperre rastete beim
 * nächsten Tick sofort wieder ein — der Nachweis wäre wirkungslos.
 *
 * Der Stempel wird hier an der 2-Sekunden-Drossel von `recordContact()` VORBEI
 * geschrieben: ein Gerät, das gerade online ist, hat womöglich Millisekunden
 * zuvor gestempelt, und dann verschluckte die Drossel genau den Schreibvorgang,
 * auf den es hier ankommt.
 */
export function unlockLastContactByEudi(): void {
  clearLastContactLatch();
  writeLocal(LAST_CONTACT_KEY, String(Date.now()));
  try {
    window.dispatchEvent(new CustomEvent(SECURITY_LOCK_CHANGED_EVENT));
  } catch {
    // kein window (SSR/Test) — egal.
  }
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
      if (!res.ok) return false;
      // 2941j: ein `200` allein beweist nichts — ein Captive-Portal oder ein
      // vorgeschalteter Proxy antwortet auch so, mit seiner eigenen Seite. Zählt
      // nur, was wie UNSER Versions-Manifest aussieht.
      const body = (await res.json()) as unknown;
      return !!body && typeof body === "object" && "buildCommit" in body && "channel" in body;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Abbruch (Timeout) oder Netzfehler → nicht erreichbar.
    return false;
  }
}
