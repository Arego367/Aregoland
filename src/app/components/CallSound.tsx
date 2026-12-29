import { useEffect, useRef } from 'react';
import { testCallsSilent } from '@/app/lib/test-app';
import { isLinuxWebKit } from '@/app/lib/frame-e2ee';
import { keepSoundGoing } from '@/app/lib/linux-line';
import CallVideo from '@/app/components/CallVideo';

/**
 * 6764: one person's sound in a call, on an element of its own. Picture and
 * sound used to share one <video>: an element whose stream holds a picture
 * line without a decoded frame (camera just turned on, or off again while the
 * element is bound anew) stays at readyState 0 and plays nothing at all — the
 * voice went with the picture. This element gets the audio tracks only, and
 * keeps its stream while they stay the same, so no camera or screen change
 * touches it.
 *
 * A <video>, one pixel and never `display:none`: the Android system WebView
 * does not play a remote stream on a hidden <audio> (504g).
 *
 * 6797: in the Linux app a player now and then never starts; it is watched.
 */
export default function CallSound({ stream }: { stream: MediaStream | null | undefined }) {
  const ref = useRef<HTMLVideoElement>(null);
  const tracks = stream?.getAudioTracks() ?? [];
  const ids = tracks.map((t) => t.id).join(' ');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // 5144: on a test device the others are not played (the call still runs).
    el.muted = testCallsSilent();
    const bound = el.srcObject as MediaStream | null;
    const same = !!bound && bound.getTracks().length === tracks.length && tracks.every((t) => bound.getTracks().includes(t));
    if (!same) el.srcObject = tracks.length ? new MediaStream(tracks) : null;
    // play() by hand: the WebView does not start an element filled later on its own.
    if (tracks.length) void el.play().catch(() => {});
  }, [stream, ids]);
  useEffect(() => {
    if (ref.current && isLinuxWebKit(navigator.userAgent)) return keepSoundGoing(ref.current);
  }, []);
  return (
    <CallVideo
      ref={ref}
      autoPlay
      playsInline
      aria-hidden="true"
      data-call-sound=""
      className="absolute top-0 start-0 w-px h-px opacity-0 pointer-events-none"
    />
  );
}
