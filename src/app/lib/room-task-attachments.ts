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
 * den Server. Hat das Haus keinen Anhang-Speicher eingerichtet oder ist keine
 * Brücke online, fällt der Upload/Download sanft auf den heutigen Plattform-Weg
 * (Server-signierte URL zum Plattform-Eimer) zurück (Modell b, abwerfbar —
 * bricht im Testfenster NICHT). Welcher Weg eine Datei hält, steht im Feld
 * `provider` des Anhangs (gesetzt = Haus-Speicher; fehlt = Plattform/Alt-Anhang).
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
import { signData } from '@/app/auth/crypto';
import { getSessionToken } from '@/app/auth/session-token';
import { getSigningKey } from '@/app/auth/identity';
import { ownIdentityForDevice } from '@/app/lib/identities/haus-identity';
import {
  attachmentStorageKey,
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
// Verschlüsselt-in-den-Eimer-Muster mit — EINE Krypto-Implementierung statt Kopie.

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

// ── Signaling-API ───────────────────────────────────────────────────────────

const API_BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } })
  .env?.VITE_SIGNALING_HTTP_URL ?? '';

// 208b: S3-Häuser liefern eine absolute presigned URL; Nicht-S3-Häuser
// (WebDAV/SFTP/OneDrive/Google-Drive) liefern stattdessen einen relativen
// Server-Proxy-Pfad (`/room-task-attachments/proxy/...`). Relative Pfade gegen
// API_BASE auflösen, sonst zielt fetch auf den Seiten-Origin statt den
// Signaling-Server.
export function resolveAttachmentUrl(url: string): string {
  return url.startsWith('/') ? `${API_BASE}${url}` : url;
}

// 2945j: The server wants a PROVEN caller on /room-task-attachments/*: the
// session token from the signed WS login, or else a signature over
// `room-task-attachment|<action>|<deviceId>|<subject>|<ts>` (subject = s3Key,
// for upload-url `<spaceId>/<attachmentId>`). Token first; without one or on a
// 401 (expired token, server restart) sign exactly once and retry.
type AttachmentAction = 'upload-url' | 'download-url' | 'delete';

async function signAttachmentCall(
  action: AttachmentAction,
  deviceId: string,
  subject: string,
): Promise<Record<string, unknown> | null> {
  try {
    const identity = ownIdentityForDevice(deviceId); // 3301 (H5c): the own identity the call is made as
    if (!identity || identity.deviceId !== deviceId) return null;
    const timestamp = Date.now();
    const signature = await signData(
      getSigningKey(identity),
      `room-task-attachment|${action}|${deviceId}|${subject}|${timestamp}`,
    );
    return { signature, timestamp, public_key_jwk: identity.publicKeyJwk };
  } catch {
    return null;
  }
}

async function postAttachmentRoute(
  action: AttachmentAction,
  deviceId: string,
  subject: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const url = `${API_BASE}/room-task-attachments/${action}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Aregoland-Id': deviceId };
  let token: string | null = null;
  try { token = getSessionToken(); } catch { token = null; }
  if (token) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'x-session-token': token },
      body: JSON.stringify(body),
    });
    if (res.status !== 401) return res;
  }
  const signed = await signAttachmentCall(action, deviceId, subject);
  return fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...body, ...(signed ?? {}) }) });
}

// Exportiert für space-image-transfer.ts (Plattform-Fallback über denselben
// Endpoint; der Server-Block ist als „nicht erweitern" markiert, darum kein
// eigener Endpoint — der gemintete Key landet im room-task-attachments/-
// Namensraum, was der Empfänger opak über die Ref nutzt).
export async function getPresignedUploadUrl(
  deviceId: string,
  spaceId: string,
  attachmentId: string,
  mimeType: string,
  taskCreatorId?: string,
): Promise<{ url: string; s3Key: string }> {
  // 3402: the task's creator may delete this proof too (removing the task,
  // moving it on) — the server only learns who that is from the uploader.
  const res = await postAttachmentRoute('upload-url', deviceId, `${spaceId}/${attachmentId}`, {
    spaceId, attachmentId, mimeType,
    ...(taskCreatorId && taskCreatorId !== deviceId ? { taskCreatorId } : {}),
  });
  if (!res.ok) throw new Error(`upload-url failed (${res.status})`);
  return res.json();
}

export async function getPresignedDownloadUrl(
  deviceId: string,
  s3Key: string,
): Promise<string> {
  const res = await postAttachmentRoute('download-url', deviceId, s3Key, { s3Key });
  if (!res.ok) throw new Error(`download-url failed (${res.status})`);
  const data = await res.json();
  return data.url as string;
}

export async function deleteFromBucket(deviceId: string, s3Key: string): Promise<void> {
  const res = await postAttachmentRoute('delete', deviceId, s3Key, { s3Key });
  if (!res.ok) throw new Error(`delete failed (${res.status})`);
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
  /** 3402: creator of the task — gets the delete right on the platform fallback. */
  taskCreatorId?: string;
}

/**
 * Lädt die Datei verschlüsselt zum Bucket und liefert das RoomTaskAttachment-
 * Metadatum, das dann in den RoomTask geschrieben + via Sync verteilt wird.
 */
export async function uploadRoomTaskAttachment(
  opts: UploadAttachmentOptions,
): Promise<StoredRoomTaskAttachment> {
  const { spaceId, uploadedBy, taskCreatorId } = opts;
  if (!isAcceptedMimeType(opts.file.type)) throw new UnsupportedMimeTypeError(opts.file.type);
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
  // `provider` gesetzt = Haus-Speicher; fehlt = Plattform-Fallback (Modell b).
  let s3Key = storageKey;
  let provider: string | undefined;
  let folderId: string | undefined;
  const direct = await uploadAttachmentDirect({
    spaceId,
    storageKey,
    encrypted: new Blob([ciphertext], { type: 'application/octet-stream' }),
    contentType: 'application/octet-stream',
    requesterDeviceId: uploadedBy,
  });
  if (direct) {
    s3Key = direct.storageKey;
    provider = direct.provider;
    folderId = direct.folderId;
  } else {
    // Plattform-Fallback (CEO-Hartgrenze: bricht im Testfenster NICHT): kein
    // Haus-Anhang-Speicher / keine Brücke online → heutiger Server-signierter Weg.
    const presigned = await getPresignedUploadUrl(uploadedBy, spaceId, attachmentId, file.type, taskCreatorId);
    s3Key = presigned.s3Key;
    const putRes = await fetch(resolveAttachmentUrl(presigned.url), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: ciphertext,
    });
    if (!putRes.ok) throw new Error(`Upload PUT failed (${putRes.status})`);
  }

  return {
    id: attachmentId,
    s3Key,
    provider,
    folderId,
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
 * Hauses aufzulösen. Leerer String = unerwartetes Format → Plattform-Fallback.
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
  let ciphertext: ArrayBuffer;
  if (attachment.provider) {
    const spaceId = spaceIdFromStorageKey(attachment.s3Key);
    // Old record (no folder recorded) and no folder configured on this device:
    // nothing to address — say so instead of "bridge offline, try later".
    if (attachmentFolderMissing(spaceId, attachment.folderId)) throw new AttachmentFolderMissingError();
    // Haus-Speicher: client-direkt laden (Weg A/B). Die Bytes liegen NUR im
    // Haus-Speicher, NIE im Plattform-Eimer — ein Plattform-Fallback fände sie
    // nicht. Liefert der Direkt-Weg nichts (kein Geheimnis + keine Brücke online),
    // ist der Anhang gerade nicht abrufbar → klare Meldung statt 404-Rauschen.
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
    ciphertext = await blob.arrayBuffer();
  } else {
    // Plattform-Fallback / Alt-Anhänge ohne `provider`: heutiger Server-signierter Weg.
    const url = await getPresignedDownloadUrl(viewerDeviceId, attachment.s3Key);
    const res = await fetch(resolveAttachmentUrl(url));
    if (!res.ok) throw new Error(`Download GET failed (${res.status})`);
    ciphertext = await res.arrayBuffer();
  }
  const key = await importKeyB64(attachment.keyB64);
  const iv = base64ToBytes(attachment.ivB64);
  const plaintext = await decryptBlob(ciphertext, key, iv);
  // Never the record's type as is (sender-controlled): see safeAttachmentMimeType.
  return new Blob([plaintext], { type: safeAttachmentMimeType(attachment.mimeType) });
}

export async function deleteRoomTaskAttachment(
  attachment: StoredRoomTaskAttachment,
  callerDeviceId: string,
): Promise<void> {
  // Haus-Speicher (provider gesetzt): client-direkt löschen — nur auf einer Brücke
  // möglich. Schlägt es fehl (Mitglied ohne Geheimnis / keine Brücke), bleibt es
  // Best-Effort: die Aufgaben-Referenz wird ohnehin entfernt, verwaiste Bytes räumt
  // später eine Brücke. KEIN Server-Löschen für Haus-Speicher (der Server hält
  // dessen Geheimnis nicht).
  if (attachment.provider) {
    await deleteAttachmentDirect({
      spaceId: spaceIdFromStorageKey(attachment.s3Key),
      provider: attachment.provider,
      storageKey: attachment.s3Key,
      folderId: attachment.folderId,
    });
    return;
  }
  // Plattform-Fallback / Alt-Anhänge: Server-Löschen (Uploader-Recht serverseitig).
  await deleteFromBucket(callerDeviceId, attachment.s3Key);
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
