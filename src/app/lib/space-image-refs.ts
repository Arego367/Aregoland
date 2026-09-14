/**
 * Verweise (Refs) auf verschlüsselte Haus-Bilder im Objekt-Speicher —
 * Datenmodell + localStorage-Store + Empfangs-Härtung.
 *
 * Bewusst abhängigkeitsfrei: `spaces-domain.ts` (buildSyncPayload, Sender)
 * und `space-image-transfer.ts` (Upload/Nachladen) importieren beide von
 * hier — so entsteht kein Import-Zyklus zwischen Domain und Transfer.
 * Volle Beschreibung des Verfahrens: space-image-transfer.ts.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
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
}

function readRefs(): Record<string, SpaceImageRefEntry> {
  try { return JSON.parse(localStorage.getItem(SPACE_IMAGE_REF_KEY) ?? '{}'); }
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

// Der storageKey muss in den Namensraum GENAU DIESES Hauses zeigen — Weg A/B
// mintet `space-images/<spaceId>/…`, der Plattform-Fallback server-seitig
// `room-task-attachments/<spaceId>/…`. So kann eine manipulierte Ref das
// empfangende Gerät nicht auf ein beliebiges fremdes Objekt (andere spaceId,
// `../`) ansetzen. Bandbreiten-/DoS-Härtung, ergänzt den Größen-Deckel.
function storageKeyBelongsToSpace(key: string, spaceId: string): boolean {
  return key.startsWith(`space-images/${spaceId}/`)
    || key.startsWith(`room-task-attachments/${spaceId}/`);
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
