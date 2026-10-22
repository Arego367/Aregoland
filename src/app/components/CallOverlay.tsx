/**
 * CallOverlay — Sprach- und Video-Anruf UI
 *
 * Nutzt eine SEPARATE WebRTC PeerConnection (nicht den Chat-DataChannel)
 * mit MediaStream (getUserMedia) für Audio/Video.
 * Signaling läuft über den bestehenden Chat-DataChannel als JSON-Nachrichten.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, CameraOff, UserPlus, Circle, Square, Volume2, VolumeX, Clock, X } from 'lucide-react';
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
import { hasTauriAndroidShell, nativeSetCallAudioMode } from '@/app/lib/native/bridge';
import { logCallDiag } from '@/app/lib/call-diagnostics';
import { showCallerName } from '@/app/lib/notif-content';
import { setCallAnnouncement } from '@/app/lib/call-announcement';
import { testCallsSilent } from '@/app/lib/testmode/test-mode-state';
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
  /** 504o: Lautsprecher/Hörer-Umschaltung — nur auf nativer Android-Hülle. */
  speakerSupported?: boolean;
  isSpeaker?: boolean;
  onToggleSpeaker?: () => void;
}

function CallControls({
  callType, callState, cameraUnavailable, isMuted, isCameraOff,
  onToggleMute, onToggleCamera, onHangup, onAddParticipant,
  recording, onRecordToggle,
  speakerSupported, isSpeaker, onToggleSpeaker,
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
      {callType === 'video' && !cameraUnavailable && (
        <CallControlButton
          icon={isCameraOff ? <VideoOff size={24} aria-hidden="true" /> : <Video size={24} aria-hidden="true" />}
          onClick={onToggleCamera}
          state={isCameraOff ? 'warn' : 'off'}
          label={isCameraOff ? t('call.cameraOn') : t('call.cameraOff')}
        />
      )}
      {callState === 'active' && speakerSupported && onToggleSpeaker && (
        <CallControlButton
          icon={isSpeaker ? <Volume2 size={24} aria-hidden="true" /> : <VolumeX size={24} aria-hidden="true" />}
          onClick={onToggleSpeaker}
          // Lautsprecher an ist KEINE Warnung — heller An-Zustand statt rot (0.1.27).
          state={isSpeaker ? 'on' : 'off'}
          label={isSpeaker ? t('call.speakerOff') : t('call.speakerOn')}
        />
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
  cameraUnavailable, onAddParticipant,
  recording, recordingActions, soundEnabled = true,
  remoteAcceptPending = false,
  instant = false,
  locked = false,
}: CallOverlayProps) {
  const { t } = useTranslation();
  // Hinter einer Sperre entscheidet der Schalter des Nutzers, nicht wir.
  // Gelesen beim Zeichnen: der Schalter liegt hinter der Sperre und kann sich
  // nicht ändern, solange dieses Fenster steht.
  const nameZeigen = !locked || showCallerName();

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
  const localVideoRef = useRef<HTMLVideoElement>(null);
  // 504g: EIN einziges Remote-<video>-Element trägt Bild UND Ton. Es ist NICHT
  // stummgeschaltet und nie display:none — beides hatte auf der Android-System-
  // WebView den Ton verschluckt (siehe Effekt + Render unten).
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // 3489fg: a test device's call starts with its microphone muted.
  const [isMuted, setIsMuted] = useState(() => testCallsSilent());
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // 504o — Lautsprecher/Hörer. Start IMMER Hörer (false) = normales Telefonat;
  // der Knopf schaltet auf Lautsprecher. Nur auf nativer Android-Hülle wirksam
  // (AudioManager); im Browser/Desktop gibt es keine Audio-Route-API.
  // Only the Android shell routes audio (set_call_audio_mode); the iPhone app
  // has no such command yet (3375ab) — no switch that does nothing.
  const speakerSupported = hasTauriAndroidShell();
  const [speaker, setSpeaker] = useState(false);
  // 504m — Trägt das Remote-<video> wirklich ein Bild? Wird aus den echten
  // Frame-Maßen des Elements gespeist (videoWidth > 0 nach 'loadedmetadata'/
  // 'resize'), NICHT aus dem Track-readyState. Der Track meldet schon 'live',
  // bevor das erste Bild dekodiert ist — darauf zu schalten, ließ das <video>
  // zu früh (oder bei einem Reaktivitäts-Aussetzer gar nicht) auf Vollbild
  // springen. videoWidth>0 ist der harte Beleg, dass ein Bild anliegt.
  const [remoteVideoLive, setRemoteVideoLive] = useState(false);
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

  // 504o — Anruf-Ton-Routing auf nativer Android-Hülle deterministisch setzen:
  // sobald der Anruf aktiv ist, den AudioManager in den Telefonat-Modus mit der
  // aktuellen Hörer/Lautsprecher-Wahl bringen. Default speaker=false → Ohr-Hörer.
  // Web/Desktop: No-Op (nativeSetCallAudioMode prüft die Hülle selbst).
  // 955: Merkt, ob DIESES Overlay die Route je gesetzt hat. Nur dann darf sein
  // Ende sie auch zurückstellen — sonst reißt ein Overlay, das nie aktiv wurde,
  // die Route eines woanders laufenden Anrufs mit weg. Das gilt seit 955 auch
  // fürs Aufbau-Fenster, das den Anruf-Bildschirm ablöst (App.tsx `acceptedCall`).
  const audioRouteSetRef = useRef(false);
  useEffect(() => {
    if (!speakerSupported) return;
    if (callState === 'active') {
      logCallDiag('Ton-Route gesetzt (nativ)', `modus=Telefonat ${speaker ? 'Lautsprecher' : 'Ohr-Hörer'}`);
      audioRouteSetRef.current = true;
      nativeSetCallAudioMode(true, speaker);
    }
  }, [callState, speaker, speakerSupported]);

  // Beim Verlassen des Overlays (Auflegen → Unmount) den Audio-Modus zurück auf
  // Normal stellen, damit die Telefonat-Route nicht über den Anruf hinaus klebt.
  useEffect(() => {
    if (!speakerSupported) return;
    return () => { if (audioRouteSetRef.current) nativeSetCallAudioMode(false, false); };
  }, [speakerSupported]);

  const toggleSpeaker = useCallback(() => setSpeaker((s) => !s), []);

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
  const isVideoCallActive = callType === 'video' && callState === 'active';
  const showControls = controlsVisible || !isVideoCallActive;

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
                ref={localVideoRef}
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
                isCameraOff={isCameraOff}
                onToggleMute={toggleMute}
                onToggleCamera={toggleCamera}
                onHangup={onHangup}
                onAddParticipant={onAddParticipant}
                recording={recording}
                onRecordToggle={callState === 'active' && recordingActions ? handleRecordToggle : undefined}
                speakerSupported={speakerSupported}
                isSpeaker={speaker}
                onToggleSpeaker={toggleSpeaker}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
