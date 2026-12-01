/**
 * Welche Meldungs-Typen kann der Selbst-Test ziehen — und welche gerade?
 *
 * Bewusst ein EIGENES Modul ohne Laufzeit-Abhängigkeiten (nur ein Typ-Import,
 * der beim Bauen verschwindet): Diese Tabelle ist der Kern des Tests und wird
 * deshalb von einem Prüf-Lauf ohne Browser gegengelesen (tests/
 * test-notification-kinds.smoke.mjs). Der Rest — senden, Ankunft, Einblendung —
 * lebt in `test-notification.ts`.
 */

import type { NotifSettings } from "@/app/lib/notif-settings";

/** Ein testbarer Weck-Typ samt zugehörigem Kategorie-Schalter. */
export interface TestNotificationKind {
  /** Weck-Typ, wie ihn der Server durchreicht (`WakeupKind` + `reminder`). */
  kind: string;
  /** Kategorie-Schalter, an dem dieser Typ hängt (NotifSettings-Feld). */
  setting: keyof NotifSettings;
  /** i18n-Schlüssel des Meldungstextes — WORTGLEICH zu Hülle/Service Worker. */
  labelKey: string;
}

/**
 * Die testbaren Typen. Spiegelbild von `notifTypeOn` (src/sw.ts) und
 * `NotifPrefsStore.typeEnabled` (native Hülle) — wer dort einen Typ ergänzt,
 * ergänzt ihn hier mit, sonst ist er nicht testbar. Der Prüf-Lauf hält die drei
 * Listen gegeneinander.
 *
 * `guardian` fehlt bewusst: das ist nur das alte Wort für `family` (derselbe
 * Schalter) — es doppelt zu ziehen hieße nur, Familie öfter zu testen.
 *
 * Anrufe sind ebenfalls NICHT dabei: ein Test-Anruf müsste das eigene Handy
 * wirklich klingeln lassen (eigener Voll-Bildschirm-Weg, eigene Berechtigung) —
 * das ist keine Meldung, die man kurz wegwischt. Der Anruf-Weg hat dafür seinen
 * eigenen Hinweis in den Einstellungen (Vollbild-Berechtigung).
 */
export const TEST_NOTIFICATION_KINDS: TestNotificationKind[] = [
  { kind: "message", setting: "messages", labelKey: "settings.notifTestKindMessage" },
  { kind: "file", setting: "files", labelKey: "settings.notifTestKindFile" },
  { kind: "contact", setting: "contact", labelKey: "settings.notifTestKindContact" },
  { kind: "calendar", setting: "calendar", labelKey: "settings.notifTestKindCalendar" },
  { kind: "task", setting: "task", labelKey: "settings.notifTestKindTask" },
  { kind: "list", setting: "list", labelKey: "settings.notifTestKindList" },
  { kind: "moment", setting: "moments", labelKey: "settings.notifTestKindCircle" },
  { kind: "space", setting: "spaces", labelKey: "settings.notifTestKindSpace" },
  { kind: "family", setting: "family", labelKey: "settings.notifTestKindChild" },
  { kind: "reminder", setting: "reminders", labelKey: "settings.notifTestKindReminder" },
  // 5562: the Nest's wake (category `nest`, 5561).
  { kind: "nest", setting: "nest", labelKey: "cloud.nestPage.noticeTitle" },
];

/**
 * Welche Typen sind gerade eingeschaltet? Master `push` aus → keiner (dann käme
 * grundsätzlich nichts an, egal welcher Typ).
 */
export function enabledTestKinds(notif: NotifSettings): TestNotificationKind[] {
  if (notif.push === false) return [];
  return TEST_NOTIFICATION_KINDS.filter((k) => notif[k.setting] !== false);
}

/**
 * Zufällig einen EINGESCHALTETEN Typ ziehen (Aras' Idee: mal Termin, mal
 * Nachricht, mal Erinnerung — so wird nach und nach jeder Kanal geprüft).
 *
 * NUR aus den eingeschalteten: Zöge der Test eine abgeschaltete Kategorie, käme
 * nichts an und der Nutzer hielte den Test für kaputt, obwohl alles richtig
 * funktioniert. `null`, wenn alles aus ist — dann sagt die Oberfläche, welcher
 * Schalter fehlt, statt einen aussichtslosen Test zu schicken.
 */
export function pickTestKind(notif: NotifSettings): TestNotificationKind | null {
  const pool = enabledTestKinds(notif);
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}
