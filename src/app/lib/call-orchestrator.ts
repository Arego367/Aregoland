/**
 * Call-Orchestrator — Anruf-Fan-out über mehrere Geräte (Multi-Device Phase 3b, 506).
 *
 * Heute geht ein 1:1-Anruf an GENAU EINE Pair-Room — es klingelt nur das eine
 * bekannte (Haupt-)Gerät der Gegenseite. Damit ALLE Geräte des Kontakts klingeln,
 * fächert der Anrufer den Ruf über jede Geräte-ID aus der vom Kontakt geteilten
 * Liste auf ({@link call-targets}): pro Ziel-Gerät eine eigene Pair-Room und damit
 * ein eigener {@link CallManager} mit eigener WebRTC-Aushandlung.
 *
 * Der Orchestrator kapselt diese N CallManager und bietet nach außen die GLEICHE
 * Oberfläche wie ein einzelner CallManager — der ChatScreen merkt vom Fan-out fast
 * nichts. Er bündelt die Zustände/Streams aller Ziele zu EINER UI-Sicht:
 *
 *   • Ausgehend: alle Ziele klingeln gleichzeitig. Das ERSTE Ziel, das den Ring
 *     verlässt (Answer da → 'connecting'/'active'), wird Primär; an alle übrigen
 *     geht ein Hangup + Cleanup (first-answer-wins). Ab da bindet die UI an den
 *     Gewinner.
 *   • Eingehend: jedes meiner Geräte bekommt seinen eigenen Offer auf der Pair-Room
 *     (callerGerät, meinGerät) und klingelt unabhängig — der Orchestrator führt
 *     diesen einen eingehenden CallManager und ist damit faktisch Einzel-Gerät.
 *
 * FAST-PATH: Hat der Kontakt nur EIN Gerät (oder noch keine geteilte Liste), gibt
 * es genau ein Ziel — der Orchestrator verhält sich dann exakt wie der heutige
 * Einzel-Geräte-Pfad (null Regression).
 *
 * EISERNE REGEL: Der Server vermittelt nur (Signaling/Presence); die Geräte-Liste
 * stammt P2P vom Kontakt, die Anruf-Krypto (ECDH/Signal) macht je Pair-Room der
 * P2PManager selbst.
 */

import { CallManager, type CallState, type CallType } from "@/app/lib/call-manager";
import { MediaStreamManager } from "@/app/lib/media-stream-manager";
import { ensureCallTargetsConnected } from "@/app/lib/call-targets";
import { deliveryTargetsFor } from "@/app/lib/delivery-pipeline";
import { getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import { nativeSetCallAudioMode } from "@/app/lib/native/bridge";
import { logCallDiag } from "@/app/lib/call-diagnostics";
import { deliveryLineIsDirect } from "@/app/lib/delivery-diag";
import type { CallSignal } from "@/app/lib/p2p-manager";

type SendSignalFn = (signal: CallSignal) => Promise<boolean>;
type StateChangeCb = (state: CallState, callType: CallType) => void;
type StreamsChangeCb = (
  localStream: MediaStream | null,
  remoteStream: MediaStream | null,
  cameraUnavailable: boolean,
) => void;
type ErrorCb = (err: unknown, phase: "start" | "accept") => void;
type PeerRingingCb = (ringing: boolean) => void;
type RemoteAcceptedCb = (roomId: string) => void;

export interface CallOrchestratorOptions {
  /** Sendet ein Anruf-Signal an eine BESTIMMTE Pair-Room (statt fix an eine Room). */
  sendForRoom: (roomId: string, signal: CallSignal) => Promise<boolean>;
  /** Warmt die Signaling-/P2P-Verbindung zu einer Ziel-Room (idempotent). */
  connect: (roomId: string) => void;
  /**
   * Meldet die Menge der Pair-Rooms, über die der laufende Anruf verteilt ist —
   * App.tsx liefert eingehende Antworten/ICE genau dieser Rooms an den aktiven
   * Handler weiter (sonst fielen die Zusatz-Geräte-Signale durch, weil ihre Room
   * ≠ die aktive Chat-Room ist). Leeres Array, sobald kein Anruf mehr läuft.
   */
  onRoomsChange?: (rooms: string[]) => void;
}

export class CallOrchestrator {
  private managers = new Map<string, CallManager>();
  private primaryRoom: string | null = null;
  /** Bis ein Gewinner feststeht: aus dieser Room speist sich die UI (Streams/State). */
  private provisionalRoom: string | null = null;
  private localDeviceId: string | null = null;
  private peerDeviceId: string | null = null;
  private type: CallType = "audio";

  private stateChangeCb: StateChangeCb | null = null;
  private streamsChangeCb: StreamsChangeCb | null = null;
  private errorCb: ErrorCb | null = null;
  private peerRingingCb: PeerRingingCb | null = null;
  private remoteAcceptedCb: RemoteAcceptedCb | null = null;
  /** 5043 — own screen share on/off and the other side's screen (the winner's line). */
  private screenShareCb: ((ownScreen: MediaStream | null, remoteScreen: MediaStream | null) => void) | null = null;

  private lastState: CallState = "idle";
  // 2958kl — the winner's media-drop moment, kept past its teardown for the call log.
  private lastMediaLostAt: number | null = null;
  /** Does any target device confirm it rings (call-ring-confirm.ts)? */
  private lastPeerRinging = false;
  /** 2943 — bumped by startCall, hangup and destroy; a stale startCall stops after its await. */
  private startGen = 0;

  constructor(private readonly opts: CallOrchestratorOptions) {}

  // ── Callbacks registrieren (gleiche Oberfläche wie CallManager) ──────────

  onStateChange(cb: StateChangeCb) { this.stateChangeCb = cb; }
  onStreamsChange(cb: StreamsChangeCb) { this.streamsChangeCb = cb; }
  onError(cb: ErrorCb) { this.errorCb = cb; }
  onPeerRingingChange(cb: PeerRingingCb) { this.peerRingingCb = cb; }
  /** 3426aa: a target device's person pressed Accept (its 'accepted' signal). */
  onRemoteAccepted(cb: RemoteAcceptedCb) { this.remoteAcceptedCb = cb; }
  /** 5043: own screen share on/off and the other side's shared screen. */
  onScreenShareChange(cb: (ownScreen: MediaStream | null, remoteScreen: MediaStream | null) => void) { this.screenShareCb = cb; }

  /** Eigene + bekannte Gegenstellen-ID (für Glare-Resolution + Ziel-Auflösung). */
  setDeviceIds(localId: string, peerId: string) {
    this.localDeviceId = localId;
    this.peerDeviceId = peerId;
  }

  // ── Getter ───────────────────────────────────────────────────────────────

  getState(): CallState { return this.lastState; }
  getCallType(): CallType { return this.type; }
  isPeerRinging(): boolean { return this.lastPeerRinging; }
  /** Die Pair-Room des Gewinners (für Recording-Signale ans richtige Gerät). */
  getPrimaryRoom(): string | null { return this.primaryRoom ?? this.provisionalRoom; }
  /** 2958kl — when the media of the call that ended last had dropped (null: it ran to the end). */
  getLastMediaLostAt(): number | null { return this.lastMediaLostAt; }

  private primary(): CallManager | null {
    const room = this.primaryRoom ?? this.provisionalRoom;
    return room ? this.managers.get(room) ?? null : null;
  }

  getLocalStream(): MediaStream | null { return this.primary()?.getLocalStream() ?? null; }
  getRemoteStream(): MediaStream | null { return this.primary()?.getRemoteStream() ?? null; }
  isCameraUnavailable(): boolean { return this.primary()?.isCameraUnavailable() ?? false; }
  /** 4893 — the own camera on/off in the running call (the winner's line). */
  setCamera(on: boolean): Promise<boolean> { return this.primary()?.setCamera(on) ?? Promise.resolve(false); }
  /** 5043 — the own screen in the running call (the winner's line). */
  isScreenSharing(): boolean { return this.primary()?.isScreenSharing() ?? false; }
  startScreenShare(): Promise<boolean> { return this.primary()?.startScreenShare() ?? Promise.resolve(false); }
  stopScreenShare(): Promise<void> { return this.primary()?.stopScreenShare() ?? Promise.resolve(); }

  // ── Ausgehender Anruf (Fan-out) ──────────────────────────────────────────

  async startCall(type: CallType): Promise<void> {
    if (this.managers.size > 0) {
      console.warn("[CallOrchestrator] startCall ignoriert — Anruf läuft bereits");
      return;
    }
    if (!this.localDeviceId || !this.peerDeviceId) {
      console.warn("[CallOrchestrator] startCall ohne Device-IDs");
      return;
    }
    this.type = type;
    // 2943 — hangup()/destroy() during the shared getUserMedia below must cancel
    // the whole fan-out (managers are still idle then, so their own hangup is a no-op).
    const myGen = ++this.startGen;

    // 1661 (Schritt B): die Ziel-Menge kommt aus der Zeile `call`
    // (`anchor-fanout` → dieselbe Empfänger-Tür wie bisher), nicht mehr aus
    // einem eigenen Aufruf hier. Dasselbe Ergebnis, dieselbe Reihenfolge (der
    // Anker zuerst) — nur ist die Frage jetzt an EINER Stelle beantwortet, an
    // der auch das Klingeln und die Start-Room-Wahl sie stellen.
    //
    // Der Transport bleibt hier, und das ist gemessen: ALLE Ziel-Manager müssen
    // stehen, bevor der erste Offer hinausgeht, und die Offers gehen danach
    // GLEICHZEITIG raus. `deliver` sendet je Ziel nacheinander — dadurch zu
    // gehen wäre keine Umhängung, sondern eine Verhaltensänderung an einem
    // klingelnden Telefon (Grund im Kopf von `delivery-pipeline.ts`).
    const targets = deliveryTargetsFor("call", {
      fromDeviceId: this.localDeviceId,
      anchors: [this.peerDeviceId],
    });
    ensureCallTargetsConnected(this.opts.connect, targets);
    // Bis ein Gewinner feststeht speist die UI aus dem bekannten (Haupt-)Gerät.
    this.provisionalRoom = targets[0]?.roomId ?? null;

    // Erst alle Manager anlegen UND die Ziel-Rooms melden — bevor der erste Offer
    // rausgeht, damit die Antworten/ICE der Zusatz-Geräte schon durchgereicht
    // werden (App.tsx prüft activeCallRooms beim Eintreffen).
    // 3006a: remember this run's own managers — a redial during the mic prompt
    // creates new ones under the same room ids, which a cancel must not touch.
    const own = new Map<string, CallManager>();
    for (const t of targets) own.set(t.roomId, this.createManager(t.roomId, t.deviceId));
    this.emitRooms();

    // 739ae: Beim Fan-out über mehrere Ziel-Geräte das Mikrofon (bei Video auch die
    // Kamera) EINMAL anfordern und pro Ziel-Manager einen Track-Klon verteilen —
    // vorher rief jeder Manager parallel sein eigenes getUserMedia (2-3 gleichzeitige
    // Hardware-Anforderungen: langsamer, mehrfache „mic on"-Sensor-Einträge, auf
    // manchen Geräten gegenseitiges Blockieren). Das erste Ziel übernimmt den
    // Original-Stream, die übrigen Klone; jeder Manager stoppt seine Tracks selbst
    // (first-answer-wins räumt die Verlierer ab). Schlägt die eine Anforderung fehl,
    // fordern die Manager wie bisher einzeln an (gleicher Fehlerpfad wie heute).
    let shared: { stream: MediaStream; cameraUnavailable: boolean } | null = null;
    if (targets.length > 1) {
      try {
        // 568 — Echo-Pre-Arm auch hier: die native Ton-Route MUSS vor dem (nun
        // zentralen) getUserMedia in den Telefonat-Modus, sonst bindet die
        // Hardware-Echo-Cancellation den Aufnahme-Pfad nicht. Die Ziel-Manager
        // pre-armen später erneut — idempotent.
        void nativeSetCallAudioMode(true);
        shared = await new MediaStreamManager().acquire(type);
      } catch {
        shared = null;
      }
    }
    if (this.startGen !== myGen) {
      // Cancelled while the permission prompt / device was pending: release the
      // shared mic/camera and send nothing (card 4.56: mic off after hangup).
      shared?.stream.getTracks().forEach((t) => t.stop());
      for (const t of targets) {
        const m = this.managers.get(t.roomId);
        if (m && m === own.get(t.roomId)) { this.detachAndDestroy(m); this.managers.delete(t.roomId); }
      }
      // Managers left belong to a newer call still waiting for its own mic —
      // they are idle, and recompute() would clear them as a finished call.
      // That call keeps its audio route and recomputes itself.
      if (this.managers.size === 0) {
        void nativeSetCallAudioMode(false);
        this.recompute();
      }
      return;
    }
    const mediaFor = (index: number): { stream: MediaStream; cameraUnavailable: boolean } | undefined => {
      if (!shared) return undefined;
      if (index === 0) return shared;
      return {
        stream: new MediaStream(shared.stream.getTracks().map((t) => t.clone())),
        cameraUnavailable: shared.cameraUnavailable,
      };
    };

    // Pro Ziel ein CallManager — Offer-Fan-out an alle gleichzeitig.
    await Promise.all(
      targets.map(async (t, i) => {
        const m = this.managers.get(t.roomId);
        if (!m) {
          // 2943 — target already gone: the original shared stream (index 0) has
          // no owner then; stop it rather than leaving the mic open.
          if (i === 0) shared?.stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        try {
          await m.startCall(type, (signal) => this.opts.sendForRoom(t.roomId, signal), mediaFor(i));
        } catch (err) {
          console.warn("[CallOrchestrator] startCall Ziel fehlgeschlagen:", t.roomId, err);
        }
      }),
    );
    this.recompute();
  }

  // ── Eingehende Signale ───────────────────────────────────────────────────

  /**
   * Eingehendes Anruf-Signal für eine BESTIMMTE Pair-Room verarbeiten. Existiert
   * für die Room noch kein Manager (eingehender Anruf), wird er bei einem Offer/ICE
   * lazy erzeugt — so klingelt jedes meiner Geräte über seinen eigenen Offer.
   */
  async handleSignal(roomId: string, signal: CallSignal): Promise<void> {
    let m = this.managers.get(roomId);
    if (!m) {
      // 'ringing' only answers our own outgoing attempt — never opens a call here.
      if (signal.action === "hangup" || signal.action === "answer" || signal.action === "ringing" || signal.action === "accepted") return;
      const peerId = getPeerIdFromRoomId(roomId, this.localDeviceId) ?? roomId;
      m = this.createManager(roomId, peerId);
      // Eingehend: die UI speist aus dieser Room, solange kein Gewinner feststeht.
      if (!this.provisionalRoom) this.provisionalRoom = roomId;
      this.emitRooms();
    }
    await m.handleSignal(signal, (s) => this.opts.sendForRoom(roomId, s));
    this.recompute();
  }

  // ── Annehmen / Auflegen / Ablehnen ───────────────────────────────────────

  async acceptCall(): Promise<void> {
    // Eingehend: genau ein Manager. Den (provisorischen) Primär annehmen.
    await this.primary()?.acceptCall();
    this.recompute();
  }

  /**
   * 3795: `why` names who ended the call on this side — the decline of the
   * other end, the hang-up button, the test run, the cancelled accept. Before,
   * the trail went from „getUserMedia anfordern" straight to „ringing → ended"
   * and a red could not tell a decline from a tap or a closed chat.
   */
  hangup(why = "Auflegen"): void {
    this.noteOwnEnd(why);
    this.startGen++; // 2943 — cancels a fan-out still waiting for the shared mic
    // Alle Ziele auflegen (deckt sowohl den noch klingelnden Fan-out als auch den
    // bereits verbundenen Gewinner ab).
    for (const m of this.managers.values()) m.hangup();
    this.recompute();
  }

  reject(): void {
    this.primary()?.reject();
    this.recompute();
  }

  /**
   * 666: callaccept-Server-Signal — der Angerufene hat (am gesperrten Gerät)
   * angenommen, seine Leitung steht aber noch nicht. Das Klingelfenster des
   * betroffenen Ziel-Managers verlängern (Room-genau beim Fan-out); ohne Room
   * alle noch klingelnden Ziele.
   */
  noteRemoteAcceptPending(roomId?: string): void {
    if (roomId) { this.managers.get(roomId)?.noteRemoteAcceptPending(); return; }
    for (const m of this.managers.values()) m.noteRemoteAcceptPending();
  }

  // ── Media-Controls (an den Gewinner durchreichen) ────────────────────────

  toggleMic(): boolean { return this.primary()?.toggleMic() ?? false; }
  toggleCamera(): boolean { return this.primary()?.toggleCamera() ?? false; }
  isMicEnabled(): boolean { return this.primary()?.isMicEnabled() ?? false; }
  isCameraEnabled(): boolean { return this.primary()?.isCameraEnabled() ?? false; }
  async switchCamera(): Promise<void> { await this.primary()?.switchCamera(); }

  destroy(): void {
    this.noteOwnEnd("Chat geschlossen");
    this.startGen++; // 2943
    for (const m of this.managers.values()) this.detachAndDestroy(m);
    this.managers.clear();
    this.primaryRoom = null;
    this.provisionalRoom = null;
    this.emitRooms();
    this.emitPeerRinging();
    this.stateChangeCb = null;
    this.streamsChangeCb = null;
    this.errorCb = null;
    this.peerRingingCb = null;
    this.remoteAcceptedCb = null;
    this.screenShareCb = null;
  }

  // ── Intern ───────────────────────────────────────────────────────────────

  /** 3795: one trail line when this side ends a call that runs — none for an idle chat. */
  private noteOwnEnd(why: string): void {
    if (this.lastState === "idle" && this.managers.size === 0) return;
    logCallDiag("Anruf hier beendet", `${why} (state=${this.lastState})`);
  }

  private createManager(roomId: string, peerDeviceId: string): CallManager {
    const m = new CallManager();
    if (this.localDeviceId) m.setDeviceIds(this.localDeviceId, peerDeviceId);
    // 5285: a chat line that already runs direct lets the call start direct.
    m.setChatLineProbe(() => deliveryLineIsDirect(roomId));
    m.onStateChange(() => this.recompute());
    m.onStreamsChange((local, remote, camUnavail) => {
      const effective = this.primaryRoom ?? this.provisionalRoom;
      if (roomId === effective) this.streamsChangeCb?.(local, remote, camUnavail);
    });
    m.onScreenShareChange((ownScreen, remoteScreen) => {
      const effective = this.primaryRoom ?? this.provisionalRoom;
      if (roomId === effective) this.screenShareCb?.(ownScreen, remoteScreen);
    });
    m.onError((err, phase) => this.errorCb?.(err, phase));
    m.onPeerRingingChange(() => this.emitPeerRinging());
    m.onRemoteAccepted(() => this.remoteAcceptedCb?.(roomId));
    this.managers.set(roomId, m);
    return m;
  }

  /** Callbacks abklemmen, damit das Cleanup beim Zerstören nicht zurückfeuert. */
  private detachAndDestroy(m: CallManager): void {
    m.onStateChange(() => {});
    m.onStreamsChange(() => {});
    m.onScreenShareChange(() => {});
    m.onError(() => {});
    m.onPeerRingingChange(() => {});
    m.onRemoteAccepted(() => {});
    m.destroy();
  }

  /**
   * Gewinner küren (first-answer-wins): an alle übrigen Ziele Hangup + Cleanup,
   * danach speist die UI nur noch aus dem Gewinner.
   */
  private promote(winnerRoom: string): void {
    this.primaryRoom = winnerRoom;
    for (const [room, m] of [...this.managers]) {
      if (room === winnerRoom) continue;
      m.hangup(); // den übrigen Geräten Bescheid geben, dass woanders abgenommen wurde
      this.detachAndDestroy(m);
      this.managers.delete(room);
    }
    this.emitRooms();
    const winner = this.managers.get(winnerRoom);
    if (winner) {
      this.streamsChangeCb?.(
        winner.getLocalStream(), winner.getRemoteStream(), winner.isCameraUnavailable(),
      );
    }
  }

  /**
   * Aus den Einzel-Zuständen aller Ziele EINEN UI-Zustand bilden. Reihenfolge:
   * 1) steht ein Gewinner fest → dessen Zustand; 2) erreicht ein Ziel
   * 'connecting'/'active' → es wird Gewinner; 3) eingehend ('incoming'); 4) noch
   * klingelnd ('ringing'); 5) alle weg → ended → idle.
   */
  private recompute(): void {
    // Kein Ziel (mehr) → sicher auf idle, aber kein erneutes ended-Feuern, wenn
    // ohnehin schon idle (z.B. hangup ohne laufenden Anruf).
    if (this.managers.size === 0) {
      if (this.lastState !== "idle") { this.surface("ended", this.type); this.surface("idle", this.type); }
      this.primaryRoom = null;
      this.provisionalRoom = null;
      return;
    }

    if (this.primaryRoom) {
      const p = this.managers.get(this.primaryRoom);
      const s = p ? p.getState() : "idle";
      if (s === "idle") this.lastMediaLostAt = p?.getLastMediaLostAt() ?? null;
      this.surface(s, p ? p.getCallType() : this.type);
      // Gewinner ist aufgelegt/beendet → den ganzen Anruf abräumen.
      if (s === "idle") this.cleanupAll();
      return;
    }

    // Gewinner-Erkennung: erstes Ziel, das den Ring verlassen hat.
    for (const [room, m] of this.managers) {
      const s = m.getState();
      if (s === "connecting" || s === "active") {
        this.promote(room);
        const p = this.managers.get(room);
        if (p) this.surface(p.getState(), p.getCallType());
        return;
      }
    }

    // Eingehend: der einzige Manager ist Primär.
    for (const [room, m] of this.managers) {
      if (m.getState() === "incoming") {
        this.primaryRoom = room;
        this.provisionalRoom = room;
        this.surface("incoming", m.getCallType());
        return;
      }
    }

    let anyRinging = false;
    let anyAlive = false;
    for (const m of this.managers.values()) {
      const s = m.getState();
      if (s !== "idle" && s !== "ended") anyAlive = true;
      if (s === "ringing") anyRinging = true;
    }
    if (anyRinging) { this.surface("ringing", this.type); return; }
    if (!anyAlive) {
      // Alle Ziele beendet/abgelaufen, ohne Verbindung.
      if (this.lastState !== "idle") { this.surface("ended", this.type); this.surface("idle", this.type); }
      this.cleanupAll();
    }
  }

  private surface(state: CallState, type: CallType): void {
    this.type = type;
    if (state === this.lastState) {
      // Reiner Stream-Refresh ohne State-Wechsel passiert über onStreamsChange.
      return;
    }
    this.lastState = state;
    this.stateChangeCb?.(state, type);
    if (state === "idle" || state === "ended") {
      this.streamsChangeCb?.(null, null, false);
      this.screenShareCb?.(null, null);
    }
  }

  private cleanupAll(): void {
    for (const m of this.managers.values()) this.detachAndDestroy(m);
    this.managers.clear();
    this.primaryRoom = null;
    this.provisionalRoom = null;
    this.emitRooms();
    this.emitPeerRinging();
  }

  /** Fan-out: it rings as soon as ANY target device confirms it rings. */
  private emitPeerRinging(): void {
    let ringing = false;
    for (const m of this.managers.values()) if (m.isPeerRinging()) ringing = true;
    if (ringing === this.lastPeerRinging) return;
    this.lastPeerRinging = ringing;
    this.peerRingingCb?.(ringing);
  }

  private emitRooms(): void {
    const rooms = this.primaryRoom ? [this.primaryRoom] : [...this.managers.keys()];
    this.opts.onRoomsChange?.(rooms);
  }
}
