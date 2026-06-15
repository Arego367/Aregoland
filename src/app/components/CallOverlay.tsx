/**
 * CallOverlay — Sprach- und Video-Anruf UI
 *
 * Nutzt eine SEPARATE WebRTC PeerConnection (nicht den Chat-DataChannel)
 * mit MediaStream (getUserMedia) für Audio/Video.
 * Signaling läuft über den bestehenden Chat-DataChannel als JSON-Nachrichten.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, CameraOff, UserPlus, Circle, Square, ShieldCheck, ShieldAlert, ShieldQuestion } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { ImageWithFallback } from '@/app/components/ImageWithFallback';
import Button from '@/app/components/Button';
import { CallTone } from '@/app/lib/call-tone';
import { isChildAccount } from '@/app/lib/child-lock';
import type { CallRecordingState, CallRecordingActions } from '@/app/hooks/useCallRecording';
import type { CallSecurityLevel } from '@/app/lib/call-security';

// 'ended' wird vom call-manager nach Hangup gesetzt; das Overlay rendert in
// diesem State weiter, bis der Eltern-Container es ausblendet.
// 'dialing' = ausgehender Anruf, P2P-Verbindung steht noch nicht (Empfänger wird
// geweckt). Sofort nach dem Tippen auf „Anrufen" sichtbar, mit Abbrechen, bis der
// echte Anruf startet ('ringing') oder es scheitert.
export type CallState = 'idle' | 'dialing' | 'ringing' | 'incoming' | 'connecting' | 'active' | 'ended';
export type CallType = 'audio' | 'video';

interface CallOverlayProps {
  callState: CallState;
  callType: CallType;
  contactName: string;
  contactAvatar: string;
  onAccept: () => void;
  onReject: () => void;
  onHangup: () => void;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  cameraUnavailable?: boolean;
  /** Teilnehmer zum Anruf hinzufügen (1:1 → Gruppen-Call via Space) */
  onAddParticipant?: () => void;
  /** Aufnahme-State und Actions */
  recording?: CallRecordingState;
  recordingActions?: CallRecordingActions;
  /**
   * Ob der eingehende Klingelton hoerbar sein darf (Ruhe-Regeln).
   * Gilt nur fuer den 'incoming'-Zustand; der Rufton beim Anrufen ist immer hoerbar.
   */
  soundEnabled?: boolean;
  /**
   * 454g — Sichtbare Verschlüsselungs-/Verifikations-Stufe der Anruf-Leitung.
   * 'unprotected'/'changed' werden als Warnung gezeigt; 'encrypted'/'verified'
   * grün; 'unknown' neutral, solange die Leitung noch ausgehandelt wird.
   */
  security?: CallSecurityLevel;
}

// ── Control-Button ──────────────────────────────────────────────────────────

interface ControlButtonProps {
  icon: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  label: string;
}

function ControlButton({ icon, onClick, active, danger, label }: ControlButtonProps) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className={`p-4 rounded-full transition-colors ${
        danger
          ? 'bg-red-600 text-white shadow-lg shadow-red-900/40 hover:bg-red-500'
          : active
          ? 'bg-red-600/80 text-white'
          : 'bg-gray-800/90 text-gray-300 hover:bg-gray-700'
      }`}
    >
      {icon}
    </button>
  );
}

// ── CallControls ────────────────────────────────────────────────────────────
// Erweiterbar: später kommen Desktop teilen, Effekte, Layout-Wechsel etc.

interface CallControlsProps {
  callType: CallType;
  callState: CallState;
  cameraUnavailable?: boolean;
  isMuted: boolean;
  isCameraOff: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onHangup: () => void;
  onAddParticipant?: () => void;
  recording?: CallRecordingState;
  onRecordToggle?: () => void;
}

function CallControls({
  callType, callState, cameraUnavailable, isMuted, isCameraOff,
  onToggleMute, onToggleCamera, onHangup, onAddParticipant,
  recording, onRecordToggle,
}: CallControlsProps) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-center gap-6">
      <ControlButton
        icon={isMuted ? <MicOff size={24} aria-hidden="true" /> : <Mic size={24} aria-hidden="true" />}
        onClick={onToggleMute}
        active={isMuted}
        label={isMuted ? t('call.micOn') : t('call.micOff')}
      />
      {callType === 'video' && !cameraUnavailable && (
        <ControlButton
          icon={isCameraOff ? <VideoOff size={24} aria-hidden="true" /> : <Video size={24} aria-hidden="true" />}
          onClick={onToggleCamera}
          active={isCameraOff}
          label={isCameraOff ? t('call.cameraOn') : t('call.cameraOff')}
        />
      )}
      {callState === 'active' && onAddParticipant && (
        <ControlButton
          icon={<UserPlus size={24} aria-hidden="true" />}
          onClick={onAddParticipant}
          label={t('call.addParticipant')}
        />
      )}
      {onRecordToggle && (
        <ControlButton
          icon={recording?.isRecording ? <Square size={24} aria-hidden="true" /> : <Circle size={24} aria-hidden="true" />}
          onClick={onRecordToggle}
          active={recording?.isRecording || recording?.consent === 'requesting'}
          label={recording?.isRecording ? t('call.recordStop') : t('call.recordStart')}
        />
      )}
      <ControlButton
        icon={<PhoneOff size={24} aria-hidden="true" />}
        onClick={onHangup}
        danger
        label={t('call.hangup')}
      />
    </div>
  );
}

// ── Haupt-Overlay ───────────────────────────────────────────────────────────

// ── Aufnahme-Einwilligungsdialog ───────────────────────────────────────────

function RecordConsentDialog({
  contactName, onAccept, onReject,
}: { contactName: string; onAccept: () => void; onReject: () => void }) {
  const { t } = useTranslation();
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="bg-gray-900 border border-gray-700 rounded-2xl p-6 mx-6 max-w-sm w-full shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-3 bg-red-500/10 rounded-full">
            <Circle size={24} className="text-red-500" aria-hidden="true" />
          </div>
          <h3 className="text-lg font-semibold text-white">{t('call.recordConsentTitle')}</h3>
        </div>
        <p className="text-sm text-gray-300 mb-6">
          {t('call.recordConsentMessage', { name: contactName })}
        </p>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onReject} className="flex-1 text-gray-300">
            {t('call.recordConsentReject')}
          </Button>
          <Button variant="danger" onClick={onAccept} className="flex-1">
            {t('call.recordConsentAccept')}
          </Button>
        </div>
      </div>
    </motion.div>
  );
}

// ── Aufnahme-Indikator ─────────────────────────────────────────────────────

function RecordingIndicator({ elapsed }: { elapsed: number }) {
  const { t } = useTranslation();
  const formatTime = (s: number) =>
    `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;
  return (
    <motion.div
      initial={{ opacity: 0, y: -10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="inline-flex items-center gap-2 bg-red-600/90 px-3 py-1 rounded-full backdrop-blur-sm"
    >
      <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
      <span className="text-xs text-white font-medium">{t('call.recording')} {formatTime(elapsed)}</span>
    </motion.div>
  );
}

// ── Sicherheits-Badge (454g) ────────────────────────────────────────────────
// Macht im Anruf-Bildschirm sichtbar, welcher Schutz gerade greift: geprüfte
// Ende-zu-Ende-Leitung (grün) vs. das ungeprüfte Erstkontakt-Fenster bzw. ein
// Schlüsselwechsel (Warnung). role="status" → Screenreader liest den Zustand vor.
function CallSecurityBadge({ level }: { level: CallSecurityLevel }) {
  const { t } = useTranslation();
  const map = {
    verified: { Icon: ShieldCheck, cls: 'bg-emerald-500/15 text-emerald-200 border-emerald-400/30', key: 'call.security.verified' },
    encrypted: { Icon: ShieldCheck, cls: 'bg-green-500/15 text-green-200 border-green-400/25', key: 'call.security.encrypted' },
    unprotected: { Icon: ShieldAlert, cls: 'bg-red-500/25 text-red-100 border-red-400/50', key: 'call.security.unprotected' },
    changed: { Icon: ShieldAlert, cls: 'bg-amber-500/25 text-amber-100 border-amber-400/50', key: 'call.security.changed' },
    unknown: { Icon: ShieldQuestion, cls: 'bg-white/10 text-gray-200 border-white/15', key: 'call.security.unknown' },
  } as const;
  const { Icon, cls, key } = map[level];
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold backdrop-blur-sm ${cls}`}
    >
      <Icon size={13} aria-hidden="true" />
      <span>{t(key)}</span>
    </span>
  );
}

export default function CallOverlay({
  callState, callType, contactName, contactAvatar,
  onAccept, onReject, onHangup, localStream, remoteStream,
  cameraUnavailable, onAddParticipant,
  recording, recordingActions, soundEnabled = true, security,
}: CallOverlayProps) {
  const { t } = useTranslation();
  // 454az: Unter FSK 18 fällt das Anruf-Sicherheits-Badge (454g) weg — wie das
  // Chat-Schild. Der Schutz (Kind-fail-closed im p2p-manager) bleibt unberührt.
  const showSecurity = !!security && !isChildAccount();
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Auto-Hide Controls (nur bei aktivem Video-Anruf) ─────────────────────
  const resetHideTimer = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    if (callState === 'active' && callType === 'video') {
      hideTimerRef.current = setTimeout(() => setControlsVisible(false), 3000);
    }
  }, [callState, callType]);

  useEffect(() => {
    resetHideTimer();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [resetHideTimer]);

  const handleScreenTap = useCallback(() => {
    if (callState !== 'active' || callType !== 'video') return;
    resetHideTimer();
  }, [callState, callType, resetHideTimer]);

  // Timer für aktiven Anruf
  useEffect(() => {
    if (callState !== 'active') { setElapsed(0); return; }
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [callState]);

  // Anruf-Töne: 'ringing' → Rufton (Anrufer, immer hörbar — eigenes Feedback);
  // 'incoming' → Klingelton (nur wenn Ruhe-Regeln es erlauben). Hör-Variante;
  // Status-Text + Avatar tragen das Signal visuell.
  useEffect(() => {
    const wantsRing = callState === 'dialing' || callState === 'ringing' || (callState === 'incoming' && soundEnabled);
    if (!wantsRing) return;
    const tone = new CallTone();
    tone.start(callState === 'incoming' ? 'incoming' : 'ringback');
    return () => tone.stop();
  }, [callState, soundEnabled]);

  // Haptik beim eingehenden Anruf (Hör-Alternative, EAA) — schleifend.
  useEffect(() => {
    if (callState !== 'incoming') return;
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    navigator.vibrate([400, 200, 400]);
    const id = setInterval(() => navigator.vibrate([400, 200, 400]), 1600);
    return () => { clearInterval(id); navigator.vibrate(0); };
  }, [callState]);

  // Streams an Video-Elemente binden
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, callState, callType]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, callState, callType]);

  const toggleMute = useCallback(() => {
    if (!localStream) return;
    const audio = localStream.getAudioTracks()[0];
    if (audio) { audio.enabled = !audio.enabled; setIsMuted(!audio.enabled); }
  }, [localStream]);

  const toggleCamera = useCallback(() => {
    if (!localStream) return;
    const video = localStream.getVideoTracks()[0];
    if (video) { video.enabled = !video.enabled; setIsCameraOff(!video.enabled); }
  }, [localStream]);

  const handleRecordToggle = useCallback(() => {
    if (!recordingActions) return;
    if (recording?.isRecording) {
      recordingActions.stopRecording();
    } else if (recording?.consent === 'idle' || recording?.consent === 'rejected') {
      recordingActions.requestRecording();
    }
  }, [recording, recordingActions]);

  const formatTime = (s: number) =>
    `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

  if (callState === 'idle') return null;

  const hasLocalVideo = !cameraUnavailable && (localStream?.getVideoTracks().some(t => t.readyState === 'live' && t.enabled) ?? false);
  const hasRemoteVideo = remoteStream?.getVideoTracks().some(t => t.readyState === 'live') ?? false;
  const isVideoCallActive = callType === 'video' && callState === 'active';
  const showControls = controlsVisible || !isVideoCallActive;

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] bg-gray-950 flex flex-col"
      onClick={handleScreenTap}
    >
      {/* ── Video-Anruf aktiv ──────────────────────────────────────────────── */}
      {isVideoCallActive ? (
        <>
          {/* Remote: Video oder Avatar-Fallback */}
          {hasRemoteVideo ? (
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-gray-950">
              <div className="w-32 h-32 rounded-full overflow-hidden border-4 border-gray-700 shadow-2xl">
                <ImageWithFallback src={contactAvatar} alt={contactName} className="w-full h-full object-cover" />
              </div>
              <h2 className="text-xl font-bold text-white">{contactName}</h2>
              <p className="text-gray-400 text-sm">{formatTime(elapsed)}</p>
              <audio ref={remoteVideoRef as any} autoPlay className="hidden" />
            </div>
          )}

          {/* Timer-Overlay oben */}
          <AnimatePresence>
            {showControls && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="absolute top-0 inset-x-0 z-20 pt-12 pb-4 flex flex-wrap justify-center items-center gap-2 bg-gradient-to-b from-gray-950/70 to-transparent"
              >
                <span className="text-white/80 text-sm font-medium bg-black/30 px-4 py-1 rounded-full backdrop-blur-sm">
                  {formatTime(elapsed)}
                </span>
                {showSecurity && <CallSecurityBadge level={security!} />}
                {recording?.isRecording && <RecordingIndicator elapsed={recording.elapsed} />}
                {recording?.consent === 'requesting' && (
                  <span className="text-xs text-yellow-400 bg-black/30 px-3 py-1 rounded-full backdrop-blur-sm">
                    {t('call.recordConsentWaiting')}
                  </span>
                )}
                {recording?.consent === 'rejected' && (
                  <span className="text-xs text-red-400 bg-black/30 px-3 py-1 rounded-full backdrop-blur-sm">
                    {t('call.recordConsentRejected')}
                  </span>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Aufnahme-Einwilligungsdialog */}
          <AnimatePresence>
            {recording?.incomingRequest && recordingActions && (
              <RecordConsentDialog
                contactName={contactName}
                onAccept={recordingActions.acceptRecording}
                onReject={recordingActions.rejectRecording}
              />
            )}
          </AnimatePresence>

          {/* Lokal: PiP Video — frei verschiebbar, Startposition unten links */}
          <motion.div
            drag
            dragConstraints={containerRef}
            dragElastic={0.05}
            dragMomentum={false}
            initial={{ x: 16, y: typeof window !== 'undefined' ? window.innerHeight - 200 : 500 }}
            className="absolute top-0 start-0 w-28 h-40 rounded-2xl border-2 border-white/20 shadow-2xl z-10 cursor-grab active:cursor-grabbing overflow-hidden"
            style={{ touchAction: 'none' }}
          >
            {hasLocalVideo && !isCameraOff ? (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover pointer-events-none"
                style={{ transform: 'scaleX(-1)' }}
              />
            ) : (
              <div className="w-full h-full bg-gray-800 flex flex-col items-center justify-center gap-2">
                <CameraOff size={20} className="text-gray-500" aria-hidden="true" />
                <span className="text-[10px] text-gray-500 text-center px-1">
                  {cameraUnavailable ? t('call.noCamera') : t('call.cameraOff')}
                </span>
              </div>
            )}
          </motion.div>

          {/* Kamera-Hinweis */}
          <AnimatePresence>
            {cameraUnavailable && showControls && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute top-14 start-4 end-4 z-20 bg-yellow-900/80 border border-yellow-700 rounded-xl px-3 py-2 flex items-center gap-2"
              >
                <CameraOff size={14} className="text-yellow-400 shrink-0" aria-hidden="true" />
                <span className="text-xs text-yellow-200">{t('call.cameraUnavailable')}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      ) : (
        /* ── Audio-Anruf oder Wartezustand ──────────────────────────────────── */
        <div className="flex-1 flex flex-col items-center justify-center gap-6">
          <div className="w-28 h-28 rounded-full overflow-hidden border-4 border-gray-700 shadow-2xl">
            <ImageWithFallback src={contactAvatar} alt={contactName} className="w-full h-full object-cover" />
          </div>
          <h2 className="text-2xl font-bold text-white">{contactName}</h2>
          <p className="text-gray-400 text-sm">
            {callState === 'dialing' && t('call.dialing')}
            {callState === 'ringing' && t('call.ringing')}
            {callState === 'incoming' && (callType === 'video' ? t('call.incomingVideo') : t('call.incomingAudio'))}
            {callState === 'connecting' && t('call.connecting')}
            {callState === 'active' && formatTime(elapsed)}
          </p>
          {showSecurity && <CallSecurityBadge level={security!} />}
          {callState === 'active' && recording?.isRecording && <RecordingIndicator elapsed={recording.elapsed} />}
          {callState === 'active' && recording?.consent === 'requesting' && (
            <span className="text-xs text-yellow-400">{t('call.recordConsentWaiting')}</span>
          )}
          {callState === 'active' && recording?.consent === 'rejected' && (
            <span className="text-xs text-red-400">{t('call.recordConsentRejected')}</span>
          )}
          {callType === 'audio' && callState === 'active' && <audio ref={remoteVideoRef as any} autoPlay />}

          {/* Aufnahme-Einwilligungsdialog (Audio) */}
          <AnimatePresence>
            {recording?.incomingRequest && recordingActions && (
              <RecordConsentDialog
                contactName={contactName}
                onAccept={recordingActions.acceptRecording}
                onReject={recordingActions.rejectRecording}
              />
            )}
          </AnimatePresence>
        </div>
      )}

      {/* ── Controls ───────────────────────────────────────────────────────── */}
      <AnimatePresence>
        {showControls && (
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={{ duration: 0.2 }}
            className="relative z-20 pb-12 pt-6 px-6 bg-gradient-to-t from-gray-950 via-gray-950/80 to-transparent"
            onClick={(e) => e.stopPropagation()}
          >
            {callState === 'incoming' ? (
              <div className="flex justify-center gap-16">
                <ControlButton
                  icon={<PhoneOff size={28} aria-hidden="true" />}
                  onClick={onReject}
                  danger
                  label={t('call.reject')}
                />
                <Button
                  onClick={onAccept}
                  className="w-16 h-16 px-0 rounded-full bg-green-600 hover:bg-green-500 focus-visible:ring-green-500 shadow-lg shadow-green-900/40"
                  aria-label={t('call.accept')}
                >
                  <Phone size={28} aria-hidden="true" />
                </Button>
              </div>
            ) : callState === 'dialing' ? (
              /* Ausgehend, noch nicht verbunden: nur Abbrechen — Stummschalten/Kamera
                 ergeben ohne eigenen Stream noch keinen Sinn. */
              <div className="flex justify-center">
                <ControlButton
                  icon={<PhoneOff size={24} aria-hidden="true" />}
                  onClick={onHangup}
                  danger
                  label={t('call.cancel')}
                />
              </div>
            ) : (
              <CallControls
                callType={callType}
                callState={callState}
                cameraUnavailable={cameraUnavailable}
                isMuted={isMuted}
                isCameraOff={isCameraOff}
                onToggleMute={toggleMute}
                onToggleCamera={toggleCamera}
                onHangup={onHangup}
                onAddParticipant={onAddParticipant}
                recording={recording}
                onRecordToggle={callState === 'active' && recordingActions ? handleRecordToggle : undefined}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
