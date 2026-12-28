import { useCallback, useEffect, useRef, useState } from "react";
import { logDiag } from "@/app/lib/diagnostics";
import { recordedFile } from "@/app/lib/mp4-length";
import { VOICE_AUDIO_CONSTRAINTS, voiceRecorderMime } from "@/app/lib/voice-recorder";

/**
 * Sprachnotiz aufnehmen — gekapselt als Hook, damit kein Screen die
 * MediaRecorder-Mechanik erneut selbst verdrahtet.
 *
 * Liefert die fertige Aufnahme als DataURL; wo sie landet, entscheidet der
 * Aufrufer (im Tagebuch: lokale IndexedDB, nichts verlässt das Gerät).
 *
 * Sensor-Sonde: gemeldet wird NUR die Tatsache, dass das Mikrofon angefragt/
 * gestartet wurde — nie der Inhalt der Aufnahme (Inhalt bliebe sonst im
 * Mitschnitt stehen).
 */
export interface VoiceRecorder {
  recording: boolean;
  /** Laufzeit in Sekunden (für die Anzeige). */
  seconds: number;
  /**
   * `false` = Mikrofon nicht verfügbar oder abgelehnt — or the start was
   * cancelled while the microphone was still being asked for. A second call
   * while one is starting or running does nothing and answers `true`.
   */
  start: () => Promise<boolean>;
  /** Beendet die Aufnahme. */
  stop: () => Promise<VoiceStopResult>;
  /** Bricht ab und verwirft die Aufnahme restlos. */
  cancel: () => void;
}

/**
 * What came out of `stop()`: the recording, or why there is none — `short`
 * (a slip of the finger) and `unreadable` (the recorded bytes could not be
 * turned into a file, e.g. out of memory) need different sentences.
 */
export type VoiceStopResult =
  | { dataUrl: string }
  | { dataUrl: null; reason: "short" | "unreadable" };

/** Kürzer als das ist keine Sprachnotiz, sondern ein Verklicker. */
const MIN_BLOB_BYTES = 1000;

export function useVoiceRecorder(): VoiceRecorder {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  /** Makes the file of the running recording. */
  const fileOfRef = useRef<ReturnType<typeof recordedFile> | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mimeRef = useRef<string>("audio/webm");
  /** A start is under way (the microphone prompt may take seconds). */
  const startingRef = useRef(false);
  /** Moved on by every cancel/unmount: a start that comes back for an earlier
   *  round releases its microphone at once instead of recording unseen. */
  const roundRef = useRef({ n: 0 });

  const clearTimer = () => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  };

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const start = useCallback(async (): Promise<boolean> => {
    // Re-entry: a second tap while the prompt is open would open a second
    // stream, and the first one would never be stopped.
    if (startingRef.current || recorderRef.current) return true;
    startingRef.current = true;
    const round = roundRef.current.n;
    try {
      logDiag("sensors", "microphone requested (diary)");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS }); // 5438: rate wish, see voice-recorder.ts
      if (round !== roundRef.current.n) {
        // Cancelled (composer closed, screen left) while asking: never keep it open.
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = voiceRecorderMime();
      mimeRef.current = mimeType;
      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;
      fileOfRef.current = recordedFile(recorder);
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.start(100); // 100-ms-Takt, damit regelmäßig Daten anfallen

      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      logDiag("sensors", "microphone started (diary)");
      return true;
    } catch {
      logDiag("sensors", "microphone unavailable (diary)");
      if (round === roundRef.current.n) {
        stopStream();
        recorderRef.current = null;
      }
      return false;
    } finally {
      startingRef.current = false;
    }
  }, []);

  const stop = useCallback(async (): Promise<VoiceStopResult> => {
    clearTimer();
    setRecording(false);
    setSeconds(0);
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") {
      stopStream();
      recorderRef.current = null;
      return { dataUrl: null, reason: "short" };
    }
    const mimeType = mimeRef.current;
    const result = await new Promise<VoiceStopResult>((resolve) => {
      recorder.onstop = async () => {
        stopStream();
        const chunks = chunksRef.current;
        chunksRef.current = [];
        const blob = await (fileOfRef.current ?? recordedFile(recorder))(chunks, mimeType);
        if (blob.size < MIN_BLOB_BYTES) { resolve({ dataUrl: null, reason: "short" }); return; }
        try {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === "string"
            ? { dataUrl: reader.result }
            : { dataUrl: null, reason: "unreadable" });
          reader.onerror = () => resolve({ dataUrl: null, reason: "unreadable" });
          reader.readAsDataURL(blob);
        } catch {
          resolve({ dataUrl: null, reason: "unreadable" });
        }
      };
      recorder.stop();
    });
    recorderRef.current = null;
    logDiag("sensors", "microphone stopped (diary)");
    return result;
  }, []);

  const cancel = useCallback((): void => {
    roundRef.current.n++;
    clearTimer();
    setRecording(false);
    setSeconds(0);
    const recorder = recorderRef.current;
    // Every composer close calls this; only a real stop belongs in the log.
    const active = !!(recorder || streamRef.current);
    if (recorder && recorder.state === "recording") {
      // Erst die Handler kappen, DANN stoppen — sonst feuert `onstop` und die
      // abgebrochene Aufnahme würde trotzdem verwertet.
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.stop();
    }
    stopStream();
    recorderRef.current = null;
    chunksRef.current = [];
    if (active) logDiag("sensors", "microphone stopped (diary)");
  }, []);

  // Beim Verlassen nichts offen lassen — das Mikrofon wird freigegeben.
  useEffect(() => {
    const round = roundRef.current;
    return () => {
      round.n++;
      if (timerRef.current) clearInterval(timerRef.current);
      const recorder = recorderRef.current;
      if (recorder && recorder.state === "recording") {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return { recording, seconds, start, stop, cancel };
}
