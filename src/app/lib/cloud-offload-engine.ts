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
 *    (`fileExistsInCloud`, Existenz-Prüfung; Schritt E hängt die
 *    Fingerabdruck-Prüfung darüber).
 *  - Freigeben = den lokalen Datei-Cache verwerfen (`dropCachedFile`) und einen
 *    `dropped`-Replica melden. Der Wolke-Eintrag bleibt unangetastet (die Datei
 *    bleibt sichtbar + jederzeit aus der Cloud nachladbar — wie der Abbild-Modus,
 *    10.12). NICHTS wird hart gelöscht; die Mülltonne (7-Tage) + Versionen werden
 *    nicht berührt. Endgültig (hart) löschen bleibt Handarbeit.
 */

import {
  listOffloadEligibleFiles,
  fileExistsInCloud,
  pushBytesToCloud,
  reportFileReplica,
  type CloudFile,
} from '@/app/lib/cloud-api';
import { getCachedFile, hasCachedFile, dropCachedFile } from '@/app/lib/cloud-file-cache';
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
}

/**
 * Gleicht den lokalen Stand gegen die Wolke ab — ohne etwas zu verändern. Prüft
 * die Existenz beim Anbieter nur für Dateien, die dieses Gerät lokal hält (sonst
 * gibt es hier nichts zu bereinigen → keine unnötigen Netz-Anfragen).
 */
export async function reconcileOffload(owner: string, signal?: AbortSignal): Promise<{ plan: OffloadCleanupPlan; status: OffloadStatus }> {
  const files = listOffloadEligibleFiles(owner);
  const entries: OffloadFileEntry[] = [];
  for (const file of files) {
    if (signal?.aborted) break;
    const cachedLocally = await hasCachedFile(file.id);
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
  };
  return { plan, status };
}

/**
 * Der Bereinigen-Loop. Für jede lokal gehaltene, auslagerungs-fähige Datei:
 *  - schon in der Wolke → lokalen Cache freigeben;
 *  - noch nicht → zuerst hochladen, neu prüfen, dann freigeben;
 *  - lässt sich nicht hochladen/prüfen → liegen lassen (nichts geht verloren).
 */
export async function cleanupOffload(
  owner: string,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<OffloadCleanupResult> {
  const files = listOffloadEligibleFiles(owner);
  const result: OffloadCleanupResult = { cleanedCount: 0, cleanedBytes: 0, uploadedCount: 0, skippedCount: 0 };
  let done = 0;
  for (const file of files) {
    if (signal?.aborted) break;
    done++;
    onProgress?.(done, files.length);
    if (!(await hasCachedFile(file.id))) continue; // nichts hier zu bereinigen
    let inCloud = await fileExistsInCloud(file, signal);
    if (!inCloud) {
      const uploaded = await tryUpload(file, signal);
      if (!uploaded) { result.skippedCount++; continue; }
      result.uploadedCount++;
      inCloud = await fileExistsInCloud(file, signal); // nach dem Upload neu prüfen
    }
    if (!inCloud) { result.skippedCount++; continue; }
    await freeLocalCopy(owner, file.id);
    result.cleanedCount++;
    result.cleanedBytes += file.size_bytes || 0;
  }
  return result;
}

/** Lädt den lokal gecachten (verschlüsselten) Blob zum Anbieter. true = erfolgreich. */
async function tryUpload(file: CloudFile, signal?: AbortSignal): Promise<boolean> {
  try {
    const blob = await getCachedFile(file.id);
    if (!blob) return false;
    const bytes = new Uint8Array(await blob.arrayBuffer());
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
