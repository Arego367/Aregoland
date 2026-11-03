/**
 * Aregoland — reading a Wolke file and laying a file into a Wolke folder, as
 * one door for every screen (card 10.6; moved out of CloudScreen for 4317).
 *
 * Before 4317 both lived inside CloudScreen. The phone gallery („In die Wolke
 * legen"), the share target (Teilen → „In die Wolke legen") and the chat's
 * „Aus der Wolke" need the very same pipeline: a second copy would drift (the
 * cache rule, the preview companion, the cross-owner path). CloudScreen calls
 * these too.
 */

import type { TFunction } from '@/i18n/lookup';
import type { SigningKey } from '@/app/auth/crypto';
import { getOwnCloudDeviceMode } from '@/app/auth/identity';
import type { UserIdentity } from '@/app/auth/identity';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import {
  getUploadUrl, commitFile, uploadBlobWithChain, fetchFolderBlobDirect, discardUploadedObjects,
  reportFileReplica, isDesktopFolderOnThisDevice, fetchDesktopCloudBlob,
  type CloudFile,
} from '@/app/lib/cloud-api';
import { getCachedFile, putCachedFile } from '@/app/lib/cloud-file-cache';
import { broadcastCloudFileAdded } from '@/app/lib/cloud-file-sync';
import { DesktopCloudOfflineError } from '@/app/lib/desktop-cloud-relay';
import { encryptForUpload, decryptDownload } from '@/app/lib/cloud-crypto';
import { URL_INSECURE_HTTP } from '@/app/lib/cloud-provider-url';
import { decryptFromSender } from '@/app/lib/cross-owner-crypto';
import { makePreview, shouldMakePreview } from '@/app/lib/media-preview';
import { hasPreview, putPreview } from '@/app/lib/cloud-preview-store';
import { uploadPreviewCompanion } from '@/app/lib/cloud-preview';
import { lineDownReasonKeys } from '@/app/lib/signaling-line-state';

/**
 * Keep the encrypted blob of a file as a local full copy — only on a „keep"
 * device (`cloudDeviceMode='storage'`, card 10.12); a „preview only" device
 * holds no full copies. Same rule for upload, new version and download (2949:
 * the upload paths cached on every device and never reported 'cached').
 * `storageKey` ties the copy to this content (cloud-file-cache.ts).
 */
export async function keepLocalCopy(owner: string, fileId: string, encrypted: Blob, storageKey: string): Promise<void> {
  let mode: string;
  try { mode = await getOwnCloudDeviceMode(); } catch { return; }
  if (mode !== 'storage') return;
  try {
    await putCachedFile(fileId, encrypted, 'application/octet-stream', storageKey);
    try { await reportFileReplica(owner, fileId, 'cached'); } catch {}
  } catch (cacheErr) {
    // Quota / storage limit: say so to the own devices.
    console.warn('[Cloud-1226a] Cache-Write fehlgeschlagen:', cacheErr);
    try { await reportFileReplica(owner, fileId, 'dropped'); } catch {}
  }
}

/** User text for a failed upload (new file or new version) or download. */
export function uploadErrorText(err: unknown, fallback: string, t: TFunction): string {
  // 1227c/373: PC-Wolke offline → ehrliche Meldung, KEIN Server-Puffer.
  if (err instanceof DesktopCloudOfflineError) return t(lineDownReasonKeys()?.desc ?? 'cloud.desktopOffline');
  const msg = err instanceof Error ? err.message : fallback;
  // 451y: the folder has no storage bound yet (produced by getUploadUrl /
  // getFileVersionUploadUrl since 2949 — before, nothing threw it).
  if (msg === 'adapter_unavailable') return t('cloud.noProviderYet');
  // A chain exists, but this device holds none of its secrets.
  if (msg === 'upload_secret_missing') return t('cloud.uploadSecretMissing');
  // 2949aa: a WebDAV/NextCloud account saved with http:// outside the home
  // network — the native door refuses to send its password in clear text.
  if (msg.includes(URL_INSECURE_HTTP)) return t('cloud.providers.setup.urlInsecureHttp');
  return msg;
}

/**
 * Lay one file into a Wolke folder: encrypt, upload over the folder's chain,
 * the small preview companion, commit, local copy on a keep device, tell the
 * own devices. Throws as the upload did in CloudScreen (map with
 * {@link uploadErrorText}); a folder without storage throws `adapter_unavailable`.
 */
export async function uploadFileToCloudFolder(
  file: File,
  folderId: string,
  ctx: { signingKey: SigningKey; owner: string },
): Promise<{ fileId: string }> {
  const { signingKey, owner } = ctx;
  // 2949: objects that reached the provider; discarded if the commit fails.
  const uploaded: Array<{ provider: string; storageKey: string }> = [];
  const upload = await getUploadUrl(signingKey, owner, folderId);
  const plaintext = await file.arrayBuffer();
  const encrypted = await encryptForUpload(owner, plaintext);
  // 1224b: über die Chain hochladen — bei Voll-Fehler eines Providers
  // springt der Client zum nächsten Kandidaten. `result.provider`
  // dokumentiert den Provider, der die Datei tatsächlich aufgenommen hat.
  const result = await uploadBlobWithChain(
    upload.candidates,
    encrypted,
    'application/octet-stream',
    // 524ay: Direkt-Transfer-Kontext (Ordner) — Gerät→Speicher.
    { folderId },
  );
  uploaded.push({ provider: result.provider, storageKey: result.storage_key });
  // 851 Stufe 2 (Option B): winziges Spiegelbild-Companion in die eigene
  // Cloud legen, damit „nur Vorschau"-Geräte es holen ohne das Vollbild.
  const previewCompanion = await uploadPreviewCompanion(
    signingKey, owner, folderId, upload.file_id,
    new Blob([plaintext], { type: file.type || 'application/octet-stream' }),
    file.type || 'application/octet-stream', file.size,
    result.storage_key,
  );
  if (previewCompanion) uploaded.push(previewCompanion);
  try {
    await commitFile(signingKey, owner, {
      file_id: upload.file_id,
      folder_id: folderId,
      name: file.name,
      mime_type: file.type || 'application/octet-stream',
      size_bytes: encrypted.size,
      storage_key: result.storage_key,
      storage_provider: result.provider,
      preview_storage_key: previewCompanion?.storageKey ?? null,
      preview_provider: previewCompanion?.provider ?? null,
    });
  } catch (commitErr) {
    // Nothing points at the uploaded bytes — remove them (best effort).
    void discardUploadedObjects(folderId, uploaded);
    throw commitErr;
  }
  // Aufgabe 1226a: lokale Vollkopie auf einem „behalten"-Gerät — beim Lesen
  // kommt sie direkt aus IndexedDB, ohne Cloud-Roundtrip.
  await keepLocalCopy(owner, upload.file_id, encrypted, result.storage_key);
  // Multi-Device-Broadcast — andere verknüpfte Geräte bekommen den
  // Eintrag in der File-Liste sofort zu sehen (Reload-Trigger).
  broadcastCloudFileAdded({
    fileId: upload.file_id,
    folderId,
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: encrypted.size,
  });
  return { fileId: upload.file_id };
}

/**
 * 1228a (Card 10.6): the decrypted plaintext blob of a Wolke file. Cache hit,
 * the direct way device←storage, the own PC, and both the normal and the
 * cross-owner decrypt. Shared by the download, the gallery and the chat's
 * „Aus der Wolke".
 */
export async function loadCloudFileBlob(
  file: CloudFile,
  ctx: { owner: string; identity: UserIdentity | null; t: TFunction },
): Promise<Blob> {
  const { owner, identity, t } = ctx;
  if (!owner) throw new Error('no_owner');
  if (file.external_url) throw new Error('cloud_bookmark_no_blob');
  // 2949: the cached copy must belong to the record's CURRENT content — a new
  // version or restore on another device keeps the id but not the bytes.
  let encrypted: Blob | null = await getCachedFile(file.id, file.storage_key);
  const cacheHit = encrypted !== null;
  if (!encrypted) {
    // 524ay: zuerst Direkt-Download Gerät←Speicher (kein Server-Byte-Proxy),
    // wenn der Anbieter direkt-fähig ist und der Client Config+Geheimnis hat.
    // null = kein Direkt-Adapter / Direktweg gescheitert → eigener PC unten.
    // 548l: Gilt jetzt auch für Cross-Owner-Kopien (source_space_id) — sie
    // liegen seit Option A in der eigenen Wolke des Mitglieds, deren Provider
    // direkt-fähig ist. Entschlüsselt wird unten per decryptFromSender.
    encrypted = await fetchFolderBlobDirect(
      file.folder_id, file.storage_provider, file.storage_key,
      'application/octet-stream', { size: file.size_bytes },
    );
  }
  if (!encrypted && file.source_space_id) {
    // 548l: Cross-Owner-Kopien liegen in der eigenen Wolke des Mitglieds; der
    // Direkt-Weg ist der EINZIGE. Scheitert er (Provider-Geheimnis auf diesem
    // Gerät noch nicht da), gibt es KEINEN Server-Fallback (der Endpunkt fiel
    // mit A6b) — klare Meldung statt eines toten Server-Aufrufs.
    throw new Error(t('cloud.crossOwnerSecretMissing'));
  }
  if (!encrypted && file.storage_provider === 'aregoland-desktop') {
    // Wolke auf dem eigenen PC. Liegt der Ordner hier, war es ein echter
    // Lesefehler (Ordner verschoben, Datei weg); sonst fragen wir den PC über
    // den Geräte-Kanal. Antwortet er nicht, ist er aus — ehrliche Meldung,
    // KEIN Server-Puffer (373).
    if (isDesktopFolderOnThisDevice(file.folder_id)) {
      throw new Error(t('cloud.desktopReadFailed'));
    }
    try {
      encrypted = await fetchDesktopCloudBlob(
        file.folder_id, file.storage_key, 'application/octet-stream', { size: file.size_bytes },
      );
    } catch (relayErr) {
      throw new Error(relayErr instanceof DesktopCloudOfflineError
        ? t(lineDownReasonKeys()?.desc ?? 'cloud.desktopOffline')
        : t('cloud.desktopReadFailed'));
    }
  }
  if (!encrypted) {
    // No source reachable from this device. The former server download
    // (getDownloadDescriptor) and the replica hint built on it went with A6b.
    throw new Error(t('cloud.noReachableSource'));
  }
  let plaintext: ArrayBuffer;
  if (file.source_space_id) {
    // 2952: auf einem Keystore-Gerät öffnet der Siegel-Schlüssel.
    const openingKey = getOpeningKey(identity);
    if (!openingKey) {
      throw new Error('cross_owner_no_private_key_available');
    }
    plaintext = await decryptFromSender(openingKey, owner, encrypted);
  } else {
    plaintext = await decryptDownload(owner, encrypted);
  }
  if (!cacheHit && encrypted) {
    await keepLocalCopy(owner, file.id, encrypted, file.storage_key);
  }
  const blob = new Blob([plaintext], { type: file.mime_type || 'application/octet-stream' });
  // 851 Stufe 2: aus dem geladenen Vollbild EINMALIG ein Spiegelbild ziehen und
  // behalten — so hält auch ein „nur Vorschau"-Gerät die kleine Vorschau, und der
  // Speicher-Limit-Schritt kann später darauf zurückgreifen. Fire-and-forget,
  // blockiert die Anzeige nie; nur wenn noch keins da ist und es sich lohnt.
  if (shouldMakePreview(file.mime_type || '', file.size_bytes ?? blob.size)) {
    void hasPreview(file.id, file.storage_key)
      .then(async (exists) => {
        if (exists) return;
        const preview = await makePreview(blob, file.mime_type || '');
        if (preview) await putPreview(file.id, preview, file.storage_key);
      })
      .catch(() => { /* Spiegelbild ist best effort */ });
  }
  return blob;
}
