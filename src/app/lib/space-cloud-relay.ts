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
// Signaling-Server vermittelt nur die 1:1-Olm-Nachrichten (gleicher opake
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
  resolveStorageAdapter,
  isDirectTransferSupported,
  StorageAdapterError,
  type StorageAdapter,
} from '@/app/lib/cloud-storage-adapter';
import { uploadFile, downloadFile } from '@/app/lib/cloud-transfer-engine';
import { enterTransferGate } from '@/app/lib/transfer-gate';
import { getUploadRateLimitBytesPerSec, getDownloadRateLimitBytesPerSec } from '@/app/lib/cloud-api';
import { evaluateRoomCloudAccess, evaluateRoomAccess, RoomCloudAccessDeniedError } from '@/app/lib/space-room-cloud';
import { isSpaceMemberDevice } from '@/app/lib/space-member-gate';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { cardsReady, whenCards, queryCard, queryCardOr, CoreCard } from '@/app/lib/core/app-core';

// ── Parameter ────────────────────────────────────────────────────────────────

/** Wartezeit auf die erste Brücken-Zusage (Angebot/Anfrage). */
const OFFER_TIMEOUT_MS = 8000;
/** Inaktivitäts-Limit pro laufendem Transfer (kein Frame mehr → Abbruch). */
const INACTIVITY_TIMEOUT_MS = 30000;

// 3835dg: the relay's rules are the core's (`core/src/cards/cloud/house_relay.rs`,
// part `houseRelay`, card 10 10.56): the chunk size (256 KiB raw, coupled to
// the body limit of POST /space-sync), the limits (1 GiB an upload, 3 open
// transfers a sender, 12 in all), the keys a member may upload into, the
// offer's and chunk's checks, the chunk plan, the folders and rooms of a key,
// this device's slots, the other bridges and the message shapes.
const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseRelay: q });
const J = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);
/** The house record (card 6) the bridge rules read. */
const houseOf = (spaceId: string): string | null => J(loadSpaces().find((sp) => sp.id === spaceId) ?? null);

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

/**
 * 5728: the folder has no storage provider anyone could store into — this
 * device is a bridge itself and holds none for the folder, and every other
 * bridge that answered has none either („unsupported"). Not „no bridge
 * online": the founder may be online; what is missing is the provider.
 */
export class NoStorageProviderError extends Error {
  constructor() {
    super('no_storage_provider');
    this.name = 'NoStorageProviderError';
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
  flow?: unknown;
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
  flow?: unknown;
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
  flow?: unknown;
}
// 5530mp: whoever takes the pieces → their sender: the first piece still missing.
interface ProgressMsg extends RelayBase {
  op: 'progress';
  next: number;
  again?: boolean;
}
// 5530mp: bridge → member: still at the storage.
interface BusyMsg extends RelayBase {
  op: 'busy';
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
  | ProgressMsg
  | BusyMsg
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

// Olm ist zustandsbehaftet: der Ratchet schreitet PRO Verschlüsselung fort,
// zwei gleichzeitige `encryptSpaceSync` auf DERSELBEN Session zerstören die
// Reihenfolge. Deshalb läuft JEDE Nachricht an ein Ziel durch eine pro-Ziel
// serialisierte Warteschlange — Steuer-Frames (`send`, fire-and-forget) UND
// Strom-Frames (`sendSeq`, awaitend) teilen sich dieselbe Kette, sodass nie zwei
// Verschlüsselungen ans selbe Ziel überlappen. Der Server reicht die Frames in
// Empfangsreihenfolge ans Ziel weiter.
const sendChains = new Map<string, Promise<unknown>>();
/** The test mode's stand-in for the line of ONE made-up house (house.file-stream); nothing of a real house goes there. */
let testWire: ((target: string, msg: SpaceCloudRelayMessage) => Promise<SpaceSyncResult> | null) | null = null;
export function setTestRelayWire(wire: typeof testWire): void { testWire = wire; }
function enqueueSend(target: string, msg: SpaceCloudRelayMessage): Promise<SpaceSyncResult> {
  const prev = sendChains.get(target) ?? Promise.resolve();
  // 1221: KEINE Auffächerung auf die Geschwister des Ziels — das hier ist ein
  // Punkt-zu-Punkt-Strom an genau eine Brücke. Aufgefächert gingen die
  // 256-KiB-Stücke N-fach raus, und die Geschwister der Brücke würden den
  // Handschlag mitbeantworten und die Gewinner-Kür zerlegen.
  const wire = testWire?.(target, msg);
  const result = wire ?? prev.then(() => sendSpaceSync(target, msg, { noFanout: true }));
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

/** An answer that ends a transfer: said again while the line is on its way back (up to 20 s). */
function sendResult(target: string, msg: SpaceCloudRelayMessage): void {
  void (async () => {
    for (let i = 0; i < 10; i++) {
      if ((await enqueueSend(target, msg)).ok) return;
      await pause(2_000);
    }
  })();
}

// ── 5530mp: a stream keeps to its receiver ───────────────────────────────────
//
// The node skips a recipient that has not read 16 MiB and tells nobody
// (house-sync-line.js), and a line built anew loses what was on it. A stream
// that only pushed lost pieces that way, and the other side gave up after 30 s
// of silence. Now the receiver names the first piece it misses (`progress`),
// the sender stays a window ahead of it and goes back there when asked, and a
// bridge that loads from its storage says so (`busy`). Both sides announce it
// (`flow`); a device from before gets and sends the plain stream. The numbers
// are the core's (`house_relay_flow.rs`).

interface FlowNumbers { window: number; every: number; stallMs: number; busyEveryMs: number; busyMax: number; paceFree: number; paceMs: number }
let flowNumbers: FlowNumbers | null = null;
const flow = (): FlowNumbers => (flowNumbers ??= ask<FlowNumbers>({ q: 'flow' }));

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The pieces this device sent in the last minute, per house: above the free part each waits a little. */
const piecesSent = new Map<string, number[]>();
async function pacePiece(spaceId: string): Promise<void> {
  const now = Date.now();
  const times = (piecesSent.get(spaceId) ?? []).filter((t) => t > now - 60_000);
  times.push(now);
  piecesSent.set(spaceId, times);
  if (times.length > flow().paceFree) await pause(flow().paceMs);
}

/** A stream under way from this device, by its request: what the receiver has up to. */
interface OutStream { to: string; spaceId: string; pieces: number; next: number; again: boolean; movedAt: number; wake: () => void }
const outStreams = new Map<string, OutStream>();

/** The receiver said where it stands. Only the one the stream goes to is heard. */
function streamProgress(msg: ProgressMsg, from: string): void {
  const st = outStreams.get(msg.requestId);
  if (!st || st.to !== from || st.spaceId !== msg.space_id) return;
  const next = ask<number>({ q: 'progress', known: st.next, next: J(msg.next), pieces: st.pieces });
  if (next > st.next) { st.next = next; st.movedAt = Date.now(); }
  if (msg.again === true) st.again = true;
  st.wake();
}

/**
 * Sends `bytes` in pieces. With `flowing` it ends when the receiver has them
 * all, without it when all have left. Throws when nothing moves for 30 s.
 */
async function streamPieces(a: {
  to: string; spaceId: string; requestId: string; op: 'upload-chunk' | 'download-chunk'; bytes: Uint8Array;
  flowing: boolean; stopped: () => boolean; onSent?: () => void;
}): Promise<void> {
  const plan = chunkPlan(a.bytes.length);
  // Das Weiterreichen ist eine eigene Übertragung — durch die gemeinsame Schleuse (894).
  const pass = enterTransferGate('community', 'send');
  const sendPiece = async (seq: number): Promise<void> => {
    const [off, len, last] = plan[seq];
    const slice = a.bytes.subarray(off, off + len);
    await pass.bytes(slice.length);
    await pacePiece(a.spaceId);
    await sendSeq(a.to, relayMessage(a.op, a.spaceId, a.requestId, { seq, data: encodeBase64(slice), last }));
    a.onSent?.();
  };
  const st: OutStream = { to: a.to, spaceId: a.spaceId, pieces: plan.length, next: 0, again: false, movedAt: Date.now(), wake: () => {} };
  try {
    if (!a.flowing) {
      for (let seq = 0; seq < plan.length; seq++) {
        if (a.stopped()) return;
        await sendPiece(seq);
      }
      return;
    }
    outStreams.set(a.requestId, st);
    let seq = 0;
    while (!a.stopped() && st.next < plan.length) {
      if (st.again) { st.again = false; seq = st.next; }
      if (seq < st.next) seq = st.next;
      if (seq < plan.length && seq < st.next + flow().window) {
        try {
          await sendPiece(seq);
          seq++;
          continue;
        } catch (err) {
          // The line is on its way back: the same piece again, within the same 30 s.
          if (Date.now() - st.movedAt > INACTIVITY_TIMEOUT_MS) throw err;
          await pause(1_000);
          continue;
        }
      }
      if (Date.now() - st.movedAt > INACTIVITY_TIMEOUT_MS) throw new Error('relay_no_progress');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1_000);
        st.wake = () => { clearTimeout(timer); resolve(); };
      });
      st.wake = () => {};
    }
  } finally {
    if (outStreams.get(a.requestId) === st) outStreams.delete(a.requestId);
    pass.done();
  }
}

/** The receiving side of a stream: counts what came, says so, and asks again when nothing comes. */
function watchPieces(a: { to: string; spaceId: string; requestId: string; has: (seq: number) => boolean; count: () => number }): { got: () => void; alive: () => void; stop: () => void } {
  let next = 0;
  let said = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const say = (again: boolean) => {
    while (a.has(next)) next++;
    said = a.count();
    send(a.to, relayMessage('progress', a.spaceId, a.requestId, again ? { next, again } : { next }));
  };
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { say(true); alive(); }, flow().stallMs);
  };
  alive();
  return {
    got: () => { alive(); if (a.count() - said >= flow().every) say(false); },
    alive,
    stop: () => { clearTimeout(timer); while (a.has(next)) next++; send(a.to, relayMessage('progress', a.spaceId, a.requestId, { next })); },
  };
}

/** Runs the bridge's work at its storage and tells the waiting member that it goes on. */
async function whileBusy<T>(to: string, spaceId: string, requestId: string, flowing: boolean, work: () => Promise<T>): Promise<T> {
  let left = flow().busyMax;
  const timer = flowing ? setInterval(() => { if (left-- > 0) send(to, relayMessage('busy', spaceId, requestId)); }, flow().busyEveryMs) : undefined;
  try { return await work(); } finally { clearInterval(timer); }
}

/** 3301 (H1): this device's id in that Haus (its Haus identity). */
function myDeviceId(spaceId: string): string {
  return hausDeviceId(spaceId) ?? '';
}

/** Brücken-Geräte eines Hauses ohne das eigene Gerät. */
function otherBridges(spaceId: string): string[] {
  return ask<string[]>({ q: 'otherBridges', spaceId, space: houseOf(spaceId), me: myDeviceId(spaceId) });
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
  // 5201d: which slot this device serves is the core's — one rule with
  // space-cloud-api.buildSpaceDirectAdapter (the top folder's chain, a slot of
  // this provider, its full config, the „own PC" binding).
  const fullConfig = bridgeSlotConfig(spaceId, folderId, position, provider);
  if (!fullConfig) return null; // dieses Gerät ist keine Brücke (kein Geheimnis)
  try {
    return resolveStorageAdapter(provider, fullConfig);
  } catch {
    return null;
  }
}

/**
 * 5201d: the full config of the slot this device serves at `position` of the
 * folder's chain, or `null` — the core's, one rule for the relay's bridge and
 * the house cloud's direct adapter (`space-cloud-api.ts`).
 */
export function bridgeSlotConfig(spaceId: string, folderId: string, position: number, provider: string): Record<string, unknown> | null {
  const t = queryCardOr<string | null, string | null>(CoreCard.Cloud, { houseRelay: { q: 'bridgeSlot', spaceId, folderId, position, provider, me: myDeviceId(spaceId) } }, null);
  return t === null ? null : JSON.parse(t);
}

/** 5201d: what a bridge's answer to an offer means — `win`, `denied` (ends the pick) or `wait`. */
function offerAnswer(msg: SpaceCloudRelayMessage): 'win' | 'denied' | 'wait' {
  return ask<'win' | 'denied' | 'wait'>({ q: 'offerAnswer', op: msg.op, reason: J((msg as { reason?: unknown }).reason) });
}

/** 5201d: all pieces 0..lastSeq are there. */
function allPieces(count: number, lastSeq: number | null): boolean {
  return ask<boolean>({ q: 'complete', count, lastSeq });
}

// ── 3835dg: the relay's rules, one by one (the core's part `houseRelay`) ─────

/** An upload offer's size, target key and folder — checked BEFORE anything else is looked up. */
function offerAcceptable(spaceId: string, totalBytes: unknown, storageKey: unknown, folderId: unknown, held: boolean): boolean {
  return ask<boolean>({ q: 'offer', spaceId: J(spaceId), totalBytes: J(totalBytes), storageKey: J(storageKey), folderId: J(folderId), held });
}

/** An arriving chunk's number: the offer fixes how many pieces there can be. */
function chunkSeqOk(totalBytes: number, seq: unknown, dataIsString: boolean): boolean {
  return ask<boolean>({ q: 'chunkSeq', totalBytes, seq: J(seq), dataIsString });
}

/** The bytes held after this piece (a piece sent again replaces its earlier copy); null = it breaks the offer. */
function pieceFits(totalBytes: number, receivedBytes: number, before: number, length: number): number | null {
  return ask<number | null>({ q: 'piece', totalBytes, receivedBytes, before, length });
}

/** How a stream of `total` bytes is cut: [offset, length, last] for each frame. */
function chunkPlan(total: number): Array<[number, number, boolean]> {
  return ask<Array<[number, number, boolean]>>({ q: 'plan', total });
}

/** The bridge's check before it uploads: every piece there (`undefined` = a gap), the size the offer named. */
function assembleCheck(lengths: Array<number | undefined>, totalBytes: number): 'incomplete' | 'size_mismatch' | null {
  return ask<'incomplete' | 'size_mismatch' | null>({ q: 'assemble', lengths: J(lengths.map((l) => l ?? null)), totalBytes });
}

/**
 * This device's secret slots of a folder's chain (the top folder's chain,
 * 3764j), in store order or by position; with `provider`, only its slots.
 */
function slotsOf(spaceId: string, folderId: string, provider: { is: unknown } | null, sorted: boolean): Array<{ position: number; provider: string }> {
  return JSON.parse(ask<string>({ q: 'slots', spaceId, folderId, provider: provider ? J(provider.is) : null, anyProvider: provider === null, sorted }));
}

/** A relay message: `{ kind, space_id, requestId, op, …its fields }`. */
function relayMessage(op: SpaceCloudRelayMessage['op'], spaceId: string, requestId: string, fields: Record<string, unknown> = {}): SpaceCloudRelayMessage {
  return JSON.parse(ask<string>({ q: 'message', op, spaceId: J(spaceId), requestId: J(requestId), fields: J(fields) }));
}

// ─────────────────────────────────────────────────────────────────────────────
// MITGLIED-SEITE — laufende Transfers, auf Antworten der Brücke wartend
// ─────────────────────────────────────────────────────────────────────────────

interface MemberUpload {
  type: 'upload';
  winner: string | null;
  /** 5530mp: the bridge counts the pieces (its accept said so). */
  flowing?: boolean;
  bump?: () => void;
  settle: (err: Error | null, result?: { provider: string; storage_key: string }) => void;
}
interface MemberDownload {
  type: 'download';
  winner: string | null;
  chunks: Map<number, Uint8Array>;
  lastSeq: number | null;
  settle: (err: Error | null, bytes?: Uint8Array) => void;
  bump: () => void; // Inaktivitäts-Timer zurücksetzen
  /** 5530mp: counts the pieces for the bridge, when it goes by that. */
  watch?: ReturnType<typeof watchPieces>;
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
  /**
   * 5728: this device is a bridge of the house itself (it would hold the chain)
   * and has no usable provider slot for the folder. Then no other bridge, or
   * none that has a provider, means the folder has none — not „no bridge online".
   */
  selfBridgeWithoutProvider?: boolean;
}): Promise<{ provider: string; storage_key: string }> {
  // 3835dg: the bridges and the message shapes are the core's — wait for the cards module.
  if (!cardsReady()) await whenCards();
  const bridges = otherBridges(args.spaceId);
  if (!bridges.length) throw args.selfBridgeWithoutProvider ? new NoStorageProviderError() : new NoBridgeOnlineError();

  const requestId = crypto.randomUUID();
  const bytes = new Uint8Array(await args.blob.arrayBuffer());

  let flowing = false;
  const winner = await new Promise<string>((resolve, reject) => {
    let decided = false;
    // 5728: the bridges that answered „unsupported" (no provider slot for the folder).
    const withoutProvider = new Set<string>();
    const offerTimer = setTimeout(() => {
      if (decided) return;
      decided = true;
      memberTransfers.delete(requestId);
      // Only bridges without a provider answered, and this device is one too: the folder has none.
      reject(args.selfBridgeWithoutProvider && withoutProvider.size > 0 ? new NoStorageProviderError() : new NoBridgeOnlineError());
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
      // 5201d: what the answer means is the core's (the first accept wins).
      const answer = offerAnswer(msg);
      if (answer === 'win') {
        decided = true;
        clearTimeout(offerTimer);
        transfer.winner = from;
        flowing = (msg as AcceptMsg).flow === true;
        // Verlierer-Brücken aufräumen (best effort).
        for (const b of bridges) if (b !== from) send(b, relayMessage('cancel', args.spaceId, requestId));
        resolve(from);
      } else if (answer === 'denied') {
        decided = true;
        clearTimeout(offerTimer);
        memberTransfers.delete(requestId);
        reject(new RoomCloudAccessDeniedError('upload', null));
      } else if (msg.op === 'reject' && msg.reason === 'unsupported') {
        // 5728: this bridge has no provider for the folder. When every bridge says so,
        // the folder has none — say that at once instead of waiting for „no bridge".
        withoutProvider.add(from);
        if (bridges.every((b) => withoutProvider.has(b))) {
          decided = true;
          clearTimeout(offerTimer);
          memberTransfers.delete(requestId);
          reject(new NoStorageProviderError());
        }
      }
      // reject:unsupported/error → diese Brücke kann nicht; auf andere / Timeout warten.
    };
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);

    // Angebot an alle Brücken (nur Routing-Felder + Ziel-Key, KEINE Kette/Geheimnis).
    for (const b of bridges) {
      send(b, relayMessage('upload-offer', args.spaceId, requestId, {
        folderId: args.folderId,
        storageKey: args.storageKey,
        contentType: args.contentType,
        totalBytes: bytes.length,
        flow: true,
      }));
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
      send(winner, relayMessage('cancel', args.spaceId, requestId));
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
    transfer.bump = bump;
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);

    streamPieces({
      to: winner, spaceId: args.spaceId, requestId, op: 'upload-chunk', bytes, flowing, stopped: () => done, onSent: bump,
    }).catch((err) => {
      if (done) return;
      done = true;
      clearTimeout(inactivity);
      memberTransfers.delete(requestId);
      reject(err instanceof Error ? err : new Error('relay_upload_send_failed'));
    });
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
  // 3835dg: the bridges and the message shapes are the core's — wait for the cards module.
  if (!cardsReady()) await whenCards();
  const bridges = otherBridges(args.spaceId);
  if (!bridges.length) throw new NoBridgeOnlineError();

  const requestId = crypto.randomUUID();

  let flowing = false;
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
      const answer = offerAnswer(msg);
      if (answer === 'win') {
        decided = true;
        clearTimeout(offerTimer);
        flowing = (msg as AcceptMsg).flow === true;
        for (const b of bridges) if (b !== from) send(b, relayMessage('cancel', args.spaceId, requestId));
        resolve(from);
      } else if (answer === 'denied') {
        decided = true;
        clearTimeout(offerTimer);
        memberTransfers.delete(requestId);
        reject(new RoomCloudAccessDeniedError('see', null));
      }
    };
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);

    for (const b of bridges) {
      send(b, relayMessage('download-request', args.spaceId, requestId, {
        folderId: args.folderId,
        provider: args.provider,
        storageKey: args.storageKey,
        mimeType: args.mimeType,
        size: args.size,
      }));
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
      transfer.watch?.stop();
      send(winner, relayMessage('cancel', args.spaceId, requestId));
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
        transfer.watch?.stop();
        if (err) reject(err);
        else resolve(new Blob([bytes!.buffer as ArrayBuffer], { type: args.mimeType }));
      },
    };
    memberTransfers.set(requestId, transfer as unknown as MemberTransfer);
    if (flowing) {
      transfer.watch = watchPieces({ to: winner, spaceId: args.spaceId, requestId, has: (seq) => transfer.chunks.has(seq), count: () => transfer.chunks.size });
    }
    send(winner, relayMessage('download-go', args.spaceId, requestId, flowing ? { flow: true } : {}));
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
  /** 5530mp: counts an upload's pieces for a member that goes by that. */
  watch?: ReturnType<typeof watchPieces>;
}

function openTransfersOf(requester: string): number {
  let n = 0;
  for (const st of bridgeInbound.values()) if (st.requester === requester) n++;
  return n;
}
const bridgeInbound = new Map<string, BridgeInbound>();

/** 5201d: a chunk or go belongs to the transfer it names — opened by this sender in this house (the core's). */
function heldBy(st: BridgeInbound, sender: string, msgSpace: unknown): boolean {
  return ask<boolean>({ q: 'heldBy', held: J({ requester: st.requester, spaceId: st.spaceId }), sender, msgSpace: J(msgSpace) });
}

/** 5201d: only the device that opened a transfer may cancel it (the core's). */
function mayCancel(requester: string | undefined, sender: string): boolean {
  return ask<boolean>({ q: 'mayCancel', requester: J(requester), sender });
}

/** Drop an upload that broke its own offer and tell the member why. */
function abortBridgeUpload(requestId: string, st: BridgeInbound, error: string): void {
  clearBridge(requestId);
  send(st.requester, relayMessage('upload-result', st.spaceId, requestId, { ok: false, error }));
}

function clearBridge(requestId: string): void {
  const st = bridgeInbound.get(requestId);
  if (st) clearTimeout(st.timer);
  st?.watch?.stop();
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
  return slotsOf(spaceId, folderId, null, true)
    .filter((r) => bridgeAdapter(spaceId, folderId, r.position, r.provider) != null)
    .map((r) => ({ position: r.position, provider: r.provider, storage_key: storageKey }));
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
  return JSON.parse(ask<string>({ q: 'folders', spaceId, storageKey: J(storageKey), provider: J(provider), anyProvider: false }));
}

/**
 * The rooms of download-area entries whose bytes lie under this key — the key
 * itself or one of its pieces (`<key>.c0`, `.c1`, …). The upload gate checks
 * these too: before 2949r a member with upload right in any open folder could
 * name a download entry's key and the bridge wrote over its bytes.
 */
function resolveDownloadRoomsForStorageKey(spaceId: string, storageKey: string): string[] {
  return JSON.parse(ask<string>({ q: 'downloadRooms', spaceId, storageKey: J(storageKey) }));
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
  return JSON.parse(ask<string>({ q: 'folders', spaceId, storageKey: J(storageKey), anyProvider: true }));
}

/** Hat dieses Gerät für IRGENDEINE Position dieses Providers einen Direkt-Adapter (= ist Brücke)? */
function canServeProvider(spaceId: string, folderId: string, provider: string): boolean {
  if (!isDirectTransferSupported(provider)) return false;
  return slotsOf(spaceId, folderId, { is: provider }, false).some((r) => bridgeAdapter(spaceId, folderId, r.position, provider) != null);
}

async function bridgeDoUpload(requestId: string, st: BridgeInbound): Promise<void> {
  // Bytes in Seq-Reihenfolge zusammensetzen.
  const maxSeq = st.lastSeq ?? -1;
  const lengths: Array<number | undefined> = [];
  for (let i = 0; i <= maxSeq; i++) lengths.push(st.chunks.get(i)?.length);
  // Lücke → unvollständig; eine andere Größe als angeboten → size_mismatch.
  // Ergebnis-Fehler, Mitglied fällt zurück / meldet.
  const broken = assembleCheck(lengths, st.totalBytes);
  if (broken) {
    sendResult(st.requester, relayMessage('upload-result', st.spaceId, requestId, { ok: false, error: broken }));
    return;
  }
  const total = st.totalBytes;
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
      await whileBusy(st.requester, st.spaceId, requestId, !!st.watch, () => uploadFile(adapter, c.storage_key, bytes, {
        contentType: st.contentType,
        rateBytesPerSec: getUploadRateLimitBytesPerSec(),
        transferId: c.storage_key,
        kind: 'community',
      }));
      result = { provider: c.provider, storage_key: c.storage_key };
      break;
    } catch (err) {
      // 5201d: only a full storage moves on to the next slot (the core's).
      if (ask<string>({ q: 'uploadFailed', adapterError: err instanceof StorageAdapterError, status: (err as { status?: number }).status ?? 0 }) === 'next') {
        lastErr = err;
        continue; // nächster Kandidat
      }
      lastErr = err;
      break;
    }
  }
  if (result) {
    sendResult(st.requester, relayMessage('upload-result', st.spaceId, requestId, { ok: true, provider: result.provider, storage_key: result.storage_key }));
  } else {
    sendResult(st.requester, relayMessage('upload-result', st.spaceId, requestId, { ok: false, error: lastErr instanceof Error ? lastErr.message : 'upload_failed' }));
  }
}

/** Laufende Brücken-Downloads (für Abbruch beim Mitglied-cancel). */
const bridgeDownloads = new Map<string, AbortController>();
/** Who asked for each running bridge download (only he may cancel it). */
const bridgeDownloadOwners = new Map<string, string>();

async function bridgeDoDownload(spaceId: string, folderId: string, requester: string, requestId: string, provider: string, storageKey: string, _mimeType: string, size: number | undefined, flowing: boolean): Promise<void> {
  // Rechte bereits beim accept gegen den ECHTEN Ordner geprüft; hier erneut hart
  // prüfen (Defense-in-Depth). Verweigerung → download-result (kein `reject`, das
  // das Mitglied in Phase 2 nicht mehr auswertet und nur in den Timeout liefe).
  const access = evaluateRoomCloudAccess(spaceId, folderId, 'see', requester);
  if (!access.allowed) {
    send(requester, relayMessage('download-result', spaceId, requestId, { ok: false, error: 'access_denied' }));
    return;
  }
  // Ersten passenden Provider-Slot finden (Brücke kennt die Position aus dem Geheimnis).
  let adapter: StorageAdapter | null = null;
  for (const r of slotsOf(spaceId, folderId, { is: provider }, false)) {
    adapter = bridgeAdapter(spaceId, folderId, r.position, provider);
    if (adapter) break;
  }
  if (!adapter) {
    send(requester, relayMessage('download-result', spaceId, requestId, { ok: false, error: 'no_adapter' }));
    return;
  }
  const ctrl = new AbortController();
  bridgeDownloads.set(requestId, ctrl);
  bridgeDownloadOwners.set(requestId, requester);
  try {
    const from = adapter;
    const bytes = await whileBusy(requester, spaceId, requestId, flowing, () => downloadFile(from, storageKey, {
      size,
      signal: ctrl.signal,
      rateBytesPerSec: getDownloadRateLimitBytesPerSec(),
      kind: 'community',
    }));
    await streamPieces({ to: requester, spaceId, requestId, op: 'download-chunk', bytes, flowing, stopped: () => ctrl.signal.aborted });
  } catch (err) {
    if (!ctrl.signal.aborted) {
      sendResult(requester, relayMessage('download-result', spaceId, requestId, { ok: false, error: err instanceof Error ? err.message : 'download_failed' }));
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
 *  Olm-authenticated sender (both not claimable by the sender). */
export interface SpaceCloudRelayEnvelope {
  spaceId: string;
  senderDeviceId: string;
}

/**
 * Eingehende Relay-Nachricht verarbeiten. `envelope.senderDeviceId` ist die
 * Olm-AUTHENTIFIZIERTE Absender-ID des Envelopes (nicht fälschbar) — die
 * Brücke nutzt sie als das anfragende Mitglied für die Rechte-Prüfung. Das Haus
 * ist das des Umschlags; die Nachricht darf es nur wiederholen (sonst liefen
 * die Sperren für tote Häuser und Hinausgeworfene im Listener ins Leere, weil
 * sie die Umschlag-Id prüfen). Auf der Brücken-Seite muss der Absender zudem
 * aktuelles Mitglied des Hauses sein — vorher reichte eine Olm-Leitung
 * und eine bekannte Ordner-Id.
 */
export async function applyIncomingSpaceCloudRelay(
  msg: SpaceCloudRelayMessage,
  envelope: SpaceCloudRelayEnvelope,
): Promise<void> {
  // 3835cq/3835dg: the house index the bridge reads and the relay's rules are the core's — wait for the cards module.
  if (!cardsReady()) await whenCards();
  if (!msg) return;
  const me = myDeviceId(envelope?.spaceId ?? '');
  // 5201d: where the frame goes is the core's — the sender trimmed, never this
  // device, the house of the envelope, a running own transfer answered only
  // by its winner (while it picks, by any bridge).
  const own = memberTransfers.get(msg.requestId);
  const onOffer = own ? (own as unknown as { onOffer?: (from: string, m: SpaceCloudRelayMessage) => void }).onOffer : undefined;
  const routed = ask<{ to: string; sender: string }>({
    q: 'route', sender: envelope?.senderDeviceId ?? '', me, msgSpace: J(msg.space_id), envelopeSpace: envelope?.spaceId ?? '', op: msg.op,
    own: J(own ? { offering: !!onOffer, winner: own.winner, type: own.type } : null), ok: !!(msg as { ok?: unknown }).ok,
  });
  const senderDeviceId = routed.sender;
  if (routed.to === 'ignore') return;

  // ── Mitglied-Seite: Antworten der Brücke auf einen eigenen laufenden Transfer ──
  if (own) {
    // Während der Angebots-Phase: accept/reject an onOffer.
    if (routed.to === 'offer' && onOffer) {
      onOffer(senderDeviceId, msg);
      return;
    }
    if (own.type === 'upload' && routed.to === 'uploadResult' && msg.op === 'upload-result') {
      own.bump?.();
      if (msg.ok) own.settle(null, { provider: msg.provider ?? '', storage_key: msg.storage_key ?? '' });
      else own.settle(new Error(msg.error ?? 'relay_upload_failed'));
      return;
    }
    if (own.type === 'download') {
      if (routed.to === 'downloadChunk' && msg.op === 'download-chunk') {
        own.bump();
        own.chunks.set(msg.seq, decodeBase64(msg.data));
        if (msg.last) own.lastSeq = msg.seq;
        own.watch?.got();
        // Vollständig? (alle Seqs 0..lastSeq vorhanden)
        if (own.lastSeq != null && allPieces(own.chunks.size, own.lastSeq)) {
          let total = 0;
          for (let i = 0; i <= own.lastSeq; i++) total += own.chunks.get(i)!.length;
          const out = new Uint8Array(total);
          let pos = 0;
          for (let i = 0; i <= own.lastSeq; i++) { const c = own.chunks.get(i)!; out.set(c, pos); pos += c.length; }
          own.settle(null, out);
        }
        return;
      }
      if (routed.to === 'downloadResult' && msg.op === 'download-result') {
        own.settle(new Error(msg.error ?? 'relay_download_failed'));
        return;
      }
    }
    // 5530mp: the bridge has the pieces up to there, or is still at its storage.
    if (routed.to === 'progress' && msg.op === 'progress') {
      own.bump?.();
      streamProgress(msg, senderDeviceId);
      return;
    }
    if (routed.to === 'busy') {
      own.bump?.();
      if (own.type === 'download') own.watch?.alive();
      return;
    }
    if (routed.to === 'cancel') {
      own.settle(new Error('relay_cancelled'));
      return;
    }
    return;
  }

  // ── Brücke-Seite: Anfragen von Mitgliedern ──
  // Only a current member of the house is served at all (founder, member or a
  // member's sibling device). A removed member or a mere contact gets nothing.
  // 5201d: the door — the member check and the limits — is the core's.
  const entry = ask<string>({ q: 'bridgeEntry', op: msg.op, member: isSpaceMemberDevice(msg.space_id, senderDeviceId), openOfSender: openTransfersOf(senderDeviceId), openTotal: bridgeInbound.size });
  if (entry === 'rejectDenied') {
    send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'denied' }));
    return;
  }
  if (entry === 'rejectError') {
    send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'error' }));
    return;
  }
  if (entry !== 'go') return;
  if (msg.op === 'upload-offer') {
    // Size and target key are checked BEFORE anything else is looked up.
    if (!offerAcceptable(msg.space_id, msg.totalBytes, msg.storageKey, msg.folderId, bridgeInbound.has(msg.requestId))) {
      send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'error' }));
      return;
    }
    // 856: Die Brücke löst die Kandidaten aus IHREN eigenen Geheimnis-Slots des
    // Ordners auf (das Mitglied gibt keine Kette mehr mit, nur den Ziel-Key). Kein
    // direkt-fähiger Slot (keine Brücke für diesen Ordner) → unsupported.
    const candidates = bridgeCandidatesForFolder(msg.space_id, msg.folderId, msg.storageKey);
    if (!candidates.length) {
      send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'unsupported' }));
      return;
    }
    // Recht „hochladen" im behaupteten Ordner — UND, falls der Ziel-Schlüssel bereits
    // zu einer EXISTIERENDEN Datei ODER archivierten Version gehört (Überschreib-
    // Versuch), auch in deren ECHTEN Ordnern. So kann ein Mitglied keine Datei/Version
    // eines Ordners überschreiben, in dem es kein Hochladen-Recht hat.
    // 5201d: which folders the upload must be allowed in is the core's.
    const uploadGateFolders: string[] = JSON.parse(ask<string>({ q: 'uploadGate', claimed: J(msg.folderId), real: J(resolveFoldersForStorageKeyAny(msg.space_id, msg.storageKey)) }));
    const uploadAllowed = uploadGateFolders.every((f) => evaluateRoomCloudAccess(msg.space_id, f, 'upload', senderDeviceId).allowed)
      && resolveDownloadRoomsForStorageKey(msg.space_id, msg.storageKey).every((roomId) => evaluateRoomAccess(msg.space_id, roomId, 'upload', senderDeviceId));
    if (!uploadAllowed) {
      send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'denied' }));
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
    send(senderDeviceId, relayMessage('accept', msg.space_id, msg.requestId, { flow: true }));
    if (msg.flow === true) {
      st.watch = watchPieces({ to: senderDeviceId, spaceId: msg.space_id, requestId: msg.requestId, has: (seq) => st.chunks.has(seq), count: () => st.chunks.size });
    }
    return;
  }
  if (msg.op === 'upload-chunk') {
    const st = bridgeInbound.get(msg.requestId);
    if (!st || !heldBy(st, senderDeviceId, msg.space_id)) return;
    // The member cuts the file into CHUNK_SIZE pieces (an empty file: one empty
    // piece), so the offer fixes how many there can be.
    if (!chunkSeqOk(st.totalBytes, msg.seq, typeof msg.data === 'string')) {
      abortBridgeUpload(msg.requestId, st, 'bad_chunk');
      return;
    }
    let piece: Uint8Array;
    try { piece = decodeBase64(msg.data); } catch { abortBridgeUpload(msg.requestId, st, 'bad_chunk'); return; }
    const received = pieceFits(st.totalBytes, st.receivedBytes ?? 0, st.chunks.get(msg.seq)?.length ?? 0, piece.length);
    if (received === null) {
      abortBridgeUpload(msg.requestId, st, 'too_large');
      return;
    }
    st.receivedBytes = received;
    st.chunks.set(msg.seq, piece);
    if (msg.last) st.lastSeq = msg.seq;
    bumpBridge(msg.requestId);
    st.watch?.got();
    if (allPieces(st.chunks.size, st.lastSeq)) {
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
      send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'unsupported' }));
      return;
    }
    if (!realFolders.every((f) => evaluateRoomCloudAccess(msg.space_id, f, 'see', senderDeviceId).allowed)) {
      send(senderDeviceId, relayMessage('reject', msg.space_id, msg.requestId, { reason: 'denied' }));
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
    send(senderDeviceId, relayMessage('accept', msg.space_id, msg.requestId, { flow: true }));
    return;
  }
  if (msg.op === 'download-go') {
    const st = bridgeInbound.get(msg.requestId);
    if (!st || !heldBy(st, senderDeviceId, msg.space_id)) return;
    const dl = (st as unknown as { dl?: { provider: string; storageKey: string; mimeType: string; size?: number } }).dl;
    clearBridge(msg.requestId);
    if (dl) await bridgeDoDownload(st.spaceId, st.folderId, senderDeviceId, msg.requestId, dl.provider, dl.storageKey, dl.mimeType, dl.size, msg.flow === true);
    return;
  }
  if (msg.op === 'progress') {
    streamProgress(msg, senderDeviceId);
    return;
  }
  if (msg.op === 'cancel') {
    // Only the requester of a transfer may cancel it.
    const st = bridgeInbound.get(msg.requestId);
    if (st && mayCancel(st.requester, senderDeviceId)) clearBridge(msg.requestId);
    // Laufenden Download abbrechen (sonst streamt die Brücke ins Leere weiter).
    const ctrl = bridgeDownloads.get(msg.requestId);
    if (ctrl && mayCancel(bridgeDownloadOwners.get(msg.requestId), senderDeviceId)) {
      ctrl.abort();
      bridgeDownloads.delete(msg.requestId);
      bridgeDownloadOwners.delete(msg.requestId);
    }
    return;
  }
}
