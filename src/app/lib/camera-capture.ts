/**
 * 5365: the camera on a device without a camera app (PC, Mac, Linux, a browser
 * on a desktop) — the pieces the chat's camera and „Neuer Moment" › „Aufnehmen"
 * share. Nothing here sends or stores anything: a photo or a video stays in
 * memory and goes back to the caller, which keeps it until the person sends it.
 */
import { PHOTO_MAX_EDGE } from "@/app/lib/moments";

export type CameraMode = "photo" | "video";

/** What the viewfinder asks of the camera: the photo takes video only, the video also the microphone. */
export function cameraConstraints(mode: CameraMode): MediaStreamConstraints {
  const video: MediaTrackConstraints = { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } };
  return mode === "video" ? { video, audio: true } : { video };
}

/** Does this device name at least one camera? `false` where it cannot be asked. */
export async function hasVideoInput(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return false;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.some((d) => d.kind === "videoinput");
  } catch {
    return false;
  }
}

/**
 * The frame the viewfinder shows now, scaled down to PHOTO_MAX_EDGE — the same
 * edge as every other photo of the app. `null` while the video has no frame yet.
 */
export function grabPhotoFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The video recording type this WebView offers: VP8+Opus in WebM, else WebM, else MP4 (Safari). */
export function cameraRecorderMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "video/webm";
  if (MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")) return "video/webm;codecs=vp8,opus";
  if (MediaRecorder.isTypeSupported("video/webm")) return "video/webm";
  return "video/mp4";
}

/**
 * The i18n key of the sentence for a camera that did not open, by the error's
 * name (design 5365): refused, taken by another app, or no camera there.
 * Anything else gets the chat's plain „could not be opened".
 */
export function cameraRefusalKey(error: unknown, mode: CameraMode): string {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") return mode === "video" ? "kreis.cameraRefusedVideo" : "kreis.cameraRefusedPhoto";
  if (name === "NotReadableError" || name === "TrackStartError") return "kreis.cameraBusy";
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return "kreis.cameraNotFound";
  return "chat.camera.openFailed";
}
