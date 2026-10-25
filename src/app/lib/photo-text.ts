/**
 * „Text aus einem Foto lesen" — the one building block that reads printed or
 * handwritten text out of a picture (0 App Module.md 0.1.114). Kochen's
 * „Von einem Foto" is its first user; anything else that needs text from a
 * photo (a receipt, a card, a note) takes THIS module, not a second library.
 *
 * On the device only. The engine is Tesseract.js (Apache-2.0) with the German
 * language data, both served from our own origin under `/ocr/` (vite.config.ts,
 * `fotoTextDateienPlugin`) — never from the library's default CDN — and loaded
 * only when a photo is actually read. Nothing of the photo and nothing of the
 * text leaves the device; the language data is not cached anywhere of its own
 * (`cacheMethod: "none"`), the browser's HTTP cache serves the second read.
 *
 * Interface: image in → text and per-word confidence out. What the text means
 * is the caller's business.
 */

export interface PhotoTextWord {
  text: string;
  /** 0–100 as the engine reports it. */
  confidence: number;
}

export interface PhotoTextLine {
  text: string;
  confidence: number;
  words: PhotoTextWord[];
}

export interface PhotoTextResult {
  /** The whole text, lines separated by "\n". */
  text: string;
  lines: PhotoTextLine[];
}

export interface PhotoTextOptions {
  /** 0..1 while the engine loads and reads. */
  onProgress?: (share: number) => void;
}

/** Below this a word counts as uncertain — the caller marks it for a check. */
export const PHOTO_TEXT_UNCERTAIN = 70;

/** Where the engine's files lie — our own origin, also inside the native apps' bundle. */
function ocrBase(): string {
  return new URL("/ocr/", window.location.href).toString();
}

const SIMD_PROBE = new Uint8Array([
  // A tiny module that uses SIMD (i32x4.splat + i8x16.popcnt) — the probe wasm-feature-detect uses.
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

/**
 * Can this device run the engine? `unsupported` = no Web Workers or no
 * WebAssembly SIMD; `blocked` = the page's security policy forbids compiling
 * WebAssembly (an installed app shell from before `'wasm-unsafe-eval'` was in
 * its policy) — the engine would hang in its worker, so it is not started.
 */
export async function photoTextAvailability(): Promise<"ok" | "unsupported" | "blocked"> {
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") return "unsupported";
  try {
    if (!WebAssembly.validate(SIMD_PROBE)) return "unsupported";
  } catch {
    return "unsupported";
  }
  try {
    // The worker inherits the page's policy: if compiling is refused here, it is refused there.
    await WebAssembly.compile(SIMD_PROBE);
    return "ok";
  } catch {
    return "blocked";
  }
}

/** Does this device have what the engine needs (Web Workers, WebAssembly SIMD, allowed to compile)? */
export async function canReadPhotoText(): Promise<boolean> {
  return (await photoTextAvailability()) === "ok";
}

/**
 * Read the text in a picture. Rejects when the device cannot run the engine or
 * the picture cannot be read; an empty `text` means nothing was found.
 */
export async function readPhotoText(image: Blob, opts: PhotoTextOptions = {}): Promise<PhotoTextResult> {
  const availability = await photoTextAvailability();
  if (availability !== "ok") throw new Error(availability === "blocked" ? "photo_text_blocked" : "photo_text_unsupported");
  const { createWorker } = await import("tesseract.js");
  const base = ocrBase();
  const worker = await createWorker("deu", 1, {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}tesseract-core-simd-lstm.wasm.js`,
    langPath: base.replace(/\/$/, ""),
    gzip: true,
    cacheMethod: "none",
    logger: (m: { progress?: number; status?: string }) => {
      if (typeof m.progress === "number" && /recogniz/i.test(m.status ?? "")) opts.onProgress?.(m.progress);
    },
  });
  try {
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
    const lines: PhotoTextLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          const words = line.words
            .map((w) => ({ text: w.text.trim(), confidence: Math.round(w.confidence) }))
            .filter((w) => w.text);
          const text = words.map((w) => w.text).join(" ");
          if (text) lines.push({ text, confidence: Math.round(line.confidence), words });
        }
      }
    }
    return { text: lines.map((l) => l.text).join("\n"), lines };
  } finally {
    void worker.terminate();
  }
}
