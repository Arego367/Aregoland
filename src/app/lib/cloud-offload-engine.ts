/**
 * Wolke — Auslagern-Motor: Bereinigen-Loop (Aufgabe 577d, Schicht 2).
 *
 * Bindet die reine Plan-Schicht (`cloud-offload.ts`) an Index, Anbieter und den
 * lokalen Datei-Cache. Der Loop entspricht 1:1 der Vorgabe aus dem Deckblatt 577:
 *
 *   Info „alles in der Wolke, Geräte bereinigbar"
 *     → Klick „Bereinigen"
 *     → Abgleich (wirklich in Wolke? JA = freigeben / NEIN = erst hochladen)
 *     → wieder Info.
 *
 * EISERNE REGELN dieses Systems:
 *  - NIE automatisch von Geräten löschen — `cleanupOffload` läuft nur auf
 *    Knopfdruck.
 *  - Lokal erst freigeben, wenn die Datei sicher in der Wolke liegt
 *    (`fileExistsInCloud`, Existenz-Prüfung) UND ihr Fingerabdruck gegen die
 *    lokalen Bytes stimmt (`verifyCloudFingerprint`, 577e) UND sich diese Bytes
 *    mit den Schlüsseln öffnen lassen, die jetzt gelten (2949, `opensWithCurrentKeys`).
 *    Stimmt etwas nicht, bleibt die lokale Kopie liegen — nichts geht verloren.
 *  - Freigeben = den lokalen Datei-Cache verwerfen (`dropCachedFile`) und einen
 *    `dropped`-Replica melden. Der Wolke-Eintrag bleibt unangetastet (die Datei
 *    bleibt sichtbar + jederzeit aus der Cloud nachladbar — wie der Abbild-Modus,
 *    10.12). NICHTS wird hart gelöscht; die Mülltonne (7-Tage) + Versionen werden
 *    nicht berührt. Endgültig (hart) löschen bleibt Handarbeit.
 */

import {
  listOffloadEligibleFiles,
  canVerifyCloudCopy,
  fileExistsInCloud,
  pushBytesToCloud,
  verifyCloudFingerprint,
  reportFileReplica,
  ownCloudFileById,
  type CloudFile,
} from '@/app/lib/cloud-api';
import { getCachedFile, hasCachedFile, dropCachedFile, listCachedFileEntries } from '@/app/lib/cloud-file-cache';
import { decryptDownload } from '@/app/lib/cloud-crypto';
import { planOffloadCleanup, type OffloadFileEntry, type OffloadCleanupPlan } from '@/app/lib/cloud-offload';

/** Abgeglichener Stand für die Info-Anzeige (vor dem Bereinigen). */
export interface OffloadStatus {
  /** Wie viele Dateien sind insgesamt fürs Auslagern vorgemerkt. */
  eligibleCount: number;
  /** Sicher in der Wolke + lokal noch da → auf diesem Gerät bereinigbar. */
  cleanableCount: number;
  cleanableBytes: number;
  /** Lokal da, aber noch nicht in der Wolke → werden zuerst hochgeladen. */
  needsUploadCount: number;
  needsUploadBytes: number;
  /**
   * 2949 (J F8): Lokal da, aber beim Anbieter nicht prüfbar (z. B. „eigener PC")
   * → bleiben auf diesem Gerät; weder bereinigbar noch „erst hochladen".
   */
  unverifiableCount: number;
}

/** Ergebnis eines Bereinigen-Laufs. */
export interface OffloadCleanupResult {
  /** Lokal freigegebene Dateien (Cache verworfen). */
  cleanedCount: number;
  cleanedBytes: number;
  /** Vor dem Freigeben hochgeladen. */
  uploadedCount: number;
  /** Konnten nicht hochgeladen/geprüft werden → lokal liegen geblieben (nichts verloren). */
  skippedCount: number;
  /** Davon: in der Wolke, aber Fingerabdruck stimmte nicht → bewusst NICHT freigegeben (577e). */
  unverifiedCount: number;
}

/**
 * Gleicht den lokalen Stand gegen die Wolke ab — ohne etwas zu verändern. Prüft
 * die Existenz beim Anbieter nur für Dateien, die dieses Gerät lokal hält (sonst
 * gibt es hier nichts zu bereinigen → keine unnötigen Netz-Anfragen).
 */
export async function reconcileOffload(owner: string, signal?: AbortSignal): Promise<{ plan: OffloadCleanupPlan; status: OffloadStatus }> {
  const files = listOffloadEligibleFiles(owner);
  const entries: OffloadFileEntry[] = [];
  let unverifiableCount = 0;
  for (const file of files) {
    if (signal?.aborted) break;
    const cachedLocally = await hasCachedFile(file.id);
    // 2949 (J F8): Dieselbe Regel wie `cleanupOffload` — was sich beim Anbieter nicht
    // prüfen lässt, fasst der Loop nicht an. Zählte es hier als „noch nicht in der
    // Wolke", stünde die Karte nach jedem Bereinigen wieder auf „wird zuerst
    // hochgeladen" und käme nie in den Gleichstand.
    if (cachedLocally && !canVerifyCloudCopy(file)) { unverifiableCount++; continue; }
    const inCloud = cachedLocally ? await fileExistsInCloud(file, signal) : true;
    entries.push({ fileId: file.id, sizeBytes: file.size_bytes, cachedLocally, inCloud });
  }
  const plan = planOffloadCleanup(entries);
  const status: OffloadStatus = {
    eligibleCount: files.length,
    cleanableCount: plan.cleanable.length,
    cleanableBytes: plan.cleanableBytes,
    needsUploadCount: plan.needsUpload.length,
    needsUploadBytes: plan.needsUploadBytes,
    unverifiableCount,
  };
  return { plan, status };
}

/**
 * Der Bereinigen-Loop. Für jede lokal gehaltene, auslagerungs-fähige Datei:
 *  - noch nicht in der Wolke → zuerst (dopplungsfrei) hochladen;
 *  - dann den Fingerabdruck der Cloud-Datei gegen die lokalen Bytes prüfen (577e);
 *  - stimmt er → lokalen Cache freigeben;
 *  - lässt sich nicht hochladen/prüfen → liegen lassen (nichts geht verloren).
 *
 * Die lokalen Bytes werden EINMAL geladen — sie dienen sowohl dem Upload als auch
 * der Fingerabdruck-Prüfung. Geprüft wird über HEAD/Metadaten (kein Byte-Download
 * aus der Cloud), siehe `verifyCloudFingerprint`.
 */
export async function cleanupOffload(
  owner: string,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<OffloadCleanupResult> {
  const files = listOffloadEligibleFiles(owner);
  const result: OffloadCleanupResult = { cleanedCount: 0, cleanedBytes: 0, uploadedCount: 0, skippedCount: 0, unverifiedCount: 0 };
  let done = 0;
  for (const file of files) {
    if (signal?.aborted) break;
    done++;
    onProgress?.(done, files.length);
    if (!(await hasCachedFile(file.id))) continue; // nichts hier zu bereinigen
    const bytes = await loadCachedBytes(file.id);
    if (!bytes) continue; // Cache inzwischen weg → nichts zu tun
    // Anbieter, deren Bestand sich nicht prüfen lässt („eigener PC"), fassen wir
    // hier gar nicht an: sonst liefe jeder Lauf in „ist wohl nicht da" → erneut
    // hochladen → immer noch nicht prüfbar → nichts freigegeben. Ein Neu-Schreiben
    // aller Fotos/Videos pro Lauf, ohne einen Byte Gewinn.
    if (!canVerifyCloudCopy(file)) { result.skippedCount++; continue; }
    let inCloud = await fileExistsInCloud(file, signal);
    if (!inCloud) {
      const uploaded = await tryUpload(file, bytes, signal);
      if (!uploaded) { result.skippedCount++; continue; }
      result.uploadedCount++;
      inCloud = await fileExistsInCloud(file, signal); // nach dem Upload neu prüfen
    }
    if (!inCloud) { result.skippedCount++; continue; }
    // Eiserne Regel: lokal erst löschen, wenn der Fingerabdruck der Cloud-Datei
    // gegen die lokalen Bytes stimmt — sonst liegen lassen.
    if (!(await verifyCloudFingerprint(file, bytes, signal))) { result.unverifiedCount++; continue; }
    // 2949 (E F2): Der Fingerabdruck sagt nur „die Wolke hält DIESE Bytes". Ob sie
    // jemand öffnen kann, sagt er nicht — und ohne die lokale Kopie wäre die
    // Wolken-Fassung die einzige. Darum vor dem Freigeben einmal öffnen.
    if (!(await opensWithCurrentKeys(owner, file, bytes))) { result.unverifiedCount++; continue; }
    await freeLocalCopy(owner, file.id);
    result.cleanedCount++;
    result.cleanedBytes += file.size_bytes || 0;
  }
  return result;
}

/**
 * 2949 (E F2): Öffnen die Schlüssel, die auf diesem Gerät jetzt gelten, diese
 * Bytes? Dieselbe Entschlüsselung wie beim Anzeigen (`decryptDownload` mit dem
 * Eigentümer, wie CloudScreen) — gelingt sie hier, gelingt sie nach dem Freigeben
 * mit den Bytes aus der Wolke genauso (der Fingerabdruck sagte gerade, dass es
 * dieselben sind). Fremd-versiegelte Dateien (`source_space_id`) gehen über einen
 * anderen Weg und werden hier nicht freigegeben.
 */
async function opensWithCurrentKeys(owner: string, file: CloudFile, bytes: Uint8Array): Promise<boolean> {
  if (file.source_space_id) return false;
  try {
    await decryptDownload(owner, new Blob([bytes as BlobPart]));
    return true;
  } catch {
    return false;
  }
}

/**
 * 2949s (J F7): May this device's cached copy of `fileId` go? The same chain as
 * `cleanupOffload` without its upload: the file is in the index, its provider
 * can be checked, it lies there, its fingerprint matches these bytes, and the
 * keys that hold now open it. Anything else — keep it: the cache is a copy only
 * once the upload went through, and an upload that never finished leaves the
 * cache as the ONLY copy.
 */
export async function cloudCopyConfirmed(owner: string, fileId: string, signal?: AbortSignal): Promise<boolean> {
  const file = ownCloudFileById(owner, fileId);
  if (!file || !canVerifyCloudCopy(file)) return false;
  const bytes = await loadCachedBytes(fileId);
  if (!bytes) return true; // nothing cached any more — nothing to lose
  try {
    if (!(await fileExistsInCloud(file, signal))) return false;
    if (!(await verifyCloudFingerprint(file, bytes, signal))) return false;
  } catch {
    return false;
  }
  return opensWithCurrentKeys(owner, file, bytes);
}

/**
 * 2949s (J F7): empty this device's cache — but only what the cloud really
 * holds (`cloudCopyConfirmed`). Returns how many entries went and how many
 * stayed because they were not confirmed.
 */
export async function clearConfirmedOwnCache(owner: string): Promise<{ removed: number; kept: number }> {
  let removed = 0;
  let kept = 0;
  for (const entry of await listCachedFileEntries()) {
    if (await cloudCopyConfirmed(owner, entry.fileId)) {
      await freeLocalCopy(owner, entry.fileId);
      removed++;
    } else {
      kept++;
    }
  }
  return { removed, kept };
}

/** Lädt die lokal gecachten (verschlüsselten) Bytes; null, wenn nicht (mehr) da. */
async function loadCachedBytes(fileId: string): Promise<Uint8Array | null> {
  try {
    const blob = await getCachedFile(fileId);
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

/** Lädt die lokal gecachten (verschlüsselten) Bytes dopplungsfrei zum Anbieter. true = erfolgreich. */
async function tryUpload(file: CloudFile, bytes: Uint8Array, signal?: AbortSignal): Promise<boolean> {
  try {
    await pushBytesToCloud(file, bytes, signal);
    return true;
  } catch {
    return false; // kein Direkt-Weg / Provider-Fehler → liegen lassen
  }
}

/** Gibt die lokale Kopie frei: Cache verwerfen + `dropped`-Replica melden. */
async function freeLocalCopy(owner: string, fileId: string): Promise<void> {
  await dropCachedFile(fileId);
  try { await reportFileReplica(owner, fileId, 'dropped'); } catch { /* nur Buchführung */ }
}
