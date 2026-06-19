/**
 * Call-Manager — P2P + Media Orchestrierung, SDP, ICE, State-Machine
 *
 * Orchestriert P2PManager (Signaling ueber verschluesselten DataChannel)
 * und MediaStreamManager (lokaler Audio/Video-Stream).
 *
 * Erstellt einen SEPARATEN RTCPeerConnection fuer Media —
 * der DataChannel-PC vom P2PManager wird NICHT wiederverwendet.
 *
 * ICE Candidates laufen ueber den verschluesselten DataChannel,
 * NICHT ueber den Signaling-Server.
 *
 * State-Machine:
 *   Anrufer:    idle → ringing → connecting → active → ended
 *   Angerufener: idle → incoming → connecting → active → ended
 * 'active' wird erst beim ECHTEN Verbindungs-Ereignis bestätigt
 * (connectionState 'connected' bzw. iceConnectionState 'connected'/'completed'),
 * NICHT schon beim SDP-Austausch — sonst zeigt die Oberfläche „verbunden",
 * während ICE/DTLS noch laufen (454d, Befund 2).
 * 30s Klingel-Timeout: kein Abnehmen → ended + hangup senden.
 * Reconnect (454d, Befund 1): 'disconnected' ist meist nur ein kurzer Aussetzer
 * (Paketverlust, WLAN↔Mobilfunk). Wir legen NICHT sofort auf, sondern geben eine
 * Frist + stoßen anrufer-seitig einen ICE-Neustart an. Nur 'failed' und das
 * Verstreichen der Frist sind endgültig.
 *
 * Nutzung:
 *   const cm = new CallManager();
 *   cm.onStateChange((state, type) => { ... });
 *   cm.onStreamsChange((local, remote, cameraUnavailable) => { ... });
 *   await cm.startCall('video', sendFn);
 *   cm.handleSignal(signal);      // eingehende Signale vom P2PManager
 *   await cm.acceptCall();
 *   cm.hangup();
 *   cm.destroy();
 */

import { MediaStreamManager } from '@/app/lib/media-stream-manager';
import { buildIceServers, type CallSignal } from '@/app/lib/p2p-manager';

// ── Typen ───────────────────────────────────────────────────────────────────

export type CallState = 'idle' | 'ringing' | 'incoming' | 'connecting' | 'active' | 'ended';
export type CallType = 'audio' | 'video';

type SendSignalFn = (signal: CallSignal) => Promise<boolean>;
type StateChangeCb = (state: CallState, callType: CallType) => void;
type StreamsChangeCb = (
  localStream: MediaStream | null,
  remoteStream: MediaStream | null,
  cameraUnavailable: boolean,
) => void;
type ErrorCb = (err: unknown, phase: 'start' | 'accept') => void;

// ── Konstanten ──────────────────────────────────────────────────────────────

export const RING_TIMEOUT_MS = 30_000;
// 454d — Verbindungsaufbau-Watchdog: So lange warten wir nach dem SDP-Austausch
// auf das echte 'connected', bevor der Aufbau als gescheitert gilt. Schützt vor
// einem ewigen Hängen in 'connecting', falls ICE/DTLS nie zustande kommt.
const CONNECT_TIMEOUT_MS = 30_000;
// 454d — Reconnect-Frist: Meldet die Medienverbindung 'disconnected', legen wir
// NICHT sofort auf, sondern geben dem ICE-Stack — plus einem ICE-Neustart auf
// Anrufer-Seite — so lange Zeit, sich zu erholen. Verstreicht die Frist ohne
// 'connected', gilt der Anruf als verloren.
const RECONNECT_GRACE_MS = 15_000;

// ── Manager ─────────────────────────────────────────────────────────────────

export class CallManager {
  private state: CallState = 'idle';
  private type: CallType = 'audio';
  private pc: RTCPeerConnection | null = null;
  private media = new MediaStreamManager();
  private remoteStream: MediaStream | null = null;
  private cameraUnavailable = false;
  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private sendSignal: SendSignalFn | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  // Ausgehende Warteschlange fuer kritische Signale (offer/answer/ice).
  // Der DataChannel meldet 'connected', bevor die E2E-Verschluesselung steht —
  // ein in dieser Luecke gesendetes Signal wirft sendCallSignal weg (false).
  // Genau das liess den Anruf haengen: Offer/Answer kamen nie an, der Anrufer
  // klingelte endlos. Wir puffern und reichen in Reihenfolge nach, sobald der
  // Kanal das Signal annimmt.
  private outgoing: CallSignal[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private localDeviceId: string | null = null;
  private peerDeviceId: string | null = null;
  // 454d — Watchdog für den Verbindungsaufbau ('connecting' → 'active') und die
  // Reconnect-Frist bei 'disconnected'. Beide laufen nie gleichzeitig: der
  // Connect-Watchdog vor dem ersten 'connected', die Reconnect-Frist erst danach.
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  // 454d — true, wenn wir den Anruf gestartet haben (Anrufer). Nur der Anrufer
  // stößt bei einem Verbindungsabbruch den ICE-Neustart an — so kann es keine
  // gleichzeitigen Neustarts beider Seiten (Glare) geben.
  private isCaller = false;
  // 504k — Diagnose: pollt nach Verbindungsaufbau die WebRTC-Statistik des
  // ankommenden Audio-Stroms (inbound-rtp). Beantwortet die offene Frage aus
  // 504a/504g — kommt der Ton der Gegenseite überhaupt am Gerät an (packets/
  // bytes/audioLevel > 0)? Falls ja, der Nutzer hört aber nichts, liegt es an
  // der Audio-AUSGABE der Plattform, nicht am Transport. Nur console.log.
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private lastInboundAudioPackets = 0;

  private stateChangeCb: StateChangeCb | null = null;
  private streamsChangeCb: StreamsChangeCb | null = null;
  private errorCb: ErrorCb | null = null;

  // ── Callbacks registrieren ──────────────────────────────────────────────

  onStateChange(cb: StateChangeCb) { this.stateChangeCb = cb; }
  onStreamsChange(cb: StreamsChangeCb) { this.streamsChangeCb = cb; }
  onError(cb: ErrorCb) { this.errorCb = cb; }

  /** Arego-IDs fuer Glare-Resolution setzen (niedrigere ID = Caller gewinnt). */
  setDeviceIds(localId: string, peerId: string) {
    this.localDeviceId = localId;
    this.peerDeviceId = peerId;
  }

  // ── Getter ──────────────────────────────────────────────────────────────

  getState(): CallState { return this.state; }
  getCallType(): CallType { return this.type; }
  getLocalStream(): MediaStream | null { return this.media.getStream(); }
  getRemoteStream(): MediaStream | null { return this.remoteStream; }
  isCameraUnavailable(): boolean { return this.cameraUnavailable; }

  // ── State-Machine ─────────────────────────────────────────────────────

  private setState(s: CallState) {
    if (this.state === s) return;
    console.log(`[CallManager] ${this.state} → ${s}`);
    this.state = s;
    this.stateChangeCb?.(s, this.type);
    this.emitStreams();
  }

  private emitStreams() {
    this.streamsChangeCb?.(
      this.media.getStream(),
      this.remoteStream,
      this.cameraUnavailable,
    );
  }

  // ── Ausgehender Anruf ─────────────────────────────────────────────────

  /**
   * Anruf starten (Caller-Seite).
   * @param type  'audio' oder 'video'
   * @param send  Funktion zum Senden von CallSignal ueber DataChannel
   */
  async startCall(type: CallType, send: SendSignalFn): Promise<void> {
    if (this.state !== 'idle') {
      console.warn('[CallManager] startCall ignoriert — State:', this.state);
      return;
    }

    this.sendSignal = send;
    this.type = type;
    this.isCaller = true; // 454d — nur der Anrufer macht den ICE-Neustart
    this.cameraUnavailable = false;
    this.setState('ringing');

    try {
      // 1. Media anfordern
      const { stream, cameraUnavailable } = await this.media.acquire(type);
      this.cameraUnavailable = cameraUnavailable;

      // 2. RTCPeerConnection erstellen (separater PC fuer Media)
      const iceServers = await buildIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      this.pc = pc;
      this.setupPcCallbacks(pc);

      // 3. Lokale Tracks hinzufuegen
      stream.getTracks().forEach((t) => {
        pc.addTrack(t, stream);
        console.log('[CallManager] addTrack (Caller):', t.kind, t.label);
      });

      // 4. SDP Offer erstellen und senden
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      console.log('[CallManager] Offer erstellt — SDP:', offer.sdp?.length, 'chars');
      this.enqueueSignal({ _t: 'call', action: 'offer', callType: type, sdp: offer.sdp });

      // 5. Ring-Timeout starten
      this.startRingTimeout();

      this.emitStreams();
    } catch (err) {
      console.error('[CallManager] startCall FEHLER:', err);
      this.errorCb?.(err, 'start');
      this.cleanup();
    }
  }

  // ── Eingehender Anruf ─────────────────────────────────────────────────

  /**
   * Eingehende Call-Signale verarbeiten.
   * Wird vom P2PManager-Callback aufgerufen.
   * @param signal   Das empfangene CallSignal
   * @param send     Funktion zum Senden (muss bei erstem Signal gesetzt sein)
   */
  async handleSignal(signal: CallSignal, send?: SendSignalFn): Promise<void> {
    if (send) this.sendSignal = send;

    console.log('[CallManager] Signal empfangen:', signal.action, 'callType:', signal.callType, 'state:', this.state);

    switch (signal.action) {
      case 'offer':
        await this.handleOffer(signal);
        break;
      case 'answer':
        await this.handleAnswer(signal);
        break;
      case 'ice':
        await this.handleIce(signal);
        break;
      case 'hangup':
        this.handleHangup();
        break;
    }
  }

  private async handleOffer(signal: CallSignal): Promise<void> {
    // 454d — Renegotiation (Antwort auf einen ICE-Neustart nach Netzwechsel):
    // Läuft bereits ein Anruf mit bestehendem PC, ist dieser Offer KEIN neuer
    // Anruf, sondern ein erneuter SDP-Austausch zur Wiederherstellung der
    // Medienverbindung. Nur Remote-Description aktualisieren und mit einer Answer
    // antworten — kein Klingeln, kein State-Wechsel, kein Busy-Hangup.
    if (this.pc && (this.state === 'active' || this.state === 'connecting')) {
      try {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp! });
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        console.log('[CallManager] Renegotiation — Answer auf ICE-Neustart-Offer');
        this.enqueueSignal({ _t: 'call', action: 'answer', callType: this.type, sdp: answer.sdp });
      } catch (err) {
        console.warn('[CallManager] Renegotiation (Offer) fehlgeschlagen:', err);
      }
      return;
    }

    if (this.state === 'ringing' && this.localDeviceId && this.peerDeviceId) {
      // Glare: beide Seiten rufen gleichzeitig an.
      // Niedrigere Arego-ID gewinnt als Caller, hoehere wird Callee.
      if (this.localDeviceId < this.peerDeviceId) {
        // Wir sind Caller — eigenen Offer behalten, eingehenden Offer ignorieren
        console.log('[CallManager] Glare-Resolution: Wir sind Caller (niedrigere ID), Offer ignoriert');
        return;
      }
      // Wir sind Callee — eigenen Call abbrechen, eingehenden Offer annehmen
      console.log('[CallManager] Glare-Resolution: Wir sind Callee (hoehere ID), eigenen Call abbrechen');
      this.clearRingTimeout();
      this.clearOutgoing();
      this.media.cleanup();
      this.pc?.close();
      this.pc = null;
      this.remoteStream = null;
      this.cameraUnavailable = false;
      this.pendingIceCandidates = [];
      this.state = 'idle'; // direkt setzen ohne Callback (kein ended-Flicker)
    } else if (this.state !== 'idle') {
      console.warn('[CallManager] Offer ignoriert — bereits im State:', this.state);
      // Busy → automatisch hangup senden
      this.sendSignal?.({ _t: 'call', action: 'hangup', callType: signal.callType });
      return;
    }

    this.type = signal.callType;
    this.isCaller = false; // 454d — wir nehmen entgegen, sind also Angerufener
    this.setState('incoming');
    this.pendingIceCandidates = [];

    try {
      // PC erstellen und Offer setzen — Media erst bei acceptCall()
      const iceServers = await buildIceServers();
      const pc = new RTCPeerConnection({ iceServers });
      this.pc = pc;
      this.setupPcCallbacks(pc);
      await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp! });
      console.log('[CallManager] Offer gesetzt — signalingState:', pc.signalingState);

      // Gepufferte ICE-Kandidaten anwenden
      for (const candidate of this.pendingIceCandidates) {
        try { await pc.addIceCandidate(candidate); } catch { /* ok */ }
      }
      this.pendingIceCandidates = [];

      // 30s Timeout: wenn nicht angenommen → beenden
      this.startRingTimeout();
    } catch (err) {
      console.error('[CallManager] Offer verarbeiten FEHLER:', err);
      this.cleanup();
    }
  }

  /**
   * Eingehenden Anruf annehmen (Callee-Seite).
   * Fordert Media an, erstellt SDP Answer.
   */
  async acceptCall(): Promise<void> {
    if (this.state !== 'incoming' || !this.pc) {
      console.warn('[CallManager] acceptCall ignoriert — State:', this.state, 'PC:', !!this.pc);
      return;
    }

    this.clearRingTimeout();
    this.setState('connecting');
    this.cameraUnavailable = false;

    try {
      // 1. Media anfordern
      const { stream, cameraUnavailable } = await this.media.acquire(this.type);
      this.cameraUnavailable = cameraUnavailable;

      // 2. Lokale Tracks dem PC hinzufuegen
      stream.getTracks().forEach((t) => {
        this.pc!.addTrack(t, stream);
        console.log('[CallManager] addTrack (Callee):', t.kind, t.label);
      });

      // 3. SDP Answer erstellen und senden
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      console.log('[CallManager] Answer erstellt — SDP:', answer.sdp?.length, 'chars');
      this.enqueueSignal({ _t: 'call', action: 'answer', callType: this.type, sdp: answer.sdp });

      // 454d (Befund 2): NICHT sofort 'active' — die Medienverbindung steht erst
      // nach ICE/DTLS. Im 'connecting' bleiben (aus dem setState oben); das echte
      // Verbindungs-Ereignis stuft in onMediaConnected auf 'active'. Watchdog
      // beendet einen ewig hängenden Aufbau.
      this.startConnectTimeout();
      this.emitStreams();
    } catch (err) {
      console.error('[CallManager] acceptCall FEHLER:', err);
      this.errorCb?.(err, 'accept');
      this.cleanup();
    }
  }

  private async handleAnswer(signal: CallSignal): Promise<void> {
    if (!this.pc) {
      console.warn('[CallManager] Answer ignoriert — kein PC');
      return;
    }

    // Initialer Answer (Anrufer wartet im 'ringing'): Die Aushandlung ist
    // abgeschlossen, aber die Medienverbindung steht noch NICHT — auf das echte
    // 'connected' warten (onMediaConnected stuft auf 'active'). Vorher wurde hier
    // sofort 'active' gesetzt, wodurch die Oberfläche „verbunden" zeigte, bevor
    // ICE/DTLS fertig waren (454d, Befund 2).
    if (this.state === 'ringing') {
      this.clearRingTimeout();
      try {
        console.log('[CallManager] Answer empfangen — SDP:', signal.sdp?.length, 'chars');
        await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp! });
        this.setState('connecting');
        this.startConnectTimeout();
      } catch (err) {
        console.error('[CallManager] Answer verarbeiten FEHLER:', err);
      }
      return;
    }

    // 454d — Renegotiation-Answer (Antwort der Gegenseite auf unseren ICE-Neustart):
    // PC steht bereits, nur die Remote-Description aktualisieren — kein State-Wechsel.
    if (this.state === 'connecting' || this.state === 'active') {
      try {
        await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp! });
        console.log('[CallManager] Renegotiation-Answer angewandt');
      } catch (err) {
        console.warn('[CallManager] Renegotiation (Answer) fehlgeschlagen:', err);
      }
      return;
    }

    console.warn('[CallManager] Answer ignoriert — State:', this.state);
  }

  private async handleIce(signal: CallSignal): Promise<void> {
    if (!signal.candidate) return;

    // Wenn PC noch nicht existiert (ICE vor Offer) → puffern
    if (!this.pc) {
      this.pendingIceCandidates.push(signal.candidate);
      return;
    }

    try {
      await this.pc.addIceCandidate(signal.candidate);
    } catch (err) {
      console.warn('[CallManager] ICE Candidate Fehler:', err);
    }
  }

  private handleHangup(): void {
    console.log('[CallManager] Hangup empfangen');
    this.cleanup();
  }

  // ── Auflegen ──────────────────────────────────────────────────────────

  /** Anruf beenden (von lokaler Seite). Sendet hangup-Signal. */
  hangup(): void {
    if (this.state === 'idle' || this.state === 'ended') return;
    console.log('[CallManager] hangup — sende Signal');
    this.sendSignal?.({ _t: 'call', action: 'hangup', callType: this.type });
    this.cleanup();
  }

  /** Eingehenden Anruf ablehnen. Sendet hangup-Signal. */
  reject(): void {
    if (this.state !== 'incoming') return;
    console.log('[CallManager] reject');
    this.sendSignal?.({ _t: 'call', action: 'hangup', callType: this.type });
    this.cleanup();
  }

  // ── Media-Controls (Proxy zum MediaStreamManager) ─────────────────────

  toggleMic(): boolean { return this.media.toggleMic(); }
  toggleCamera(): boolean { return this.media.toggleCamera(); }
  isMicEnabled(): boolean { return this.media.isMicEnabled(); }
  isCameraEnabled(): boolean { return this.media.isCameraEnabled(); }

  /** Kamera wechseln (Front ↔ Back) und Track auf PC ersetzen. */
  async switchCamera(): Promise<void> {
    const newTrack = await this.media.switchCamera();
    if (!newTrack || !this.pc) return;

    // Track auf dem RTCPeerConnection ersetzen (kein Renegotiation noetig)
    const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (sender) {
      await sender.replaceTrack(newTrack);
      console.log('[CallManager] Kamera-Track ersetzt:', newTrack.label);
    }
    this.emitStreams();
  }

  // ── Zuverlaessiges Signal-Senden ──────────────────────────────────────

  /**
   * Kritisches Signal (offer/answer/ice) in die Warteschlange legen und einen
   * Flush anstossen. Nimmt der verschluesselte Kanal das Signal noch nicht an
   * (Verschluesselung beim 'connected' noch nicht fertig), bleibt es in der
   * Schlange und wird kurz darauf erneut versucht — in Reihenfolge, damit der
   * Offer immer vor seinen ICE-Kandidaten ankommt.
   */
  private enqueueSignal(signal: CallSignal): void {
    this.outgoing.push(signal);
    void this.flushOutgoing();
  }

  private async flushOutgoing(): Promise<void> {
    if (!this.sendSignal) return;
    while (this.outgoing.length > 0) {
      const ok = await this.sendSignal(this.outgoing[0]);
      if (!ok) break; // Kanal/Verschluesselung noch nicht bereit → drin lassen
      this.outgoing.shift();
    }
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    // Solange der Anruf lebt und noch etwas aussteht: gleich nochmal versuchen.
    if (this.outgoing.length > 0 && this.state !== 'idle' && this.state !== 'ended') {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flushOutgoing();
      }, 400);
    }
  }

  private clearOutgoing(): void {
    this.outgoing = [];
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
  }

  // ── Ring-Timeout ──────────────────────────────────────────────────────

  private startRingTimeout(): void {
    this.clearRingTimeout();
    this.ringTimer = setTimeout(() => {
      if (this.state === 'ringing' || this.state === 'incoming') {
        console.log('[CallManager] Ring-Timeout (30s) — Anruf beenden');
        this.sendSignal?.({ _t: 'call', action: 'hangup', callType: this.type });
        this.cleanup();
      }
    }, RING_TIMEOUT_MS);
  }

  private clearRingTimeout(): void {
    if (this.ringTimer) {
      clearTimeout(this.ringTimer);
      this.ringTimer = null;
    }
  }

  // ── RTCPeerConnection Callbacks ───────────────────────────────────────

  private setupPcCallbacks(pc: RTCPeerConnection): void {
    // Remote-Tracks empfangen
    this.remoteStream = new MediaStream();
    pc.ontrack = ({ track }) => {
      console.log('[CallManager] ontrack — Remote:', track.kind, 'enabled:', track.enabled);
      this.remoteStream!.addTrack(track);
      // Neuen Stream erzeugen damit React re-rendert
      this.remoteStream = new MediaStream(this.remoteStream!.getTracks());
      this.emitStreams();
    };

    // ICE Candidates ueber DataChannel senden
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        console.log('[CallManager] ICE Candidate senden:', candidate.type, candidate.protocol);
        this.enqueueSignal({
          _t: 'call',
          action: 'ice',
          callType: this.type,
          candidate: candidate.toJSON(),
        });
      }
    };

    // Verbindungsstatus ueberwachen. connectionState ist der maßgebliche Layer
    // für Auf-/Abbau (wie p2p-manager.ts); iceConnectionState dient zusätzlich
    // als plattform-robustes 'verbunden'-Signal.
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      console.log('[CallManager] PC connectionState:', s);
      if (s === 'connected') {
        this.onMediaConnected();
      } else if (s === 'failed') {
        // 454d (Befund 1): 'failed' ist endgültig — beenden.
        console.log('[CallManager] Verbindung endgültig fehlgeschlagen — beenden');
        this.cleanup();
      } else if (s === 'disconnected') {
        // 454d (Befund 1): 'disconnected' ist meist nur ein kurzer Aussetzer.
        // NICHT sofort auflegen — Frist + ICE-Neustart (Anrufer).
        this.beginReconnect();
      }
    };

    pc.oniceconnectionstatechange = () => {
      const ice = pc.iceConnectionState;
      console.log('[CallManager] PC iceConnectionState:', ice);
      // 454d (Befund 2): Zusätzliches, plattform-robustes 'verbunden'-Signal —
      // manche Umgebungen melden iceConnection zuverlässiger als connectionState.
      // NUR Aufstufung; Abbau/Reconnect entscheidet allein connectionState oben.
      if (ice === 'connected' || ice === 'completed') this.onMediaConnected();
    };
  }

  /**
   * 454d — Echte Medienverbindung steht (ICE/DTLS fertig). Stuft einen noch
   * laufenden Aufbau ('connecting') auf 'active' und räumt beide Watchdogs ab.
   * Mehrfach-Aufrufe (connectionState + iceConnectionState, Reconnect-Erholung)
   * sind unschädlich.
   */
  private onMediaConnected(): void {
    this.clearConnectTimeout();
    this.clearReconnect();
    if (this.state === 'connecting') this.setState('active');
    this.startStatsDiag();
  }

  /**
   * 504k — Diagnose-Poller für den ankommenden Audio-Strom. Liest alle 2 s die
   * inbound-rtp-Audio-Statistik und loggt, ob Pakete/Bytes/Pegel ankommen. So
   * lässt sich Transport (kommt nichts an) von Wiedergabe (kommt an, ist aber
   * stumm) sauber trennen — die Kernfrage aus 504a/504g. Reines Logging.
   */
  private startStatsDiag(): void {
    if (this.statsTimer || !this.pc) return;
    const pc = this.pc;
    this.statsTimer = setInterval(() => {
      pc.getStats().then((stats) => {
        let inPackets = 0, inBytes = 0, inLevel = -1, codec = '?', outAudioPackets = 0;
        stats.forEach((r) => {
          if (r.type === 'inbound-rtp' && (r as RTCInboundRtpStreamStats).kind === 'audio') {
            const a = r as RTCInboundRtpStreamStats & { audioLevel?: number; codecId?: string };
            inPackets = a.packetsReceived ?? 0;
            inBytes = a.bytesReceived ?? 0;
            if (typeof a.audioLevel === 'number') inLevel = a.audioLevel;
          }
          if (r.type === 'outbound-rtp' && (r as RTCOutboundRtpStreamStats).kind === 'audio') {
            outAudioPackets = (r as RTCOutboundRtpStreamStats).packetsSent ?? 0;
          }
          if (r.type === 'codec') {
            const mime = (r as { mimeType?: string }).mimeType;
            if (mime?.startsWith('audio')) codec = mime;
          }
        });
        const delta = inPackets - this.lastInboundAudioPackets;
        this.lastInboundAudioPackets = inPackets;
        console.log(
          `[CallManager] Audio-Diag — IN packets:${inPackets} (+${delta}/2s) bytes:${inBytes} ` +
          `level:${inLevel.toFixed?.(3) ?? inLevel} codec:${codec} | OUT packets:${outAudioPackets}` +
          (delta === 0 ? '  ⚠️ KEIN ankommender Audio-Strom' :
            inLevel === 0 ? '  ⚠️ Audio kommt an, aber Pegel 0 (Gegenseite stumm/Mic aus?)' : ''),
        );
      }).catch(() => {});
    }, 2000);
  }

  private clearStatsDiag(): void {
    if (this.statsTimer) { clearInterval(this.statsTimer); this.statsTimer = null; }
    this.lastInboundAudioPackets = 0;
  }

  /**
   * 454d — Reconnect bei 'disconnected'. Startet eine einmalige Frist; erholt
   * sich die Verbindung bis dahin nicht (kein 'connected'), wird aufgelegt. Der
   * Anrufer stößt zusätzlich sofort einen ICE-Neustart an — der holt bei einem
   * echten Pfadwechsel (WLAN↔Mobilfunk) neue Kandidaten, die ein bloßes Warten
   * nicht liefern würde. Der Anruf bleibt währenddessen optimistisch 'active'
   * (die meisten Aussetzer erholen sich in 1-2 s — kein UI-Flackern).
   */
  private beginReconnect(): void {
    if (this.state === 'idle' || this.state === 'ended') return;
    if (this.reconnectTimer) return; // läuft bereits
    console.log('[CallManager] Verbindung unterbrochen — Reconnect-Frist läuft');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.state === 'idle' || this.state === 'ended') return;
      if (this.pc?.connectionState === 'connected') return; // doch noch erholt
      console.log('[CallManager] Reconnect-Frist abgelaufen — Anruf beenden');
      this.cleanup();
    }, RECONNECT_GRACE_MS);
    if (this.isCaller) void this.attemptIceRestart();
  }

  /**
   * 454d — ICE-Neustart auf Anrufer-Seite: neuen Offer mit `iceRestart` erzeugen
   * und über den Signal-Kanal nachreichen. Die Gegenseite beantwortet ihn im
   * Renegotiation-Zweig von handleOffer. Best-effort — die Reconnect-Frist ist
   * der Auffangschirm, falls der Neustart nicht durchkommt.
   */
  private async attemptIceRestart(): Promise<void> {
    if (!this.pc) return;
    try {
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      console.log('[CallManager] ICE-Neustart — neuer Offer');
      this.enqueueSignal({ _t: 'call', action: 'offer', callType: this.type, sdp: offer.sdp });
    } catch (err) {
      console.warn('[CallManager] ICE-Neustart fehlgeschlagen:', err);
    }
  }

  private startConnectTimeout(): void {
    this.clearConnectTimeout();
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.state === 'connecting') {
        console.log('[CallManager] Verbindungsaufbau-Timeout — Anruf beenden');
        this.cleanup();
      }
    }, CONNECT_TIMEOUT_MS);
  }

  private clearConnectTimeout(): void {
    if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
  }

  // ── Cleanup ───────────────────────────────────────────────────────────

  /** Alles aufraeumen: Tracks stoppen, PC schliessen, State → ended → idle. */
  private cleanup(): void {
    this.clearRingTimeout();
    this.clearConnectTimeout();
    this.clearReconnect();
    this.clearStatsDiag();
    this.clearOutgoing();
    this.isCaller = false;
    this.media.cleanup();
    this.pc?.close();
    this.pc = null;
    this.remoteStream = null;
    this.cameraUnavailable = false;
    this.pendingIceCandidates = [];
    this.setState('ended');
    // Sofort zurueck auf idle damit neuer Anruf moeglich
    this.setState('idle');
  }

  /** Manager komplett zerstoeren (bei Unmount). */
  destroy(): void {
    this.cleanup();
    this.sendSignal = null;
    this.stateChangeCb = null;
    this.streamsChangeCb = null;
    this.errorCb = null;
  }
}

