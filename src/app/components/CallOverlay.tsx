/**
 * CallOverlay — Sprach- und Video-Anruf UI
 *
 * Nutzt eine SEPARATE WebRTC PeerConnection (nicht den Chat-DataChannel)
 * mit MediaStream (getUserMedia) für Audio/Video.
 * Signaling läuft über den bestehenden Chat-DataChannel als JSON-Nachrichten.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, CameraOff, UserPlus, Circle, Square } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { ImageWithFallback } from '@/app/components/ImageWithFallback';
import Button from '@/app/components/Button';
import { CallTone } from '@/app/lib/call-tone';
import type { CallRecordingState, CallRecordingActions } from '@/app/hooks/useCallRecording';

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

export default function CallOverlay({
  callState, callType, contactName, contactAvatar,
  onAccept, onReject, onHangup, localStream, remoteStream,
  cameraUnavailable, onAddParticipant,
  recording, recordingActions, soundEnabled = true,
}: CallOverlayProps) {
  const { t } = useTranslation();
  // 454cn: Keine Anruf-Sicherheits-Anzeige mehr (alle Konten). Die Leitung ist
  // per fail-closed (p2p-manager) ohnehin geprüft, bevor verbunden wird — es gibt
  // keinen unsicheren Zustand zum Anzeigen (Aras 454cm).
  const localVideoRef = useRef<HTMLVideoElement>(null);
  // 504g: EIN einziges Remote-<video>-Element trägt Bild UND Ton. Es ist NICHT
  // stummgeschaltet und nie display:none — beides hatte auf der Android-System-
  // WebView den Ton verschluckt (siehe Effekt + Render unten).
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // 504k — Diagnose-Status des ankommenden Tons: 'unknown' (noch kein Urteil),
  // 'alive' (echte Ton-Daten gemessen), 'silent' (Audio-Track da, aber seit
  // Sekunden kein Pegel). Macht im Anruf sichtbar, ob das Problem am Transport
  // (nie 'alive') oder an der Wiedergabe (misst 'alive', aber nichts hörbar) liegt.
  const [remoteAudioStatus, setRemoteAudioStatus] = useState<'unknown' | 'alive' | 'silent'>('unknown');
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

  // 504g — Remote-Bild UND -Ton an EIN <video>-Element binden (nicht stumm).
  // Vorgeschichte: 504a hatte den Ton auf ein verstecktes <audio> ausgelagert und
  // das <video> stummgeschaltet. Auf der Android-System-WebView spielt ein
  // display:none-<audio> einen Remote-WebRTC-Stream aber NICHT ab — der Ton lief
  // nur über ein im Layout sichtbares <video>. Folge: das Handy sah das Bild des
  // Browsers, hörte ihn aber nicht. Jetzt trägt das <video> selbst den Ton; es ist
  // dauerhaft gemountet (nie display:none, nur auf 1px verkleinert, wenn kein Bild
  // anzuzeigen ist), damit es keine Mount-/Bind-Lücke gibt. play() explizit, weil
  // ein nachträglich per srcObject gefülltes Element auf der WebView nicht von
  // allein startet.
  useEffect(() => {
    const el = remoteVideoRef.current;
    if (!el) return;
    if (el.srcObject !== remoteStream) el.srcObject = remoteStream;
    if (remoteStream) void el.play().catch(() => {});
  }, [remoteStream, callState, callType]);

  // 504k — Diagnose-Pegelmesser: greift den entfernten Audio-Track über die
  // Web-Audio-API ab und misst per RMS, ob wirklich Ton-Daten ankommen. Der
  // Analyser hört nur mit (kein connect zur Ausgabe) — die Wiedergabe läuft
  // unverändert über das <video> oben. Beantwortet die offene 504a/504g-Frage
  // direkt am Gerät: kommt der Ton an, ist aber stumm → Plattform-Ausgabe; kommt
  // nie ein Pegel → Transport/Codec.
  useEffect(() => {
    if (callState !== 'active') { setRemoteAudioStatus('unknown'); return; }
    const audioTrack = remoteStream?.getAudioTracks()[0];
    if (!remoteStream || !audioTrack) { setRemoteAudioStatus('unknown'); return; }

    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    let ctx: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    try {
      ctx = new AC();
      void ctx.resume?.();
      const source = ctx.createMediaStreamSource(remoteStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let lastSound = Date.now();
      timer = setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        const rms = Math.sqrt(sum / buf.length);
        const now = Date.now();
        if (rms > 0.01) { lastSound = now; setRemoteAudioStatus('alive'); }
        else if (now - lastSound > 3000) { setRemoteAudioStatus('silent'); }
      }, 400);
    } catch { /* Web-Audio nicht verfügbar — Diagnose entfällt, Anruf läuft normal */ }

    return () => {
      if (timer) clearInterval(timer);
      void ctx?.close?.();
    };
  }, [remoteStream, callState]);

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

  // 504k — Sichtbarer Diagnose-Hinweis zum ankommenden Ton (nur im aktiven Anruf,
  // sobald ein Urteil vorliegt). Grün = Ton-Daten kommen an; Bernstein-Warnung =
  // kein Pegel. So kann am echten Gerät direkt abgelesen werden, woran es hakt.
  const remoteAudioBadge = callState === 'active' && remoteAudioStatus !== 'unknown' ? (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full backdrop-blur-sm ${
        remoteAudioStatus === 'alive' ? 'bg-black/40 text-green-300' : 'bg-amber-900/70 text-amber-100'
      }`}
    >
      <span
        aria-hidden="true"
        className={`w-2 h-2 rounded-full ${remoteAudioStatus === 'alive' ? 'bg-green-400' : 'bg-amber-400'}`}
      />
      {remoteAudioStatus === 'alive' ? t('call.remoteAudioAlive') : t('call.remoteAudioSilent')}
    </span>
  ) : null;

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] bg-gray-950 flex flex-col"
      onClick={handleScreenTap}
    >
      {/* 504g: EIN dauerhaftes Remote-<video> trägt Bild UND Ton. Sobald ein
          remoteStream da ist, bleibt es gemountet (kein Remount → keine Ton-Lücke)
          und ist NIE display:none. Beim Video-Anruf mit Bild füllt es den Schirm;
          sonst (Audio-Anruf, Kamera aus) auf 1px unsichtbar verkleinert — der Ton
          läuft weiter, Avatar/Status liegen darüber. */}
      {remoteStream && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          aria-hidden="true"
          className={
            isVideoCallActive && hasRemoteVideo
              ? 'absolute inset-0 w-full h-full object-cover'
              : 'absolute top-0 start-0 w-px h-px opacity-0 pointer-events-none'
          }
        />
      )}

      {/* ── Video-Anruf aktiv ──────────────────────────────────────────────── */}
      {isVideoCallActive ? (
        <>
          {/* Remote-Bild kommt aus dem dauerhaften <video> oben; ohne Bild den
              Avatar-Fallback darüberlegen. */}
          {!hasRemoteVideo && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-gray-950">
              <div className="w-32 h-32 rounded-full overflow-hidden border-4 border-gray-700 shadow-2xl">
                <ImageWithFallback src={contactAvatar} alt={contactName} className="w-full h-full object-cover" />
              </div>
              <h2 className="text-xl font-bold text-white">{contactName}</h2>
              <p className="text-gray-400 text-sm">{formatTime(elapsed)}</p>
            </div>
          )}

          {/* Timer-Overlay oben */}
          <AnimatePresence>
            {showControls && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="absolute top-0 inset-x-0 z-20 pt-[calc(3rem_+_env(safe-area-inset-top))] pb-4 flex flex-wrap justify-center items-center gap-2 bg-gradient-to-b from-gray-950/70 to-transparent"
              >
                <span className="text-white/80 text-sm font-medium bg-black/30 px-4 py-1 rounded-full backdrop-blur-sm">
                  {formatTime(elapsed)}
                </span>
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
                {remoteAudioBadge}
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
          {remoteAudioBadge}
          {callState === 'active' && recording?.isRecording && <RecordingIndicator elapsed={recording.elapsed} />}
          {callState === 'active' && recording?.consent === 'requesting' && (
            <span className="text-xs text-yellow-400">{t('call.recordConsentWaiting')}</span>
          )}
          {callState === 'active' && recording?.consent === 'rejected' && (
            <span className="text-xs text-red-400">{t('call.recordConsentRejected')}</span>
          )}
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
            className="relative z-20 pb-[calc(3rem_+_env(safe-area-inset-bottom))] pt-6 px-6 bg-gradient-to-t from-gray-950 via-gray-950/80 to-transparent"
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
