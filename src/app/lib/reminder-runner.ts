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
import { isQuietHoursActive } from '@/app/lib/quiet-hours';
import { targetFromReminderId } from '@/app/lib/notification-target';
import { readAllReminders, removeReminder, type StoredReminder } from '@/app/lib/reminder-store';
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

/** Läuft ein Service Worker, der den Plan selbst abarbeitet? */
async function hasServiceWorker(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return Boolean(reg?.active);
  } catch {
    return false;
  }
}

/**
 * Ist DIESER Läufer für den Plan zuständig?
 *
 * Bewusst nicht „kein Service Worker da → ich mache das": Im Browser wird er
 * erst beim `load`-Ereignis registriert, also womöglich NACH diesem Start. Der
 * Läufer hielte sich dann für zuständig, und beide arbeiteten denselben Plan ab.
 *
 *  • Android-Hülle → der Betriebssystem-Wecker, auch bei geschlossener App.
 *  • PC-App (eingebettetes Bundle, kein Service Worker) → wir.
 *  • Browser/PWA → der Service Worker; nur wo die Plattform ihn gar nicht kennt,
 *    springen wir ein (sonst käme dort überhaupt keine Erinnerung).
 */
function isRunnerResponsible(): boolean {
  if (hasTauriAndroidShell()) return false;
  if (isEmbeddedShell()) return true;
  return typeof navigator === 'undefined' || !('serviceWorker' in navigator);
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

/** Eine Runde: fällige Erinnerungen zeigen und aus dem Plan nehmen. */
async function tick(): Promise<void> {
  if (running) return;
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
    // Erinnerungs-Schalter, Ruhezeit. Abgeschaltet heißt NICHT anzeigen — aber
    // trotzdem abhaken, sonst stauen sich die Erinnerungen und feuern beim
    // Wieder-Einschalten alle verspätet nach.
    const visible = settings.push && settings.reminders && !isQuietHoursActive();
    for (const r of drop) await removeReminder(r.eventId);
    if (!visible) return;

    // Liegt die PC-App im Hintergrund (X = „in den Hintergrund schieben"), sieht
    // niemand den Hinweis im versteckten Fenster. Also erst hervorholen, dann
    // melden — sonst wäre die Erinnerung zwar ausgelöst, aber unsichtbar. Ist
    // das Fenster offen, passiert nichts (kein Fokus-Klau).
    await presentDesktopWindow();

    for (const r of show) {
      // Nennt die Meldung den Termin? Derselbe Schalter wie überall sonst —
      // aus heißt generisch, damit kein Termin-Name ungefragt sichtbar wird.
      const title = settings.reminderTitle ? r.title : 'Erinnerung';
      const target = targetFromReminderId(r.eventId);
      showAppToast({
        text: settings.reminderTitle && r.body ? `${title} — ${r.body}` : title,
        type: 'info',
        durationMs: 12_000,
      });
      // Zusätzlich als Betriebssystem-Meldung, wo die Umgebung das kann —
      // schlägt sie fehl, bleibt es beim Hinweis in der App.
      postAppNotification(
        title,
        { ...(settings.reminderTitle && r.body ? { body: r.body } : {}), icon: '/favicon.ico' },
        target,
      );
    }
    logDiag('day', 'reminder fired (lokal)', `count=${show.length}`);
  } finally {
    running = false;
  }
}

let stopped = true;

/**
 * Zähler des aktuellen Laufs. Die Prüfung „arbeitet schon jemand anderes den
 * Plan ab?" ist asynchron — wird in der Zwischenzeit abgemeldet und neu
 * gestartet (React zieht Effekte im Entwicklungs-Modus absichtlich einmal ab
 * und wieder auf), darf der alte Lauf danach nicht doch noch seinen Takt
 * setzen: sein Takt-Handle gehört zu einer Abmelde-Funktion, die niemand mehr
 * ruft, und liefe für immer weiter.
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

  void (async () => {
    // Erst klären, ob jemand anderes den Plan abarbeitet — sonst feuerte
    // beides, und schlimmer: dieser Läufer räumt Gezeigtes aus dem Plan und
    // nähme dem anderen die Grundlage weg.
    if (!isRunnerResponsible()) return;
    const swLaeuft = await hasServiceWorker();
    if (swLaeuft || stopped || runId !== myRun) return;
    void tick();
    timer = setInterval(() => { void tick(); }, CHECK_INTERVAL_MS);
    // Sofort nachsehen, wenn sich der Plan ändert (eine „ab jetzt"-Erinnerung
    // wie die Stunden-Absage soll nicht bis zum nächsten Takt warten) und wenn
    // das Fenster wieder in den Vordergrund kommt.
    window.addEventListener('aregoland:reminders-changed', onWake);
    window.addEventListener('focus', onWake);
  })();

  return () => {
    if (runId !== myRun) return; // ein neuerer Lauf hat übernommen
    stopped = true;
    if (timer) clearInterval(timer);
    window.removeEventListener('aregoland:reminders-changed', onWake);
    window.removeEventListener('focus', onWake);
  };
}
