/**
 * Spiegelbild-Vorschau (Aufgabe 851, Stufe 2 „Behalten je Gerät") — erzeugt aus
 * einem großen Medium (Foto/Video) eine kleine, verkleinerte Vorschau: das
 * „Spiegelbild". Auf Geräten, die nur die Vorschau halten (statt des Originals),
 * bleibt dieses Spiegelbild lokal; das Volloriginal wird bei Bedarf von einem
 * erreichbaren Behalten-Gerät geladen (Rückholweg, siehe `10 Cloud Module.md`
 * 10.14). GETEILT von allen Medien-Bereichen (Wolke, Nest, Chat, Tagebuch) —
 * EINE Erzeugung, kein Nachbau je Bereich.
 *
 * Dieses Modul macht NUR Erzeugung + Klassifizierung. Das Speichern, Anzeigen
 * und Zurückholen des Originals liegt bei den Bereichen. Baut auf demselben
 * Canvas-Verkleinern wie `compressPhotoToDataUrl` (`moments.ts`) auf, nur mit
 * kleiner Kante und einem Standbild-Weg für Videos.
 */

import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/**
 * 4933c: welche Medien ein Spiegelbild bekommen und seine Zahlen entscheidet
 * der Kern (Card App, Teil `tappreview`, `core/src/cards/app/tap_preview.rs`):
 * der Weg je MIME-Typ, die Schwelle (512 KB), die längste Kante (320) und die
 * JPEG-Qualität (0.6). Hier bleibt nur das Zeichnen (Canvas, Video-Standbild)
 * und das Entpacken der DataURL.
 */
function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { tappreview: { q, a: JSON.stringify(a) } });
}

/** Die Zahlen der Vorschau: längste Kante, JPEG-Qualität, Mindestgröße des Originals. */
export function previewNumbers(): { maxEdge: number; quality: number; minOriginalBytes: number } {
  return ask("numbers", {});
}

export type PreviewKind = "image" | "video";

/**
 * Welchen Vorschau-Weg braucht dieser MIME-Typ? `null` = nicht vorschaubar
 * (z.B. Dokument) → das Medium bleibt unverändert, keine Vorschau-Reduktion.
 */
export function previewKindForMime(mime: string): PreviewKind | null {
  return ask<PreviewKind | null>("previewKind", { mime: mime || null });
}

/**
 * Soll aus diesem Medium überhaupt ein Spiegelbild werden? Nur Foto/Video UND
 * nur wenn das Original groß genug ist, dass sich das Vorhalten der Vorschau
 * statt des Originals lohnt.
 */
export function shouldMakePreview(mime: string, sizeBytes: number): boolean {
  return ask<boolean>("shouldPreview", { mime: mime || null, size: String(sizeBytes) });
}

function canRenderPreview(): boolean {
  return typeof document !== "undefined" && typeof createImageBitmap === "function";
}

/** Verkleinert ein Bild-Blob auf ein kleines JPEG-Spiegelbild (DataURL). */
export async function makeImagePreview(blob: Blob, maxEdge = previewNumbers().maxEdge): Promise<string> {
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
    return canvas.toDataURL("image/jpeg", previewNumbers().quality);
  } finally {
    bitmap.close();
  }
}

/**
 * Greift ein frühes Standbild aus einem Video-Blob und macht daraus ein kleines
 * JPEG-Spiegelbild (DataURL). Lädt das Video nur so weit wie nötig, räumt die
 * Object-URL wieder ab. Rein im Browser/der Hülle nutzbar (Video-Element).
 */
export async function makeVideoPreview(blob: Blob, maxEdge = previewNumbers().maxEdge): Promise<string> {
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
    return canvas.toDataURL("image/jpeg", previewNumbers().quality);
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
export async function makePreview(blob: Blob, mime: string, maxEdge = previewNumbers().maxEdge): Promise<string | null> {
  const kind = previewKindForMime(mime);
  if (kind === "image") return makeImagePreview(blob, maxEdge);
  if (kind === "video") return makeVideoPreview(blob, maxEdge);
  return null;
}

/**
 * Zerlegt eine DataURL in MIME, rohe Bytes (als Blob) und Größe — `null`, wenn
 * es keine DataURL ist. Chat und Tagebuch legen ihre Medien als DataURL ab
 * (`data:<mime>;base64,…`); von dort führt kein Weg zu `makePreview`/
 * `shouldMakePreview` ohne diese Rückwandlung, denn beide brauchen MIME + Bytes.
 *
 * Die Größe ist die der ENTPACKTEN Bytes (nicht der Base64-Text): nur so passt
 * sie zur Schwelle von `shouldMakePreview` (echte Medien-Größe, nicht der ~⅓-Aufschlag
 * der Base64-Kodierung).
 */
export function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: string; sizeBytes: number } | null {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  const isBase64 = !!match[2];
  try {
    // Explizit ArrayBuffer-gestützt (nicht SharedArrayBuffer) — der Blob-
    // Konstruktor verlangt das im strengen TS-Modus. Der Base64-Weg (der
    // Normalfall echter Medien) legt direkt sauber an, ohne Kopie.
    let bytes: Uint8Array<ArrayBuffer>;
    if (isBase64) {
      const raw = atob(match[3]);
      bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    } else {
      bytes = new Uint8Array(new TextEncoder().encode(decodeURIComponent(match[3])));
    }
    return { blob: new Blob([bytes], { type: mime }), mime, sizeBytes: bytes.byteLength };
  } catch {
    return null;
  }
}

/**
 * Spiegelbild direkt aus einer DataURL — die Form, in der Chat und Tagebuch ihre
 * Medien halten. `null`, wenn es keine DataURL ist, der Typ keine Vorschau kennt
 * (Dokument/Sprachnotiz) oder das Original zu klein ist, als dass sich ein
 * Spiegelbild lohnte ({@link shouldMakePreview}). Fängt Erzeugungs-Fehler ab und
 * gibt dann `null` zurück: kein Spiegelbild ist besser als ein kaputtes.
 */
export async function makePreviewFromDataUrl(dataUrl: string): Promise<string | null> {
  const parsed = dataUrlToBlob(dataUrl);
  if (!parsed) return null;
  if (!shouldMakePreview(parsed.mime, parsed.sizeBytes)) return null;
  try {
    return await makePreview(parsed.blob, parsed.mime);
  } catch {
    return null;
  }
}
