import { useEffect, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Phone, PhoneOff, Video } from "lucide-react";
import Button from "@/app/components/Button";
import i18n from "@/i18n/i18n";
import { CallTone } from "@/app/lib/call-tone";

export interface IncomingCallInfo {
  roomId: string;
  chatId: string;
  chatName: string;
  chatAvatar: string;
  callType: 'audio' | 'video';
  /**
   * Ob der Klingelton hoerbar abgespielt werden darf. In Ruhezeiten
   * (Vibrations-/Stumm-Modus) false — dann tragen Pulse + Vibration das Signal.
   */
  soundEnabled?: boolean;
  /**
   * Ob das Banner vibrieren darf. Im Stumm-Modus false — der Anruf wird dann
   * rein visuell (Banner + Pulse) gezeigt, ohne Ton und ohne Vibration.
   */
  vibrationEnabled?: boolean;
}

interface Props {
  incomingCall: IncomingCallInfo | null;
  onAccept: () => void;
  onReject: () => void;
}

// Vibrations-Muster (Hör-Alternative, EAA) — wiederholt, solange das Banner steht.
const VIBRATION_PATTERN = [400, 200, 400];
const VIBRATION_INTERVAL_MS = 1600;

export default function IncomingCallBanner({ incomingCall, onAccept, onReject }: Props) {
  const reduceMotion = useReducedMotion();
  const roomId = incomingCall?.roomId;
  const soundEnabled = incomingCall?.soundEnabled ?? true;
  const vibrationEnabled = incomingCall?.vibrationEnabled ?? true;

  // ── Hör-Variante: schleifender Klingelton (nur wenn erlaubt) ───────────────
  const toneRef = useRef<CallTone | null>(null);
  useEffect(() => {
    if (!roomId || !soundEnabled) return;
    const tone = new CallTone();
    toneRef.current = tone;
    tone.start('incoming');
    return () => {
      tone.stop();
      toneRef.current = null;
    };
  }, [roomId, soundEnabled]);

  // ── Haptik-Variante: schleifende Vibration, solange das Banner sichtbar ist.
  // Im Stumm-Modus (vibrationEnabled=false) bleibt der Anruf rein visuell. ──
  useEffect(() => {
    if (!roomId || !vibrationEnabled) return;
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    navigator.vibrate(VIBRATION_PATTERN);
    const id = setInterval(() => navigator.vibrate(VIBRATION_PATTERN), VIBRATION_INTERVAL_MS);
    return () => {
      clearInterval(id);
      navigator.vibrate(0);
    };
  }, [roomId, vibrationEnabled]);

  return (
    <AnimatePresence>
      {incomingCall && (
        <motion.div
          initial={{ y: -100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -100, opacity: 0 }}
          role="alert"
          className="fixed top-0 inset-x-0 z-[200] p-4 bg-gray-900/95 backdrop-blur-xl border-b border-gray-700 shadow-2xl"
        >
          <div className="flex items-center gap-4 max-w-lg mx-auto">
            {/* Icon mit visuellem Puls (Seh-/Hör-Alternative) — bei reduzierter Bewegung statisch. */}
            <div className="relative p-3 rounded-full bg-blue-600/20 text-blue-400">
              {!reduceMotion && (
                <motion.span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-blue-500/40"
                  initial={{ opacity: 0.6, scale: 1 }}
                  animate={{ opacity: 0, scale: 1.9 }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
                />
              )}
              <span className="relative">
                {incomingCall.callType === 'video' ? <Video size={24} aria-hidden="true" /> : <Phone size={24} aria-hidden="true" />}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-white font-bold truncate">{incomingCall.chatName}</p>
              <p className="text-gray-300 text-sm">
                {incomingCall.callType === 'video' ? 'Eingehender Videoanruf …' : 'Eingehender Anruf …'}
              </p>
            </div>
            <div className="flex gap-3">
              <Button
                variant="danger"
                size="icon"
                onClick={onReject}
                aria-label={i18n.t('common.reject', { defaultValue: 'Ablehnen' })}
                className="shadow-lg"
              >
                <PhoneOff size={20} aria-hidden="true" />
              </Button>
              <Button
                size="icon"
                onClick={onAccept}
                aria-label={i18n.t('common.accept', { defaultValue: 'Annehmen' })}
                className="bg-green-600 hover:bg-green-500 active:bg-green-700 focus-visible:ring-green-500 shadow-lg"
              >
                <Phone size={20} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
