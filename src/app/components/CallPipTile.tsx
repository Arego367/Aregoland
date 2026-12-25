/**
 * 5059b (designer sheet Bildschirm-teilen-Handy-Fassung2-5043, variant C
 * „Kleines Fenster mit Knopf"): what the Android app's picture-in-picture
 * window shows while the person shares the screen from another app — only the
 * tile of the person speaking (picture or initials, name, speaking sign). The
 * window's „Teilen beenden" is the system's own button under it (the shell's
 * action); moving, swiping away and the tap back into the call are the
 * system's too.
 *
 * It lies over the call screen and does not replace it: the call's own
 * elements stay mounted underneath, so the sound keeps playing.
 */
import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { useTranslation } from '@/i18n/react';
import { MediaLabel } from './MediaOverlay';
import CallVideo from '@/app/components/CallVideo';

interface CallPipTileProps {
  /** The speaking person's name — already „Unbekannt" where the call hides it. */
  name: string;
  /** Their stream: its live picture fills the tile; without one the initials stand. */
  stream: MediaStream | null;
  /** Shows the speaking sign. */
  speaking: boolean;
}

export default function CallPipTile({ name, stream, speaking }: CallPipTileProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  // A camera turned on or off mid-call mutes/unmutes the track — redraw then (as ParticipantTile).
  const [, setTick] = useState(0);
  useEffect(() => {
    const tracks = stream?.getVideoTracks() ?? [];
    const redraw = () => setTick((n) => n + 1);
    tracks.forEach((tr) => { tr.addEventListener('mute', redraw); tr.addEventListener('unmute', redraw); tr.addEventListener('ended', redraw); });
    return () => tracks.forEach((tr) => { tr.removeEventListener('mute', redraw); tr.removeEventListener('unmute', redraw); tr.removeEventListener('ended', redraw); });
  }, [stream]);
  const hasVideo = stream?.getVideoTracks().some((tr) => tr.readyState === 'live' && tr.enabled && !tr.muted) ?? false;
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [stream, hasVideo]);
  const initials = name.split(' ').map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase();
  return (
    <div className="fixed inset-0 z-[300] overflow-hidden bg-background" data-testid="call-pip-tile">
      {hasVideo ? (
        // Muted: the call's own element underneath carries the sound.
        <CallVideo ref={videoRef} autoPlay playsInline muted aria-hidden="true" className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-background">
          <div className="w-12 h-12 rounded-full flex items-center justify-center text-base font-bold bg-accent text-accent-fg" aria-hidden="true">
            {initials}
          </div>
        </div>
      )}
      <div className="absolute bottom-0 inset-x-0 p-1 flex">
        <MediaLabel className="min-w-0">
          <span className="text-[10px] font-medium truncate">{name}</span>
          {speaking && (
            <>
              <Volume2 size={10} className="shrink-0 animate-pulse" aria-hidden="true" />
              <span className="sr-only">{t('spaceCall.isSpeaking')}</span>
            </>
          )}
        </MediaLabel>
      </div>
    </div>
  );
}
