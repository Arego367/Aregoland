// The voice player of a chat bubble and of a moment (5195): play button,
// slider and length in one slim row. Moved out of ChatScreen.tsx unchanged —
// the moment's audio plays in the same player as a voice message (design 5194).

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { Pause, Play } from "lucide-react";
import { resolveMediaDuration, isUsableDuration } from "@/app/lib/media-duration";

export default function VoicePlayer({ src, trailing }: {
  /** The audio as a data URL (or plain base64, the chat's old form). */
  src: string;
  /** Beside the length under the slider, at the end (the chat's time and sending sign). */
  trailing?: ReactNode;
}) {
  const { t } = useTranslation();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const rafRef = useRef<number | null>(null);

  // data: URL → Blob URL konvertieren (Edge kann data:audio/webm nicht abspielen)
  useEffect(() => {
    if (!src) return;
    try {
      let binary: string;
      let mime: string;
      if (src.startsWith('data:')) {
        const [header, b64] = src.split(',');
        mime = header.split(':')[1]?.split(';')[0] ?? 'audio/webm';
        binary = atob(b64);
      } else {
        // Reines Base64
        mime = 'audio/webm';
        binary = atob(src);
      }
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: mime });
      const url = URL.createObjectURL(blob);
      setBlobUrl(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      // Fallback: direkt verwenden
      setBlobUrl(src);
    }
  }, [src]);

  // The length comes from `resolveMediaDuration`, not from `a.duration` alone:
  // a Chrome recording (WebM without a duration header) reports Infinity until
  // the browser has seen its end — the player showed „0:00" and could not seek.
  const durationRef = useRef(0);
  const takeDuration = useCallback((d: number) => {
    if (!isUsableDuration(d)) return;
    durationRef.current = d;
    setDuration(d);
  }, []);
  const onAudioMetadata = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    void resolveMediaDuration(a).then(takeDuration);
  }, [takeDuration]);

  const tick = useCallback(() => {
    const a = audioRef.current;
    if (a) {
      // Once played to the end the element knows the length itself.
      if (isUsableDuration(a.duration)) takeDuration(a.duration);
      const d = durationRef.current;
      if (d) setProgress(Math.min(1, a.currentTime / d));
    }
    if (playing) rafRef.current = requestAnimationFrame(tick);
  }, [playing, takeDuration]);

  useEffect(() => {
    if (playing) rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [playing, tick]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); }
    else { a.play().catch(() => {}); setPlaying(true); }
  };

  const fmt = (s: number) => {
    if (!s || !isFinite(s)) return '0:00';
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  };

  const applyTime = (newTime: number) => {
    const a = audioRef.current;
    const d = durationRef.current;
    if (!a || !d) return;
    const clamped = Math.max(0, Math.min(d, newTime));
    a.currentTime = clamped;
    setProgress(clamped / d);
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    const d = durationRef.current;
    if (!a || !d) return;
    const rect = e.currentTarget.getBoundingClientRect();
    applyTime(((e.clientX - rect.left) / rect.width) * d);
  };

  const onSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !durationRef.current) return;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': e.preventDefault(); applyTime(a.currentTime + 5); break;
      case 'ArrowLeft': case 'ArrowDown': e.preventDefault(); applyTime(a.currentTime - 5); break;
      case 'PageUp': e.preventDefault(); applyTime(a.currentTime + 10); break;
      case 'PageDown': e.preventDefault(); applyTime(a.currentTime - 10); break;
      case 'Home': e.preventDefault(); applyTime(0); break;
      case 'End': e.preventDefault(); applyTime(durationRef.current); break;
    }
  };

  if (!blobUrl) return null;

  // Eine schlanke Zeile: Knopf, Regler und Zeiten nebeneinander — die Blase ist
  // damit nur so hoch wie der Abspiel-Knopf. Der Regler streckt sich unsichtbar
  // auf die volle Zeilen-Höhe (Touch-Ziel), sichtbar bleibt nur die dünne Spur.
  return (
    <div className="flex items-center gap-2.5 min-w-[200px]">
      <audio
        ref={audioRef}
        src={blobUrl}
        preload="metadata"
        onLoadedMetadata={onAudioMetadata}
        onEnded={() => { setPlaying(false); setProgress(0); }}
      />
      {/* Der Player sitzt IN der Blase: Knopf-Fläche, Spur und Zeit tönen sich
          über currentColor aus der Blasen-Schrift (bg-accent → accent-fg,
          bg-surface → fg). Feste Weiß-/Grau-Werte wären in genau einer der
          beiden Blasen unsichtbar. */}
      <button onClick={toggle} aria-label={playing ? t('chat.audio.pause') : t('chat.audio.play')} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full shrink-0 bg-current/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current">
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} className="ms-0.5" aria-hidden="true" />}
      </button>
      {/* 4134 (Aras 4134j): Länge und Uhrzeit stehen getrennt UNTER dem Regler —
          „0:08 · 16:50" las sich als 16:50 Minuten. Links die Länge, beim
          Abspielen die Restzeit („−0:05", zählt bis −0:00), rechts Uhrzeit und
          Zustellzeichen. Die Blase bleibt so hoch wie vorher. */}
      <div className="flex-1 min-w-0 self-stretch flex flex-col">
        <div
          role="slider"
          tabIndex={0}
          aria-label={t('chat.audio.slider')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(progress * duration)}
          aria-valuetext={t('chat.audio.position', { current: fmt(progress * duration), total: fmt(duration) })}
          onClick={seek}
          onKeyDown={onSliderKeyDown}
          className="relative flex-1 flex items-center cursor-pointer outline-none rounded-full focus-visible:ring-2 focus-visible:ring-current"
        >
          <div className="relative h-1.5 w-full rounded-full bg-current/20">
            <div className="absolute inset-y-0 start-0 rounded-full bg-current/70 transition-[width]" style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums opacity-80">
          <span>
            {playing && duration
              ? `\u2212${fmt(Math.max(0, duration - (audioRef.current?.currentTime ?? 0)))}`
              : fmt(duration)}
          </span>
          {trailing}
        </div>
      </div>
    </div>
  );
}
