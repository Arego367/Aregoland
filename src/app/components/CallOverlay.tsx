/**
 * CallOverlay — Sprach- und Video-Anruf UI
 *
 * Nutzt eine SEPARATE WebRTC PeerConnection (nicht den Chat-DataChannel)
 * mit MediaStream (getUserMedia) für Audio/Video.
 * Signaling läuft über den bestehenden Chat-DataChannel als JSON-Nachrichten.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, CameraOff, UserPlus, Circle, Square, Clock, X, Monitor, MonitorOff } from 'lucide-react';
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { useTranslation } from "@/i18n/react";
import { ImageWithFallback } from '@/app/components/ImageWithFallback';
import { getInitials } from '@/app/lib/initials';
import { MediaScrim, MediaLabel, MEDIA_SURFACE } from '@/app/components/MediaOverlay';
import { OVERLAY_BG } from '@/app/components/ui/AppDialog';
import Button from '@/app/components/Button';
import LiveRegion from '@/app/components/LiveRegion';
import CallControlButton from '@/app/components/CallControlButton';
import { CallTone } from '@/app/lib/call-tone';
import type { CallAudioRouteId, CallAudioRoutes } from '@/app/lib/native/bridge';
import CallAudioRouteButton from '@/app/components/CallAudioRouteButton';
import { useCallAudioRoute } from '@/app/hooks/use-call-audio-route';
import { showCallerName } from '@/app/lib/notif-content';
import { setCallAnnouncement } from '@/app/lib/call-announcement';
import { testCallsSilent } from '@/app/lib/test-app';
import type { CallRecordingState, CallRecordingActions } from '@/app/hooks/useCallRecording';
import { loadFsk } from '@/app/auth/fsk';
import { isScreenShareSupported, ownShareHintOnly, setScreenSharePipTile } from '@/app/lib/screen-capture';
import { usePictureInPicture } from '@/app/hooks/use-picture-in-picture';
import CallPipTile from './CallPipTile';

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
  /**
   * 4893: die eigene Kamera im laufenden Anruf an/aus — aus dem Sprachanruf
   * wird ein Videoanruf und zurück, ohne Auflegen. Antwortet, ob es geklappt hat.
   */
  onSetCamera?: (on: boolean) => Promise<boolean>;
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
   * 666k: Der Angerufene hat ANGENOMMEN, seine Leitung baut noch auf (Annehmen am
   * gesperrten/geschlossenen Gerät). Zeigt im 'dialing'/'ringing' „Angenommen —
   * Verbindung wird hergestellt" statt des Klingel-Texts, damit der Anrufer
   * dranbleibt statt aufzulegen.
   */
  remoteAcceptPending?: boolean;
  /**
   * Deckt gerade eine Vollbild-Sperre den Schirm (1605o)? Dann richtet sich das
   * Fenster nach „Anruf: wer anruft" — genau wie der Anruf-Streifen, aus dem es
   * hervorgeht, und wie die Meldung des Betriebssystems.
   *
   * WARUM AUCH HIER, obwohl man erst nach dem Annehmen hierher kommt: der
   * Streifen hinter der Sperre lässt Annehmen mit Absicht zu, und der Weg ist
   * EIN Tipp. Wer das gesperrte Gerät in der Hand hält, drückte Annehmen und
   * las den Namen als fette Überschrift über der Sperre (gemessen, 1605l) — der
   * Schutz eine Ebene höher war damit einen Finger tief. Das Gegenargument
   * („wer angenommen hat, hört die Gegenseite ohnehin") trägt für den Besitzer,
   * nicht für den Fall, für den der Schalter gemacht ist: eine Stimme ist kein
   * Name, und der Name steht auch dann da, wenn niemand etwas sagt.
   *
   * Verborgen wird der Name UND das Bild. Ein Gesicht sagt dasselbe wie ein
   * Name; nur die Überschrift zu leeren wäre die Sorte Riegel, die von außen
   * wie ein Schutz aussieht und keiner ist.
   */
  locked?: boolean;
  /**
   * 955: OHNE Einblendung erscheinen. Für das Aufbau-Fenster, das direkt beim
   * Start über der noch nicht gemalten App liegt: Eine Einblendung ließe für ihre
   * Dauer die Startseite durchschimmern — genau das, was der Nutzer nicht sehen
   * soll („nicht App Startseite").
   */
  instant?: boolean;
  /** 5043: the own screen share runs (the button shows „Teilen beenden"). */
  isScreenSharing?: boolean;
  /** 5043: the own shared screen — big on the computer, only a hint in the phone app. */
  ownScreenStream?: MediaStream | null;
  /** 5043: the other side's shared screen — shown big with „{{name}} teilt den Bildschirm". */
  remoteScreenStream?: MediaStream | null;
  /** 5043: „Bildschirm teilen" / „Teilen beenden" — from FSK 16, where the device can share. */
  onToggleScreenShare?: () => void;
}

// ── CallControls ────────────────────────────────────────────────────────────
// Erweiterbar: später kommen Desktop teilen, Effekte, Layout-Wechsel etc.

interface CallControlsProps {
  callType: CallType;
  callState: CallState;
  cameraUnavailable?: boolean;
  isMuted: boolean;
  isCameraOff: boolean;
  /** 4893: the camera switches in the running call — in a voice call too. */
  cameraSwitch?: boolean;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onHangup: () => void;
  onAddParticipant?: () => void;
  /** 5043: screen share — the button only where it may and can share. */
  isScreenSharing?: boolean;
  onToggleScreenShare?: () => void;
  recording?: CallRecordingState;
  onRecordToggle?: () => void;
  /** 504o/4470: Ton-Ausgabe (Kopfhörer/Hörer/Lautsprecher) — nur auf nativer Android-Hülle. */
  audioRoutes?: CallAudioRoutes | null;
  onSelectAudioRoute?: (route: CallAudioRouteId) => void;
}

function CallControls({
  callType, callState, cameraUnavailable, isMuted, isCameraOff, cameraSwitch,
  onToggleMute, onToggleCamera, onHangup, onAddParticipant,
  isScreenSharing = false, onToggleScreenShare,
  recording, onRecordToggle,
  audioRoutes, onSelectAudioRoute,
}: CallControlsProps) {
  const { t } = useTranslation();
  // flex-wrap: bis zu 6 Knöpfe (Mikro, Kamera, Lautsprecher, Teilnehmer,
  // Aufnahme, Auflegen) — was auf einem schmalen Schirm nicht mehr in die Reihe
  // passt, rutscht in die zweite, statt aus dem Bild zu laufen.
  return (
    <div className="relative flex flex-wrap justify-center gap-3 sm:gap-5">
      <CallControlButton
        icon={isMuted ? <MicOff size={24} aria-hidden="true" /> : <Mic size={24} aria-hidden="true" />}
        onClick={onToggleMute}
        // Stumm ist ein echter Warn-Zustand (dich hört gerade keiner) → voll rot
        // (0.1.27). Das durchgestrichene Mikro trägt ihn mit, nicht die Farbe allein.
        state={isMuted ? 'warn' : 'off'}
        label={isMuted ? t('call.micOn') : t('call.micOff')}
      />
      {/* 5043: screen share right after the mic, as in the group call's bar.
          Sharing is no warning → the light on-state (0.1.27); `MonitorOff`
          carries it as well. */}
      {callState === 'active' && onToggleScreenShare && (
        <CallControlButton
          icon={isScreenSharing ? <MonitorOff size={24} aria-hidden="true" /> : <Monitor size={24} aria-hidden="true" />}
          onClick={onToggleScreenShare}
          state={isScreenSharing ? 'on' : 'off'}
          label={isScreenSharing ? t('call.screenShareStop') : t('call.screenShare')}
        />
      )}
      {(callType === 'video' || cameraSwitch) && !cameraUnavailable && (
        <CallControlButton
          icon={isCameraOff ? <VideoOff size={24} aria-hidden="true" /> : <Video size={24} aria-hidden="true" />}
          onClick={onToggleCamera}
          // 4893: in a voice call the camera off is the normal state, „on“ the
          // light one (a picture goes out) — like the loudspeaker; in a video
          // call the camera off stays the warning it was.
          state={callType === 'video' ? (isCameraOff ? 'warn' : 'off') : (isCameraOff ? 'off' : 'on')}
          label={isCameraOff ? t('call.cameraOn') : t('call.cameraOff')}
        />
      )}
      {callState === 'active' && onSelectAudioRoute && (
        // Lautsprecher an ist KEINE Warnung — heller An-Zustand statt rot (0.1.27).
        <CallAudioRouteButton state={audioRoutes ?? null} onSelect={onSelectAudioRoute} />
      )}
      {callState === 'active' && onAddParticipant && (
        <CallControlButton
          icon={<UserPlus size={24} aria-hidden="true" />}
          onClick={onAddParticipant}
          label={t('call.addParticipant')}
        />
      )}
      {onRecordToggle && (
        <CallControlButton
          icon={recording?.isRecording ? <Square size={24} aria-hidden="true" /> : <Circle size={24} aria-hidden="true" />}
          onClick={onRecordToggle}
          // Laufende Aufnahme warnt (es wird mitgeschnitten) → rot, wie überall.
          state={recording?.isRecording || recording?.consent === 'requesting' ? 'warn' : 'off'}
          label={recording?.isRecording ? t('call.recordStop') : t('call.recordStart')}
        />
      )}
      <CallControlButton
        icon={<PhoneOff size={24} aria-hidden="true" />}
        onClick={onHangup}
        state="hangup"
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
      className={`absolute inset-0 z-30 flex items-center justify-center ${OVERLAY_BG}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="bg-background border border-line rounded-2xl p-6 mx-6 max-w-sm w-full shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-3 bg-danger-soft rounded-full">
            <Circle size={24} className="text-danger" aria-hidden="true" />
          </div>
          <h3 className="text-lg font-semibold text-fg">{t('call.recordConsentTitle')}</h3>
        </div>
        <p className="text-sm text-fg-muted mb-6">
          {t('call.recordConsentMessage', { name: contactName })}
        </p>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={onReject} className="flex-1 text-fg-muted">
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
      className="relative inline-flex items-center gap-2 bg-danger text-danger-fg px-3 py-1 rounded-full backdrop-blur-sm"
    >
      {/* Punkt und Schrift tragen die Aufschrift-Farbe der Gefahr-Rolle (0.1.2) —
          nicht `text-fg`/weiss von Hand, sonst kippt eins von beiden im Theme. */}
      <span className="w-2 h-2 rounded-full bg-current motion-safe:animate-pulse" aria-hidden="true" />
      <span className="text-xs font-medium">{t('call.recording')} {formatTime(elapsed)}</span>
    </motion.div>
  );
}

export default function CallOverlay({
  callState, callType, contactName, contactAvatar,
  onAccept, onReject, onHangup, localStream, remoteStream,
  cameraUnavailable, onSetCamera, onAddParticipant,
  recording, recordingActions, soundEnabled = true,
  remoteAcceptPending = false,
  instant = false,
  locked = false,
  isScreenSharing = false,
  ownScreenStream = null,
  remoteScreenStream = null,
  onToggleScreenShare,
}: CallOverlayProps) {
  const { t } = useTranslation();
  // Hinter einer Sperre entscheidet der Schalter des Nutzers, nicht wir.
  // Gelesen beim Zeichnen: der Schalter liegt hinter der Sperre und kann sich
  // nicht ändern, solange dieses Fenster steht.
  const nameZeigen = !locked || showCallerName();
  // 5059b: sharing from another app, the Android app's picture-in-picture window shows only the other side.
  const inPictureInPicture = usePictureInPicture();
  // 5060bb: the iPhone shell draws its own small window — it gets the tile here.
  const pipName = nameZeigen ? contactName : t('call.unknownCaller');
  const pipSpeaking = !!remoteStream?.getAudioTracks().some((tr) => tr.readyState === 'live' && tr.enabled);
  const ownShareOnPhone = isScreenSharing && callState === 'active' && ownShareHintOnly();
  useEffect(() => {
    setScreenSharePipTile(ownShareOnPhone ? { name: pipName, initials: getInitials(pipName), speaking: pipSpeaking } : null);
  }, [ownShareOnPhone, pipName, pipSpeaking]);
  useEffect(() => () => setScreenSharePipTile(null), []);

  // Den Zustand an die stehende Ansage an der App-Wurzel melden (1745at). Beim
  // Aushängen zurückziehen — sonst stünde „Eingehender Anruf" weiter im
  // Ansage-Bereich, nachdem der Anruf längst vorbei ist. Der Name geht roh mit;
  // ob er gesagt wird, entscheidet `CallAnnouncer` mit dem Sperr-Zustand der App.
  const ansageOwner = useRef(Symbol('call-overlay'));
  useEffect(() => {
    const owner = ansageOwner.current;
    setCallAnnouncement(owner, callState === 'idle' ? null : { kind: 'direct', callState, callType, contactName, remoteAcceptPending });
  }, [callState, callType, contactName, remoteAcceptPending]);
  useEffect(() => {
    const owner = ansageOwner.current;
    return () => setCallAnnouncement(owner, null);
  }, []);
  // Die Einwilligungs-Frage zur Aufnahme nennt den Namen im Satz; ohne ihn steht
  // dort „Unbekannt". Das ist hier kein falsches Wort, sondern das gleiche
  // Zurückhalten wie oben — die Frage bleibt beantwortbar, ohne zu verraten,
  // WER fragt.
  // 454cn: Keine Anruf-Sicherheits-Anzeige mehr (alle Konten). Die Leitung ist
  // per fail-closed (p2p-manager) ohnehin geprüft, bevor verbunden wird — es gibt
  // keinen unsicheren Zustand zum Anzeigen (Aras 454cm).
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  // 504g: EIN einziges Remote-<video>-Element trägt Bild UND Ton. Es ist NICHT
  // stummgeschaltet und nie display:none — beides hatte auf der Android-System-
  // WebView den Ton verschluckt (siehe Effekt + Render unten).
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  // 5043: the screen shown big — the other side's, or on the computer the
  // own one. The phone app shows the own one never big (designer 5043n).
  const ownScreenBig = isScreenSharing && !!ownScreenStream && !ownShareHintOnly();
  const bigScreen = callState !== 'active' ? null
    : remoteScreenStream ? { stream: remoteScreenStream, own: false }
    : ownScreenBig ? { stream: ownScreenStream!, own: true }
    : null;
  const bigScreenStream = bigScreen?.stream ?? null;
  // A muted <video> of its own (the call's sound stays on the one above).
  const bindBigScreen = useCallback((el: HTMLVideoElement | null) => {
    if (el && el.srcObject !== bigScreenStream) {
      el.srcObject = bigScreenStream;
      if (bigScreenStream) void el.play().catch(() => {});
    }
  }, [bigScreenStream]);
  const containerRef = useRef<HTMLDivElement>(null);
  // 3489fg: a test device's call starts with its microphone muted.
  const [isMuted, setIsMuted] = useState(() => testCallsSilent());
  const [isCameraOff, setIsCameraOff] = useState(false);
  // 4893: a camera switch is running (camera prompt, renegotiation) — one at a time.
  const [cameraBusy, setCameraBusy] = useState(false);
  const [, setCameraTick] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  // 504o/4470 — die Ton-Ausgabe. Nur die Android-Hülle routet nativ
  // (set_call_audio_mode): Start auf der besten Route, die da ist (Kopfhörer vor
  // Hörer, nie von selbst Lautsprecher), der Knopf wählt um. Im Browser/Desktop
  // entscheidet das System; ein BT-Kopfhörer ist dort dessen Ein- und Ausgabe.
  // 4893 (Aras 4893a): ein Videoanruf — angenommen oder mitten im Gespräch die
  // eigene Kamera an — läuft auf dem Lautsprecher, wo sonst der Hörer spielte.
  const ownCameraLive = !cameraUnavailable && !isCameraOff
    && (localStream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled) ?? false);
  const audioRoute = useCallAudioRoute(callState === 'active', callType === 'video' || ownCameraLive);
  // 504m — Trägt das Remote-<video> wirklich ein Bild? Wird aus den echten
  // Frame-Maßen des Elements gespeist (videoWidth > 0 nach 'loadedmetadata'/
  // 'resize'), NICHT aus dem Track-readyState. Der Track meldet schon 'live',
  // bevor das erste Bild dekodiert ist — darauf zu schalten, ließ das <video>
  // zu früh (oder bei einem Reaktivitäts-Aussetzer gar nicht) auf Vollbild
  // springen. videoWidth>0 ist der harte Beleg, dass ein Bild anliegt.
  const [remoteVideoLive, setRemoteVideoLive] = useState(false);
  // 4893 — the video view: own camera on or the other side's picture there.
  // Both off: the voice call's view, in a call that started as video too. A
  // video call without a camera here keeps its view (and its hint).
  const videoView = callState === 'active'
    && (ownCameraLive || remoteVideoLive || (callType === 'video' && !!cameraUnavailable));
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Auto-Hide Controls (nur bei aktivem Video-Anruf) ─────────────────────
  const resetHideTimer = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    if (videoView) {
      hideTimerRef.current = setTimeout(() => setControlsVisible(false), 3000);
    }
  }, [videoView]);

  useEffect(() => {
    resetHideTimer();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [resetHideTimer]);

  const handleScreenTap = useCallback(() => {
    if (!videoView) return;
    resetHideTimer();
  }, [videoView, resetHideTimer]);

  // Timer für aktiven Anruf
  useEffect(() => {
    if (callState !== 'active') { setElapsed(0); return; }
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [callState]);

  // 504o/4470 — Setzen beim Übergang auf 'active' und Freigeben beim Verlassen
  // (nur wenn DIESES Overlay die Route gesetzt hat, 955) stehen in
  // useCallAudioRoute.

  // Anruf-Töne: 'ringing' → Rufton (Anrufer, immer hörbar — eigenes Feedback);
  // 'incoming' → Klingelton (nur wenn Ruhe-Regeln es erlauben). Hör-Variante;
  // Status-Text + Avatar tragen das Signal visuell.
  // 508g — Warte-Puffer: Im 'dialing' (Empfänger wird geweckt, sichere P2P-Leitung
  // wird noch aufgebaut) bewusst KEIN Rufton — der Anrufer sieht „Sichere
  // Verbindung wird erstellt …". Erst wenn die Leitung steht und der Offer raus ist
  // ('ringing'), klingelt es bei BEIDEN gleichzeitig. So fühlen sich die paar
  // Sekunden Aufbau gewollt an (nicht kaputt), und es klingelt erst, wenn der
  // Anruf wirklich sicher durchgestellt werden kann.
  useEffect(() => {
    const wantsRing = callState === 'ringing' || (callState === 'incoming' && soundEnabled);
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

  // Streams an Video-Elemente binden. 4893: das eigene Bild kommt auch erst
  // mitten im Anruf (Kamera an im Sprachanruf) — das Element wird dann neu
  // eingehängt; darum bindet die Ref selbst, sobald es da ist.
  const bindLocalVideo = useCallback((el: HTMLVideoElement | null) => {
    localVideoRef.current = el;
    if (el && localStream && el.srcObject !== localStream) el.srcObject = localStream;
  }, [localStream]);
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
    // 3489fg: on a test device the other side is not played (the call still runs).
    el.muted = testCallsSilent();
    if (remoteStream) void el.play().catch(() => {});
    // 504m — „Bild liegt an"-Zustand frisch auswerten, sobald sich der Stream
    // ändert. Hat das Element schon Frame-Maße (videoWidth>0), gilt das Bild
    // sofort als da; sonst füllt das 'loadedmetadata'/'resize'-Ereignis es nach.
    // Kein Remote-Video-Track (Audio-Anruf, Gegenseite ohne Kamera) → kein Bild.
    const hasVideoTrack = (remoteStream?.getVideoTracks().length ?? 0) > 0;
    setRemoteVideoLive(hasVideoTrack && (el.videoWidth || 0) > 0);
  }, [remoteStream, callState, callType]);

  // 504m — Frame-Maße des Remote-<video> verfolgen: erst wenn wirklich ein Bild
  // dekodiert wird (videoWidth>0), schaltet die Anzeige auf Vollbild. Das löst
  // den Fall, dass der Video-Track zwar 'live' meldet, aber (noch) kein Bild
  // ankommt. onResize fängt auch Kamera-an/-aus der Gegenseite mitten im Anruf.
  const handleRemoteVideoResize = useCallback(() => {
    const el = remoteVideoRef.current;
    if (el) setRemoteVideoLive((el.videoWidth || 0) > 0);
  }, []);

  // 4893 — the other side turns its camera off mid-call: its picture track goes
  // mute (the renegotiation says „no picture"), while the element keeps the last
  // frame's size. Mute takes the picture away, unmute brings it back.
  useEffect(() => {
    const tracks = remoteStream?.getVideoTracks() ?? [];
    if (tracks.length === 0) return;
    const onMute = () => { if (tracks.every((t) => t.muted)) setRemoteVideoLive(false); };
    const onUnmute = () => {
      const el = remoteVideoRef.current;
      if (el && (el.videoWidth || 0) > 0) setRemoteVideoLive(true);
    };
    tracks.forEach((t) => { t.addEventListener('mute', onMute); t.addEventListener('unmute', onUnmute); });
    return () => tracks.forEach((t) => { t.removeEventListener('mute', onMute); t.removeEventListener('unmute', onUnmute); });
  }, [remoteStream]);

  const toggleMute = useCallback(() => {
    if (!localStream) return;
    const audio = localStream.getAudioTracks()[0];
    if (audio) { audio.enabled = !audio.enabled; setIsMuted(!audio.enabled); }
  }, [localStream]);

  const toggleCamera = useCallback(() => {
    if (!localStream) return;
    // 4893: in the running call the camera really goes on or off (voice ↔ video).
    if (onSetCamera && callState === 'active') {
      if (cameraBusy) return;
      const want = !(!isCameraOff && localStream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));
      setCameraBusy(true);
      void onSetCamera(want)
        .then((ok) => { if (ok) setIsCameraOff(!want); })
        .finally(() => { setCameraBusy(false); setCameraTick((n) => n + 1); });
      return;
    }
    const video = localStream.getVideoTracks()[0];
    if (video) { video.enabled = !video.enabled; setIsCameraOff(!video.enabled); }
  }, [localStream, onSetCamera, callState, cameraBusy, isCameraOff]);

  // 2943 — mute/camera-off is the user's intent, not a property of one stream.
  // The local stream can be swapped mid-call (multi-device fan-out: promote()
  // hands the UI the winner's cloned tracks, which are still enabled). Re-apply
  // the intent to every new stream so the UI never shows "muted" while the mic
  // is actually live.
  useEffect(() => {
    if (!localStream) return;
    localStream.getAudioTracks().forEach((t) => { t.enabled = !isMuted; });
    localStream.getVideoTracks().forEach((t) => { t.enabled = !isCameraOff; });
  }, [localStream, isMuted, isCameraOff]);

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
  // 504m — Anzeige-Entscheid aus den echten Frame-Maßen (remoteVideoLive), nicht
  // aus dem Track-readyState: das <video> springt erst auf Vollbild, wenn wirklich
  // ein Bild dekodiert wird.
  const hasRemoteVideo = remoteVideoLive;
  const isVideoCallActive = videoView;
  // 5060am (designer, sheet 5043 Fassung 2 „Zurück im Anruf"): while the own
  // share runs in the phone app the controls stay — „Teilen beenden" works with
  // one tap; the video call's auto-hide stays for camera and a watched share.
  const showControls = controlsVisible || !isVideoCallActive || (isScreenSharing && ownShareHintOnly());
  // 5043: screen share from FSK 16 (under 16 the button is not there at all,
  // 1057m), and only where the device can share (3548b) — as in the group call.
  const screenShareOffered = !!onToggleScreenShare && callState === 'active'
    && (loadFsk()?.level ?? 0) >= 16 && isScreenShareSupported();
  // 5043: in the phone app, while sharing, the own screen is not shown big —
  // a hint at the top (the group call's badge); the other side stays as it is.
  const ownShareBadge = callState === 'active' && isScreenSharing && ownShareHintOnly() ? (
    <span className="relative inline-flex items-center gap-2 bg-accent backdrop-blur-sm rounded-lg px-3 py-1">
      <Monitor size={14} className="text-fg" aria-hidden="true" />
      <span className="text-xs text-fg font-medium">{t('call.screenShareActive')}</span>
    </span>
  ) : null;

  // 504m — Sichtbarer Diagnose-Hinweis zum ankommenden BILD (nur im aktiven
  // Video-Anruf). Grün = Bild der Gegenseite kommt an; Bernstein = kein Bild.
  // Gleiche Logik wie zuvor für den Ton (504k) — am echten Gerät direkt ablesbar,
  // ob das Bild überhaupt ankommt (Transport) oder nur nicht angezeigt wird.
  // Angesagt wird der Hinweis NICHT am Abzeichen: das hängt an der Kopfzeile, die
  // mit den Bedienelementen ein- und ausblendet, und käme jedes Mal samt Text herein
  // (stumm, 0.1.64). Die Ansage steht im Ansage-Bereich oben im Fenster.
  const remoteVideoBadge = isVideoCallActive ? (
    <span
      aria-hidden="true"
      className={`relative inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full backdrop-blur-sm ${MEDIA_SURFACE}`}
    >
      {remoteVideoLive
        ? <Video size={12} className="shrink-0" aria-hidden="true" />
        : <VideoOff size={12} className="shrink-0" aria-hidden="true" />}
      {remoteVideoLive ? t('call.remoteVideoAlive') : t('call.remoteVideoSilent')}
    </span>
  ) : null;

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: instant ? 1 : 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="inset-visible z-[100] bg-background flex flex-col"
      onClick={handleScreenTap}
    >
      {inPictureInPicture && isScreenSharing && callState === 'active' && (
        <CallPipTile
          name={nameZeigen ? contactName : t('call.unknownCaller')}
          stream={nameZeigen ? remoteStream : null}
          speaking={!!remoteStream?.getAudioTracks().some((tr) => tr.readyState === 'live' && tr.enabled)}
        />
      )}
      {/* Ansage-Bereich steht mit dem Fenster da (0.1.64): ob das Bild der Gegenseite
          ankommt, springt im laufenden Video-Anruf um — sonst bliebe es stumm. */}
      <LiveRegion tone="polite" className="sr-only">
        {isVideoCallActive && (remoteVideoLive ? t('call.remoteVideoAlive') : t('call.remoteVideoSilent'))}
      </LiveRegion>
      {/* Dasselbe für die Antwort auf die Aufnahme-Bitte: sie kommt von der Gegenseite
          zurück, und die sichtbaren Zeilen hängen im Video-Anruf an der ausblendenden
          Kopfzeile. „Wartet" informiert, „abgelehnt" ist die Absage. */}
      <LiveRegion tone="polite" className="sr-only">
        {callState === 'active' && recording?.consent === 'requesting' && t('call.recordConsentWaiting')}
      </LiveRegion>
      <LiveRegion tone="assertive" className="sr-only">
        {callState === 'active' && recording?.consent === 'rejected' && t('call.recordConsentRejected')}
      </LiveRegion>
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
          onLoadedMetadata={handleRemoteVideoResize}
          onResize={handleRemoteVideoResize}
          className={
            isVideoCallActive && hasRemoteVideo
              ? 'absolute inset-0 w-full h-full object-cover'
              : 'absolute top-0 start-0 w-px h-px opacity-0 pointer-events-none'
          }
        />
      )}

      {/* 5043: the other side shares its screen — big, as in the group call
          („{{name}} teilt den Bildschirm"); behind a lock without the name.
          On the computer the own shared screen stands here the same way,
          „Bildschirm wird geteilt". */}
      {bigScreen && (
        <div className="absolute inset-x-2 top-[calc(5.5rem_+_env(safe-area-inset-top))] bottom-[calc(10rem_+_env(safe-area-inset-bottom))] z-[5] bg-background rounded-xl overflow-hidden border-2 border-accent/30">
          <video
            ref={bindBigScreen}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-contain"
          />
          <div className="absolute top-3 start-3 bg-accent backdrop-blur-sm rounded-lg px-3 py-1 flex items-center gap-2">
            <Monitor size={14} className="text-fg" aria-hidden="true" />
            <span className="text-xs text-fg font-medium">
              {bigScreen.own
                ? t('call.screenShareActive')
                : t('call.screenShareRemote', { name: nameZeigen ? contactName : t('call.unknownCaller') })}
            </span>
          </div>
        </div>
      )}

      {/* 5043: own share running — the hint stays at the top in the video
          view too (the bar above hides with the controls). */}
      {isVideoCallActive && ownShareBadge && (
        <div className="absolute top-[calc(6rem_+_env(safe-area-inset-top))] inset-x-0 z-20 flex justify-center pointer-events-none">
          {ownShareBadge}
        </div>
      )}

      {/* ── Video-Anruf aktiv ──────────────────────────────────────────────── */}
      {isVideoCallActive ? (
        <>
          {/* Remote-Bild kommt aus dem dauerhaften <video> oben; ohne Bild den
              Avatar-Fallback darüberlegen. */}
          {!hasRemoteVideo && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-background">
              <div className="w-32 h-32 rounded-full overflow-hidden border-4 border-line shadow-2xl">
                {nameZeigen
                  ? (contactAvatar
                    ? <ImageWithFallback src={contactAvatar} alt={contactName} className="w-full h-full object-cover" />
                    : <div className="w-full h-full bg-icon-blue-solid text-white flex items-center justify-center"><span className="text-4xl font-bold select-none" aria-hidden="true">{getInitials(contactName)}</span></div>)
                  : <div className="w-full h-full bg-surface-2 flex items-center justify-center text-fg-muted"><Phone size={40} aria-hidden="true" /></div>}
              </div>
              {nameZeigen && <h2 className="text-xl font-bold text-fg">{contactName}</h2>}
              <p className="text-fg-muted text-sm">{formatTime(elapsed)}</p>
            </div>
          )}

          {/* Timer-Overlay oben */}
          <AnimatePresence>
            {showControls && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="absolute top-0 inset-x-0 z-20 pt-[calc(3rem_+_env(safe-area-inset-top))] pb-4 flex flex-wrap justify-center items-center gap-2 text-white"
              >
                {/* Kopfzeile liegt auf dem Videobild → Aufschrift auf Medien
                    (0.1.27): der Scrim trägt die Lesbarkeit, die Schrift bleibt
                    weiss. Der Inhalt sitzt `relative` darüber. */}
                <MediaScrim side="top" />
                <MediaLabel className="relative text-sm font-medium">
                  {formatTime(elapsed)}
                </MediaLabel>
                {recording?.isRecording && <RecordingIndicator elapsed={recording.elapsed} />}
                {recording?.consent === 'requesting' && (
                  <span aria-hidden="true" className={`relative inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full backdrop-blur-sm ${MEDIA_SURFACE}`}>
                    <Clock size={12} className="shrink-0" aria-hidden="true" />
                    {t('call.recordConsentWaiting')}
                  </span>
                )}
                {recording?.consent === 'rejected' && (
                  <span aria-hidden="true" className={`relative inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full backdrop-blur-sm ${MEDIA_SURFACE}`}>
                    <X size={12} className="shrink-0" aria-hidden="true" />
                    {t('call.recordConsentRejected')}
                  </span>
                )}
                {remoteVideoBadge}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Aufnahme-Einwilligungsdialog */}
          <AnimatePresence>
            {recording?.incomingRequest && recordingActions && (
              <RecordConsentDialog
                contactName={nameZeigen ? contactName : t('call.unknownCaller')}
                onAccept={recordingActions.acceptRecording}
                onReject={recordingActions.rejectRecording}
              />
            )}
          </AnimatePresence>

          {/* Lokal: PiP Video — frei verschiebbar, Startposition oben rechts */}
          <motion.div
            drag
            dragConstraints={containerRef}
            dragElastic={0.05}
            dragMomentum={false}
            // Start top-right, below the timer bar and the camera hint: there
            // the self-view never sits under the control bar. Placed by CSS, not
            // by `window.innerHeight` at mount — that froze a pixel offset, and
            // on a narrow/short screen (or after a resize) the tile ended up
            // under the mic/camera buttons.
            className="absolute top-[calc(7rem_+_env(safe-area-inset-top))] end-4 w-28 h-40 rounded-2xl border-2 border-line shadow-2xl z-10 cursor-grab active:cursor-grabbing overflow-hidden"
            style={{ touchAction: 'none' }}
          >
            {hasLocalVideo && !isCameraOff ? (
              <video
                ref={bindLocalVideo}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover pointer-events-none"
                style={{ transform: 'scaleX(-1)' }}
              />
            ) : (
              <div className="w-full h-full bg-surface flex flex-col items-center justify-center gap-2">
                <CameraOff size={20} className="text-fg-muted" aria-hidden="true" />
                <span className="text-[10px] text-fg-muted text-center px-1">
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
                className={`absolute top-14 start-4 end-4 z-20 ${MEDIA_SURFACE} rounded-xl px-3 py-2 flex items-center gap-2`}
              >
                <CameraOff size={14} className="shrink-0" aria-hidden="true" />
                <span className="text-xs">{t('call.cameraUnavailable')}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      ) : (
        /* ── Audio-Anruf oder Wartezustand ──────────────────────────────────── */
        <div className="flex-1 flex flex-col items-center justify-center gap-6">
          {ownShareBadge}
          <div className="w-28 h-28 rounded-full overflow-hidden border-4 border-line shadow-2xl">
            {nameZeigen
              ? (contactAvatar
                ? <ImageWithFallback src={contactAvatar} alt={contactName} className="w-full h-full object-cover" />
                : <div className="w-full h-full bg-icon-blue-solid text-white flex items-center justify-center"><span className="text-3xl font-bold select-none" aria-hidden="true">{getInitials(contactName)}</span></div>)
              : <div className="w-full h-full bg-surface-2 flex items-center justify-center text-fg-muted"><Phone size={44} aria-hidden="true" /></div>}
          </div>
          {/* Ohne Namen bleibt die Überschrift ganz weg — die Zeile darunter
              sagt ohnehin, was los ist („Eingehender Anruf", „Verbindung wird
              hergestellt", im Gespräch die Dauer). Dieselbe Form wie im
              Anruf-Streifen, und sie braucht keinen neuen Text. */}
          {nameZeigen && <h2 className="text-2xl font-bold text-fg">{contactName}</h2>}
          {/* Der Zustand wird angesagt — bis auf 'active', wo hier die laufende
              Gesprächsdauer steht: Die änderte sich im Sekundentakt und der
              Screenreader läse sie endlos vor. Wichtig seit 955: Das Aufbau-
              Fenster löst den Banner ab, und der sagte sich über `role="alert"`
              selbst an; ohne das stünde ein blinder Nutzer nach dem Annehmen
              vor einem stummen Bildschirm. */}
          {/* Sichtbar ohne Rolle: angesagt wird der Zustand NICHT hier. Das Fenster
              kommt mit seinem ersten Zustand herein, ein Ansage-Bereich darin
              bliebe dabei stumm (0.1.64) — beim eingehenden Anruf der Fall, der
              am meisten zählt. Die Ansage macht `CallAnnouncer` an der
              App-Wurzel, gespeist über `call-announcement.ts` (Effekt oben). */}
          {callState !== 'active' && (
            <p className="text-fg-muted text-sm">
              {callState === 'dialing' && t(remoteAcceptPending ? 'call.acceptedConnecting' : 'call.dialing')}
              {callState === 'ringing' && t(remoteAcceptPending ? 'call.acceptedConnecting' : 'call.ringing')}
              {callState === 'incoming' && (callType === 'video' ? t('call.incomingVideo') : t('call.incomingAudio'))}
              {callState === 'connecting' && t('call.connecting')}
            </p>
          )}
          {callState === 'active' && <p className="text-fg-muted text-sm">{formatTime(elapsed)}</p>}
          {callState === 'active' && recording?.isRecording && <RecordingIndicator elapsed={recording.elapsed} />}
          {callState === 'active' && recording?.consent === 'requesting' && (
            <span aria-hidden="true" className="text-xs text-warning">{t('call.recordConsentWaiting')}</span>
          )}
          {callState === 'active' && recording?.consent === 'rejected' && (
            <span aria-hidden="true" className="text-xs text-danger">{t('call.recordConsentRejected')}</span>
          )}
          {/* Aufnahme-Einwilligungsdialog (Audio) */}
          <AnimatePresence>
            {recording?.incomingRequest && recordingActions && (
              <RecordConsentDialog
                contactName={nameZeigen ? contactName : t('call.unknownCaller')}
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
            // absolute bottom-0 statt in-flow: im aktiven Video-Anruf sind alle
            // anderen Elemente absolut positioniert — als einziges Fluss-Kind der
            // flex-col rutschte die Leiste sonst nach OBEN (Forgejo #43). Unten
            // stimmt auch der Verlauf (deckend unten, transparent nach oben).
            className="absolute bottom-0 inset-x-0 z-20 pb-[calc(3rem_+_env(safe-area-inset-bottom))] pt-6 px-6"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Die Leiste liegt im Video-Anruf auf dem Bild → Aufschrift auf
                Medien (0.1.27): Scrim statt eigenem Verlauf, Knöpfe `relative`
                darüber. */}
            <MediaScrim side="bottom" />
            {callState === 'incoming' ? (
              /* Annehmen und Ablehnen sind gleich groß (`icon-lg`, 56 px) — so
                 steht es in jeder Anruf-App, und keiner der beiden malt sich
                 seine Größe selbst. Annehmen ist die Haupt-Aktion (Akzent,
                 `Button` 0.1.7), Ablehnen die Gefahr-Aktion. */
              <div className="relative flex justify-center gap-16">
                <CallControlButton
                  icon={<PhoneOff size={28} aria-hidden="true" />}
                  onClick={onReject}
                  state="hangup"
                  label={t('call.reject')}
                />
                <Button
                  size="icon-lg"
                  onClick={onAccept}
                  className="shadow-lg shadow-accent/30"
                  aria-label={callType === 'video' ? t('call.acceptVideo') : t('call.accept')}
                >
                  {callType === 'video'
                    ? <Video size={28} aria-hidden="true" />
                    : <Phone size={28} aria-hidden="true" />}
                </Button>
              </div>
            ) : callState === 'dialing' || (callState === 'connecting' && !localStream) ? (
              /* Noch kein eigener Stream: nur Abbrechen/Auflegen — Stummschalten
                 und Kamera hätten nichts zu schalten. Das ist der ausgehende
                 Wählzustand ('dialing') und seit 955 auch das Aufbau-Fenster
                 eines gerade angenommenen Anrufs ('connecting', bevor der Chat
                 den echten Anruf übernimmt). */
              <div className="relative flex justify-center">
                <CallControlButton
                  icon={<PhoneOff size={24} aria-hidden="true" />}
                  onClick={onHangup}
                  state="hangup"
                  // Ausgehend heißt der Knopf „Abbrechen" (es kam noch kein Anruf
                  // zustande), im Aufbau eines ANGENOMMENEN Anrufs „Auflegen" —
                  // der Nutzer hat schon zugesagt. Der Screenreader liest genau das.
                  label={callState === 'dialing' ? t('call.cancel') : t('call.hangup')}
                />
              </div>
            ) : (
              <CallControls
                callType={callType}
                callState={callState}
                cameraUnavailable={cameraUnavailable}
                isMuted={isMuted}
                isCameraOff={isCameraOff || !hasLocalVideo}
                cameraSwitch={!!onSetCamera && callState === 'active'}
                onToggleMute={toggleMute}
                onToggleCamera={toggleCamera}
                onHangup={onHangup}
                onAddParticipant={onAddParticipant}
                isScreenSharing={isScreenSharing}
                onToggleScreenShare={screenShareOffered || isScreenSharing ? onToggleScreenShare : undefined}
                recording={recording}
                onRecordToggle={callState === 'active' && recordingActions ? handleRecordToggle : undefined}
                audioRoutes={audioRoute.state}
                onSelectAudioRoute={audioRoute.select}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
