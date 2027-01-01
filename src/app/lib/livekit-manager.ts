/**
 * LiveKit-Manager — Self-Hosted SFU Verbindung (Gruppen-Video, Aufgabe 529)
 *
 * Verwaltet eine LiveKit Room-Verbindung mit Ende-zu-Ende-Verschluesselung.
 * Der SFU-Container (auf dem EIGENEN Haus-Knoten, Card 6.73) sieht nur
 * verschluesselten Ciphertext — die Frame-Keys verlassen die Geraete nie.
 *
 * E2EE-Modell (passt 1:1 zum Mesh, Card 6.24):
 *   Jedes Geraet hat seinen EIGENEN Call-Sender-Key (32 Byte). Es verschluesselt
 *   seine ausgehenden Frames mit diesem Key; jeder Empfaenger entschluesselt die
 *   Frames eines Senders mit DESSEN Sender-Key (per P2P verteilt, 6.24). LiveKit
 *   unterstuetzt genau das ueber `sharedKey:false` — ein Schluessel pro
 *   Teilnehmer-Identitaet. Wir setzen darum KEINEN gemeinsamen Room-Key, sondern
 *   reichen die bestehenden Per-Sender-Keys durch (`setParticipantKey`). Die
 *   Teilnehmer-Identitaet ist die deviceId (= LiveKit `identity` = Token-`sub`).
 *
 * Ablauf:
 *   1. Room-Connect zur Knoten-SFU-URL mit Token (vom eigenen Knoten ausgestellt)
 *   2. E2EE aktivieren, eigenen + bekannte Fremd-Sender-Keys setzen
 *   3. Lokale Tracks publishen (Audio/Video, optional Screen-Share)
 *   4. Remote-Tracks pro Teilnehmer als MediaStream abbilden (deviceId→stream)
 *   5. Disconnect + Cleanup
 */

import { ownTracksSwitched } from '@/app/lib/call-track-switch';
import {
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  ConnectionState,
  BaseKeyProvider,
  LocalAudioTrack,
  LocalVideoTrack,
  type E2EEOptions,
  type RemoteTrack,
  type TrackPublication,
  type RemoteTrackPublication,
  type RemoteParticipant,
  type Participant,
  type LocalTrackPublication,
  type LocalTrack,
} from 'livekit-client';
import LiveKitFrameWorker from 'livekit-client/e2ee-worker?worker&inline';
import { SPEAKING_LEVEL } from '@/app/lib/call-speaker';

export type LiveKitStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

/**
 * Per-Teilnehmer-KeyProvider. Anders als der eingebaute
 * `ExternalE2EEKeyProvider` (ein gemeinsamer Schluessel fuer alle) setzt diese
 * Variante einen festen 256-Bit-Schluessel PRO Teilnehmer-Identitaet — passend
 * zum Per-Sender-Key-Modell des Mesh.
 *
 * Optionen:
 *  - `sharedKey:false`        → der Worker fuehrt einen Key pro Identitaet
 *  - `keySize:256`            → AES-GCM-256 (wie der Mesh-Pfad)
 *  - `ratchetWindowSize:0`    → kein automatisches Weiter-Ratcheten des Keys;
 *                               unsere Keys sind fest und werden bei Leave
 *                               bewusst rotiert + neu verteilt (Forward Secrecy)
 *  - `failureTolerance:-1`    → ein voruebergehend noch fehlender Fremd-Key
 *                               markiert den Key nicht dauerhaft als ungueltig
 *
 * Die rohen 32 Byte werden als HKDF-Key-Material importiert; LiveKit leitet mit
 * festem Salt deterministisch denselben AES-GCM-Key auf Sende- und Empfangsseite
 * ab. Damit reicht es, beidseitig dieselben 32 Byte zu kennen.
 */
class PerParticipantKeyProvider extends BaseKeyProvider {
  constructor() {
    super({
      sharedKey: false,
      keySize: 256,
      ratchetWindowSize: 0,
      failureTolerance: -1,
    });
  }

  /** Setzt den Frame-Key fuer eine Teilnehmer-Identitaet (deviceId). */
  async setKeyForParticipant(identity: string, keyBytes: Uint8Array): Promise<void> {
    const material = await crypto.subtle.importKey(
      'raw',
      keyBytes as unknown as ArrayBuffer,
      'HKDF',
      false,
      ['deriveBits', 'deriveKey'],
    );
    // protected — aus der Subklasse erlaubt. Loest das SetKey-Event aus, das der
    // E2EEManager an den Worker weiterreicht (eigener Key = Publisher, sobald die
    // Identitaet der lokalen entspricht; sonst Empfaenger-Key).
    this.onSetEncryptionKey(material, identity, 0);
  }
}

/**
 * 7089: how long a room may take to answer, and to stand. LiveKit limits its
 * WebSocket and its peer connection to 15 s each, but not the wait for the
 * server's first message in between: a server that took the socket and said
 * nothing held the call in the mesh without an error, for as long as it lasted.
 */
const ROOM_ANSWER_MS = 10_000;
const ROOM_STANDS_MS = 30_000;

/** `connecting`, or an error once one of the limits is over; the room is closed then. */
async function connectInTime(room: Room, connecting: Promise<void>): Promise<void> {
  const timers: ReturnType<typeof setTimeout>[] = [];
  const late = new Promise<never>((_, reject) => {
    const limit = (ms: number, why: string) => {
      const timer = setTimeout(() => {
        reject(new Error(why));
        void room.disconnect(false).catch(() => {});
      }, ms);
      timers.push(timer);
      return timer;
    };
    const answer = limit(ROOM_ANSWER_MS, 'the video server did not answer in time');
    room.once(RoomEvent.SignalConnected, () => clearTimeout(answer));
    limit(ROOM_STANDS_MS, 'the line to the video server did not stand in time');
  });
  try {
    await Promise.race([connecting, late]);
  } finally {
    timers.forEach(clearTimeout);
  }
}

export interface LiveKitCallbacks {
  onStatusChange: (status: LiveKitStatus, error?: string) => void;
  /** Kamera/Mikrofon-Stream eines Remote-Teilnehmers (null = entfernt). */
  onParticipantStream: (identity: string, stream: MediaStream | null) => void;
  /** Screen-Share-Stream eines Remote-Teilnehmers (null = beendet). */
  onParticipantScreenShare: (identity: string, stream: MediaStream | null) => void;
  /** Teilnehmer hat die SFU verlassen. */
  onParticipantLeft: (identity: string) => void;
  /**
   * 3278: Die SFU ist weg, ohne dass wir getrennt haben (Container gestoppt,
   * Knoten weg, LiveKits eigene Wiederverbindung aufgegeben). Ein bewusstes
   * `disconnect()` meldet sich hier nicht.
   */
  onLost?: () => void;
}

export class LiveKitManager {
  private room: Room | null = null;
  private keyProvider: PerParticipantKeyProvider | null = null;
  private callbacks: LiveKitCallbacks;
  private status: LiveKitStatus = 'disconnected';
  private streams = new Map<string, MediaStream>();        // identity → Kamera/Mic
  private screenStreams = new Map<string, MediaStream>();  // identity → Screen
  /** 6831: mutes of `switchPublication` under way. */
  private muting = 0;
  private screenPublication: LocalTrackPublication | null = null;

  constructor(callbacks: LiveKitCallbacks) {
    this.callbacks = callbacks;
  }

  getStatus(): LiveKitStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.room?.state === ConnectionState.Connected;
  }

  /**
   * Verbindung zur Knoten-SFU herstellen. Keys werden danach ueber
   * `setParticipantKey` gesetzt (eigener + Fremd-Sender-Keys).
   * 5764a: `rtcConfig` = the house node's ICE servers (space-call-manager sfuRtcConfig).
   */
  async connect(url: string, token: string, rtcConfig?: RTCConfiguration): Promise<void> {
    if (this.room) this.disconnect();
    this.setStatus('connecting');

    try {
      const keyProvider = new PerParticipantKeyProvider();
      this.keyProvider = keyProvider;

      const e2eeOptions: E2EEOptions = {
        keyProvider,
        // 6802: part of this file, never one loaded during the call (`addSpareEncryptWorker`, space-call-manager.ts).
        worker: new LiveKitFrameWorker(),
      };

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: {
          resolution: VideoPresets.h720.resolution,
        },
        e2ee: e2eeOptions,
        // 6831: the tracks are the call's, not LiveKit's. It stopped them when
        // the SFU went (without an event, so nobody noticed), and the call went
        // on over the mesh or the next server with a dead microphone.
        stopLocalTrackOnUnpublish: false,
      });

      room.on(RoomEvent.Connected, () => this.setStatus('connected'));
      room.on(RoomEvent.Reconnecting, () => this.setStatus('reconnecting'));
      room.on(RoomEvent.Reconnected, () => this.setStatus('connected'));
      room.on(RoomEvent.Disconnected, () => {
        // 3278: `disconnect()` nimmt `this.room` vorher weg — steht der Raum
        // hier noch, hat nicht der Call getrennt, sondern die SFU ist weg.
        const lost = this.room === room;
        if (lost) this.room = null;
        this.clearAllStreams();
        this.setStatus('disconnected');
        if (lost) this.callbacks.onLost?.();
      });
      room.on(RoomEvent.TrackSubscribed, (track, pub, participant) =>
        this.handleTrackSubscribed(track, pub, participant),
      );
      room.on(RoomEvent.TrackUnsubscribed, (track, pub, participant) =>
        this.handleTrackUnsubscribed(track, pub, participant),
      );
      room.on(RoomEvent.ParticipantDisconnected, (participant) =>
        this.handleParticipantDisconnected(participant),
      );

      // 6873: the node carries a moderator's mute out at the SFU too, and
      // LiveKit then switches our track off by itself — the call's screen reads it again.
      const switched = (pub: TrackPublication, participant: Participant) => {
        if (!participant.isLocal) return;
        // 6831: LiveKit mutes a microphone the moment it ends. Nobody switched
        // it off: the track keeps its "on", so the call says it is lost
        // (call-mic.ts) and the fresh one goes out unmuted. A mute of ours
        // (`switchPublication`: the person's, a moderator's) stays one.
        const lost = pub.source === Track.Source.Microphone && !this.muting ? pub.track?.mediaStreamTrack : undefined;
        if (pub.isMuted && lost?.readyState === 'ended') lost.enabled = true;
        ownTracksSwitched();
      };
      room.on(RoomEvent.TrackMuted, switched);
      room.on(RoomEvent.TrackUnmuted, switched);

      // 5764a: a house with a node line hands the node's ICE servers; with
      // them set, LiveKit takes none of the SFU's answer (makeRTCConfiguration).
      await connectInTime(room, room.connect(url, token, rtcConfig ? { rtcConfig } : undefined));
      this.room = room;

      await room.setE2EEEnabled(true);
    } catch (err) {
      this.setStatus('error', err instanceof Error ? err.message : 'Verbindungsfehler');
      throw err;
    }
  }

  /**
   * Frame-Key fuer eine Teilnehmer-Identitaet setzen. Eigene deviceId → eigener
   * Sender-Key (Verschluesselung); Fremd-deviceId → empfangener Sender-Key
   * (Entschluesselung). Mehrfach aufrufbar (Schluessel-Rotation nach Leave).
   */
  async setParticipantKey(identity: string, keyBytes: Uint8Array): Promise<void> {
    if (!this.keyProvider) return;
    await this.keyProvider.setKeyForParticipant(identity, keyBytes);
  }

  /** Lokale Audio/Video-Tracks publishen (gemeinsamer Stream wie im Mesh). */
  async publishTracks(localStream: MediaStream): Promise<void> {
    if (!this.room || this.room.state !== ConnectionState.Connected) return;

    for (const track of localStream.getAudioTracks()) await this.publishOwn('audio', track);
    for (const track of localStream.getVideoTracks()) await this.publishOwn('video', track);
  }

  /**
   * The microphone or camera out to the SFU, on or off as it is. 6831: a
   * track handed to LiveKit as it stands is switched ON by it — who had muted
   * themselves went live when the call moved to the video server. So one that
   * is off is muted before it is published.
   */
  private async publishOwn(kind: 'audio' | 'video', track: MediaStreamTrack): Promise<void> {
    const local = this.room?.localParticipant;
    if (!local) return;
    const on = track.enabled;
    const own = kind === 'audio' ? new LocalAudioTrack(track, track.getConstraints()) : new LocalVideoTrack(track, track.getConstraints());
    if (!on) await own.mute();
    await local.publishTrack(own, kind === 'audio'
      ? { source: Track.Source.Microphone }
      : { source: Track.Source.Camera, videoEncoding: VideoPresets.h720.encoding });
    // Switched while it was being published: the publication follows.
    if (track.enabled !== on) await this.switchPublication(kind, track.enabled);
  }

  /** Screen-Share-Track als eigene Quelle publishen. */
  async publishScreenTrack(track: MediaStreamTrack): Promise<void> {
    if (!this.room || this.room.state !== ConnectionState.Connected) return;
    this.screenPublication = await this.room.localParticipant.publishTrack(track, {
      source: Track.Source.ScreenShare,
    });
  }

  /** Screen-Share-Track wieder entfernen. */
  async unpublishScreenTrack(): Promise<void> {
    if (!this.room || !this.screenPublication) return;
    const mediaTrack = this.screenPublication.track?.mediaStreamTrack;
    if (mediaTrack) {
      try { await this.room.localParticipant.unpublishTrack(mediaTrack); } catch { /* ok */ }
    }
    this.screenPublication = null;
  }

  /**
   * 4893 — the camera into a running SFU call (a voice call becomes a video
   * call): publish it as the camera source; a publication that stands takes
   * the new track instead. Throws when it did not get out (7089: it came back
   * without a word while the room was reconnecting, and the camera counted as on).
   */
  async publishCameraTrack(track: MediaStreamTrack): Promise<void> {
    if (!this.room) throw new Error('no video server');
    for (const [, pub] of this.room.localParticipant.trackPublications) {
      if (pub.source === Track.Source.Camera && pub.track) {
        await this.switchPublication('video', track.enabled); // 6873
        await (pub.track as LocalTrack).replaceTrack(track);
        return;
      }
    }
    await this.publishOwn('video', track);
  }

  /** 4893 — the camera out of the SFU call: its publication goes, the others unsubscribe it. */
  async unpublishCameraTrack(): Promise<void> {
    if (!this.room) return;
    for (const [, pub] of this.room.localParticipant.trackPublications) {
      const mediaTrack = pub.source === Track.Source.Camera ? pub.track?.mediaStreamTrack : undefined;
      if (mediaTrack) {
        try { await this.room.localParticipant.unpublishTrack(mediaTrack); } catch { /* ok */ }
      }
    }
  }

  /**
   * 6873: the publication of the own microphone or camera follows its track.
   * One muted at the SFU (a moderator's mute) passes nothing on until it is
   * unmuted here, however loud the track; and LiveKit gives a track that takes
   * another's place the publication's on/off, not the track's own.
   * `mute`/`unmute` keep their order and do nothing when it is so already.
   */
  async switchPublication(kind: 'audio' | 'video', on: boolean): Promise<void> {
    const track = this.room?.localParticipant.getTrackPublication(kind === 'audio' ? Track.Source.Microphone : Track.Source.Camera)?.track;
    if (!track) return;
    if (on) { await (track as LocalTrack).unmute(); return; }
    this.muting += 1;
    try { await (track as LocalTrack).mute(); } finally { this.muting -= 1; }
  }

  /** 6873: whether the SFU holds the microphone of `identity` — ours without one — muted; null while none is published. */
  microphoneMuted(identity?: string): boolean | null {
    const who = identity === undefined ? this.room?.localParticipant : this.room?.remoteParticipants.get(identity);
    return who?.getTrackPublication(Track.Source.Microphone)?.isMuted ?? null;
  }

  /** 5204: the microphone track replaced (a fresh one after iOS stopped the capture). */
  async replaceMicTrack(newTrack: MediaStreamTrack): Promise<void> {
    if (!this.room) return;
    for (const [, pub] of this.room.localParticipant.trackPublications) {
      if (pub.source === Track.Source.Microphone && pub.track) {
        await this.switchPublication('audio', newTrack.enabled); // 6873
        await (pub.track as LocalTrack).replaceTrack(newTrack);
        return;
      }
    }
  }

  /** Kamera-Track tauschen (Kamera-Wechsel) ohne Renegotiation-Bruch. */
  async replaceCameraTrack(newTrack: MediaStreamTrack): Promise<void> {
    if (!this.room) return;
    for (const [, pub] of this.room.localParticipant.trackPublications) {
      if (pub.source === Track.Source.Camera && pub.track) {
        await this.switchPublication('video', newTrack.enabled); // 6873
        await (pub.track as LocalTrack).replaceTrack(newTrack);
        return;
      }
    }
  }

  /** Verbindung sauber trennen. */
  disconnect(): void {
    const room = this.room;
    // Erst loslassen, dann trennen: ihr `Disconnected` ist dann kein Verlust (3278).
    this.room = null;
    if (room) {
      try { void room.disconnect(false); } catch { /* ok */ }
    }
    this.keyProvider = null;
    this.screenPublication = null;
    this.clearAllStreams();
    this.setStatus('disconnected');
  }

  /**
   * 6743: how loud everybody else in the room is (0–1), by identity. LiveKit
   * names the speakers; whoever it does not name is silent.
   */
  audioLevels(): Map<string, number> {
    const levels = new Map<string, number>();
    this.room?.remoteParticipants.forEach((p) => {
      levels.set(p.identity, p.isSpeaking ? Math.max(p.audioLevel, SPEAKING_LEVEL) : 0);
    });
    return levels;
  }

  /** 5661d: the statistics of what arrives here from `identity`'s microphone, or null while nothing is subscribed. */
  async microphoneStats(identity: string): Promise<RTCStatsReport | null> {
    const track = this.room?.remoteParticipants.get(identity)?.getTrackPublication(Track.Source.Microphone)?.track;
    return (await (track as RemoteTrack | undefined)?.getRTCStatsReport()) ?? null;
  }

  /** 6802: the same for `identity`'s camera. */
  async cameraStats(identity: string): Promise<RTCStatsReport | null> {
    const track = this.room?.remoteParticipants.get(identity)?.getTrackPublication(Track.Source.Camera)?.track;
    return (await (track as RemoteTrack | undefined)?.getRTCStatsReport()) ?? null;
  }

  /**
   * 7089: what of the own camera reaches the SFU, for a test device's red:
   * whether it is published, switched off there or held back, what the track
   * itself says, and the packets sent.
   */
  async ownCamera(): Promise<{ sent: number; state: string }> {
    const pub = this.room?.localParticipant.getTrackPublication(Track.Source.Camera);
    const track = pub?.track as LocalTrack | undefined;
    if (!track) return { sent: 0, state: `not published, room ${this.room?.state ?? 'gone'}` };
    let sent = 0;
    (await track.getRTCStatsReport())?.forEach((s: { type?: string; packetsSent?: number }) => {
      if (s.type === 'outbound-rtp') sent += Number(s.packetsSent ?? 0);
    });
    const { readyState, muted, enabled } = track.mediaStreamTrack;
    const said = [
      `room ${this.room?.state}`, `track ${readyState}${muted ? ' muted' : ''}${enabled ? '' : ' off'}`,
      pub?.isMuted ? 'muted at the server' : '', track.isUpstreamPaused ? 'held back' : '', track.sender?.track ? '' : 'sender empty',
    ];
    return { sent, state: said.filter(Boolean).join(', ') };
  }

  /**
   * 5661an: the statistics of the whole connection to the SFU, or null. Unlike
   * a receiver's they name every address the SFU announced, not only the
   * chosen one (test devices, `house.node-call` step `sfu-sound`).
   */
  async connectionStats(): Promise<RTCStatsReport | null> {
    const pcs = this.room?.engine?.pcManager;
    return (await (pcs?.subscriber ?? pcs?.publisher)?.getStats()) ?? null;
  }

  // ── Privat ──────────────────────────────────────────────────────────────────

  private setStatus(status: LiveKitStatus, error?: string) {
    this.status = status;
    this.callbacks.onStatusChange(status, error);
  }

  private handleTrackSubscribed(
    track: RemoteTrack,
    pub: RemoteTrackPublication,
    participant: RemoteParticipant,
  ) {
    const identity = participant.identity;
    const mediaTrack = track.mediaStreamTrack;
    if (!mediaTrack) return;

    // Screen-Share ist eine eigene Quelle (kein „zweiter Video-Track"-Rateschritt
    // wie im Mesh — die SFU liefert die Source explizit).
    if (pub.source === Track.Source.ScreenShare) {
      const stream = new MediaStream([mediaTrack]);
      this.screenStreams.set(identity, stream);
      this.callbacks.onParticipantScreenShare(identity, stream);
      return;
    }

    let stream = this.streams.get(identity);
    if (!stream) stream = new MediaStream();
    stream.addTrack(mediaTrack);
    // Neuen Stream erzeugen, damit React/Overlay re-rendert.
    const fresh = new MediaStream(stream.getTracks());
    this.streams.set(identity, fresh);
    this.callbacks.onParticipantStream(identity, fresh);
  }

  private handleTrackUnsubscribed(
    track: RemoteTrack,
    pub: RemoteTrackPublication,
    participant: RemoteParticipant,
  ) {
    const identity = participant.identity;
    const mediaTrack = track.mediaStreamTrack;

    if (pub.source === Track.Source.ScreenShare) {
      this.screenStreams.delete(identity);
      this.callbacks.onParticipantScreenShare(identity, null);
      return;
    }

    const stream = this.streams.get(identity);
    if (!stream) return;
    if (mediaTrack) stream.removeTrack(mediaTrack);

    if (stream.getTracks().length === 0) {
      this.streams.delete(identity);
      this.callbacks.onParticipantStream(identity, null);
    } else {
      const fresh = new MediaStream(stream.getTracks());
      this.streams.set(identity, fresh);
      this.callbacks.onParticipantStream(identity, fresh);
    }
  }

  private handleParticipantDisconnected(participant: Participant) {
    const identity = participant.identity;
    this.streams.delete(identity);
    this.screenStreams.delete(identity);
    this.callbacks.onParticipantLeft(identity);
  }

  private clearAllStreams() {
    this.streams.clear();
    this.screenStreams.clear();
  }
}
