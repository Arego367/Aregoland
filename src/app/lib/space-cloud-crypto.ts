/**
 * Aregoland — Haus-Wolke-E2E-Krypto (Aufgabe 1224a, Card 6.74 / 10.7 Phase 2)
 *
 * Anders als die Nutzer-Wolke (Sub c, `cloud-crypto.ts`) gibt es bei der
 * Haus-Wolke keinen nutzer-eigenen Master-Key — der Schlüssel muss zwischen
 * allen Mitgliedern des Hauses geteilt sein. Lösung: der Schlüssel wird via
 * `mlsExporter` aus dem MLS-Exporter-Secret der Haus-Gruppe (Card 6.27)
 * abgeleitet. Jedes Mitglied bekommt das Secret automatisch über `Welcome`
 * beim Beitritt, neue Schlüssel kommen mit jedem MLS-Commit (Forward
 * Secrecy: nach `Remove` kann der entfernte Account neue Files nicht mehr
 * lesen).
 *
 * Per-Epoch-Schlüssel: `mlsExporter(exporterSecret_E, 'aregoland/space-cloud/
 * file-key/v1', context, 32, ciphersuite)` mit `context =
 * "space=<id>|epoch=<n>"`. Ergebnis ist ein deterministisches AES-GCM-256-
 * Schlüsselmaterial — jedes Mitglied im selben Raum, das die Epoch E
 * miterlebt hat, leitet denselben Schlüssel ab.
 *
 * Damit alte Dateien dauerhaft lesbar bleiben (für die Members, die zum
 * Zeitpunkt der Verschlüsselung in der Gruppe waren), schreibt
 * `group-manager.persistState` bei jedem Epoch-Übergang das Exporter-Secret
 * in den `cloud-exporter-cache` (IndexedDB). Der Decrypt-Pfad sucht nach
 * der Datei-Epoch (Server-seitig in `space_cloud_files.mls_epoch`
 * persistiert).
 *
 * Blob-Layout `SCv1` (Space-Cloud v1):
 *   0..3     "SCv1"                  Magic
 *   4..15    IV     (12 Byte)         IV für AES-GCM
 *   16..     ciphertext + 16 Byte GCM-Tag
 *
 * 2957 D2 — `SCv2`: same layout, magic "SCv2", and the AES-GCM additional
 * data binds the blob to its place (`bindingAad`: space, folder, file id). A
 * blob copied under another file, folder or house no longer opens there. New
 * uploads are written as SCv2; SCv1 blobs keep decrypting without AAD. The
 * folder-key path gets the same binding as `SFv2` (below), names as
 * `enc:sn2:` / `enc:fn2:`.
 *
 * Gesamt-Overhead 32 Byte pro Datei. Kein gewrappter File-Key wie bei
 * `WCv1`/Nutzer-Wolke — der Schlüssel selbst wird per Epoch deterministisch
 * abgeleitet, jeder berechtigte Reader leitet ihn lokal ab.
 *
 * Räume unter der MLS-Schwelle (Card 6.27) haben keinen MLS-Group-State und
 * damit kein Exporter-Secret — die laden über den Ordner-Schlüssel-Pfad hoch
 * (`space-cloud-folder-key.ts`, Blob-Magic `SFv1`, `folder_key_id` gesetzt,
 * `mls_epoch = null`, seit 418g). Datei-Inhalt geht damit IMMER verschlüsselt
 * zum Speicher; echten Klartext gibt es nur noch bei Alt-Dateien von vor 418g.
 */
import { loadMls, getMlsRegistrationId } from '@/app/lib/mls';
import { DEFAULT_MLS_CIPHERSUITE_NAME } from '@/app/lib/mls/ciphersuite';
import { loadMlsGroupRecord, base64ToBytes } from '@/app/lib/mls/group-store';
import {
  cacheEpochSecret,
  loadEpochSecret,
  type CachedEpochSecret,
} from '@/app/lib/mls/cloud-exporter-cache';
import {
  SPACE_NAME_FOLDER_ID,
  isFolderKeyName,
  folderKeyIdFromName,
  decryptNameWithFolderKey,
  generateFolderKey,
  decryptFileWithFolderKey,
  type FolderKey,
} from '@/app/lib/space-cloud-folder-key';
import { distributeFolderKey } from '@/app/lib/space-cloud-folder-key-sync';
import { loadLatestFolderKey, loadFolderKey } from '@/app/lib/space-cloud-folder-key-cache';
import { folderRestrictedForForwarding } from '@/app/lib/space-cloud-folder-share-policy';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import { readSpaceRecords, type SpaceIndexFolderRecord } from '@/app/lib/space-cloud-index-sync';

const MAGIC = new Uint8Array([0x53, 0x43, 0x76, 0x31]); // "SCv1"
/** 2957 D2: MLS blob with AAD binding (`bindingAad`). */
const MAGIC_V2 = new Uint8Array([0x53, 0x43, 0x76, 0x32]); // "SCv2"
/** 2957 D2: folder-key blob with AAD binding; layout as SFv1. */
const FOLDER_MAGIC_V2 = new Uint8Array([0x53, 0x46, 0x76, 0x32]); // "SFv2"
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HEADER_LEN = MAGIC.length + IV_BYTES;

/**
 * 2957 D2: Where a house cloud ciphertext belongs. Bound into the AES-GCM
 * additional data of every new ciphertext (`bindingAad`), so it only opens at
 * exactly this place. A file never changes its folder (there is no file move;
 * moving a folder changes its parent, not the files' `folder_id`) and keeps its
 * id across versions and restores, so all three stay stable for its lifetime.
 */
export interface SpaceCloudBinding {
  /** What the ciphertext is: the file body or a stored name. */
  kind: 'file' | 'file-name' | 'folder-name';
  /** Folder the record lives in; '' where there is none (folder names). */
  folderId: string;
  /** File id (body / file name) or folder id (folder name). */
  recordId: string;
}

const AAD_LABEL = 'aregoland/space-cloud/aad/v2';

/** 2957 D2: The AAD bytes — a JSON array, so no id can shift a field boundary. */
function bindingAad(spaceId: string, bind: SpaceCloudBinding): Uint8Array {
  if (!spaceId || !bind.recordId) throw new Error('space_cloud_crypto_binding_incomplete');
  return new TextEncoder().encode(JSON.stringify([AAD_LABEL, bind.kind, spaceId, bind.folderId, bind.recordId]));
}

/** 2957 D2: AES-GCM over `plaintext` with AAD → IV(12) || ct+tag. */
async function sealBound(key: CryptoKey, plaintext: BufferSource, aad: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource }, key, plaintext,
  ));
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return out;
}

/** 2957 D2: Opens IV(12) || ct+tag. `aad` null = legacy form without AAD. */
async function openSealed(key: CryptoKey, ivAndCt: Uint8Array, aad: Uint8Array | null): Promise<ArrayBuffer> {
  const iv = ivAndCt.subarray(0, IV_BYTES);
  const ct = ivAndCt.subarray(IV_BYTES);
  const params: AesGcmParams = { name: 'AES-GCM', iv: iv as BufferSource };
  if (aad) params.additionalData = aad as BufferSource;
  return crypto.subtle.decrypt(params, key, ct as BufferSource);
}

function withMagic(magic: Uint8Array, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(magic.length + body.length);
  out.set(magic, 0);
  out.set(body, magic.length);
  return out;
}

/** 2957 D2: AES key from a folder key (same check as `space-cloud-folder-key.ts`). */
async function importFolderAesKey(folderKey: FolderKey): Promise<CryptoKey> {
  if (folderKey.keyBytes.length !== 32) throw new Error('space_cloud_folder_key_bad_length');
  return crypto.subtle.importKey(
    'raw', folderKey.keyBytes as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** 2957 D2: Folder-key body in the bound form `SFv2`. */
async function encryptFileWithFolderKeyBound(
  folderKey: FolderKey, spaceId: string, plaintext: ArrayBuffer, bind: SpaceCloudBinding,
): Promise<Blob> {
  const key = await importFolderAesKey(folderKey);
  const sealed = await sealBound(key, plaintext, bindingAad(spaceId, bind));
  return new Blob([withMagic(FOLDER_MAGIC_V2, sealed) as BlobPart], { type: 'application/octet-stream' });
}

/** 2957 D2: Folder-key body — `SFv2` with the binding, `SFv1` as before. */
async function decryptFolderKeyBody(
  folderKey: FolderKey, spaceId: string, raw: Blob, bind: SpaceCloudBinding,
): Promise<ArrayBuffer> {
  const buf = new Uint8Array(await raw.arrayBuffer());
  if (buf.length >= HEADER_LEN + GCM_TAG_BYTES && startsWithMagic(buf, FOLDER_MAGIC_V2)) {
    const key = await importFolderAesKey(folderKey);
    return openSealed(key, buf.subarray(FOLDER_MAGIC_V2.length), bindingAad(spaceId, bind));
  }
  return decryptFileWithFolderKey(folderKey, new Blob([buf as BlobPart]));
}

const KEY_LABEL = 'aregoland/space-cloud/file-key/v1';

function exporterContext(spaceId: string, epoch: number): Uint8Array {
  return new TextEncoder().encode(`space=${spaceId}|epoch=${epoch}`);
}

async function deriveAesKey(
  exporterSecret: Uint8Array,
  spaceId: string,
  epoch: number,
  ciphersuiteName: string,
): Promise<CryptoKey> {
  const mls = await loadMls();
  const cs = await mls.getCiphersuiteImpl(mls.getCiphersuiteFromName(ciphersuiteName as Parameters<typeof mls.getCiphersuiteFromName>[0]));
  const raw = await mls.mlsExporter(exporterSecret, KEY_LABEL, exporterContext(spaceId, epoch), 32, cs);
  return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** True, wenn dieses Gerät einen MLS-Group-State für den Haus-Raum hat —
 *  damit ist der MLS-Exporter-Pfad (SCv1) nutzbar. False bei Räumen unter der
 *  MLS-Schwelle — die verschlüsseln über den Ordner-Schlüssel-Pfad (SFv1,
 *  `space-cloud-folder-key.ts`). */
export async function hasSpaceCloudKey(spaceId: string): Promise<boolean> {
  // `false` means "this house has no MLS group here" — and only that. A failing
  // store or a failing Signal start used to read as `false` too, and the upload
  // then silently minted a folder key in a large house (a different encryption
  // path than the house uses). Such an error now reaches the caller.
  const registrationId = await getMlsRegistrationId(spaceId);
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  return rec != null;
}

/** Verschlüsselt einen Klartext-Buffer mit dem aktuell gültigen
 *  MLS-Epoch-Schlüssel des Haus-Raums. Wirft `space_cloud_crypto_no_mls_group`,
 *  wenn kein lokaler MLS-State da ist — der UI-Pfad prüft vorher
 *  `hasSpaceCloudKey` und nimmt sonst den Ordner-Schlüssel-Pfad
 *  (`resolveUploadEncryption`, weiter unten in dieser Datei). */
export async function encryptSpaceFileForUpload(
  spaceId: string,
  plaintext: ArrayBuffer,
  bind: SpaceCloudBinding,
): Promise<{ blob: Blob; epoch: number }> {
  const registrationId = await getMlsRegistrationId(spaceId);
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  if (!rec) throw new Error('space_cloud_crypto_no_mls_group');
  const epoch = rec.epoch;
  // Cache-Hit ist Pflicht: `persistState` legt bei jedem Group-Save das
  // Exporter-Secret hier ab, also muss es für die eigene aktuelle Epoche
  // immer da sein. Wenn nicht, ist der Cache aus dem Tritt (z. B. IDB
  // wurde manuell geleert) — wir signalisieren das ehrlich.
  let cached = await loadEpochSecret(spaceId, epoch);
  if (!cached) {
    // Selbstheilungs-Pfad: Exporter-Secret aus dem aktuellen Group-State
    // re-importieren und cachen.
    const refreshed = await reCacheCurrentExporterFromState(spaceId, registrationId);
    if (!refreshed) throw new Error('space_cloud_crypto_no_exporter_cached');
    cached = refreshed;
  }
  const key = await deriveAesKey(
    base64ToBytes(cached.exporterSecretBase64),
    spaceId,
    epoch,
    cached.ciphersuiteName,
  );
  // 2957 D2: new blobs are SCv2 — bound to space, folder and file.
  const sealed = await sealBound(key, plaintext, bindingAad(spaceId, bind));
  return { blob: new Blob([withMagic(MAGIC_V2, sealed) as BlobPart], { type: 'application/octet-stream' }), epoch };
}

/** Entschlüsselt einen heruntergeladenen Blob — die Server-Datei-Metadaten
 *  bringen `mls_epoch` mit, das hier hineingereicht wird. Wirft
 *  `space_cloud_crypto_no_exporter_for_epoch`, wenn dieses Gerät den
 *  Schlüssel für die Epoch nie gesehen hat (z. B. Beitritt erfolgte später
 *  — dann ist die Datei bewusst nicht lesbar, MLS-FS-Garantie). */
export async function decryptSpaceFileDownload(
  spaceId: string,
  blob: Blob,
  epoch: number,
  bind: SpaceCloudBinding,
): Promise<ArrayBuffer> {
  const cached = await loadEpochSecret(spaceId, epoch);
  if (!cached) throw new Error('space_cloud_crypto_no_exporter_for_epoch');
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < HEADER_LEN + GCM_TAG_BYTES) throw new Error('space_cloud_crypto_blob_too_small');
  // 2957 D2: SCv2 opens only with its binding; SCv1 (before 2957) without AAD.
  let aad: Uint8Array | null;
  if (startsWithMagic(buf, MAGIC_V2)) aad = bindingAad(spaceId, bind);
  else if (startsWithMagic(buf, MAGIC)) aad = null;
  else throw new Error('space_cloud_crypto_bad_magic');
  const key = await deriveAesKey(
    base64ToBytes(cached.exporterSecretBase64),
    spaceId,
    epoch,
    cached.ciphersuiteName,
  );
  return openSealed(key, buf.subarray(MAGIC.length), aad);
}

/** Schätzt die Klartext-Größe aus der verschlüsselten Größe (UI-Anzeige). */
export function plaintextSizeFromEncrypted(encryptedSize: number): number {
  return Math.max(0, encryptedSize - HEADER_LEN - GCM_TAG_BYTES);
}

/**
 * 366e — Haus-Wolke-Namen-Verschlüsselung (Grundsatz „Server sieht nur
 * Ciphertext"). Datei-/Ordner-Namen werden mit demselben Per-Epoch-MLS-
 * Schlüssel wie der Inhalt verschlüsselt. Die Epoch wird im String mitgeführt
 * (Ordner haben keine `mls_epoch`-Spalte), sodass der Lesepfad den richtigen
 * Schlüssel ableiten kann.
 *
 * Format: `enc:sn1:` + <epoch> + `:` + base64( IV(12) || ciphertext+GCM-Tag ).
 *
 * 418m — Kleine Räume (unter der MLS-Schwelle, kein Group-State) haben keinen
 * Epoch-Schlüssel. Statt des früheren Klartext-Fallbacks nutzen sie jetzt den
 * Space-Namens-Schlüssel (`SPACE_NAME_FOLDER_ID`, ein Ordner-Schlüssel in der
 * 418f-Infrastruktur), Format `enc:fn1:<keyId>:<base64>`. Damit sieht der Server
 * auch in kleinen Räumen keine Namen mehr — das letzte Klartext-Loch der Wolke.
 * Echter Klartext bleibt nur noch für Alt-Daten ohne Präfix. Der Schlüssel wird
 * vom Gründer über die Haus-Sync verteilt (`ensureSpaceNameKey`, Aufrufer-Seite);
 * ist er beim Verschlüsseln nicht da, wirft `encryptSpaceCloudName` einen
 * Fehler (`space_cloud_crypto_no_name_key`, fail-closed) — sollte nie feuern,
 * weil der Aufrufer vorher `ensureSpaceNameKey` abwartet.
 */
const NAME_PREFIX_SN1 = 'enc:sn1:';
/**
 * 2957 D2: The bound name forms — same layout as `enc:sn1:` / `enc:fn1:`, but
 * the AES-GCM additional data carries `bindingAad` (space, folder, record id).
 * A name copied onto another record no longer opens. New names are written
 * this way; sn1/fn1 names keep decrypting without AAD.
 */
const NAME_PREFIX_SN2 = 'enc:sn2:';
const NAME_PREFIX_FN2 = 'enc:fn2:';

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

export function isEncryptedSpaceCloudName(stored: string): boolean {
  return typeof stored === 'string' && (stored.startsWith(NAME_PREFIX_SN1) || stored.startsWith(NAME_PREFIX_SN2));
}

export async function encryptSpaceCloudName(spaceId: string, name: string, bind: SpaceCloudBinding): Promise<string> {
  const registrationId = await getMlsRegistrationId(spaceId);
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  if (!rec) {
    // 418m: Kleiner Raum ohne MLS → Space-Namens-Schlüssel (fn1). Der Aufrufer
    // (`ensureSpaceNameKey`) hat ihn vorher erzeugt + verteilt; ist er trotzdem
    // nicht da, wird geworfen (fail-closed) — nie still einen Klartext-Namen
    // zum Server schicken (660j-Härtung, ersetzt den alten Klartext-Fallback).
    const nameKey = await loadLatestFolderKey(spaceId, SPACE_NAME_FOLDER_ID);
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    // 2957 D2: bound form `enc:fn2:<keyId>:` (the key id travels as in fn1).
    if (nameKey.keyId.includes(':')) throw new Error('space_cloud_folder_key_id_has_colon');
    const key = await importFolderAesKey(nameKey);
    const sealed = await sealBound(key, new TextEncoder().encode(name) as BufferSource, bindingAad(spaceId, bind));
    return `${NAME_PREFIX_FN2}${nameKey.keyId}:${b64Encode(sealed)}`;
  }
  const epoch = rec.epoch;
  let cached = await loadEpochSecret(spaceId, epoch);
  if (!cached) {
    const refreshed = await reCacheCurrentExporterFromState(spaceId, registrationId);
    if (!refreshed) throw new Error('space_cloud_crypto_no_exporter_cached');
    cached = refreshed;
  }
  const key = await deriveAesKey(
    base64ToBytes(cached.exporterSecretBase64), spaceId, epoch, cached.ciphersuiteName,
  );
  // 2957 D2: bound form `enc:sn2:<epoch>:`.
  const sealed = await sealBound(key, new TextEncoder().encode(name) as BufferSource, bindingAad(spaceId, bind));
  return `${NAME_PREFIX_SN2}${epoch}:${b64Encode(sealed)}`;
}

export async function decryptSpaceCloudName(spaceId: string, stored: string, bind: SpaceCloudBinding): Promise<string> {
  if (typeof stored === 'string' && stored.startsWith(NAME_PREFIX_FN2)) {
    // 2957 D2: bound small-room name.
    const rest = stored.slice(NAME_PREFIX_FN2.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) throw new Error('space_cloud_crypto_name_bad_key_id');
    const nameKey = await loadFolderKey(spaceId, SPACE_NAME_FOLDER_ID, rest.slice(0, sep));
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    const raw = b64Decode(rest.slice(sep + 1));
    if (raw.length < IV_BYTES + GCM_TAG_BYTES) throw new Error('space_cloud_crypto_name_too_small');
    const key = await importFolderAesKey(nameKey);
    return new TextDecoder().decode(await openSealed(key, raw, bindingAad(spaceId, bind)));
  }
  if (isFolderKeyName(stored)) {
    // 418m: kleiner Raum, Name mit dem Space-Namens-Schlüssel verschlüsselt.
    const keyId = folderKeyIdFromName(stored);
    if (!keyId) throw new Error('space_cloud_crypto_name_bad_key_id');
    const nameKey = await loadFolderKey(spaceId, SPACE_NAME_FOLDER_ID, keyId);
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    return decryptNameWithFolderKey(nameKey, stored);
  }
  if (!isEncryptedSpaceCloudName(stored)) return stored; // Klartext-Fallback / Alt-Daten
  const bound = stored.startsWith(NAME_PREFIX_SN2);
  const rest = stored.slice(bound ? NAME_PREFIX_SN2.length : NAME_PREFIX_SN1.length);
  const sep = rest.indexOf(':');
  if (sep < 0) throw new Error('space_cloud_crypto_name_malformed');
  // Digits only: `parseInt` accepted "12abc" and "-3" as epochs.
  const epochText = rest.slice(0, sep);
  if (!/^\d{1,15}$/.test(epochText)) throw new Error('space_cloud_crypto_name_bad_epoch');
  const epoch = Number(epochText);
  const raw = b64Decode(rest.slice(sep + 1));
  if (raw.length < IV_BYTES + GCM_TAG_BYTES) throw new Error('space_cloud_crypto_name_too_small');
  const cached = await loadEpochSecret(spaceId, epoch);
  if (!cached) throw new Error('space_cloud_crypto_no_exporter_for_epoch');
  const key = await deriveAesKey(
    base64ToBytes(cached.exporterSecretBase64), spaceId, epoch, cached.ciphersuiteName,
  );
  const ptBuf = await openSealed(key, raw, bound ? bindingAad(spaceId, bind) : null);
  return new TextDecoder().decode(ptBuf);
}

// Selbstheilung: Wenn der Exporter-Cache leer ist (IDB-Reset o. ä.) versucht
// dieser Pfad, das Secret aus dem aktuellen Group-State zu rekonstruieren.
// Hilft nur für die *aktuelle* Epoch — alte Epochen können nicht zurückgeholt
// werden, weil ts-mls den `keySchedule` nur für die aktuelle Epoch hält.
async function reCacheCurrentExporterFromState(
  spaceId: string,
  registrationId: number,
): Promise<CachedEpochSecret | null> {
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  if (!rec) return null;
  try {
    const mls = await loadMls();
    const decoded = mls.decodeGroupState(base64ToBytes(rec.encodedState), 0);
    const state = Array.isArray(decoded) ? decoded[0] : decoded;
    const exporterSecret = state?.keySchedule?.exporterSecret;
    if (!exporterSecret || exporterSecret.length === 0) return null;
    await cacheEpochSecret({
      spaceId,
      epoch: rec.epoch,
      exporterSecret,
      ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME,
    });
    return await loadEpochSecret(spaceId, rec.epoch);
  } catch {
    return null;
  }
}

// ── 418g: Welcher Verschlüsselungs-Pfad gilt für einen Upload? ──────────────
//
// 1257ae: Diese Entscheidung sass als `useCallback` IN `SpaceCloudTab.tsx` und
// war damit nicht prüfbar — die Komponente braucht ein DOM, `npx tsx` bricht an
// ihr ab. Ein DOM nachzubauen wäre das falsche Mittel gewesen: das Geprüfte ist
// reine Entscheidungs-Logik, keine Oberfläche. Sie lebt jetzt hier; die
// Komponente ruft sie nur noch auf.

export interface UploadEncryption {
  /** Der fertig verschlüsselte Körper, so wie er zum Speicher geht. */
  body: Blob;
  /** Gesetzt auf dem MLS-Pfad (SCv1) — sonst null. */
  mlsEpoch: number | null;
  /** Gesetzt auf dem Ordner-Schlüssel-Pfad (SFv1) — sonst null. */
  folderKeyId: string | null;
}

/** The folder and its ancestors in the house index, nearest first (cycle-safe). */
function spaceFolderChain(spaceId: string, folderId: string): string[] {
  const parentOf = new Map<string, string | null>();
  for (const f of readSpaceRecords<SpaceIndexFolderRecord>('folder', spaceId)) parentOf.set(f.id, f.parentFolderId ?? null);
  const chain = [folderId];
  for (let cur = parentOf.get(folderId) ?? null; cur && !chain.includes(cur); cur = parentOf.get(cur) ?? null) {
    chain.push(cur);
  }
  return chain;
}

/**
 * Wahl des Verschlüsselungs-Pfads für einen Upload in `folderId`. Die
 * REIHENFOLGE ist die Aussage — sie darf sich nicht verschieben:
 *
 *  1) Liegt ein Ordner-Schlüssel im Cache (eingeschränkter Ordner ODER bereits
 *     verschlüsselter Klein-Raum-Ordner), wird damit verschlüsselt (SFv1).
 *     Zuerst, weil ein eingeschränkter Ordner sonst über den raum-weiten
 *     MLS-Schlüssel liefe — und damit für JEDEN im Raum lesbar wäre.
 *  2) Sonst, hat der Raum eine MLS-Gruppe → MLS-Exporter-Pfad (SCv1).
 *  3) Sonst (kleiner Raum ohne MLS) — Teil-B-Klartext-Loch schliessen: der
 *     Gründer erzeugt einen Ordner-Schlüssel, verteilt ihn über die Haus-Sync
 *     an alle Mitglieder und verschlüsselt damit. Kein Klartext am Speicher,
 *     unabhängig von der Raumgrösse.
 *
 * Es gibt KEINEN vierten Zweig: fällt einer der drei aus, wird geworfen, nicht
 * Klartext abgelegt.
 */
export async function resolveUploadEncryption(args: {
  spaceId: string;
  folderId: string;
  /** 2957 D2: id of the file record the body is for — bound into the AAD. */
  fileId: string;
  plaintext: ArrayBuffer;
  /** Gerät des Verteilers (Gründer) — nur für Pfad 3. */
  founderDeviceId: string;
  /** Alle Mitglieder des Hauses — nur für Pfad 3. */
  recipientDeviceIds: string[];
  /** Hat dieses Gerät einen Signier-Schlüssel? Ohne ihn gibt es Pfad 3 nicht. */
  canDistribute: boolean;
}): Promise<UploadEncryption> {
  const { spaceId, folderId, plaintext } = args;
  // 2957 D2: every path writes the bound form (SFv2 / SCv2).
  const bind: SpaceCloudBinding = { kind: 'file', folderId, recordId: args.fileId };

  // 1) Ordner-Schlüssel im Cache → SFv2. 2949r: auch der eines Vorfahren — ein
  // Unterordner eines eingeschränkten Ordners bekam sonst den haus-weiten
  // Schlüssel und war für alle lesbar. Ist ein Ordner der Kette eingeschränkt
  // (Merker oder unterschriebene Haus-Regel), gewinnt der nächste davon.
  const chain = spaceFolderChain(spaceId, folderId);
  // 3835cp: the house's folder policies are the core's — wait for its cards module.
  if (!cardsReady()) await whenCards();
  const restricted = chain.find((f) => folderRestrictedForForwarding(spaceId, f));
  let existing = restricted ? await loadLatestFolderKey(spaceId, restricted) : null;
  if (restricted && !existing) throw new Error('space_cloud_folder_key_missing');
  for (const f of chain) {
    if (existing) break;
    existing = await loadLatestFolderKey(spaceId, f);
  }
  if (existing) {
    const body = await encryptFileWithFolderKeyBound(existing, spaceId, plaintext, bind);
    return { body, mlsEpoch: null, folderKeyId: existing.keyId };
  }

  // 2) MLS-Gruppe vorhanden → SCv2.
  if (await hasSpaceCloudKey(spaceId)) {
    const { blob, epoch } = await encryptSpaceFileForUpload(spaceId, plaintext, bind);
    return { body: blob, mlsEpoch: epoch, folderKeyId: null };
  }

  // 3) Kleiner Raum ohne MLS → frischen Ordner-Schlüssel minten und verteilen.
  if (!args.canDistribute) throw new Error('signing_key_required');
  const folderKey = generateFolderKey();
  await distributeFolderKey({
    spaceId,
    folderId,
    folderKey,
    recipientDeviceIds: args.recipientDeviceIds.filter(Boolean),
    founderDeviceId: args.founderDeviceId,
  });
  const body = await encryptFileWithFolderKeyBound(folderKey, spaceId, plaintext, bind);
  return { body, mlsEpoch: null, folderKeyId: folderKey.keyId };
}

/**
 * Gegenstück beim Download: welcher Entschlüsselungs-Pfad gilt für DIESE Datei?
 * Entschieden wird an den Markern der Datei-Zeile, nicht am Raum-Zustand —
 * eine alte Datei bleibt über ihre alte Generation lesbar, auch wenn der Raum
 * inzwischen anders verschlüsselt.
 *
 * `folder_key_id` gewinnt vor `mls_epoch`; trägt die Zeile keinen von beiden,
 * ist es eine ALT-Datei aus der Klartext-Zeit (neue Uploads sind seit 418g
 * immer verschlüsselt). Fehlt der zur `folder_key_id` gehörende Schlüssel, wird
 * GEWORFEN — nicht auf den Klartext-Zweig durchgefallen, sonst käme Ciphertext
 * als vermeintlicher Inhalt heraus.
 *
 * 1257ae: aus `SpaceCloudTab.tsx` herausgezogen (siehe oben). Der TRANSPORT
 * (direkt / über die Brücke) bleibt dort — er ist keine Krypto-Entscheidung.
 */
export async function decryptSpaceFileBlob(args: {
  spaceId: string;
  folderId: string;
  /** 2957 D2: id of the file record — SCv2/SFv2 bodies only open with it. */
  fileId: string;
  folderKeyId: string | null;
  mlsEpoch: number | null;
  /**
   * 3642af: the record's signed plaintext hash. Set → the opened content must
   * hash to it, whatever form the body has. That is what binds an old unbound
   * body (SFv1 / SCv1, no AAD) and a pre-418g plaintext body to their record,
   * and it refuses an older version served as the current one. null = a record
   * from before 3642af; the caller records the hash on first read
   * (`recordSpaceFileContentHash`).
   */
  contentHash: string | null;
  mimeType: string;
  raw: Blob;
}): Promise<Blob> {
  const plain = await openSpaceFileBody(args);
  if (args.contentHash != null && (await spaceContentHash(plain)) !== args.contentHash) {
    throw new Error('space_cloud_crypto_content_not_this_file');
  }
  return new Blob([plain], { type: args.mimeType || 'application/octet-stream' });
}

/** 3642af: SHA-256 (lowercase hex) of a house cloud file's plain content. */
export async function spaceContentHash(plain: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', plain));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function openSpaceFileBody(args: {
  spaceId: string;
  folderId: string;
  fileId: string;
  folderKeyId: string | null;
  mlsEpoch: number | null;
  raw: Blob;
}): Promise<ArrayBuffer> {
  const bind: SpaceCloudBinding = { kind: 'file', folderId: args.folderId, recordId: args.fileId };
  if (args.folderKeyId) {
    // The key may belong to an ancestor (2949r: subfolders of a restricted
    // folder are sealed with its key).
    let fk = null;
    for (const f of spaceFolderChain(args.spaceId, args.folderId)) {
      fk = await loadFolderKey(args.spaceId, f, args.folderKeyId);
      if (fk) break;
    }
    if (!fk) throw new Error('space_cloud_folder_key_missing');
    return decryptFolderKeyBody(fk, args.spaceId, args.raw, bind);
  }
  if (args.mlsEpoch != null) {
    return decryptSpaceFileDownload(args.spaceId, args.raw, args.mlsEpoch, bind);
  }
  // Legacy plaintext file (from before 418g). A blob that carries one of the
  // cipher magics is NOT legacy plaintext — its markers were lost or stripped
  // from the record; handing out ciphertext as "the file" would be wrong.
  const bytes = new Uint8Array(await args.raw.arrayBuffer());
  if (bytes.length >= HEADER_LEN + GCM_TAG_BYTES
    && [MAGIC, MAGIC_V2, FOLDER_MAGIC, FOLDER_MAGIC_V2].some(m => startsWithMagic(bytes, m))) {
    throw new Error('space_cloud_crypto_markers_missing');
  }
  return bytes.slice().buffer;
}

/** "SFv1" — the folder-key blob magic (`space-cloud-folder-key.ts`). */
const FOLDER_MAGIC = new Uint8Array([0x53, 0x46, 0x76, 0x31]);

function startsWithMagic(bytes: Uint8Array, magic: Uint8Array): boolean {
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic[i]) return false;
  return true;
}
