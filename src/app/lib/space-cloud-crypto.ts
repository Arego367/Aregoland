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
import { getMlsRegistrationId } from '@/app/lib/mls';
import { currentExporterSecret, mlsCore } from '@/app/lib/mls/group-manager';
import { DEFAULT_MLS_CIPHERSUITE_NAME } from '@/app/lib/mls/ciphersuite';
import { loadMlsGroupRecord, base64ToBytes } from '@/app/lib/mls/group-store';
import {
  cacheEpochSecret,
  loadEpochSecret,
  type CachedEpochSecret,
} from '@/app/lib/mls/cloud-exporter-cache';
import {
  SPACE_NAME_FOLDER_ID,
  decryptNameWithFolderKey,
  generateFolderKey,
  decryptFileWithFolderKey,
  type FolderKey,
} from '@/app/lib/space-cloud-folder-key';
import { awaitFolderKey, distributeFolderKey } from '@/app/lib/space-cloud-folder-key-sync';
import { loadLatestFolderKey, loadFolderKey } from '@/app/lib/space-cloud-folder-key-cache';
import { folderRestrictedForForwarding } from '@/app/lib/space-cloud-folder-share-policy';
import { cardsReady, whenCards, queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';

// 3835dp: the decisions around the bytes are the core's (`core/src/cards/cloud/house_crypto.rs`,
// part `houseCrypto`, card 10 10.58): the binding text, a body's form and how it
// opens, the open path, the plaintext size, the stored name forms, a folder's
// chain. The sealing stays WebCrypto's here (CEO 3835w), the MLS exporter card 6's.
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseCrypto: q });
const J = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);
/** Every way in waits for the cards module (its rules are read synchronously below). */
const ready = async (): Promise<void> => { if (!cardsReady()) await whenCards(); };

const MAGIC = new Uint8Array([0x53, 0x43, 0x76, 0x31]); // "SCv1"
/** 2957 D2: MLS blob with AAD binding (`bindingAad`). */
const MAGIC_V2 = new Uint8Array([0x53, 0x43, 0x76, 0x32]); // "SCv2"
/** 2957 D2: folder-key blob with AAD binding; layout as SFv1. */
const FOLDER_MAGIC_V2 = new Uint8Array([0x53, 0x46, 0x76, 0x32]); // "SFv2"
const IV_BYTES = 12;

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

/** 2957 D2: The AAD bytes — a JSON array, so no id can shift a field boundary. */
function bindingAad(spaceId: string, bind: SpaceCloudBinding): Uint8Array {
  const text = bindingAadText(spaceId, bind);
  if (text === null) throw new Error('space_cloud_crypto_binding_incomplete');
  return new TextEncoder().encode(text);
}

/** 3835dp: the AAD's text; null when the binding is incomplete. */
function bindingAadText(spaceId: string, bind: SpaceCloudBinding): string | null {
  return ask<string | null>({ q: 'aad', spaceId: J(spaceId), kind: J(bind.kind), folderId: J(bind.folderId), recordId: J(bind.recordId) });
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
  if (folderBodyBound(Array.from(buf.subarray(0, 4)), buf.length)) {
    const key = await importFolderAesKey(folderKey);
    return openSealed(key, buf.subarray(FOLDER_MAGIC_V2.length), bindingAad(spaceId, bind));
  }
  return decryptFileWithFolderKey(folderKey, new Blob([buf as BlobPart]));
}

async function deriveAesKey(
  exporterSecret: Uint8Array,
  spaceId: string,
  epoch: number,
  ciphersuiteName: string,
): Promise<CryptoKey> {
  // 3901a: MLS-Exporter on the core (the same bytes ts-mls gave).
  // Only the app's one suite is known.
  // 5201f: the label, the context (`space=<house>|epoch=<n>`) and the one known suite are the core's.
  const info = ask<{ label?: string; context?: string; error?: string }>({ q: 'exporterInfo', spaceId, epoch, suite: ciphersuiteName });
  if (info.error) throw new Error(info.error);
  const raw = (await mlsCore()).mls_exporter(exporterSecret, info.label as string, new TextEncoder().encode(info.context as string), 32);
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
  await ready();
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
  await ready();
  const cached = await loadEpochSecret(spaceId, epoch);
  if (!cached) throw new Error('space_cloud_crypto_no_exporter_for_epoch');
  const buf = new Uint8Array(await blob.arrayBuffer());
  // 2957 D2: SCv2 opens only with its binding; SCv1 (before 2957) without AAD.
  const form = mlsBodyForm(Array.from(buf.subarray(0, 4)), buf.length);
  if ('error' in form) throw new Error(form.error);
  const aad: Uint8Array | null = form.bound ? bindingAad(spaceId, bind) : null;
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
  // While the cards module loads, the stored size stands (a display value only).
  return queryCardOr<number, number>(CoreCard.Cloud, { houseCrypto: { q: 'plainSize', size: encryptedSize } }, encryptedSize);
}

// 366e — Haus-Wolke-Namen-Verschlüsselung (Grundsatz „Server sieht nur
// Ciphertext"). Datei-/Ordner-Namen werden mit demselben Per-Epoch-MLS-
// Schlüssel wie der Inhalt verschlüsselt. Die Epoch wird im String mitgeführt
// (Ordner haben keine `mls_epoch`-Spalte), sodass der Lesepfad den richtigen
// Schlüssel ableiten kann.
//
// Format: `enc:sn1:` + <epoch> + `:` + base64( IV(12) || ciphertext+GCM-Tag ).
//
// 418m — Kleine Räume (unter der MLS-Schwelle, kein Group-State) haben keinen
// Epoch-Schlüssel. Statt des früheren Klartext-Fallbacks nutzen sie jetzt den
// Space-Namens-Schlüssel (`SPACE_NAME_FOLDER_ID`, ein Ordner-Schlüssel in der
// 418f-Infrastruktur), Format `enc:fn1:<keyId>:<base64>`. Damit sieht der Server
// auch in kleinen Räumen keine Namen mehr — das letzte Klartext-Loch der Wolke.
// Echter Klartext bleibt nur noch für Alt-Daten ohne Präfix. Der Schlüssel wird
// vom Gründer über die Haus-Sync verteilt (`ensureSpaceNameKey`, Aufrufer-Seite);
// ist er beim Verschlüsseln nicht da, wirft `encryptSpaceCloudName` einen
// Fehler (`space_cloud_crypto_no_name_key`, fail-closed) — sollte nie feuern,
// weil der Aufrufer vorher `ensureSpaceNameKey` abwartet.
// 2957 D2: The bound name forms `enc:sn2:` / `enc:fn2:` — same layout as
// `enc:sn1:` / `enc:fn1:`, but the AES-GCM additional data carries
// `bindingAad` (space, folder, record id). A name copied onto another record no
// longer opens. New names are written this way; sn1/fn1 names keep decrypting
// without AAD. 3835dp: reading and writing the forms is the core's.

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
  // While the cards module loads, a name counts as sealed: no ciphertext is shown as a name.
  return queryCardOr<boolean, boolean>(CoreCard.Cloud, { houseCrypto: { q: 'isEncryptedName', stored: J(stored) } }, true);
}

export async function encryptSpaceCloudName(spaceId: string, name: string, bind: SpaceCloudBinding): Promise<string> {
  await ready();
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
    if (!nameKeyIdUsable(nameKey.keyId)) throw new Error('space_cloud_folder_key_id_has_colon');
    const key = await importFolderAesKey(nameKey);
    const sealed = await sealBound(key, new TextEncoder().encode(name) as BufferSource, bindingAad(spaceId, bind));
    return composeName('fn2', nameKey.keyId, b64Encode(sealed));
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
  return composeName('sn2', String(epoch), b64Encode(sealed));
}

export async function decryptSpaceCloudName(spaceId: string, stored: string, bind: SpaceCloudBinding): Promise<string> {
  await ready();
  const parsed = parseStoredName(stored);
  if (parsed.form === 'error') throw new Error(parsed.error);
  if (parsed.form === 'fn2') {
    // 2957 D2: bound small-room name.
    const nameKey = await loadFolderKey(spaceId, SPACE_NAME_FOLDER_ID, parsed.keyId);
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    const raw = b64Decode(parsed.payload);
    if (!sealedNameOk(raw.length)) throw new Error('space_cloud_crypto_name_too_small');
    const key = await importFolderAesKey(nameKey);
    return new TextDecoder().decode(await openSealed(key, raw, bindingAad(spaceId, bind)));
  }
  if (parsed.form === 'fn1') {
    // 418m: kleiner Raum, Name mit dem Space-Namens-Schlüssel verschlüsselt.
    const nameKey = await loadFolderKey(spaceId, SPACE_NAME_FOLDER_ID, parsed.keyId);
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    return decryptNameWithFolderKey(nameKey, stored);
  }
  if (parsed.form === 'plain') return stored; // Klartext-Fallback / Alt-Daten
  const raw = b64Decode(parsed.payload);
  if (!sealedNameOk(raw.length)) throw new Error('space_cloud_crypto_name_too_small');
  const cached = await loadEpochSecret(spaceId, parsed.epoch);
  if (!cached) throw new Error('space_cloud_crypto_no_exporter_for_epoch');
  const key = await deriveAesKey(
    base64ToBytes(cached.exporterSecretBase64), spaceId, parsed.epoch, cached.ciphersuiteName,
  );
  const ptBuf = await openSealed(key, raw, parsed.form === 'sn2' ? bindingAad(spaceId, bind) : null);
  return new TextDecoder().decode(ptBuf);
}

/** 5201f: a sealed name holds at least the IV and the GCM tag (the core's). */
function sealedNameOk(length: number): boolean {
  return ask<boolean>({ q: 'sealedNameOk', length });
}

/** 3835dp: what a stored name is — its form and the parts its reader needs. */
type StoredName =
  | { form: 'fn2'; keyId: string; payload: string }
  | { form: 'fn1'; keyId: string }
  | { form: 'sn2' | 'sn1'; epoch: number; payload: string }
  | { form: 'plain' }
  | { form: 'error'; error: string };

function parseStoredName(stored: string): StoredName {
  return JSON.parse(ask<string>({ q: 'parseName', stored: J(stored) })) as StoredName;
}

/** 3835dp: a bound stored name, `enc:fn2:<keyId>:` or `enc:sn2:<epoch>:` before the payload. */
function composeName(form: 'fn2' | 'sn2', id: string, payload: string): string {
  return JSON.parse(ask<string>({ q: 'composeName', form, id: J(id), payload: J(payload) })) as string;
}

/** 3835dp: a key id travels in a name only without a colon. */
function nameKeyIdUsable(keyId: string): boolean {
  return ask<boolean>({ q: 'nameKeyIdUsable', keyId: J(keyId) });
}

// Selbstheilung: Wenn der Exporter-Cache leer ist (IDB-Reset o. ä.) versucht
// dieser Pfad, das Secret aus dem aktuellen Group-State zu rekonstruieren.
// Hilft nur für die *aktuelle* Epoch — alte Epochen können nicht zurückgeholt
// werden, weil der Group-State den `keySchedule` nur für die aktuelle Epoch hält.
async function reCacheCurrentExporterFromState(
  spaceId: string,
  registrationId: number,
): Promise<CachedEpochSecret | null> {
  try {
    const current = await currentExporterSecret(spaceId, registrationId);
    if (!current || current.exporterSecret.length === 0) return null;
    await cacheEpochSecret({
      spaceId,
      epoch: current.epoch,
      exporterSecret: current.exporterSecret,
      ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME,
    });
    return await loadEpochSecret(spaceId, current.epoch);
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
  return JSON.parse(ask<string>({ q: 'chain', spaceId, folderId: J(folderId) })) as string[];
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
  await ready();
  const { spaceId, folderId, plaintext } = args;
  // 2957 D2: every path writes the bound form (SFv2 / SCv2).
  const bind: SpaceCloudBinding = { kind: 'file', folderId, recordId: args.fileId };

  // 1) Ordner-Schlüssel im Cache → SFv2. 2949r: auch der eines Vorfahren — ein
  // Unterordner eines eingeschränkten Ordners bekam sonst den haus-weiten
  // Schlüssel und war für alle lesbar. Ist ein Ordner der Kette eingeschränkt
  // (Merker oder unterschriebene Haus-Regel), gewinnt der nächste davon.
  const chain = spaceFolderChain(spaceId, folderId);
  // 3835cp: the house's folder policies are the core's — the wait at the top covers them.
  // 5201f: which cached key seals it (a restricted folder up the chain wins and
  // must have its key, else the nearest that has one) is the core's.
  const cached = new Map<string, Awaited<ReturnType<typeof loadLatestFolderKey>>>();
  const pickKey = async () => {
    for (const f of chain) cached.set(f, await loadLatestFolderKey(spaceId, f));
    return ask<{ folder: string | null; error: string | null }>({
      q: 'uploadPick', chain: J(chain.map((f) => ({ id: f, restricted: folderRestrictedForForwarding(spaceId, f), hasKey: !!cached.get(f) }))),
    });
  };
  let pick = await pickKey();
  // 7092: a restricted folder whose key is not here yet → ask for it, as a download does.
  if (pick.error === 'space_cloud_folder_key_missing') {
    pick = await awaitFolderKey({
      spaceId, folderIds: chain,
      look: async () => { const p = await pickKey(); return p.error === 'space_cloud_folder_key_missing' ? null : p; },
    });
  }
  if (pick.error) throw new Error(pick.error);
  const existing = pick.folder === null ? null : cached.get(JSON.parse(pick.folder) as string) ?? null;
  if (existing) {
    const body = await encryptFileWithFolderKeyBound(existing, spaceId, plaintext, bind);
    return { body, mlsEpoch: null, folderKeyId: existing.keyId };
  }

  // 2) MLS-Gruppe vorhanden → SCv2; 3) sonst ein frischer Ordner-Schlüssel —
  // nur mit Signier-Schlüssel (5201f: the core's).
  const fallback = ask<'mls' | 'mint' | 'signing_key_required'>({ q: 'uploadFallback', mls: await hasSpaceCloudKey(spaceId), canDistribute: args.canDistribute });
  if (fallback === 'mls') {
    const { blob, epoch } = await encryptSpaceFileForUpload(spaceId, plaintext, bind);
    return { body: blob, mlsEpoch: epoch, folderKeyId: null };
  }

  // 3) Kleiner Raum ohne MLS → frischen Ordner-Schlüssel minten und verteilen.
  if (fallback !== 'mint') throw new Error(fallback);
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
  /** 7092: the device that uploaded it, asked for a folder key missing here. */
  uploader?: string | null;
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
  await ready();
  const plain = await openSpaceFileBody(args);
  // 5201f: whether the opened body is this file's (its signed hash) is the core's.
  if (args.contentHash != null && !ask<boolean>({ q: 'contentMatches', expected: J(args.contentHash), actual: await spaceContentHash(plain) })) {
    throw new Error('space_cloud_crypto_content_not_this_file');
  }
  return new Blob([plain], { type: args.mimeType || 'application/octet-stream' });
}

/** 3642af: SHA-256 (lowercase hex) of a house cloud file's plain content. */
export async function spaceContentHash(plain: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', plain));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The key generation `keyId` as this device holds it, of the folder or one of its ancestors. */
async function cachedKeyOf(spaceId: string, folderId: string, keyId: string): Promise<FolderKey | null> {
  for (const f of spaceFolderChain(spaceId, folderId)) {
    const fk = await loadFolderKey(spaceId, f, keyId);
    if (fk) return fk;
  }
  return null;
}

/** 7092: the uploaders of those files whose folder key is not on this device. */
export async function uploadersOfMissingKeys(
  spaceId: string,
  files: readonly { folder_id: string; folder_key_id?: string | null; created_by_device_id: string }[],
): Promise<string[]> {
  await ready();
  const out = new Set<string>();
  const seen = new Map<string, boolean>();
  for (const f of files) {
    if (!f.folder_key_id) continue;
    const tag = `${f.folder_id}|${f.folder_key_id}`;
    if (!seen.has(tag)) seen.set(tag, !!(await cachedKeyOf(spaceId, f.folder_id, f.folder_key_id)));
    if (!seen.get(tag)) out.add(f.created_by_device_id);
  }
  return [...out];
}

/** The folders whose restriction or key counts for this one: itself and its ancestors. */
export function keyFoldersOf(spaceId: string, folderId: string): string[] {
  return cardsReady() ? spaceFolderChain(spaceId, folderId) : [folderId];
}

async function openSpaceFileBody(args: {
  spaceId: string;
  folderId: string;
  fileId: string;
  uploader?: string | null;
  folderKeyId: string | null;
  mlsEpoch: number | null;
  raw: Blob;
}): Promise<ArrayBuffer> {
  const bind: SpaceCloudBinding = { kind: 'file', folderId: args.folderId, recordId: args.fileId };
  const path = openPathOf(args.folderKeyId, args.mlsEpoch);
  if (path === 'folderKey') {
    // The key may belong to an ancestor (2949r: subfolders of a restricted
    // folder are sealed with its key).
    const look = () => cachedKeyOf(args.spaceId, args.folderId, args.folderKeyId as string);
    // 7092: not here yet → ask for it and wait a moment, then a plain refusal.
    const fk = await look() ?? await awaitFolderKey({
      spaceId: args.spaceId, folderIds: spaceFolderChain(args.spaceId, args.folderId), uploader: args.uploader, look,
    });
    return decryptFolderKeyBody(fk, args.spaceId, args.raw, bind);
  }
  if (path === 'mls') {
    return decryptSpaceFileDownload(args.spaceId, args.raw, args.mlsEpoch as number, bind);
  }
  // Legacy plaintext file (from before 418g). A blob that carries one of the
  // cipher magics is NOT legacy plaintext — its markers were lost or stripped
  // from the record; handing out ciphertext as "the file" would be wrong.
  const bytes = new Uint8Array(await args.raw.arrayBuffer());
  if (legacyCarriesCipher(Array.from(bytes.subarray(0, 4)), bytes.length)) {
    throw new Error('space_cloud_crypto_markers_missing');
  }
  return bytes.slice().buffer;
}


// ── 3835dp: the decisions over a body's first bytes ─────────────────────────

/** Which MLS form a body has: SCv2 opens bound, SCv1 unbound; too small or neither is refused. */
function mlsBodyForm(head: number[], length: number): { bound: boolean } | { error: string } {
  return JSON.parse(ask<string>({ q: 'mlsBodyForm', head, length }));
}

/** A folder-key body in the bound form SFv2 (else the SFv1 reader takes it). */
function folderBodyBound(head: number[], length: number): boolean {
  return ask<boolean>({ q: 'folderBodyBound', head, length });
}

/** A body without markers that still carries a cipher magic is no legacy plaintext. */
function legacyCarriesCipher(head: number[], length: number): boolean {
  return ask<boolean>({ q: 'legacyCarriesCipher', head, length });
}

/** Which path opens a file: its folder key id wins, then its MLS epoch, else legacy plaintext. */
function openPathOf(folderKeyId: string | null, mlsEpoch: number | null): 'folderKey' | 'mls' | 'legacy' {
  return ask<'folderKey' | 'mls' | 'legacy'>({ q: 'openPath', folderKeyId: J(folderKeyId), mlsEpoch: J(mlsEpoch) });
}
