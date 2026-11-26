/**
 * 5196: record a voice message right in a sheet (Kreis › „Moment teilen" ›
 * „Aufnehmen" › Sprachnachricht) — the running clock around
 * `openVoiceRecorder`. Unlike the chat's recorder it sends nothing: `stop()`
 * hands the recording back as a data URL, and the sheet keeps it until
 * „Teilen" or drops it with the X.
 *
 * `start()` answers `true` when the microphone could not be opened, so the
 * sheet can say so plainly.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { openVoiceRecorder, type VoiceRecorder } from "@/app/lib/voice-recorder";

export interface VoiceCapture {
  recording: boolean;
  seconds: number;
  /** Opens the microphone and starts; `true` = it could not be opened. */
  start: () => Promise<boolean>;
  /** Ends the recording; the data URL, or `null` when it was too short. */
  stop: () => Promise<string | null>;
  /** Ends it and keeps nothing. */
  cancel: () => void;
}

export function useVoiceCapture(): VoiceCapture {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<VoiceRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startingRef = useRef(false);

  const endClock = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    recorderRef.current = null;
    setRecording(false);
    setSeconds(0);
  }, []);

  const start = useCallback(async (): Promise<boolean> => {
    if (recorderRef.current || startingRef.current) return false;
    startingRef.current = true;
    const recorder = await openVoiceRecorder();
    startingRef.current = false;
    if (!recorder) return true;
    recorderRef.current = recorder;
    setRecording(true);
    setSeconds(0);
    timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    return false;
  }, []);

  const stop = useCallback(async (): Promise<string | null> => {
    const recorder = recorderRef.current;
    if (!recorder) return null;
    endClock();
    const blob = await recorder.stop();
    if (!blob) return null;
    return new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }, [endClock]);

  const cancel = useCallback(() => {
    recorderRef.current?.cancel();
    endClock();
  }, [endClock]);

  // Closing the sheet mid-recording leaves no microphone open.
  useEffect(() => () => {
    recorderRef.current?.cancel();
    if (timerRef.current) clearInterval(timerRef.current);
  }, []);

  return { recording, seconds, start, stop, cancel };
}
