// Aufgabe 524ca — Mitglied→Brücke-Relay für die HAUS-Wolke (Direkt-Transfer Teil 2).
//
// Modell (Weg B, Aras 524bo/524bs, CEO 524bk/524bt): NUR ein speicher-besitzendes
// Gerät (Gründer + CAP_MANAGE-Verwalter) hält das Speicher-Geheimnis lokal
// (space-cloud-folder-secret-sync.ts) und redet direkt mit dem externen Speicher
// (S3/WebDAV/Google). Ein normales Mitglied hat KEIN Geheimnis. Statt über den
// Server-Byte-Proxy schiebt es seine — bereits Ordner-Schlüssel-verschlüsselten —
// Bytes P2P über ein ONLINE Brücken-Gerät: Mitglied ↔ Brücke ↔ Speicher.
//
// EISERNE REGEL: Das Speicher-Geheimnis verlässt NIE das Brücken-Gerät. Der
// Signaling-Server vermittelt nur die 1:1-libsignal-Nachrichten (gleicher opake
// `space_sync_enc`-Envelope wie der Haus-Voll-Sync / Ordner-Schlüssel / Index),
// speichert KEINE Bytes und sieht nur Ciphertext + `space_id`/Ziel-ID (Routing).
//
// Anders als der Desktop-Bridge-Relay (tauri-bridge.ts, desktop_relay_*) schreibt
// die Brücke NICHTS auf die lokale Platte — sie hält die Bytes nur im RAM, bis sie
// sie zum externen Speicher überträgt bzw. von dort holt.
//
// Rechte-Durchsetzung (524bx): Die Brücke prüft VOR jeder Operation die Raum-Rechte
// (sehen/hochladen/löschen) des ANFRAGENDEN Mitglieds — gegen die libsignal-
// authentifizierte Absender-ID (`sender_device_id` des Envelopes), NICHT gegen ein
// vom Mitglied behauptetes Feld (sonst wäre das Gate trivial fälschbar). Da nur die
// Brücke das Geheimnis hat, kann kein Mitglied das Gate umgehen.
//
// Auffindbarkeit: Ein Mitglied schickt ein „Angebot" an ALLE Brücken-Geräte des
// Hauses und nimmt die ERSTE Zusage. Sagt binnen Zeitlimit keine Brücke zu, ist
// keine online → ehrliche Klartext-Meldung (Aras 524bq: keine Zukunfts-Versprechen,
// keine Server-Byte-Proxy-Dauerlösung). Der Aufrufer (space-cloud-api) nutzt den
// Server-Proxy bis A6b nur noch als gracefulen Notnagel, nicht als Dauerbetrieb.

import { hausDeviceId } from '@/app/lib/identities/haus-identity';
import { sendSpaceSync, type SpaceSyncResult } from '@/app/lib/spaces-api';

import {
  listBridgeDeviceIds,
  getSpaceFolderProviderFullConfig,
  readSpaceFolderProviderSecrets,
} from '@/app/lib/space-cloud-folder-secret-sync';
import {
  resolveStorageAdapter,
  isDirectTransferSupported,
  StorageAdapterError,
  isDesktopSlotForDevice,
  type StorageAdapter,
} from '@/app/lib/cloud-storage-adapter';
import { uploadFile, downloadFile } from '@/app/lib/cloud-transfer-engine';
import { enterTransferGate } from '@/app/lib/transfer-gate';
import { getUploadRateLimitBytesPerSec, getDownloadRateLimitBytesPerSec } from '@/app/lib/cloud-api';
import { evaluateRoomCloudAccess, evaluateRoomAccess, RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
import { isSpaceMemberDevice } from '@/app/lib/space-member-gate';
import { readSpaceRecords, spaceChainFolderId, type SpaceIndexFileRecord, type SpaceIndexFileVersionRecord, type SpaceIndexDownloadRecord } from '@/app/lib/space-cloud-index-sync';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

// ── Parameter ────────────────────────────────────────────────────────────────

/**
 * Roh-Größe pro Chunk; base64 bläht ~4/3 auf. Größer = weniger Ratchet-Schritte.
 * GEKOPPELT an das Body-Limit von POST /space-sync (SPACE_SYNC_MAX_BODY_BYTES,
 * signaling-server/server.js, 1 MiB): ein Chunk-Frame wird base64-kodiert
 * (×4/3) und dann in den libsignal-Envelope gepackt (nochmal ×4/3 + Overhead)
 * — 256 KiB roh ≈ 470 KB Body. Wer den Chunk vergrößert, muss gegen dieses
 * Limit rechnen, sonst weist der Server jeden Strom-Frame mit 413 ab (sendSeq
 * wirft dann sofort — kein stilles Scheitern mehr, aber der Relay wäre wieder
 * genauso tot wie vor der 8-KiB→1-MiB-Weitung).
 */
const CHUNK_SIZE = 256 * 1024;
/** Wartezeit auf die erste Brücken-Zusage (Angebot/Anfrage). */
const OFFER_TIMEOUT_MS = 8000;
/** Inaktivitäts-Limit pro laufendem Transfer (kein Frame mehr → Abbruch). */
const INACTIVITY_TIMEOUT_MS = 30000;
/**
 * Hard ceiling of ONE relayed upload. The bridge holds the whole file in memory
 * until it goes to the storage, so the offer's size is checked against this and
 * the arriving bytes against the offer — before, `totalBytes` was stored and
 * never compared, and a member could stream chunks with any `seq` until the
 * bridge device ran out of memory.
 */
const RELAY_MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
/** Open bridge-side transfers per requesting device, and in total. */
const RELAY_MAX_TRANSFERS_PER_SENDER = 3;
const RELAY_MAX_TRANSFERS_TOTAL = 12;
/**
 * The key spaces a member may relay an upload into — the house's own objects
 * (`<prefix>/<spaceId>/<id>[...]`): cloud files and versions, task attachments,
 * download entries, images. Anything else (another house, the owner's personal
 * cloud in the same bucket, a path with `..`) is refused before any adapter call.
 */
const RELAY_UPLOAD_KEY_PREFIXES = ['space-cloud', 'room-task-attachments', 'space-downloads', 'space-images'];
const RELAY_KEY_TAIL = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

export function isRelayUploadKeyForSpace(spaceId: string, storageKey: unknown): boolean {
  if (typeof storageKey !== 'string' || !spaceId || storageKey.length > 512) return false;
  for (const prefix of RELAY_UPLOAD_KEY_PREFIXES) {
    const head = `${prefix}/${spaceId}/`;
    if (!storageKey.startsWith(head)) continue;
    const tail = storageKey.slice(head.length);
    return RELAY_KEY_TAIL.test(tail) && !tail.split('/').some((seg) => seg === '.' || seg === '..');
  }
  return false;
}

// ── Fehler ───────────────────────────────────────────────────────────────────

/**
 * Keine Brücke hat zugesagt (keine online / keine mit Geheimnis erreichbar).
 * Der Aufrufer entscheidet, ob er (bis A6b) graceful auf den Server-Proxy fällt
 * oder die ehrliche Meldung zeigt.
 */
export class NoBridgeOnlineError extends Error {
  constructor() {
    super('no_bridge_online');
    this.name = 'NoBridgeOnlineError';
  }
}

// ── Drahtformat ──────────────────────────────────────────────────────────────

type CandidateRef = { position: number; provider: string; storage_key: string };

interface RelayBase {
  kind: 'space-cloud-relay';
  space_id: string;
  requestId: string;
}
// Mitglied → Brücken. 856: KEINE Kandidaten mehr — das Mitglied kennt die
// Provider-Kette des Ordners nicht (kein Geheimnis, keine non-secret Config
// lokal). Es gibt nur den client-gemünzten Ziel-`storageKey` mit; die Brücke löst
// ihre EIGENE Kette für `folderId` auf und lädt dorthin hoch.
interface UploadOfferMsg extends RelayBase {
  op: 'upload-offer';
  folderId: string;
  storageKey: string;
  contentType: string;
  totalBytes: number;
}
// Mitglied → Gewinner-Brücke
interface UploadChunkMsg extends RelayBase {
  op: 'upload-chunk';
  seq: number;
  data: string; // base64
  last: boolean;
}
// Brücke → Mitglied
interface UploadResultMsg extends RelayBase {
  op: 'upload-result';
  ok: boolean;
  provider?: string;
  storage_key?: string;
  error?: string;
}
// Mitglied → Brücken
interface DownloadRequestMsg extends RelayBase {
  op: 'download-request';
  folderId: string;
  provider: string;
  storageKey: string;
  mimeType: string;
  size?: number;
}
// Mitglied → Gewinner-Brücke
interface DownloadGoMsg extends RelayBase {
  op: 'download-go';
}
// Brücke → Mitglied
interface DownloadChunkMsg extends RelayBase {
  op: 'download-chunk';
  seq: number;
  data: string; // base64
  last: boolean;
}
interface DownloadResultMsg extends RelayBase {
  op: 'download-result';
  ok: false;
  error: string;
}
// Brücke → Mitglied: generische Zusage (Upload + Download)
interface AcceptMsg extends RelayBase {
  op: 'accept';
}
// Brücke → Mitglied: Ablehnung (denied = Recht fehlt; unsupported = keine Brücke/kein Adapter)
interface RejectMsg extends RelayBase {
  op: 'reject';
  reason: 'denied' | 'unsupported' | 'error';
}
// beide Richtungen: Abbruch (Gewinner steht fest → Verlierer aufräumen; o. Fehler)
interface CancelMsg extends RelayBase {
  op: 'cancel';
}

export type SpaceCloudRelayMessage =
  | UploadOfferMsg
  | UploadChunkMsg
  | UploadResultMsg
  | DownloadRequestMsg
  | DownloadGoMsg
  | DownloadChunkMsg
  | DownloadResultMsg
  | AcceptMsg
  | RejectMsg
  | CancelMsg;

export function isSpaceCloudRelayMessage(payload: unknown): payload is SpaceCloudRelayMessage {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { kind?: unknown }).kind === 'space-cloud-relay' &&
    typeof (payload as { requestId?: unknown }).requestId === 'string'
  );
}

// ── base64-Helfer (wie tauri-bridge.ts) ──────────────────────────────────────

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function decodeBase64(data: string): Uint8Array {
  const bin = atob(data);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

// libsignal ist zustandsbehaftet: der Ratchet schreitet PRO Verschlüsselung fort,
// zwei gleichzeitige `encryptSpaceSync` auf DERSELBEN Session zerstören die
// Reihenfolge. Deshalb läuft JEDE Nachricht an ein Ziel durch eine pro-Ziel
// serialisierte Warteschlange — Steuer-Frames (`send`, fire-and-forget) UND
// Strom-Frames (`sendSeq`, awaitend) teilen sich dieselbe Kette, sodass nie zwei
// Verschlüsselungen ans selbe Ziel überlappen. Der Server reicht die Frames in
// Empfangsreihenfolge ans Ziel weiter.
const sendChains = new Map<string, Promise<unknown>>();
function enqueueSend(target: string, msg: SpaceCloudRelayMessage): Promise<SpaceSyncResult> {
  const prev = sendChains.get(target) ?? Promise.resolve();
  // 1221: KEINE Auffächerung auf die Geschwister des Ziels — das hier ist ein
  // Punkt-zu-Punkt-Strom an genau eine Brücke. Aufgefächert gingen die
  // 256-KiB-Stücke N-fach raus, und die Geschwister der Brücke würden den
  // Handschlag mitbeantworten und die Gewinner-Kür zerlegen.
  const result = prev.then(() => sendSpaceSync(target, msg, { noFanout: true }));
  // Die Kette selbst bleibt fehler-tolerant (sendSpaceSync wirft nie, aber die
  // Kette darf auch künftig nicht an einem Glied hängenbleiben).
  const next = result.then(() => {}, () => {});
  sendChains.set(target, next);
  // Kette aufräumen, sobald sie leer läuft (kein unbegrenztes Map-Wachstum).
  void next.then(() => {
    if (sendChains.get(target) === next) sendChains.delete(target);
  });
  return result;
}
/** Steuer-Nachricht (Einzel-Frame): fire-and-forget, aber pro-Ziel serialisiert. */
function send(target: string, msg: SpaceCloudRelayMessage): void {
  void enqueueSend(target, msg);
}
/**
 * Strom-Frame: pro-Ziel serialisiert senden und auf den Abschluss warten.
 * Eine aktive Server-ABLEHNUNG des Frames (z.B. 413 body_too_large) wirft
 * sofort — der laufende Transfer bricht dann mit klarem Fehler ab, statt still
 * weiterzustreamen und erst nach dem 30-s-Inaktivitäts-Timeout aufzugeben.
 * Genau so lief es vorher IMMER: jeder 256-KiB-Chunk riss die alte 8-KiB-
 * Grenze von /space-sync, das {ok:false} wurde geschluckt, und jeder
 * Brücken-Transfer endete im Timeout + Server-Proxy-Fallback (Befund 814/815).
 * Netz-Fehler werfen ebenfalls (der Frame kam nicht an, Weitersenden wäre
 * sinnlos); nur der Erfolg lässt den Strom weiterlaufen.
 */
async function sendSeq(target: string, msg: SpaceCloudRelayMessage): Promise<void> {
  const r = await enqueueSend(target, msg);
  if (!r.ok) throw new Error(`relay_frame_${r.reason ?? 'failed'}${r.status ? `_${r.status}` : ''}`);
}

/** 3301 (H1): this device's id in that Haus (its Haus identity). */
function myDeviceId(spaceId: string): string {
  return hausDeviceId(spaceId) ?? '';
}

/** Brücken-Geräte eines Hauses ohne das eigene Gerät. */
function otherBridges(spaceId: string): string[] {
  const me = myDeviceId(spaceId);
  return listBridgeDeviceIds(spaceId).filter((d) => d && d !== me);
}

// ── Adapter-Auflösung auf der Brücke (Eigenkopie, vermeidet Import-Zyklus) ─────
//
// space-cloud-api.ts importiert dieses Modul für die Mitglied-Seite; daher darf
// das Relay NICHT zurück auf space-cloud-api importieren. Die zwei winzigen
// Adapter-Helfer sind Spiegel von space-cloud-api.buildSpaceDirectAdapter*.

function bridgeAdapter(
  spaceId: string,
  folderId: string,
  position: number,
  provider: string,
): StorageAdapter | null {
  if (!isDirectTransferSupported(provider)) return null;
  // Der Slot an dieser Position muss wirklich diesen Anbieter führen (Spiegel von
  // space-cloud-api.buildSpaceDirectAdapter).
  // 3764j: a subfolder is served with its top folder's chain (card 10.5).
  folderId = spaceChainFolderId(spaceId, folderId);
  const slotId = `${spaceId}:${folderId}:${position}`;
  if (!readSpaceFolderProviderSecrets().some((r) => r.id === slotId && r.provider === provider)) return null;
  const fullConfig = getSpaceFolderProviderFullConfig(spaceId, folderId, position);
  if (!fullConfig) return null; // dieses Gerät ist keine Brücke (kein Geheimnis)
  // „Eigener PC": nur der gebundene PC hält den Ordner — eine andere Brücke darf
  // für diesen Slot nicht einspringen (sie schriebe in ihren eigenen Ordner).
  if (provider === 'aregoland-desktop' && !isDesktopSlotForDevice(fullConfig, myDeviceId(spaceId))) return null;
  try {
    return resolveStorageAdapter(provider, fullConfig);
  } catch {
    return null;
  }
}

function isProviderFull(status: number): boolean {
  return status === 507 || status === 413;
}

// ─────────────────────────────────────────────────────────────────────────────
// MITGLIED-SEITE — laufende Transfers, auf Antworten der Brücke wartend
// ─────────────────────────────────────────────────────────────────────────────

interface MemberUpload {
  type: 'upload';
  winner: string | null;
  settle: (err: Error | null, result?: { provider: string; storage_key: string }) => void;
}
interface MemberDownload {
  type: 'download';
  winner: string | null;
  chunks: Map<number, Uint8Array>;
  lastSeq: number | null;
  settle: (err: Error | null, bytes?: Uint8Array) => void;
  bump: () => void; // Inaktivitäts-Timer zurücksetzen
}
type MemberTransfer = MemberUpload | MemberDownload;

const memberTransfers = new Map<string, MemberTransfer>();

/**
 * Mitglied-Seite: eine — bereits verschlüsselte — Datei über eine online Brücke
 * zum externen Speicher hochladen. Das Mitglied gibt nur den client-gemünzten
 * Ziel-`storageKey` mit; die Brücke löst die Provider-Kette des `folderId` aus
 * ihren EIGENEN Geheimnis-Slots auf (856 — das Mitglied hat keine Kette lokal).
 * Wirft `NoBridgeOnlineError`, wenn keine Brücke zusagt, bzw.
 * `RoomCloudAccessDeniedError`, wenn die Brücke das Hochladen-Recht im Raum
 * verweigert (kein stiller Fallback, der das Gate umginge).
 */
export async function relayUploadViaBridge(args: {
  spaceId: string;
  folderId: string;
  storageKey: string;
  blob: Blob;
  contentType: string;
}): Promise<{ provider: string; storage_key: string }> {
  const bridges = otherBridges(args.spaceId);
  if (!bridges.length) throw new NoBridgeOnlineError();

  const requestId = crypto.randomUUID();
  const bytes = new Uint8Array(await args.blob.arrayBuffer());

  const winner = await new Promise<string>((resolve, reject) => {
    let decided = false;
    const offerTimer = setTimeout(() => {
      if (decided) return;
      decided = true;
      memberTransfers.delete(requestId);
      reject(new NoBridgeOnlineError());
    }, OFFER_TIMEOUT_MS);

    const transfer: MemberUpload = {
      type: 'upload',
      winner: null,
      settle: () => {}, // wird nach der Auswahl gesetzt
    };
    // Während der Angebots-Phase nimmt der Dispatcher accept/reject über onOffer.
    (transfer as unknown as { onOffer?: (from: string, msg: SpaceCloudRelayMessage) => void }).onOffer = (
      from,
      msg,
    ) => {
      if (decided) return;
      if (msg.op === 'accept') {
        decided = true;
        clearTimeout(offerTimer);
        transfer.winner = from;
        // Verlierer-Brücken aufräumen (best effort).
        for (const b of bridges) if (b !== from) send(b, { kind: 'space-cloud-relay', space_id: args.spaceId, requestId, op: 'cancel' });
        resolve(from);
      } else if (msg.op === 'reject' && msg.reason === 'denied') {
        decided = true;
        clearTimeout(offerTimer);
        memberTransfers.delete(requestId);
        reject(new RoomCloudAccessDeniedError('upload', null));
      }
      // reject:unsupported/error → diese Brücke kann nicht; auf andere / Timeout warten.
    };
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);

    // Angebot an alle Brücken (nur Routing-Felder + Ziel-Key, KEINE Kette/Geheimnis).
    for (const b of bridges) {
      send(b, {
        kind: 'space-cloud-relay',
        space_id: args.spaceId,
        requestId,
        op: 'upload-offer',
        folderId: args.folderId,
        storageKey: args.storageKey,
        contentType: args.contentType,
        totalBytes: bytes.length,
      });
    }
  });

  // Phase 2: Chunks an die Gewinner-Brücke streamen, auf das Ergebnis warten.
  return await new Promise<{ provider: string; storage_key: string }>((resolve, reject) => {
    let done = false;
    let inactivity = setTimeout(onInactive, INACTIVITY_TIMEOUT_MS);
    function bump() {
      clearTimeout(inactivity);
      inactivity = setTimeout(onInactive, INACTIVITY_TIMEOUT_MS);
    }
    function onInactive() {
      if (done) return;
      done = true;
      memberTransfers.delete(requestId);
      send(winner, { kind: 'space-cloud-relay', space_id: args.spaceId, requestId, op: 'cancel' });
      reject(new Error('relay_upload_timeout'));
    }
    const transfer: MemberUpload = {
      type: 'upload',
      winner,
      settle: (err, result) => {
        if (done) return;
        done = true;
        clearTimeout(inactivity);
        memberTransfers.delete(requestId);
        if (err) reject(err);
        else resolve(result!);
      },
    };
    (transfer as unknown as { bump?: () => void }).bump = bump;
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);

    void (async () => {
      // Auch der Relay-Weg zur Brücke ist eine echte Übertragung — durch die
      // gemeinsame Schleuse (894), sonst liefe Weg B am Tempo-Deckel vorbei.
      const pass = enterTransferGate('community', 'send');
      try {
        const total = bytes.length;
        let seq = 0;
        for (let off = 0; off < total || seq === 0; off += CHUNK_SIZE) {
          if (done) return;
          const slice = bytes.subarray(off, Math.min(off + CHUNK_SIZE, total));
          const last = off + CHUNK_SIZE >= total;
          await pass.bytes(slice.length);
          await sendSeq(winner, {
            kind: 'space-cloud-relay',
            space_id: args.spaceId,
            requestId,
            op: 'upload-chunk',
            seq: seq++,
            data: encodeBase64(slice),
            last,
          });
          bump();
          if (last) break;
        }
      } catch (err) {
        if (!done) {
          done = true;
          clearTimeout(inactivity);
          memberTransfers.delete(requestId);
          reject(err instanceof Error ? err : new Error('relay_upload_send_failed'));
        }
      } finally {
        pass.done();
      }
    })();
  });
}

/**
 * Mitglied-Seite: eine Haus-Wolke-Datei über eine online Brücke vom externen
 * Speicher holen. Liefert den (noch Ordner-Schlüssel-verschlüsselten) Blob.
 * Wirft `NoBridgeOnlineError` bzw. `RoomCloudAccessDeniedError` analog zum Upload.
 */
export async function relayDownloadViaBridge(args: {
  spaceId: string;
  folderId: string;
  provider: string;
  storageKey: string;
  mimeType: string;
  size?: number;
}): Promise<Blob> {
  const bridges = otherBridges(args.spaceId);
  if (!bridges.length) throw new NoBridgeOnlineError();

  const requestId = crypto.randomUUID();

  const winner = await new Promise<string>((resolve, reject) => {
    let decided = false;
    const offerTimer = setTimeout(() => {
      if (decided) return;
      decided = true;
      memberTransfers.delete(requestId);
      reject(new NoBridgeOnlineError());
    }, OFFER_TIMEOUT_MS);

    const transfer: MemberDownload = {
      type: 'download',
      winner: null,
      chunks: new Map(),
      lastSeq: null,
      settle: () => {},
      bump: () => {},
    };
    (transfer as unknown as { onOffer?: (from: string, msg: SpaceCloudRelayMessage) => void }).onOffer = (
      from,
      msg,
    ) => {
      if (decided) return;
      if (msg.op === 'accept') {
        decided = true;
        clearTimeout(offerTimer);
        for (const b of bridges) if (b !== from) send(b, { kind: 'space-cloud-relay', space_id: args.spaceId, requestId, op: 'cancel' });
        resolve(from);
      } else if (msg.op === 'reject' && msg.reason === 'denied') {
        decided = true;
        clearTimeout(offerTimer);
        memberTransfers.delete(requestId);
        reject(new RoomCloudAccessDeniedError('see', null));
      }
    };
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);

    for (const b of bridges) {
      send(b, {
        kind: 'space-cloud-relay',
        space_id: args.spaceId,
        requestId,
        op: 'download-request',
        folderId: args.folderId,
        provider: args.provider,
        storageKey: args.storageKey,
        mimeType: args.mimeType,
        size: args.size,
      });
    }
  });

  // Phase 2: Gewinner zum Senden auffordern, Chunks sammeln.
  return await new Promise<Blob>((resolve, reject) => {
    let done = false;
    let inactivity = setTimeout(onInactive, INACTIVITY_TIMEOUT_MS);
    function bump() {
      clearTimeout(inactivity);
      inactivity = setTimeout(onInactive, INACTIVITY_TIMEOUT_MS);
    }
    function onInactive() {
      if (done) return;
      done = true;
      memberTransfers.delete(requestId);
      send(winner, { kind: 'space-cloud-relay', space_id: args.spaceId, requestId, op: 'cancel' });
      reject(new Error('relay_download_timeout'));
    }
    const transfer: MemberDownload = {
      type: 'download',
      winner,
      chunks: new Map(),
      lastSeq: null,
      bump,
      settle: (err, bytes) => {
        if (done) return;
        done = true;
        clearTimeout(inactivity);
        memberTransfers.delete(requestId);
        if (err) reject(err);
        else resolve(new Blob([bytes!.buffer as ArrayBuffer], { type: args.mimeType }));
      },
    };
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);
    send(winner, { kind: 'space-cloud-relay', space_id: args.spaceId, requestId, op: 'download-go' });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BRÜCKE-SEITE — eingehende Anfragen von Mitgliedern bedienen
// ─────────────────────────────────────────────────────────────────────────────

interface BridgeInbound {
  spaceId: string;
  folderId: string;
  requester: string;
  candidates: CandidateRef[];
  contentType: string;
  totalBytes: number;
  chunks: Map<number, Uint8Array>;
  lastSeq: number | null;
  timer: ReturnType<typeof setTimeout>;
  /** Bytes held so far (upload). Never more than `totalBytes`. */
  receivedBytes?: number;
}

function openTransfersOf(requester: string): number {
  let n = 0;
  for (const st of bridgeInbound.values()) if (st.requester === requester) n++;
  return n;
}
const bridgeInbound = new Map<string, BridgeInbound>();

/** Drop an upload that broke its own offer and tell the member why. */
function abortBridgeUpload(requestId: string, st: BridgeInbound, error: string): void {
  clearBridge(requestId);
  send(st.requester, { kind: 'space-cloud-relay', space_id: st.spaceId, requestId, op: 'upload-result', ok: false, error });
}

function clearBridge(requestId: string): void {
  const st = bridgeInbound.get(requestId);
  if (st) clearTimeout(st.timer);
  bridgeInbound.delete(requestId);
}
function bumpBridge(requestId: string): void {
  const st = bridgeInbound.get(requestId);
  if (!st) return;
  clearTimeout(st.timer);
  st.timer = setTimeout(() => clearBridge(requestId), INACTIVITY_TIMEOUT_MS);
}

/**
 * 856: Die Brücke baut die Upload-Kandidaten eines Ordners aus IHREN EIGENEN
 * Geheimnis-Slots (das Mitglied kennt die Kette nicht mehr). Nur direkt-fähige
 * Slots, deren Adapter sich auflöst, nach Position; alle zeigen auf denselben
 * Ziel-`storageKey`. Leer = dieses Gerät ist für diesen Ordner keine Brücke.
 */
function bridgeCandidatesForFolder(spaceId: string, folderId: string, storageKey: string): CandidateRef[] {
  folderId = spaceChainFolderId(spaceId, folderId); // 3764j: the top folder's chain
  const prefix = `${spaceId}:${folderId}:`;
  return readSpaceFolderProviderSecrets()
    .filter((r) => r.id.startsWith(prefix) && bridgeAdapter(spaceId, folderId, r.position, r.provider) != null)
    .map((r) => ({ position: r.position, provider: r.provider, storage_key: storageKey }))
    .sort((a, b) => a.position - b.position);
}

/**
 * Sicherheits-Kern (524ca): Die ECHTEN Ordner eines Speicher-Schlüssels aus dem
 * AUTHORITATIVEN lokalen Haus-Index auflösen — NICHT dem vom Mitglied behaupteten
 * `folderId` vertrauen. Sonst könnte ein Mitglied mit Recht in Ordner A einen
 * Speicher-Schlüssel aus Ordner B nennen (folderId=A, storageKey=<B>) und das
 * Raum-Gate umgehen. Leer = unbekannter Schlüssel.
 *
 * ALLE Treffer — aktuelle Dateien und archivierte Versionen (eine Version liegt
 * im Ordner ihrer Datei) —, nicht der erste: der Haus-Index hält Schlüssel nicht
 * eindeutig, und ein zweiter, untergeschobener Datensatz in einem offenen Ordner
 * brachte einen Download am Recht „sehen" des Raums vorbei (2949r).
 */
function resolveFoldersForStorageKey(spaceId: string, provider: string, storageKey: string): string[] {
  const files = readSpaceRecords<SpaceIndexFileRecord>('file', spaceId);
  const folders = new Set<string>();
  for (const r of files) {
    if (r.storageKey === storageKey && r.storageProvider === provider) folders.add(r.folderId);
  }
  for (const v of readSpaceRecords<SpaceIndexFileVersionRecord>('fileVersion', spaceId)) {
    if (v.storageKey !== storageKey || v.storageProvider !== provider) continue;
    const parent = files.find((f) => f.id === v.fileId);
    if (parent) folders.add(parent.folderId);
  }
  return [...folders];
}

/**
 * The rooms of download-area entries whose bytes lie under this key — the key
 * itself or one of its pieces (`<key>.c0`, `.c1`, …). The upload gate checks
 * these too: before 2949r a member with upload right in any open folder could
 * name a download entry's key and the bridge wrote over its bytes.
 */
function resolveDownloadRoomsForStorageKey(spaceId: string, storageKey: string): string[] {
  const rooms = new Set<string>();
  for (const r of readSpaceRecords<SpaceIndexDownloadRecord>('download', spaceId)) {
    if (!r.storageKey) continue;
    if (storageKey === r.storageKey || (storageKey.startsWith(`${r.storageKey}.c`) && /^\d+$/.test(storageKey.slice(r.storageKey.length + 2)))) {
      rooms.add(r.roomId);
    }
  }
  return [...rooms];
}

/**
 * 856: Wie oben, aber PROVIDER-AGNOSTISCH und ALLE Treffer — beim Upload gibt das
 * Mitglied keinen Provider mehr mit (die Brücke wählt ihn aus ihrer Kette), also
 * genügt der Schlüssel-Vergleich allein (ein `storage_key` ist global eindeutig je
 * Datei/Version: `space-cloud/<spaceId>/<fileId>[/v-<versionId>]`). Überschreib-
 * Schutz: kollidiert der (Mitglied-gemünzte) Ziel-Key mit einer bestehenden Datei
 * ODER einer archivierten VERSION (eigener `fileVersion`-Topf — der wäre sonst blind,
 * eine alte Version bliebe überschreibbar; nach der ersten neuen Version wandert auch
 * der Alt-Basis-Key dorthin), werden ALLE ECHTEN Ordner dieser Records mit-gegatet.
 * ALLE, nicht nur der erste Treffer: der Haus-Index kennt keine Schlüssel-Eindeutig-
 * keit — ein per `commitSpaceFile` untergeschobener zweiter `file`-Record (eigener
 * Ordner) dürfte das Gate sonst mit seinem schreibbaren Ordner unterlaufen. So kann
 * ein Mitglied weder eine aktuelle Datei noch eine alte Version eines Ordners
 * überschreiben, in dem es kein Hochladen-Recht hat.
 */
function resolveFoldersForStorageKeyAny(spaceId: string, storageKey: string): string[] {
  const files = readSpaceRecords<SpaceIndexFileRecord>('file', spaceId);
  const folders = new Set<string>();
  for (const r of files) {
    if (r.storageKey === storageKey) folders.add(r.folderId);
  }
  for (const v of readSpaceRecords<SpaceIndexFileVersionRecord>('fileVersion', spaceId)) {
    if (v.storageKey !== storageKey) continue;
    // Eine Version erbt den Ordner ihrer Elterndatei.
    const parent = files.find((f) => f.id === v.fileId);
    if (parent) folders.add(parent.folderId);
  }
  return [...folders];
}

/** Hat dieses Gerät für IRGENDEINE Position dieses Providers einen Direkt-Adapter (= ist Brücke)? */
function canServeProvider(spaceId: string, folderId: string, provider: string): boolean {
  if (!isDirectTransferSupported(provider)) return false;
  folderId = spaceChainFolderId(spaceId, folderId); // 3764j: the top folder's chain
  const prefix = `${spaceId}:${folderId}:`;
  for (const r of readSpaceFolderProviderSecrets()) {
    if (!r.id.startsWith(prefix) || r.provider !== provider) continue;
    if (bridgeAdapter(spaceId, folderId, r.position, provider)) return true;
  }
  return false;
}

async function bridgeDoUpload(requestId: string, st: BridgeInbound): Promise<void> {
  // Bytes in Seq-Reihenfolge zusammensetzen.
  const maxSeq = st.lastSeq ?? -1;
  let total = 0;
  for (let i = 0; i <= maxSeq; i++) {
    const c = st.chunks.get(i);
    if (!c) {
      // Lücke → unvollständig. Ergebnis-Fehler, Mitglied fällt zurück / meldet.
      send(st.requester, { kind: 'space-cloud-relay', space_id: st.spaceId, requestId, op: 'upload-result', ok: false, error: 'incomplete' });
      return;
    }
    total += c.length;
  }
  if (total !== st.totalBytes) {
    send(st.requester, { kind: 'space-cloud-relay', space_id: st.spaceId, requestId, op: 'upload-result', ok: false, error: 'size_mismatch' });
    return;
  }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i <= maxSeq; i++) {
    const c = st.chunks.get(i)!;
    bytes.set(c, pos);
    pos += c.length;
  }

  // Direkt-Upload (kein Proxy-Fallback — die Brücke IST der Direktweg).
  let result: { provider: string; storage_key: string } | null = null;
  let lastErr: unknown = null;
  for (const c of st.candidates) {
    const adapter = bridgeAdapter(st.spaceId, st.folderId, c.position, c.provider);
    if (!adapter) continue;
    try {
      await uploadFile(adapter, c.storage_key, bytes, {
        contentType: st.contentType,
        rateBytesPerSec: getUploadRateLimitBytesPerSec(),
        transferId: c.storage_key,
        kind: 'community',
      });
      result = { provider: c.provider, storage_key: c.storage_key };
      break;
    } catch (err) {
      if (err instanceof StorageAdapterError && isProviderFull(err.status ?? 0)) {
        lastErr = err;
        continue; // nächster Kandidat
      }
      lastErr = err;
      break;
    }
  }
  if (result) {
    send(st.requester, { kind: 'space-cloud-relay', space_id: st.spaceId, requestId, op: 'upload-result', ok: true, provider: result.provider, storage_key: result.storage_key });
  } else {
    send(st.requester, { kind: 'space-cloud-relay', space_id: st.spaceId, requestId, op: 'upload-result', ok: false, error: lastErr instanceof Error ? lastErr.message : 'upload_failed' });
  }
}

/** Laufende Brücken-Downloads (für Abbruch beim Mitglied-cancel). */
const bridgeDownloads = new Map<string, AbortController>();
/** Who asked for each running bridge download (only he may cancel it). */
const bridgeDownloadOwners = new Map<string, string>();

async function bridgeDoDownload(spaceId: string, folderId: string, requester: string, requestId: string, provider: string, storageKey: string, _mimeType: string, size: number | undefined): Promise<void> {
  // Rechte bereits beim accept gegen den ECHTEN Ordner geprüft; hier erneut hart
  // prüfen (Defense-in-Depth). Verweigerung → download-result (kein `reject`, das
  // das Mitglied in Phase 2 nicht mehr auswertet und nur in den Timeout liefe).
  const access = evaluateRoomCloudAccess(spaceId, folderId, 'see', requester);
  if (!access.allowed) {
    send(requester, { kind: 'space-cloud-relay', space_id: spaceId, requestId, op: 'download-result', ok: false, error: 'access_denied' });
    return;
  }
  // Ersten passenden Provider-Slot finden (Brücke kennt die Position aus dem Geheimnis).
  let adapter: StorageAdapter | null = null;
  const chainFolder = spaceChainFolderId(spaceId, folderId); // 3764j: the top folder's chain
  const prefix = `${spaceId}:${chainFolder}:`;
  for (const r of readSpaceFolderProviderSecrets()) {
    if (!r.id.startsWith(prefix) || r.provider !== provider) continue;
    adapter = bridgeAdapter(spaceId, folderId, r.position, provider);
    if (adapter) break;
  }
  if (!adapter) {
    send(requester, { kind: 'space-cloud-relay', space_id: spaceId, requestId, op: 'download-result', ok: false, error: 'no_adapter' });
    return;
  }
  const ctrl = new AbortController();
  bridgeDownloads.set(requestId, ctrl);
  bridgeDownloadOwners.set(requestId, requester);
  try {
    const bytes = await downloadFile(adapter, storageKey, {
      size,
      signal: ctrl.signal,
      rateBytesPerSec: getDownloadRateLimitBytesPerSec(),
      kind: 'community',
    });
    let seq = 0;
    const total = bytes.length;
    // Das Weiterreichen an das Mitglied ist eine eigene Übertragung (894).
    const pass = enterTransferGate('community', 'send');
    try {
      for (let off = 0; off < total || seq === 0; off += CHUNK_SIZE) {
        if (ctrl.signal.aborted) return; // Mitglied hat abgebrochen → Strom stoppen
        const slice = bytes.subarray(off, Math.min(off + CHUNK_SIZE, total));
        const last = off + CHUNK_SIZE >= total;
        await pass.bytes(slice.length);
        await sendSeq(requester, { kind: 'space-cloud-relay', space_id: spaceId, requestId, op: 'download-chunk', seq: seq++, data: encodeBase64(slice), last });
        if (last) break;
      }
    } finally {
      pass.done();
    }
  } catch (err) {
    if (!ctrl.signal.aborted) {
      send(requester, { kind: 'space-cloud-relay', space_id: spaceId, requestId, op: 'download-result', ok: false, error: err instanceof Error ? err.message : 'download_failed' });
    }
  } finally {
    bridgeDownloads.delete(requestId);
    bridgeDownloadOwners.delete(requestId);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DISPATCHER (aus use-inbox-listener, nach decryptSpaceSync)
// ─────────────────────────────────────────────────────────────────────────────

/** The envelope a relay message arrived in: its house and the
 *  libsignal-authenticated sender (both not claimable by the sender). */
export interface SpaceCloudRelayEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

/**
 * Eingehende Relay-Nachricht verarbeiten. `envelope.senderDeviceId` ist die
 * libsignal-AUTHENTIFIZIERTE Absender-ID des Envelopes (nicht fälschbar) — die
 * Brücke nutzt sie als das anfragende Mitglied für die Rechte-Prüfung. Das Haus
 * ist das des Umschlags; die Nachricht darf es nur wiederholen (sonst liefen
 * die Sperren für tote Häuser und Hinausgeworfene im Listener ins Leere, weil
 * sie die Umschlag-Id prüfen). Auf der Brücken-Seite muss der Absender zudem
 * aktuelles Mitglied des Hauses sein — vorher reichte eine libsignal-Leitung
 * und eine bekannte Ordner-Id.
 */
export async function applyIncomingSpaceCloudRelay(
  msg: SpaceCloudRelayMessage,
  envelope: SpaceCloudRelayEnvelope,
): Promise<void> {
  // 3835cq: the house index the bridge reads is the core's — wait for the cards module.
  if (!cardsReady()) await whenCards();
  const me = myDeviceId(envelope?.spaceId ?? '');
  const senderDeviceId = (envelope?.senderDeviceId ?? '').trim();
  if (!senderDeviceId || senderDeviceId === me) return;
  if (!msg || !envelope?.spaceId || msg.space_id !== envelope.spaceId) return;

  // ── Mitglied-Seite: Antworten der Brücke auf einen eigenen laufenden Transfer ──
  const own = memberTransfers.get(msg.requestId);
  if (own) {
    // Während der Angebots-Phase: accept/reject an onOffer.
    const onOffer = (own as unknown as { onOffer?: (from: string, m: SpaceCloudRelayMessage) => void }).onOffer;
    if ((msg.op === 'accept' || msg.op === 'reject') && onOffer) {
      onOffer(senderDeviceId, msg);
      return;
    }
    // Während der Transfer-Phase: nur vom Gewinner akzeptieren.
    if (own.winner && senderDeviceId !== own.winner) return;
    if (own.type === 'upload' && msg.op === 'upload-result') {
      const bump = (own as unknown as { bump?: () => void }).bump;
      bump?.();
      if (msg.ok) own.settle(null, { provider: msg.provider ?? '', storage_key: msg.storage_key ?? '' });
      else own.settle(new Error(msg.error ?? 'relay_upload_failed'));
      return;
    }
    if (own.type === 'download') {
      if (msg.op === 'download-chunk') {
        own.bump();
        own.chunks.set(msg.seq, decodeBase64(msg.data));
        if (msg.last) own.lastSeq = msg.seq;
        // Vollständig? (alle Seqs 0..lastSeq vorhanden)
        if (own.lastSeq != null && own.chunks.size === own.lastSeq + 1) {
          let total = 0;
          for (let i = 0; i <= own.lastSeq; i++) total += own.chunks.get(i)!.length;
          const out = new Uint8Array(total);
          let pos = 0;
          for (let i = 0; i <= own.lastSeq; i++) { const c = own.chunks.get(i)!; out.set(c, pos); pos += c.length; }
          own.settle(null, out);
        }
        return;
      }
      if (msg.op === 'download-result' && !msg.ok) {
        own.settle(new Error(msg.error ?? 'relay_download_failed'));
        return;
      }
    }
    if (msg.op === 'cancel') {
      own.settle(new Error('relay_cancelled'));
      return;
    }
    return;
  }

  // ── Brücke-Seite: Anfragen von Mitgliedern ──
  // Only a current member of the house is served at all (founder, member or a
  // member's sibling device). A removed member or a mere contact gets nothing.
  if (!isSpaceMemberDevice(msg.space_id, senderDeviceId)) {
    if (msg.op === 'upload-offer' || msg.op === 'download-request') {
      send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'denied' });
    }
    return;
  }
  if ((msg.op === 'upload-offer' || msg.op === 'download-request')
    && (openTransfersOf(senderDeviceId) >= RELAY_MAX_TRANSFERS_PER_SENDER || bridgeInbound.size >= RELAY_MAX_TRANSFERS_TOTAL)) {
    send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'error' });
    return;
  }
  if (msg.op === 'upload-offer') {
    // Size and target key are checked BEFORE anything else is looked up.
    if (typeof msg.totalBytes !== 'number' || !Number.isInteger(msg.totalBytes)
      || msg.totalBytes < 0 || msg.totalBytes > RELAY_MAX_UPLOAD_BYTES
      || !isRelayUploadKeyForSpace(msg.space_id, msg.storageKey)
      || typeof msg.folderId !== 'string' || !msg.folderId
      || bridgeInbound.has(msg.requestId)) {
      send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'error' });
      return;
    }
    // 856: Die Brücke löst die Kandidaten aus IHREN eigenen Geheimnis-Slots des
    // Ordners auf (das Mitglied gibt keine Kette mehr mit, nur den Ziel-Key). Kein
    // direkt-fähiger Slot (keine Brücke für diesen Ordner) → unsupported.
    const candidates = bridgeCandidatesForFolder(msg.space_id, msg.folderId, msg.storageKey);
    if (!candidates.length) {
      send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'unsupported' });
      return;
    }
    // Recht „hochladen" im behaupteten Ordner — UND, falls der Ziel-Schlüssel bereits
    // zu einer EXISTIERENDEN Datei ODER archivierten Version gehört (Überschreib-
    // Versuch), auch in deren ECHTEN Ordnern. So kann ein Mitglied keine Datei/Version
    // eines Ordners überschreiben, in dem es kein Hochladen-Recht hat.
    const uploadGateFolders = new Set<string>([msg.folderId]);
    for (const realFolder of resolveFoldersForStorageKeyAny(msg.space_id, msg.storageKey)) {
      uploadGateFolders.add(realFolder);
    }
    const uploadAllowed = [...uploadGateFolders].every((f) => evaluateRoomCloudAccess(msg.space_id, f, 'upload', senderDeviceId).allowed)
      && resolveDownloadRoomsForStorageKey(msg.space_id, msg.storageKey).every((roomId) => evaluateRoomAccess(msg.space_id, roomId, 'upload', senderDeviceId));
    if (!uploadAllowed) {
      send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'denied' });
      return;
    }
    const st: BridgeInbound = {
      spaceId: msg.space_id,
      folderId: msg.folderId,
      requester: senderDeviceId,
      candidates,
      contentType: msg.contentType,
      totalBytes: msg.totalBytes,
      chunks: new Map(),
      lastSeq: null,
      timer: setTimeout(() => clearBridge(msg.requestId), INACTIVITY_TIMEOUT_MS),
      receivedBytes: 0,
    };
    bridgeInbound.set(msg.requestId, st);
    send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'accept' });
    return;
  }
  if (msg.op === 'upload-chunk') {
    const st = bridgeInbound.get(msg.requestId);
    if (!st || st.requester !== senderDeviceId || st.spaceId !== msg.space_id) return;
    // The member cuts the file into CHUNK_SIZE pieces (an empty file: one empty
    // piece), so the offer fixes how many there can be.
    const maxSeq = Math.max(0, Math.ceil(st.totalBytes / CHUNK_SIZE) - 1);
    if (typeof msg.seq !== 'number' || !Number.isInteger(msg.seq) || msg.seq < 0 || msg.seq > maxSeq
      || typeof msg.data !== 'string') {
      abortBridgeUpload(msg.requestId, st, 'bad_chunk');
      return;
    }
    let piece: Uint8Array;
    try { piece = decodeBase64(msg.data); } catch { abortBridgeUpload(msg.requestId, st, 'bad_chunk'); return; }
    const before = st.chunks.get(msg.seq)?.length ?? 0;
    const received = (st.receivedBytes ?? 0) - before + piece.length;
    if (piece.length > CHUNK_SIZE || received > st.totalBytes) {
      abortBridgeUpload(msg.requestId, st, 'too_large');
      return;
    }
    st.receivedBytes = received;
    st.chunks.set(msg.seq, piece);
    if (msg.last) st.lastSeq = msg.seq;
    bumpBridge(msg.requestId);
    if (st.lastSeq != null && st.chunks.size === st.lastSeq + 1) {
      const captured = st;
      clearBridge(msg.requestId);
      await bridgeDoUpload(msg.requestId, captured);
    }
    return;
  }
  if (msg.op === 'download-request') {
    if (bridgeInbound.has(msg.requestId)) return;
    // Sicherheits-Kern: gegen den ECHTEN Ordner des Schlüssels prüfen (aus dem
    // Index), NICHT gegen den behaupteten folderId. Unbekannter Schlüssel = keine
    // bekannte Datei → unsupported (Mitglied fällt bis A6b auf den Server-Weg).
    const realFolders = resolveFoldersForStorageKey(msg.space_id, msg.provider, msg.storageKey);
    // Cheap accept: Brücke (Geheimnis für einen ECHTEN Ordner) + Recht „sehen" in
    // JEDEM echten Ordner des Schlüssels. Bytes erst auf download-go holen.
    const realFolder = realFolders.find((f) => canServeProvider(msg.space_id, f, msg.provider));
    if (!realFolder) {
      send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'unsupported' });
      return;
    }
    if (!realFolders.every((f) => evaluateRoomCloudAccess(msg.space_id, f, 'see', senderDeviceId).allowed)) {
      send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'reject', reason: 'denied' });
      return;
    }
    const st: BridgeInbound = {
      spaceId: msg.space_id,
      folderId: realFolder,
      requester: senderDeviceId,
      candidates: [{ position: 0, provider: msg.provider, storage_key: msg.storageKey }],
      contentType: msg.mimeType,
      totalBytes: msg.size ?? 0,
      chunks: new Map(),
      lastSeq: null,
      timer: setTimeout(() => clearBridge(msg.requestId), INACTIVITY_TIMEOUT_MS),
    };
    // Download-Parameter für das spätere download-go merken.
    (st as unknown as { dl?: { provider: string; storageKey: string; mimeType: string; size?: number } }).dl = {
      provider: msg.provider, storageKey: msg.storageKey, mimeType: msg.mimeType, size: msg.size,
    };
    bridgeInbound.set(msg.requestId, st);
    send(senderDeviceId, { kind: 'space-cloud-relay', space_id: msg.space_id, requestId: msg.requestId, op: 'accept' });
    return;
  }
  if (msg.op === 'download-go') {
    const st = bridgeInbound.get(msg.requestId);
    if (!st || st.requester !== senderDeviceId || st.spaceId !== msg.space_id) return;
    const dl = (st as unknown as { dl?: { provider: string; storageKey: string; mimeType: string; size?: number } }).dl;
    clearBridge(msg.requestId);
    if (dl) await bridgeDoDownload(st.spaceId, st.folderId, senderDeviceId, msg.requestId, dl.provider, dl.storageKey, dl.mimeType, dl.size);
    return;
  }
  if (msg.op === 'cancel') {
    // Only the requester of a transfer may cancel it.
    const st = bridgeInbound.get(msg.requestId);
    if (st && st.requester === senderDeviceId) clearBridge(msg.requestId);
    // Laufenden Download abbrechen (sonst streamt die Brücke ins Leere weiter).
    const ctrl = bridgeDownloads.get(msg.requestId);
    if (ctrl && bridgeDownloadOwners.get(msg.requestId) === senderDeviceId) {
      ctrl.abort();
      bridgeDownloads.delete(msg.requestId);
      bridgeDownloadOwners.delete(msg.requestId);
    }
    return;
  }
}
