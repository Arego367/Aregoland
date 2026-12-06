/**
 * 5365: the one viewfinder of the app — the chat's camera and „Neuer Moment" ›
 * „Aufnehmen" › Foto / Video on a device without a camera app. It draws the
 * live picture over the whole window, the X top right and the round shutter at
 * the bottom; what a tap on the shutter does is the caller's. In video mode the
 * shutter carries a red dot (start) or, while recording, a red square (stop),
 * and a red pill with the running time stands at the top.
 *
 * It stands in `document.body`, over everything. The X, Esc and the device back close it. The stream belongs to the caller,
 * which stops it on close.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { useOverlayLayer } from "@/app/components/ui/overlay";
import { useTranslation } from "@/i18n/react";
import type { CameraMode } from "@/app/lib/camera-capture";
import LiveRegion from "./LiveRegion";

export interface CameraViewfinderProps {
  open: boolean;
  stream: MediaStream | null;
  mode: CameraMode;
  /** Video mode: the recording runs. */
  recording?: boolean;
  /** Video mode: seconds recorded so far. */
  seconds?: number;
  /** The shutter: take the photo, or start/stop the recording. Gets the live video element. */
  onShutter: (video: HTMLVideoElement) => void;
  /** X, Esc, device back: close and keep nothing. */
  onClose: () => void;
  /** The photo shutter's label; the chat's by default. */
  photoLabel?: string;
  /** Video mode, not recording: the label of the red dot. */
  startLabel?: string;
  /** Video mode, recording: the label of the red square. */
  stopLabel?: string;
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export default function CameraViewfinder({ open, stream, mode, recording = false, seconds = 0, onShutter, onClose, photoLabel, startLabel, stopLabel }: CameraViewfinderProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useOverlayLayer(open, { trap: true, container: () => rootRef.current, onEscape: onClose });

  // Bind the stream to the video element once both stand.
  useEffect(() => {
    if (open && videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [open, stream]);

  const shutterLabel = mode === "photo" ? (photoLabel ?? t("chat.camera.capture")) : recording ? (stopLabel ?? t("kreis.composeStopRecording")) : (startLabel ?? t("kreis.cameraStartRecording"));

  // Into the body: a moved or animated ancestor would otherwise pin the fixed
  // surface to itself instead of to the window.
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={rootRef}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          /* Sucher-Fläche bleibt bewusst hart schwarz (wie die feste weiße
             QR-Kachel, 0.1.19): das ist eine Medien-Fläche, kein Theme-Grund.
             Darum bleibt auch der Auslöser unten weiß — eine Rolle wäre im
             Hell-Theme dunkel und auf Schwarz unsichtbar. Die schwebenden
             Knöpfe tragen dagegen ihre eigene Rollen-Fläche und sind so in
             beiden Themes lesbar. */
          className="inset-visible z-50 bg-black flex flex-col items-center justify-center"
          data-camera-viewfinder={mode}
        >
          {/* 5969: the region stands from the viewfinder's first frame, so
              „recording" is announced when it starts (0.1.64). The ticking
              clock is hidden from the reader — inside a status it would be
              read out every second. */}
          <LiveRegion tone="polite" className="absolute top-4 inset-x-0 flex justify-center z-10 pointer-events-none">
            {mode === "video" && recording && (
              <span className="flex items-center gap-2 bg-danger text-danger-fg rounded-full px-3 py-1.5 text-sm font-mono">
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" aria-hidden="true" />
                <span aria-hidden="true">{clock(seconds)} · </span>{t("chat.recording.running")}
              </span>
            )}
          </LiveRegion>
          <button
            type="button"
            data-device-back
            onClick={onClose}
            className="absolute top-4 end-4 min-h-[44px] min-w-[44px] flex items-center justify-center bg-surface/80 rounded-full text-fg hover:bg-surface transition-colors z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={recording ? t("chat.recording.cancel") : t("common.close")}
          >
            <X size={24} aria-hidden="true" />
          </button>
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          <div className="absolute bottom-8 flex items-center justify-center">
            <button
              type="button"
              onClick={() => { if (videoRef.current) onShutter(videoRef.current); }}
              className="w-16 h-16 rounded-full border-4 border-white bg-white/20 hover:bg-white/40 transition-colors flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              aria-label={shutterLabel}
              data-camera-shutter=""
            >
              {mode === "video" && (recording
                ? <span className="w-6 h-6 rounded-md bg-danger" aria-hidden="true" />
                : <span className="w-10 h-10 rounded-full bg-danger" aria-hidden="true" />)}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
