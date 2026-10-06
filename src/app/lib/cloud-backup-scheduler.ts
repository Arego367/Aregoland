/**
 * Aregoland — Cloud-Geräteabgleich: Auslöser für den Sicherungs-Motor (Aufgabe 486n).
 *
 * Hängt den Motor (`cloud-backup-engine.ts`) an den App-Lebenszyklus: ein Lauf beim
 * Start, danach periodisch und beim Zurückkehren in den Vordergrund. Alles nur, wenn
 * der Nutzer den Cloud-Abgleich eingeschaltet hat (Master-Schalter) UND Schlüssel +
 * Cloud-Zugang bereitstehen. Mehrfach-Läufe sind gegen Überschneidung gesperrt.
 *
 * Bewusst KEIN eigener WebSocket o.Ä.: Der Motor lädt client-direkt in die eigene
 * Cloud (486l) — der Server bekommt NICHTS (kein Index, keine Liste, 486t). Er
 * braucht keinen Live-Kanal, nur „ab und zu laufen".
 */

import { runCloudBackup, isCloudBackupEnabled, defaultCloudBackupDeps } from '@/app/lib/cloud-backup-engine';
import { shouldDeferAutoUpload, subscribeAutoUploadPolicy } from '@/app/lib/auto-upload-policy';
import {
  recordCloudBackupRun, shouldTellCloudBackupTrouble, markCloudBackupTroubleTold,
  type CloudBackupStatus,
} from '@/app/lib/cloud-backup-status';
import { showAppToast } from '@/app/lib/app-toast';
import i18n from '@/i18n/i18n';

/** Opens the backup page, where the lasting status card stands (App.tsx listens). */
export const OPEN_CLOUD_BACKUP_EVENT = 'aregoland-open-cloud-backup';

/**
 * 2941h: Ein Takt, in dem KEIN Lauf stattfand (Abgleich aus oder Mobilfunk-
 * Pause). `detail.cloudOff` sagt, welcher Fall. Daran hängt der Hinweis „Gerät
 * voll" (`cloud-backup-sources.ts`), der sonst nur nach einem Lauf käme — und
 * damit nie bei jemandem, der keine Cloud nutzt. Der Planer bleibt dabei blind:
 * er meldet nur, dass er nicht lief.
 */
export const CLOUD_BACKUP_NOT_RUN_EVENT = 'aregoland-cloud-backup-not-run';

function announceNotRun(cloudOff: boolean): void {
  if (typeof window === 'undefined') return;
  try { window.dispatchEvent(new CustomEvent(CLOUD_BACKUP_NOT_RUN_EVENT, { detail: { cloudOff } })); } catch { /* ohne Fenster */ }
}

const PERIOD_MS = 5 * 60 * 1000; // alle 5 Minuten ein inkrementeller Lauf
const DEBOUNCE_MS = 4000;        // kurze Sammelpause nach einem Auslöser

let wired = false;
let running = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 1772 — Records the run and, once a failure is proven, points the person to the
 * backup page. Before, the result was thrown away and every error swallowed: a
 * dead access backed up into nothing, the run still reported "done", and nothing
 * anywhere kept the failure.
 *
 * A run while the device is known to be offline is not recorded as trouble: it
 * cannot arrive, it heals by itself, and telling someone on a plane that their
 * backup is not arriving tells them nothing. A complete run is still recorded.
 */
function noteRun(run: Parameters<typeof recordCloudBackupRun>[0]): void {
  const now = Date.now();
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const complete = !('thrown' in run) && run.ran && run.failed.length === 0 && run.deferred === 0;
  if (offline && !complete) return;
  let status: CloudBackupStatus;
  try {
    status = recordCloudBackupRun(run, now);
  } catch {
    return;
  }
  if (!shouldTellCloudBackupTrouble(status, now)) return;
  markCloudBackupTroubleTold(now);
  try {
    // An event from elsewhere (0.1.20): nobody pressed anything. The toast is only
    // the way to the lasting card on the backup page, never the message itself.
    showAppToast({
      type: 'warning',
      text: i18n.t('settings.cloudSyncTroubleToast'),
      durationMs: 10000,
      onClick: () => window.dispatchEvent(new Event(OPEN_CLOUD_BACKUP_EVENT)),
    });
  } catch {
    /* toast/i18n not ready — the card on the backup page still stands */
  }
}

async function runOnce(): Promise<void> {
  if (running) return;
  if (!isCloudBackupEnabled()) { announceNotRun(true); return; }
  // 939 — „Auch im Mobilfunk hochladen" ist aus und das Gerät hängt erkannt am
  // Mobilfunk: der selbsttätige Lauf wartet aufs WLAN. Hier schon abbiegen und
  // nicht erst im Motor, damit auch das „fertig"-Signal ausbleibt — daran hängt
  // das Reduzieren lokaler Medien (851), das seinerseits die eigene Cloud
  // listet. Nichts Selbsttätiges soll übers Mobilfunknetz gehen.
  if (shouldDeferAutoUpload()) { announceNotRun(false); return; }
  running = true;
  try {
    const result = await runCloudBackup(defaultCloudBackupDeps(), { auto: true });
    noteRun(result);
    // Sicherungs-Lauf vorbei → Interessenten benachrichtigen. „Behalten je Gerät"
    // (851) hängt sich hier ein: erst JETZT kann das eigene Cloud-Exemplar frisch
    // gesicherter Medien stehen. Das Signal heißt „vorbei", nicht „alles
    // angekommen" (1772): der Ausgang steht im `detail` und im Status-Merker
    // (`cloud-backup-status.ts`), und die Reduktion prüft ohnehin selbst in der
    // eigenen Cloud nach, bevor sie ein Original anfasst (eiserne Regel — nie
    // das einzige Exemplar wegwerfen).
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("aregoland-cloud-backup-completed", { detail: result }));
    }
  } catch (err) {
    // Offline / kein Zugang / CORS: der nächste periodische Lauf versucht es
    // erneut. Kein Server-Fallback (eiserne Regel). Aber nicht mehr still (1772):
    // der Fehlschlag steht im Status-Merker.
    noteRun({ thrown: err });
  } finally {
    running = false;
  }
}

function schedule(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { void runOnce(); }, DEBOUNCE_MS);
}

/** Einmal beim App-Start aufrufen (idempotent). */
export function initCloudBackupScheduler(): void {
  if (wired || typeof window === 'undefined') return;
  wired = true;

  schedule(); // erster Lauf nach kurzer Sammelpause

  setInterval(() => { void runOnce(); }, PERIOD_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule();
  });
  window.addEventListener('focus', () => schedule());
  // Wird der Abgleich eingeschaltet oder ein Cloud-Zugang gesetzt, gleich loslaufen.
  window.addEventListener('aregoland-cloud-backup-enabled-changed', () => schedule());
  window.addEventListener('aregoland-backup-cloud-access-updated', () => schedule());
  // 939: Wieder im WLAN (oder „Auch im Mobilfunk hochladen" eingeschaltet) →
  // sofort nachholen, statt bis zum nächsten Takt zu warten.
  subscribeAutoUploadPolicy(() => schedule());
}


/** Manueller Sofort-Lauf (z.B. „Jetzt sichern"-Knopf) — ignoriert den Debounce. */
export function triggerCloudBackupNow(): Promise<void> {
  return runOnce();
}
