import { localKey } from "@/app/lib/local-store";
import { houseAct, houseAsk, houseText, houseValue } from "@/app/lib/core/house-core";

// Aufgabe 1172a: Custom Emojis pro Raum — Speicher + Helpers.
//
// Pro Raum kann eine Liste eigener Emojis (Vereinslogo, Klassenmaskottchen,
// Insider-Bilder) hochgeladen werden. Die Datei wird clientseitig auf max
// 128x128 px verkleinert und als Base64-DataURL im localStorage abgelegt.
// Im Chat ersetzt der Parser `:shortcode:` durch das Bild.
//
// 3901b: the store and the reader of an incoming list run in the core
// (`core/src/cards/house/emojis.rs`, start module); the functions below are
// adapters. The change event, the picture's shrinking (canvas) and the chat's
// shortcode parser stay here. Since 5202at the limits and the checks of a
// typed shortcode and a picked file's type are the core's too.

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

/** The chat's shortcode parser (stays here): `:<1–32 letters, digits, _>:`. */
export const EMOJI_RENDER_PATTERN = /:([a-zA-Z0-9_]{1,32}):/g;

/**
 * 5202at: the limits the forms and the picture's shrinking read — the
 * shortcode's length, the raw upload (256 KB), the picture's longer edge
 * (128 px), the picker's types, an incoming data URL's length (239c), the
 * count and the total text of a house's list. They are the core's
 * (`core/src/cards/house/emojis.rs`); asked once, they do not change.
 */
export interface EmojiLimits {
  shortcodeMax: number;
  maxBytes: number;
  maxDim: number;
  accept: string;
  dataUrlMaxChars: number;
  perSpace: number;
  totalChars: number;
}

let limits: EmojiLimits | undefined;

export function emojiLimits(): EmojiLimits {
  return (limits ??= houseValue<EmojiLimits>(houseAsk<string>("emojis", { q: "limits" })));
}

/** 5202at: is this a shortcode a house emoji may carry (1–32 letters, digits, `_`)? */
export function emojiShortcodeOk(shortcode: unknown): boolean {
  return houseAsk<boolean>("emojis", { q: "shortcodeOk", sc: houseText(shortcode) });
}

/** 5202at: does a picked file of this type make a picture (PNG or WEBP)? */
export function emojiFileTypeOk(type: string): boolean {
  return houseAsk<boolean>("emojis", { q: "fileType", type: houseText(type) });
}

/** Type of a PNG/WEBP base64 data URL, or null when it is anything else. */
export function emojiDataUrlMime(dataUrl: string): "image/png" | "image/webp" | null {
  return houseAsk<"image/png" | "image/webp" | null>("emojis", { q: "mime", url: houseText(dataUrl) ?? "null" });
}

// 239c: Empfangenen Emoji-Sync härten — analog zu sanitizeAppearance (194b).
// Der Sync-Sender ist jedes Mitglied; ohne diese Prüfung könnte ein
// manipuliertes Mitglied mit hochgesetzter Version beliebig große/viele Bilder
// in den localStorage aller Mitglieder schreiben (Speicher-Flutung). Wir
// nehmen nur wohlgeformte Einträge an: gültiger Shortcode, imageData als
// begrenzte PNG/WEBP-base64-data:-URL. The type is taken FROM the data URL:
// older clients stored mime "image/webp" for a PNG that Safari/WebKit encoded
// instead (no WEBP encoder), and those entries must survive, not be dropped.
// Doppelte Shortcodes werden verworfen (erster gewinnt), die Liste auf
// die Anzahl und die Gesamtlänge des Kerns ({@link emojiLimits}) gekappt.
export function sanitizeCustomEmojis(raw: unknown, spaceId: string): SpaceCustomEmoji[] {
  return houseValue(houseAsk("emojis", { q: "sanitize", raw: houseText(raw), spaceId: houseText(spaceId) ?? "null" }));
}

/** A write's answer: whether it landed, and whether it ran (then the change event). */
function written(r: { ok: boolean; told: boolean }): boolean {
  if (r.told) dispatchChanged();
  return r.ok;
}

export function loadCustomEmojis(spaceId: string): SpaceCustomEmoji[] {
  const answer = houseAsk<string | null>("emojis", { q: "list", id: spaceId });
  // `null`: the id names a member of `Object.prototype` — read as it was.
  return answer === null ? ({} as Record<string, SpaceCustomEmoji[]>)[spaceId] : JSON.parse(answer);
}

export function addCustomEmoji(emoji: SpaceCustomEmoji): boolean {
  // Nicht abgelegt ⇒ nicht angelegt (1409g): sonst zeigt der Raum ein Zeichen,
  // das nach dem naechsten Start weg ist — und der Aufrufer faechert es.
  return written(houseAct("emojis", { op: "add", emoji: houseText(emoji) ?? "null" }));
}

export function deleteCustomEmoji(spaceId: string, emojiId: string): boolean {
  return written(houseAct("emojis", { op: "delete", spaceId, emojiId: houseText(emojiId) }));
}

/**
 * Komplette Liste eines Raums ersetzen — wird vom Sync und vom Räumen genutzt.
 * Eine leere Liste nimmt den Eintrag des Hauses ganz weg (3606): sonst blieb
 * nach jedem geschlossenen Haus ein `"<id>":[]` für immer liegen.
 */
export function replaceCustomEmojis(spaceId: string, list: SpaceCustomEmoji[]): boolean {
  return written(houseAct("emojis", { op: "replace", spaceId, list: JSON.stringify(list) }));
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
 * Bild laden, ggf. auf die Kante des Kerns ({@link emojiLimits}) verkleinern (proportional, längere Kante
 * bestimmt den Faktor) und als dataURL zurückgeben. Output-Format = Input-Mime,
 * solange es PNG/WEBP ist; sonst PNG. Quality 0.92 (WEBP).
 */
export async function resizeEmojiImage(file: File): Promise<{ dataUrl: string; mime: string } | null> {
  if (!emojiFileTypeOk(file.type)) return null;
  const maxDim = emojiLimits().maxDim;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("image_load_failed"));
      i.src = url;
    });
    const longest = Math.max(img.width, img.height);
    const scale = longest > maxDim ? maxDim / longest : 1;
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
    // A browser without WEBP encoding silently returns PNG — record the type
    // the data URL really has, or the receiver's sanitize drops the emoji.
    const realMime = emojiDataUrlMime(dataUrl);
    if (!realMime) return null;
    return { dataUrl, mime: realMime };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
