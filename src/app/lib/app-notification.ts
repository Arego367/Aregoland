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

import { type NotificationTarget } from "@/app/lib/notification-target";
import { deliverNotificationTarget, noteNotificationTap } from "@/app/lib/notification-tap";

/**
 * Ist die App gerade SICHTBAR? Das ist der Web-Zwilling von `isAppVisible` in
 * der Android-Hülle — genau daran entscheidet die Hülle, ob sie überhaupt eine
 * System-Meldung postet (siehe auch `test-notification.ts`, das dieselbe
 * Gleichsetzung nutzt).
 *
 * Für den Weg über die HÜLLE ist das die richtige Frage: Fokus spielt dort
 * keine Rolle, und eine im Hintergrund aufgetaute WebView bleibt `hidden`.
 */
export function appIsVisible(): boolean {
  if (typeof document === "undefined") return false;
  return document.visibilityState === "visible";
}

/**
 * Schaut der Nutzer gerade WIRKLICH auf die App?
 *
 * Aras' Regel (955): „Es reicht wenn es auf App der Toast kommt" — wer die App
 * offen vor sich hat, braucht für dieselbe Sache keine zweite Meldung vom
 * Betriebssystem. Auf dem Handy heißt das schlicht „sichtbar".
 *
 * Auf PC und im Browser reicht „sichtbar" NICHT: Ein Fenster auf dem zweiten
 * Monitor oder hinter einem anderen Programm ist weiterhin `visible`, wird aber
 * niemandem angezeigt — dort wäre der Hinweis in der App kein Ersatz, sondern
 * ein verlorener Kanal. Darum zusätzlich der Fokus.
 *
 * Bewusst kein Automatismus in `postAppNotification`: Es gibt Meldungen ohne
 * Hinweis-Gegenstück in der App — die dürfen nicht stillschweigend verschwinden,
 * bloß weil das Fenster offen ist.
 */
export function appIsInForeground(): boolean {
  if (typeof document === "undefined") return false;
  if (document.visibilityState !== "visible") return false;
  return typeof document.hasFocus === "function" ? document.hasFocus() : true;
}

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
    if (options.tag) {
      postedByTag.set(options.tag, notification);
      notification.onclose = () => { if (postedByTag.get(options.tag!) === notification) postedByTag.delete(options.tag!); };
    }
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
      // Das war ein echter Tap auf eine System-Meldung — merken, damit dieselbe
      // Nachricht in der App nicht noch einmal angesagt wird (955).
      noteNotificationTap(target);
      deliverNotificationTarget(target);
    };
  } catch {
    /* Notification nicht verfügbar — der Toast im Aufrufer genügt */
  }
}

/** 3495j: the last notice posted under each tag — a page notice can only be closed by its object. */
const postedByTag = new Map<string, Notification>();

/**
 * 3495j: Closes the notices under `tag` — the one this page posted and those
 * the service worker shows. Read on another own device: its notice must not
 * stay here. Never throws.
 */
export function closeAppNotifications(tag: string): void {
  const own = postedByTag.get(tag);
  if (own) {
    postedByTag.delete(tag);
    try { own.close(); } catch { /* already gone */ }
  }
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.getRegistration()
    .then((reg) => reg?.getNotifications({ tag }))
    .then((open) => { for (const n of open ?? []) n.close(); })
    .catch(() => {});
}
