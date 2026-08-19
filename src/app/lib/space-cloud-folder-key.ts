/**
 * Aregoland — Haus-Wolke-Ordner-Schlüssel + ECIES-Wrapping (Aufgabe 418e,
 * Card 6.74 / 10.7).
 *
 * Additiver Pfad neben der MLS-Gruppen-Verschlüsselung (`space-cloud-crypto.ts`,
 * SCv1): Wenn der Gründer einen Ordner auf eine Untermenge (Rolle / einzelner
 * Nutzer) einschränkt, bekommt dieser Ordner einen EIGENEN Zufalls-Schlüssel
 * (AES-256). Dateien im Ordner werden mit diesem Ordner-Schlüssel verschlüsselt
 * (Blob-Layout `SFv1`), nicht mehr aus dem MLS-Exporter abgeleitet. Der Gründer
 * „verpackt" (wrappt) den Ordner-Schlüssel für jeden berechtigten Leser einzeln
 * per ECIES — dieselbe Technik wie die Patient-Kopie (`cross-owner-crypto.ts`,
 * PWv1): ephemeres ECDH-P-256-Keypair, ECDH gegen den Pubkey des Lesers,
 * HKDF-SHA-256 leitet den AES-GCM-Wrap-Schlüssel ab.
 *
 * Recht entziehen = neuer Ordner-Schlüssel (neue `keyId`), nur an die
 * verbleibende Menge gewrappt. Alte Dateien bleiben für den Entzogenen lesbar
 * (er hat den alten Schlüssel) — „wirkt für künftige Daten".
 *
 * ABGRENZUNG (418e / Schritt 1 von 5): NUR Krypto-Primitive. Die Verteilung der
 * gewrappten Schlüssel über die Haus-Sync ist Schritt 2; die Anbindung an
 * Upload/Download ist Schritt 3.
 *
 * Wrap-Blob (PWv1, aus `cross-owner-crypto.ts`) umhüllt diese Nutzlast:
 *   0          keyIdLen (1 Byte)
 *   1..N       keyId    (UTF-8, N = keyIdLen)
 *   N+1..N+32  keyBytes (rohes AES-256-Material)
 * keyId und keyBytes reisen so kryptographisch gebunden — der Server (der den
 * Wrap-Blob nur als undurchsichtige Bytes lagert) kann das `key_id`-Label nicht
 * gegen ein anderes Schlüssel-Material vertauschen.
 *
 * Datei-Blob-Layout `SFv1` (Space-Folder-key v1), analog SCv1:
 *   0..3   "SFv1"                 Magic
 *   4..15  IV     (12 Byte)        AES-GCM-IV
 *   16..   ciphertext + 16 GCM-Tag
 * Welche `keyId` eine Datei nutzt, hält der Datei-Metadatensatz fest (Schritt 3,
 * `space_cloud_files`), damit der Leser den passenden gecachten Ordner-Schlüssel
 * zieht — analog `mls_epoch` beim SCv1-Pfad.
 */
import { encryptForRecipient, decryptFromSender } from '@/app/lib/cross-owner-crypto';

export interface FolderKey {
  /** Zufällige Kennung dieser Schlüssel-Generation. Rotiert bei „Recht entziehen". */
  keyId: string;
  /** Rohes AES-256-Schlüsselmaterial (32 Byte). */
  keyBytes: Uint8Array;
}

const FOLDER_KEY_BYTES = 32; // AES-256
const KEY_ID_RANDOM_BYTES = 12;

const FMAGIC = new Uint8Array([0x53, 0x46, 0x76, 0x31]); // "SFv1"
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HEADER_LEN = FMAGIC.length + IV_BYTES;

function b64Encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Erzeugt einen frischen Ordner-Schlüssel (neue Generation). */
export function generateFolderKey(): FolderKey {
  if (!crypto?.getRandomValues) throw new Error('space_cloud_folder_key_no_random');
  const keyBytes = crypto.getRandomValues(new Uint8Array(FOLDER_KEY_BYTES));
  const idBytes = crypto.getRandomValues(new Uint8Array(KEY_ID_RANDOM_BYTES));
  const keyId = `fk-${b64Encode(idBytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  return { keyId, keyBytes };
}

/** Serialisiert `keyId` + `keyBytes` in eine gebundene Wrap-Nutzlast. */
function packFolderKeyPayload(folderKey: FolderKey): ArrayBuffer {
  const idBytes = new TextEncoder().encode(folderKey.keyId);
  if (idBytes.length > 255) throw new Error('space_cloud_folder_key_id_too_long');
  if (folderKey.keyBytes.length !== FOLDER_KEY_BYTES) {
    throw new Error('space_cloud_folder_key_bad_length');
  }
  const out = new Uint8Array(1 + idBytes.length + FOLDER_KEY_BYTES);
  out[0] = idBytes.length;
  out.set(idBytes, 1);
  out.set(folderKey.keyBytes, 1 + idBytes.length);
  return out.buffer;
}

function unpackFolderKeyPayload(buf: ArrayBuffer): FolderKey {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 1) throw new Error('space_cloud_folder_key_payload_empty');
  const idLen = bytes[0];
  if (bytes.length !== 1 + idLen + FOLDER_KEY_BYTES) {
    throw new Error('space_cloud_folder_key_payload_malformed');
  }
  const keyId = new TextDecoder().decode(bytes.slice(1, 1 + idLen));
  const keyBytes = bytes.slice(1 + idLen);
  return { keyId, keyBytes };
}

/**
 * Sender-Pfad (Gründer). Verpackt den Ordner-Schlüssel für genau einen Leser per
 * ECIES (PWv1). Ergebnis ist ein base64-String — der Server lagert ihn als
 * undurchsichtigen `wrapped_blob`.
 */
export async function wrapFolderKeyForRecipient(
  folderKey: FolderKey,
  recipientDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
): Promise<string> {
  const payload = packFolderKeyPayload(folderKey);
  const blob = await encryptForRecipient(recipientDeviceId, recipientPublicKeyJwk, payload);
  const buf = new Uint8Array(await blob.arrayBuffer());
  return b64Encode(buf);
}

/**
 * Empfänger-Pfad (Leser). Entpackt einen gewrappten Ordner-Schlüssel mit dem
 * eigenen Private-Key. Liefert `keyId` + `keyBytes` zurück — der Aufrufer cached
 * den Schlüssel lokal (Schritt 2).
 */
export async function unwrapFolderKey(
  wrappedBlobBase64: string,
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
): Promise<FolderKey> {
  const buf = b64Decode(wrappedBlobBase64);
  const plain = await decryptFromSender(myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]));
  return unpackFolderKeyPayload(plain);
}

async function importAesKey(folderKey: FolderKey, usages: KeyUsage[]): Promise<CryptoKey> {
  if (folderKey.keyBytes.length !== FOLDER_KEY_BYTES) {
    throw new Error('space_cloud_folder_key_bad_length');
  }
  return crypto.subtle.importKey(
    'raw', folderKey.keyBytes as BufferSource, { name: 'AES-GCM', length: 256 }, false, usages,
  );
}

/**
 * Verschlüsselt einen Klartext-Buffer mit dem Ordner-Schlüssel (Blob-Layout
 * `SFv1`). Analog `encryptSpaceFileForUpload`, aber Schlüssel = Ordner-Schlüssel
 * statt MLS-Exporter.
 *
 * `aad` (1215a) sind MITGEDECKTE Zusatz-Bytes: sie wandern NICHT in den Blob,
 * müssen beim Aufmachen aber Byte für Byte wieder anliegen — sonst schlägt die
 * Entschlüsselung fehl. So lässt sich ein Stück an seinen Platz binden (Eintrag,
 * laufende Nummer, Anzahl), und ein vertauschtes oder aus einem anderen Eintrag
 * untergeschobenes Stück fällt dort auf, wo es ankommt. Ohne Angabe bleibt alles
 * wie zuvor — dieselben Bytes, dieselbe Lesbarkeit für den Bestand (**S15**).
 */
export async function encryptFileWithFolderKey(
  folderKey: FolderKey,
  plaintext: ArrayBuffer,
  aad?: Uint8Array,
): Promise<Blob> {
  if (!crypto?.subtle) throw new Error('space_cloud_folder_key_subtle_unavailable');
  const key = await importAesKey(folderKey, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const params: AesGcmParams = { name: 'AES-GCM', iv: iv as BufferSource };
  if (aad) params.additionalData = aad as BufferSource;
  const ctBuf = await crypto.subtle.encrypt(params, key, plaintext);
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(HEADER_LEN + ct.length);
  let off = 0;
  out.set(FMAGIC, off); off += FMAGIC.length;
  out.set(iv, off); off += IV_BYTES;
  out.set(ct, off);
  return new Blob([out], { type: 'application/octet-stream' });
}

/**
 * Entschlüsselt einen `SFv1`-Blob mit dem (gecachten) Ordner-Schlüssel. `aad`
 * muss dasselbe sein wie beim Verschlüsseln (siehe oben), sonst gibt es nichts.
 */
export async function decryptFileWithFolderKey(
  folderKey: FolderKey,
  blob: Blob,
  aad?: Uint8Array,
): Promise<ArrayBuffer> {
  if (!crypto?.subtle) throw new Error('space_cloud_folder_key_subtle_unavailable');
  const buf = new Uint8Array(await blob.arrayBuffer());
  return decryptFolderKeyBytes(folderKey, buf, aad);
}

/**
 * Derselbe Weg, aber ab Bytes statt ab Blob — für den, der das Stück ohnehin
 * schon im Speicher hält (Regal-Stücke, 1215a). Spart die zweite Kopie, die
 * `blob.arrayBuffer()` anlegt.
 */
export async function decryptFolderKeyBytes(
  folderKey: FolderKey,
  buf: Uint8Array,
  aad?: Uint8Array,
): Promise<ArrayBuffer> {
  if (!crypto?.subtle) throw new Error('space_cloud_folder_key_subtle_unavailable');
  if (buf.length < HEADER_LEN + GCM_TAG_BYTES) throw new Error('space_cloud_folder_key_blob_too_small');
  for (let i = 0; i < FMAGIC.length; i++) {
    if (buf[i] !== FMAGIC[i]) throw new Error('space_cloud_folder_key_bad_magic');
  }
  const iv = buf.subarray(FMAGIC.length, FMAGIC.length + IV_BYTES);
  const ct = buf.subarray(HEADER_LEN);
  const key = await importAesKey(folderKey, ['decrypt']);
  const params: AesGcmParams = { name: 'AES-GCM', iv: iv as BufferSource };
  if (aad) params.additionalData = aad as BufferSource;
  return crypto.subtle.decrypt(params, key, ct as BufferSource);
}

/** True, wenn der Blob das `SFv1`-Magic trägt (Ordner-Schlüssel-Pfad). */
export function isFolderKeyBlob(buf: Uint8Array): boolean {
  if (buf.length < FMAGIC.length) return false;
  for (let i = 0; i < FMAGIC.length; i++) if (buf[i] !== FMAGIC[i]) return false;
  return true;
}

/** Schätzt die Klartext-Größe aus der verschlüsselten Größe (UI-Anzeige). */
export function plaintextSizeFromFolderEncrypted(encryptedSize: number): number {
  return Math.max(0, encryptedSize - HEADER_LEN - GCM_TAG_BYTES);
}

/**
 * 418m — Sentinel-„Ordner"-Id für den Space-Namens-Schlüssel kleiner Räume.
 *
 * Räume unter der MLS-Schwelle haben kein Gruppen-Secret; ihre Datei-/Ordner-
 * Namen liefen darum bisher Klartext (`space-cloud-crypto.ts`, sn1-Fallback) —
 * der Server sah sie. Statt eines pro-Ordner-Schlüssels (Ordner sind in kleinen
 * Räumen erst nach einem Upload mit einem Schlüssel versorgt, der Raum-Wurzel
 * fehlt einer ganz) bekommt der Raum EINEN Namens-Schlüssel — analog zum
 * einen Per-Epoch-MLS-Schlüssel, der bei großen Räumen alle Namen deckt. Er
 * lebt in der bestehenden Ordner-Schlüssel-Infrastruktur (Cache + Verteilung)
 * unter dieser Sentinel-Id. Echte Ordner tragen server-vergebene IDs, die nie
 * mit diesem Wert kollidieren.
 */
export const SPACE_NAME_FOLDER_ID = '__space-names__';

const NAME_PREFIX_FN1 = 'enc:fn1:';

/** True, wenn der gespeicherte Name mit einem Ordner-Schlüssel verschlüsselt ist
 *  (Format `enc:fn1:<keyId>:<base64>`). Abgrenzung zum MLS-Namen (`enc:sn1:`). */
export function isFolderKeyName(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_FN1);
}

/** Zieht die `keyId` aus einem `enc:fn1:`-Namen — der Leser lädt damit den
 *  passenden gecachten Schlüssel. `null`, wenn der String kein fn1-Name ist. */
export function folderKeyIdFromName(stored: string): string | null {
  if (!isFolderKeyName(stored)) return null;
  const rest = stored.slice(NAME_PREFIX_FN1.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) return null; // keyId darf nicht leer sein
  return rest.slice(0, sep);
}

/**
 * Verschlüsselt einen Datei-/Ordner-Namen mit dem Ordner-Schlüssel (analog zum
 * Inhalt, SFv1, aber als String-Format). Die `keyId` reist im Klartext-Präfix
 * mit, damit der Leser den passenden gecachten Schlüssel zieht — wie die `epoch`
 * beim MLS-Namen (`enc:sn1:`).
 *
 * Format: `enc:fn1:` + keyId + `:` + base64( IV(12) || ciphertext+GCM-Tag ).
 */
export async function encryptNameWithFolderKey(folderKey: FolderKey, name: string): Promise<string> {
  if (!crypto?.subtle) throw new Error('space_cloud_folder_key_subtle_unavailable');
  if (folderKey.keyId.includes(':')) throw new Error('space_cloud_folder_key_id_has_colon');
  const key = await importAesKey(folderKey, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(name) as BufferSource,
  );
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return `${NAME_PREFIX_FN1}${folderKey.keyId}:${b64Encode(out)}`;
}

/** Entschlüsselt einen `enc:fn1:`-Namen mit dem (gecachten) Ordner-Schlüssel. */
export async function decryptNameWithFolderKey(folderKey: FolderKey, stored: string): Promise<string> {
  if (!crypto?.subtle) throw new Error('space_cloud_folder_key_subtle_unavailable');
  if (!isFolderKeyName(stored)) throw new Error('space_cloud_folder_key_name_not_fn1');
  const rest = stored.slice(NAME_PREFIX_FN1.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) throw new Error('space_cloud_folder_key_name_malformed');
  const raw = b64Decode(rest.slice(sep + 1));
  if (raw.length < IV_BYTES + GCM_TAG_BYTES) throw new Error('space_cloud_folder_key_name_too_small');
  const key = await importAesKey(folderKey, ['decrypt']);
  const iv = raw.slice(0, IV_BYTES);
  const ct = raw.slice(IV_BYTES);
  const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(ptBuf);
}
