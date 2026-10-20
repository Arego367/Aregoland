/**
 * Nachweis-Upload für Raum-Aufgaben (1158e; client-direkt seit 536d).
 *
 * Pro RoomTask kann der Zugewiesene einen Nachweis anhängen (Foto, PDF).
 * Datei wird clientseitig mit einem frisch generierten AES-GCM-256-Schlüssel
 * verschlüsselt; Schlüssel + IV landen im RoomTask-Datenmodell und reisen über
 * den existierenden Räume-Sync-Pfad (selbst Ende-zu-Ende verschlüsselt) — der
 * Server sieht weder Klartext noch Schlüssel.
 *
 * TRANSPORT (536d, Modell 2): Die verschlüsselten Bytes gehen client-direkt in
 * den Per-Haus-Anhang-Speicher (Weg A direkt auf einer Brücke, sonst Weg B über
 * eine online Brücke; Chunking via cloud-transfer-engine) — KEIN Byte mehr über
 * den Server. Einen Plattform-Weg gibt es nicht mehr (3475, Aras 20.10.2026:
 * Aregoland speichert nichts von Häusern): Hat das Haus keinen Anhang-Speicher,
 * wird der Nachweis VOR dem Speichern abgelehnt (HouseStorageMissingError); ist
 * keine Brücke online, sagt AttachmentBridgeUnavailableError „später erneut".
 * Ein Alt-Anhang ohne `provider` lag im früheren Plattform-Eimer und ist nicht
 * mehr ladbar (AttachmentPlatformGoneError).
 * Verdrahtung des Direkt-Wegs: lib/space-attachment-transfer.ts.
 *
 * Wenn echte Raum-Keys (Sender Keys / MLS) landen, kann der Per-Attachment-
 * Key zusätzlich mit dem Raum-Key gewrappt werden — das hier definierte
 * Datenmodell bleibt davon unberührt, weil die Schlüssel im Sync schon
 * verschlüsselt mitreisen.
 *
 * Negativ-Liste (Spec):
 *   * Nur image/* + application/pdf in dieser Welle.
 *   * Keine Komprimierung — Original-Auflösung.
 *   * Kein OCR/KI.
 *   * 536d/524ci: KEINE harte Größengrenze mehr für den Transport — der
 *     Direkt-Weg stückelt. Die Verschlüsselung läuft aber am Stück im Speicher
 *     (Klartext + Chiffrat + Upload-Kopie), darum gilt vor dem Lesen
 *     MAX_ATTACHMENT_PLAINTEXT_BYTES.
 */

import type { RoomTaskAttachment } from '@/app/types';
import { stripMediaMetadata } from '@/app/lib/media-metadata';
import {
  attachmentStorageKey,
  spaceHasAttachmentStorage,
  uploadAttachmentDirect,
  downloadAttachmentDirect,
  deleteAttachmentDirect,
  attachmentFolderMissing,
  ATTACHMENT_STORAGE_PREFIX,
} from '@/app/lib/space-attachment-transfer';

/**
 * Attachment record as written from now on: the upload also records the house
 * cloud folder that holds the bytes (house storage only). Structurally a
 * `RoomTaskAttachment` plus one optional field, so it travels unchanged in the
 * room-task sync; old records without it fall back to the current folder.
 */
export type StoredRoomTaskAttachment = RoomTaskAttachment & { folderId?: string };

// ── Whitelist ─────────────────────────────────────────────────────────────────

export const ACCEPTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'image/gif',
  'application/pdf',
] as const;

export function isAcceptedMimeType(mime: string): boolean {
  return (ACCEPTED_MIME_TYPES as readonly string[]).includes(mime);
}

/**
 * The type a decrypted attachment may carry on THIS device. The record's
 * `mimeType` comes from whoever sent the task (any member) and is not trusted:
 * only a whitelisted type survives, everything else (e.g. `image/svg+xml`,
 * `text/html`) becomes `application/octet-stream`, so a blob URL never renders
 * sender-chosen active content in the app's origin.
 */
export function safeAttachmentMimeType(mime: unknown): string {
  return typeof mime === 'string' && isAcceptedMimeType(mime) ? mime : 'application/octet-stream';
}

/**
 * Upper bound for the plaintext of one proof file. Encryption reads the whole
 * file into memory (plaintext + ciphertext + upload copy, roughly three times
 * the size) — a bound before reading keeps a huge pick from killing the app.
 * A photo or a PDF proof is far below.
 */
export const MAX_ATTACHMENT_PLAINTEXT_BYTES = 100 * 1024 * 1024;

// ── Base64-Helfer (Web-Crypto liefert ArrayBuffer/Uint8Array) ───────────────
// Exportiert: space-image-transfer.ts (Haus-Icon/Emoji-Bündel) nutzt dasselbe
// Verschlüsselt-in-den-Haus-Speicher-Muster mit — EINE Krypto-Implementierung statt Kopie.

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ── AES-GCM-256 Encrypt/Decrypt ─────────────────────────────────────────────

export async function generateKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function exportKeyB64(key: CryptoKey): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return bytesToBase64(raw);
}

export async function importKeyB64(b64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(b64);
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptBlob(
  file: Blob,
  key: CryptoKey,
  iv: Uint8Array,
  maxBytes: number = MAX_ATTACHMENT_PLAINTEXT_BYTES,
): Promise<ArrayBuffer> {
  // Check BEFORE reading: `file.size` is known without touching the bytes.
  if (file.size > maxBytes) throw new AttachmentTooLargeError(file.size, maxBytes);
  const plaintext = await file.arrayBuffer();
  return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext) as Promise<ArrayBuffer>;
}

export async function decryptBlob(
  ciphertext: ArrayBuffer,
  key: CryptoKey,
  iv: Uint8Array,
): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ciphertext) as Promise<ArrayBuffer>;
}

// ── Public API ──────────────────────────────────────────────────────────────

export class UnsupportedMimeTypeError extends Error {
  constructor(public mime: string) { super('unsupported_mime_type'); this.name = 'UnsupportedMimeTypeError'; }
}
/**
 * 536d: Ein im Haus-Speicher liegender Anhang (`provider` gesetzt) ist gerade nicht
 * abrufbar, weil dieses Gerät kein Speicher-Geheimnis hat UND keine Brücke (Gründer/
 * Verwalter-Gerät) online ist, die die Bytes relayen könnte. Kein stiller Fehlschlag
 * (CEO-Hartgrenze): Die UI zeigt eine verständliche „später erneut"-Meldung. Es ist
 * KEIN Datenverlust — sobald eine Brücke online ist, lädt der Anhang wieder.
 */
export class AttachmentBridgeUnavailableError extends Error {
  constructor() { super('attachment_bridge_unavailable'); this.name = 'AttachmentBridgeUnavailableError'; }
}

/**
 * 3475: The house has no storage of its own. Aregoland keeps nothing of houses,
 * so a proof, the house image or the house emojis are refused before anything
 * is stored; the UI says where a manager sets the storage up.
 */
export class HouseStorageMissingError extends Error {
  constructor() { super('house_storage_missing'); this.name = 'HouseStorageMissingError'; }
}

/**
 * 3475: An old attachment without `provider` lay in the former platform bucket,
 * which is gone. It cannot be loaded any more — a retry does not help.
 */
export class AttachmentPlatformGoneError extends Error {
  constructor() { super('attachment_platform_gone'); this.name = 'AttachmentPlatformGoneError'; }
}

/** The picked file is above MAX_ATTACHMENT_PLAINTEXT_BYTES (checked before reading). */
export class AttachmentTooLargeError extends Error {
  constructor(public sizeBytes: number, public limitBytes: number) {
    super('attachment_too_large');
    this.name = 'AttachmentTooLargeError';
  }
}

/**
 * The attachment lies in house storage, but this device knows no attachment
 * folder for the house (none recorded in the attachment, none configured) —
 * no bridge can help, a retry does not either. Distinct from
 * AttachmentBridgeUnavailableError ("try again later").
 */
export class AttachmentFolderMissingError extends Error {
  constructor() { super('attachment_folder_missing'); this.name = 'AttachmentFolderMissingError'; }
}

export interface UploadAttachmentOptions {
  spaceId: string;
  file: File;
  uploadedBy: string;
}

/**
 * Lädt die Datei verschlüsselt in den Haus-Speicher und liefert das RoomTaskAttachment-
 * Metadatum, das dann in den RoomTask geschrieben + via Sync verteilt wird.
 */
export async function uploadRoomTaskAttachment(
  opts: UploadAttachmentOptions,
): Promise<StoredRoomTaskAttachment> {
  const { spaceId, uploadedBy } = opts;
  if (!isAcceptedMimeType(opts.file.type)) throw new UnsupportedMimeTypeError(opts.file.type);
  // 3475: no house storage → refuse before the file is even read.
  if (!spaceHasAttachmentStorage(spaceId)) throw new HouseStorageMissingError();
  // 3405b: a proof photo goes to the task's readers (with `whole_space` every
  // member) — the camera's position (often a child's home), capture time and
  // device are taken out before it is encrypted. A broken picture throws
  // `MediaMetadataError` and is not sent raw instead.
  const file = await stripMediaMetadata(opts.file);
  // 536d/524ci: keine harte Größengrenze mehr — der client-direkte Weg stückelt
  // (cloud-transfer-engine), damit auch große Dateien speicherschonend laufen.

  const attachmentId = crypto.randomUUID();
  const key = await generateKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const ciphertext = await encryptBlob(file, key, iv);
  // Client-seitig gemintet (kein Server-Mint).
  const storageKey = attachmentStorageKey(spaceId, attachmentId);

  // Weg A/B: client-direkt in den Haus-Anhang-Speicher (kein Byte über den Server).
  const direct = await uploadAttachmentDirect({
    spaceId,
    storageKey,
    encrypted: new Blob([ciphertext], { type: 'application/octet-stream' }),
    contentType: 'application/octet-stream',
    requesterDeviceId: uploadedBy,
  });
  // Storage set up, but no bridge reachable: say so — nothing is stored elsewhere.
  if (!direct) throw new AttachmentBridgeUnavailableError();

  return {
    id: attachmentId,
    s3Key: direct.storageKey,
    provider: direct.provider,
    folderId: direct.folderId,
    fileName: file.name,
    mimeType: file.type,
    size: ciphertext.byteLength,
    keyB64: await exportKeyB64(key),
    ivB64: bytesToBase64(iv),
    uploadedBy,
    uploadedAt: new Date().toISOString(),
  };
}

/**
 * Den `spaceId`-Anteil aus dem Speicher-Schlüssel lesen
 * (`room-task-attachments/<spaceId>/<id>`). Der Anhang trägt selbst kein
 * spaceId-Feld; der Direkt-Weg braucht es, um den Haus-Anhang-Speicher des
 * Hauses aufzulösen. Leerer String = unerwartetes Format (kein Speicher findet es).
 */
function spaceIdFromStorageKey(s3Key: string): string {
  const parts = s3Key.split('/');
  return parts.length >= 3 && parts[0] === ATTACHMENT_STORAGE_PREFIX ? parts[1] : '';
}

/**
 * Lädt den verschlüsselten Blob, entschlüsselt ihn und liefert einen Blob
 * im Original-Mime — direkt verwendbar für `URL.createObjectURL` (Preview).
 */
export async function downloadRoomTaskAttachment(
  attachment: StoredRoomTaskAttachment,
  viewerDeviceId: string,
): Promise<Blob> {
  // Old record from the former platform bucket: gone, nothing to fetch.
  if (!attachment.provider) throw new AttachmentPlatformGoneError();
  const spaceId = spaceIdFromStorageKey(attachment.s3Key);
  // Old record (no folder recorded) and no folder configured on this device:
  // nothing to address — say so instead of "bridge offline, try later".
  if (attachmentFolderMissing(spaceId, attachment.folderId)) throw new AttachmentFolderMissingError();
  // Haus-Speicher: client-direkt laden (Weg A/B). Liefert der Direkt-Weg nichts
  // (kein Geheimnis + keine Brücke online), ist der Anhang gerade nicht
  // abrufbar → klare Meldung statt 404-Rauschen.
  const blob = await downloadAttachmentDirect({
    spaceId,
    provider: attachment.provider,
    storageKey: attachment.s3Key,
    mimeType: 'application/octet-stream',
    size: attachment.size,
    requesterDeviceId: viewerDeviceId,
    folderId: attachment.folderId,
  });
  if (!blob) throw new AttachmentBridgeUnavailableError();
  return decryptAttachment(attachment, await blob.arrayBuffer());
}

/**
 * Decrypts the fetched ciphertext of an attachment into a Blob whose type is
 * never the record's claim as is (sender-controlled): see safeAttachmentMimeType.
 */
export async function decryptAttachment(
  attachment: RoomTaskAttachment,
  ciphertext: ArrayBuffer,
): Promise<Blob> {
  const key = await importKeyB64(attachment.keyB64);
  const iv = base64ToBytes(attachment.ivB64);
  const plaintext = await decryptBlob(ciphertext, key, iv);
  return new Blob([plaintext], { type: safeAttachmentMimeType(attachment.mimeType) });
}

export async function deleteRoomTaskAttachment(
  attachment: StoredRoomTaskAttachment,
): Promise<void> {
  // Haus-Speicher (provider gesetzt): client-direkt löschen — nur auf einer Brücke
  // möglich. Schlägt es fehl (Mitglied ohne Geheimnis / keine Brücke), bleibt es
  // Best-Effort: die Aufgaben-Referenz wird ohnehin entfernt, verwaiste Bytes räumt
  // später eine Brücke. KEIN Server-Löschen (der Server hält dessen Geheimnis
  // nicht). Ein Alt-Anhang ohne `provider` lag im früheren Plattform-Eimer — dort
  // gibt es nichts mehr zu löschen, nur die Referenz geht.
  if (!attachment.provider) return;
  await deleteAttachmentDirect({
    spaceId: spaceIdFromStorageKey(attachment.s3Key),
    provider: attachment.provider,
    storageKey: attachment.s3Key,
    folderId: attachment.folderId,
  });
}

/** Whitelisted image type only — `image/svg+xml` and other `image/*` are NOT images here. */
export function isImageAttachment(attachment: RoomTaskAttachment): boolean {
  const mime = safeAttachmentMimeType(attachment.mimeType);
  return mime.startsWith('image/');
}

export function isPdfAttachment(attachment: RoomTaskAttachment): boolean {
  return safeAttachmentMimeType(attachment.mimeType) === 'application/pdf';
}

const ATTACHMENT_ID_SHAPE = /^[A-Za-z0-9_-]{1,128}$/;
const FOLDER_ID_SHAPE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Shape check for an attachment record that arrived from another device
 * (room_task_upsert). Returns a clean copy or `undefined` (= drop the
 * attachment). Checks: string fields with sane lengths, s3Key exactly
 * `room-task-attachments/<spaceId>/<id>` of THIS house, whitelisted mimeType,
 * positive finite size, key/iv lengths. `spaceId` = the house the task belongs to.
 */
export function sanitizeIncomingRoomTaskAttachment(
  raw: unknown,
  spaceId: string,
): StoredRoomTaskAttachment | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number): string => (typeof v === 'string' && v.length <= max ? v : '');
  const id = str(r.id, 128);
  const s3Key = str(r.s3Key, 512);
  const mimeType = str(r.mimeType, 128);
  const keyB64 = str(r.keyB64, 64);
  const ivB64 = str(r.ivB64, 32);
  const size = typeof r.size === 'number' && Number.isFinite(r.size) && r.size > 0 ? r.size : 0;
  if (!ATTACHMENT_ID_SHAPE.test(id) || !keyB64 || !ivB64 || !size) return undefined;
  if (!isAcceptedMimeType(mimeType)) return undefined;
  const parts = s3Key.split('/');
  if (parts.length !== 3 || parts[0] !== ATTACHMENT_STORAGE_PREFIX || !spaceId || parts[1] !== spaceId
    || !ATTACHMENT_ID_SHAPE.test(parts[2])) return undefined;
  const provider = str(r.provider, 64) || undefined;
  const folderId = typeof r.folderId === 'string' && FOLDER_ID_SHAPE.test(r.folderId) ? r.folderId : undefined;
  return {
    id,
    s3Key,
    provider,
    folderId,
    fileName: str(r.fileName, 255),
    mimeType,
    size,
    keyB64,
    ivB64,
    uploadedBy: str(r.uploadedBy, 256),
    uploadedAt: str(r.uploadedAt, 64),
  };
}
