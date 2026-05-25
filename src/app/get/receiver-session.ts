/**
 * Aregoland — Empfänger-State-Machine für `aregoland.eu/get/<token>` (Sub 1254c).
 *
 * Hält Signaling-WS und WebRTC-DataChannel offen, sammelt entschlüsselte
 * Chunks in einem `Blob`-Builder, verfolgt den höchsten fortlaufend
 * bestätigten Chunk-Index für Resume und meldet Statusänderungen an die UI.
 *
 * Kein React-, kein Aregoland-App-Import — das `get.html`-Bundle bleibt klein.
 */

import {
  SHARE_DATACHANNEL_LABEL,
  SHARE_ACK_INTERVAL_CHUNKS,
  SHARE_BASE_NONCE_BYTES,
  SHARE_KEY_BYTES,
  SHARE_SENDER_OFFLINE_MS,
  buildChunkNonce,
  decodeBase64,
  decodeBase64Url,
  type ShareFileMetaMessage,
  type SenderToReceiverText,
  type ReceiverToSenderText,
  type SignalingFrame,
} from '@/app/lib/share-protocol';

export type ReceiverPhase =
  | 'connecting'      // WS verbindet
  | 'waiting_sender'  // WS offen, Sender noch nicht da
  | 'handshake'       // WebRTC-Setup läuft
  | 'ready'           // DataChannel offen, Meta + Knopf bereit
  | 'downloading'     // Chunks laufen rein
  | 'paused'          // Sender weg, wartet auf Reconnect (binnen 60 s)
  | 'sender_offline'  // Sender länger als 60 s weg (Fallback-Anzeige)
  | 'done'            // Alle Chunks da, Blob fertig
  | 'aborted'         // Empfänger oder Sender hat abgebrochen
  | 'failed';         // Krypto-/Token-/Netzwerk-Fehler

export interface ReceiverState {
  phase: ReceiverPhase;
  /** Aregoland-ID des Senders aus den Token-Metadaten (vom Server). */
  senderId: string | null;
  senderFingerprint: string | null;
  fileId: string | null;
  expiresAt: string | null;
  fileMeta: ShareFileMetaMessage | null;
  receivedBytes: number;
  totalBytes: number;
  /** Höchster fortlaufend bestätigter Chunk-Index, oder -1 wenn nichts. */
  lastAckedSeq: number;
  errorCode: string | null;
  errorMessage: string | null;
  /** Fertiger Blob, sobald Phase `done` erreicht ist. */
  resultBlob: Blob | null;
}

export interface ReceiverOptions {
  token: string;
  keyB64Url: string;
  /** WebSocket-Basis-URL, ohne abschließenden Slash. Default: aktueller Host. */
  signalUrl?: string;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302'] },
];

function defaultSignalUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

export class ReceiverSession {
  private state: ReceiverState = {
    phase: 'connecting',
    senderId: null,
    senderFingerprint: null,
    fileId: null,
    expiresAt: null,
    fileMeta: null,
    receivedBytes: 0,
    totalBytes: 0,
    lastAckedSeq: -1,
    errorCode: null,
    errorMessage: null,
    resultBlob: null,
  };

  private listeners = new Set<(s: ReceiverState) => void>();

  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private aesKey: CryptoKey | null = null;
  private baseNonce: Uint8Array | null = null;

  /** Index → bereits entschlüsselter Chunk (vor `done` zum Blob zusammengeführt). */
  private receivedChunks = new Map<number, Uint8Array>();
  private senderOfflineTimer: number | null = null;

  private downloadStarted = false;

  constructor(private readonly options: ReceiverOptions) {}

  // ── Public API ─────────────────────────────────────────────────────────────

  getState(): ReceiverState {
    return this.state;
  }

  subscribe(fn: (s: ReceiverState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async start(): Promise<void> {
    try {
      this.aesKey = await this.importKey(this.options.keyB64Url);
    } catch (err) {
      this.fail('bad_key', err instanceof Error ? err.message : 'Schlüssel ungültig.');
      return;
    }
    this.connectWs();
  }

  abort(): void {
    if (this.dc?.readyState === 'open') {
      const msg: ReceiverToSenderText = { type: 'abort' };
      try { this.dc.send(JSON.stringify(msg)); } catch { /* ignore */ }
    }
    this.cleanup();
    this.update({ phase: 'aborted' });
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async importKey(keyB64Url: string): Promise<CryptoKey> {
    const raw = decodeBase64Url(keyB64Url);
    if (raw.length !== SHARE_KEY_BYTES) {
      throw new Error(`Schlüssel hat ${raw.length} Byte, erwartet ${SHARE_KEY_BYTES}.`);
    }
    return crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }

  private update(patch: Partial<ReceiverState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  private fail(code: string, message: string): void {
    this.cleanup();
    this.update({ phase: 'failed', errorCode: code, errorMessage: message });
  }

  private cleanup(): void {
    if (this.senderOfflineTimer !== null) {
      clearTimeout(this.senderOfflineTimer);
      this.senderOfflineTimer = null;
    }
    if (this.dc) {
      try { this.dc.close(); } catch { /* ignore */ }
      this.dc = null;
    }
    if (this.pc) {
      try { this.pc.close(); } catch { /* ignore */ }
      this.pc = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
      this.ws = null;
    }
  }

  // ── Signaling-WS ───────────────────────────────────────────────────────────

  private connectWs(): void {
    const base = this.options.signalUrl ?? defaultSignalUrl();
    const url = `${base}/p2p-signal/${encodeURIComponent(this.options.token)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      this.fail('ws_open_failed', err instanceof Error ? err.message : 'WebSocket konnte nicht geöffnet werden.');
      return;
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';

    ws.addEventListener('open', () => {
      this.update({ phase: 'waiting_sender' });
      this.startSenderOfflineTimer();
    });

    ws.addEventListener('message', (ev) => {
      this.handleSignalMessage(ev.data);
    });

    ws.addEventListener('close', (ev) => {
      // Server-Close-Codes aus Sub 1254a — 4404/4410/4400 sind Token-Fehler.
      if (ev.code === 4404) { this.fail('token_not_found', 'Dieser Link wurde nicht gefunden — vielleicht ein Tippfehler?'); return; }
      if (ev.code === 4410 && ev.reason === 'token_revoked') { this.fail('token_revoked', 'Der Absender hat diesen Link widerrufen.'); return; }
      if (ev.code === 4410 && ev.reason === 'token_expired') { this.fail('token_expired', 'Dieser Link ist abgelaufen.'); return; }
      if (ev.code === 4400) { this.fail('token_format', 'Der Link hat ein ungültiges Format.'); return; }
      if (ev.code === 4413) { this.fail('signal_frame_too_large', 'Signaling-Frame zu groß.'); return; }
      // Sonst: normale Schließung. Wenn schon `done`, lassen; sonst „pausiert".
      if (this.state.phase !== 'done' && this.state.phase !== 'failed' && this.state.phase !== 'aborted') {
        this.update({ phase: 'paused' });
        // Auto-Reconnect-Versuch nach 2 s — nur einmal pro Disconnect, kein endloses Hämmern.
        window.setTimeout(() => {
          if (this.state.phase === 'paused') this.connectWs();
        }, 2000);
      }
    });

    ws.addEventListener('error', () => {
      // `close` folgt nach `error`; die echte Auswertung machen wir dort.
    });
  }

  private startSenderOfflineTimer(): void {
    if (this.senderOfflineTimer !== null) clearTimeout(this.senderOfflineTimer);
    this.senderOfflineTimer = window.setTimeout(() => {
      // Wenn nach 60 s noch kein zweiter Peer da ist, Anzeige-Fallback.
      if (this.state.phase === 'waiting_sender' || this.state.phase === 'paused' || this.state.phase === 'handshake') {
        this.update({ phase: 'sender_offline' });
      }
    }, SHARE_SENDER_OFFLINE_MS);
  }

  private clearSenderOfflineTimer(): void {
    if (this.senderOfflineTimer !== null) {
      clearTimeout(this.senderOfflineTimer);
      this.senderOfflineTimer = null;
    }
  }

  private sendSignal(frame: SignalingFrame): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try { this.ws.send(JSON.stringify(frame)); } catch { /* ignore */ }
  }

  private handleSignalMessage(data: unknown): void {
    let frame: SignalingFrame;
    try {
      const str = typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer);
      frame = JSON.parse(str);
    } catch {
      return; // Server schickt nur JSON; alles andere ignorieren.
    }
    switch (frame.type) {
      case 'p2p_signal_ready':
        this.update({
          fileId: frame.file_id,
          senderId: frame.sender_aregoland_id,
          senderFingerprint: frame.sender_pubkey_fingerprint,
          expiresAt: frame.expires_at,
        });
        // Wenn schon mindestens zwei Peers im Raum sind, ist der Sender da.
        if (frame.peer_count >= 2) {
          this.clearSenderOfflineTimer();
          this.startHandshake();
        }
        break;
      case 'p2p_signal_peer_joined':
        this.clearSenderOfflineTimer();
        if (this.state.phase === 'waiting_sender' || this.state.phase === 'paused' || this.state.phase === 'sender_offline') {
          this.startHandshake();
        }
        break;
      case 'p2p_signal_peer_left':
        // Sender ist weg — Download pausiert. 60-s-Timer für Fallback-Anzeige.
        if (this.state.phase === 'downloading' || this.state.phase === 'ready' || this.state.phase === 'handshake') {
          this.update({ phase: 'paused' });
          this.startSenderOfflineTimer();
        }
        break;
      case 'webrtc_answer':
        this.handleWebRtcAnswer(frame.sdp).catch((err) => {
          this.fail('webrtc_answer_failed', err instanceof Error ? err.message : 'WebRTC-Antwort ungültig.');
        });
        break;
      case 'webrtc_ice':
        if (this.pc && frame.candidate) {
          this.pc.addIceCandidate(frame.candidate).catch(() => { /* ignore stale ICE */ });
        }
        break;
      default:
        break;
    }
  }

  // ── WebRTC ─────────────────────────────────────────────────────────────────

  private async startHandshake(): Promise<void> {
    if (this.pc) {
      // Bei Resume: alten Peer abbauen und neu starten.
      try { this.pc.close(); } catch { /* ignore */ }
      this.pc = null;
      this.dc = null;
    }
    this.update({ phase: 'handshake' });
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;

    pc.addEventListener('icecandidate', (ev) => {
      this.sendSignal({ type: 'webrtc_ice', candidate: ev.candidate ? ev.candidate.toJSON() : null });
    });

    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        if (this.state.phase === 'downloading' || this.state.phase === 'ready' || this.state.phase === 'handshake') {
          this.update({ phase: 'paused' });
          this.startSenderOfflineTimer();
        }
      }
    });

    // Empfänger erzeugt den DataChannel (Initiator-Rolle), Sender folgt.
    const dc = pc.createDataChannel(SHARE_DATACHANNEL_LABEL, { ordered: true });
    this.dc = dc;
    this.wireDataChannel(dc);

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (!offer.sdp) throw new Error('createOffer ohne SDP.');
      this.sendSignal({ type: 'webrtc_offer', sdp: offer.sdp });
    } catch (err) {
      this.fail('webrtc_offer_failed', err instanceof Error ? err.message : 'WebRTC-Offer fehlgeschlagen.');
    }
  }

  private async handleWebRtcAnswer(sdp: string): Promise<void> {
    if (!this.pc) return;
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
  }

  private wireDataChannel(dc: RTCDataChannel): void {
    dc.binaryType = 'arraybuffer';

    dc.addEventListener('open', () => {
      this.update({ phase: 'ready' });
      if (this.downloadStarted) this.autoResume();
    });

    dc.addEventListener('close', () => {
      if (this.state.phase === 'downloading' || this.state.phase === 'ready') {
        this.update({ phase: 'paused' });
        this.startSenderOfflineTimer();
      }
    });

    dc.addEventListener('error', () => {
      // Kein eigener Fehler-Pfad — `close` folgt, Resume kümmert sich.
    });

    dc.addEventListener('message', (ev) => {
      this.handleDataMessage(ev.data);
    });
  }

  /** Wird von der UI aufgerufen, wenn der Nutzer den „Herunterladen"-Knopf drückt. */
  requestDownload(): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const resumeFrom = this.state.lastAckedSeq + 1;
    const req: ReceiverToSenderText = resumeFrom > 0
      ? { type: 'request', resume_from_seq: resumeFrom }
      : { type: 'request' };
    try { this.dc.send(JSON.stringify(req)); } catch { /* ignore */ }
    this.downloadStarted = true;
    this.update({ phase: 'downloading' });
  }

  /** Automatischer Resume-Pfad nach Reconnect — ohne Klick. */
  private autoResume(): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    if (!this.downloadStarted) return;
    const resumeFrom = this.state.lastAckedSeq + 1;
    const req: ReceiverToSenderText = { type: 'request', resume_from_seq: resumeFrom };
    try { this.dc.send(JSON.stringify(req)); } catch { /* ignore */ }
    this.update({ phase: 'downloading' });
  }

  // ── Daten-Pfad ─────────────────────────────────────────────────────────────

  private handleDataMessage(data: unknown): void {
    if (typeof data === 'string') {
      this.handleTextMessage(data);
      return;
    }
    if (data instanceof ArrayBuffer) {
      this.handleBinaryChunk(new Uint8Array(data));
      return;
    }
    if (data instanceof Blob) {
      data.arrayBuffer().then((buf) => this.handleBinaryChunk(new Uint8Array(buf)));
      return;
    }
  }

  private handleTextMessage(text: string): void {
    let msg: SenderToReceiverText;
    try { msg = JSON.parse(text); } catch { return; }
    switch (msg.type) {
      case 'file_meta': {
        if (msg.chunk_size <= 0 || msg.total_chunks < 0 || msg.size < 0) {
          this.fail('bad_file_meta', 'Datei-Metadaten ungültig.');
          return;
        }
        let baseNonce: Uint8Array;
        try { baseNonce = decodeBase64(msg.base_nonce); } catch { this.fail('bad_base_nonce', 'Basis-Nonce ungültig.'); return; }
        if (baseNonce.length !== SHARE_BASE_NONCE_BYTES) {
          this.fail('bad_base_nonce', `Basis-Nonce hat ${baseNonce.length} Byte, erwartet ${SHARE_BASE_NONCE_BYTES}.`);
          return;
        }
        this.baseNonce = baseNonce;
        this.update({
          fileMeta: msg,
          totalBytes: msg.size,
        });
        // Falls wir nach Reconnect automatisch weiterladen (downloadStarted gesetzt),
        // schickt der Sender nach dem `request` neu Meta + Chunks. Wir sind dann
        // schon in `downloading`; sonst wartet die UI auf den Knopf-Druck.
        if (this.downloadStarted && this.state.phase === 'ready') {
          this.update({ phase: 'downloading' });
        }
        break;
      }
      case 'done':
        this.finalize();
        break;
      case 'error':
        this.fail(msg.code, msg.message);
        break;
    }
  }

  private async handleBinaryChunk(frame: Uint8Array): Promise<void> {
    if (!this.aesKey || !this.baseNonce) {
      this.fail('chunk_before_meta', 'Chunk vor file_meta erhalten.');
      return;
    }
    if (frame.length < 4) {
      this.fail('chunk_too_small', 'Chunk-Frame zu kurz.');
      return;
    }
    const seq = (frame[0] << 24) | (frame[1] << 16) | (frame[2] << 8) | frame[3];
    if (seq < 0) {
      this.fail('chunk_bad_seq', 'Chunk-Sequenz ungültig.');
      return;
    }
    if (this.receivedChunks.has(seq)) {
      // Doppelter Chunk nach Resume — überspringen, aber ack neu bestätigen.
      this.maybeSendAck();
      return;
    }
    const ciphertext = frame.subarray(4);
    const nonce = buildChunkNonce(this.baseNonce, seq);
    let plaintext: ArrayBuffer;
    try {
      plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, this.aesKey, ciphertext as BufferSource);
    } catch {
      this.fail('chunk_decrypt_failed', `Chunk ${seq} konnte nicht entschlüsselt werden.`);
      return;
    }
    const plainBytes = new Uint8Array(plaintext);
    this.receivedChunks.set(seq, plainBytes);

    // Fortlaufenden Ack hoch zählen.
    let next = this.state.lastAckedSeq + 1;
    while (this.receivedChunks.has(next)) next++;
    const newAcked = next - 1;
    const receivedBytes = this.state.receivedBytes + plainBytes.length;

    this.update({ lastAckedSeq: newAcked, receivedBytes });
    this.maybeSendAck();
  }

  private maybeSendAck(): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const meta = this.state.fileMeta;
    const acked = this.state.lastAckedSeq;
    if (acked < 0) return;
    // Ack senden alle N Chunks oder beim letzten Chunk.
    const isLast = meta != null && acked + 1 >= meta.total_chunks;
    if (!isLast && (acked + 1) % SHARE_ACK_INTERVAL_CHUNKS !== 0) return;
    const ack: ReceiverToSenderText = { type: 'chunk_ack', seq: acked };
    try { this.dc.send(JSON.stringify(ack)); } catch { /* ignore */ }
  }

  private finalize(): void {
    const meta = this.state.fileMeta;
    if (!meta) {
      this.fail('done_before_meta', 'Done ohne Datei-Metadaten.');
      return;
    }
    // Alle Chunks in Reihenfolge zusammenfügen.
    const parts: BlobPart[] = [];
    for (let i = 0; i < meta.total_chunks; i++) {
      const chunk = this.receivedChunks.get(i);
      if (!chunk) {
        this.fail('missing_chunk', `Chunk ${i} fehlt.`);
        return;
      }
      parts.push(chunk as BlobPart);
    }
    const blob = new Blob(parts, { type: meta.mime ?? 'application/octet-stream' });
    if (blob.size !== meta.size) {
      this.fail('size_mismatch', `Datei-Größe ${blob.size} stimmt nicht mit Metadaten ${meta.size} überein.`);
      return;
    }
    this.update({ phase: 'done', resultBlob: blob });
    this.cleanup();
    // Speicher frei geben — Chunks-Map räumen.
    this.receivedChunks.clear();
  }
}

