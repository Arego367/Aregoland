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
  encryptNameWithFolderKey,
  decryptNameWithFolderKey,
  generateFolderKey,
  encryptFileWithFolderKey,
  decryptFileWithFolderKey,
} from '@/app/lib/space-cloud-folder-key';
import { distributeFolderKey } from '@/app/lib/space-cloud-folder-key-sync';
import { loadLatestFolderKey, loadFolderKey } from '@/app/lib/space-cloud-folder-key-cache';

const MAGIC = new Uint8Array([0x53, 0x43, 0x76, 0x31]); // "SCv1"
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const HEADER_LEN = MAGIC.length + IV_BYTES;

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
  const registrationId = await getMlsRegistrationId();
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
): Promise<{ blob: Blob; epoch: number }> {
  const registrationId = await getMlsRegistrationId();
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
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext);
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(HEADER_LEN + ct.length);
  let off = 0;
  out.set(MAGIC, off); off += MAGIC.length;
  out.set(iv, off); off += IV_BYTES;
  out.set(ct, off);
  return { blob: new Blob([out], { type: 'application/octet-stream' }), epoch };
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
): Promise<ArrayBuffer> {
  const cached = await loadEpochSecret(spaceId, epoch);
  if (!cached) throw new Error('space_cloud_crypto_no_exporter_for_epoch');
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < HEADER_LEN + GCM_TAG_BYTES) throw new Error('space_cloud_crypto_blob_too_small');
  for (let i = 0; i < MAGIC.length; i++) {
    if (buf[i] !== MAGIC[i]) throw new Error('space_cloud_crypto_bad_magic');
  }
  const iv = buf.slice(MAGIC.length, MAGIC.length + IV_BYTES);
  const ct = buf.slice(HEADER_LEN);
  const key = await deriveAesKey(
    base64ToBytes(cached.exporterSecretBase64),
    spaceId,
    epoch,
    cached.ciphersuiteName,
  );
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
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
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_SN1);
}

export async function encryptSpaceCloudName(spaceId: string, name: string): Promise<string> {
  const registrationId = await getMlsRegistrationId();
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  if (!rec) {
    // 418m: Kleiner Raum ohne MLS → Space-Namens-Schlüssel (fn1). Der Aufrufer
    // (`ensureSpaceNameKey`) hat ihn vorher erzeugt + verteilt; ist er trotzdem
    // nicht da, wird geworfen (fail-closed) — nie still einen Klartext-Namen
    // zum Server schicken (660j-Härtung, ersetzt den alten Klartext-Fallback).
    const nameKey = await loadLatestFolderKey(spaceId, SPACE_NAME_FOLDER_ID);
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    return encryptNameWithFolderKey(nameKey, name);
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
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(name) as BufferSource,
  );
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return `${NAME_PREFIX_SN1}${epoch}:${b64Encode(out)}`;
}

export async function decryptSpaceCloudName(spaceId: string, stored: string): Promise<string> {
  if (isFolderKeyName(stored)) {
    // 418m: kleiner Raum, Name mit dem Space-Namens-Schlüssel verschlüsselt.
    const keyId = folderKeyIdFromName(stored);
    if (!keyId) throw new Error('space_cloud_crypto_name_bad_key_id');
    const nameKey = await loadFolderKey(spaceId, SPACE_NAME_FOLDER_ID, keyId);
    if (!nameKey) throw new Error('space_cloud_crypto_no_name_key');
    return decryptNameWithFolderKey(nameKey, stored);
  }
  if (!isEncryptedSpaceCloudName(stored)) return stored; // Klartext-Fallback / Alt-Daten
  const rest = stored.slice(NAME_PREFIX_SN1.length);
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
  const iv = raw.slice(0, IV_BYTES);
  const ct = raw.slice(IV_BYTES);
  const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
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
  plaintext: ArrayBuffer;
  /** Gerät des Verteilers (Gründer) — nur für Pfad 3. */
  founderDeviceId: string;
  /** Alle Mitglieder des Hauses — nur für Pfad 3. */
  recipientDeviceIds: string[];
  /** Hat dieses Gerät einen Signier-Schlüssel? Ohne ihn gibt es Pfad 3 nicht. */
  canDistribute: boolean;
}): Promise<UploadEncryption> {
  const { spaceId, folderId, plaintext } = args;

  // 1) Ordner-Schlüssel im Cache → SFv1.
  const existing = await loadLatestFolderKey(spaceId, folderId);
  if (existing) {
    const body = await encryptFileWithFolderKey(existing, plaintext);
    return { body, mlsEpoch: null, folderKeyId: existing.keyId };
  }

  // 2) MLS-Gruppe vorhanden → SCv1.
  if (await hasSpaceCloudKey(spaceId)) {
    const { blob, epoch } = await encryptSpaceFileForUpload(spaceId, plaintext);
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
  const body = await encryptFileWithFolderKey(folderKey, plaintext);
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
  folderKeyId: string | null;
  mlsEpoch: number | null;
  mimeType: string;
  raw: Blob;
}): Promise<Blob> {
  const typ = args.mimeType || 'application/octet-stream';
  if (args.folderKeyId) {
    const fk = await loadFolderKey(args.spaceId, args.folderId, args.folderKeyId);
    if (!fk) throw new Error('space_cloud_folder_key_missing');
    const plain = await decryptFileWithFolderKey(fk, args.raw);
    return new Blob([plain], { type: typ });
  }
  if (args.mlsEpoch != null) {
    const plain = await decryptSpaceFileDownload(args.spaceId, args.raw, args.mlsEpoch);
    return new Blob([plain], { type: typ });
  }
  // Legacy plaintext file (from before 418g). A blob that carries one of the
  // cipher magics is NOT legacy plaintext — its markers were lost or stripped
  // from the record; handing out ciphertext as "the file" would be wrong.
  const bytes = new Uint8Array(await args.raw.arrayBuffer());
  if (bytes.length >= HEADER_LEN + GCM_TAG_BYTES && (startsWithMagic(bytes, MAGIC) || startsWithMagic(bytes, FOLDER_MAGIC))) {
    throw new Error('space_cloud_crypto_markers_missing');
  }
  return new Blob([bytes], { type: typ });
}

/** "SFv1" — the folder-key blob magic (`space-cloud-folder-key.ts`). */
const FOLDER_MAGIC = new Uint8Array([0x53, 0x46, 0x76, 0x31]);

function startsWithMagic(bytes: Uint8Array, magic: Uint8Array): boolean {
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic[i]) return false;
  return true;
}
