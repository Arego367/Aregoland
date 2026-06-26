/**
 * Nest — automatische Aufnahme (Aufgabe 577s, Schicht 1).
 *
 * Verdrahtet die Auto-Aufnahme-Schalter (`nest-capture-settings.ts`) mit dem
 * Byte-Transport (`nest-byte-transport.offerObject`): steht ein Byte-Bereich auf
 * „automatisch ins Nest aufnehmen", wandert jede neue Galerie-Aufnahme dieses
 * Bereichs von selbst ins Nest und wird nach der Drei-Wege-Wahl verteilt.
 *
 * Quelle ist DERSELBE native MediaStore-Observer wie beim Foto-Backup
 * (`photo-backup-bridge`) — über den geteilten Koordinator
 * (`media-observer-coordinator.ts`) belegt, damit Wolke-Backup und Nest-Aufnahme
 * sich nicht gegenseitig den Observer abschalten. Bilder → Bereich „Fotos",
 * Videos → Bereich „Videos". Dokumente haben heute keine native Auto-Quelle (der
 * Observer beobachtet nur Bilder/Videos) — sie kommen über den bewussten Weg
 * „In mein Nest legen" (`NestSection.tsx`).
 *
 * Reines P2P (Schicht 1) — `offerObject` schiebt direkt an die Halter-Geräte /
 * das Nest-Speicher-Gerät, nichts über einen fremden Cloud-Anbieter (das ist
 * Schicht 2). Serielle Queue: eine Datei zur Zeit (Crypto + Funknetz nicht
 * parallel hämmern, gleiches Muster wie `photo-backup-manager.ts`).
 *
 * Nur nativ (Byte-Bereiche gibt es nur in der App, 577k Punkt 4); im Browser
 * No-Op.
 */

import { isTauri } from "@/app/lib/tauri-bridge";
import {
  acquireMediaObserver,
  releaseMediaObserver,
} from "@/app/lib/native/media-observer-coordinator";
import {
  addPhotoBatchListener,
  readMediaItemBytes,
  type PhotoBackupItem,
} from "@/app/lib/native/photo-backup-bridge";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import type { NestCaptureArea } from "@/app/lib/nest/nest-capture-settings";
import {
  isNestAutoCapture,
  nestCaptureNeedsObserver,
  NEST_CAPTURE_CHANGED_EVENT,
} from "@/app/lib/nest/nest-capture-settings";
import { logDiag } from "@/app/lib/diagnostics";

const OBSERVER_OWNER = "nest-capture";

let cleanupFn: (() => void) | null = null;
let activeDeviceId: string | null = null;
let processing = false;
const queue: PhotoBackupItem[] = [];

/** MediaStore-Familie → Nest-Byte-Bereich. */
function areaForFamily(family: PhotoBackupItem["family"]): NestCaptureArea {
  return family === "video" ? "videos" : "photos";
}

async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const item = queue.shift()!;
      const area = areaForFamily(item.family);
      // Schalter könnte sich seit dem Einreihen geändert haben — erneut prüfen.
      if (!activeDeviceId || !isNestAutoCapture(activeDeviceId, area)) continue;
      try {
        const bytes = await readMediaItemBytes(item.uri);
        if (!bytes) continue; // beim nächsten Observer-Tick erneut
        await getNestByteTransport().offerObject({
          name: item.name,
          mime: item.mimeType || (item.family === "video" ? "video/mp4" : "image/jpeg"),
          bytes,
          area,
        });
      } catch (err) {
        // Kein Server-Puffer, keine Cloud — bei Fehler einfach überspringen; der
        // Transport bietet beim nächsten Treffen/Tick erneut an (lokal gehalten).
        console.warn("[nest-capture] offerObject failed", err);
      }
    }
  } finally {
    processing = false;
  }
}

function enqueue(items: PhotoBackupItem[]): void {
  if (!activeDeviceId) return;
  for (const it of items) {
    const area = areaForFamily(it.family);
    if (isNestAutoCapture(activeDeviceId, area)) queue.push(it);
  }
  if (queue.length > 0) void processQueue();
}

/**
 * Belegt den geteilten Observer, sobald für Fotos ODER Videos die Auto-Aufnahme
 * an ist; gibt ihn frei, wenn beide aus sind. Idempotent — bei jeder
 * Schalter-Änderung aufrufen.
 */
function reconcileObserver(): void {
  if (!activeDeviceId) return;
  if (nestCaptureNeedsObserver(activeDeviceId)) {
    void acquireMediaObserver(OBSERVER_OWNER);
    logDiag("cloud", "nest auto-capture observer acquired");
  } else {
    void releaseMediaObserver(OBSERVER_OWNER);
  }
}

/**
 * Startet die Nest-Auto-Aufnahme. No-Op außerhalb der nativen Hülle. Belegt den
 * Observer gemäß den Schaltern und hört auf Galerie-Batches + Schalter-Änderungen.
 */
export function initNestCaptureManager(deviceId: string): () => void {
  if (cleanupFn) cleanupFn();
  cleanupFn = null;
  queue.length = 0;
  activeDeviceId = deviceId;

  if (!isTauri()) return () => { activeDeviceId = null; };

  reconcileObserver();

  const unlistenBatch = addPhotoBatchListener((batch) => enqueue(batch.items));
  const onSettingsChange = () => reconcileObserver();
  window.addEventListener(NEST_CAPTURE_CHANGED_EVENT, onSettingsChange);

  cleanupFn = () => {
    unlistenBatch();
    window.removeEventListener(NEST_CAPTURE_CHANGED_EVENT, onSettingsChange);
    void releaseMediaObserver(OBSERVER_OWNER);
    activeDeviceId = null;
    queue.length = 0;
  };
  return cleanupFn;
}
