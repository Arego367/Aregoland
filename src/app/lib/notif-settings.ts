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
import { localKey } from "@/app/lib/local-store";
// 3642bh: the defaults, the push default and the stored form run in the core
// (`core/src/cards/app/notif.rs`); this file keeps the declarations, the
// reasons and the mirrors into the background paths.
import { lazyRecord, notifAct, notifAsk, notifDefaults } from "@/app/lib/notif-core";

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
   * 5561: „Dein Nest braucht deine Aufmerksamkeit" (Aras Q1222 on 5152g,
   * designer 5152j). DEFAULT AN like the other kinds; hangs on the master
   * `push`. Off = no notification — the box on the Nest page stays.
   */
  nest: boolean;
  /**
   * Does the reminder notification name what it reminds of („Termin: Zahnarzt
   * — 14:30 Uhr") or stay generic („Erinnerung")?
   *
   * DEFAULT BY AGE (6242, Aras on 6232j): ON from FSK 18 (6176, Aras Q1539: a
   * reminder that does not say what it reminds of is useless), OFF below —
   * a child's appointment on the lock screen is readable for anyone who sees
   * the phone (GDPR Art. 25(2), DSA Art. 28; the push default follows the same
   * guideline). The core picks it from the account's level whenever no choice
   * is stored, so it follows the account when its age changes. Switching it
   * on or off stays possible for the person or the guardian.
   *
   * Deliberately HERE and not in the content settings (notif-content.ts): their
   * level shapes a sender's message, the reminder is one's own data. Only
   * mirrored locally — into the service worker and the native shell, which
   * build the notification while the app is closed. Never sent to a server.
   */
  reminderTitle: boolean;
  /**
   * 6242: the stored `reminderTitle` is a choice — set by the switch itself
   * and by the child's safe set, never by a save of another switch. Without
   * it the core reads `reminderTitle` from the account's age. A record from
   * 6176 with its mark `reminderTitleKept` and an OFF counts as a choice too.
   */
  reminderTitleChosen: boolean;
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
  /**
   * 3328k: answer a contact request right in its toast and system notification
   * („Annehmen"/„Ablehnen")? DEFAULT AUS (Aras 3328j): off, a tap opens the
   * request. See `contact-request-notice.ts`.
   */
  requestActions: boolean;
}

export const NOTIF_SETTINGS_KEY = localKey("aregoland_notifications", {
  stays: "unserved",
  why: "Die eigenen Benachrichtigungs-Schalter reisen nicht; beim Kind setzt sie der Verwalter-Kanal je Gerät.",
});

/**
 * The defaults (Aras decisions, see each switch above): every kind ON, the
 * four that show or do more than a person expects OFF. Read from the core.
 */
export const NOTIF_SETTINGS_DEFAULTS: NotifSettings = lazyRecord(() => JSON.parse(notifDefaults().settings) as NotifSettings);

/**
 * Kontoabhängiger Master-Push-Default (EU-Leitlinie C/2025/5519, 6.3.1.8 — DSA
 * Art. 28): Erwachsene starten mit Push AN, Kind-Konten mit Push AUS. Minderjährige
 * bekommen Benachrichtigungen erst, wenn der Verwalter sie bewusst einschaltet.
 *
 * EINZIGE Default-Quelle für den `push`-Wert eines noch unkonfigurierten Kontos —
 * alle Push-Reader (readMasterPush in push-triggers.ts, isMasterPushOn in
 * web-push.ts + reminder-sync.ts, onNotifChanged in use-push-routing.ts,
 * and the inbox listener, which reads loadNotifSettings directly since 2943)
 * leiten ihren Default hierüber ab, statt
 * eigenständig `?? true` zu schreiben. Ein gespeicherter Wert überschreibt den
 * Default (der Verwalter/das Kind hat den Schalter dann bewusst gesetzt).
 */
export function defaultPushEnabled(): boolean {
  return notifAsk<boolean>({ q: "defaultPush", child: isChildAccount() });
}

/**
 * 6242: does a reminder name its subject by default for this account (FSK 18
 * and up) — or, with `level`, for an account at that level? The core's rule.
 */
export function defaultReminderTitle(level?: number): boolean {
  return notifAsk<boolean>(level === undefined ? { q: "reminderTitleDefault" } : { q: "reminderTitleDefault", level });
}

/**
 * The defaults, the account's push default, and the stored record spread over
 * them (read through the shelf: one's own refused write still counts in this
 * session). Unreadable is the defaults.
 */
export function loadNotifSettings(): NotifSettings {
  if (typeof localStorage === "undefined") return { ...NOTIF_SETTINGS_DEFAULTS, push: defaultPushEnabled(), reminderTitle: defaultReminderTitle() };
  return JSON.parse(notifAsk<string>({ q: "settings", child: isChildAccount() })) as NotifSettings;
}

export function saveNotifSettings(settings: NotifSettings): void {
  if (typeof localStorage !== "undefined") {
    notifAct({ op: "saveSettings", record: JSON.stringify(settings) });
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
  // Schalter des Nutzers, aber er wirkt an genau denselben Stellen.
  // 2943 (G LOW 10): only the NATIVE shell reads `deviceLocked` from this set.
  // The service worker drops the field (its SET_NOTIF_PREFS handler copies the
  // switches only); it gets the lock through its own `SET_DEVICE_LOCK` message
  // from `device-lock.ts`, sent at every start and every change.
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
}
