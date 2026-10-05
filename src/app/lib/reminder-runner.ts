/**
 * Lokaler Erinnerungs-Läufer — arbeitet den Plan auf dem Gerät ab, wo es keinen
 * Service Worker gibt.
 *
 * Wer feuert wo:
 *  - **Browser/PWA**: der Service Worker (`src/sw.ts`) — auch bei zugemachtem
 *    Tab. Dort macht dieser Läufer NICHTS.
 *  - **Android-Hülle**: der Android-Wecker (`ReminderAlarms.kt`) — auch bei ganz
 *    geschlossener App und im Flugmodus. Dort macht dieser Läufer NICHTS.
 *  - **PC-App (Tauri)**: hier. Es gibt keinen Service Worker (das eingebettete
 *    Bundle registriert bewusst keinen) und noch keinen Betriebssystem-Wecker,
 *    also prüft die laufende App selbst im Takt, was fällig ist.
 *  - **Browser/PWA OHNE Melde-Erlaubnis** (2944d #11): der Service Worker kann
 *    nichts zeigen und lässt den Plan liegen; die offene App meldet das Fällige
 *    dann als Hinweis in der App. Vorher bekam so jemand gar nichts.
 *
 * Ruhezeit (2944d #10, Entscheidung Aras): eine Erinnerung, die in eine
 * Ruhezeit fällt, wird ans ENDE der Ruhezeit verschoben, nicht verworfen.
 * Abgeschaltete Erinnerungen (Master-/Erinnerungs-Schalter) gehen weiter weg.
 *
 * Kein Netz, kein Server: gelesen wird nur der lokale Plan, verglichen wird mit
 * der Uhr des Geräts. Das läuft im Flugmodus genauso wie online.
 *
 * Grenze, ehrlich benannt: Läuft die PC-App nicht, feuert hier nichts — ein
 * Betriebssystem-Wecker für die geschlossene PC-App fehlt noch.
 */

import { showAppToast } from '@/app/lib/app-toast';
import { postAppNotification } from '@/app/lib/app-notification';
import { loadNotifSettings } from '@/app/lib/notif-settings';
import { armedQuietWindows } from '@/app/lib/quiet-hours';
import { quietEndAt } from '@/app/lib/reminder-quiet';
import { targetFromReminderId } from '@/app/lib/notification-target';
import { readAllReminders, removeReminders, deferReminders, type StoredReminder } from '@/app/lib/reminder-store';
import { renderReminderText, genericReminderTitle } from '@/app/lib/reminder-text';
import { hasTauriAndroidShell } from '@/app/lib/native/bridge';
import { presentDesktopWindow } from '@/app/lib/desktop-background';
import { isEmbeddedShell } from '@/app/lib/server-base';
import { isDeviceLocked } from '@/app/auth/device-lock';
import { logDiag } from '@/app/lib/diagnostics';

/** Takt der Fällig-Prüfung. */
const CHECK_INTERVAL_MS = 30_000;

/**
 * Wie weit zurück eine verpasste Erinnerung noch nachgeholt wird. Wer den PC
 * eine Woche aus hatte, will beim Einschalten nicht die Termine der ganzen
 * Woche auf einmal sehen — der Tag reicht.
 */
const CATCH_UP_MS = 24 * 60 * 60_000;

/** Wie dieser Läufer gerade arbeitet: gar nicht, voll oder nur in der App. */
type RunnerMode = 'off' | 'full' | 'inApp';

/** Darf die Seite System-Meldungen zeigen? */
function notificationsGranted(): boolean {
  try {
    return typeof Notification !== 'undefined' && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

/**
 * Ist DIESER Läufer für den Plan zuständig — und wie?
 *
 * Bewusst nicht „kein Service Worker da → ich mache das": Im Browser wird er
 * erst beim `load`-Ereignis registriert, also womöglich NACH diesem Start. Der
 * Läufer hielte sich dann für zuständig, und beide arbeiteten denselben Plan ab.
 *
 *  • Android-Hülle → der Betriebssystem-Wecker, auch bei geschlossener App.
 *  • PC-App (eingebettetes Bundle, kein Service Worker) → wir, voll.
 *  • Browser/PWA → der Service Worker; nur wo die Plattform ihn gar nicht kennt,
 *    springen wir voll ein. Fehlt die Melde-Erlaubnis, lässt der Worker den Plan
 *    liegen (er kann nichts zeigen) — dann meldet die App selbst, als Hinweis.
 *    Jede Runde neu gefragt: die Erlaubnis kann unterwegs kommen oder gehen.
 */
function runnerMode(): RunnerMode {
  if (hasTauriAndroidShell()) return 'off';
  if (isEmbeddedShell()) return 'full';
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 'full';
  return notificationsGranted() ? 'off' : 'inApp';
}

/**
 * Was ist jetzt fällig? Rein, damit die Entscheidung prüfbar ist.
 *
 * Zu alt (vor `now - CATCH_UP_MS`) wird nicht mehr gezeigt, aber vom Aufrufer
 * trotzdem aus dem Plan geräumt — sonst stünde es beim nächsten Lauf wieder da.
 */
export function selectDueReminders(
  all: StoredReminder[],
  now: number,
): { show: StoredReminder[]; drop: StoredReminder[] } {
  const show: StoredReminder[] = [];
  const drop: StoredReminder[] = [];
  for (const r of all) {
    if (typeof r?.fireAt !== 'number' || !r.eventId) continue;
    if (r.fireAt > now) continue;
    drop.push(r);
    if (r.fireAt >= now - CATCH_UP_MS) show.push(r);
  }
  show.sort((a, b) => a.fireAt - b.fireAt);
  return { show, drop };
}

let running = false;

/** Titel + Text zur Feuer-Zeit: aus der Struktur in der aktuellen Sprache (2944d #17). */
function textOf(r: StoredReminder): { title: string; body: string } {
  if (r.msg) {
    try { return renderReminderText(r.msg); } catch { /* unten der gespeicherte Text */ }
  }
  return { title: r.title, body: r.body };
}

/** Eine Runde: fällige Erinnerungen zeigen und aus dem Plan nehmen. */
async function tick(): Promise<void> {
  if (running) return;
  const mode = runnerMode();
  if (mode === 'off') return;
  // Nur in der App melden heißt: nur, wenn jemand hinsieht. Im versteckten Tab
  // bleibt der Plan liegen, bis die Seite wieder sichtbar ist.
  if (mode === 'inApp' && typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  // 1029: Gesperrtes Gerät → keine Erinnerungen. Vor dem Lesen abbrechen, damit
  // der Plan unangetastet liegen bleibt: die Sperre nimmt dem Gerät die
  // Funktion, sie soll ihm nicht die Termine wegräumen (unten hakt der Läufer
  // Fälliges ab, auch wenn er es nicht zeigt — genau das darf hier nicht
  // passieren).
  if (isDeviceLocked()) return;
  running = true;
  try {
    const { show, drop } = selectDueReminders(await readAllReminders(), Date.now());
    if (drop.length === 0) return;

    const settings = loadNotifSettings();
    // Gleiche Tore wie im Service Worker und in der Hülle: Master-Schalter,
    // Erinnerungs-Schalter. Abgeschaltet heißt NICHT anzeigen — aber trotzdem
    // abhaken, sonst stauen sich die Erinnerungen und feuern beim
    // Wieder-Einschalten alle verspätet nach.
    if (!(settings.push && settings.reminders)) {
      await removeReminders(drop.map((r) => r.eventId));
      return;
    }
    // Ruhezeit: nicht zeigen, sondern ans Ende der Ruhezeit verschieben
    // (Entscheidung Aras). Zu Altes (über den Nachhol-Tag hinaus) geht weg.
    const quietEnd = quietEndAt(armedQuietWindows(), Date.now());
    if (quietEnd !== null) {
      const showIds = new Set(show.map((r) => r.eventId));
      await removeReminders(drop.filter((r) => !showIds.has(r.eventId)).map((r) => r.eventId));
      await deferReminders(show, quietEnd);
      logDiag('day', 'reminder deferred (quiet)', `count=${show.length}`);
      // Der Abgleich soll den neuen Zeitpunkt weitergeben.
      if (show.length > 0) {
        try { window.dispatchEvent(new Event('aregoland:reminders-changed')); } catch { /* egal */ }
      }
      return;
    }
    await removeReminders(drop.map((r) => r.eventId));
    if (show.length === 0) return;

    // Liegt die PC-App im Hintergrund (X = „in den Hintergrund schieben"), sieht
    // niemand den Hinweis im versteckten Fenster. Also erst hervorholen, dann
    // melden — sonst wäre die Erinnerung zwar ausgelöst, aber unsichtbar. Ist
    // das Fenster offen, passiert nichts (kein Fokus-Klau). Schlägt es fehl,
    // kommen die Hinweise trotzdem (2944d #25: der Plan ist schon geräumt).
    if (mode === 'full') await presentDesktopWindow().catch(() => false);

    for (const r of show) {
      // Nennt die Meldung den Termin? Derselbe Schalter wie überall sonst —
      // aus heißt generisch, damit kein Termin-Name ungefragt sichtbar wird.
      const text = textOf(r);
      const title = settings.reminderTitle ? text.title : genericReminderTitle();
      const body = settings.reminderTitle ? text.body : '';
      const target = targetFromReminderId(r.eventId);
      showAppToast({
        text: body ? `${title} — ${body}` : title,
        type: 'info',
        durationMs: 12_000,
      });
      // Zusätzlich als Betriebssystem-Meldung, wo die Umgebung das kann —
      // schlägt sie fehl, bleibt es beim Hinweis in der App.
      if (mode === 'full') {
        postAppNotification(title, { ...(body ? { body } : {}), icon: '/favicon.ico' }, target);
      }
    }
    logDiag('day', 'reminder fired (lokal)', `count=${show.length}`);
  } finally {
    running = false;
  }
}

let stopped = true;

/**
 * Zähler des aktuellen Laufs: eine Abmelde-Funktion eines älteren Laufs (React
 * zieht Effekte im Entwicklungs-Modus absichtlich einmal ab und wieder auf)
 * darf den neueren nicht anhalten.
 */
let runId = 0;

/**
 * Läufer starten. Gibt die Abmelde-Funktion zurück. Mehrfach-Aufruf ist
 * ungefährlich (der zweite Start macht nichts, solange der erste läuft).
 */
export function startLocalReminderRunner(): () => void {
  if (!stopped) return () => {};
  stopped = false;
  const myRun = ++runId;
  let timer: ReturnType<typeof setInterval> | null = null;
  const onWake = () => { void tick(); };

  // Die Hülle stellt ihre eigenen Wecker — hier gibt es nie etwas zu tun.
  // Sonst entscheidet jede Runde selbst (`runnerMode`), ob sie zuständig ist:
  // wer den Plan nicht abarbeitet, liest ihn auch nicht.
  if (!hasTauriAndroidShell()) {
    void tick();
    timer = setInterval(() => { void tick(); }, CHECK_INTERVAL_MS);
    // Sofort nachsehen, wenn sich der Plan ändert (eine „ab jetzt"-Erinnerung
    // wie die Stunden-Absage soll nicht bis zum nächsten Takt warten), wenn das
    // Fenster wieder in den Vordergrund kommt und wenn die Seite sichtbar wird.
    window.addEventListener('aregoland:reminders-changed', onWake);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
  }

  return () => {
    if (runId !== myRun) return; // ein neuerer Lauf hat übernommen
    stopped = true;
    if (timer) clearInterval(timer);
    window.removeEventListener('aregoland:reminders-changed', onWake);
    window.removeEventListener('focus', onWake);
    document.removeEventListener('visibilitychange', onWake);
  };
}
