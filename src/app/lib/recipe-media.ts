/**
 * Kochen — the further photos and the videos of a recipe and of its steps
 * (5262j, card 14.2; CEO 5262k option A).
 *
 * The recipe's title picture stays inside the recipe record (`Recipe.photo`,
 * a small JPEG) and travels to the person's own devices with it. Everything
 * else — a second photo, a video, the pictures of a step — is too big for the
 * record's localStorage and lies HERE, in IndexedDB, on this device only; the
 * record keeps only the ids (`Recipe.media`, `RecipeStepDetail.media`). Another
 * own device shows the recipe with its title picture and without these.
 * Nothing here ever goes to a server or to another device.
 *
 * At rest the bytes are sealed under the device's at-rest key
 * (`media-at-rest.ts`, the pattern of `diary-media.ts`): a photo's data URL
 * and a video's still are sealed as text, a video's bytes as a sealed blob
 * (segment by segment, never the whole file in memory). A record that does
 * not open (key lost, tampered with, copied under another id) reads as „not
 * here".
 */

import { openBlob, openText, sealBlob, sealText, isSealedBytes, type SealedBytes } from "@/app/lib/media-at-rest";

const DB_NAME = "aregoland-recipe-media";
const STORE = "media";
const DB_VERSION = 1;

export type RecipeMediaKind = "photo" | "video";

/** A medium as the form hands it in and reads it back — opened. */
export interface RecipeMedia {
  id: string;
  kind: RecipeMediaKind;
  /** Photo: the re-encoded JPEG (640 edge). Video: its still, when one could be taken. */
  picture?: string;
  /** Video only: the bytes, metadata stripped. */
  video?: Blob;
  /** Video only: its type, e.g. `video/mp4`. */
  mime?: string;
}

/** A record as it lies in IndexedDB. */
interface StoredRecipeMedia {
  id: string;
  kind: RecipeMediaKind;
  storedAt: string;
  mime?: string;
  /** JSON `{ picture }`, sealed. */
  head: SealedBytes;
  /** Video bytes, sealed ({@link sealBlob}). */
  body?: Blob;
}

const headAad = (id: string) => `aregoland-recipe-media|${id}|head`;
const bodyAad = (id: string) => `aregoland-recipe-media|${id}|body`;

/** A fresh id for a medium. */
export function newRecipeMediaId(): string {
  return crypto.randomUUID();
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("recipe_media_db_missing")); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Another tab holding an older version must not leave this promise open forever (as in diary-media.ts).
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("recipe_media_db_blocked")); };
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const opening = dbPromise;
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    // A full quota often surfaces only at commit, as an abort without an error event.
    tx.onabort = () => reject(tx.error ?? new Error("recipe_media_tx_aborted"));
  });
}

/** Store media (the same id overwrites itself). Throws when the device refuses (full). */
export async function putRecipeMedia(items: readonly RecipeMedia[]): Promise<void> {
  if (items.length === 0) return;
  // Sealed BEFORE the transaction: an `await` inside it would let it commit.
  const now = new Date().toISOString();
  const stored: StoredRecipeMedia[] = [];
  for (const m of items) {
    const head = await sealText(JSON.stringify({ picture: m.picture }), headAad(m.id));
    const rec: StoredRecipeMedia = { id: m.id, kind: m.kind, storedAt: now, head };
    if (m.kind === "video" && m.video) {
      rec.body = await sealBlob(m.video, bodyAad(m.id));
      if (m.mime) rec.mime = m.mime;
    }
    stored.push(rec);
  }
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const os = tx.objectStore(STORE);
  for (const r of stored) os.put(r);
  await done(tx);
}

async function readStored(id: string): Promise<StoredRecipeMedia | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("recipe_media_tx_aborted"));
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as StoredRecipeMedia | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function openHead(r: StoredRecipeMedia): Promise<string | undefined | null> {
  try {
    if (!isSealedBytes(r.head)) return null;
    const head = JSON.parse(await openText(r.head, headAad(r.id))) as { picture?: unknown };
    return typeof head.picture === "string" ? head.picture : undefined;
  } catch (err) {
    console.warn("[recipe-media] sealed record could not be opened", r.id, err);
    return null;
  }
}

/**
 * The picture of a medium for a tile (photo, or a video's still) WITHOUT the
 * video bytes. `null` = not on this device (or it does not open).
 */
export async function getRecipeMediaPicture(id: string): Promise<{ kind: RecipeMediaKind; picture?: string } | null> {
  const r = await readStored(id);
  if (!r) return null;
  const plain = plainOf(r);
  if (plain) return { kind: plain.kind, ...(plain.picture ? { picture: plain.picture } : {}) };
  const picture = await openHead(r);
  if (picture === null) return null;
  return { kind: r.kind, ...(picture ? { picture } : {}) };
}

/** A medium opened whole, the video bytes included. `null` = not here. */
export async function getRecipeMedia(id: string): Promise<RecipeMedia | null> {
  const r = await readStored(id);
  return r ? openStored(r) : null;
}

/** Delete media for good (a removed tile, a deleted recipe — nothing stays behind). */
export async function deleteRecipeMedia(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const os = tx.objectStore(STORE);
  for (const id of ids) os.delete(id);
  await done(tx);
}

/** N4 (card 0.132): a stored record opened for the handover file. */
export function openRecipeMediaForHandover(_key: IDBValidKey, stored: unknown): Promise<RecipeMedia | null> {
  const r = stored as StoredRecipeMedia | null;
  if (!r || typeof r.id !== "string") return Promise.resolve(null);
  return openStored(r);
}

/**
 * The opened form a handover file brings back (`RecipeMedia` as it was
 * written): read as it is and sealed again in the background.
 */
function plainOf(r: StoredRecipeMedia): RecipeMedia | null {
  const p = r as unknown as Partial<RecipeMedia> & { head?: unknown };
  if (p.head !== undefined || (p.kind !== "photo" && p.kind !== "video")) return null;
  const out: RecipeMedia = { id: r.id, kind: p.kind };
  if (typeof p.picture === "string") out.picture = p.picture;
  if (typeof Blob !== "undefined" && p.video instanceof Blob) out.video = p.video;
  if (typeof p.mime === "string") out.mime = p.mime;
  void putRecipeMedia([out]).catch(() => {});
  return out;
}

async function openStored(r: StoredRecipeMedia): Promise<RecipeMedia | null> {
  const plain = plainOf(r);
  if (plain) return plain;
  const picture = await openHead(r);
  if (picture === null) return null;
  const out: RecipeMedia = { id: r.id, kind: r.kind, ...(picture ? { picture } : {}) };
  if (r.kind === "video" && r.body) {
    try {
      out.video = await openBlob(r.body, bodyAad(r.id), r.mime ?? "video/mp4");
    } catch (err) {
      console.warn("[recipe-media] sealed video could not be opened", r.id, err);
      return null;
    }
    if (r.mime) out.mime = r.mime;
  }
  return out;
}
