// Aufgabe 1172a: Custom Emojis pro Raum — Speicher + Helpers.
//
// Pro Raum kann eine Liste eigener Emojis (Vereinslogo, Klassenmaskottchen,
// Insider-Bilder) hochgeladen werden. Die Datei wird clientseitig auf max
// 128x128 px verkleinert und als Base64-DataURL im localStorage abgelegt.
// Im Chat ersetzt der Parser `:shortcode:` durch das Bild.

export interface SpaceCustomEmoji {
  /** Stabile interne ID — entkoppelt vom Shortcode, damit Umbenennen möglich bleibt. */
  id: string;
  spaceId: string;
  /** Eindeutig im Raum, alphanumerisch + Unterstrich, max 32 Zeichen. */
  shortcode: string;
  /** Base64 dataURL der bereits verkleinerten Bilddatei. */
  imageData: string;
  /** image/png oder image/webp. */
  mime: string;
  createdAt: string;
  /** aregolandId des Mitglieds, das das Emoji hochgeladen hat. */
  createdBy?: string;
}

const STORAGE_KEY = "aregoland_space_custom_emojis";
const CHANGED_EVENT = "aregoland:space-custom-emojis-changed";

export const EMOJI_SHORTCODE_PATTERN = /^[a-zA-Z0-9_]{1,32}$/;
export const EMOJI_RENDER_PATTERN = /:([a-zA-Z0-9_]{1,32}):/g;
export const EMOJI_MAX_BYTES = 256 * 1024; // 256 KB Roh-Upload
export const EMOJI_MAX_DIM = 128;          // 128x128 px nach Resize
export const EMOJI_ACCEPT = "image/png,image/webp";

type Storage = Record<string, SpaceCustomEmoji[]>;

function readAll(): Storage {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Storage;
  } catch {
    return {};
  }
}

function writeAll(all: Storage) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    dispatchChanged();
  } catch {
    /* Quota überschritten o.ä. — ignorieren, Aufrufer prüft Rückgabe. */
  }
}

export function loadCustomEmojis(spaceId: string): SpaceCustomEmoji[] {
  return readAll()[spaceId] ?? [];
}

/** Findet ein Emoji per Shortcode in einer vorher geladenen Liste. */
export function findEmojiByShortcode(
  list: SpaceCustomEmoji[],
  shortcode: string,
): SpaceCustomEmoji | undefined {
  return list.find(e => e.shortcode === shortcode);
}

export function addCustomEmoji(emoji: SpaceCustomEmoji): boolean {
  if (!EMOJI_SHORTCODE_PATTERN.test(emoji.shortcode)) return false;
  const all = readAll();
  const list = all[emoji.spaceId] ?? [];
  if (list.some(e => e.shortcode === emoji.shortcode)) return false;
  list.push(emoji);
  all[emoji.spaceId] = list;
  writeAll(all);
  return true;
}

export function deleteCustomEmoji(spaceId: string, emojiId: string): void {
  const all = readAll();
  const list = all[spaceId] ?? [];
  all[spaceId] = list.filter(e => e.id !== emojiId);
  writeAll(all);
}

/** Komplette Liste eines Raums ersetzen — wird vom Sync genutzt. */
export function replaceCustomEmojis(spaceId: string, list: SpaceCustomEmoji[]): void {
  const all = readAll();
  all[spaceId] = list.map(e => ({ ...e, spaceId }));
  writeAll(all);
}

export function dispatchChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CHANGED_EVENT));
}

export function subscribeCustomEmojisChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => handler();
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) handler();
  };
  window.addEventListener(CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Bild laden, ggf. auf EMOJI_MAX_DIM verkleinern (proportional, längere Kante
 * bestimmt den Faktor) und als dataURL zurückgeben. Output-Format = Input-Mime,
 * solange es PNG/WEBP ist; sonst PNG. Quality 0.92 (WEBP).
 */
export async function resizeEmojiImage(file: File): Promise<{ dataUrl: string; mime: string } | null> {
  if (!/^image\/(png|webp)$/.test(file.type)) return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("image_load_failed"));
      i.src = url;
    });
    const longest = Math.max(img.width, img.height);
    const scale = longest > EMOJI_MAX_DIM ? EMOJI_MAX_DIM / longest : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const outMime = file.type === "image/webp" ? "image/webp" : "image/png";
    const dataUrl = canvas.toDataURL(outMime, 0.92);
    return { dataUrl, mime: outMime };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
