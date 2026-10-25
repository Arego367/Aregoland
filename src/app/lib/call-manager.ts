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
import { ICE_PAIRS_EVENT, iceTallyText, ICE_TALLY_EVENT, logCallDiag, pairTallyText, newIceTally, tallyCandidate, tallyRemoteSdp } from '@/app/lib/call-diagnostics';
import { nativeSetCallAudioMode } from '@/app/lib/native/bridge';
import { RingConfirmGate } from '@/app/lib/call-ring-confirm';
import { armHeldAwareTimer, HELD_GRACE_MS, lateText } from '@/app/lib/held-page-timer';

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
type PeerRingingCb = (ringing: boolean) => void;
type RemoteAcceptedCb = () => void;

// ── Konstanten ──────────────────────────────────────────────────────────────

export const RING_TIMEOUT_MS = 30_000;
// 666 — Warte-Deckel des Anrufers, wenn der Angerufene ANGENOMMEN hat, seine
// Leitung aber noch aufbaut (Annehmen am gesperrten/geschlossenen Gerät:
// App-Kaltstart + Reconnect + Signal-Konvergenz). Jedes callaccept-Signal
// startet das Klingelfenster neu, aber höchstens bis zu diesem Deckel ab dem
// ersten Signal — danach läuft das normale Ring-Timeout aus.
export const RING_ACCEPT_MAX_TOTAL_MS = 120_000;
// 454d — Verbindungsaufbau-Watchdog: So lange warten wir nach dem SDP-Austausch
// auf das echte 'connected', bevor der Aufbau als gescheitert gilt. Schützt vor
// einem ewigen Hängen in 'connecting', falls ICE/DTLS nie zustande kommt.
const CONNECT_TIMEOUT_MS = 30_000;
/** 3766 — how long a failed line's statistics may take before the hang-up goes on. */
const PAIRS_READ_MS = 1_000;
// 454d — Reconnect-Frist: Meldet die Medienverbindung 'disconnected', legen wir
// NICHT sofort auf, sondern geben dem ICE-Stack — plus einem ICE-Neustart auf
// Anrufer-Seite — so lange Zeit, sich zu erholen. Verstreicht die Frist ohne
// 'connected', gilt der Anruf als verloren.
const RECONNECT_GRACE_MS = 15_000;
// 538af — Offer-Wiederholung: Eine länger ungenutzte Pair-Room-Verbindung kann ein
// „Zombie" sein (Socket meldet OPEN, ist aber tot — Router-NAT-Timeout, auch im
// selben WLAN). Das erste Offer geht dann ins Leere, sendCallSignal meldet
// trotzdem Erfolg (Relay-send wirft nicht) → die Warteschlange verwirft das Offer
// und der Anruf klingelt nie. Darum sendet der Anrufer das Offer im Klingeln
// periodisch ERNEUT — mit demselben Nonce, sodass der Empfänger ein durchgekommenes
// Doppel über isNewCallSignal verwirft, ein verlorenes erstes aber durch das nächste
// nachkommt (sobald der Heartbeat/ensureFreshConnection die Verbindung geheilt hat).
// 739ad: In den ersten Sekunden dichter (FAST) — der aufwachende Angerufene joint
// den Signaling-Raum irgendwann in dieser Phase, und jede Lücke im Takt geht 1:1
// in die gefühlte „App offen, nichts passiert"-Wartezeit ein (in den Diagnosen
// lagen zwischen Offer-Versand und -Empfang bis zu 8 s, ein Großteil davon Warten
// auf den nächsten 2-s-Tick nach dem Reconnect). Danach der ruhigere Normal-Takt.
const OFFER_RESEND_FAST_MS = 700;
const OFFER_RESEND_FAST_COUNT = 8;
const OFFER_RESEND_INTERVAL_MS = 2_000;

// ── Manager ─────────────────────────────────────────────────────────────────

export class CallManager {
  private state: CallState = 'idle';
  private type: CallType = 'audio';
  private pc: RTCPeerConnection | null = null;
  private media = new MediaStreamManager();
  private remoteStream: MediaStream | null = null;
  private cameraUnavailable = false;
  private ringTimer: (() => void) | null = null;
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
  // 750 — genau EIN flushOutgoing-Lauf zur Zeit. Vorher stieß jede enqueueSignal
  // einen weiteren Lauf an; zwei gleichzeitige Läufe warteten auf DASSELBE
  // Kopf-Signal, sendeten es doppelt und shifteten danach ZWEI Elemente — das
  // zweite (z.B. ein ICE-Kandidat) ging ungesendet verloren.
  private flushing = false;
  // 538af — der ausgehende Offer (Anrufer), für die periodische Wiederholung im
  // Klingeln. Dieselbe Objekt-Referenz behält ihren beim ersten Senden gesetzten
  // Nonce, sodass jede Wiederholung als Doppelgänger desselben Offers erkennbar ist.
  private offerSignal: CallSignal | null = null;
  // 3426p — the callee's 'ringing' came back: the offer arrived, the periodic
  // resend stops (see handleSignal). Set per attempt in startCall.
  private offerArrived = false;
  // 750 — SDP des zuletzt angenommenen Remote-Offers (Angerufener). Erkennt
  // Doppelgänger des Anrufer-Offers (538af-Wiederholung alle 2 s, Relay-Doppel-
  // zustellung), die an der Nonce-Dedup des Transports (isNewCallSignal,
  // in-memory) vorbeikommen — etwa direkt nach App-Kaltstart oder auf Pfaden
  // ohne Nonce. Ohne diese Erkennung beantwortete der Busy-Zweig in handleOffer
  // das Doppel mit einem Hangup und schoss damit den EIGENEN klingelnden Anruf
  // beim Anrufer ab (ringing → ended, obwohl der Angerufene noch klingelt).
  private remoteOfferSdp: string | null = null;
  // Der Angerufene steht schon auf 'incoming' — und zeigt damit den Annehmen-Knopf —,
  // bevor seine RTCPeerConnection existiert: handleOffer baut sie erst nach
  // `await buildIceServers()`, das die TURN-Zugangsdaten übers Netz holt. Dieses
  // Versprechen wird eingelöst, sobald der Aufbau durch ist (geglückt ODER
  // gescheitert); acceptCall wartet darauf. Ohne das lief ein Annehmen in dieser
  // Lücke in den PC-Guard von acceptCall und verpuffte still: der Anruf verband
  // nie, der Anrufer klingelte weiter. Getroffen hat es vor allem Sperrbildschirm
  // und Auto-Annehmen, die sofort auf den Zustandswechsel reagieren.
  private pcReady: Promise<void> | null = null;
  private resolvePcReady: (() => void) | null = null;
  // Anruf-Schnellstart — im Klingeln getrickelte EIGENE ICE-Kandidaten (Anrufer).
  // Der Notweg-Relay puffert nichts: Joint der Angerufene den Signaling-Room erst
  // nach dem Kaltstart, sind früher relayte Kandidaten verpufft. Sie werden darum
  // mit dem Offer wiederholt (feste Nonces → Empfänger-Dedup verwirft Doppel).
  private ringingIce: CallSignal[] = [];
  private resendTimer: ReturnType<typeof setTimeout> | null = null;
  private localDeviceId: string | null = null;
  private peerDeviceId: string | null = null;
  // 454d — Watchdog für den Verbindungsaufbau ('connecting' → 'active') und die
  // Reconnect-Frist bei 'disconnected'. Beide laufen nie gleichzeitig: der
  // Connect-Watchdog vor dem ersten 'connected', die Reconnect-Frist erst danach.
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  // 2958kl — when the media path last dropped ('disconnected', cleared on
  // recovery). A call that ends by the reconnect grace (the peer's hangup never
  // arrived) ended for the person at this moment, not 15 s later; cleanup keeps
  // it as `lastMediaLostAt` so the call log can stop the duration there.
  private mediaLostAt: number | null = null;
  private lastMediaLostAt: number | null = null;
  // 454d — true, wenn wir den Anruf gestartet haben (Anrufer). Nur der Anrufer
  // stößt bei einem Verbindungsabbruch den ICE-Neustart an — so kann es keine
  // gleichzeitigen Neustarts beider Seiten (Glare) geben.
  private isCaller = false;
  // 666 — Zeitpunkt des ERSTEN callaccept-Signals des Angerufenen. Ab da wird
  // das Klingelfenster bei jedem weiteren Signal neu gestartet (der Angerufene
  // wiederholt es, solange er auf sein Offer wartet), aber höchstens bis
  // RING_ACCEPT_MAX_TOTAL_MS nach dem ersten Signal — gefälschte/wiederholte
  // Signale können das Klingeln also nicht endlos strecken.
  private remoteAcceptedAt: number | null = null;
  // 2943 — setup generation. Bumped by cleanup() and the glare takeover;
  // startCall/acceptCall capture it and stop after any await once it moved.
  private gen = 0;
  // 3766 — this call's ICE candidates by type, logged once at cleanup.
  private iceTally = newIceTally();
  private stateChangeCb: StateChangeCb | null = null;
  private streamsChangeCb: StreamsChangeCb | null = null;
  private errorCb: ErrorCb | null = null;
  private peerRingingCb: PeerRingingCb | null = null;
  private remoteAcceptedCb: RemoteAcceptedCb | null = null;
  // 3426aa — caller: the callee's 'accepted' came (the person pressed Accept).
  private remoteAccepted = false;
  // Caller only: does the callee's device really ring yet? Armed when the offer
  // goes out, opened by the callee's 'ringing' signal (or a callaccept — it rang
  // before that), or by the fallback for older callees (call-ring-confirm.ts).
  private ringConfirm = new RingConfirmGate((ringing, reason) => {
    if (reason) logCallDiag('Klingeln bestätigt', reason === 'peer' ? 'Angerufener meldet Klingeln' : 'keine Meldung — Rückfall');
    this.peerRingingCb?.(ringing);
  });

  // ── Callbacks registrieren ──────────────────────────────────────────────

  onStateChange(cb: StateChangeCb) { this.stateChangeCb = cb; }
  onStreamsChange(cb: StreamsChangeCb) { this.streamsChangeCb = cb; }
  onError(cb: ErrorCb) { this.errorCb = cb; }
  onPeerRingingChange(cb: PeerRingingCb) { this.peerRingingCb = cb; }
  /** 3426aa: the callee's person pressed Accept — before its line stands. */
  onRemoteAccepted(cb: RemoteAcceptedCb) { this.remoteAcceptedCb = cb; }

  /** Arego-IDs fuer Glare-Resolution setzen (niedrigere ID = Caller gewinnt). */
  setDeviceIds(localId: string, peerId: string) {
    this.localDeviceId = localId;
    this.peerDeviceId = peerId;
  }

  // ── Getter ──────────────────────────────────────────────────────────────

  getState(): CallState { return this.state; }
  getCallType(): CallType { return this.type; }
  /** 2958kl — when the media of the call that ended last had dropped (null: it ran to the end). */
  getLastMediaLostAt(): number | null { return this.lastMediaLostAt; }
  getLocalStream(): MediaStream | null { return this.media.getStream(); }
  getRemoteStream(): MediaStream | null { return this.remoteStream; }
  isCameraUnavailable(): boolean { return this.cameraUnavailable; }
  /** Caller: the callee's device confirmed it rings (or the fallback passed). */
  isPeerRinging(): boolean { return this.ringConfirm.isConfirmed(); }

  // ── State-Machine ─────────────────────────────────────────────────────

  private setState(s: CallState) {
    if (this.state === s) return;
    console.log(`[CallManager] ${this.state} → ${s}`);
    logCallDiag('state', `${this.state} → ${s} (${this.type})`);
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

  /**
   * 568 — Echo-Pre-Arm. Schaltet die native Ton-Route der Android-Hülle schon VOR dem
   * getUserMedia in den Telefonat-Modus (MODE_IN_COMMUNICATION, Ohr-Hörer), damit die
   * Hardware-Echo-Cancellation den Mikrofon-Aufnahme-Pfad von Anfang an bindet. Vorher
   * setzte erst CallOverlay den Modus beim Übergang auf 'active' — also NACH der Aufnahme;
   * der Filter griff zu spät und der Nutzer hörte sich selbst (nur am Handy, das als
   * einziges nativ umschaltet). CallOverlay verfeinert später auf die echte Hörer/
   * Lautsprecher-Wahl, cleanup() gibt die Route wieder frei. No-Op auf Web/Desktop
   * (nativeSetCallAudioMode prüft die Hülle selbst).
   */
  private preArmCallAudio(): void {
    nativeSetCallAudioMode(true, false);
  }

  // ── Ausgehender Anruf ─────────────────────────────────────────────────

  /**
   * Anruf starten (Caller-Seite).
   * @param type         'audio' oder 'video'
   * @param send         Funktion zum Senden von CallSignal ueber DataChannel
   * @param preAcquired  739ae: bereits angeforderter lokaler Stream (Multi-Device-
   *                     Fan-out — der Orchestrator fordert das Mikrofon EINMAL an
   *                     und verteilt Klone, statt dass 2-3 Ziel-Manager parallel
   *                     getUserMedia rufen). Der Manager übernimmt den Stream als
   *                     seinen eigenen (Cleanup stoppt ihn wie gewohnt).
   */
  async startCall(type: CallType, send: SendSignalFn, preAcquired?: { stream: MediaStream; cameraUnavailable: boolean }): Promise<void> {
    if (this.state !== 'idle') {
      console.warn('[CallManager] startCall ignoriert — State:', this.state);
      // 739ae: Einen mitgegebenen geteilten Stream nicht verwaisen lassen — sonst
      // hielte der nie übernommene Klon Mikrofon/Kamera dauerhaft offen.
      preAcquired?.stream.getTracks().forEach((t) => t.stop());
      return;
    }

    this.sendSignal = send;
    this.type = type;
    this.isCaller = true; // 454d — nur der Anrufer macht den ICE-Neustart
    this.cameraUnavailable = false;
    logCallDiag('startCall (Anrufer)', `type=${type}`);
    this.setState('ringing');
    // 2943 — setup token: hangup/reject/timeout (cleanup) or a glare takeover
    // while an await below is pending makes this run stale; it must then stop
    // without creating a PC or sending an offer.
    const myGen = this.gen;
    const cancelled = () => this.gen !== myGen;

    try {
      // 568 — Echo-Pre-Arm: native Ton-Route VOR getUserMedia in den Telefonat-Modus
      // schalten, damit die Hardware-Echo-Cancellation den Mikrofon-Pfad ab der Aufnahme
      // bindet (s. preArmCallAudio).
      this.preArmCallAudio();

      // 1. Media anfordern (bzw. den vom Orchestrator geteilten Stream übernehmen)
      let stream: MediaStream;
      let cameraUnavailable: boolean;
      if (preAcquired) {
        this.media.adopt(preAcquired.stream);
        stream = preAcquired.stream;
        cameraUnavailable = preAcquired.cameraUnavailable;
      } else {
        logCallDiag('getUserMedia anfordern (Anrufer)');
        ({ stream, cameraUnavailable } = await this.media.acquire(type));
        logCallDiag('getUserMedia erhalten (Anrufer)', `tracks=${stream.getTracks().map((t) => t.kind).join('+') || 'keine'} camUnavail=${cameraUnavailable}`);
      }
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', 'aufgelegt während getUserMedia');
        return;
      }
      this.cameraUnavailable = cameraUnavailable;

      // 2. RTCPeerConnection erstellen (separater PC fuer Media)
      const iceServers = await buildIceServers();
      // cleanup() already stopped the adopted/acquired stream; nothing else to release.
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', 'aufgelegt während TURN-Abruf');
        return;
      }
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
      // cleanup() closed this pc; never enqueue an offer for a dead call.
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', 'aufgelegt während Offer-Erstellung');
        return;
      }
      console.log('[CallManager] Offer erstellt — SDP:', offer.sdp?.length, 'chars');
      logCallDiag('Offer erstellt+gesendet', `sdp=${offer.sdp?.length}B`);
      // 538af — Offer als feste Referenz halten und periodisch wiederholen (s.u.),
      // damit ein über einen Zombie-Socket verlorenes erstes Offer nachkommt.
      this.offerSignal = { _t: 'call', action: 'offer', callType: type, sdp: offer.sdp };
      this.offerArrived = false;
      this.enqueueSignal(this.offerSignal);
      this.startOfferResend();
      // Wait for the callee's 'ringing' signal before the UI says „Es klingelt …".
      this.ringConfirm.arm();

      // 5. Ring-Timeout starten
      this.startRingTimeout();

      this.emitStreams();
    } catch (err) {
      // 2943 — a cancelled run (incl. MediaAcquireCancelledError) is not an error:
      // the call was already torn down; no "could not start" and no second cleanup.
      if (cancelled()) {
        logCallDiag('startCall abgebrochen', String(err));
        return;
      }
      console.error('[CallManager] startCall FEHLER:', err);
      logCallDiag('FEHLER startCall', String(err));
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
    // ICE trickelt in Mengen — nicht jeden einzelnen protokollieren (Rauschen).
    if (signal.action !== 'ice') {
      logCallDiag('Signal empfangen', `${signal.action} type=${signal.callType ?? '?'} state=${this.state}`);
    }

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
      case 'ringing':
        // Only our own outgoing attempt can be confirmed; a stray signal in any
        // other state (callee side, after the call) changes nothing.
        if (this.state === 'ringing' && this.isCaller) {
          this.ringConfirm.confirm();
          this.offerArrived = true;
          // 3426p: it rings over there, so the offer (and the candidates resent
          // with it) arrived — stop re-sending. Every resend is sealed again
          // through the one Signal session per peer, whose lock runs encrypt and
          // decrypt one after the other on both devices; the pile held the
          // callee's answer back 6–12 s, the caller kept „Es klingelt …" after
          // the accept. A callee waking from a closed app still pulls the offer
          // with its callaccept signal (noteRemoteAcceptPending).
          this.clearOfferResend();
        }
        break;
      case 'accepted':
        if (this.state === 'ringing' && this.isCaller) this.onRemoteAccept();
        break;
    }
  }

  private async handleOffer(signal: CallSignal): Promise<void> {
    // 750 — Doppelgänger eines bereits angenommenen Offers (identisches SDP):
    // die 538af-Wiederholung des Anrufers oder eine Relay-Doppelzustellung, die
    // an der Nonce-Dedup vorbeikam. Still verwerfen — NIE mit Busy-Hangup
    // beantworten (das beendet den eigenen Anruf beim Anrufer, während der
    // Angerufene noch klingelt) und NIE als Renegotiation anwenden (deren
    // setLocalDescription(answer) kippte den signalingState mitten im laufenden
    // acceptCall auf 'stable', dessen eigenes createAnswer dann würfe).
    if (this.remoteOfferSdp !== null && signal.sdp === this.remoteOfferSdp) {
      console.log('[CallManager] Offer-Doppelgänger (identisches SDP) — verworfen');
      return;
    }

    // 454d — Renegotiation (Antwort auf einen ICE-Neustart nach Netzwechsel):
    // Läuft bereits ein Anruf mit bestehendem PC, ist dieser Offer KEIN neuer
    // Anruf, sondern ein erneuter SDP-Austausch zur Wiederherstellung der
    // Medienverbindung. Nur Remote-Description aktualisieren und mit einer Answer
    // antworten — kein Klingeln, kein State-Wechsel, kein Busy-Hangup.
    if (this.pc && (this.state === 'active' || this.state === 'connecting')) {
      try {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp! });
        tallyRemoteSdp(this.iceTally, signal.sdp);
        this.remoteOfferSdp = signal.sdp ?? null; // 750 — Doppel dieses Offers künftig verwerfen
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        console.log('[CallManager] Renegotiation — Answer auf ICE-Neustart-Offer');
        this.enqueueSignal({ _t: 'call', action: 'answer', callType: this.type, sdp: answer.sdp });
      } catch (err) {
        console.warn('[CallManager] Renegotiation (Offer) fehlgeschlagen:', err);
      }
      return;
    }

    // 2958 — an ICE-restart offer belongs to a call that is already running.
    // Without one here (our side has ended it, e.g. its connection failed) it is
    // NOT a new call: before, it fell through to 'incoming' and rang again for a
    // call the user had long accepted, while the caller still showed its timer.
    // Tell the caller the call is over instead, and change nothing here.
    if (signal.restart) {
      console.log('[CallManager] ICE-Neustart-Offer ohne laufenden Anruf — Auflegen gemeldet, State:', this.state);
      logCallDiag('ICE-Neustart-Offer ohne laufenden Anruf', `state=${this.state} → hangup an Anrufer`);
      this.sendSignal?.({ _t: 'call', action: 'hangup', callType: signal.callType });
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
      this.clearOfferResend(); // 538af — eigener Offer entfällt, keine Wiederholung
      this.ringConfirm.reset(); // our own attempt is gone — nothing left to confirm
      this.ringingIce = [];
      this.clearOutgoing();
      this.gen++; // 2943 — our own startCall may still be awaiting; make it stale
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

    // 750 — sofort (vor jedem await) merken: ab jetzt ist jede identische
    // Wiederholung dieses Offers ein Doppelgänger. Schließt auch das Fenster,
    // in dem buildIceServers() unten noch lädt und der PC deshalb fehlt.
    this.remoteOfferSdp = signal.sdp ?? null;
    this.type = signal.callType;
    this.isCaller = false; // 454d — wir nehmen entgegen, sind also Angerufener
    this.pendingIceCandidates = [];
    // Bereitschafts-Versprechen VOR dem Zustandswechsel anlegen: ab 'incoming'
    // zeigt die Oberfläche den Annehmen-Knopf, ab da muss ein Tastendruck auf
    // genau dieses Versprechen warten können (s. pcReady, acceptCall).
    this.pcReady = new Promise<void>((res) => { this.resolvePcReady = res; });
    this.setState('incoming');
    // The call window now rings on this device — tell the caller, so its
    // „Es klingelt …" stands only when it really rings here. Queued like the
    // other call signals (sent as soon as the sealed line takes it).
    this.enqueueSignal({ _t: 'call', action: 'ringing', callType: this.type });
    // Ausweis dieses Aufbaus: alles unten gehört zu GENAU diesem Offer. Räumt der
    // Anruf zwischendurch ab und startet ein neues Offer einen neuen Aufbau, legt
    // handleOffer ein frisches pcReady an — daran (und nur daran) erkennt ein noch
    // laufender alter Aufbau nach seinem await, dass er nicht mehr zuständig ist.
    // Der Zustand allein reicht dafür nicht: er steht dann wieder auf 'incoming'.
    const myPcReady = this.pcReady;

    // 30s Klingel-Frist SOFORT starten — nicht erst nach dem Aufbau: der
    // TURN-Abruf unten hat kein eigenes Zeitlimit; hängt er, klingelte es sonst
    // fristlos weiter. Die Frist begrenzt zugleich, wie lange ein wartendes
    // acceptCall hängen kann (cleanup löst das Versprechen ein).
    this.startRingTimeout();

    try {
      // PC erstellen und Offer setzen — Media erst bei acceptCall()
      const iceServers = await buildIceServers();
      // Der TURN-Abruf oben geht übers Netz — in dieser Wartezeit kann der Anruf
      // längst abgeräumt sein (Gegenseite legt auf, Ablehnen, destroy(), oder die
      // Klingel-Frist läuft ab, die seit dem pcReady-Fix schon VOR diesem await
      // startet). cleanup() ist dann durch und kennt die erst JETZT entstehende
      // Verbindung nicht mehr: sie bliebe für immer offen und hielte eine TURN-
      // Allokation auf unserem coturn (Relay-Bereich: nur ~100 Sitzungen), und ihr
      // späteres 'failed' riefe cleanup() auf einem idlen Manager → ended→idle-
      // Flackern durch die Oberfläche. Ab `this.pc = pc` unten räumt cleanup()
      // selbst auf — nur dieses Fenster davor ist ungedeckt.
      // Zustand über getState(): `this.state` verengt der Compiler ab der Weiche
      // oben auf 'idle' (die Zuweisung in setState() sieht er nicht).
      // Zusätzlich der pcReady-Ausweis (s. myPcReady): kam nach dem Abräumen schon
      // ein NEUES Offer, steht der Zustand wieder auf 'incoming' und der Zustand
      // allein ließe diesen toten Aufbau durch — er würde dem neuen seine Verbindung
      // unterschieben und dessen eigene verwaisen lassen.
      const stateNow = this.getState();
      if (stateNow !== 'incoming' || this.pcReady !== myPcReady) {
        logCallDiag('Offer-Aufbau abgebrochen', `nicht mehr zuständig (state=${stateNow})`);
        return;
      }
      const pc = new RTCPeerConnection({ iceServers });
      this.pc = pc;
      this.setupPcCallbacks(pc);
      await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp! });
      tallyRemoteSdp(this.iceTally, signal.sdp);
      console.log('[CallManager] Offer gesetzt — signalingState:', pc.signalingState);

      // 538: vor dem Offer getrickelte Kandidaten jetzt nachschieben.
      await this.flushPendingIce();
    } catch (err) {
      console.error('[CallManager] Offer verarbeiten FEHLER:', err);
      this.cleanup();
    } finally {
      // In JEDEM Fall einlösen, auch wenn der Aufbau scheiterte: ein wartendes
      // acceptCall darf nicht hängen bleiben. Es prüft danach selbst, ob Zustand
      // und PC noch stimmen.
      // Aber nur das EIGENE Versprechen (s. myPcReady): gehört das aktuelle einem
      // neueren Offer, würde dieser tote Lauf dessen Bereitschaft fälschlich melden
      // — ein wartendes acceptCall liefe zu früh los, fände noch keine Verbindung
      // und verschluckte den Tastendruck. Das eigene Versprechen hat in dem Fall
      // längst cleanup() eingelöst.
      if (this.pcReady === myPcReady) this.releasePcReady();
    }
  }

  /**
   * Eingehenden Anruf annehmen (Callee-Seite).
   * Fordert Media an, erstellt SDP Answer.
   */
  async acceptCall(): Promise<void> {
    // Annehmen kann eintreffen, BEVOR handleOffer den PC fertig hat: der Zustand
    // 'incoming' (und damit der Annehmen-Knopf) steht früher als die fertige
    // Verbindung (s. pcReady). Auf den Aufbau warten, statt den Tastendruck in
    // den Guard unten laufen zu lassen — der verschluckte ihn still, und der
    // Anruf verband nie. Das Warten ist durch die Klingel-Frist begrenzt: läuft
    // sie ab oder legt die Gegenseite auf, löst cleanup das Versprechen ein und
    // der Guard unten greift dann regulär.
    if (this.state === 'incoming' && !this.pc && this.pcReady) {
      logCallDiag('acceptCall wartet auf Verbindungsaufbau', 'PC noch nicht bereit');
      await this.pcReady;
    }

    if (this.state !== 'incoming' || !this.pc) {
      console.warn('[CallManager] acceptCall ignoriert — State:', this.state, 'PC:', !!this.pc);
      logCallDiag('acceptCall IGNORIERT', `state=${this.state} pc=${!!this.pc}`);
      return;
    }

    this.clearRingTimeout();
    logCallDiag('acceptCall (Annehmen → verbinden)', `type=${this.type}`);
    this.setState('connecting');
    // 3426aa: tell the caller now, not with the answer — opening the camera
    // took the emulators 10–20 s, and the caller kept „Es klingelt …" all
    // along (a hang-up there logged „Keine Antwort"). First in the queue.
    this.enqueueSignal({ _t: 'call', action: 'accepted', callType: this.type });
    this.cameraUnavailable = false;
    // 2943 — the caller can hang up while getUserMedia is pending; cleanup() then
    // nulls the PC. Hold this call's PC and token; stop quietly if overtaken.
    const pc = this.pc;
    const myGen = this.gen;
    const cancelled = () => this.gen !== myGen;

    try {
      // 568 — Echo-Pre-Arm (Angerufener): native Ton-Route VOR getUserMedia in den
      // Telefonat-Modus schalten (s. preArmCallAudio). Genau hier saß das gemeldete Echo:
      // der Angerufene nimmt an, getUserMedia lief aber im Normal-Modus → keine Hardware-
      // Echo-Cancellation, er hörte sich selbst.
      this.preArmCallAudio();

      // 1. Media anfordern
      logCallDiag('getUserMedia anfordern (Angerufener)');
      const { stream, cameraUnavailable } = await this.media.acquire(this.type);
      if (cancelled()) {
        logCallDiag('acceptCall abgebrochen', 'aufgelegt während getUserMedia');
        return;
      }
      this.cameraUnavailable = cameraUnavailable;
      logCallDiag('getUserMedia erhalten (Angerufener)', `tracks=${stream.getTracks().map((t) => t.kind).join('+') || 'keine'} camUnavail=${cameraUnavailable}`);

      // 2. Lokale Tracks dem PC hinzufuegen
      stream.getTracks().forEach((t) => {
        pc.addTrack(t, stream);
        console.log('[CallManager] addTrack (Callee):', t.kind, t.label);
      });

      // 3. SDP Answer erstellen und senden
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (cancelled()) {
        logCallDiag('acceptCall abgebrochen', 'aufgelegt während Answer-Erstellung');
        return;
      }
      console.log('[CallManager] Answer erstellt — SDP:', answer.sdp?.length, 'chars');
      logCallDiag('Answer erstellt+gesendet', `sdp=${answer.sdp?.length}B`);
      this.enqueueSignal({ _t: 'call', action: 'answer', callType: this.type, sdp: answer.sdp });

      // 454d (Befund 2): NICHT sofort 'active' — die Medienverbindung steht erst
      // nach ICE/DTLS. Im 'connecting' bleiben (aus dem setState oben); das echte
      // Verbindungs-Ereignis stuft in onMediaConnected auf 'active'. Watchdog
      // beendet einen ewig hängenden Aufbau.
      this.startConnectTimeout();
      this.emitStreams();
    } catch (err) {
      // 2943 — overtaken by hangup/cleanup: not an accept failure.
      if (cancelled()) {
        logCallDiag('acceptCall abgebrochen', String(err));
        return;
      }
      console.error('[CallManager] acceptCall FEHLER:', err);
      logCallDiag('FEHLER acceptCall (Mikro/Media?)', String(err));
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
      this.clearOfferResend(); // 538af — Antwort da, keine Offer-Wiederholung mehr
      try {
        console.log('[CallManager] Answer empfangen — SDP:', signal.sdp?.length, 'chars');
        await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp! });
        tallyRemoteSdp(this.iceTally, signal.sdp);
        // 538: vor der Answer getrickelte Kandidaten der Gegenseite nachschieben.
        await this.flushPendingIce();
        this.setState('connecting');
        this.startConnectTimeout();
        // 3425bh: the media line can come up WHILE the two awaits above run
        // (fast line: the queued candidates connect at once). Its 'connected'
        // event then found the call still 'ringing' and was lost, and the
        // connect timeout hung up a working call (measured in
        // call-2ctx-e2e: connected, then ringing → connecting, then timeout).
        const pcNow = this.pc;
        if (pcNow && (pcNow.connectionState === 'connected'
          || pcNow.iceConnectionState === 'connected' || pcNow.iceConnectionState === 'completed')) {
          this.onMediaConnected();
        }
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
        tallyRemoteSdp(this.iceTally, signal.sdp);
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
    if (signal.candidate.candidate && tallyCandidate(this.iceTally.remote, signal.candidate.candidate)) this.iceTally.mdns++;

    // 538: Puffern, solange die Remote-Description noch fehlt — nicht nur wenn der
    // PC ganz fehlt. Auf der Anrufer-Seite existiert der PC schon (Offer gesendet),
    // aber die Remote-Description steht erst mit der Answer; die davor getrickelten
    // ICE-Kandidaten der Gegenseite würden sonst werfen und verloren gehen. Cross-
    // Netz sind genau das die TURN-Relay-Kandidaten, ohne die kein Pfad zustande
    // kommt → Anruf hängt im Aufbau.
    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingIceCandidates.push(signal.candidate);
      return;
    }

    try {
      await this.pc.addIceCandidate(signal.candidate);
    } catch (err) {
      console.warn('[CallManager] ICE Candidate Fehler:', err);
    }
  }

  /** 538: Gepufferte ICE-Kandidaten nachschieben, sobald die Remote-Description
   *  steht (Offer- wie Answer-Seite). */
  private async flushPendingIce(): Promise<void> {
    if (!this.pc || !this.pendingIceCandidates.length) return;
    const queued = this.pendingIceCandidates;
    this.pendingIceCandidates = [];
    for (const candidate of queued) {
      try { await this.pc.addIceCandidate(candidate); } catch (err) {
        console.warn('[CallManager] ICE Candidate Fehler (flush):', err);
      }
    }
  }

  private handleHangup(): void {
    // 750 — streunendes/doppeltes Hangup ohne laufenden Anruf (z.B. Busy-Antwort
    // auf ein Offer-Doppel, Relay-Doppelzustellung): nichts zu beenden. Ohne
    // Guard flackerte cleanup() hier ended→idle durch alle UI-Callbacks.
    if (this.state === 'idle') return;
    console.log('[CallManager] Hangup empfangen');
    logCallDiag('Hangup von Gegenseite empfangen');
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
    // 3483: the decline says so — the caller shows „Anruf abgelehnt“ (call-decline.ts).
    this.sendSignal?.({ _t: 'call', action: 'hangup', callType: this.type, reason: 'rejected' });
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
    if (this.flushing || !this.sendSignal) return;
    this.flushing = true;
    try {
      while (this.outgoing.length > 0) {
        const ok = await this.sendSignal(this.outgoing[0]);
        if (!ok) break; // Kanal/Verschluesselung noch nicht bereit → drin lassen
        this.outgoing.shift();
      }
    } finally {
      this.flushing = false;
    }
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    // Solange der Anruf lebt und noch etwas aussteht: gleich nochmal versuchen.
    // Fängt auch ein Signal, das exakt zwischen Schleifen-Ende und Guard-Freigabe
    // eingereiht wurde (dessen eigener Flush-Anstoß prallte am Guard ab).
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

  // ── 538af: Offer-Wiederholung (Anrufer) ───────────────────────────────────

  /**
   * Solange der Anruf klingelt, das Offer periodisch erneut senden — mit DERSELBEN
   * Objekt-Referenz (und damit demselben Nonce). Ein über einen Zombie-Socket
   * verlorenes erstes Offer kommt so nach, sobald die Verbindung wieder lebt; ein
   * durchgekommenes Doppel verwirft der Empfänger über isNewCallSignal. Re-eingereiht
   * wird nur, wenn das Offer nicht ohnehin noch in der Warteschlange wartet (kein
   * Stapeln); ICE-Kandidaten in der Schlange blockieren die Wiederholung nicht.
   * 739ad: Schnellstart-Takt (die ersten OFFER_RESEND_FAST_COUNT Wiederholungen alle
   * OFFER_RESEND_FAST_MS), danach Normal-Takt — selbstplanend statt setInterval.
   */
  private startOfferResend(): void {
    this.clearOfferResend();
    let tick = 0;
    const schedule = () => {
      const delay = tick < OFFER_RESEND_FAST_COUNT ? OFFER_RESEND_FAST_MS : OFFER_RESEND_INTERVAL_MS;
      this.resendTimer = setTimeout(() => {
        this.resendTimer = null;
        if (this.state !== 'ringing' || !this.offerSignal || this.offerArrived) return;
        tick++;
        this.resendOfferNow();
        schedule();
      }, delay);
    };
    schedule();
  }

  /**
   * Offer + Klingel-Phase-Kandidaten sofort erneut einreihen (Dedup über die
   * Warteschlange; feste Nonces → der Empfänger verwirft Doppel). Von der
   * periodischen Wiederholung UND vom „ich komme"-Signal (739ad) genutzt.
   */
  private resendOfferNow(): void {
    if (this.state !== 'ringing' || !this.offerSignal) return;
    if (!this.outgoing.includes(this.offerSignal)) this.enqueueSignal(this.offerSignal);
    // Anruf-Schnellstart: die im Klingeln getrickelten Kandidaten mitwiederholen —
    // ein erst später joinender Angerufener bekäme sonst nie die Anrufer-Kandidaten
    // (der Relay puffert nichts). Feste Nonces → Doppel verwirft der Empfänger.
    for (const ice of this.ringingIce) {
      if (!this.outgoing.includes(ice)) this.enqueueSignal(ice);
    }
  }

  private clearOfferResend(): void {
    if (this.resendTimer) { clearTimeout(this.resendTimer); this.resendTimer = null; }
  }

  // ── Ring-Timeout ──────────────────────────────────────────────────────

  private startRingTimeout(): void {
    this.clearRingTimeout();
    // 3789: a page the system held fires this in the same breath as the
    // callee's decline that queued meanwhile — the decline goes first.
    this.ringTimer = armHeldAwareTimer(RING_TIMEOUT_MS, (lateMs) => {
      this.ringTimer = null;
      if (this.state === 'ringing' || this.state === 'incoming') {
        console.log('[CallManager] Ring-Timeout (30s) — Anruf beenden');
        logCallDiag(`Ring-Timeout (30s, nicht angenommen${lateText(lateMs)}) — beenden`);
        this.sendSignal?.({ _t: 'call', action: 'hangup', callType: this.type });
        this.cleanup();
      }
    }, (lateMs) => {
      logCallDiag(`Ring-Timeout kam ${Math.round(lateMs / 1000)} s zu spät — ${HELD_GRACE_MS / 1000} s Nachfrist`);
    });
  }

  private clearRingTimeout(): void {
    if (this.ringTimer) {
      this.ringTimer();
      this.ringTimer = null;
    }
  }

  /**
   * 666 — Der Angerufene meldet per Server-Signal (callaccept, P2P-unabhängig):
   * „Ich habe ANGENOMMEN, meine Leitung steht gleich." Das passiert beim Annehmen
   * am gesperrten/geschlossenen Gerät: App-Kaltstart + Reconnect + Signal-
   * Konvergenz brauchen zusammen oft deutlich mehr als das 30-s-Klingelfenster.
   * Der Anrufer WARTET deshalb, solange der Angerufene „ich komme" meldet: jedes
   * Signal startet den Ring-Timeout neu (der Angerufene wiederholt es, bis sein
   * Offer da ist), gedeckelt auf RING_ACCEPT_MAX_TOTAL_MS ab dem ersten Signal.
   * Die Offer-Wiederholung (538af) läuft im 'ringing' ohnehin weiter und trägt
   * das Offer durch, sobald die Leitung des Angerufenen steht.
   */
  noteRemoteAcceptPending(): void {
    if (this.state !== 'ringing') return;
    // 3426aa: the in-call 'accepted' already did all of it, and the callee
    // holds the offer — no repeat.
    if (this.remoteAccepted) return;
    // Accepted means it rang over there — no reason to keep the connecting screen.
    this.ringConfirm.confirm();
    const now = Date.now();
    if (this.remoteAcceptedAt === null) this.remoteAcceptedAt = now;
    if (now - this.remoteAcceptedAt > RING_ACCEPT_MAX_TOTAL_MS) {
      logCallDiag('Angenommen-Signal (Server) — Warte-Deckel erreicht, keine weitere Verlängerung');
      return;
    }
    logCallDiag('Angenommen-Signal (Server) — Klingelfenster verlängert', 'Angerufener baut Leitung auf');
    this.startRingTimeout();
    // 739ad: Der Angerufene meldet „ich bin wach, Leitung steht gleich" — das
    // Offer SOFORT erneut auf die Reise schicken, statt auf den nächsten
    // Wiederholungs-Tick zu warten. Jede eingesparte Tick-Lücke verkürzt 1:1
    // die „App offen, nichts passiert"-Wartezeit des Angerufenen.
    this.resendOfferNow();
  }

  // ── RTCPeerConnection Callbacks ───────────────────────────────────────

  private setupPcCallbacks(pc: RTCPeerConnection): void {
    // Remote-Tracks empfangen
    this.remoteStream = new MediaStream();
    pc.ontrack = ({ track }) => {
      console.log('[CallManager] ontrack — Remote:', track.kind, 'enabled:', track.enabled);
      // Wichtigstes Diagnose-Signal für „ich höre den anderen nicht": kommt der
      // Remote-Audio-Track überhaupt an? Fehlt diese Zeile, fließt kein fremder Ton.
      logCallDiag('ontrack (Ton/Bild der Gegenseite kommt an)', `${track.kind} enabled=${track.enabled} state=${track.readyState}`);
      this.remoteStream!.addTrack(track);
      // Neuen Stream erzeugen damit React re-rendert
      this.remoteStream = new MediaStream(this.remoteStream!.getTracks());
      this.emitStreams();
    };

    // ICE Candidates ueber DataChannel senden
    let localCandidateCount = 0;
    try {
      this.iceTally.turn = (pc.getConfiguration().iceServers ?? []).some((s) => !!s.credential);
    } catch { /* an engine without getConfiguration */ }
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        if (candidate.candidate) tallyCandidate(this.iceTally.local, candidate.candidate);
        console.log('[CallManager] ICE Candidate senden:', candidate.type, candidate.protocol);
        // Nur die ersten paar Kandidaten protokollieren (darunter typ. host/srflx/
        // relay — relay = TURN-Bote, entscheidend für Cross-Netz/Mobilfunk); sonst
        // flutet ICE den Mitschnitt.
        if (localCandidateCount < 4) {
          logCallDiag('ICE-Kandidat (lokal)', `${candidate.type} ${candidate.protocol}`);
        }
        localCandidateCount++;
        const iceSignal: CallSignal = {
          _t: 'call',
          action: 'ice',
          callType: this.type,
          candidate: candidate.toJSON(),
        };
        // Anruf-Schnellstart: Kandidaten aus der Klingel-Phase fürs Offer-Resend
        // vormerken (nur der Anrufer klingelt — der Angerufene ist nie 'ringing').
        if (this.state === 'ringing') this.ringingIce.push(iceSignal);
        this.enqueueSignal(iceSignal);
      }
    };

    // Verbindungsstatus ueberwachen. connectionState ist der maßgebliche Layer
    // für Auf-/Abbau (wie p2p-manager.ts); iceConnectionState dient zusätzlich
    // als plattform-robustes 'verbunden'-Signal.
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      console.log('[CallManager] PC connectionState:', s);
      logCallDiag('Verbindung (connectionState)', s);
      if (s === 'connected') {
        this.onMediaConnected();
      } else if (s === 'failed' && this.state === 'connecting') {
        // 3766h: during setup 'failed' is not final. The Linux app's libnice
        // (GStreamer) said failed 7 s after its answer — its first checks had
        // run dry — and stood completed 12 s later, long after this hang-up
        // had ended the call. The connect watchdog decides instead (30 s from
        // the answer), and a line that comes up after all goes on.
        logCallDiag('Verbindung failed im Aufbau — Watchdog entscheidet');
        void this.logPairs(pc);
        if (!this.connectTimer) this.startConnectTimeout();
      } else if (s === 'failed') {
        // 454d (Befund 1): 'failed' ist endgültig — beenden.
        console.log('[CallManager] Verbindung endgültig fehlgeschlagen — beenden');
        // 2958 — end it on BOTH sides: tell the peer (hangup) instead of only
        // cleaning up here; otherwise its call screen keeps running and its
        // ICE restart arrives at a side without a call.
        // 3766 — the pairs first (the closed connection has no statistics
        // left), at most PAIRS_READ_MS; the hang-up follows either way.
        void this.logPairs(pc).finally(() => { if (this.pc === pc) this.hangup(); });
      } else if (s === 'disconnected') {
        // 454d (Befund 1): 'disconnected' ist meist nur ein kurzer Aussetzer.
        // NICHT sofort auflegen — Frist + ICE-Neustart (Anrufer).
        this.beginReconnect();
      }
    };

    pc.oniceconnectionstatechange = () => {
      const ice = pc.iceConnectionState;
      console.log('[CallManager] PC iceConnectionState:', ice);
      logCallDiag('Netzpfad (iceConnectionState)', ice);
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
    this.mediaLostAt = null;
    this.clearConnectTimeout();
    this.clearReconnect();
    if (this.state === 'connecting') {
      this.setState('active');
      this.reportMediaPath();
    }
  }

  /**
   * 3426aa — caller: the callee's person pressed Accept. Rung over there, the
   * offer is held; a fresh ring window for its camera/microphone and answer
   * (it stays 'ringing' until the answer, the screen says „Angenommen —
   * Verbindung wird hergestellt …").
   */
  private onRemoteAccept(): void {
    this.ringConfirm.confirm();
    this.offerArrived = true;
    this.clearOfferResend();
    if (this.remoteAccepted) return;
    this.remoteAccepted = true;
    logCallDiag('Angenommen (Angerufener hat Annehmen gedrückt)');
    this.startRingTimeout();
    this.remoteAcceptedCb?.();
  }

  private mediaReported = false;

  /** 3766 — a failed line's candidate pairs into the call diagnostics (pairTallyText). */
  private async logPairs(pc: RTCPeerConnection): Promise<void> {
    try {
      const read = (async () => {
        const out = new Map<string, Record<string, unknown>>();
        (await pc.getStats()).forEach((r: Record<string, unknown>) => out.set(String(r.id), r));
        return out;
      })();
      const stats = await Promise.race([read, new Promise<null>((r) => setTimeout(() => r(null), PAIRS_READ_MS))]);
      logCallDiag(ICE_PAIRS_EVENT, stats ? pairTallyText(stats) : 'Statistik kam nicht');
    } catch {
      logCallDiag(ICE_PAIRS_EVENT, 'Statistik nicht lesbar');
    }
  }

  /**
   * 3426aa — once per call, into the device's call diagnostics: which path the
   * media took (candidate types only — never an address) and, 10 s later, what
   * holds the video back (encoder limit, frame rates). A slow call can then be
   * told apart: relay detour, a busy processor, or our signalling.
   */
  private reportMediaPath(): void {
    if (this.mediaReported || !this.pc) return;
    this.mediaReported = true;
    const pc = this.pc;
    const myGen = this.gen;
    const read = async (): Promise<Map<string, Record<string, unknown>> | null> => {
      try {
        const out = new Map<string, Record<string, unknown>>();
        (await pc.getStats()).forEach((r: Record<string, unknown>) => out.set(String(r.id), r));
        return out;
      } catch { return null; }
    };
    void read().then((stats) => {
      if (!stats || this.gen !== myGen) return;
      for (const r of stats.values()) {
        if (r.type !== 'candidate-pair' || !(r.nominated || r.selected) || r.state !== 'succeeded') continue;
        const local = stats.get(String(r.localCandidateId));
        const remote = stats.get(String(r.remoteCandidateId));
        logCallDiag('Medienweg', `lokal=${local?.candidateType ?? '?'}/${local?.protocol ?? '?'} fern=${remote?.candidateType ?? '?'} rtt=${r.currentRoundTripTime ?? '?'}s`);
        break;
      }
    });
    if (this.type !== 'video') return;
    setTimeout(() => {
      if (this.gen !== myGen) return;
      void read().then((stats) => {
        if (!stats || this.gen !== myGen) return;
        for (const r of stats.values()) {
          if (r.kind !== 'video') continue;
          if (r.type === 'outbound-rtp') {
            logCallDiag('Video gesendet (10 s)', `bremse=${r.qualityLimitationReason ?? '?'} fps=${r.framesPerSecond ?? '?'} kodiert=${r.framesEncoded ?? '?'} kodierer=${r.encoderImplementation ?? '?'} bytes=${r.bytesSent ?? '?'}`);
          } else if (r.type === 'inbound-rtp') {
            logCallDiag('Video empfangen (10 s)', `fps=${r.framesPerSecond ?? '?'} dekodiert=${r.framesDecoded ?? '?'} verloren=${r.packetsLost ?? '?'} bytes=${r.bytesReceived ?? '?'}`);
          }
        }
      });
    }, 10_000);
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
    this.mediaLostAt = Date.now();
    console.log('[CallManager] Verbindung unterbrochen — Reconnect-Frist läuft');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.state === 'idle' || this.state === 'ended') return;
      if (this.pc?.connectionState === 'connected') return; // doch noch erholt
      console.log('[CallManager] Reconnect-Frist abgelaufen — Anruf beenden');
      this.hangup(); // 2958 — tell the peer, as with 'failed'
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
      // 2958 — marked, so a callee without this call never mistakes it for a new one.
      this.enqueueSignal({ _t: 'call', action: 'offer', callType: this.type, sdp: offer.sdp, restart: true });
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
        logCallDiag('Verbindungsaufbau-Timeout (30s) — beenden', 'ICE/DTLS kam nie auf connected');
        this.hangup(); // 2958 — tell the peer, as with 'failed'
      }
    }, CONNECT_TIMEOUT_MS);
  }

  private clearConnectTimeout(): void {
    if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
  }

  /**
   * Bereitschafts-Versprechen einlösen (s. pcReady). Idempotent — der Aufbau
   * löst es normal ein, cleanup notfalls, und beides zusammen ist harmlos.
   */
  private releasePcReady(): void {
    this.resolvePcReady?.();
    this.resolvePcReady = null;
  }

  // ── Cleanup ───────────────────────────────────────────────────────────

  /** Alles aufraeumen: Tracks stoppen, PC schliessen, State → ended → idle. */
  private cleanup(): void {
    this.gen++; // 2943 — every pending startCall/acceptCall run is stale from here
    this.clearRingTimeout();
    this.clearConnectTimeout();
    this.clearReconnect();
    this.lastMediaLostAt = this.mediaLostAt;
    this.mediaLostAt = null;
    this.clearOfferResend(); // 538af
    // Ein acceptCall, das noch auf den Verbindungsaufbau wartet, darf hier nicht
    // hängen bleiben (Klingel-Frist abgelaufen, Gegenseite hat aufgelegt): einlösen,
    // damit es weiterläuft und an seinem Guard sauber abbricht.
    this.releasePcReady();
    this.pcReady = null;
    this.offerSignal = null;
    this.remoteOfferSdp = null; // 750
    this.ringingIce = [];
    this.clearOutgoing();
    this.isCaller = false;
    this.remoteAcceptedAt = null; // 666
    this.remoteAccepted = false; // 3426aa
    this.mediaReported = false; // 3426aa
    this.ringConfirm.reset();

    // 568 — Echo-Pre-Arm zurücknehmen: die beim Anruf-Start gesetzte native Telefonat-
    // Route wieder freigeben, damit der Telefonat-Modus nicht über den Anruf hinaus klebt
    // (CallOverlay tut dasselbe beim Unmount — idempotent). No-Op auf Web/Desktop.
    nativeSetCallAudioMode(false, false);
    this.media.cleanup();
    if (this.pc) logCallDiag(ICE_TALLY_EVENT, iceTallyText(this.iceTally, this.pc.iceConnectionState));
    this.iceTally = newIceTally();
    this.pc?.close();
    this.pc = null;
    this.remoteStream = null;
    this.cameraUnavailable = false;
    this.pendingIceCandidates = [];
    // 3536d: a manager without a call has nothing to end. `destroy()` runs this
    // on every unmount; from 'idle' it walked idle → ended → idle through every
    // callback — after a page reload nine managers did so within 140 ms (#105),
    // and each 'ended' reads as „a call just ended" to whoever listens.
    if (this.state === 'idle') return;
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
    this.peerRingingCb = null;
    this.remoteAcceptedCb = null;
  }
}

