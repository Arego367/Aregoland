/**
 * Aregoland — Datei-Signatur-API (Aufgabe 1229a, Card 10.8)
 *
 * Wrapper um die /file-signature-Endpoints. Cross-Cutting für Nutzer-Wolke
 * (owner_type='user') und Haus-Wolke (owner_type='space'). Foundation der
 * EUDI-QES-Schicht — bis die echte EUDI-Wallet kommt, signiert die
 * Aregoland-ECDSA-Identität selbst und das Feld `eudi_hash_status` trägt
 * `aregoland_stub`. Validator-UI (Sub b) liest den Status und zeigt
 * „Vorläufige Aregoland-Signatur" statt „Qualifizierte Signatur (QES)".
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export type FileSignatureOwnerType = 'user' | 'space';
export type FileSignatureFormat = 'pades' | 'detached';
export type EudiHashStatus = 'aregoland_stub' | 'qes';

export interface FileSignature {
  id: string;
  file_id: string;
  owner_type: FileSignatureOwnerType;
  owner_id: string;
  signer_device_id: string;
  signature_format: FileSignatureFormat;
  file_hash: string;
  signature_blob: string;
  eudi_hash: string;
  eudi_hash_status: EudiHashStatus;
  signed_at: string;
}

async function jsonOrThrow(res: Response, op: string): Promise<unknown> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`${op}: non-json response (status ${res.status}, content-type "${ct}")`);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`${op}: ${data?.error ?? res.status}`);
  return data;
}

/** SHA-256-Hash des Datei-Inhalts als Base64. Der Server sieht die Bytes nie,
 *  deshalb wird der Hash client-seitig gebildet. */
export async function computeFileHash(bytes: ArrayBuffer): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  const bin = String.fromCharCode(...new Uint8Array(buf));
  return btoa(bin);
}

/** PAdES für PDFs, Detached für alles andere. Foundation der Format-Wahl. */
export function pickSignatureFormat(mimeType: string | null | undefined): FileSignatureFormat {
  return (mimeType || '').toLowerCase() === 'application/pdf' ? 'pades' : 'detached';
}

/** Eine Datei signieren. `fileBytes` ist der Klartext-Inhalt (nach lokalem
 *  Decrypt) — der Hash bindet die Signatur an genau diesen Inhalt. */
export async function signFile(
  signingKey: SigningKey,
  args: {
    ownerType: FileSignatureOwnerType;
    ownerId: string;
    fileId: string;
    signerDeviceId: string;
    fileBytes: ArrayBuffer;
    mimeType?: string | null;
  },
): Promise<FileSignature> {
  const fileHash = await computeFileHash(args.fileBytes);
  const signatureFormat = pickSignatureFormat(args.mimeType);
  const timestamp = Date.now();
  const canonical =
    `file-sign|${args.ownerType}|${args.ownerId}|${args.fileId}|${args.signerDeviceId}|${fileHash}|${signatureFormat}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/file-signature`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': args.signerDeviceId },
    body: JSON.stringify({
      owner_type: args.ownerType,
      owner_id: args.ownerId,
      file_id: args.fileId,
      signer_device_id: args.signerDeviceId,
      signature_format: signatureFormat,
      file_hash: fileHash,
      signature,
      timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'signFile') as { signature: FileSignature };
  return data.signature;
}

export async function listFileSignatures(
  callerDeviceId: string,
  ownerType: FileSignatureOwnerType,
  ownerId: string,
  fileId: string,
): Promise<FileSignature[]> {
  const url = `${BASE}/file-signature?owner_type=${encodeURIComponent(ownerType)}`
    + `&owner_id=${encodeURIComponent(ownerId)}`
    + `&file_id=${encodeURIComponent(fileId)}`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': callerDeviceId } });
  const data = await jsonOrThrow(res, 'listFileSignatures') as { signatures?: FileSignature[] };
  return Array.isArray(data.signatures) ? data.signatures : [];
}

export async function deleteFileSignature(
  signingKey: SigningKey,
  signerDeviceId: string,
  signatureId: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `file-signature-delete|${signatureId}|${signerDeviceId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/file-signature/${encodeURIComponent(signatureId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': signerDeviceId },
    body: JSON.stringify({
      signer_device_id: signerDeviceId,
      signature,
      timestamp,
    }),
  });
  await jsonOrThrow(res, 'deleteFileSignature');
}

/** Detached-Signatur-Datei (`.sig`-JSON) für den Empfänger.
 *  1248b: Blob enthält zusätzlich `signer_public_key_jwk`, damit die
 *  öffentliche Verifier-Seite (aregoland.eu/signatur-pruefen) komplett ohne
 *  Aregoland-API-Zugriff prüfen kann. */
export async function downloadSignatureBlobUrl(
  callerDeviceId: string,
  signatureId: string,
): Promise<FileSignature & { format: string; signer_public_key_jwk: JsonWebKey | null }> {
  const res = await fetch(`${BASE}/file-signature/${encodeURIComponent(signatureId)}/blob`, {
    headers: { 'x-aregoland-id': callerDeviceId },
  });
  return (await jsonOrThrow(res, 'downloadSignatureBlob')) as FileSignature & {
    format: string;
    signer_public_key_jwk: JsonWebKey | null;
  };
}

/** 1248a / 374c: Anzeigenamen-Lookup für die Validator-Dialoge. Nutzt den
 *  reinen Namens-Endpunkt `/directory/name` (nur display_name, kein Schlüssel) —
 *  der frühere `/directory/public-key` ist mit 374 ausgemustert (Verzeichnis
 *  hält Name + ID, keinen Krypto-Vorrat). Fail-soft: leerer String bei
 *  unbekannter ID oder Netzfehler, damit der Dialog bei einem fehlenden Eintrag
 *  nicht ganz blank wird. */
export async function lookupSignerDisplayName(deviceId: string): Promise<string> {
  try {
    const res = await fetch(
      `${BASE}/directory/name?device_id=${encodeURIComponent(deviceId)}`,
    );
    if (!res.ok) return '';
    const data = (await res.json()) as { display_name?: string };
    return (data.display_name || '').trim();
  } catch {
    return '';
  }
}
