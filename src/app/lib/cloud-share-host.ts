/**
 * Wolke-Direkt-Download — Sender-Host im Main-Thread (Aufgabe 1254b).
 *
 * Hält pro aktivem eigenem Share-Token eine WS-Verbindung zur Signal-Bridge
 * `/p2p-signal/<token>` offen, solange ein Aregoland-Tab geöffnet ist. Wenn
 * ein Empfänger-Browser sich verbindet, antwortet der Host auf dessen
 * WebRTC-Offer, lädt die Cloud-Datei lokal, entschlüsselt sie mit dem
 * Aregoland-Master-Key und streamt sie chunk-weise mit `K_link`
 * re-encryptet durch den DataChannel.
 *
 * Wire-Protokoll geteilt mit der Empfänger-Seite (1254c) in
 * `src/app/lib/share-protocol.ts` — Konstanten, Nachricht-Typen und
 * Nonce-Aufbau strikt von dort. Initiator ist hier der Empfänger:
 * `webrtc_offer` kommt rein, der Sender antwortet mit `webrtc_answer`. Der
 * Empfänger erstellt den DataChannel (Label `aregoland-share-v1`), der
 * Sender greift ihn über `ondatachannel`.
 *
 * Bewusster Cut (siehe CEO-Antwort 1254b): Kein Service-Worker, kein
 * Push-Wakeup, kein Master-Key-Spiegel. Always-On-Pfad läuft strukturell
 * über Aregoland-Desktop / Self-Hosted-Knoten — eigene spätere Welle.
 */

import {
  listShareTokens,
  fetchCloudBlob,
  getDownloadDescriptor,
} from '@/app/lib/cloud-api';
import { decryptDownload } from '@/app/lib/cloud-crypto';
import {
  encryptChunk,
  generateBaseNonce,
  importLinkKey,
  bytesToBase64,
} from '@/app/lib/cloud-share-crypto';
import {
  getShareKey,
  listShareKeysForOwner,
  deleteShareKey,
  type ShareKeyEntry,
} from '@/app/lib/cloud-share-store';
import {
  SHARE_CHUNK_SIZE,
  SHARE_DATACHANNEL_LABEL,
  type ShareFileMetaMessage,
  type SenderToReceiverText,
  type SignalingFrame,
} from '@/app/lib/share-protocol';
import { buildIceServers } from '@/app/lib/p2p-manager';

const SIGNAL_BASE =
  (import.meta as unknown as { env?: { VITE_SIGNALING_URL?: string } }).env?.VITE_SIGNALING_URL ??
  `${typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss' : 'ws'}://${
    typeof window !== 'undefined' ? window.location.host : 'localhost'
  }`;

const RECONNECT_BASE_MS = 4_000;
const RECONNECT_MAX_MS = 60_000;
/** DataChannel-Backpressure: oberhalb davon kurz warten, bis das Netz nachzieht. */
const SEND_BUFFER_HIGH = 1_024 * 1024;
const SEND_BUFFER_LOW = 256 * 1024;

interface HostContext {
  aregolandId: string;
}

let context: HostContext | null = null;
const tokenSessions = new Map<string, TokenSession>();
let reconcileScheduled = false;

function totalChunksFor(plaintextSize: number): number {
  if (plaintextSize <= 0) return 0;
  return Math.ceil(plaintextSize / SHARE_CHUNK_SIZE);
}

/**
 * Verwaltet einen einzelnen WebRTC-Peer (= einen Empfänger) pro Token. Hält
 * den DataChannel des Empfängers und streamt die Datei in Chunks.
 *
 * Resume: jeder neue `request` setzt die Stream-Generation hoch — ein
 * laufender Stream-Loop einer früheren Generation bricht beim nächsten
 * Iteration-Check ab. Damit kann der Empfänger nach Reconnect ohne Race
 * neu von `lastAckedSeq + 1` anfordern.
 */
class PeerSession {
  pc: RTCPeerConnection | null = null;
  channel: RTCDataChannel | null = null;
  closed = false;
  cleanupTimer: ReturnType<typeof setTimeout> | null = null;
  /** Wandelt mit jedem `request` hoch — alter Stream-Loop bricht beim nächsten Check ab. */
  streamGen = 0;

  constructor(
    private readonly sendSignal: (frame: SignalingFrame) => void,
    private readonly linkKey: CryptoKey,
    private readonly entry: ShareKeyEntry,
    private readonly baseNonce: Uint8Array,
  ) {}

  async start(): Promise<void> {
    const iceServers = await buildIceServers();
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.onicecandidate = ({ candidate }) => {
      this.sendSignal({
        type: 'webrtc_ice',
        candidate: candidate ? candidate.toJSON() : null,
      });
    };

    this.pc.onconnectionstatechange = () => {
      if (!this.pc) return;
      const state = this.pc.connectionState;
      if (state === 'failed' || state === 'closed' || state === 'disconnected') {
        this.scheduleCleanup(2_000);
      }
    };

    // 1254c-Protokoll: Empfänger erzeugt den DataChannel, Sender greift ihn hier.
    this.pc.ondatachannel = (ev) => {
      this.channel = ev.channel;
      this.channel.binaryType = 'arraybuffer';
      this.channel.bufferedAmountLowThreshold = SEND_BUFFER_LOW;
      this.channel.onclose = () => this.scheduleCleanup(0);
      this.channel.onerror = () => this.scheduleCleanup(0);
      this.channel.onmessage = (msg) => this.onReceiverMessage(msg);
    };
  }

  async handleOffer(sdp: string): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription({ type: 'offer', sdp });
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    if (!answer.sdp) return;
    this.sendSignal({ type: 'webrtc_answer', sdp: answer.sdp });
  }

  async handleIce(candidate: RTCIceCandidateInit | null): Promise<void> {
    if (!this.pc || !candidate) return;
    try {
      await this.pc.addIceCandidate(candidate);
    } catch {
      // veraltete Candidates ignorieren
    }
  }

  private onReceiverMessage(ev: MessageEvent): void {
    if (typeof ev.data !== 'string') return;
    let msg: { type?: string; resume_from_seq?: number };
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg?.type === 'request') {
      const resumeFrom = Number.isFinite(msg.resume_from_seq) ? Math.max(0, msg.resume_from_seq!) : 0;
      const gen = ++this.streamGen;
      this.streamFile(resumeFrom, gen).catch((err) => {
        const reason = err instanceof Error ? err.message : String(err);
        this.sendFatalError('stream_failed', reason);
      });
      return;
    }
    if (msg?.type === 'abort') {
      this.scheduleCleanup(0);
      return;
    }
    if (msg?.type === 'chunk_ack') {
      // Sender ist „dumm": Resume kommt über neue `request`-Nachrichten, nicht
      // über Ack-Verfolgung. Ack ignorieren reicht für 1254b.
      return;
    }
  }

  private async streamFile(resumeFrom: number, gen: number): Promise<void> {
    if (!this.channel || !context) return;
    const owner = context.aregolandId;

    const descriptor = await getDownloadDescriptor(owner, this.entry.fileId);
    const encryptedBlob = await fetchCloudBlob(descriptor.url, 'application/octet-stream');
    if (gen !== this.streamGen || this.closed) return;
    const plaintext = new Uint8Array(await decryptDownload(owner, encryptedBlob));
    if (gen !== this.streamGen || this.closed) return;

    const total = totalChunksFor(plaintext.length);
    const meta: ShareFileMetaMessage = {
      type: 'file_meta',
      name: this.entry.fileName ?? this.entry.fileId,
      size: plaintext.length,
      mime: this.entry.fileMimeType ?? 'application/octet-stream',
      chunk_size: SHARE_CHUNK_SIZE,
      total_chunks: total,
      base_nonce: bytesToBase64(this.baseNonce),
    };
    if (!this.canSend()) return;
    this.channel.send(JSON.stringify(meta));

    for (let seq = resumeFrom; seq < total; seq++) {
      if (gen !== this.streamGen || this.closed) return;
      if (!this.canSend()) return;
      const offset = seq * SHARE_CHUNK_SIZE;
      const end = Math.min(offset + SHARE_CHUNK_SIZE, plaintext.length);
      const frame = await encryptChunk(this.linkKey, this.baseNonce, seq, plaintext.subarray(offset, end));
      while (
        this.canSend() &&
        this.channel.bufferedAmount > SEND_BUFFER_HIGH &&
        gen === this.streamGen &&
        !this.closed
      ) {
        await waitForBufferDrain(this.channel);
      }
      if (gen !== this.streamGen || this.closed || !this.canSend()) return;
      try {
        this.channel.send(frame as unknown as ArrayBufferView<ArrayBuffer>);
      } catch {
        return;
      }
    }
    if (gen !== this.streamGen || this.closed || !this.canSend()) return;
    const done: SenderToReceiverText = { type: 'done' };
    try {
      this.channel.send(JSON.stringify(done));
    } catch {
      // ignore
    }
  }

  private sendFatalError(code: string, message: string): void {
    if (!this.canSend()) return;
    const err: SenderToReceiverText = { type: 'error', code, message };
    try { this.channel?.send(JSON.stringify(err)); } catch { /* ignore */ }
    this.scheduleCleanup(0);
  }

  private canSend(): boolean {
    return !!this.channel && this.channel.readyState === 'open' && !this.closed;
  }

  private scheduleCleanup(delayMs: number): void {
    if (this.closed) return;
    if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
    this.cleanupTimer = setTimeout(() => this.close(), delayMs);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.streamGen++;
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    try { this.channel?.close(); } catch { /* ignore */ }
    try { this.pc?.close(); } catch { /* ignore */ }
    this.channel = null;
    this.pc = null;
  }
}

function waitForBufferDrain(channel: RTCDataChannel): Promise<void> {
  return new Promise((resolve) => {
    const handler = () => {
      channel.removeEventListener('bufferedamountlow', handler);
      resolve();
    };
    channel.addEventListener('bufferedamountlow', handler);
  });
}

class TokenSession {
  ws: WebSocket | null = null;
  reconnectAttempts = 0;
  reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  closed = false;
  peer: PeerSession | null = null;
  linkKey: CryptoKey | null = null;
  baseNonce: Uint8Array | null = null;

  constructor(private readonly token: string, private readonly entry: ShareKeyEntry) {}

  async start(): Promise<void> {
    this.linkKey = await importLinkKey(this.entry.linkKey);
    // Eine Base-Nonce pro Token-Session — bleibt für alle Empfänger gleich,
    // solange diese Tab-Lebenszeit läuft. Reset bei Tab-Reload ist ok, weil
    // jeder Empfänger ein frisches `file_meta` (mit seiner `base_nonce`)
    // beim Stream-Beginn bekommt.
    this.baseNonce = generateBaseNonce();
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    const url = `${SIGNAL_BASE.replace(/\/$/, '')}/p2p-signal/${encodeURIComponent(this.token)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
      this.reconnectAttempts = 0;
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let data: SignalingFrame;
      try { data = JSON.parse(ev.data); } catch { return; }
      this.handleSignal(data).catch(() => { /* swallow — Empfänger sieht Fallback */ });
    };

    const closeOrError = (code?: number) => {
      this.cleanupPeer();
      this.ws = null;
      // Server-Codes 4404/4410 sagen: Token weg/abgelaufen/widerrufen. Dann
      // hat es keinen Sinn, weiter zu reconnecten — Eintrag aus IDB räumen.
      if (code === 4404 || code === 4410) {
        this.close();
        deleteShareKey(this.token).catch(() => { /* ignore */ });
        tokenSessions.delete(this.token);
        return;
      }
      this.scheduleReconnect();
    };

    ws.onerror = () => closeOrError(undefined);
    ws.onclose = (ev) => closeOrError(ev.code);
  }

  private sendSignal = (frame: SignalingFrame): void => {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try { this.ws.send(JSON.stringify(frame)); } catch { /* ignore */ }
  };

  private async handleSignal(data: SignalingFrame): Promise<void> {
    if (this.closed || !this.linkKey || !this.baseNonce) return;
    switch (data.type) {
      case 'p2p_signal_ready':
        // Wir sind als Sender im Raum, der Empfänger ist Initiator. Wenn schon
        // ein Empfänger da ist, halten wir einen Peer bereit — sein Offer
        // kommt gleich.
        if (data.peer_count > 1) await this.ensurePeer();
        return;
      case 'p2p_signal_peer_joined':
        await this.ensurePeer();
        return;
      case 'p2p_signal_peer_left':
        this.cleanupPeer();
        return;
      case 'webrtc_offer':
        await this.ensurePeer();
        await this.peer?.handleOffer(data.sdp);
        return;
      case 'webrtc_ice':
        await this.peer?.handleIce(data.candidate);
        return;
      default:
        return;
    }
  }

  private async ensurePeer(): Promise<void> {
    if (this.peer || !this.linkKey || !this.baseNonce) return;
    const peer = new PeerSession(this.sendSignal, this.linkKey, this.entry, this.baseNonce);
    this.peer = peer;
    await peer.start();
  }

  private cleanupPeer(): void {
    this.peer?.close();
    this.peer = null;
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
    this.reconnectAttempts += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cleanupPeer();
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
  }
}

/**
 * Aregoland-App ruft das einmal beim Boot, sobald der Aregoland-Nutzer
 * eingeloggt ist. Zweiter Aufruf mit derselben Identität ist idempotent;
 * Aufruf mit anderer Identität tauscht den Kontext aus.
 */
export async function mountCloudShareHost(aregolandId: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if (context && context.aregolandId === aregolandId) return;
  unmountCloudShareHost();
  context = { aregolandId };
  await reconcileTokens();
}

export function unmountCloudShareHost(): void {
  for (const session of tokenSessions.values()) session.close();
  tokenSessions.clear();
  context = null;
}

/**
 * UI ruft das nach Token-Erzeugen oder Widerruf — Hook gleicht die lokale
 * WS-Liste mit Server + IDB an. Debounce 200 ms.
 */
export function notifyShareTokensChanged(): void {
  if (reconcileScheduled) return;
  reconcileScheduled = true;
  setTimeout(() => {
    reconcileScheduled = false;
    reconcileTokens().catch(() => { /* swallow */ });
  }, 200);
}

async function reconcileTokens(): Promise<void> {
  if (!context) return;
  const owner = context.aregolandId;
  const keyEntries = await listShareKeysForOwner(owner);
  if (keyEntries.length === 0) {
    for (const session of tokenSessions.values()) session.close();
    tokenSessions.clear();
    return;
  }

  // Pro Datei-ID einen Server-Roundtrip — kein Globalsuchen-Endpoint nötig.
  const fileIds = Array.from(new Set(keyEntries.map((e) => e.fileId)));
  const serverByToken = new Map<string, { revoked: boolean; expiresMs: number }>();
  for (const fileId of fileIds) {
    try {
      const tokens = await listShareTokens(owner, fileId);
      for (const t of tokens) {
        serverByToken.set(t.token, {
          revoked: !!t.revoked_at,
          expiresMs: Date.parse(t.expires_at),
        });
      }
    } catch {
      // Server-Fehler: belassen — Reconcile beim nächsten Trigger.
    }
  }

  const now = Date.now();
  const keepTokens = new Set<string>();
  for (const entry of keyEntries) {
    const server = serverByToken.get(entry.token);
    if (!server) {
      await deleteShareKey(entry.token).catch(() => { /* ignore */ });
      continue;
    }
    if (server.revoked) {
      await deleteShareKey(entry.token).catch(() => { /* ignore */ });
      continue;
    }
    if (!Number.isFinite(server.expiresMs) || server.expiresMs <= now) {
      await deleteShareKey(entry.token).catch(() => { /* ignore */ });
      continue;
    }
    keepTokens.add(entry.token);
    if (!tokenSessions.has(entry.token)) {
      const session = new TokenSession(entry.token, entry);
      tokenSessions.set(entry.token, session);
      await session.start();
    }
  }

  for (const [token, session] of tokenSessions) {
    if (!keepTokens.has(token)) {
      session.close();
      tokenSessions.delete(token);
    }
  }
}

/** UI-Hilfsfunktion: liest den lokalen Schlüssel zu einem Token, falls vorhanden. */
export async function readLocalLinkKey(token: string): Promise<Uint8Array | null> {
  const entry = await getShareKey(token);
  return entry?.linkKey ?? null;
}
