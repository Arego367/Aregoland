/**
 * 5196: a voice recorder that sends nothing. It opens the microphone, records,
 * and on `stop()` hands the recording back as a Blob — what becomes of it is
 * the caller's (Kreis › „Moment teilen" keeps it in the sheet until „Teilen").
 * The bytes stay in memory on this device; nothing is stored or sent here.
 *
 * `openVoiceRecorder()` answers `null` when the microphone could not be opened
 * (refused, missing, taken by another app, or no MediaRecorder in this
 * WebView), so the caller can say so plainly instead of nothing happening.
 */
import { logDiag } from "@/app/lib/diagnostics";
import { recordedFile } from "@/app/lib/mp4-length";

/** Below this a recording is a slip of the finger, not a message (the chat's bound). */
export const VOICE_MIN_BYTES = 1000;

/**
 * 5435: what the recorder asks of the microphone. Linux WebKitGTK (2.52) sets
 * the recorder's audio caps from the track's sample rate; a microphone that
 * names none (the test bench's virtual one: `sampleRate` 0) gives caps of rate
 * 0, the recorder's pipeline never links and 1.5 s hand back no bytes at all.
 * Asking for 48 kHz — a wish, not a demand, so no browser refuses a microphone
 * for it — gives the track a rate there (measured: 0 → 25 KB in 1.5 s).
 */
export const VOICE_AUDIO_CONSTRAINTS: MediaTrackConstraints = { sampleRate: 48000 };

/** The recording type this WebView offers: Opus in WebM, else WebM, else MP4 (Safari). */
export function voiceRecorderMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "audio/webm";
  if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) return "audio/webm;codecs=opus";
  if (MediaRecorder.isTypeSupported("audio/webm")) return "audio/webm";
  return "audio/mp4";
}

export interface VoiceRecorder {
  /** Ends the recording and lets the microphone go; `null` when it was too short. */
  stop: () => Promise<Blob | null>;
  /** Ends it, lets the microphone go and keeps nothing. */
  cancel: () => void;
}

/**
 * `minBytes` is the bound below which `stop()` answers `null` — the chat's
 * bound for people; the test step lowers it to 1 because a test bench's
 * virtual microphone is silent and yields under 1000 bytes in 1.5 s (5376).
 */
export async function openVoiceRecorder(minBytes: number = VOICE_MIN_BYTES): Promise<VoiceRecorder | null> {
  if (typeof MediaRecorder === "undefined" || typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return null;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS });
  } catch {
    return null;
  }
  // 571 sensors probe: the microphone is on while this recorder lives.
  logDiag("sensors", "mic on (moment voice)");
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stream.getTracks().forEach((track) => track.stop());
    logDiag("sensors", "mic off (moment voice)");
  };
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: voiceRecorderMime() });
  } catch {
    release();
    return null;
  }
  const fileOf = recordedFile(recorder);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  recorder.start(100);

  return {
    stop: async () => {
      const mime = recorder.mimeType || voiceRecorderMime();
      if (recorder.state !== "inactive") {
        await new Promise<void>((resolve) => {
          recorder.onstop = () => resolve();
          recorder.stop();
        });
      }
      release();
      const blob = await fileOf(chunks, mime.split(";")[0]);
      chunks.length = 0;
      return blob.size < minBytes ? null : blob;
    },
    cancel: () => {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
      chunks.length = 0;
      release();
    },
  };
}
