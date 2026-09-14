import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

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
  /** deviceId des Mitglieds, das das Emoji hochgeladen hat. */
  createdBy?: string;
}

const STORAGE_KEY = localKey("aregoland_space_custom_emojis", {
  travels: "space",
  how: "Eigene Emojis des Hauses reisen als verschlüsseltes Bündel im Haus-Abgleich.",
});
const CHANGED_EVENT = "aregoland:space-custom-emojis-changed";

export const EMOJI_SHORTCODE_PATTERN = /^[a-zA-Z0-9_]{1,32}$/;
export const EMOJI_RENDER_PATTERN = /:([a-zA-Z0-9_]{1,32}):/g;
export const EMOJI_MAX_BYTES = 256 * 1024; // 256 KB Roh-Upload
export const EMOJI_MAX_DIM = 128;          // 128x128 px nach Resize
export const EMOJI_ACCEPT = "image/png,image/webp";

// 239c: Obergrenze für die dataURL-Länge eines eingehenden Emojis. Ein auf
// EMOJI_MAX_DIM (128px) verkleinertes PNG/WEBP liegt klar darunter; großzügig
// bemessen analog zu APPEARANCE_IMAGE_MAX_CHARS (dort 512 KB für 256px).
export const EMOJI_DATAURL_MAX_CHARS = 256 * 1024;
// 239c: Maximale Anzahl Emojis pro Raum, die aus einem fremden Sync übernommen
// wird — verhindert, dass ein manipuliertes Mitglied beliebig viele Bilder in
// den Speicher der anderen flutet.
export const MAX_CUSTOM_EMOJIS_PER_SPACE = 200;

// 239c: Empfangenen Emoji-Sync härten — analog zu sanitizeAppearance (194b).
// Der Sync-Sender ist jedes Mitglied; ohne diese Prüfung könnte ein
// manipuliertes Mitglied mit hochgesetzter Version beliebig große/viele Bilder
// in den localStorage aller Mitglieder schreiben (Speicher-Flutung). Wir
// nehmen nur wohlgeformte Einträge an: gültiger Shortcode, Mime png/webp,
// imageData als begrenzte data:-URL. Doppelte Shortcodes werden verworfen
// (erster gewinnt), die Liste auf MAX_CUSTOM_EMOJIS_PER_SPACE gekappt.
export function sanitizeCustomEmojis(raw: unknown, spaceId: string): SpaceCustomEmoji[] {
  if (!Array.isArray(raw)) return [];
  const out: SpaceCustomEmoji[] = [];
  const seenShortcodes = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_CUSTOM_EMOJIS_PER_SPACE) break;
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const shortcode = typeof e.shortcode === "string" ? e.shortcode : "";
    if (!EMOJI_SHORTCODE_PATTERN.test(shortcode)) continue;
    if (seenShortcodes.has(shortcode)) continue;
    const mime = typeof e.mime === "string" ? e.mime : "";
    if (mime !== "image/png" && mime !== "image/webp") continue;
    const imageData = typeof e.imageData === "string" ? e.imageData : "";
    if (!imageData.startsWith("data:image/")) continue;
    if (imageData.length > EMOJI_DATAURL_MAX_CHARS) continue;
    const id = typeof e.id === "string" && e.id ? e.id : "";
    if (!id) continue;
    seenShortcodes.add(shortcode);
    out.push({
      id,
      spaceId,
      shortcode,
      imageData,
      mime,
      createdAt: typeof e.createdAt === "string" && e.createdAt ? e.createdAt : new Date().toISOString(),
      createdBy: typeof e.createdBy === "string" && e.createdBy ? e.createdBy : undefined,
    });
  }
  return out;
}

type Storage = Record<string, SpaceCustomEmoji[]>;

function readAll(): Storage {
  try {
    // Ueber `readLocal` (1409n) — eine Sicht auf den Bestand, nicht zwei.
    return JSON.parse(readLocal(STORAGE_KEY) ?? "{}") as Storage;
  } catch {
    return {};
  }
}

/**
 * Ablegen — `false` heisst, die Liste liegt NICHT so da (1409g).
 *
 * Das `try` von frueher ist weg: `writeLocal` wirft seit 1445 nicht mehr, es
 * MELDET. Sein Kommentar sagte „Aufrufer prueft Rueckgabe" — es gab keine.
 */
function writeAll(all: Storage): boolean {
  const written = writeLocal(STORAGE_KEY, JSON.stringify(all));
  dispatchChanged();
  return written;
}

export function loadCustomEmojis(spaceId: string): SpaceCustomEmoji[] {
  return readAll()[spaceId] ?? [];
}

export function addCustomEmoji(emoji: SpaceCustomEmoji): boolean {
  if (!EMOJI_SHORTCODE_PATTERN.test(emoji.shortcode)) return false;
  const all = readAll();
  const list = all[emoji.spaceId] ?? [];
  if (list.some(e => e.shortcode === emoji.shortcode)) return false;
  list.push(emoji);
  all[emoji.spaceId] = list;
  // Nicht abgelegt ⇒ nicht angelegt (1409g): sonst zeigt der Raum ein Zeichen,
  // das nach dem naechsten Start weg ist — und der Aufrufer faechert es.
  return writeAll(all);
}

export function deleteCustomEmoji(spaceId: string, emojiId: string): boolean {
  const all = readAll();
  const list = all[spaceId] ?? [];
  all[spaceId] = list.filter(e => e.id !== emojiId);
  return writeAll(all);
}

/** Komplette Liste eines Raums ersetzen — wird vom Sync genutzt. */
export function replaceCustomEmojis(spaceId: string, list: SpaceCustomEmoji[]): boolean {
  const all = readAll();
  all[spaceId] = list.map(e => ({ ...e, spaceId }));
  return writeAll(all);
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
