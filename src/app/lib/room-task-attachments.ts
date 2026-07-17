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
 *   * 536d/524ci: KEINE harte Größengrenze mehr — der Direkt-Weg stückelt.
 */

import type { RoomTaskAttachment } from '@/app/types';
import {
  attachmentStorageKey,
  uploadAttachmentDirect,
  downloadAttachmentDirect,
  deleteAttachmentDirect,
  ATTACHMENT_STORAGE_PREFIX,
} from '@/app/lib/space-attachment-transfer';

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
): Promise<ArrayBuffer> {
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

// Exportiert für space-image-transfer.ts (Plattform-Fallback über denselben
// Endpoint; der Server-Block ist als „nicht erweitern" markiert, darum kein
// eigener Endpoint — der gemintete Key landet im room-task-attachments/-
// Namensraum, was der Empfänger opak über die Ref nutzt).
export async function getPresignedUploadUrl(
  deviceId: string,
  spaceId: string,
  attachmentId: string,
  mimeType: string,
): Promise<{ url: string; s3Key: string }> {
  const res = await fetch(`${API_BASE}/room-task-attachments/upload-url`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Aregoland-Id': deviceId,
    },
    body: JSON.stringify({ spaceId, attachmentId, mimeType }),
  });
  if (!res.ok) throw new Error(`upload-url failed (${res.status})`);
  return res.json();
}

export async function getPresignedDownloadUrl(
  deviceId: string,
  s3Key: string,
): Promise<string> {
  const res = await fetch(`${API_BASE}/room-task-attachments/download-url`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Aregoland-Id': deviceId,
    },
    body: JSON.stringify({ s3Key }),
  });
  if (!res.ok) throw new Error(`download-url failed (${res.status})`);
  const data = await res.json();
  return data.url as string;
}

export async function deleteFromBucket(deviceId: string, s3Key: string): Promise<void> {
  const res = await fetch(`${API_BASE}/room-task-attachments/delete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Aregoland-Id': deviceId,
    },
    body: JSON.stringify({ s3Key }),
  });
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

export interface UploadAttachmentOptions {
  spaceId: string;
  file: File;
  uploadedBy: string;
}

/**
 * Lädt die Datei verschlüsselt zum Bucket und liefert das RoomTaskAttachment-
 * Metadatum, das dann in den RoomTask geschrieben + via Sync verteilt wird.
 */
export async function uploadRoomTaskAttachment(
  opts: UploadAttachmentOptions,
): Promise<RoomTaskAttachment> {
  const { spaceId, file, uploadedBy } = opts;
  if (!isAcceptedMimeType(file.type)) throw new UnsupportedMimeTypeError(file.type);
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
  } else {
    // Plattform-Fallback (CEO-Hartgrenze: bricht im Testfenster NICHT): kein
    // Haus-Anhang-Speicher / keine Brücke online → heutiger Server-signierter Weg.
    const presigned = await getPresignedUploadUrl(uploadedBy, spaceId, attachmentId, file.type);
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
  attachment: RoomTaskAttachment,
  viewerDeviceId: string,
): Promise<Blob> {
  let ciphertext: ArrayBuffer;
  if (attachment.provider) {
    // Haus-Speicher: client-direkt laden (Weg A/B). Die Bytes liegen NUR im
    // Haus-Speicher, NIE im Plattform-Eimer — ein Plattform-Fallback fände sie
    // nicht. Liefert der Direkt-Weg nichts (kein Geheimnis + keine Brücke online),
    // ist der Anhang gerade nicht abrufbar → klare Meldung statt 404-Rauschen.
    const blob = await downloadAttachmentDirect({
      spaceId: spaceIdFromStorageKey(attachment.s3Key),
      provider: attachment.provider,
      storageKey: attachment.s3Key,
      mimeType: 'application/octet-stream',
      size: attachment.size,
      requesterDeviceId: viewerDeviceId,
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
  return new Blob([plaintext], { type: attachment.mimeType });
}

export async function deleteRoomTaskAttachment(
  attachment: RoomTaskAttachment,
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
    });
    return;
  }
  // Plattform-Fallback / Alt-Anhänge: Server-Löschen (Uploader-Recht serverseitig).
  await deleteFromBucket(callerDeviceId, attachment.s3Key);
}

export function isImageAttachment(attachment: RoomTaskAttachment): boolean {
  return attachment.mimeType.startsWith('image/');
}

export function isPdfAttachment(attachment: RoomTaskAttachment): boolean {
  return attachment.mimeType === 'application/pdf';
}
