/**
 * MediaStream-Manager — getUserMedia, Kamera-Wechsel, Mic/Cam Toggle
 *
 * Besitzt den lokalen MediaStream (Audio + Video).
 * Kein Signaling, kein RTCPeerConnection — das bleibt beim Call-Manager.
 *
 * Nutzung:
 *   const msm = new MediaStreamManager();
 *   const { stream, cameraProblem } = await msm.acquire('video');
 *   msm.toggleMic();
 *   msm.toggleCamera();
 *   await msm.switchCamera();   // Front ↔ Back (Mobile)
 *   msm.cleanup();
 */

import { logCallDiag } from '@/app/lib/call-diagnostics';
import { logDiag } from '@/app/lib/diagnostics';
import { testCallsSilent } from '@/app/lib/test-app';
import { betweenCameras, ownTracksSwitched, switchOwnTrack } from '@/app/lib/call-track-switch';
import { cameraProblemOf, type CameraProblem } from '@/app/lib/camera-problem';

export type MediaKind = 'audio' | 'video';

/** 6964: the camera that runs after front ↔ back; `refused` — why it is still the old one. */
export interface CameraSwitch {
  track: MediaStreamTrack;
  refused: unknown;
}

export interface AcquireResult {
  stream: MediaStream;
  /** 6809: asked for with a camera, but got without one — and why. */
  cameraProblem: CameraProblem | null;
}

/**
 * Audio-Constraints fuer VoIP-Qualitaet:
 * - echoCancellation: verhindert Rueckkopplung bei Lautsprecher-Nutzung
 * - noiseSuppression: filtert Hintergrundgeraeusche (Tastatur, Luefter)
 * - autoGainControl: false — verhindert AGC-Pumpen bei Gruppencalls,
 *   wo wechselnde Sprecher sonst Lautstaerke-Spruenge verursachen
 */
const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
};

/** 3572 — how long getUserMedia may stay pending before the trail names it. */
export const MEDIA_PENDING_NOTE_MS = 8000;

/**
 * 3951 — how long the permission state may take to answer before the line is
 * written without it.
 */
export const PERMISSION_ANSWER_MS = 2000;

/**
 * 3572 — a getUserMedia that hangs is almost always the browser's own
 * permission prompt that nobody answers (Safari asks per site; Chromium test
 * roles never ask). If `pending` has not settled after `waitMs`, one call-trail
 * line says so, with the microphone permission state the browser reports —
 * the red scenario then names the prompt instead of ending at „anfordern".
 * 3951: the Mac app with a broken audio server hung in getUserMedia for 90 s
 * and its permission query never answered either — the line waited on it and
 * never came. After `answerMs` it is written with „keine Antwort".
 */
export function notePendingMedia(
  pending: Promise<unknown>,
  waitMs: number = MEDIA_PENDING_NOTE_MS,
  query: () => Promise<string> = micPermissionState,
  answerMs: number = PERMISSION_ANSWER_MS,
): void {
  let settled = false;
  const done = () => { settled = true; clearTimeout(timer); };
  pending.then(done, done);
  const ask = () => Promise.race([
    query(),
    new Promise<string>((resolve) => setTimeout(() => resolve('keine Antwort'), answerMs)),
  ]);
  const timer = setTimeout(() => {
    if (settled) return;
    void ask().catch(() => 'unbekannt').then((state) => {
      if (settled) return;
      logCallDiag('getUserMedia wartet', `seit ${Math.round(waitMs / 1000)} s, Mikrofon-Freigabe=${state}${state === 'prompt' ? ' (Browser-Abfrage offen)' : ''}`);
    });
  }, waitMs);
}

async function micPermissionState(): Promise<string> {
  const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
  if (!perms?.query) return 'unbekannt';
  const status = await perms.query({ name: 'microphone' as PermissionName });
  return status.state;
}

/**
 * 3574 — true when the browser already says the camera is refused for this
 * site. Safari then refuses every later request of the page too (also the
 * microphone-only fallback after a refused audio+video request), so a video
 * call has to ask for the microphone alone from the start.
 */
export async function cameraRefused(
  query: () => Promise<string> = cameraPermissionState,
  answerMs: number = PERMISSION_ANSWER_MS,
): Promise<boolean> {
  // 4406: Chrome's permission query can stay unanswered (a starved page,
  // chrome-laptop 06.11) — without a limit the call hung before it ever asked
  // for the camera. No answer in time counts as not refused, and the trail says so.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const state = await Promise.race([
      query(),
      new Promise<string>((resolve) => { timer = setTimeout(() => resolve(NO_PERMISSION_ANSWER), answerMs); }),
    ]);
    if (state === NO_PERMISSION_ANSWER) logCallDiag('Kamera-Freigabe ohne Antwort', `nach ${Math.round(answerMs / 1000)} s — Kamera wird trotzdem angefragt`);
    return state === 'denied';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const NO_PERMISSION_ANSWER = 'keine Antwort';

async function cameraPermissionState(): Promise<string> {
  const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
  if (!perms?.query) return 'unbekannt';
  const status = await perms.query({ name: 'camera' as PermissionName });
  return status.state;
}

/** Wraps one getUserMedia call so a hang shows in the call trail (3572). */
function getUserMediaNoted(constraints: MediaStreamConstraints): Promise<MediaStream> {
  const pending = navigator.mediaDevices.getUserMedia(constraints);
  notePendingMedia(pending);
  return pending;
}

/** 2943 — acquire() was overtaken by cleanup(); the late stream is already stopped. */
export class MediaAcquireCancelledError extends Error {
  constructor() {
    super('media acquire cancelled');
    this.name = 'MediaAcquireCancelledError';
  }
}

export class MediaStreamManager {
  private stream: MediaStream | null = null;
  private currentFacingMode: 'user' | 'environment' = 'user';
  // 2943 — bumped by every cleanup(); lets a pending acquire() notice it was cancelled.
  private gen = 0;
  /** 6964 — settles when the running front ↔ back is through. */
  private switching: Promise<void> | null = null;

  // ── Stream anfordern ──────────────────────────────────────────────────────

  /**
   * getUserMedia anfordern. Bei Video-Anfrage mit Kamera-Fallback auf Audio-only.
   * Wirft bei Audio-Fehler (= kein Mikrofon) direkt.
   */
  async acquire(kind: MediaKind): Promise<AcquireResult> {
    this.cleanup();
    // 2943 — cleanup() bumps the generation. A cleanup() that runs while
    // getUserMedia is still pending (hangup during the permission prompt) must
    // win: the late stream is stopped instead of being kept (mic/camera on).
    const myGen = this.gen;

    let cameraProblem: CameraProblem | null = null;
    let stream: MediaStream;

    if (kind === 'video' && await cameraRefused()) {
      if (this.gen !== myGen) throw new MediaAcquireCancelledError();
      logCallDiag('Kamera nicht freigegeben — nur Ton', 'Kamera-Freigabe=denied');
      stream = await getUserMediaNoted({ audio: AUDIO_CONSTRAINTS });
      cameraProblem = 'refused';
      logDiag('sensors', 'mic on (call, no camera)');
    } else if (kind === 'video') {
      try {
        console.log('[MediaStreamManager] getUserMedia — audio + video');
        stream = await getUserMediaNoted({
          audio: AUDIO_CONSTRAINTS,
          video: { facingMode: this.currentFacingMode },
        });
        // 571 sensors-Sonde: Kamera + Mikrofon an (Anruf). Nur die Tatsache.
        logDiag('sensors', 'camera + mic on (call)', `facing=${this.currentFacingMode}`);
      } catch (videoErr) {
        if (this.gen !== myGen) throw new MediaAcquireCancelledError();
        console.warn('[MediaStreamManager] Kamera nicht verfügbar, Fallback auf Audio:', videoErr);
        logCallDiag('Kamera nicht verfügbar — Fallback auf nur Ton', String(videoErr));
        stream = await getUserMediaNoted({ audio: AUDIO_CONSTRAINTS });
        cameraProblem = cameraProblemOf(videoErr);
        logDiag('sensors', 'mic on (call, no camera)');
      }
    } else {
      console.log('[MediaStreamManager] getUserMedia — audio only');
      stream = await getUserMediaNoted({ audio: AUDIO_CONSTRAINTS });
      logDiag('sensors', 'mic on (call)');
    }

    if (this.gen !== myGen) {
      stream.getTracks().forEach((t) => t.stop());
      logDiag('sensors', 'camera/mic off (call, cancelled during acquire)');
      throw new MediaAcquireCancelledError();
    }
    this.stream = stream;
    // 5144 (Aras): on a test device every call — 1:1 and group — starts with the
    // microphone off, right at the source, so no screen can forget it. Two test
    // phones side by side fed back into a loud howl at night. The track stays
    // live and keeps sending silence: the scenarios' rising audio bytes (5021d)
    // still prove the line; clones of this stream (739ae fan-out) inherit it.
    if (testCallsSilent()) stream.getAudioTracks().forEach((t) => { t.enabled = false; });

    console.log(
      '[MediaStreamManager] Stream erhalten — Tracks:',
      stream.getTracks().map((t) => `${t.kind}:${t.label}`).join(', '),
    );

    return { stream, cameraProblem };
  }

  /**
   * 739ae: Einen bereits angeforderten Stream als eigenen übernehmen (Multi-Device-
   * Fan-out: der Orchestrator ruft getUserMedia EINMAL und verteilt Klone an die
   * Ziel-Manager). Ab hier gehört der Stream diesem Manager — cleanup() stoppt
   * seine Tracks wie bei einem selbst angeforderten. Kein Sensor-Log: die
   * „mic on"-Zeile hat der eine echte getUserMedia-Aufruf schon geschrieben.
   */
  adopt(stream: MediaStream): void {
    this.cleanup();
    this.stream = stream;
  }

  // ── Mic Toggle ────────────────────────────────────────────────────────────

  /** Mikrofon ein/aus (track.enabled), kein Stream-Neustart. Gibt neuen State zurück. */
  toggleMic(): boolean {
    return this.switchTrack('audio', !this.isMicEnabled());
  }

  /** 6873: the one place that switches the call's microphone or camera track. Answers whether it is on now. */
  switchTrack(kind: MediaKind, on: boolean): boolean {
    const track = (kind === 'audio' ? this.stream?.getAudioTracks() : this.stream?.getVideoTracks())?.[0];
    if (!track) return false;
    switchOwnTrack(track, on);
    console.log(`[MediaStreamManager] ${kind === 'audio' ? 'Mic' : 'Camera'} switched:`, on ? 'on' : 'off');
    return on;
  }

  /** Gibt true zurück wenn Mikrofon aktiv. */
  isMicEnabled(): boolean {
    return this.stream?.getAudioTracks()[0]?.enabled ?? false;
  }

  /**
   * 5204 — the microphone again in a running call: iOS stopped the capture
   * (an audio session interruption — the CallKit report the shell must make
   * for every VoIP push, also one for a call the page has already taken) and
   * WebKit leaves the track muted for good. A fresh microphone track replaces
   * it in the call's stream and keeps the old one's on/off (the test devices'
   * rule 5144 and the person's own mute stay as they were); the old one is
   * stopped. Throws when the microphone is refused; a cleanup() meanwhile
   * stops the late track and throws `MediaAcquireCancelledError`.
   */
  async micAgain(): Promise<MediaStreamTrack> {
    const stream = this.stream;
    if (!stream) throw new MediaAcquireCancelledError();
    const old = stream.getAudioTracks()[0];
    const myGen = this.gen;
    const got = await getUserMediaNoted({ audio: AUDIO_CONSTRAINTS });
    const track = got.getAudioTracks()[0];
    if (myGen !== this.gen || this.stream !== stream || !track) {
      got.getTracks().forEach((t) => t.stop());
      throw new MediaAcquireCancelledError();
    }
    if (old) {
      track.enabled = old.enabled;
      old.stop();
      stream.removeTrack(old);
    }
    stream.addTrack(track);
    logDiag('sensors', 'mic again (call)');
    return track;
  }

  // ── Camera Toggle ─────────────────────────────────────────────────────────

  /** Kamera ein/aus (track.enabled), kein Stream-Neustart. Gibt neuen State zurück. */
  toggleCamera(): boolean {
    return this.switchTrack('video', !this.isCameraEnabled());
  }

  /** Gibt true zurück wenn Kamera aktiv. */
  isCameraEnabled(): boolean {
    return this.stream?.getVideoTracks()[0]?.enabled ?? false;
  }

  // ── 4893: Kamera mitten im Anruf an/aus ─────────────────────────────────

  /**
   * 4893 — the camera into a running call (a voice call becomes a video call,
   * or the camera comes back after `cameraOff`). Asks for the camera only; the
   * new track joins the call's stream. Throws when the camera is refused or
   * missing; a cleanup() meanwhile (hang-up during the prompt) stops the late
   * track and throws `MediaAcquireCancelledError`.
   */
  async cameraOn(): Promise<MediaStreamTrack> {
    const stream = this.stream;
    if (!stream) throw new MediaAcquireCancelledError();
    const switching = this.switching;
    if (switching) {
      // 6964: a phone opens one camera at a time — the switch ends first.
      await switching;
      if (this.stream !== stream) throw new MediaAcquireCancelledError();
    }
    const live = stream.getVideoTracks().find((t) => t.readyState === 'live');
    if (live) { switchOwnTrack(live, true); return live; }
    const myGen = this.gen;
    const got = await getUserMediaNoted({ video: { facingMode: this.currentFacingMode } });
    const track = got.getVideoTracks()[0];
    if (myGen !== this.gen || this.stream !== stream || !track) {
      got.getTracks().forEach((t) => t.stop());
      throw new MediaAcquireCancelledError();
    }
    stream.getVideoTracks().forEach((t) => stream.removeTrack(t));
    stream.addTrack(track);
    logDiag('sensors', 'camera on (call)', `facing=${this.currentFacingMode}`);
    return track;
  }

  /**
   * 4893 — the camera out of a running call: its track is stopped (the camera
   * is free, its light goes out) and leaves the stream; the microphone runs on.
   * Answers whether a camera was on.
   */
  cameraOff(): boolean {
    const stream = this.stream;
    const tracks = stream?.getVideoTracks() ?? [];
    if (!stream || tracks.length === 0) return false;
    tracks.forEach((t) => { t.stop(); stream.removeTrack(t); });
    logDiag('sensors', 'camera off (call)');
    ownTracksSwitched();
    return true;
  }

  // ── Kamera-Wechsel (Front ↔ Back) ────────────────────────────────────────

  /**
   * Front ↔ back; the microphone runs on. Answers the camera now in the
   * stream, for the lines to the others — null without a camera to change.
   *
   * 6964: the running camera is stopped BEFORE the other one is asked for. Many
   * phones open only one at a time: a Galaxy A17 refused the second with
   * NotReadableError as long as the first ran, so the switch never worked there.
   * Is the other one refused, the first is fetched again and comes back with
   * the reason in `refused`. Is that one gone too, this throws, and the stopped
   * track stays in the stream until the caller turns the camera off.
   * 6809: a hang-up or „Kamera aus" meanwhile stops the late track and throws
   * `MediaAcquireCancelledError`. A second tap while one switch runs does nothing.
   */
  async switchCamera(): Promise<CameraSwitch | null> {
    const stream = this.stream;
    const old = stream?.getVideoTracks()[0];
    if (!stream || !old || this.switching) return null;
    const run = this.otherCamera(stream, old);
    this.switching = run.then(() => {}, () => {});
    betweenCameras(old, true);
    try {
      return await run;
    } finally {
      this.switching = null;
      betweenCameras(old, false);
    }
  }

  private async otherCamera(stream: MediaStream, old: MediaStreamTrack): Promise<CameraSwitch> {
    const before = this.currentFacingMode;
    const other = before === 'user' ? 'environment' : 'user';
    const open = async (facingMode: 'user' | 'environment') => {
      const wanted = () => this.stream === stream && stream.getVideoTracks().includes(old);
      if (!wanted()) throw new MediaAcquireCancelledError();
      const got = await getUserMediaNoted({ video: { facingMode } });
      const track = got.getVideoTracks()[0];
      if (!track || !wanted()) {
        got.getTracks().forEach((t) => t.stop());
        throw new MediaAcquireCancelledError();
      }
      track.enabled = old.enabled;
      stream.removeTrack(old);
      stream.addTrack(track);
      this.currentFacingMode = facingMode;
      logDiag('sensors', 'camera switched (call)', `facing=${facingMode}`);
      return track;
    };
    old.stop();
    try {
      return { track: await open(other), refused: null };
    } catch (refused) {
      if (refused instanceof MediaAcquireCancelledError) throw refused;
      return { track: await open(before), refused };
    }
  }

  // ── Getter ────────────────────────────────────────────────────────────────

  /** Aktuellen lokalen Stream holen (oder null). */
  getStream(): MediaStream | null {
    return this.stream;
  }

  /** Gibt alle aktuellen Tracks zurück. */
  getTracks(): MediaStreamTrack[] {
    return this.stream?.getTracks() ?? [];
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  /** Alle Tracks stoppen und Stream freigeben. */
  cleanup(): void {
    this.gen++;
    if (!this.stream) return;
    const kinds = this.stream.getTracks().map((t) => t.kind);
    this.stream.getTracks().forEach((t) => {
      t.stop();
      console.log('[MediaStreamManager] Track gestoppt:', t.kind, t.label);
    });
    this.stream = null;
    // 571 sensors-Sonde: Kamera/Mikrofon wieder freigegeben.
    logDiag('sensors', 'camera/mic off (call)', `had=${kinds.join('+') || 'none'}`);
  }
}
