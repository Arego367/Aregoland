/**
 * Wolke-Spiegelbild als Cloud-Companion-Objekt (Aufgabe 851, Stufe 2 „Behalten
 * je Gerät", Option B / Card 10.21) — das OneDrive-Thumbnail-Modell.
 *
 * Beim Upload legt das Gerät zusätzlich zum Vollbild ein WINZIGES, eigenes
 * Spiegelbild-Objekt in der EIGENEN Cloud des Nutzers ab (verschlüsselt wie
 * jede Datei). Im Datei-Index-Record stehen nur die kurzen Verweise
 * `previewStorageKey`/`previewProvider` (P2P, kein Index-Bloat, Alt-Geräte-safe).
 * Ein „nur Vorschau"-Gerät holt so das kleine Spiegelbild — OHNE je das Vollbild
 * zu laden — und zeigt es. Kein Aregoland-Server im Pfad; alles in der Cloud des
 * Nutzers, E2E-verschlüsselt.
 *
 * Fällt etwas aus (nicht vorschaubar / kein Direkt-Anbieter / Fehler), bleibt es
 * beim Option-C-Weg (Spiegelbild erst beim ersten Vollbild-Download, 10.21).
 */
import {
  getUploadUrl,
  uploadBlobWithChain,
  fetchFolderBlobDirect,
  type CloudFile,
} from "@/app/lib/cloud-api";
import { encryptForUpload, decryptDownload } from "@/app/lib/cloud-crypto";
import { makePreview, shouldMakePreview } from "@/app/lib/media-preview";
import { putPreview } from "@/app/lib/cloud-preview-store";
import type { SigningKey } from "@/app/auth/crypto";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/**
 * Erzeugt aus dem Klartext ein Spiegelbild, verschlüsselt es und lädt es als
 * eigenes Companion-Objekt hoch. Rückgabe `{storageKey, provider}` für das
 * Datei-Record-Feld, oder `null` (nichts hochzuladen/Fehler). Cacht das
 * Spiegelbild nebenbei lokal (das hochladende Gerät zeigt es sofort).
 * `contentKey` = storage key of the full content the image belongs to (2949,
 * see cloud-preview-store.ts). The caller owns the returned object: if its
 * commit fails it has to discard it (`discardUploadedObjects`), and a purge
 * deletes it with the file (`deleteFileBytes` in cloud-api.ts).
 */
export async function uploadPreviewCompanion(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  fileId: string,
  plaintext: Blob,
  mime: string,
  sizeBytes: number,
  contentKey?: string,
): Promise<{ storageKey: string; provider: string } | null> {
  if (!shouldMakePreview(mime, sizeBytes)) return null;
  try {
    const dataUrl = await makePreview(plaintext, mime);
    if (!dataUrl) return null;
    const previewBytes = new TextEncoder().encode(dataUrl);
    const enc = await encryptForUpload(owner, previewBytes.buffer as ArrayBuffer);
    const up = await getUploadUrl(signingKey, owner, folderId);
    const candidates =
      up.candidates && up.candidates.length
        ? up.candidates
        : [{ position: 0, provider: up.storage_provider, storage_key: up.storage_key, upload_url: up.upload_url }];
    const res = await uploadBlobWithChain(
      candidates,
      enc,
      "application/octet-stream",
      { folderId },
    );
    try {
      await putPreview(fileId, dataUrl, contentKey);
    } catch {
      /* lokaler Cache best effort */
    }
    return { storageKey: res.storage_key, provider: res.provider };
  } catch {
    return null;
  }
}

/** An opened companion is used only when it is a data URL. */
export function isPreviewDataUrl(text: string): boolean {
  return queryCard<boolean>(CoreCard.Cloud, { offload: { q: "isDataUrl", text } }); // 3835ak: offload.rs
}

/**
 * Holt das Companion-Spiegelbild einer Wolke-Datei (per `previewStorageKey`/
 * `previewProvider`), entschlüsselt es, legt es in den Vorschau-Cache und gibt
 * die DataURL zurück — OHNE das Vollbild zu laden. `null`, wenn keins
 * hinterlegt oder gerade nicht erreichbar (dann bleibt es beim Vollbild-Weg).
 */
export async function fetchPreviewCompanion(owner: string, file: CloudFile): Promise<string | null> {
  const key = file.preview_storage_key;
  const provider = file.preview_provider;
  if (!key || !provider) return null;
  try {
    const enc = await fetchFolderBlobDirect(file.folder_id, provider, key, "application/octet-stream", {});
    if (!enc) return null;
    const plain = await decryptDownload(owner, enc);
    const dataUrl = new TextDecoder().decode(plain);
    if (!isPreviewDataUrl(dataUrl)) return null;
    try {
      await putPreview(file.id, dataUrl, file.storage_key || undefined);
    } catch {
      /* lokaler Cache best effort */
    }
    return dataUrl;
  } catch {
    return null;
  }
}
