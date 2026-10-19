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
 * MOBILFUNK (939): Das ist selbsttätiges Hochladen — es fällt unter denselben
 * einen Schalter „Auch im Mobilfunk hochladen" wie die Wolke-Sicherung und das
 * Foto-Backup. Gebremst wird nicht hier in der Schlange, sondern erst die
 * Verteil-Stufe im Transport: „nur auf diesem Gerät behalten" geht nie ins Netz
 * und darf nie warten. Meldet der Transport `deferred`, wandert die Aufnahme in
 * die Warte-Liste auf der Platte und kommt dran, sobald WLAN da ist.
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
  readMediaItemBlob,
  type PhotoBackupItem,
} from "@/app/lib/native/photo-backup-bridge";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import type { NestCaptureArea } from "@/app/lib/nest/nest-capture-settings";
import {
  isNestAutoCapture,
  nestCaptureNeedsObserver,
  nestCaptureUsesGallery,
  setNestAutoCapture,
  NEST_CAPTURE_CHANGED_EVENT,
} from "@/app/lib/nest/nest-capture-settings";
// 945a — Ohne Galerie-Berechtigung läuft die Auto-Aufnahme ins Leere. Gefragt
// wird beim Einschalten, nicht beim Start (siehe `media-permission.ts`).
import {
  ensureMediaPermission,
  isMediaAccessDenied,
  type MediaPermissionOutcome,
} from "@/app/lib/native/media-permission";
import { logDiag } from "@/app/lib/diagnostics";
// 939 — „Auch im Mobilfunk hochladen": die Auto-Aufnahme lädt VON SELBST hoch
// und wartet darum im Mobilfunk aufs WLAN, solange der Schalter aus ist.
import { shouldDeferAutoUpload, subscribeAutoUploadPolicy } from "@/app/lib/auto-upload-policy";
import { writeLocal, localKeyFamily } from "@/app/lib/local-store";

const OBSERVER_OWNER = "nest-capture";
/**
 * 939 — Aufnahmen, die aufs WLAN warten. Auf der Platte, nicht nur im Speicher:
 * sonst wäre eine im Mobilfunk gemachte Aufnahme nach einem App-Neustart nie ins
 * Nest gekommen. Gemerkt wird das Galerie-Element (Adresse + Name), NICHT die
 * Bytes — die stehen beim Nachholen wieder in der Galerie.
 */
const WAITING_QUEUE_KEY_PREFIX = "aregoland.nestCapture.waitingQueue.v1.";
const waitingQueueKey = localKeyFamily(WAITING_QUEUE_KEY_PREFIX, {
  stays: "transport",
  why: "Aufnahmen dieses Geräts, die aufs WLAN warten.",
});
/** Überlauf-Schutz der Warte-Liste (die neuesten behalten), kein Aufgeben nach N Versuchen. */
const WAITING_QUEUE_CAP = 500;

let cleanupFn: (() => void) | null = null;
let activeDeviceId: string | null = null;
/** 3363a: does this manager hold the shared observer right now? */
let observerHeld = false;
/** The last acquire did not start the observer (3384e) — the next change tries again. */
let observerFailed = false;
/** 3435b: the reason last written for a failed start — the same one is not written again. */
let observerFailLogged: string | null = null;
let processing = false;
const queue: PhotoBackupItem[] = [];

/** MediaStore-Familie → Nest-Byte-Bereich. */
function areaForFamily(family: PhotoBackupItem["family"]): NestCaptureArea {
  return family === "video" ? "videos" : "photos";
}

// ── Warte-Liste (939) ─────────────────────────────────────────────────────

function loadWaiting(deviceId: string): PhotoBackupItem[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(WAITING_QUEUE_KEY_PREFIX + deviceId);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function saveWaiting(deviceId: string, items: PhotoBackupItem[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (items.length === 0) localStorage.removeItem(WAITING_QUEUE_KEY_PREFIX + deviceId);
    else writeLocal(waitingQueueKey(deviceId), JSON.stringify(items.slice(-WAITING_QUEUE_CAP)));
  } catch { /* Quota — die Warte-Liste ist nicht das Original */ }
}

/**
 * Das gerade zurückgestellte Element und den Rest der Schlange aufs WLAN warten
 * lassen. KEIN Fehler, kein Zähler: nichts gibt später auf, es ist nur noch
 * nicht dran.
 */
function parkQueue(deviceId: string, current: PhotoBackupItem): void {
  const waiting = loadWaiting(deviceId);
  waiting.push(current);
  for (const it of queue) waiting.push(it);
  queue.length = 0;
  saveWaiting(deviceId, waiting);
}

/** Wartende Aufnahmen zurück in die Schlange (Start, WLAN wieder da). */
function drainWaiting(deviceId: string): void {
  const waiting = loadWaiting(deviceId);
  if (waiting.length === 0) return;
  saveWaiting(deviceId, []);
  enqueue(waiting);
}

async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const item = queue.shift()!;
      const area = areaForFamily(item.family);
      // Schalter könnte sich seit dem Einreihen geändert haben — erneut prüfen.
      // Die Kennung als eigener Wert: das Lesen der Bytes dauert, und in der Zeit
      // kann der Manager abgeräumt worden sein — die Warte-Liste unten gehört
      // trotzdem noch zu DIESEM Gerät.
      const deviceId = activeDeviceId;
      if (!deviceId || !isNestAutoCapture(deviceId, area)) continue;
      // 2949an: Nowhere for it to go — no Nest address, no other own device.
      // Taking it in would only lay a second full copy of the gallery photo
      // into this device's own storage, for nobody. The switch keeps its
      // value; from the moment a Nest is entered or a device paired, new
      // pictures go in again (older ones by „In mein Nest legen").
      if (!hasHolderElsewhere(deviceId)) {
        logDiag("sync", "nest capture skipped", "no nest, no other device");
        continue;
      }
      try {
        const mime = item.mimeType || (item.family === "video" ? "video/mp4" : "image/jpeg");
        // Stückweise über die Brücke gelesen (2916c) — ein langes Video kommt
        // nie als EIN Base64 in den Speicher.
        const blob = await readMediaItemBlob(item.uri, mime);
        if (!blob) continue; // beim nächsten Observer-Tick erneut
        const res = await getNestByteTransport().offerObject({
          name: item.name,
          mime,
          blob,
          area,
        }, { auto: true });
        // 939: Das Verteilen wartet aufs WLAN. Der rein örtliche Teil ist oben
        // schon gelaufen (`hold`/„nur auf diesem Gerät behalten") — offen ist
        // nur das Rausgeben. Element merken und die Schlange anhalten; das
        // nächste käme ohnehin sofort wieder hierher.
        if (res.deferred) { parkQueue(deviceId, item); break; }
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

/** 2949an: is there anyone besides this device the capture could reach? */
function hasHolderElsewhere(deviceId: string): boolean {
  if (getNestByteTransport().getEndpoints().length > 0) return true;
  return loadOwnLinkedDeviceIds().some((id) => id && id !== deviceId);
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
 *
 * 3363a: Belegt bzw. freigegeben wird nur beim Wechsel, und nur ein Wechsel
 * durch den Schalter kommt ins Protokoll. Beim Start steht dort nur etwas, wenn
 * der Observer nicht anspringt — vorher stand die Belegung bei jedem Start drin
 * und schob im Bereich „Wolke" alles andere hinaus (#22: 240 von 240 Zeilen).
 */
function reconcileObserver(cause: "start" | "change"): void {
  if (!activeDeviceId) return;
  const needs = nestCaptureNeedsObserver(activeDeviceId);
  // 3384e: a hold whose start failed is tried again on the next change, as
  // before 3363a — the flag alone would wait for a toggle-off that never comes.
  if (needs === observerHeld && !(needs && observerFailed)) return;
  observerHeld = needs;
  observerFailed = false;
  if (needs) {
    void acquireMediaObserver(OBSERVER_OWNER).then((res) => {
      if (cause === "change") logDiag("cloud", "nest auto-capture observer acquired");
      // Desktop shells have no gallery observer ("unavailable") — nothing to
      // say there. Only known codes pass; a native message stays out of the log.
      if (res.ok || res.error === "unavailable") { observerFailLogged = null; return; }
      if (observerHeld) observerFailed = true;
      const why = res.error === "no_media_permission" ? res.error : "enable_failed";
      // 3435b: the retry on every change stays (3384e), the line is said once
      // per reason — #62 carried it 184 times, every few minutes, all alike.
      if (observerFailLogged === why) return;
      observerFailLogged = why;
      logDiag("cloud", `nest auto-capture observer not running (${why})`);
    });
  } else {
    void releaseMediaObserver(OBSERVER_OWNER);
    observerFailLogged = null;
    if (cause === "change") logDiag("cloud", "nest auto-capture observer released");
  }
}

/**
 * Auto-Aufnahme für einen Bereich EINSCHALTEN — mit der Galerie-Frage davor
 * (945a). Der Schalter geht sofort auf AN (das Ergebnis lässt auf sich warten,
 * und die Belegung des Beobachters soll schon stehen); sagt der Nutzer dann
 * Nein, wird er hier zurückgestellt. Bewusst NICHT in der Oberfläche: die kann
 * längst weg sein, wenn die Antwort kommt — der Schalter bliebe dann für immer
 * auf AN, ohne dass etwas passiert. Genau der Zustand, den 945 beschreibt.
 *
 * Ausschalten braucht nichts davon und läuft direkt über `setNestAutoCapture`.
 */
export async function enableNestAutoCapture(
  deviceId: string,
  area: NestCaptureArea,
  /** Nur als Test-Naht: produktiv immer die echte Frage. */
  ask: () => Promise<MediaPermissionOutcome> = ensureMediaPermission,
): Promise<MediaPermissionOutcome> {
  setNestAutoCapture(deviceId, area, true);
  // Dokumente haben keine Galerie-Quelle — dort gibt es nichts zu fragen.
  if (!nestCaptureUsesGallery(area)) return { granted: true, mode: null };
  const outcome = await ask();
  if (isMediaAccessDenied(outcome)) setNestAutoCapture(deviceId, area, false);
  return outcome;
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

  reconcileObserver("start");

  // 939: Was beim letzten Mal aufs WLAN gewartet hat, kommt gleich wieder dran.
  drainWaiting(deviceId);

  const unlistenBatch = addPhotoBatchListener((batch) => enqueue(batch.items));
  const onSettingsChange = () => reconcileObserver("change");
  window.addEventListener(NEST_CAPTURE_CHANGED_EVENT, onSettingsChange);
  // 939: Wieder im WLAN (oder „Auch im Mobilfunk hochladen" eingeschaltet) →
  // sofort weitermachen, statt bis zum nächsten App-Start zu warten.
  const offPolicy = subscribeAutoUploadPolicy(() => {
    if (!shouldDeferAutoUpload()) drainWaiting(deviceId);
  });

  cleanupFn = () => {
    unlistenBatch();
    window.removeEventListener(NEST_CAPTURE_CHANGED_EVENT, onSettingsChange);
    offPolicy();
    void releaseMediaObserver(OBSERVER_OWNER);
    observerHeld = false;
    observerFailed = false;
    activeDeviceId = null;
    queue.length = 0;
  };
  return cleanupFn;
}
