// 725: Personalisierung der Startseiten-Kacheln — pro Nutzer und Kachel. Der
// Nutzer kann Farbe (Palette-Ton), Symbol (kuratiertes Icon-Set) und Name
// überschreiben oder ein eigenes Bild hochladen. Text/Ton/Icon liegen in der
// Kachel-Pref (localStorage, `dashboard-tiles.ts`); das Bild liegt — weil es
// groß werden kann — pro Kachel in IndexedDB.
import {
  Users, UsersRound, Calendar, LayoutGrid, HeartHandshake, Globe, Euro, Cloud,
  Home, Star, Heart, Bell, Camera, Music, Gamepad2, BookOpen, MessageCircle,
  Phone, Image as ImageIcon, Map, ShoppingBag, Gift, Sun, Moon, Smile, Compass,
  Palette, Rocket, type LucideIcon,
} from "lucide-react";
import type { DashboardTileId } from "./dashboard-tiles";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** Die 8 Palette-Töne aus theme.css (0.1.4). Gleiche Helligkeit, nur Farbton. */
export type IconTone = "amber" | "green" | "teal" | "cyan" | "blue" | "indigo" | "violet" | "pink";
export const TILE_TONES: IconTone[] = ["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"];

// Volle Literale, damit der Tailwind-Scanner die Klassen generiert.
export const TONE_SOLID: Record<IconTone, string> = {
  amber: "bg-icon-amber-solid",
  green: "bg-icon-green-solid",
  teal: "bg-icon-teal-solid",
  cyan: "bg-icon-cyan-solid",
  blue: "bg-icon-blue-solid",
  indigo: "bg-icon-indigo-solid",
  violet: "bg-icon-violet-solid",
  pink: "bg-icon-pink-solid",
};
export const TONE_RING: Record<IconTone, string> = {
  amber: "ring-icon-amber",
  green: "ring-icon-green",
  teal: "ring-icon-teal",
  cyan: "ring-icon-cyan",
  blue: "ring-icon-blue",
  indigo: "ring-icon-indigo",
  violet: "ring-icon-violet",
  pink: "ring-icon-pink",
};

/** Kuratiertes Icon-Set für das Symbol-Tauschen. Schlüssel wird gespeichert. */
export type TileIconKey =
  | "users" | "usersRound" | "calendar" | "layoutGrid" | "heartHandshake" | "globe"
  | "euro" | "cloud" | "home" | "star" | "heart" | "bell" | "camera" | "music"
  | "gamepad" | "book" | "message" | "phone" | "image" | "map" | "shoppingBag"
  | "gift" | "sun" | "moon" | "smile" | "compass" | "palette" | "rocket";

export const TILE_ICON_SET: Record<TileIconKey, LucideIcon> = {
  users: Users, usersRound: UsersRound, calendar: Calendar, layoutGrid: LayoutGrid,
  heartHandshake: HeartHandshake, globe: Globe, euro: Euro, cloud: Cloud, home: Home,
  star: Star, heart: Heart, bell: Bell, camera: Camera, music: Music, gamepad: Gamepad2,
  book: BookOpen, message: MessageCircle, phone: Phone, image: ImageIcon, map: Map,
  shoppingBag: ShoppingBag, gift: Gift, sun: Sun, moon: Moon, smile: Smile,
  compass: Compass, palette: Palette, rocket: Rocket,
};
export const TILE_ICON_KEYS = Object.keys(TILE_ICON_SET) as TileIconKey[];

// 3642q: the two checks are the core's (`core/src/cards/dashboard/tiles.rs`,
// the stored prefs are validated there); the tone list and the icon keys above
// stay here for the UI, and `vectors/dashboard.json` holds them equal to the
// core's tables. The value crosses as JSON text (`undefined` as no member).
export function isTileIconKey(v: unknown): v is TileIconKey {
  return queryCard<boolean>(CoreCard.Dashboard, { tiles: { q: "icon", v: v === undefined ? undefined : JSON.stringify(v) } });
}
export function isIconTone(v: unknown): v is IconTone {
  return queryCard<boolean>(CoreCard.Dashboard, { tiles: { q: "tone", v: v === undefined ? undefined : JSON.stringify(v) } });
}

// --- Eigenes Bild pro Kachel (IndexedDB) ---------------------------------

export const TILE_IMAGE_EVENT = "aregoland-dashboard-tile-image-changed";
const IMAGE_DB = "aregoland-tile-images";
const IMAGE_STORE = "kv";
/** Höchstens 4 MB Rohdatei — wie beim App-Hintergrund-/Kopfbild. */
export const MAX_TILE_IMAGE_BYTES = 4 * 1024 * 1024;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB nicht verfügbar"));
      return;
    }
    const req = indexedDB.open(IMAGE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getTileImage(id: DashboardTileId): Promise<string | null> {
  try {
    const db = await openDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readonly");
      const req = tx.objectStore(IMAGE_STORE).get(id);
      req.onsuccess = () => resolve((req.result as string) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/**
 * Alle vorhandenen Kachel-Bilder auf einmal — für das Dashboard-Rendern.
 *
 * 2942k: With `ids`, only these tiles are read (one transaction) — the start
 * page passes the shown tiles that carry an image, so hidden tiles' images are
 * not loaded on every image event.
 */
export async function getAllTileImages(
  ids?: readonly DashboardTileId[],
): Promise<Partial<Record<DashboardTileId, string>>> {
  if (ids && ids.length === 0) return {};
  try {
    const db = await openDb();
    if (ids) {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IMAGE_STORE, "readonly");
        const store = tx.objectStore(IMAGE_STORE);
        const out: Partial<Record<DashboardTileId, string>> = {};
        for (const id of new Set(ids)) {
          const req = store.get(id);
          req.onsuccess = () => {
            if (typeof req.result === "string") out[id] = req.result;
          };
        }
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
      });
    }
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readonly");
      const store = tx.objectStore(IMAGE_STORE);
      const out: Partial<Record<DashboardTileId, string>> = {};
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) {
          out[cur.key as DashboardTileId] = cur.value as string;
          cur.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return {};
  }
}

export async function setTileImage(id: DashboardTileId, dataUrl: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IMAGE_STORE, "readwrite");
    tx.objectStore(IMAGE_STORE).put(dataUrl, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  window.dispatchEvent(new CustomEvent(TILE_IMAGE_EVENT, { detail: { id } }));
}

export async function clearTileImage(id: DashboardTileId): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readwrite");
      tx.objectStore(IMAGE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* nichts zu löschen */
  }
  window.dispatchEvent(new CustomEvent(TILE_IMAGE_EVENT, { detail: { id } }));
}

/**
 * 2942k: Delete every stored tile image whose tile is not in `keep` — images
 * left behind when the tile prefs were lost (cleared storage, reset on another
 * path). Best effort; nothing to delete is no error.
 */
export async function pruneTileImages(keep: Iterable<DashboardTileId>): Promise<void> {
  const keepSet = new Set<string>(keep);
  let removed = false;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, "readwrite");
      const req = tx.objectStore(IMAGE_STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        if (!keepSet.has(String(cur.key))) {
          cur.delete();
          removed = true;
        }
        cur.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return;
  }
  if (removed) window.dispatchEvent(new CustomEvent(TILE_IMAGE_EVENT, { detail: {} }));
}

/**
 * Longest edge of a stored tile image. A tile is at most a few hundred device
 * pixels wide; anything above only costs IndexedDB space and decode time on
 * every start-page render.
 */
export const TILE_IMAGE_MAX_EDGE = 512;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("read-failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Datei zu einer Daten-URL lesen. Wirft `not-an-image` / `too-large`.
 *
 * 2942k: The file is decoded before it is accepted — a file that only CLAIMS
 * to be an image (wrong type, broken bytes) is rejected as `not-an-image`
 * instead of becoming an empty tile. The decoded picture is drawn once into a
 * canvas, at most {@link TILE_IMAGE_MAX_EDGE} on its longer edge, and stored
 * from there: smaller, and without the photo's metadata (camera, place).
 */
export async function readTileImageFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("not-an-image");
  if (file.size > MAX_TILE_IMAGE_BYTES) throw new Error("too-large");
  const source = await readAsDataUrl(file);

  const img = new Image();
  img.src = source;
  try {
    await img.decode();
  } catch {
    throw new Error("not-an-image");
  }
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error("not-an-image");

  const scale = Math.min(1, TILE_IMAGE_MAX_EDGE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("not-an-image");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  try {
    // JPEG stays JPEG; everything else may carry transparency → WebP (the
    // browser falls back to PNG where it cannot write WebP).
    return file.type === "image/jpeg"
      ? canvas.toDataURL("image/jpeg", 0.85)
      : canvas.toDataURL("image/webp", 0.9);
  } catch {
    throw new Error("not-an-image");
  }
}
