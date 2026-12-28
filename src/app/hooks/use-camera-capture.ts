/**
 * 5365: „Neuer Moment" › „Aufnehmen" › Foto / Video on a device without a
 * camera app — the camera opened in the app's own viewfinder
 * (`CameraViewfinder`). A photo is the shown frame, a video a MediaRecorder
 * recording of camera and microphone; either goes back to the caller as a
 * File, through the same path as a picked one. Nothing is sent or stored here:
 * the bytes stay in memory until the page shares them or drops them.
 *
 * `useCameraHere()` says whether the device names a camera now, and asks
 * again on `devicechange`, so a plugged-in webcam shows up in the menu.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { canvasBlob } from "@/app/lib/canvas-blob";
import { logDiag } from "@/app/lib/diagnostics";
import { recordedFile } from "@/app/lib/mp4-length";
import { cameraConstraints, cameraRecorderMime, cameraRefusalKey, grabPhotoFrame, hasVideoInput, type CameraMode } from "@/app/lib/camera-capture";

/** `true` while the device names at least one camera; only asked where `enabled`. */
export function useCameraHere(enabled: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !navigator.mediaDevices) return;
    let alive = true;
    const check = () => { void hasVideoInput().then((yes) => { if (alive) setHere(yes); }); };
    check();
    navigator.mediaDevices.addEventListener?.("devicechange", check);
    return () => {
      alive = false;
      navigator.mediaDevices.removeEventListener?.("devicechange", check);
    };
  }, [enabled]);
  return enabled && here;
}

export interface CameraCapture {
  /** The open viewfinder's mode, `null` while it is closed. */
  mode: CameraMode | null;
  stream: MediaStream | null;
  recording: boolean;
  seconds: number;
  /** Opens the camera; the i18n key of the refusal when it did not open, else `null`. */
  open: (mode: CameraMode) => Promise<string | null>;
  /** The shutter: photo → taken and closed; video → start, or stop and closed. */
  shutter: (video: HTMLVideoElement) => void;
  /** X / Esc: closes and keeps nothing, also mid-recording. */
  close: () => void;
}

function baseMime(mime: string): string {
  return mime.split(";")[0].trim() || "video/webm";
}

export function useCameraCapture(onTaken: (file: File) => void): CameraCapture {
  const [mode, setMode] = useState<CameraMode | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  /** Makes the file of the running recording. */
  const fileOfRef = useRef<ReturnType<typeof recordedFile> | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const openingRef = useRef(false);
  const onTakenRef = useRef(onTaken);
  onTakenRef.current = onTaken;

  const endRecorder = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      if (rec.state !== "inactive") { try { rec.stop(); } catch { /* already ended */ } }
    }
    chunksRef.current = [];
    setRecording(false);
    setSeconds(0);
  }, []);

  const close = useCallback(() => {
    endRecorder();
    const s = streamRef.current;
    streamRef.current = null;
    if (s) {
      s.getTracks().forEach((track) => track.stop());
      logDiag("sensors", "camera off (moment)");
    }
    setStream(null);
    setMode(null);
  }, [endRecorder]);

  const open = useCallback(async (next: CameraMode): Promise<string | null> => {
    if (streamRef.current || openingRef.current) return null;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "kreis.cameraNotFound";
    openingRef.current = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia(cameraConstraints(next));
      streamRef.current = s;
      setStream(s);
      setMode(next);
      // 571 sensors probe: the camera (and for a video the microphone) is on.
      logDiag("sensors", `camera on (moment ${next})`);
      return null;
    } catch (error) {
      return cameraRefusalKey(error, next);
    } finally {
      openingRef.current = false;
    }
  }, []);

  const shutter = useCallback((video: HTMLVideoElement) => {
    const s = streamRef.current;
    if (!s || !mode) return;
    if (mode === "photo") {
      const canvas = grabPhotoFrame(video);
      if (!canvas) return;
      close();
      const blob = canvasBlob(canvas, "image/jpeg", 0.85);
      if (blob) onTakenRef.current(new File([blob], `foto_${Date.now()}.jpg`, { type: "image/jpeg" }));
      return;
    }
    const running = recorderRef.current;
    if (running) {
      // Stop: the last chunk comes with `stop`; then the file goes to the page
      // and only then the camera and microphone go.
      const chunks = chunksRef.current;
      chunksRef.current = [];
      const fileOf = fileOfRef.current ?? recordedFile(running);
      const mime = baseMime(running.mimeType || cameraRecorderMime());
      streamRef.current = null;
      running.onstop = async () => {
        s.getTracks().forEach((track) => track.stop());
        logDiag("sensors", "camera off (moment)");
        const blob = await fileOf(chunks, mime);
        const ext = mime === "video/mp4" ? "mp4" : "webm";
        if (blob.size > 0) onTakenRef.current(new File([blob], `video_${Date.now()}.${ext}`, { type: mime }));
      };
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      recorderRef.current = null;
      try { running.stop(); } catch { running.onstop?.(new Event("stop")); }
      setRecording(false);
      setSeconds(0);
      setStream(null);
      setMode(null);
      return;
    }
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(s, { mimeType: cameraRecorderMime() });
    } catch {
      try { rec = new MediaRecorder(s); } catch { return; }
    }
    fileOfRef.current = recordedFile(rec);
    const chunks: Blob[] = [];
    chunksRef.current = chunks;
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    rec.start(250);
    recorderRef.current = rec;
    setRecording(true);
    setSeconds(0);
    timerRef.current = setInterval(() => setSeconds((n) => n + 1), 1000);
  }, [mode, close]);

  // Leaving the page with the viewfinder open leaves no camera on.
  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    const rec = recorderRef.current;
    if (rec) { rec.ondataavailable = null; rec.onstop = null; if (rec.state !== "inactive") { try { rec.stop(); } catch { /* ended */ } } }
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  return { mode, stream, recording, seconds, open, shutter, close };
}
