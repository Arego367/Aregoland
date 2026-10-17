/**
 * Eigener QR-Code-Leser, Teil 3: Kamera (Aufgabe 992b)
 *
 * Hält das Kamerabild und gibt es Bild für Bild an die Erkennung
 * (`qr-detect.ts` → `qr-decode.ts`). Ersetzt zusammen mit den beiden die frühere
 * Fremd-Bibliothek `html5-qrcode`.
 *
 * Das Kamerabild selbst holt die Plattform: `getUserMedia` liefert den Strom,
 * ein `<video>` spielt ihn ab, ein Canvas zieht die Einzelbilder heraus. Das ist
 * Browser-Technik, kein Fremd-Code.
 *
 * Die Namen nach außen (`getCameras`, `start`, `stop`, `clear`) sind bewusst
 * dieselben wie vorher — so mussten die sechs aufrufenden Stellen nur ihren
 * Import ändern und nicht ihre Ablauf-Logik.
 *
 * Barrierefreiheit: Das `<video>` ist reine Anzeige (`aria-hidden`) — bedienbar
 * ist der umgebende Knopf im jeweiligen Bildschirm, und es gibt überall einen
 * Tipp-Weg als Alternative zum Scannen. Kein Blinken, keine Bewegung von uns.
 */

import { decodeQrFromImage } from "./qr-decode";

export type CameraDevice = { id: string; label: string };

export type QrScannerConfig = {
  /** Bilder pro Sekunde, die geprüft werden (Voreinstellung 10). */
  fps?: number;
  /**
   * Nur der alten Schnittstelle wegen entgegengenommen — wir zeichnen keinen
   * Such-Rahmen und tasten immer das ganze sichtbare Quadrat ab (siehe
   * `grabAndDecode`).
   */
  qrbox?: { width: number; height: number } | number;
};

export type CameraSelector = { facingMode?: string } | { deviceId?: { exact: string } } | string;

/** Größte Kante, auf die ein Kamerabild vor der Erkennung verkleinert wird. */
const MAX_ANALYSIS_EDGE = 640;

/**
 * Kameras auflisten. Fragt vorher um Erlaubnis, weil Browser die Namen der
 * Kameras sonst leer lassen — und ohne Erlaubnis gäbe es ohnehin kein Bild.
 */
export async function getCameras(): Promise<CameraDevice[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Kein Kamera-Zugriff in dieser Umgebung");
  }
  let probe: MediaStream | null = null;
  try {
    probe = await navigator.mediaDevices.getUserMedia({ video: true });
  } catch {
    // Abgelehnt oder keine Kamera — die Aufzählung unten liefert dann nichts
    // Brauchbares, und der Aufrufer zeigt seinen „keine Kamera"-Hinweis.
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "videoinput")
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Kamera ${i + 1}` }));
  } finally {
    probe?.getTracks().forEach((t) => t.stop());
  }
}

/**
 * Kamera-Scanner an einem Container-Element (per Element-Kennung, wie zuvor).
 *
 * Ein Durchgang: Bild vom `<video>` auf ein Canvas zeichnen (nur der mittige
 * Such-Ausschnitt, verkleinert), Bildpunkte auslesen, erkennen. Klappt es,
 * meldet sich der `onDecoded`-Rückruf; sonst kommt der nächste Rahmen. Ein
 * Fehlschlag kostet nichts — deswegen wird nichts hochgerechnet oder gemittelt.
 */
/** What reads one frame (RGBA): the QR reader by default, the barcode reader for cards (597bf). */
export type FrameDecoder<T> = (data: Uint8ClampedArray, width: number, height: number) => T | null;

export class QrCameraScanner<T = string> {
  private readonly containerId: string;
  private readonly decodeFrame: FrameDecoder<T>;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(containerId: string, decodeFrame?: FrameDecoder<T>) {
    this.containerId = containerId;
    this.decodeFrame = decodeFrame ?? ((data, width, height) => decodeQrFromImage(data, width, height) as T | null);
  }

  /** Läuft der Scanner gerade? */
  get isScanning(): boolean {
    return this.running;
  }

  /**
   * Kamera öffnen und loslegen.
   *
   * @param camera `{ facingMode: "environment" }` (Rückkamera) oder eine Geräte-Kennung
   * @param config Bildrate und Such-Fenster
   * @param onDecoded wird mit dem gelesenen Text aufgerufen
   * @param onError optionaler Rückruf je erfolglosem Bild (bewusst still gehalten)
   */
  async start(
    camera: CameraSelector,
    config: QrScannerConfig,
    onDecoded: (result: T) => void,
    onError?: (message: string) => void,
  ): Promise<void> {
    if (this.running) return;
    const container = document.getElementById(this.containerId);
    if (!container) throw new Error(`Scan-Bereich "${this.containerId}" nicht gefunden`);
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Kein Kamera-Zugriff in dieser Umgebung");

    const constraints: MediaStreamConstraints = { video: this.toVideoConstraints(camera), audio: false };
    this.stream = await navigator.mediaDevices.getUserMedia(constraints);

    const video = document.createElement("video");
    video.setAttribute("playsinline", "true"); // iOS: nicht in den Vollbild-Player springen
    video.muted = true;
    video.autoplay = true;
    video.style.width = "100%";
    video.style.height = "100%";
    video.style.objectFit = "cover";
    video.style.display = "block";
    video.setAttribute("aria-hidden", "true"); // reine Anzeige, kein Bedienelement
    video.srcObject = this.stream;
    container.appendChild(video);
    this.video = video;

    try {
      await video.play();
      await this.waitForFirstFrame(video);
    } catch (err) {
      await this.stop();
      throw err;
    }

    this.canvas = document.createElement("canvas");
    this.running = true;

    const fps = Math.max(1, Math.min(30, config.fps ?? 10));
    this.timer = setInterval(() => {
      if (!this.running) return;
      let found: T | null = null;
      try {
        found = this.grabAndDecode(config.qrbox);
      } catch (err) {
        onError?.(err instanceof Error ? err.message : String(err));
        return;
      }
      if (found !== null) onDecoded(found);
      else onError?.("Kein Code im Bild");
    }, Math.round(1000 / fps));
  }

  /** Kamera schließen und alles abräumen. Mehrfach aufrufbar. */
  async stop(): Promise<void> {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
      this.video = null;
    }
    this.canvas = null;
  }

  /** Reste im Container entfernen (Gegenstück zum früheren `clear`). */
  clear(): void {
    const container = document.getElementById(this.containerId);
    if (container) container.replaceChildren();
  }

  // ── innere Mechanik ───────────────────────────────────────────────────────

  private toVideoConstraints(camera: CameraSelector): MediaTrackConstraints {
    const base: MediaTrackConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
    };
    if (typeof camera === "string") return { ...base, deviceId: { exact: camera } };
    if ("deviceId" in camera && camera.deviceId) return { ...base, deviceId: camera.deviceId };
    return { ...base, facingMode: ("facingMode" in camera && camera.facingMode) || "environment" };
  }

  /** Warten, bis das Bild wirklich Maße hat — vorher ist nichts abzugreifen. */
  private waitForFirstFrame(video: HTMLVideoElement): Promise<void> {
    if (video.videoWidth > 0 && video.videoHeight > 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        video.removeEventListener("loadedmetadata", done);
        reject(new Error("Kamerabild kam nicht"));
      }, 8000);
      const done = () => {
        clearTimeout(timeout);
        video.removeEventListener("loadedmetadata", done);
        resolve();
      };
      video.addEventListener("loadedmetadata", done);
    });
  }

  /**
   * Ein Bild abgreifen und erkennen.
   *
   * Gelesen wird GENAU der Ausschnitt, den der Nutzer sieht: die Kamera-Fläche
   * ist überall quadratisch mit `object-fit: cover`, also zeigt sie das mittige
   * Quadrat des Kamerabildes. Wer weniger abtastet, verlangt vom Nutzer, den
   * Code in einen Bereich zu halten, den er gar nicht sieht — wir zeichnen
   * keinen Such-Rahmen ein.
   *
   * `config.qrbox` wird darum nur der alten Schnittstelle wegen entgegen-
   * genommen und NICHT als Zuschnitt benutzt. Verkleinert wird stattdessen auf
   * höchstens 640 Bildpunkte Kantenlänge — mehr bringt der Erkennung nichts und
   * kostet nur Zeit im selben Faden wie die Oberfläche.
   */
  private grabAndDecode(_qrbox: QrScannerConfig["qrbox"]): T | null {
    const video = this.video;
    const canvas = this.canvas;
    if (!video || !canvas) return null;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw === 0 || vh === 0) return null;

    const side = Math.min(vw, vh);
    const sx = Math.floor((vw - side) / 2);
    const sy = Math.floor((vh - side) / 2);

    const target = Math.min(side, MAX_ANALYSIS_EDGE);
    if (canvas.width !== target || canvas.height !== target) {
      canvas.width = target;
      canvas.height = target;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, sx, sy, side, side, 0, 0, target, target);
    const frame = ctx.getImageData(0, 0, target, target);
    return this.decodeFrame(frame.data, frame.width, frame.height);
  }
}
