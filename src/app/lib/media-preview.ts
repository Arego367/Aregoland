/**
 * Spiegelbild-Vorschau (Aufgabe 851, Stufe 2 „Behalten je Gerät") — erzeugt aus
 * einem großen Medium (Foto/Video) eine kleine, verkleinerte Vorschau: das
 * „Spiegelbild". Auf Geräten, die nur die Vorschau halten (statt des Originals),
 * bleibt dieses Spiegelbild lokal; das Volloriginal wird bei Bedarf von einem
 * erreichbaren Behalten-Gerät geladen (Rückholweg, siehe `10 Wolke Modul.md`
 * 10.14). GETEILT von allen Medien-Bereichen (Wolke, Nest, Chat, Tagebuch) —
 * EINE Erzeugung, kein Nachbau je Bereich.
 *
 * Dieses Modul macht NUR Erzeugung + Klassifizierung. Das Speichern, Anzeigen
 * und Zurückholen des Originals liegt bei den Bereichen. Baut auf demselben
 * Canvas-Verkleinern wie `compressPhotoToDataUrl` (`moments.ts`) auf, nur mit
 * kleiner Kante und einem Standbild-Weg für Videos.
 */

/** Längste Kante der Vorschau — bewusst klein (Spiegelbild, kein Vollbild). */
export const PREVIEW_MAX_EDGE = 320;

/** JPEG-Qualität der Vorschau — niedrig, es ist nur ein Spiegelbild. */
export const PREVIEW_QUALITY = 0.6;

/**
 * Erst ab dieser Originalgröße lohnt eine Vorschau — darunter ist das Original
 * selbst schon klein genug, eine zweite Mini-Kopie spart nichts.
 */
export const PREVIEW_MIN_ORIGINAL_BYTES = 512 * 1024; // 512 KB

export type PreviewKind = "image" | "video";

/**
 * Welchen Vorschau-Weg braucht dieser MIME-Typ? `null` = nicht vorschaubar
 * (z.B. Dokument) → das Medium bleibt unverändert, keine Vorschau-Reduktion.
 */
export function previewKindForMime(mime: string): PreviewKind | null {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  return null;
}

/**
 * Soll aus diesem Medium überhaupt ein Spiegelbild werden? Nur Foto/Video UND
 * nur wenn das Original groß genug ist, dass sich das Vorhalten der Vorschau
 * statt des Originals lohnt.
 */
export function shouldMakePreview(mime: string, sizeBytes: number): boolean {
  return previewKindForMime(mime) !== null && sizeBytes >= PREVIEW_MIN_ORIGINAL_BYTES;
}

function canRenderPreview(): boolean {
  return typeof document !== "undefined" && typeof createImageBitmap === "function";
}

/** Verkleinert ein Bild-Blob auf ein kleines JPEG-Spiegelbild (DataURL). */
export async function makeImagePreview(blob: Blob, maxEdge = PREVIEW_MAX_EDGE): Promise<string> {
  if (!canRenderPreview()) throw new Error("preview_unavailable");
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", PREVIEW_QUALITY);
  } finally {
    bitmap.close();
  }
}

/**
 * Greift ein frühes Standbild aus einem Video-Blob und macht daraus ein kleines
 * JPEG-Spiegelbild (DataURL). Lädt das Video nur so weit wie nötig, räumt die
 * Object-URL wieder ab. Rein im Browser/der Hülle nutzbar (Video-Element).
 */
export async function makeVideoPreview(blob: Blob, maxEdge = PREVIEW_MAX_EDGE): Promise<string> {
  if (typeof document === "undefined") throw new Error("preview_unavailable");
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;
  const waitFor = (event: "loadedmetadata" | "seeked", ms: number): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`video_${event}_timeout`));
      }, ms);
      const onOk = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error("video_error"));
      };
      function cleanup() {
        clearTimeout(timer);
        video.removeEventListener(event, onOk);
        video.removeEventListener("error", onErr);
      }
      video.addEventListener(event, onOk, { once: true });
      video.addEventListener("error", onErr, { once: true });
    });
  try {
    await waitFor("loadedmetadata", 10_000);
    // Ein früher, aber nicht schwarzer Frame (Anfang eines Videos ist oft leer).
    const target = Math.min(Number.isFinite(video.duration) ? video.duration * 0.1 : 0, 1);
    const seeked = waitFor("seeked", 10_000);
    video.currentTime = target;
    await seeked;
    const vw = video.videoWidth || 1;
    const vh = video.videoHeight || 1;
    const scale = Math.min(1, maxEdge / Math.max(vw, vh));
    const w = Math.max(1, Math.round(vw * scale));
    const h = Math.max(1, Math.round(vh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", PREVIEW_QUALITY);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * Erzeugt das Spiegelbild passend zum MIME (Bild → verkleinern, Video →
 * Standbild). `null`, wenn der Typ keine Vorschau kennt (z.B. Dokument).
 */
export async function makePreview(blob: Blob, mime: string, maxEdge = PREVIEW_MAX_EDGE): Promise<string | null> {
  const kind = previewKindForMime(mime);
  if (kind === "image") return makeImagePreview(blob, maxEdge);
  if (kind === "video") return makeVideoPreview(blob, maxEdge);
  return null;
}
