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

import { localKey } from "@/app/lib/local-store";
// 3642bj: the rules run in the core (`core/src/cards/app/app_lock.rs`, one
// part with the app lock): the settings, the contact stamp and its throttle,
// staleness, the latch. This file keeps the declarations, the reasons that
// belong to the web, the events and the reachability ping (`fetch`).
import { appLockAct, appLockAsk } from "./app-lock";
export const STORAGE_KEY = localKey("aregoland_security_lock", {
  stays: "device",
  why: "Die Diebstahl-Schalter schützen dieses Gerät und hängen an seinem Netz- und Kontakt-Zustand.",
});
export const LAST_CONTACT_KEY = localKey("aregoland_last_contact", {
  stays: "device",
  why: "Zeitpunkt des letzten Server- oder Geräte-Kontakts DIESES Geräts.",
});
export const LAST_CONTACT_LATCH_KEY = localKey("aregoland_last_contact_locked", {
  stays: "device",
  why: "Eingerasteter Tage-Sperr-Riegel dieses Geräts, der den Neustart bewusst übersteht.",
});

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

/** Without a valid window, switch 2 uses one day (rule in the core). */
export function getSecurityLockSettings(): SecurityLockSettings {
  return appLockAsk<SecurityLockSettings>({ q: "security" });
}

/**
 * `false` = nicht abgelegt (Speicher voll/gesperrt, 2941j). Dann passiert auch
 * sonst nichts — kein Stempel, kein gelöster Riegel —, und der Aufrufer lässt
 * den Schalter stehen, statt eine Sperre anzuzeigen, die beim Neustart fehlt.
 */
export function setSecurityLockSettings(next: SecurityLockSettings): boolean {
  // In the core: switching switch 2 on sets a first stamp if there is none —
  // „no contact since the beginning" would lock at once (no reference point is
  // no loss). Switching the day lock or its escalation off releases a resting
  // latch — switching is only possible in the unlocked app, so this opens no
  // back door. Live follow-up: the gate (use-security-gate.ts) hangs on the
  // events this fires and re-evaluates at once.
  return appLockAct<boolean>({ op: "setSecurity", record: JSON.stringify(next) });
}

// ── Schalter 2: letzter gültiger Kontakt ──────────────────────────────────────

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
  // 2941j: throttled only while the clock runs forward — after it was set back
  // the next real contact must heal the stamp (rule in the core).
  appLockAct({ op: "contact" });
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
  // 2941j: a stamp well in the future (clock set back past the last contact)
  // counts as stale, or setting the clock back would be the way through.
  return appLockAct<boolean>({ op: "stale", windowMs });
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
  return appLockAsk<boolean>({ q: "latched" });
}

/** Riegel einlegen — idempotent, der erste Zeitpunkt bleibt stehen. */
export function latchLastContactLock(): void {
  appLockAct({ op: "latch" });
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
  appLockAct({ op: "unlockEudi" });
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
