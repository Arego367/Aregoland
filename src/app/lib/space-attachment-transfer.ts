/**
 * Client-direkter Transport für Raum-/Aufgaben-Anhänge (536c, Foundation).
 *
 * Bis 536 liefen die (verschlüsselten) Anhang-Bytes durch den Signaling-Server:
 * S3-Häuser bekamen eine signierte Server-URL (Server hält die Zugangsdaten),
 * Nicht-S3-Häuser leiteten die Bytes sogar echt durch den Server-Proxy. Beides
 * verstößt gegen die eiserne Regel (Server hält Geheimnisse / leitet Bytes durch)
 * und skaliert teuer (Befund 536a).
 *
 * Dieses Modul hebt die Anhänge auf dieselbe client-direkte Haus-Wolke-Infra wie
 * die Datei-Wolke (524bv/524ca) — KEINE neue Fremd-Lib, alles Wiederverwendung:
 *   - Adapter (S3 SigV4 / WebDAV, Eigenbau)  → cloud-storage-adapter.ts
 *   - Transfer-Motor (Chunking, SHA-256)      → cloud-transfer-engine.ts
 *   - Brücken-Geheimnis (nur Brücken-Geräte)  → space-cloud-folder-secret-sync.ts
 *   - Mitglied→Brücke-Relay (Weg B)           → space-cloud-relay.ts
 *   - Weg-A/Weg-B-Verdrahtung                 → space-cloud-api.ts
 *
 * SPEICHER-MODELL (536c-Prüfung „eigener Slot vs. Haus-Ordner-Speicher"):
 * Anhänge bekommen KEINEN eigenen Speicher-Slot und keine zweite Speicher-
 * Konfiguration. Sie nutzen den Speicher des Haus-Wolke-Ordners mit, der dem Raum
 * des Anhangs zugeordnet ist (`room.cloudFolderId`, space-room-cloud.ts). Damit
 * konfiguriert ein Haus seinen Speicher genau einmal (Datei-Wolke) und die
 * Raum-Anhänge desselben Raums landen automatisch im selben Eimer — nur unter
 * einem eigenen Schlüssel-Namensraum (`room-task-attachments/<spaceId>/<id>`),
 * damit sie nicht mit den Wolke-Dateien kollidieren. Das Raum-Rechte-Gate
 * (`evaluateRoomCloudAccess`) greift dabei automatisch über die Ordner→Raum-Kette.
 *
 * MODELL (b) — Übergangs-Plattform-Fallback (CEO 536/Schritt H): Ein Haus OHNE
 * eigenen Speicher (kein zugeordneter Ordner / keine direkt-fähige Provider-Kette)
 * hat hier KEINEN Direkt-Weg → die Funktionen liefern `null`/`false`, und der
 * Aufrufer (room-task-attachments.ts, 536d) fällt sanft auf den heutigen
 * Plattform-Weg (Server-signierte URL zum Plattform-Eimer) zurück — der bricht im
 * Testfenster NICHT. Dieser Fallback ist ausdrücklich ABWERFBAR (eigene end-state-
 * Frage an Aras): der client-direkte Weg ist die einzige fest verdrahtete Annahme,
 * der Plattform-Weg ist nur der weiche Rückfall.
 *
 * SELBST-SAAT (A6b-pre): Der Speicher-Schlüssel wird hier rein client-seitig
 * gemintet (`attachmentStorageKey`, kein Server-Mint) — wie das Haus-Wolke-Seeding.
 *
 * KRYPTO bleibt unangetastet: Die Anhang-E2E-Verschlüsselung (AES-GCM-256,
 * Schlüssel im Räume-Sync) liegt weiterhin in room-task-attachments.ts. Dieses
 * Modul bewegt nur die BEREITS verschlüsselten Bytes — es kennt den Klartext nie.
 */

import { getRoomCloudFolderId, RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
import { readSpaceFolderProviderSecrets } from '@/app/lib/space-cloud-folder-secret-sync';
import { isDirectTransferSupported } from '@/app/lib/cloud-storage-adapter';
import {
  uploadBlobToSpaceChain,
  fetchSpaceCloudBlobDirect,
  buildSpaceDirectAdapterByProvider,
  type SpaceUploadCandidate,
} from '@/app/lib/space-cloud-api';
import { relayDownloadViaBridge, NoBridgeOnlineError } from '@/app/lib/space-cloud-relay';

/** Schlüssel-Namensraum der Anhänge im Eimer — getrennt von den Wolke-Dateien. */
export const ATTACHMENT_STORAGE_PREFIX = 'room-task-attachments';

/**
 * Client-seitig gemintet (kein Server-Mint, A6b-pre-Muster). Gleiches Format wie
 * der bisherige Server-Key, damit Alt-Anhänge unverändert weiter auflösbar sind.
 */
export function attachmentStorageKey(spaceId: string, attachmentId: string): string {
  return `${ATTACHMENT_STORAGE_PREFIX}/${spaceId}/${attachmentId}`;
}

/**
 * Die Haus-Speicher-Kette für den Raum eines Anhangs auflösen. `null`, wenn der
 * Raum keinen zugeordneten Wolke-Ordner hat oder dessen Ordner keine direkt-fähige
 * Provider-Kette trägt → der Aufrufer nimmt den Plattform-Fallback (Modell b).
 * Die Kandidaten tragen leere `upload_url` (rein client-direkt; kein Server-URL).
 */
function resolveAttachmentChain(
  spaceId: string,
  roomId: string | undefined,
  storageKey: string,
): { folderId: string; candidates: SpaceUploadCandidate[] } | null {
  if (!roomId) return null;
  const folderId = getRoomCloudFolderId(spaceId, roomId);
  if (!folderId) return null;
  const prefix = `${spaceId}:${folderId}:`;
  const candidates: SpaceUploadCandidate[] = readSpaceFolderProviderSecrets()
    .filter((r) => r.id.startsWith(prefix) && isDirectTransferSupported(r.provider))
    .sort((a, b) => a.position - b.position)
    .map((r) => ({ position: r.position, provider: r.provider, storage_key: storageKey, upload_url: '' }));
  if (!candidates.length) return null;
  return { folderId, candidates };
}

export interface AttachmentUploadResult {
  /** Speicher-Backend, das die (verschlüsselten) Bytes hält (z.B. `custom-s3`, `webdav`). */
  provider: string;
  /** Voller Speicher-Schlüssel im Eimer. */
  storageKey: string;
}

export interface AttachmentDirectUploadArgs {
  spaceId: string;
  /** Raum des Anhangs — bestimmt über `cloudFolderId` die Speicher-Kette. */
  roomId?: string;
  /** Client-gemintet via `attachmentStorageKey`. */
  storageKey: string;
  /** BEREITS verschlüsselter Anhang (AES-GCM, room-task-attachments.ts). */
  encrypted: Blob;
  contentType: string;
  /** Gerät, FÜR das hochgeladen wird (Raum-Rechte-Gate). */
  requesterDeviceId?: string;
}

/**
 * Client-direkter Upload (Weg A direkt auf einer Brücke, sonst Weg B über eine
 * online Brücke). `null` = kein Direkt-Weg möglich → Aufrufer nimmt den
 * Plattform-Fallback. Wirft `RoomCloudAccessDeniedError`, wenn dem Anfragenden das
 * Hochladen-Recht im Raum fehlt (kein stiller Fallback, der das Gate umginge).
 */
export async function uploadAttachmentDirect(
  args: AttachmentDirectUploadArgs,
): Promise<AttachmentUploadResult | null> {
  const chain = resolveAttachmentChain(args.spaceId, args.roomId, args.storageKey);
  if (!chain) return null;
  try {
    const res = await uploadBlobToSpaceChain(
      chain.candidates,
      args.encrypted,
      args.contentType,
      undefined,
      { spaceId: args.spaceId, folderId: chain.folderId, requesterDeviceId: args.requesterDeviceId },
    );
    return { provider: res.provider, storageKey: res.storage_key };
  } catch (err) {
    if (err instanceof RoomCloudAccessDeniedError) throw err;
    // direct_only_no_server_url u.Ä. → keine Brücke erreichbar/kein Direkt-Weg.
    console.warn('[Attachment-536c] Direkt-Upload nicht möglich, Plattform-Fallback:', err);
    return null;
  }
}

export interface AttachmentDirectDownloadArgs {
  spaceId: string;
  roomId?: string;
  provider: string;
  storageKey: string;
  mimeType: string;
  /** Größe des verschlüsselten Blobs (aktiviert Chunked-Range-Download). */
  size?: number;
  requesterDeviceId?: string;
}

/**
 * Client-direkter Download. Weg A (Brücke lädt selbst), sonst Weg B (Mitglied
 * relayt über eine online Brücke). `null` = kein Direkt-Weg → Plattform-Fallback.
 * Wirft `RoomCloudAccessDeniedError` bei fehlendem „sehen"-Recht.
 */
export async function downloadAttachmentDirect(
  args: AttachmentDirectDownloadArgs,
): Promise<Blob | null> {
  if (!args.roomId || !isDirectTransferSupported(args.provider)) return null;
  const folderId = getRoomCloudFolderId(args.spaceId, args.roomId);
  if (!folderId) return null;
  // Weg A: Dieses Gerät ist eine Brücke → direkt vom Speicher (kein Proxy).
  let raw = await fetchSpaceCloudBlobDirect(
    args.spaceId, folderId, args.provider, args.storageKey, args.mimeType,
    { size: args.size, requesterDeviceId: args.requesterDeviceId },
  );
  // Weg B: Mitglied ohne Geheimnis → Bytes über eine online Brücke relayen.
  if (!raw) {
    try {
      raw = await relayDownloadViaBridge({
        spaceId: args.spaceId, folderId, provider: args.provider,
        storageKey: args.storageKey, mimeType: args.mimeType, size: args.size,
      });
    } catch (err) {
      if (err instanceof RoomCloudAccessDeniedError) throw err;
      if (!(err instanceof NoBridgeOnlineError)) {
        console.warn('[Attachment-536c] Relay-Download fehlgeschlagen, Plattform-Fallback:', err);
      }
    }
  }
  return raw ?? null;
}

export interface AttachmentDirectDeleteArgs {
  spaceId: string;
  roomId?: string;
  provider: string;
  storageKey: string;
}

/**
 * Client-direktes Löschen — nur auf einem Brücken-Gerät (Geheimnis lokal) möglich.
 * `false` = kein Direkt-Adapter (Mitglied / kein Geheimnis / kein zugeordneter
 * Ordner) → der Aufrufer nimmt den Plattform-Fallback.
 */
export async function deleteAttachmentDirect(
  args: AttachmentDirectDeleteArgs,
): Promise<boolean> {
  if (!args.roomId || !isDirectTransferSupported(args.provider)) return false;
  const folderId = getRoomCloudFolderId(args.spaceId, args.roomId);
  if (!folderId) return false;
  const adapter = buildSpaceDirectAdapterByProvider(args.spaceId, folderId, args.provider);
  if (!adapter) return false;
  try {
    await adapter.delete(args.storageKey);
    return true;
  } catch (err) {
    console.warn('[Attachment-536c] Direkt-Löschen fehlgeschlagen, Plattform-Fallback:', err);
    return false;
  }
}
