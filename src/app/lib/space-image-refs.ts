/**
 * Verweise (Refs) auf verschlüsselte Haus-Bilder im Objekt-Speicher —
 * Datenmodell + localStorage-Store + Empfangs-Härtung.
 *
 * Bewusst abhängigkeitsfrei: `spaces-domain.ts` (buildSyncPayload, Sender)
 * und `space-image-transfer.ts` (Upload/Nachladen) importieren beide von
 * hier — so entsteht kein Import-Zyklus zwischen Domain und Transfer.
 * Volle Beschreibung des Verfahrens: space-image-transfer.ts.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
/**
 * Verweis auf ein verschlüsseltes Haus-Bild im Objekt-Speicher — reist im
 * Sync-Payload statt der Bild-Bytes. Felder wie `RoomTaskAttachment`
 * (Verweis = storageKey+provider, Schlüssel = keyB64+ivB64, Transport = size).
 */
export interface SpaceImageRef {
  /** Voller Speicher-Schlüssel im Eimer (eindeutig pro Stand — UUID-Anteil). */
  storageKey: string;
  /** Speicher-Backend (z.B. `custom-s3`); fehlt = Plattform-Eimer. */
  provider?: string;
  /** Raw AES-GCM-256-Schlüssel, base64. */
  keyB64: string;
  /** 12-Byte AES-GCM-IV, base64. */
  ivB64: string;
  /** Größe des VERSCHLÜSSELTEN Blobs (steuert Chunked-Range-Download). */
  size: number;
  /** Klartext-Inhalt: `image/*` (Icon) bzw. `application/json` (Emoji-Bündel). */
  mime: string;
  uploadedBy: string;
  uploadedAt: string;
  /**
   * Id of the house cloud folder the bytes were written to (house storage only).
   * Downloads use it instead of the folder that is configured now, so a later
   * folder switch does not orphan the image. Missing on old refs = current folder.
   */
  folderId?: string;
}

/** Emoji-Bündel-Ref mit Anzahl (UI-Hinweis, ohne das Bündel zu laden). */
export interface SpaceEmojiBundleRef extends SpaceImageRef {
  count: number;
}

/** Wire-Form im Sync-Payload (`spaceImages`-Feld). */
export interface SpaceImagesWire {
  icon?: SpaceImageRef;
  emojiBundle?: SpaceEmojiBundleRef;
}

// ── Ref-Store (localStorage) ────────────────────────────────────────────────
// Hält pro Haus die aktuell gültigen Refs (Quelle für buildSyncPayload beim
// Sender, Merkzettel beim Empfänger) plus den storageKey des zuletzt fertig
// nachgeladenen Stands — Ref ≠ geladen → Nachladen fällig. Bewusst localStorage
// (winzig, ~300 B pro Haus); die Bild-Bytes selbst liegen NICHT hier, sondern
// in den bestehenden Stores (Appearance / Custom-Emojis).

export const SPACE_IMAGE_REF_KEY = localKey("aregoland_space_image_refs", {
  travels: "space",
  how: "Bild- und Emoji-Verweise reisen im Haus-Abgleich.",
});

export interface SpaceImageRefEntry {
  icon?: SpaceImageRef;
  emojiBundle?: SpaceEmojiBundleRef;
  /** storageKey des Icon-Stands, der schon im Appearance-Store liegt. */
  iconLoadedKey?: string;
  /** storageKey des Emoji-Bündel-Stands, der schon im Emoji-Store liegt. */
  emojiLoadedKey?: string;
  /**
   * Storage keys THIS device uploaded itself (local record, never synced —
   * buildSyncPayload only sends icon/emojiBundle). Replacing or dropping an
   * icon/bundle deletes the old object ONLY when its key is in here: a ref that
   * arrived from another member's sync is sender-controlled and could point at
   * any object of the house (e.g. a task attachment).
   */
  ownKeys?: string[];
  /**
   * storageKey of an icon / bundle state that failed for good on this device
   * (decrypt error, size cap, rejected content). Not retried until the ref
   * changes — otherwise every sync would download the same broken object again.
   */
  iconFailedKey?: string;
  emojiFailedKey?: string;
}

function readRefs(): Record<string, SpaceImageRefEntry> {
  // Through readLocal: a write that landed on the local-store shelf (quota)
  // must be read back from there, not around it.
  try { return JSON.parse(readLocal(SPACE_IMAGE_REF_KEY) ?? '{}'); }
  catch { return {}; }
}

function writeRefs(all: Record<string, SpaceImageRefEntry>) {
  try { writeLocal(SPACE_IMAGE_REF_KEY, JSON.stringify(all)); }
  catch { /* Quota — Refs sind winzig, praktisch unerreichbar */ }
}

export function loadSpaceImageRefs(spaceId: string): SpaceImageRefEntry {
  return readRefs()[spaceId] ?? {};
}

export function saveSpaceImageRefs(spaceId: string, entry: SpaceImageRefEntry) {
  const all = readRefs();
  all[spaceId] = entry;
  writeRefs(all);
}

export function clearSpaceImageRefs(spaceId: string) {
  const all = readRefs();
  delete all[spaceId];
  writeRefs(all);
}

// ── Empfangs-Härtung ────────────────────────────────────────────────────────
// Der Sync-Sender ist jedes Mitglied — eingehende Refs nur in wohlgeformter
// Form übernehmen (analog sanitizeAppearance/sanitizeCustomEmojis). Die
// Größen-Deckel begrenzen, was ein manipulierter Sync das Gerät später
// herunterladen ließe.

// Harte Deckel gegen einen böswilligen Sync: begrenzen, was das empfangende
// Gerät auf eine fremde Ref hin herunterlädt. Der Deckel greift auf die
// DEKLARIERTE size UND (beim Laden) auf die TATSÄCHLICHE Byte-Länge — sonst
// könnte ein Angreifer eine kleine size deklarieren und ein riesiges Objekt
// dahinter legen.
export const MAX_ENCRYPTED_IMAGE_BYTES = 1_048_576; // 1 MiB — ein 256px-Icon liegt weit darunter
// Emoji-Bündel = JSON aller Emojis inkl. dataURLs. `sanitizeCustomEmojis`
// deckelt jedes Emoji auf 256 KB (EMOJI_DATAURL_MAX_CHARS) × 200 Stück — real
// sind 128px-Emojis aber ~15-30 KB, ein volles Bündel also wenige MB. 16 MiB
// deckt 200 großzügig bemessene Emojis; ein künstlich auf ~256 KB je Emoji
// aufgeblähtes 200er-Bündel (theoretisch ~50 MB) reißt den Deckel und synct
// dann NICHT (fail-closed, schadet nur dem, der es aufbläht) — bewusst, um den
// automatischen Nachlade-Download (ensureSpaceImagesLoaded feuert bei jedem
// Sync) nach oben zu begrenzen.
export const MAX_ENCRYPTED_BUNDLE_BYTES = 16 * 1_048_576; // 16 MiB

// The storageKey must have EXACTLY the shape the upload path mints: Weg A/B
// `space-images/<spaceId>/<uuid>`, the platform fallback server-side
// `room-task-attachments/<spaceId>/<uuid>` (server.js upload-url builds it from
// the client's randomUUID). Exactly three segments, the house's own spaceId,
// a UUID as last segment — so `..`, `//`, extra segments or another house are
// rejected. This limits what a forged ref makes the receiver DOWNLOAD; it does
// not make the key trustworthy for DELETE (a real task attachment key has the
// same shape) — deletes only touch keys in `ownKeys` (space-image-transfer.ts).
const IMAGE_KEY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function storageKeyBelongsToSpace(key: string, spaceId: string): boolean {
  if (!spaceId) return false;
  const parts = key.split('/');
  if (parts.length !== 3) return false;
  if (parts[0] !== 'space-images' && parts[0] !== 'room-task-attachments') return false;
  return parts[1] === spaceId && IMAGE_KEY_ID.test(parts[2]);
}

/** Folder ids are `scfolder-<uuid>` (space-cloud-api createSpaceFolder). */
const FOLDER_ID_SHAPE = /^[A-Za-z0-9_-]{1,128}$/;

/** Remember a key this device uploaded (see `ownKeys`). Bounded list. */
export function rememberOwnImageKey(spaceId: string, storageKey: string) {
  const all = readRefs();
  const entry = all[spaceId] ?? {};
  const own = (entry.ownKeys ?? []).filter((k) => k !== storageKey);
  own.push(storageKey);
  all[spaceId] = { ...entry, ownKeys: own.slice(-20) };
  writeRefs(all);
}

/** Was this key uploaded by this device? */
export function isOwnImageKey(spaceId: string, storageKey: string): boolean {
  return (loadSpaceImageRefs(spaceId).ownKeys ?? []).includes(storageKey);
}

/** Forget an own key once its object is deleted. */
export function forgetOwnImageKey(spaceId: string, storageKey: string) {
  const all = readRefs();
  const entry = all[spaceId];
  const own = entry?.ownKeys;
  if (!entry || !own || !own.includes(storageKey)) return;
  all[spaceId] = { ...entry, ownKeys: own.filter((k) => k !== storageKey) };
  writeRefs(all);
}

export function sanitizeSpaceImageRef(raw: unknown, maxBytes: number, spaceId: string): SpaceImageRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const storageKey = typeof r.storageKey === 'string' ? r.storageKey : '';
  const keyB64 = typeof r.keyB64 === 'string' ? r.keyB64 : '';
  const ivB64 = typeof r.ivB64 === 'string' ? r.ivB64 : '';
  const mime = typeof r.mime === 'string' ? r.mime : '';
  const size = typeof r.size === 'number' && Number.isFinite(r.size) ? r.size : 0;
  if (!storageKey || storageKey.length > 512 || !storageKeyBelongsToSpace(storageKey, spaceId)) return undefined;
  if (!keyB64 || keyB64.length > 64 || !ivB64 || ivB64.length > 32) return undefined;
  if (size <= 0 || size > maxBytes) return undefined;
  return {
    storageKey,
    provider: typeof r.provider === 'string' && r.provider ? r.provider : undefined,
    keyB64,
    ivB64,
    size,
    mime,
    uploadedBy: typeof r.uploadedBy === 'string' ? r.uploadedBy : '',
    uploadedAt: typeof r.uploadedAt === 'string' ? r.uploadedAt : '',
    folderId: typeof r.folderId === 'string' && FOLDER_ID_SHAPE.test(r.folderId) ? r.folderId : undefined,
  };
}

export function sanitizeEmojiBundleRef(raw: unknown, spaceId: string): SpaceEmojiBundleRef | undefined {
  const base = sanitizeSpaceImageRef(raw, MAX_ENCRYPTED_BUNDLE_BYTES, spaceId);
  if (!base) return undefined;
  const count = typeof (raw as Record<string, unknown>).count === 'number'
    ? Math.max(0, Math.floor((raw as { count: number }).count)) : 0;
  return { ...base, count };
}

/**
 * Eingehende Refs aus einem Sync übernehmen (Empfänger). Gibt zurück, ob sich
 * etwas geändert hat (dann lohnt ein `ensureSpaceImagesLoaded`-Anstoß).
 *
 * Ein Sync OHNE Icon-Ref heißt „der Sender hat kein Bild-Icon" — dann fliegt
 * auch die lokale Ref raus; die Bild-Stores selbst leert der bestehende
 * Empfangs-Pfad (Appearance-Merge / Emoji-Ersatz), nicht diese Funktion.
 */
export function applyIncomingImageRefs(
  spaceId: string,
  incoming: { icon?: unknown; emojiBundle?: unknown } | undefined,
): boolean {
  const entry = loadSpaceImageRefs(spaceId);
  const icon = sanitizeSpaceImageRef(incoming?.icon, MAX_ENCRYPTED_IMAGE_BYTES, spaceId);
  const emojiBundle = sanitizeEmojiBundleRef(incoming?.emojiBundle, spaceId);
  const changed = (icon?.storageKey ?? '') !== (entry.icon?.storageKey ?? '')
    || (emojiBundle?.storageKey ?? '') !== (entry.emojiBundle?.storageKey ?? '');
  if (!changed) return false;
  saveSpaceImageRefs(spaceId, { ...entry, icon, emojiBundle });
  return true;
}
