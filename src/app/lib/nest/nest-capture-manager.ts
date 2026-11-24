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
import { parkWaiting, takeWaiting } from "@/app/lib/media-capture-state";
import { cardsReady, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

const OBSERVER_OWNER = "nest-capture";
// 939 — Aufnahmen, die aufs WLAN warten, liegen auf der Platte (die neuesten
// 500): sonst wäre eine im Mobilfunk gemachte Aufnahme nach einem App-Neustart
// nie ins Nest gekommen. Seit 3835c ist die Liste die des Kerns
// (`media-capture-state.ts`, Karte 10).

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

/**
 * Das gerade zurückgestellte Element und den Rest der Schlange aufs WLAN warten
 * lassen. KEIN Fehler, kein Zähler: nichts gibt später auf, es ist nur noch
 * nicht dran.
 */
function parkQueue(deviceId: string, current: PhotoBackupItem): void {
  parkWaiting("nest", deviceId, [current, ...queue]);
  queue.length = 0;
}

/** Wartende Aufnahmen zurück in die Schlange (Start, WLAN wieder da). */
function drainWaiting(deviceId: string): void {
  const { items } = takeWaiting("nest", deviceId);
  if (items.length === 0) return;
  enqueue(items);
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
        // 5200z: the type is the core's (`captureMime`).
        const mime = JSON.parse(queryCard<string>(CoreCard.Cloud, { nestPieces: { q: "captureMime", mime: item.mimeType, family: item.family } })) as string;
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
  return queryCard<boolean>(CoreCard.Cloud, { nestPieces: { q: "holderElsewhere", endpoints: getNestByteTransport().getEndpoints().length, linked: loadOwnLinkedDeviceIds(), self: deviceId } });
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

  // 3835c: the switches and the waiting list are the core's (card 10, cards
  // module) — everything here runs once the module stands; a batch from the
  // gallery that comes earlier waits for it too.
  let live = true;
  const withCards = (fn: () => void) => {
    if (cardsReady()) { fn(); return; }
    void whenCards().then(() => { if (live && activeDeviceId === deviceId) fn(); });
  };

  withCards(() => {
    reconcileObserver("start");
    // 939: Was beim letzten Mal aufs WLAN gewartet hat, kommt gleich wieder dran.
    drainWaiting(deviceId);
  });

  const unlistenBatch = addPhotoBatchListener((batch) => withCards(() => enqueue(batch.items)));
  const onSettingsChange = () => withCards(() => reconcileObserver("change"));
  window.addEventListener(NEST_CAPTURE_CHANGED_EVENT, onSettingsChange);
  // 939: Wieder im WLAN (oder „Auch im Mobilfunk hochladen" eingeschaltet) →
  // sofort weitermachen, statt bis zum nächsten App-Start zu warten.
  const offPolicy = subscribeAutoUploadPolicy(() => {
    if (!shouldDeferAutoUpload()) withCards(() => drainWaiting(deviceId));
  });

  cleanupFn = () => {
    live = false;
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
