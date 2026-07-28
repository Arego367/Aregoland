/**
 * Eine Browser-Meldung posten, die beim Antippen AN DIE RICHTIGE STELLE führt.
 *
 * Warum es das gibt: Eine mit `new Notification(...)` gepostete Meldung hat von
 * sich aus KEINE Tap-Wirkung — der Browser holt beim Klick nur das Fenster nach
 * vorn, und der Nutzer steht auf dem Bildschirm, den er zuletzt offen hatte
 * (meist die Startseite). Genau das war der Befund: „Meldung antippen und ich
 * lande nur auf der Startseite, ich weiß nicht mal, was es war." Jede Meldung
 * läuft darum über diesen einen Weg und bekommt ihr Sprung-Ziel mit.
 *
 * EISERNE REGEL: Das Ziel wird REIN LOKAL gebildet (siehe notification-target.ts)
 * — es reist nie über den Push und nie über den Server. Hier entsteht es aus
 * Daten, die der Poster ohnehin schon in der Hand hat.
 *
 * Gegenstücke für die anderen beiden Melde-Wege: der Service Worker hängt sein
 * Ziel an `notification.data` (sw.ts), die native Hülle ans Intent-Extra
 * (WakeupNotifier.kt). Alle drei landen über `deliverNotificationTarget` im
 * selben Empfänger.
 */

import {
  deliverNotificationTarget,
  type NotificationTarget,
} from "@/app/lib/notification-target";

/**
 * Postet eine Meldung und verdrahtet ihren Tap auf `target`.
 *
 * `target === null` ist erlaubt und bedeutet ausdrücklich „es gibt keine Stelle,
 * an die der Sprung gehört" — dann verhält sich die Meldung wie früher (Fenster
 * nach vorn). Für alles mit einer Herkunft gehört ein Ziel gesetzt; wo keine
 * einzelne Stelle existiert, nimmt man die passende Übersicht.
 *
 * Wirft nie — der Notification-Konstruktor ist auf manchen Plattformen heikel,
 * und ein fehlgeschlagener Hinweis darf nie den Aufrufer-Pfad reißen.
 */
export function postAppNotification(
  title: string,
  options: NotificationOptions,
  target: NotificationTarget | null,
): void {
  if (typeof window === "undefined") return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;

  try {
    const notification = new Notification(title, options);
    if (!target) return;
    notification.onclick = () => {
      try {
        // Fenster nach vorn holen, BEVOR navigiert wird — sonst springt eine App
        // im Hintergrund unbemerkt weg und der Nutzer sieht beim nächsten Blick
        // einen Bildschirm, den er nie geöffnet hat.
        window.focus();
        // Die Meldung selbst wegräumen: Sie ist abgearbeitet, sobald sie ihren
        // Zweck erfüllt hat. Ohne das bleibt sie auf manchen Plattformen stehen.
        notification.close();
      } catch {
        /* Fokus/Schließen dürfen den Sprung nicht verhindern */
      }
      deliverNotificationTarget(target);
    };
  } catch {
    /* Notification nicht verfügbar — der Toast im Aufrufer genügt */
  }
}
