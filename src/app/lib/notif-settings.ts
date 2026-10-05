/**
 * Master-Schalter der Benachrichtigungen (448aj) — push / messages / calls /
 * sounds. Bisher wirkten diese Schalter NUR auf das In-App-Banner der lebenden
 * WebView bzw. das Web-Push-Abo; die native Anruf-/Nachrichten-Benachrichtigung
 * am gesperrten/geschlossenen Gerät (IncomingCallNotifier/MessageNotifier aus
 * dem FCM-Dienst) ignorierte sie komplett — der „Anrufe"-Schalter wurde sogar
 * nirgends gelesen. Aras erlebte sie deshalb als funktionslos.
 *
 * Wie die Ruhezeiten (446f) werden die Schalter jetzt in die Hintergrund-Pfade
 * gespiegelt: Android-Hülle (SharedPreferences via NativeBridge) und
 * Web-Service-Worker (IndexedDB). Der FCM-Dienst / Push-Handler prüft sie, bevor
 * er eine Benachrichtigung zeigt — so wirkt jeder Schalter wirklich auch am
 * gesperrten Gerät.
 *
 * Inhaltsfrei: nur vier Wahr/Falsch-Werte, keine Kontakte. Die Inhalts-Schalter
 * (Name/Vorschau) liegen weiterhin in `notif-content.ts` (446e).
 */

import { nativeSetNotifPrefs } from "@/app/lib/native/bridge";
import { isDeviceLocked } from "@/app/auth/device-lock";
import { isChildAccount } from "@/app/lib/child-lock";
import { writeLocal, localKey } from "@/app/lib/local-store";

export interface NotifSettings {
  /** Master: ohne Push gar keine Benachrichtigungen (auch nicht nativ). */
  push: boolean;
  /** Nachrichten-Benachrichtigungen zeigen. */
  messages: boolean;
  /** Anruf-Benachrichtigungen zeigen. */
  calls: boolean;
  /** Benachrichtigungstöne abspielen (Nachrichten still, wenn aus). */
  sounds: boolean;
  /** 746 (B5): Per-Typ-Schalter für die Hintergrund-Anzeige (Weck-Meldung bei
   *  geschlossener App). Default je an; hängen zusätzlich am Master `push`. */
  contact: boolean;
  calendar: boolean;
  task: boolean;
  list: boolean;
  /** 873f: weitere Per-Typ-Schalter — Datei, Kreis-Moment, Verwalter-/Familien-
   *  Ereignis, Haus/Raum, Erinnerung. Default je an; hängen am Master `push`.
   *  `family` deckt zugleich den Legacy-Weck-Typ 'guardian' ab. */
  files: boolean;
  moments: boolean;
  family: boolean;
  spaces: boolean;
  reminders: boolean;
  /**
   * Nennt die Erinnerungs-Meldung den Termin („Termin: Zahnarzt") oder bleibt
   * sie generisch („Erinnerung")?
   *
   * DEFAULT AUS (Aras-Entscheidung): Ein Termin-Name steht sonst ungefragt auf
   * dem Sperrbildschirm, wo jeder danebenstehende ihn mitliest. Wer ihn sehen
   * will, schaltet ihn bewusst ein.
   *
   * Bewusst HIER und nicht in den Inhalts-Einstellungen (notif-content.ts):
   * Deren Werte gehen an den Server (`collectPushPrefs` → `reveal`), der Termin-
   * Name darf das nie. Von hier wird nur lokal gespiegelt — in den Service
   * Worker und die native Hülle, die die Meldung bei geschlossener App bauen.
   * Nicht an FSK gebunden: Es ist der eigene Termin, kein fremder Inhalt.
   */
  reminderTitle: boolean;
  /**
   * Täglicher Anstupser zu offenen Aufgaben (11 Uhr, einer je offener Aufgabe).
   *
   * DEFAULT AUS. Der Anstupser wurde bisher ungefragt für JEDE offene Aufgabe
   * geplant — ohne Schalter, den man hätte einschalten können. Wer viele offene
   * Aufgaben hatte, bekam sie darum jeden Mittag als Schwall auf einmal und
   * konnte nichts dagegen tun (Support #101). Geplant wird nur noch, wo dieser
   * Schalter bewusst an ist.
   *
   * Betrifft NUR den Tages-Anstupser (`task:`-Vorsilbe im Erinnerungs-Plan).
   * Die punktuelle Aufgaben-Erinnerung, die am Fälligkeitstag zur eingestellten
   * Uhrzeit klingelt (`task-rem:`), ist davon unberührt — die schaltet der
   * Nutzer ohnehin je Aufgabe selbst ein.
   */
  taskNudges: boolean;
  /**
   * Nennt das Alltag-Widget auf dem Startbildschirm Termin- und Aufgaben-Namen
   * (2944d #13)? DEFAULT AUS (Aras-Entscheidung): das Widget steht offen da, und
   * sein Schnappschuss liegt in einfachem App-Speicher. Aus heißt neutrale
   * Wörter („Termin", „Aufgabe"). Nur lokal — geht nirgends hin.
   */
  widgetTitles: boolean;
}

export const NOTIF_SETTINGS_KEY = localKey("aregoland_notifications", {
  stays: "unserved",
  why: "Die eigenen Benachrichtigungs-Schalter reisen nicht; beim Kind setzt sie der Verwalter-Kanal je Gerät.",
});

export const NOTIF_SETTINGS_DEFAULTS: NotifSettings = {
  push: true,
  messages: true,
  calls: true,
  sounds: true,
  contact: true,
  calendar: true,
  task: true,
  list: true,
  files: true,
  moments: true,
  family: true,
  spaces: true,
  reminders: true,
  reminderTitle: false,
  taskNudges: false,
  widgetTitles: false,
};

/**
 * Kontoabhängiger Master-Push-Default (EU-Leitlinie C/2025/5519, 6.3.1.8 — DSA
 * Art. 28): Erwachsene starten mit Push AN, Kind-Konten mit Push AUS. Minderjährige
 * bekommen Benachrichtigungen erst, wenn der Verwalter sie bewusst einschaltet.
 *
 * EINZIGE Default-Quelle für den `push`-Wert eines noch unkonfigurierten Kontos —
 * alle Push-Reader (readMasterPush in push-triggers.ts, isMasterPushOn in
 * web-push.ts + reminder-sync.ts, onNotifChanged in use-push-routing.ts,
 * readNotifSettings in app-helpers.ts) leiten ihren Default hierüber ab, statt
 * eigenständig `?? true` zu schreiben. Ein gespeicherter Wert überschreibt den
 * Default (der Verwalter/das Kind hat den Schalter dann bewusst gesetzt).
 */
export function defaultPushEnabled(): boolean {
  return !isChildAccount();
}

export function loadNotifSettings(): NotifSettings {
  if (typeof localStorage === "undefined") return { ...NOTIF_SETTINGS_DEFAULTS, push: defaultPushEnabled() };
  try {
    return {
      ...NOTIF_SETTINGS_DEFAULTS,
      push: defaultPushEnabled(),
      ...JSON.parse(localStorage.getItem(NOTIF_SETTINGS_KEY) ?? "{}"),
    };
  } catch {
    return { ...NOTIF_SETTINGS_DEFAULTS, push: defaultPushEnabled() };
  }
}

export function saveNotifSettings(settings: NotifSettings): void {
  if (typeof localStorage !== "undefined") {
    writeLocal(NOTIF_SETTINGS_KEY, JSON.stringify(settings));
  }
  syncNotifSettingsToBackground();
}

/**
 * Schiebt die aktuellen Master-Schalter in die Hintergrund-Pfade:
 *  - Android-Hülle (SharedPreferences via NativeBridge) → der FCM-Dienst zeigt
 *    Anruf-/Nachrichten-Benachrichtigung am gesperrten Gerät nur, wenn erlaubt.
 *  - Web-Service-Worker (IndexedDB) → derselbe Effekt für Desktop/PWA.
 * No-Op, wo es die jeweilige Hülle nicht gibt.
 */
export function syncNotifSettingsToBackground(): void {
  // 1029: Der Sperr-Zustand reist im selben gespiegelten Satz mit — er ist kein
  // Schalter des Nutzers, aber er wirkt an genau denselben Stellen (Hülle und
  // Service Worker zeigen sonst am gesperrten Gerät weiter Anrufe und
  // Nachrichten an). Ein zweiter Kanal dafür wäre eine zweite Stelle, die man
  // vergessen kann.
  const payload = JSON.stringify({ ...loadNotifSettings(), deviceLocked: isDeviceLocked() });
  try {
    nativeSetNotifPrefs(payload);
  } catch {
    /* keine native Hülle */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      void navigator.serviceWorker.ready.then((reg) => {
        reg.active?.postMessage({ type: "SET_NOTIF_PREFS", prefs: payload });
      });
    }
  } catch {
    /* kein Service-Worker */
  }
  // 459f: Push-Token mit den frischen Einstellungen neu registrieren, damit der
  // Server den zuverlässigen (system-angezeigten) Nachrichten-Push richtig formt.
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-push-prefs-changed"));
  } catch {
    /* kein window */
  }
}
