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

const PERIOD_MS = 5 * 60 * 1000; // alle 5 Minuten ein inkrementeller Lauf
const DEBOUNCE_MS = 4000;        // kurze Sammelpause nach einem Auslöser

let wired = false;
let running = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

async function runOnce(): Promise<void> {
  if (running || !isCloudBackupEnabled()) return;
  // 939 — „Auch im Mobilfunk hochladen" ist aus und das Gerät hängt erkannt am
  // Mobilfunk: der selbsttätige Lauf wartet aufs WLAN. Hier schon abbiegen und
  // nicht erst im Motor, damit auch das „fertig"-Signal ausbleibt — daran hängt
  // das Reduzieren lokaler Medien (851), das seinerseits die eigene Cloud
  // listet. Nichts Selbsttätiges soll übers Mobilfunknetz gehen.
  if (shouldDeferAutoUpload()) return;
  running = true;
  try {
    await runCloudBackup(defaultCloudBackupDeps(), { auto: true });
    // Sicherungs-Lauf fertig → Interessenten benachrichtigen. „Behalten je Gerät"
    // (851) hängt sich hier ein: erst JETZT steht das eigene Cloud-Exemplar frisch
    // gesicherter Medien, erst jetzt darf ein „nur Vorschau"-Gerät sie lokal aufs
    // Spiegelbild reduzieren (eiserne Regel — nie das einzige Exemplar wegwerfen).
    // Der Scheduler bleibt dabei blind für das WARUM; er meldet nur „fertig".
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("aregoland-cloud-backup-completed"));
    }
  } catch {
    // Offline / kein Zugang / CORS: stillschweigend übergehen — der nächste
    // periodische Lauf versucht es erneut. Kein Server-Fallback (eiserne Regel).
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
