/**
 * SpaceCallOverlay — Multi-Party Space-Call UI mit Screen Sharing
 *
 * Grid-View (bis 4 Teilnehmer) / Speaker-View (5+)
 * Teilnehmer-Liste mit Name/Avatar
 * Moderator-Controls (Mute/Kick)
 * Aktiver-Sprecher-Highlight (Audio-Level Detection)
 * Join/Leave Animationen
 * Screen Sharing: FSK >= 16 Gate, prominente Anzeige, Auto-Stop bei Tab-Wechsel
 */

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Phone, PhoneOff, Video, VideoOff, Mic, MicOff,
  CameraOff, Users, Crown, X, Volume2, VolumeX,
  RotateCcw, Monitor, MonitorOff, UserPlus, WifiOff, MessageCircleQuestion,
} from 'lucide-react';
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { useTranslation } from "@/i18n/react";
import { loadFsk } from '@/app/auth/fsk';
import { showCallerName } from '@/app/lib/notif-content';
import { setCallAnnouncement } from '@/app/lib/call-announcement';
import { hasTauriAndroidShell, nativeSetCallAudioMode } from '@/app/lib/native/bridge';
import { SpaceCallManager, MESH_PARTICIPANT_CAP } from '@/app/lib/space-call-manager';
import Button from './Button';
import Badge from './Badge';
import CallControlButton from './CallControlButton';
import { MediaScrim, MediaLabel, MEDIA_SURFACE } from './MediaOverlay';
import InlineError from "@/app/components/InlineError";
import LiveRegion from "@/app/components/LiveRegion";
import StatusCard from "@/app/components/StatusCard";
import NoticeBox from "@/app/components/NoticeBox";
import CallQuestionsSheet from "@/app/components/CallQuestionsSheet";
import { callQuestionsBadgeCount, type CallQuestionAction, type CallQuestionsView } from '@/app/lib/call-questions';
import type {
  SpaceCallState, SpaceCallParticipant, CallMediaType,
} from '@/app/lib/space-call-manager';

// ── Props ───────────────────────────────────────────────────────────────────

interface SpaceCallOverlayProps {
  callState: SpaceCallState;
  mediaType: CallMediaType;
  spaceName: string;
  participants: SpaceCallParticipant[];
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  moderatorIds: string[];
  myDeviceId: string;
  isScreenSharing: boolean;
  /** Signaling-Verbindung wird nach Abbruch (z.B. Server-Neustart) neu aufgebaut. */
  reconnecting?: boolean;
  /**
   * Was am Anruf nicht ging (Beitritt abgelehnt, Bildschirm-Teilen nicht
   * möglich). Steht IM Anruf-Bild und bleibt stehen, bis der nächste Versuch
   * läuft (`0 App Module.md` 0.1.56) — ein Toast wäre hier besonders schlecht:
   * wer im Anruf ist, schaut auf das Bild, nicht auf den Bildschirmrand.
   */
  callError?: string | null;
  /**
   * 3509d: a state of my own group call — members it cannot ring because they
   * are not my contacts (their app drops the ring, 11.12). A `warning` box,
   * not a refusal: the call runs for the others (0.1.12).
   */
  callNotice?: string | null;
  /**
   * 3278: Die SFU des Hauses ist weg und es sind mehr da, als das Mesh traegt
   * (`onSfuStrandedChange`) — der Anruf steht ohne Bild und Ton. Die Karte sagt
   * es und bietet `onRejoin` an.
   */
  sfuStranded?: boolean;
  onRejoin?: () => void;
  /** Callback: Teilnehmer-Anzeigename ermitteln */
  getDisplayName: (deviceId: string) => string;
  onLeave: () => void;
  onToggleMic: () => boolean;
  onToggleCamera: () => boolean;
  onSwitchCamera: () => void;
  onToggleScreenShare: () => void;
  onMuteRemote: (targetId: string) => void;
  onKick: (targetId: string) => void;
  /** Teilnehmer zum Space-Call hinzufügen */
  onAddParticipant?: () => void;
  /**
   * 2956 (0.1.93): participants who are GUESTS — in the call, not in the
   * house. Their tile carries Badge „Gast" on every device in the call.
   */
  guestIds?: string[];
  /** 2956: this device is the guest — Badge „Gast" beside the title. */
  asGuest?: boolean;
  /**
   * Deckt gerade eine Vollbild-Sperre den Schirm (1605o)? Dann richtet sich
   * dieses Fenster nach „Anruf: wer anruft" — wie der 1:1-Anruf daneben.
   * Verborgen wird der Name des HAUSES und die Namen der Teilnehmer: beides
   * sagt etwas über Menschen, und ein Gruppen-Anruf sagt zusätzlich, mit WEM
   * jemand zusammen ist. Der Anruf selbst läuft unverändert weiter.
   */
  locked?: boolean;
  /**
   * 556: the questions of this call (`call-questions.ts`). With it the bar
   * carries „Fragen" and the sheet; without it (the circle's group call)
   * neither exists.
   */
  questions?: {
    view: CallQuestionsView;
    /** The guardian turned the child's votes off (`areChildCallVotesBlocked`). */
    votesBlocked: boolean;
    onAsk: (text: string, anon: boolean) => Promise<boolean>;
    onVote: (id: string, on: boolean) => void;
    onModerate: (id: string, action: CallQuestionAction) => void;
    onSetApproval: (on: boolean) => void;
  };
}

// ── Audio-Level Detection ───────────────────────────────────────────────────

function useAudioLevel(stream: MediaStream | null): number {
  const [level, setLevel] = useState(0);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    if (!stream || stream.getAudioTracks().length === 0) {
      setLevel(0);
      return;
    }

    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      ctxRef.current = ctx;
      analyserRef.current = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setLevel(avg / 255);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // AudioContext nicht verfuegbar
    }

    return () => {
      cancelAnimationFrame(rafRef.current);
      ctxRef.current?.close();
      ctxRef.current = null;
      analyserRef.current = null;
    };
  }, [stream]);

  return level;
}

// ── Participant Tile ────────────────────────────────────────────────────────

interface ParticipantTileProps {
  participant: SpaceCallParticipant;
  displayName: string;
  isModerator: boolean;
  /** 2956: in the call, not in the house (Badge „Gast", 0.1.93). */
  isGuest: boolean;
  isActiveSpeaker: boolean;
  isSpeakerView: boolean;
  isPrimarySpeaker: boolean;
  showModControls: boolean;
  onMute: () => void;
  onKick: () => void;
}

function ParticipantTile({
  participant, displayName, isModerator, isGuest, isActiveSpeaker,
  isSpeakerView, isPrimarySpeaker, showModControls, onMute, onKick,
}: ParticipantTileProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasVideo = participant.stream?.getVideoTracks().some(t => t.readyState === 'live' && t.enabled) ?? false;

  // 504h: EIN dauerhaftes, nicht stummgeschaltetes <video> pro Teilnehmer trägt
  // Bild UND Ton. Vorgeschichte (analog 504g): Bei Audio-only-Teilnehmern wurde
  // ein verstecktes <audio className="hidden"> (display:none) gerendert und das
  // videoRef per `as any` darauf umgehängt. Auf der Android-System-WebView spielt
  // ein display:none-Element einen Remote-WebRTC-Stream aber NICHT ab — also
  // blieben Audio-only-Teilnehmer stumm; zusätzlich riss der Wechsel
  // <video>↔<audio> (Remount bei hasVideo-Änderung) srcObject ab. Jetzt bleibt das
  // <video> dauerhaft gemountet (nie display:none, nur auf 1px verkleinert, wenn
  // kein Bild da ist — Ton läuft weiter, Avatar liegt darüber). play() explizit,
  // weil ein nachträglich per srcObject gefülltes Element auf der WebView nicht von
  // allein startet.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const stream = participant.stream ?? null;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [participant.stream]);

  const initials = displayName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.8 }}
      transition={{ duration: 0.3 }}
      className={`relative rounded-2xl overflow-hidden ${
        isPrimarySpeaker && isSpeakerView ? 'col-span-2 row-span-2' : ''
      } ${isActiveSpeaker ? 'ring-2 ring-accent' : 'ring-1 ring-line'} bg-background`}
    >
      {/* Dauerhaftes Remote-<video>: trägt Bild UND Ton, nie display:none. Mit Bild
          füllt es die Kachel; ohne Bild auf 1px verkleinert — der Ton läuft weiter,
          der Avatar darunter liegt darüber. */}
      {participant.stream && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          aria-hidden="true"
          className={
            hasVideo
              ? 'w-full h-full object-cover'
              : 'absolute top-0 start-0 w-px h-px opacity-0 pointer-events-none'
          }
        />
      )}
      {!hasVideo && (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-background">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center text-xl font-bold ${
            isActiveSpeaker ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg-muted'
          }`}>
            {initials}
          </div>
        </div>
      )}

      {/* Name + Moderator Badge — Aufschrift auf dem Videobild (0.1.27):
          weiss auf dem Scrim, Bedeutung über Symbol + Text, nicht über Farbe. */}
      <MediaScrim side="bottom" />
      <div className="absolute bottom-0 inset-x-0 px-3 py-2 flex items-center gap-1.5 text-white">
        {isModerator && (
          <>
            <Crown size={12} className="shrink-0" aria-hidden="true" />
            <span className="sr-only">{t('spaceCall.isModerator')}</span>
          </>
        )}
        <span className="text-xs font-medium truncate">{displayName}</span>
        {isGuest && <Badge className="shrink-0">{t('spaceCall.guestBadge')}</Badge>}
        {isActiveSpeaker && (
          <>
            <Volume2 size={12} className="shrink-0 animate-pulse" aria-hidden="true" />
            <span className="sr-only">{t('spaceCall.isSpeaking')}</span>
          </>
        )}
      </div>

      {/* Moderator-Controls */}
      {showModControls && (
        <div className="absolute top-2 end-2 flex gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => { e.stopPropagation(); onMute(); }}
            className={`${MEDIA_SURFACE} hover:bg-danger hover:text-danger-fg`}
            title="Stummschalten"
            aria-label="Stummschalten"
          >
            <MicOff size={14} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => { e.stopPropagation(); onKick(); }}
            className={`${MEDIA_SURFACE} hover:bg-danger hover:text-danger-fg`}
            title="Entfernen"
            aria-label="Entfernen"
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>
      )}
    </motion.div>
  );
}

// ── Local Video PiP ─────────────────────────────────────────────────────────

function LocalPip({
  stream, isCameraOff, cameraUnavailable, containerRef,
}: {
  stream: MediaStream | null;
  isCameraOff: boolean;
  cameraUnavailable: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hasVideo = !cameraUnavailable && !isCameraOff &&
    (stream?.getVideoTracks().some(t => t.readyState === 'live' && t.enabled) ?? false);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <motion.div
      drag
      dragConstraints={containerRef}
      dragElastic={0.05}
      dragMomentum={false}
      initial={{ x: 16, y: typeof window !== 'undefined' ? window.innerHeight - 200 : 500 }}
      className="absolute top-0 start-0 w-24 h-32 rounded-2xl border-2 border-line shadow-2xl z-10 cursor-grab active:cursor-grabbing overflow-hidden"
      style={{ touchAction: 'none' }}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover pointer-events-none"
          style={{ transform: 'scaleX(-1)' }}
        />
      ) : (
        <div className="w-full h-full bg-surface flex flex-col items-center justify-center gap-1">
          <CameraOff size={16} className="text-fg-muted" aria-hidden="true" />
          <span className="text-[9px] text-fg-muted text-center px-1">
            {cameraUnavailable ? 'Keine Kamera' : 'Kamera aus'}
          </span>
        </div>
      )}
    </motion.div>
  );
}

// ── Screen-Share Prominente Anzeige ─────────────────────────────────────────

function ScreenShareView({
  stream,
  sharerName,
}: {
  stream: MediaStream;
  sharerName: string;
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="relative w-full flex-1 min-h-0 bg-background rounded-xl overflow-hidden border-2 border-accent/30">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className="w-full h-full object-contain"
      />
      <div className="absolute top-3 start-3 bg-accent backdrop-blur-sm rounded-lg px-3 py-1 flex items-center gap-2">
        <Monitor size={14} className="text-fg" aria-hidden="true" />
        <span className="text-xs text-fg font-medium">
          {t('call.screenShareRemote', { name: sharerName })}
        </span>
      </div>
    </div>
  );
}

// ── Haupt-Overlay ───────────────────────────────────────────────────────────

export default function SpaceCallOverlay({
  callState, mediaType, spaceName,
  participants, localStream, localScreenStream, moderatorIds, myDeviceId, isScreenSharing,
  callError = null,
  callNotice = null,
  reconnecting = false,
  sfuStranded = false, onRejoin,
  getDisplayName, onLeave, onToggleMic, onToggleCamera,
  onSwitchCamera, onToggleScreenShare, onMuteRemote, onKick, guestIds, asGuest,
  onAddParticipant,
  locked = false,
  questions,
}: SpaceCallOverlayProps) {
  const { t } = useTranslation();
  // Hinter einer Sperre entscheidet der Schalter des Nutzers, nicht wir.
  const nameZeigen = !locked || showCallerName();

  // Den Zustand an die stehende Anruf-Ansage an der App-Wurzel melden (1745ay).
  // Dieses Fenster wird erst mit dem Gruppenanruf eingehängt (`App.tsx`,
  // `SpacesScreen`); ein Ansage-Bereich darin käme mit „Tritt bei…" herein und
  // bliebe stumm (0.1.64) — wer nicht auf den Schirm sieht, erführe weder, dass
  // der Beitritt läuft, noch, ob er geklappt hat. Beim Aushängen zurückziehen,
  // sonst stünde die Ansage nach dem Anruf weiter da. Der Name geht roh mit; ob
  // er gesagt wird, entscheidet `CallAnnouncer` mit dem Sperr-Zustand der App.
  const ansageOwner = useRef(Symbol('space-call-overlay'));
  useEffect(() => {
    const owner = ansageOwner.current;
    setCallAnnouncement(owner, callState === 'idle' ? null : { kind: 'group', groupState: callState, groupName: spaceName });
  }, [callState, spaceName]);
  useEffect(() => {
    const owner = ansageOwner.current;
    return () => setCallAnnouncement(owner, null);
  }, []);
  // EIN Griff statt vieler: jeder Ort, der einen Teilnehmer benennt, geht durch
  // `namen()` — die Kacheln, die Liste und der Hinweis „X teilt den Bildschirm".
  // Wer hier eine Stelle vergisst, verrät genau dort weiter; ein einziger Griff
  // kann nicht halb angewandt werden.
  const namen = useCallback(
    (deviceId: string) => (nameZeigen ? getDisplayName(deviceId) : t('call.unknownCaller')),
    [nameZeigen, getDisplayName, t],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // 504o — Lautsprecher/Hörer wie im 1:1-Anruf (CallOverlay): Start IMMER Hörer,
  // Knopf schaltet auf Lautsprecher. Nur auf nativer Android-Hülle (AudioManager).
  // Only the Android shell routes audio (set_call_audio_mode); the iPhone app
  // has no such command yet (3375ab) — no switch that does nothing.
  const speakerSupported = hasTauriAndroidShell();
  const [speaker, setSpeaker] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  // 556: the questions sheet over the call.
  const [questionsOpen, setQuestionsOpen] = useState(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isMod = !!myDeviceId && moderatorIds.includes(myDeviceId);
  // 556g: open questions; a moderator counts the waiting ones too.
  const questionCount = questions ? callQuestionsBadgeCount(questions.view.questions, isMod) : 0;
  const isVideoCall = mediaType === 'video';
  const totalParticipants = participants.length + 1; // +1 fuer mich

  // FSK >= 16 Gate fuer Screen Sharing
  const fsk = loadFsk();
  const canScreenShare = (fsk?.level ?? 0) >= 16;
  const screenShareSupported = SpaceCallManager.isScreenShareSupported();

  // Aktiver Screen-Share finden (lokal oder remote)
  const activeScreenShare = useMemo(() => {
    if (isScreenSharing && localScreenStream) {
      return { stream: localScreenStream, sharerName: t('call.screenShareActive'), isLocal: true };
    }
    for (const p of participants) {
      if (p.screenStream) {
        return { stream: p.screenStream, sharerName: namen(p.deviceId), isLocal: false };
      }
    }
    return null;
  }, [isScreenSharing, localScreenStream, participants, namen, t]);
  const useSpeakerView = totalParticipants > 4;

  // ── Audio-Level Detection fuer aktiven Sprecher ─────────────────────────
  const speakerLevels = useMemo(() => {
    const map = new Map<string, number>();
    // Fuer Remote-Teilnehmer: AudioContext-basiert waere optimal,
    // aber wir verwenden hier einen vereinfachten Ansatz:
    // der erste Teilnehmer mit aktivem Audio-Track gilt als Sprecher
    for (const p of participants) {
      const hasAudio = p.stream?.getAudioTracks().some(t => t.readyState === 'live' && t.enabled) ?? false;
      map.set(p.deviceId, hasAudio ? 0.5 : 0); // Vereinfacht
    }
    return map;
  }, [participants]);

  // Aktivster Sprecher ermitteln (vereinfacht: erster mit Audio)
  const activeSpeakerId = useMemo(() => {
    for (const p of participants) {
      const hasAudio = p.stream?.getAudioTracks().some(t => t.readyState === 'live' && t.enabled) ?? false;
      if (hasAudio) return p.deviceId;
    }
    return null;
  }, [participants]);

  // ── Timer ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (callState !== 'active') { setElapsed(0); return; }
    const t = setInterval(() => setElapsed(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [callState]);

  // ── 504o: Anruf-Ton-Routing (Hörer/Lautsprecher) auf nativer Android-Hülle ──
  useEffect(() => {
    if (!speakerSupported) return;
    if (callState === 'active') nativeSetCallAudioMode(true, speaker);
  }, [callState, speaker, speakerSupported]);

  useEffect(() => {
    if (!speakerSupported) return;
    return () => { nativeSetCallAudioMode(false, false); };
  }, [speakerSupported]);

  const toggleSpeaker = useCallback(() => setSpeaker(s => !s), []);

  // ── Auto-Hide Controls ────────────────────────────────────────────────────
  const resetHideTimer = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    if (callState === 'active' && isVideoCall) {
      hideTimerRef.current = setTimeout(() => setControlsVisible(false), 4000);
    }
  }, [callState, isVideoCall]);

  useEffect(() => {
    resetHideTimer();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [resetHideTimer]);

  const formatTime = (s: number) =>
    `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

  const handleToggleMic = useCallback(() => {
    const enabled = onToggleMic();
    setIsMuted(!enabled);
  }, [onToggleMic]);

  const handleToggleCamera = useCallback(() => {
    const enabled = onToggleCamera();
    setIsCameraOff(!enabled);
  }, [onToggleCamera]);

  if (callState === 'idle') return null;

  const showControls = controlsVisible || !isVideoCall || callState !== 'active';
  const cameraUnavailable = isVideoCall && !localStream?.getVideoTracks().some(t => t.readyState === 'live');

  // ── Joining State ─────────────────────────────────────────────────────────
  if (callState === 'joining') {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="inset-visible z-[100] bg-background flex flex-col items-center justify-center gap-6 safe-area"
      >
        <div className="w-20 h-20 rounded-full bg-accent-soft flex items-center justify-center">
          <Phone size={32} className="text-accent animate-pulse" aria-hidden="true" />
        </div>
        {nameZeigen && (
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-fg">{spaceName}</h2>
            {asGuest && <Badge>{t('spaceCall.guestBadge')}</Badge>}
          </div>
        )}
        <p className="text-fg-muted text-sm">{t('spaceCall.joining')}</p>
        <Button variant="danger" onClick={onLeave} className="mt-4 px-6 rounded-full">
          {t('spaceCall.cancel')}
        </Button>
      </motion.div>
    );
  }

  // ── Leaving State ─────────────────────────────────────────────────────────
  if (callState === 'leaving') {
    return (
      <motion.div
        initial={{ opacity: 1 }}
        animate={{ opacity: 0 }}
        transition={{ duration: 0.5 }}
        className="inset-visible z-[100] bg-background flex items-center justify-center"
      >
        <p className="text-fg-muted text-sm">{t('spaceCall.leaving')}</p>
      </motion.div>
    );
  }

  // ── Active Call ───────────────────────────────────────────────────────────
  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="inset-visible z-[100] bg-background flex flex-col"
      onClick={resetHideTimer}
    >
      {/* Header */}
      <AnimatePresence>
        {showControls && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="absolute top-0 inset-x-0 z-20 pt-[calc(3rem_+_env(safe-area-inset-top))] pb-4 px-4 flex items-center justify-between text-white"
          >
            {/* Kopfzeile liegt auf dem Videobild → Aufschrift auf Medien (0.1.27):
                Scrim trägt die Lesbarkeit, die Schrift bleibt weiss. */}
            <MediaScrim side="top" />
            <div className="relative flex items-center gap-2">
              {nameZeigen && <span className="font-bold text-sm truncate max-w-[180px]">{spaceName}</span>}
              {nameZeigen && asGuest && <Badge>{t('spaceCall.guestBadge')}</Badge>}
              <span className="text-xs">
                <Users size={12} className="inline me-1" aria-hidden="true" />
                {totalParticipants}
              </span>
            </div>
            <div className="relative flex items-center gap-2">
              <MediaLabel className="text-xs font-medium">{formatTime(elapsed)}</MediaLabel>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reconnect-Hinweis: Signaling-Verbindung wird neu aufgebaut (z.B. nach
          Server-Neustart). Der Anruf läuft über das P2P-Mesh weiter. Immer
          sichtbar (nicht auto-versteckt) und per aria-live angekündigt.
          Ansage-Bereich steht vorher schon da (0.1.64): sonst bliebe der Hinweis
          beim Erscheinen stumm. */}
      <LiveRegion tone="polite" className="absolute top-24 inset-x-0 z-30 flex justify-center px-4 pointer-events-none">
        {reconnecting && (
          <div className="flex items-center gap-2 rounded-full bg-warning px-4 py-2 text-sm font-medium text-warning-fg shadow-lg motion-safe:animate-pulse">
            <WifiOff size={16} aria-hidden="true" />
            <span>{t('spaceCall.reconnecting')}</span>
          </div>
        )}
      </LiveRegion>

      {/* Die Absage im Anruf — an ihrem Ort, und sie bleibt stehen. Auf dem
          dunklen Anruf-Bild sitzt sie in einer eigenen Fläche, damit die
          Gefahr-Rolle lesbar bleibt (0.1.2: Fläche wählt die Aufschrift).
          Hülle und Absage stehen immer (0.1.64), nur der Satz und die Fläche kommen
          mit dem Fehler — ohne ihn ist die Hülle null hoch und fängt keinen Tipp. */}
      <div className="absolute top-36 inset-x-0 z-30 flex justify-center px-4">
        <div className={callError ? "max-w-md w-full rounded-xl bg-surface px-3 py-2 shadow-lg" : undefined}>
          <InlineError className="mt-0">{callError}</InlineError>
        </div>
      </div>

      {/* 3278: Knoten weg, zu viele fuers Mesh — Zustand mit dem Knopf, der ihn
          loest (0.1.13). Kommt waehrend des Anrufs dazu, darum im Ansage-Bereich
          (0.1.64); auf dem Anruf-Bild in eigener Flaeche wie die Absage darueber. */}
      <LiveRegion tone="polite" className="absolute top-48 inset-x-0 z-30 flex flex-col items-center gap-2 px-4">
        {callNotice && callState === 'active' && (
          <div className="max-w-md w-full rounded-xl bg-surface shadow-lg">
            <NoticeBox tone="warning">{callNotice}</NoticeBox>
          </div>
        )}
        {sfuStranded && (
          <div className="max-w-md w-full rounded-2xl bg-surface shadow-lg">
            <StatusCard
              tone="warning"
              icon={<WifiOff size={18} aria-hidden="true" />}
              title={t('spaceCall.sfuLostTitle')}
              description={t('spaceCall.sfuLostBody', { cap: MESH_PARTICIPANT_CAP, count: totalParticipants })}
              action={onRejoin ? (
                <Button size="sm" variant="secondary" onClick={onRejoin}>{t('spaceCall.sfuLostRejoin')}</Button>
              ) : undefined}
            />
          </div>
        )}
      </LiveRegion>

      {/* Screen Share: prominente Position (grosses Fenster) */}
      {activeScreenShare && (
        <div className="pt-24 px-2 flex-1 min-h-0 max-h-[60vh]">
          <ScreenShareView
            stream={activeScreenShare.stream}
            sharerName={activeScreenShare.sharerName}
          />
        </div>
      )}

      {/* Participant Grid / Speaker View */}
      <div className={`${activeScreenShare ? 'h-28 shrink-0 px-2 pb-28' : 'flex-1 pt-24 pb-28 px-2'} ${
        activeScreenShare
          ? 'flex gap-2 overflow-x-auto'
          : useSpeakerView
          ? 'grid grid-cols-3 grid-rows-[2fr_1fr] gap-2'
          : `grid gap-2 ${
              totalParticipants <= 2 ? 'grid-cols-1' :
              totalParticipants <= 4 ? 'grid-cols-2' : 'grid-cols-2'
            }`
      }`}>
        <AnimatePresence mode="popLayout">
          {participants.map(p => (
            <ParticipantTile
              key={p.deviceId}
              participant={p}
              displayName={namen(p.deviceId)}
              isModerator={moderatorIds.includes(p.deviceId)}
              isGuest={!!guestIds?.includes(p.deviceId)}
              isActiveSpeaker={p.deviceId === activeSpeakerId}
              isSpeakerView={!activeScreenShare && useSpeakerView}
              isPrimarySpeaker={!activeScreenShare && useSpeakerView && p.deviceId === activeSpeakerId}
              showModControls={isMod && p.deviceId !== myDeviceId}
              onMute={() => onMuteRemote(p.deviceId)}
              onKick={() => onKick(p.deviceId)}
            />
          ))}
        </AnimatePresence>
      </div>

      {/* Local PiP (Video-Call) */}
      {isVideoCall && callState === 'active' && (
        <LocalPip
          stream={localStream}
          isCameraOff={isCameraOff}
          cameraUnavailable={!!cameraUnavailable}
          containerRef={containerRef}
        />
      )}

      {/* Controls */}
      <AnimatePresence>
        {showControls && (
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={{ duration: 0.2 }}
            className="absolute bottom-0 inset-x-0 z-20 pb-[calc(2.5rem_+_env(safe-area-inset-bottom))] pt-6 px-6"
            onClick={e => e.stopPropagation()}
          >
            {/* Leiste liegt auf dem Videobild → 0.1.27: Scrim + weisse Aufschrift.
                Dieselben Knöpfe wie im 1:1-Anruf — ein gemeinsamer Baustein
                (`CallControlButton`), keine seiten-eigenen Kreise mehr.
                `flex-wrap`: bis zu 7 Knöpfe laufen auf einem schmalen Schirm
                sonst aus dem Bild, statt in die zweite Reihe zu rutschen. */}
            <MediaScrim side="bottom" />
            <div className="relative flex flex-wrap justify-center gap-3 sm:gap-5">
              {/* Mic — stumm ist ein echter Warn-Zustand (0.1.27) → voll rot */}
              <CallControlButton
                onClick={handleToggleMic}
                state={isMuted ? 'warn' : 'off'}
                label={isMuted ? t('call.micOn') : t('call.micOff')}
                icon={isMuted ? <MicOff size={24} aria-hidden="true" /> : <Mic size={24} aria-hidden="true" />}
              />

              {/* Camera (nur bei Video-Call) */}
              {isVideoCall && !cameraUnavailable && (
                <CallControlButton
                  onClick={handleToggleCamera}
                  state={isCameraOff ? 'warn' : 'off'}
                  label={isCameraOff ? t('call.cameraOn') : t('call.cameraOff')}
                  icon={isCameraOff ? <VideoOff size={24} aria-hidden="true" /> : <Video size={24} aria-hidden="true" />}
                />
              )}

              {/* Kamera wechseln (nur bei Video-Call) */}
              {isVideoCall && !cameraUnavailable && (
                <CallControlButton
                  onClick={onSwitchCamera}
                  label={t('spaceCall.switchCamera')}
                  icon={<RotateCcw size={24} aria-hidden="true" />}
                />
              )}

              {/* Screen Share — FSK >= 16 Gate + Browser-Detection.
                  Teilen läuft ist KEIN Warn-Zustand → heller An-Zustand statt
                  Akzent-Blau (0.1.27); `MonitorOff` trägt ihn mit. Gesperrt
                  bleibt der Knopf auf der Medien-Fläche und wird nur
                  abgeblendet — eine Theme-Fläche gehört nicht aufs Videobild. */}
              {/* 1057m: Unter FSK 16 gibt es den Knopf GAR NICHT — vorher stand
                  er abgeblendet da und hieß „Bildschirm teilen ab FSK 16". Das ist
                  der gesperrte Knopf MIT Alters-Begründung, den Katalog-Regel 1
                  ausschließt, und mitten im Anruf ist er besonders sichtbar.

                  „Gerät kann es nicht" (`screenShareSupported`) bleibt dagegen ein
                  abgeblendeter Knopf mit Erklärung: das ist keine Altersgrenze,
                  sondern eine Eigenschaft des Geräts — dort hilft der Hinweis. */}
              {canScreenShare && (
                <CallControlButton
                  onClick={onToggleScreenShare}
                  disabled={!screenShareSupported}
                  state={isScreenSharing ? 'on' : 'off'}
                  label={
                    !screenShareSupported ? t('call.screenShareNotSupported') :
                    isScreenSharing ? t('call.screenShareStop') : t('call.screenShare')
                  }
                  title={!screenShareSupported ? t('call.screenShareNotSupported') : undefined}
                  icon={isScreenSharing ? <MonitorOff size={24} aria-hidden="true" /> : <Monitor size={24} aria-hidden="true" />}
                />
              )}

              {/* Lautsprecher/Hörer (504o) — nur auf nativer Android-Hülle.
                  Lautsprecher an warnt nicht → hell, nicht rot (0.1.27). */}
              {speakerSupported && callState === 'active' && (
                <CallControlButton
                  onClick={toggleSpeaker}
                  state={speaker ? 'on' : 'off'}
                  label={speaker ? t('call.speakerOff') : t('call.speakerOn')}
                  icon={speaker ? <Volume2 size={24} aria-hidden="true" /> : <VolumeX size={24} aria-hidden="true" />}
                />
              )}

              {/* 556: Fragen — the number of open questions on the button
                  (0.1.39 count); the button's name says it in words. */}
              {questions && callState === 'active' && (
                <span className="relative inline-flex">
                  <CallControlButton
                    onClick={() => setQuestionsOpen(true)}
                    label={questionCount > 0
                      ? t('spaceCall.questions.buttonCount', { count: questionCount })
                      : t('spaceCall.questions.button')}
                    icon={<MessageCircleQuestion size={24} aria-hidden="true" />}
                  />
                  <span aria-hidden="true" className="absolute -top-1 -end-1 pointer-events-none">
                    <Badge form="count" tone="accent" count={questionCount} ariaLabel={t('spaceCall.questions.buttonCount', { count: questionCount })} />
                  </span>
                </span>
              )}

              {/* Teilnehmer hinzufügen */}
              {onAddParticipant && (
                <CallControlButton
                  onClick={onAddParticipant}
                  label={t('call.addParticipant')}
                  icon={<UserPlus size={24} aria-hidden="true" />}
                />
              )}

              {/* Auflegen */}
              <CallControlButton
                onClick={onLeave}
                state="hangup"
                label={t('call.hangup')}
                icon={<PhoneOff size={24} aria-hidden="true" />}
              />
            </div>
            {/* Hinweis wenn Screen Share nicht verfuegbar */}
            {!screenShareSupported && (
              <p className="text-center text-xs text-warning mt-2">{t('call.screenShareNotSupported')}</p>
            )}
            {/* 1057m: Der zweite Satz „Bildschirm teilen ab FSK 16" ist weg —
                der Knopf darüber wird unter der Stufe gar nicht mehr gerendert,
                und eine Alters-Begründung gehört in keinen Nutzer-Text. Der
                „Gerät kann es nicht"-Hinweis darüber bleibt: den kann der Mensch
                auflösen (anderes Gerät), da hilft er. */}
          </motion.div>
        )}
      </AnimatePresence>

      {questions && (
        <CallQuestionsSheet
          open={questionsOpen && callState === 'active'}
          onClose={() => setQuestionsOpen(false)}
          view={questions.view}
          isModerator={isMod}
          votesBlocked={questions.votesBlocked}
          nameOf={namen}
          onAsk={questions.onAsk}
          onVote={questions.onVote}
          onModerate={questions.onModerate}
          onSetApproval={questions.onSetApproval}
        />
      )}
    </motion.div>
  );
}
