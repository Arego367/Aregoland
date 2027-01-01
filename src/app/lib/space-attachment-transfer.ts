/**
 * Client-direkter Transport für Raum-/Aufgaben-Anhänge (536c Foundation, 536d Wiring).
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
 * SPEICHER-MODELL (CEO 536/Schritt J — Modell 2, „Per-Haus-Anhang-Speicher"):
 * Raum-Aufgaben hängen am HAUS, nicht an einem Raum (kein `roomId`, Befund 536i) —
 * deshalb gibt es KEINEN raum-gebundenen Ziel-Ordner. Stattdessen richtet ein
 * Verwalter EINEN Haus-Anhang-Speicher ein: einen Haus-Wolke-Ordner OHNE
 * Raum-Bindung (`evaluateRoomCloudAccess` = 'no-room' → alle Haus-Mitglieder
 * dürfen laden, genau das heutige Zugriffsverhalten der Aufgaben). Der Zeiger auf
 * diesen Ordner + seine NICHT-geheime Provider-Kette liegt am `Space`
 * (`attachmentCloudFolder`, spaces-domain.ts) und reist mit dem Space-Sync zu
 * ALLEN Mitgliedern — damit ein Mitglied OHNE Geheimnis die Kandidaten lokal bauen
 * und über eine online Brücke relayen kann (Weg B). Die Geheimnisse selbst bleiben
 * client-seitig auf den Brücken-Geräten (space-cloud-folder-secret-sync), NIE auf
 * dem Server. Der Schlüssel-Namensraum (`room-task-attachments/<spaceId>/<id>`)
 * trennt die Anhänge von den Wolke-Dateien im selben Eimer.
 *
 * OHNE eigenen Speicher geht nichts (Aras, 3475, 20.10.2026): Aregoland speichert
 * nichts von Häusern — keine Nachweise, kein Haus-Bild, keine Emojis. Den früheren
 * Plattform-Fallback (Modell b, Server-signierte URL zum Plattform-Eimer) gibt es
 * nicht mehr. Ein Haus ohne eingerichteten Anhang-Speicher (`attachmentCloudFolder`
 * fehlt / keine direkt-fähige Provider-Kette) → `spaceHasAttachmentStorage` ist
 * `false`, und die Aufrufer lehnen VOR dem Speichern ab (HouseStorageMissingError).
 *
 * SELBST-SAAT (A6b-pre): Der Speicher-Schlüssel wird hier rein client-seitig
 * gemintet (kein Server-Mint) — wie das Haus-Wolke-Seeding.
 *
 * KRYPTO bleibt unangetastet: Die Anhang-E2E-Verschlüsselung (AES-GCM-256,
 * Schlüssel im Räume-Sync) liegt weiterhin in room-task-attachments.ts. Dieses
 * Modul bewegt nur die BEREITS verschlüsselten Bytes — es kennt den Klartext nie.
 */

import { loadSpaces, memberHasDevice, saveSpaces } from '@/app/lib/spaces-domain';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { SpaceVersionStore } from '@/app/lib/gossip';
import { sendRosterChangeToRoster } from '@/app/lib/space-sync-send';
import { scheduleHouseStateToNodes } from '@/app/lib/node-house-state';
import { RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
import { isDirectTransferSupported } from '@/app/lib/cloud-storage-adapter';
import {
  uploadBlobToSpaceChain,
  fetchSpaceCloudBlobDirect,
  buildSpaceDirectAdapterByProvider,
  getSpaceFolderProviderChain,
  type SpaceUploadCandidate,
} from '@/app/lib/space-cloud-api';
import { relayDownloadViaBridge, NoBridgeOnlineError } from '@/app/lib/space-cloud-relay';
import { houseRoles, houseText } from '@/app/lib/core/house-core';

// 4014d (N2, 3642s): the storage key, the chain, the folder to address and
// what setting a folder writes run in the core (`core/src/cards/house/chat_files.rs`);
// the cloud calls, the house store's loader and the transfers stay here.
function aask<R>(op: string, args: Record<string, unknown>, direct?: (p: string) => boolean): R {
  return houseRoles<R>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])), direct ? { direct: (p: string) => direct(p) } : {});
}

// ── Per-Haus-Anhang-Speicher (Modell 2): Zeiger + nicht-geheime Kette am Space ──

export interface AttachmentCloudFolder {
  /** Id des Haus-Wolke-Ordners, der die Anhänge hält (OHNE Raum-Bindung). */
  folderId: string;
  /** Nicht-geheime Provider-Kette (für die Kandidaten auf JEDEM Gerät, auch Mitglied). */
  providers: Array<{ position: number; provider: string }>;
}

/** Den eingerichteten Anhang-Speicher des Hauses lesen, oder `null`. */
export function getSpaceAttachmentFolder(spaceId: string): AttachmentCloudFolder | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  return space?.attachmentCloudFolder ?? null;
}

/**
 * Den Haus-Anhang-Speicher (neu) festlegen oder lösen (`folderId === null`).
 * Liest die NICHT-geheime Provider-Kette des Ordners (Positionen + Provider-Namen
 * — verfügbar auf einem Brücken-/Verwalter-Gerät, das das Geheimnis hält) und
 * schreibt sie zusammen mit der Ordner-Id ans `Space`. Das propagiert über den
 * Space-Sync (P2P) zu ALLEN Mitgliedern. Die Geheimnisse selbst werden NICHT
 * mitgeschrieben (eiserne Regel) — sie liegen auf den Brücken-Geräten.
 *
 * Gibt `true` zurück, wenn sich etwas geändert hat; `false`, wenn der Ordner keine
 * direkt-fähige Provider-Kette trägt (dann hat das Haus weiter keinen Speicher).
 * Aufrufer ist die Einrichtungs-UI (Folge-Schritt 536k), nachdem ein Verwalter
 * einen Haus-Wolke-Ordner gewählt/angelegt und dessen Provider-Kette gesetzt hat.
 */
export async function setSpaceAttachmentFolder(
  actor: string,
  spaceId: string,
  folderId: string | null,
): Promise<boolean> {
  const spaces = loadSpaces();
  const si = spaces.findIndex((s) => s.id === spaceId);
  if (si < 0) return false;
  const chain = folderId ? (await getSpaceFolderProviderChain(actor, spaceId, folderId)).providers : [];
  const step = attachmentFolderNext(folderId, chain, spaces[si].attachmentCloudFolder, isDirectTransferSupported);
  if (!step.changed) return false; // kein direkt-fähiger Provider, oder nichts Neues
  spaces[si] = { ...spaces[si], attachmentCloudFolder: step.next };
  if (!saveSpaces(spaces)) return false;
  // 5530mp: a plain local save reached nobody — the members read „no storage"
  // until something else in the house changed. Like a room's cloud folder
  // (3248b): the house version goes up and every member and the node get it.
  const me = hausIdentity(spaceId)?.deviceId;
  if (me) {
    const role = spaces[si].members.find((m) => memberHasDevice(m, me))?.role ?? 'guest';
    SpaceVersionStore.increment(spaceId, me, role);
    sendRosterChangeToRoster(spaces[si], me, []);
    scheduleHouseStateToNodes(spaceId);
  }
  return true;
}

/**
 * What setting the house's attachment folder writes: with a
 * folder, its direct-capable providers sorted by position — none, and nothing
 * is set; `changed` only when the record really differs.
 */
export function attachmentFolderNext(
  folderId: string | null,
  chain: Array<{ position: number; provider: string }>,
  cur: AttachmentCloudFolder | undefined,
  direct: (provider: string) => boolean,
): { changed: boolean; next?: AttachmentCloudFolder } {
  return aask('attachmentFolderNext', { folderId, chain, cur }, direct);
}

/**
 * Die Speicher-Kette des Haus-Anhang-Speichers in Upload-Kandidaten übersetzen.
 * `null`, wenn das Haus keinen Anhang-Speicher eingerichtet hat oder dessen Kette
 * keinen direkt-fähigen Provider trägt (= das Haus hat keinen Speicher). Die Kandidaten tragen leere `upload_url` (rein client-direkt; kein
 * Server-URL). Liest die Kette vom `Space` (nicht aus dem Brücken-Geheimnis-Store)
 * — funktioniert damit auch auf einem Mitglied-Gerät ohne Geheimnis (Weg B).
 */
function resolveAttachmentChain(
  spaceId: string,
  storageKey: string,
): { folderId: string; candidates: SpaceUploadCandidate[] } | null {
  return attachmentChainFrom(getSpaceAttachmentFolder(spaceId), storageKey, isDirectTransferSupported);
}

/** {@link resolveAttachmentChain} over the folder handed in. */
export function attachmentChainFrom(
  folder: AttachmentCloudFolder | null,
  storageKey: string,
  direct: (provider: string) => boolean,
): { folderId: string; candidates: SpaceUploadCandidate[] } | null {
  return aask('attachmentChainFrom', { folder, storageKey }, direct);
}

/**
 * True when the house has its own storage with a direct-capable provider —
 * the only place proofs, the house image and the house emojis can go (3475).
 * False = refuse before anything is stored; there is no platform storage.
 */
export function spaceHasAttachmentStorage(spaceId: string): boolean {
  return resolveAttachmentChain(spaceId, '') !== null;
}

export interface AttachmentUploadResult {
  /** Speicher-Backend, das die (verschlüsselten) Bytes hält (z.B. `custom-s3`, `webdav`). */
  provider: string;
  /** Voller Speicher-Schlüssel im Eimer. */
  storageKey: string;
  /**
   * House cloud folder the bytes were written to. Callers store it in the
   * record, so a later folder switch/unset does not make the object unreadable.
   */
  folderId: string;
}

export interface AttachmentDirectUploadArgs {
  spaceId: string;
  /** Client-gemintet (kein Server-Mint). */
  storageKey: string;
  /** BEREITS verschlüsselter Anhang (AES-GCM, room-task-attachments.ts). */
  encrypted: Blob;
  contentType: string;
  /** Gerät, FÜR das hochgeladen wird (Rechte-Gate; beim raumlosen Speicher = self). */
  requesterDeviceId?: string;
}

/**
 * Client-direkter Upload (Weg A direkt auf einer Brücke, sonst Weg B über eine
 * online Brücke; das Chunking erledigt `uploadBlobToSpaceChain` →
 * cloud-transfer-engine). `null` = kein Speicher eingerichtet oder keine Brücke
 * erreichbar → der Aufrufer meldet es (es gibt keinen Plattform-Weg). Wirft
 * `RoomCloudAccessDeniedError` nur, falls ein Rechte-Gate verbietet (beim raumlosen
 * Anhang-Speicher kommt das nicht vor).
 */
export async function uploadAttachmentDirect(
  args: AttachmentDirectUploadArgs,
): Promise<AttachmentUploadResult | null> {
  const chain = resolveAttachmentChain(args.spaceId, args.storageKey);
  if (!chain) return null;
  try {
    const res = await uploadBlobToSpaceChain(
      chain.candidates,
      args.encrypted,
      args.contentType,
      { spaceId: args.spaceId, folderId: chain.folderId, requesterDeviceId: args.requesterDeviceId },
    );
    return { provider: res.provider, storageKey: res.storage_key, folderId: chain.folderId };
  } catch (err) {
    if (err instanceof RoomCloudAccessDeniedError) throw err;
    // direct_only_no_server_url u.Ä. → keine Brücke erreichbar/kein Direkt-Weg.
    console.warn('[Attachment-536d] Direkt-Upload nicht möglich:', err);
    return null;
  }
}

export interface AttachmentDirectDownloadArgs {
  spaceId: string;
  provider: string;
  storageKey: string;
  mimeType: string;
  /** Größe des verschlüsselten Blobs (aktiviert Chunked-Range-Download). */
  size?: number;
  requesterDeviceId?: string;
  /**
   * Folder recorded at upload time. Set = use it (the object lives there even
   * after the house switched or unset its attachment folder); missing (old
   * records) = the folder configured now.
   */
  folderId?: string;
}

/**
 * Folder to address for an object: the one recorded at upload time, else the
 * house's current attachment folder, else `null` (nothing configured here).
 */
function attachmentFolderIdFor(spaceId: string, recorded?: string): string | null {
  return attachmentFolderIdIn(getSpaceAttachmentFolder(spaceId), recorded);
}

/** {@link attachmentFolderIdFor} over the folder handed in. */
export function attachmentFolderIdIn(folder: AttachmentCloudFolder | null, recorded?: string): string | null {
  return aask('attachmentFolderIdIn', { folder, recorded });
}

/**
 * True when a house-stored object (no recorded folder) cannot even be
 * addressed on this device because no attachment folder is configured — a
 * different situation than "no bridge online", which a retry can fix.
 */
export function attachmentFolderMissing(spaceId: string, recordedFolderId?: string): boolean {
  return attachmentFolderIdFor(spaceId, recordedFolderId) === null;
}

/**
 * Client-direkter Download. Weg A (Brücke lädt selbst), sonst Weg B (Mitglied
 * relayt über eine online Brücke). `null` = kein Direkt-Weg (keine Brücke online).
 * Wirft `RoomCloudAccessDeniedError` nur bei einem aktiven Rechte-Gate.
 */
export async function downloadAttachmentDirect(
  args: AttachmentDirectDownloadArgs,
): Promise<Blob | null> {
  if (!isDirectTransferSupported(args.provider)) return null;
  const folderId = attachmentFolderIdFor(args.spaceId, args.folderId);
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
        console.warn('[Attachment-536d] Relay-Download fehlgeschlagen:', err);
      }
    }
  }
  return raw ?? null;
}

export interface AttachmentDirectDeleteArgs {
  spaceId: string;
  provider: string;
  storageKey: string;
  /** Folder recorded at upload time; missing = current folder (see download). */
  folderId?: string;
}

/**
 * Client-direktes Löschen — nur auf einem Brücken-Gerät (Geheimnis lokal) möglich.
 * `false` = kein Direkt-Adapter (Mitglied / kein Geheimnis / kein Anhang-Speicher).
 * Ein Mitglied ohne Geheimnis kann house-gespeicherte Anhänge nicht direkt löschen
 * (es gibt noch kein Lösch-Relay) — der Aufrufer behandelt das als Best-Effort
 * (die Aufgaben-Referenz wird ohnehin entfernt; verwaiste Bytes räumt später eine
 * Brücke). KEIN Server-Löschen für Haus-Speicher (der Server hält dessen Geheimnis
 * nicht).
 */
export async function deleteAttachmentDirect(
  args: AttachmentDirectDeleteArgs,
): Promise<boolean> {
  if (!isDirectTransferSupported(args.provider)) return false;
  const folderId = attachmentFolderIdFor(args.spaceId, args.folderId);
  if (!folderId) return false;
  const adapter = buildSpaceDirectAdapterByProvider(args.spaceId, folderId, args.provider);
  if (!adapter) return false;
  try {
    await adapter.delete(args.storageKey);
    return true;
  } catch (err) {
    console.warn('[Attachment-536d] Direkt-Löschen fehlgeschlagen:', err);
    return false;
  }
}
