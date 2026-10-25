// Aregoland — Gerät→eigener-PC-Relay für die PC-Wolke (Aufgabe 958 Schritt C).
//
// PROBLEM: Der Anbieter „eigener PC" (`aregoland-desktop`) legt die Dateien in
// einen Ordner auf der Platte des PCs. Vom Handy oder Browser aus kam man dort
// bisher über eine Server-Pipe hin, deren Eintrittskarte („Bridge-Token") von
// den Wolke-Endpunkten ausgestellt wurde — die mit A6b weggefallen sind. Seitdem
// war der Weg in der Mitte durchtrennt.
//
// LÖSUNG (CEO 958c, Form a): Gar keine Server-Erlaubnis mehr. Die Anfrage und die
// Bytes laufen über den KANAL DER EIGENEN GERÄTE (`device-sync.ts`) — dieselbe
// Ende-zu-Ende verschlüsselte WebRTC-Mesh, über die sich die Geräte ohnehin
// abgleichen. Der Server sieht davon nichts: die Mesh ist Gerät-zu-Gerät, und wo
// sie physikalisch nicht durchkommt, reicht der Notweg nur den verschlossenen
// Umschlag durch (blinder Live-Bote, eiserne Regel).
//
// WER DARF: Der PC entscheidet selbst — er hält den Speicher und kennt seine
// Regeln. Die Frage „darf dieses Gerät?" beantwortet der Kanal bereits: nur die
// verknüpften Geräte desselben Kontos haben seinen Schlüssel, ein Fremder kann
// nicht einmal mitreden. Zusätzlich antwortet der PC nur, wenn der angefragte
// Ordner WIRKLICH bei ihm liegt (Geräte-Bindung `desktop_device_id`, Card 10.4).
//
// MUSTER: Spiegel von `space-cloud-relay.ts` (Mitglied→Brücke im Haus), nur mit
// den eigenen Geräten statt der Haus-Brücken:
//   1. Angebot an alle eigenen Geräte — wer den Ordner hält, sagt zu.
//   2. Erste Zusage gewinnt, die anderen bekommen ein `cancel`.
//   3. Bytes in Stücken an den Gewinner; er schreibt/liest lokal und antwortet.
// Sagt niemand zu, ist der PC offline: KEIN Server-Puffer (373), sondern die
// ehrliche Meldung + der Weckruf, den der Kanal ohnehin auslöst. Der Anfrager
// wiederholt selbst, sobald der PC wieder da ist.

import { getDeviceSync, loadOwnLinkedDeviceIds } from '@/app/lib/device-sync';
import { loadIdentity } from '@/app/auth/identity';
import {
  resolveStorageAdapter,
  isDirectTransferSupported,
  isDesktopSlotForDevice,
  type StorageAdapter,
} from '@/app/lib/cloud-storage-adapter';
import { uploadFile, downloadFile } from '@/app/lib/cloud-transfer-engine';
import {
  readRecord,
  readRecords,
  type CloudIndexProviderAccountRecord,
  type CloudIndexFolderRecord,
} from '@/app/lib/cloud-index-sync';
import { listenLatchFailure } from "@/app/lib/listen-latch";
import { isLineElsewhere } from "@/app/lib/signaling-line-state";
import { cardsReady, whenCards } from '@/app/lib/core/app-core';

/** Der eine Anbieter, um den es hier geht. */
const DESKTOP_PROVIDER = 'aregoland-desktop';

// ── Parameter ────────────────────────────────────────────────────────────────

/**
 * Roh-Größe pro Stück. GEKOPPELT an das Frame-Limit der Geräte-Mesh: ein Stück
 * wird verschlüsselt und base64-kodiert (~4/3) und muss danach unter
 * `CHUNK_SIZE = 48 000` Zeichen bleiben (`device-sync-mesh.ts`), sonst zerlegt die
 * Mesh es noch einmal selbst und die Reassembly-Puffer der Gegenseite füllen sich
 * unnötig. 24 000 roh ist genau die Wahl, die der Nest-Byte-Transport auf
 * demselben Kanal erprobt hat (`nest/nest-byte-transport.ts`). Wer sie erhöht,
 * muss gegen dieses Limit rechnen.
 */
const CHUNK_SIZE = 24_000;
/** Wartezeit auf die erste Zusage eines eigenen Geräts. */
const OFFER_TIMEOUT_MS = 8000;
/** Inaktivitäts-Limit pro laufendem Transfer (kein Stück mehr → Abbruch). */
const INACTIVITY_TIMEOUT_MS = 30000;
/**
 * 2949am: After the last piece of an upload the PC still has to assemble and
 * write the file (disk or its provider). The guard then waits this much longer
 * per started MB — a large video died at the plain 30 s before.
 */
const WRITE_ALLOWANCE_PER_MB_MS = 2000;

// ── Fehler ───────────────────────────────────────────────────────────────────

/**
 * Kein eigenes Gerät hat zugesagt — der PC mit dem Wolke-Ordner ist gerade nicht
 * erreichbar. KEIN Server-Puffer: der Aufrufer zeigt die ehrliche Meldung, der
 * Nutzer versucht es erneut, sobald der PC läuft.
 */
export class DesktopCloudOfflineError extends Error {
  constructor() {
    super('desktop_cloud_offline');
    this.name = 'DesktopCloudOfflineError';
  }
}

// ── Drahtformat ──────────────────────────────────────────────────────────────

interface RelayBase {
  kind: 'desktop-cloud-relay';
  requestId: string;
}

/** Anfrager → eigene Geräte: „wer hält diesen Ordner?" (Upload) */
interface UploadOfferMsg extends RelayBase {
  op: 'upload-offer';
  folderId: string;
  storageKey: string;
  contentType: string;
  totalBytes: number;
  /** 2949am: SHA-256 (hex) of the whole file; the PC checks it before writing. Absent from older apps. */
  sha256?: string;
}
interface UploadChunkMsg extends RelayBase {
  op: 'upload-chunk';
  seq: number;
  data: string; // base64
  last: boolean;
}
interface UploadResultMsg extends RelayBase {
  op: 'upload-result';
  ok: boolean;
  storage_key?: string;
  error?: string;
}
/** Anfrager → eigene Geräte: „wer hält diesen Ordner?" (Download) */
interface DownloadRequestMsg extends RelayBase {
  op: 'download-request';
  folderId: string;
  storageKey: string;
}
interface DownloadGoMsg extends RelayBase {
  op: 'download-go';
}
interface DownloadChunkMsg extends RelayBase {
  op: 'download-chunk';
  seq: number;
  data: string; // base64
  last: boolean;
  /** 2949am: on the LAST piece, SHA-256 (hex) of the whole file. Absent from older PCs. */
  sha256?: string;
}
interface DownloadResultMsg extends RelayBase {
  op: 'download-result';
  ok: false;
  error: string;
}
/** Anfrager → eigene Geräte: Datei(en) im Wolke-Ordner löschen. */
interface DeleteRequestMsg extends RelayBase {
  op: 'delete-request';
  folderId: string;
  storageKeys: string[];
}
interface DeleteResultMsg extends RelayBase {
  op: 'delete-result';
  ok: boolean;
  error?: string;
}
/** PC → Anfrager: Zusage (ich halte diesen Ordner). */
interface AcceptMsg extends RelayBase {
  op: 'accept';
}
/** PC → Anfrager: Absage. `unsupported` = ich halte den Ordner nicht. */
interface RejectMsg extends RelayBase {
  op: 'reject';
  reason: 'unsupported' | 'error';
}
/** Beide Richtungen: Abbruch (Gewinner steht fest → Verlierer aufräumen). */
interface CancelMsg extends RelayBase {
  op: 'cancel';
}

export type DesktopCloudRelayMessage =
  | UploadOfferMsg
  | UploadChunkMsg
  | UploadResultMsg
  | DownloadRequestMsg
  | DownloadGoMsg
  | DownloadChunkMsg
  | DownloadResultMsg
  | DeleteRequestMsg
  | DeleteResultMsg
  | AcceptMsg
  | RejectMsg
  | CancelMsg;

export function isDesktopCloudRelayMessage(payload: unknown): payload is DesktopCloudRelayMessage {
  return (
    !!payload &&
    typeof payload === 'object' &&
    (payload as { kind?: unknown }).kind === 'desktop-cloud-relay' &&
    typeof (payload as { requestId?: unknown }).requestId === 'string'
  );
}

// ── base64-Helfer (wie space-cloud-relay.ts) ─────────────────────────────────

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

// ── Transport (Kanal der eigenen Geräte) ─────────────────────────────────────

function myDeviceId(): string {
  return loadIdentity()?.deviceId ?? '';
}

/** Die anderen verknüpften Geräte dieses Kontos. */
function otherOwnDevices(): string[] {
  const me = myDeviceId();
  return loadOwnLinkedDeviceIds().filter((d) => d && d !== me);
}

/**
 * Ein Relay-Stück an ein eigenes Gerät schicken. `sendEventTo` ist bewusst die
 * FLÜCHTIGE Zustellung (keine Outbox, kein Puffer): kommt sie nicht an, wird der
 * Transfer abgebrochen und der Nutzer wiederholt ihn — ein Datei-Transfer, der
 * Tage später aus einer Warteschlange auftaucht, wäre nur verwirrend.
 */
function send(target: string, msg: DesktopCloudRelayMessage): void {
  getDeviceSync().sendEventTo(target, {
    type: 'desktop_cloud_relay',
    payload: msg as unknown,
    ts: new Date().toISOString(),
  });
}

/**
 * 2949am: The pieces of a file go out one after another and wait for the line
 * (`sendEventToPaced`). Pushed all at once, they overran the DataChannel's send
 * buffer; the browser threw, the mesh swallowed it, and the piece was gone
 * without a word — the receiver then waited into its timeout. `false` = the
 * piece did not leave; the transfer ends there.
 */
function sendPaced(target: string, msg: DesktopCloudRelayMessage): Promise<boolean> {
  return getDeviceSync().sendEventToPaced(target, {
    type: 'desktop_cloud_relay',
    payload: msg as unknown,
    ts: new Date().toISOString(),
  });
}

/** 2949am: SHA-256 of the whole file as hex — the receiving side checks it. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Adapter-Auflösung auf dem PC (Eigenkopie, vermeidet Import-Zyklus) ────────
//
// `cloud-api.ts` importiert dieses Modul für die Anfrager-Seite; das Relay darf
// darum NICHT zurück auf `cloud-api` importieren. Der Helfer hier ist der Spiegel
// von `cloud-api.buildFolderDirectAdapterByProvider`, eingeengt auf den einen
// Anbieter, um den es geht — „eigener PC".

/**
 * Halte ICH den Wolke-Ordner dieses Ordners? Nur dann darf dieses Gerät auf eine
 * Anfrage antworten. Geprüft wird beides: die Ketten-Position muss wirklich
 * „eigener PC" führen, und ihre Geräte-Bindung muss auf dieses Gerät zeigen
 * (sonst liegt der Ordner auf einem anderen PC desselben Kontos).
 */
function localDesktopAdapter(folderId: string): StorageAdapter | null {
  if (!isDirectTransferSupported(DESKTOP_PROVIDER)) return null;
  const me = myDeviceId();
  for (const fid of folderChainIds(folderId)) {
    const prefix = `${fid}:`;
    for (const r of readRecords<CloudIndexProviderAccountRecord>('providerAccountRef')) {
      if (!r.id.startsWith(prefix) || r.provider !== DESKTOP_PROVIDER) continue;
      const config = (r.config && typeof r.config === 'object') ? r.config : {};
      if (!isDesktopSlotForDevice(config, me)) continue;
      try {
        const adapter = resolveStorageAdapter(DESKTOP_PROVIDER, config);
        if (adapter) return adapter;
      } catch { /* nächste Position */ }
    }
  }
  return null;
}

/**
 * Der angefragte Ordner und sein Top-Ordner (die Anbieter-Kette wird am
 * Top-Ordner konfiguriert und vererbt sich nach unten — Spiegel von
 * `cloud-api.topFolderIdLocal`).
 */
function folderChainIds(folderId: string): string[] {
  const first = readRecord<CloudIndexFolderRecord>('folder', folderId);
  if (!first) return [folderId];
  let current = first;
  const seen = new Set<string>();
  while (current.parentFolderId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = readRecord<CloudIndexFolderRecord>('folder', current.parentFolderId);
    if (!parent) break;
    current = parent;
  }
  return current.id === folderId ? [folderId] : [folderId, current.id];
}

// ─────────────────────────────────────────────────────────────────────────────
// ANFRAGER-SEITE — Handy/Browser (oder ein zweiter PC) will an den Wolke-Ordner
// ─────────────────────────────────────────────────────────────────────────────

interface PendingUpload {
  type: 'upload';
  winner: string | null;
  onOffer?: (from: string, msg: DesktopCloudRelayMessage) => void;
  bump?: () => void;
  settle: (err: Error | null, storageKey?: string) => void;
}
interface PendingDownload {
  type: 'download';
  winner: string | null;
  onOffer?: (from: string, msg: DesktopCloudRelayMessage) => void;
  chunks: Map<number, Uint8Array>;
  lastSeq: number | null;
  /** 2949am: the whole file's SHA-256 from the last piece, if the PC sent one. */
  sha256?: string | null;
  bump: () => void;
  settle: (err: Error | null, bytes?: Uint8Array) => void;
}
interface PendingDelete {
  type: 'delete';
  winner: string | null;
  onOffer?: (from: string, msg: DesktopCloudRelayMessage) => void;
  settle: (err: Error | null) => void;
}
type PendingTransfer = PendingUpload | PendingDownload | PendingDelete;

const pending = new Map<string, PendingTransfer>();

/**
 * Angebots-Phase: allen eigenen Geräten dieselbe Anfrage schicken und auf die
 * erste Zusage warten. Der PC, der den Ordner hält, sagt zu; alle anderen lehnen
 * mit `unsupported` ab. Sagt binnen `OFFER_TIMEOUT_MS` niemand zu, ist der PC
 * nicht erreichbar — dann `DesktopCloudOfflineError` (KEIN Server-Puffer).
 */
function askOwnDevices(
  requestId: string,
  offer: DesktopCloudRelayMessage,
  makeTransfer: (onOffer: (from: string, msg: DesktopCloudRelayMessage) => void) => PendingTransfer,
): Promise<string> {
  const devices = otherOwnDevices();
  if (!devices.length) return Promise.reject(new DesktopCloudOfflineError());
  // 1966z: Ist der Empfang bekannt ausgefallen, erreicht die Anfrage kein
  // eigenes Gerät — die Leitung geht nicht auf. Nicht acht Sekunden auf eine
  // Zusage warten, die nicht kommen kann; der Aufrufer nennt den Grund des
  // Hinweises statt „PC-Wolke offline".
  // 1902r: ebenso, wenn ein anderes Fenster dieses Geräts die Leitung hält.
  if (listenLatchFailure() || isLineElsewhere()) return Promise.reject(new DesktopCloudOfflineError());
  return new Promise<string>((resolve, reject) => {
    let decided = false;
    const timer = setTimeout(() => {
      if (decided) return;
      decided = true;
      pending.delete(requestId);
      reject(new DesktopCloudOfflineError());
    }, OFFER_TIMEOUT_MS);
    const transfer = makeTransfer((from, msg) => {
      if (decided) return;
      if (msg.op !== 'accept') return; // reject/unsupported → auf andere warten
      decided = true;
      clearTimeout(timer);
      transfer.winner = from;
      for (const d of devices) if (d !== from) send(d, { kind: 'desktop-cloud-relay', requestId, op: 'cancel' });
      resolve(from);
    });
    pending.set(requestId, transfer);
    for (const d of devices) send(d, offer);
  });
}

/** Gemeinsames Gerüst der zweiten Phase: Inaktivitäts-Wächter + Aufräumen. */
function withInactivityGuard<T>(
  requestId: string,
  winner: string,
  build: (helpers: {
    finish: (err: Error | null, value?: T) => void;
    bump: (ms?: number) => void;
    isDone: () => boolean;
  }) => PendingTransfer,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let timer = setTimeout(onInactive, INACTIVITY_TIMEOUT_MS);
    function onInactive() {
      if (done) return;
      done = true;
      pending.delete(requestId);
      send(winner, { kind: 'desktop-cloud-relay', requestId, op: 'cancel' });
      reject(new Error('desktop_relay_timeout'));
    }
    function bump(ms: number = INACTIVITY_TIMEOUT_MS) {
      if (done) return;
      clearTimeout(timer);
      timer = setTimeout(onInactive, ms);
    }
    function finish(err: Error | null, value?: T) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pending.delete(requestId);
      if (err) reject(err);
      else resolve(value as T);
    }
    pending.set(requestId, build({ finish, bump, isDone: () => done }));
  });
}

/**
 * Eine — bereits verschlüsselte — Datei in den Wolke-Ordner auf dem eigenen PC
 * schreiben lassen. Wirft `DesktopCloudOfflineError`, wenn der PC nicht antwortet.
 */
export async function uploadToDesktopCloud(args: {
  folderId: string;
  storageKey: string;
  blob: Blob;
  contentType: string;
}): Promise<{ storage_key: string }> {
  const requestId = crypto.randomUUID();
  const bytes = new Uint8Array(await args.blob.arrayBuffer());
  const sha256 = await sha256Hex(bytes);
  const winner = await askOwnDevices(
    requestId,
    {
      kind: 'desktop-cloud-relay', requestId, op: 'upload-offer',
      folderId: args.folderId, storageKey: args.storageKey,
      contentType: args.contentType, totalBytes: bytes.length, sha256,
    },
    (onOffer) => ({ type: 'upload', winner: null, onOffer, settle: () => {} }),
  );

  return await withInactivityGuard<{ storage_key: string }>(requestId, winner, ({ finish, bump, isDone }) => {
    void (async () => {
      try {
        const total = bytes.length;
        let seq = 0;
        for (let off = 0; off < total || seq === 0; off += CHUNK_SIZE) {
          if (isDone()) return;
          const slice = bytes.subarray(off, Math.min(off + CHUNK_SIZE, total));
          const last = off + CHUNK_SIZE >= total;
          const sent = await sendPaced(winner, {
            kind: 'desktop-cloud-relay', requestId, op: 'upload-chunk',
            seq: seq++, data: encodeBase64(slice), last,
          });
          if (!sent) { finish(new Error('desktop_relay_send_failed')); return; }
          if (last) {
            // The PC assembles and writes now — give it time by size.
            bump(INACTIVITY_TIMEOUT_MS + Math.ceil(total / 1_000_000) * WRITE_ALLOWANCE_PER_MB_MS);
            break;
          }
          bump();
        }
      } catch (err) {
        finish(err instanceof Error ? err : new Error('desktop_relay_send_failed'));
      }
    })();
    return {
      type: 'upload', winner, bump,
      settle: (err, storageKey) => finish(err, storageKey ? { storage_key: storageKey } : undefined),
    };
  });
}

/** Eine Datei aus dem Wolke-Ordner auf dem eigenen PC holen (verschlüsselte Bytes). */
export async function downloadFromDesktopCloud(args: {
  folderId: string;
  storageKey: string;
  mimeType: string;
}): Promise<Blob> {
  const requestId = crypto.randomUUID();
  const winner = await askOwnDevices(
    requestId,
    { kind: 'desktop-cloud-relay', requestId, op: 'download-request', folderId: args.folderId, storageKey: args.storageKey },
    (onOffer) => ({ type: 'download', winner: null, onOffer, chunks: new Map(), lastSeq: null, bump: () => {}, settle: () => {} }),
  );

  const bytes = await withInactivityGuard<Uint8Array>(requestId, winner, ({ finish, bump }) => {
    send(winner, { kind: 'desktop-cloud-relay', requestId, op: 'download-go' });
    return {
      type: 'download', winner, chunks: new Map(), lastSeq: null, bump,
      settle: (err, value) => finish(err, value),
    };
  });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer as ArrayBuffer], { type: args.mimeType });
}

/** Datei(en) im Wolke-Ordner auf dem eigenen PC löschen. */
export async function deleteInDesktopCloud(args: {
  folderId: string;
  storageKeys: string[];
}): Promise<void> {
  const requestId = crypto.randomUUID();
  const winner = await askOwnDevices(
    requestId,
    { kind: 'desktop-cloud-relay', requestId, op: 'delete-request', folderId: args.folderId, storageKeys: args.storageKeys },
    (onOffer) => ({ type: 'delete', winner: null, onOffer, settle: () => {} }),
  );
  await withInactivityGuard<void>(requestId, winner, ({ finish }) => ({
    type: 'delete', winner, settle: (err) => finish(err),
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// PC-SEITE — dieses Gerät hält den Wolke-Ordner und bedient die Anfragen
// ─────────────────────────────────────────────────────────────────────────────

interface InboundUpload {
  type: 'upload';
  requester: string;
  adapter: StorageAdapter;
  storageKey: string;
  contentType: string;
  /** 2949am: what the requester said the whole file hashes to (absent from older apps). */
  sha256: string | null;
  chunks: Map<number, Uint8Array>;
  lastSeq: number | null;
  timer: ReturnType<typeof setTimeout>;
}
interface InboundDownload {
  type: 'download';
  requester: string;
  adapter: StorageAdapter;
  storageKey: string;
  timer: ReturnType<typeof setTimeout>;
}
interface InboundDelete {
  type: 'delete';
  requester: string;
  adapter: StorageAdapter;
  storageKeys: string[];
  timer: ReturnType<typeof setTimeout>;
}
type InboundRequest = InboundUpload | InboundDownload | InboundDelete;

const inbound = new Map<string, InboundRequest>();

function dropInbound(requestId: string): void {
  const st = inbound.get(requestId);
  if (!st) return;
  clearTimeout(st.timer);
  inbound.delete(requestId);
}

function armInboundTimer(requestId: string): ReturnType<typeof setTimeout> {
  return setTimeout(() => dropInbound(requestId), INACTIVITY_TIMEOUT_MS);
}

/** Angebot beantworten: nur zusagen, wenn dieser PC den Ordner wirklich hält. */
function acceptIfMine(requestId: string, requester: string, folderId: string): StorageAdapter | null {
  const adapter = localDesktopAdapter(folderId);
  if (!adapter) {
    send(requester, { kind: 'desktop-cloud-relay', requestId, op: 'reject', reason: 'unsupported' });
    return null;
  }
  send(requester, { kind: 'desktop-cloud-relay', requestId, op: 'accept' });
  return adapter;
}

async function finishInboundUpload(requestId: string, st: InboundUpload): Promise<void> {
  const maxSeq = st.lastSeq ?? -1;
  let total = 0;
  for (let i = 0; i <= maxSeq; i++) {
    const c = st.chunks.get(i);
    if (!c) return; // noch nicht vollständig — auf die fehlenden Stücke warten
    total += c.length;
  }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i <= maxSeq; i++) { const c = st.chunks.get(i)!; bytes.set(c, pos); pos += c.length; }
  dropInbound(requestId);
  // 2949am: a file that is not what was sent is a failure, never a file.
  if (st.sha256 && (await sha256Hex(bytes)) !== st.sha256) {
    send(st.requester, { kind: 'desktop-cloud-relay', requestId, op: 'upload-result', ok: false, error: 'desktop_relay_hash_mismatch' });
    return;
  }
  try {
    await uploadFile(st.adapter, st.storageKey, bytes, {
      contentType: st.contentType,
      transferId: st.storageKey,
    });
    send(st.requester, { kind: 'desktop-cloud-relay', requestId, op: 'upload-result', ok: true, storage_key: st.storageKey });
  } catch (err) {
    send(st.requester, {
      kind: 'desktop-cloud-relay', requestId, op: 'upload-result', ok: false,
      error: err instanceof Error ? err.message : 'desktop_write_failed',
    });
  }
}

async function serveInboundDownload(requestId: string, st: InboundDownload): Promise<void> {
  dropInbound(requestId);
  let bytes: Uint8Array;
  try {
    bytes = await downloadFile(st.adapter, st.storageKey, {});
  } catch (err) {
    send(st.requester, {
      kind: 'desktop-cloud-relay', requestId, op: 'download-result', ok: false,
      error: err instanceof Error ? err.message : 'desktop_read_failed',
    });
    return;
  }
  const sha256 = await sha256Hex(bytes);
  let seq = 0;
  for (let off = 0; off < bytes.length || seq === 0; off += CHUNK_SIZE) {
    const slice = bytes.subarray(off, Math.min(off + CHUNK_SIZE, bytes.length));
    const last = off + CHUNK_SIZE >= bytes.length;
    // 2949am: paced; a piece that does not leave ends the transfer here (the
    // requester's guard runs out and says so) instead of half a file arriving.
    const sent = await sendPaced(st.requester, {
      kind: 'desktop-cloud-relay', requestId, op: 'download-chunk',
      seq: seq++, data: encodeBase64(slice), last, ...(last ? { sha256 } : {}),
    });
    if (!sent) return;
    if (last) break;
  }
}

async function serveInboundDelete(requestId: string, st: InboundDelete): Promise<void> {
  dropInbound(requestId);
  try {
    // `delete` toleriert eine fehlende Datei (idempotent).
    for (const key of st.storageKeys) await st.adapter.delete(key);
    send(st.requester, { kind: 'desktop-cloud-relay', requestId, op: 'delete-result', ok: true });
  } catch (err) {
    send(st.requester, {
      kind: 'desktop-cloud-relay', requestId, op: 'delete-result', ok: false,
      error: err instanceof Error ? err.message : 'desktop_delete_failed',
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DISPATCHER — eingehende Stücke beider Richtungen
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Eingehende Relay-Nachricht verarbeiten. `fromDeviceId` ist die Absender-Kennung
 * des Geräte-Kanals; der Kanal ist mit dem Konto-Geheimnis verschlüsselt, ein
 * fremdes Gerät kann hier also gar nicht erst hineinreden.
 */
export function applyIncomingDesktopCloudRelay(msg: DesktopCloudRelayMessage, fromDeviceId: string): void {
  const me = myDeviceId();
  if (!fromDeviceId || fromDeviceId === me) return;

  // ── Anfrager-Seite: Antworten auf einen eigenen laufenden Transfer ──
  const own = pending.get(msg.requestId);
  if (own) {
    if ((msg.op === 'accept' || msg.op === 'reject') && own.onOffer) {
      own.onOffer(fromDeviceId, msg);
      return;
    }
    // Ab der Zusage zählt nur noch der Gewinner.
    if (own.winner && fromDeviceId !== own.winner) return;
    if (own.type === 'upload' && msg.op === 'upload-result') {
      own.bump?.();
      if (msg.ok) own.settle(null, msg.storage_key);
      else own.settle(new Error(msg.error ?? 'desktop_relay_upload_failed'));
      return;
    }
    if (own.type === 'download') {
      if (msg.op === 'download-chunk') {
        own.bump();
        own.chunks.set(msg.seq, decodeBase64(msg.data));
        if (msg.last) {
          own.lastSeq = msg.seq;
          own.sha256 = typeof msg.sha256 === 'string' ? msg.sha256 : null;
        }
        if (own.lastSeq != null && own.chunks.size === own.lastSeq + 1) {
          let total = 0;
          for (let i = 0; i <= own.lastSeq; i++) total += own.chunks.get(i)!.length;
          const out = new Uint8Array(total);
          let pos = 0;
          for (let i = 0; i <= own.lastSeq; i++) { const c = own.chunks.get(i)!; out.set(c, pos); pos += c.length; }
          // 2949am: checked against the PC's hash when it sent one.
          const expected = own.sha256;
          if (!expected) { own.settle(null, out); return; }
          void sha256Hex(out).then((got) => {
            if (got === expected) own.settle(null, out);
            else own.settle(new Error('desktop_relay_hash_mismatch'));
          });
        }
        return;
      }
      if (msg.op === 'download-result' && !msg.ok) {
        own.settle(new Error(msg.error ?? 'desktop_relay_download_failed'));
        return;
      }
    }
    if (own.type === 'delete' && msg.op === 'delete-result') {
      if (msg.ok) own.settle(null);
      else own.settle(new Error(msg.error ?? 'desktop_relay_delete_failed'));
      return;
    }
    if (msg.op === 'cancel') {
      own.settle(new Error('desktop_relay_cancelled'));
      return;
    }
    return;
  }

  // ── PC-Seite: Anfragen der eigenen Geräte ──
  if (msg.op === 'upload-offer') {
    const adapter = acceptIfMine(msg.requestId, fromDeviceId, msg.folderId);
    if (!adapter) return;
    inbound.set(msg.requestId, {
      type: 'upload', requester: fromDeviceId, adapter,
      storageKey: msg.storageKey, contentType: msg.contentType,
      sha256: typeof msg.sha256 === 'string' && /^[0-9a-f]{64}$/.test(msg.sha256) ? msg.sha256 : null,
      chunks: new Map(), lastSeq: null, timer: armInboundTimer(msg.requestId),
    });
    return;
  }
  if (msg.op === 'download-request') {
    const adapter = acceptIfMine(msg.requestId, fromDeviceId, msg.folderId);
    if (!adapter) return;
    inbound.set(msg.requestId, {
      type: 'download', requester: fromDeviceId, adapter,
      storageKey: msg.storageKey, timer: armInboundTimer(msg.requestId),
    });
    return;
  }
  if (msg.op === 'delete-request') {
    const adapter = acceptIfMine(msg.requestId, fromDeviceId, msg.folderId);
    if (!adapter) return;
    // Löschen braucht keine zweite Runde: die Zusage ist zugleich der Start,
    // der Anfrager schickt nichts nach.
    const st: InboundDelete = {
      type: 'delete', requester: fromDeviceId, adapter,
      storageKeys: msg.storageKeys, timer: armInboundTimer(msg.requestId),
    };
    inbound.set(msg.requestId, st);
    void serveInboundDelete(msg.requestId, st);
    return;
  }

  const st = inbound.get(msg.requestId);
  if (!st || st.requester !== fromDeviceId) return;
  if (msg.op === 'cancel') { dropInbound(msg.requestId); return; }
  if (msg.op === 'upload-chunk' && st.type === 'upload') {
    clearTimeout(st.timer);
    st.timer = armInboundTimer(msg.requestId);
    st.chunks.set(msg.seq, decodeBase64(msg.data));
    if (msg.last) st.lastSeq = msg.seq;
    if (st.lastSeq != null) void finishInboundUpload(msg.requestId, st);
    return;
  }
  if (msg.op === 'download-go' && st.type === 'download') {
    void serveInboundDownload(msg.requestId, st);
  }
}

// ── Anmeldung am Geräte-Kanal ────────────────────────────────────────────────

let unsubscribe: (() => void) | null = null;

/**
 * Beim App-Start anmelden — auf JEDEM Gerät: der PC beantwortet damit die
 * Anfragen seiner Geschwister, Handy und Browser bekommen darüber die Antworten
 * auf ihre eigenen. Ohne diese Anmeldung liefe jede Anfrage in den Zeitablauf.
 */
export function initDesktopCloudRelay(): void {
  if (unsubscribe) return;
  unsubscribe = getDeviceSync().onEvent((event, fromDeviceId) => {
    if (event.type !== 'desktop_cloud_relay') return;
    if (!isDesktopCloudRelayMessage(event.payload)) return;
    // 3642: the relay reads the cloud index, which runs in the core's cards
    // module — a request that comes before the module stands waits for it.
    const payload = event.payload;
    if (cardsReady()) applyIncomingDesktopCloudRelay(payload, fromDeviceId);
    else void whenCards().then(() => applyIncomingDesktopCloudRelay(payload, fromDeviceId));
  });
}
