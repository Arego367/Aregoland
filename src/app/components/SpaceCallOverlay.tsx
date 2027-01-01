/**
 * SpaceCallOverlay — Multi-Party Space-Call UI mit Screen Sharing
 *
 * Grid-View (bis 4 Teilnehmer) / Speaker-View (5+)
 * Teilnehmer-Liste mit Name/Avatar
 * Moderator-Controls (Mute/Kick)
 * Active speaker mark by the loudness that arrives (6743, `use-active-speaker`)
 * Join/Leave Animationen
 * Screen Sharing: FSK >= 16 Gate, prominente Anzeige bei den Zuschauern; wer
 * teilt, sieht nur den Hinweis „Bildschirm wird geteilt“ (5043), kein Auto-Stop
 * beim App-/Tab-Wechsel mehr (5043)
 */

import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { flushSync } from 'react-dom';
import {
  Phone, PhoneOff, Video, VideoOff, Mic, MicOff,
  CameraOff, Users, Crown, X, Volume2,
  RotateCcw, Monitor, MonitorOff, UserPlus, WifiOff, MessageCircleQuestion,
  Eye, EyeOff, User, Loader2, MoreVertical,
} from 'lucide-react';
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { useTranslation } from "@/i18n/react";
import { loadFsk } from '@/app/auth/fsk';
import { ownShareHintOnly, setScreenSharePipTile } from '@/app/lib/screen-capture';
import { usePictureInPicture } from '@/app/hooks/use-picture-in-picture';
import CallPipTile from './CallPipTile';
import CallSound from './CallSound';
import { showCallerName } from '@/app/lib/notif-content';
import { ownKnownDisplayName } from '@/app/lib/app-helpers';
import { setCallAnnouncement } from '@/app/lib/call-announcement';
import CallAudioRouteButton from './CallAudioRouteButton';
import { useCallAudioRoute } from '@/app/hooks/use-call-audio-route';
import { useSlimCallWindow } from '@/app/hooks/use-slim-call-window';
import { callAudioControl } from '@/app/lib/call-audio-route';
import { callBarMenuKeys, type CallBarKey } from '@/app/lib/call-bar-menu';
import type { CallAudioRoutes } from '@/app/lib/native/bridge';
import { SpaceCallManager, MESH_PARTICIPANT_CAP } from '@/app/lib/space-call-manager';
import Button from './Button';
import Badge from './Badge';
import CallControlButton from './CallControlButton';
import { useCallWindow } from '@/app/components/ui/overlay';
import { OverCallContext } from '@/app/components/ui/call-cover';
import CallControlsLayer from './CallControlsLayer';
import AppMenu, { type AppMenuAction } from './AppMenu';
import { useActiveSpeaker } from '@/app/hooks/use-active-speaker';
import { useCallControlsAutoHide } from '@/app/hooks/use-call-controls-auto-hide';
import { MediaScrim, MediaLabel, MEDIA_SURFACE } from './MediaOverlay';
import { cn } from "@/app/components/ui/utils";
import { CallProblems } from "@/app/components/CallProblems";
import type { CameraProblem } from "@/app/lib/camera-problem";
import type { MicLoss } from "@/app/lib/call-mic";
import type { ScreenProblem } from "@/app/lib/screen-problem";
import LiveRegion from "@/app/components/LiveRegion";
import StatusCard from "@/app/components/StatusCard";
import CallQuestionsSheet from "@/app/components/CallQuestionsSheet";
import { groupCallSplit, loadGroupCallSelfHidden, saveGroupCallSelfHidden } from '@/app/lib/group-call-self-view';
import { callQuestionsBadgeCount, type CallQuestionAction, type CallQuestionsView } from '@/app/lib/call-questions';
import { testCallsSilent } from '@/app/lib/test-app';
import { useCallElapsed } from '@/app/hooks/use-call-elapsed';
import { useOwnTracksOn } from '@/app/lib/call-track-switch';
import { useMissingLines } from '@/app/hooks/use-missing-lines';
import { formatNameList } from '@/app/lib/list-format';
import type {
  SpaceCallState, SpaceCallParticipant, CallMediaType,
} from '@/app/lib/space-call-manager';
import CallVideo from '@/app/components/CallVideo';

// ── Props ───────────────────────────────────────────────────────────────────

interface SpaceCallOverlayProps {
  callState: SpaceCallState;
  /** 6765: when this device joined the call (`SpaceCallManager.getActiveSince`) — the duration in the header. */
  activeSince: number | null;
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
   * Was am Anruf nicht ging (Beitritt abgelehnt). Steht IM Anruf-Bild und bleibt stehen, bis der nächste Versuch
   * läuft (`0 App Module.md` 0.1.56) — ein Toast wäre hier besonders schlecht:
   * wer im Anruf ist, schaut auf das Bild, nicht auf den Bildschirmrand.
   */
  callError?: string | null;
  /** 6809: why the own camera did not come on or change — said in the same place. */
  cameraProblem?: CameraProblem | null;
  /**
   * 6831: the system took the own microphone — the circle while it is fetched
   * again, then off with the reason. The tap (`onToggleMic`) asks for it again.
   */
  micLoss?: MicLoss | null;
  /** 6831: why the last try to share the own screen failed — said in the same place. */
  screenProblem?: ScreenProblem | null;
  /**
   * 3278: Die SFU des Hauses ist weg und es sind mehr da, als das Mesh traegt
   * (`onSfuStrandedChange`) — der Anruf steht ohne Bild und Ton. Die Karte sagt
   * es und bietet `onRejoin` an.
   */
  sfuStranded?: boolean;
  onRejoin?: () => void;
  /**
   * 5530ok: the line to the house's node is down (`onLineDownChange`) — not the
   * video server's own wobble, which `reconnecting` says too. Then the card says
   * that, and has no button: to leave is possible, to join again is not.
   */
  lineDown?: boolean;
  /** Callback: Teilnehmer-Anzeigename ermitteln */
  getDisplayName: (deviceId: string) => string;
  /** 6743: how loud everybody else in the call is right now (`SpaceCallManager.participantAudioLevels`). */
  readAudioLevels: () => Promise<ReadonlyMap<string, number>>;
  onLeave: () => void;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  /**
   * 4893: die eigene Kamera im laufenden Haus-Anruf an/aus — Sprach- ↔ Videoanruf,
   * ohne den Anruf zu verlassen. Antwortet, ob es geklappt hat.
   */
  onSetCamera?: (on: boolean) => Promise<boolean>;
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
  /**
   * 5058 (card 11.12): the circle's group call shows the own tile („Du") in
   * the split for 3 and 4 people in a voice call too. In the video layout the
   * own tile stands in every call from 3 people on (6752), so the house call
   * leaves this off.
   */
  ownTile?: boolean;
  questions?: {
    view: CallQuestionsView;
    /** The guardian turned the child's votes off (`areChildCallVotesBlocked`). */
    votesBlocked: boolean;
    onAsk: (text: string, anon: boolean) => Promise<boolean>;
    onVote: (id: string, on: boolean) => void;
    onModerate: (id: string, action: CallQuestionAction) => void;
    onSetApproval: (on: boolean) => void;
  };
  /** 6864, `calls.tile-buttons` only: screen share and sound output stand in the bar on every test device. */
  testBar?: { sound: CallAudioRoutes };
}

// ── Tile Area (6755) ────────────────────────────────────────────────────────

/**
 * From 3 people on no tile is lower than its buttons (8 + 44 px) with the name
 * under them: 5.25rem. What does not fit scrolls. From 5 people on the big
 * picture stands beside small ones; in a window up to 500 px high it is pinned
 * on the left (`PINNED_BIG_TILE`) and only the others scroll, in two columns, in
 * one up to 480 px width (split screen on a phone; it wins over the next rule).
 * Under 360 px width two columns, a third would be narrower than two buttons.
 */
const SPLIT_ROWS = 'grid-rows-[repeat(2,minmax(5.25rem,1fr))]';
const SPEAKER_GRID = 'grid-cols-3 grid-rows-[minmax(5.25rem,2fr)_minmax(5.25rem,1fr)]'
  + ' max-[360px]:grid-cols-2 max-[360px]:grid-rows-none'
  + ' [@media(max-height:500px)]:grid-cols-2 [@media(max-height:500px)]:grid-rows-none [@media(max-height:500px)]:ps-[calc(50%_+_0.25rem)]'
  + ' [@media(max-height:500px)_and_(max-width:480px)]:grid-cols-1!';
/** Placed in the frame around the scrolling grid, 2 px inside it like the grid's own tiles. */
const PINNED_BIG_TILE = '[@media(max-height:500px)]:absolute [@media(max-height:500px)]:inset-y-0.5 [@media(max-height:500px)]:start-0.5 [@media(max-height:500px)]:w-[calc(50%_-_0.375rem)]';

/**
 * Do the grid's rows need more height than it has? Read from its tracks, not
 * from `scrollHeight`, which a tile on its way to a new place stretches.
 */
function rowsOverflow(grid: HTMLElement): boolean {
  const style = getComputedStyle(grid);
  const rows = style.gridTemplateRows.split(' ').map(parseFloat).filter(Number.isFinite);
  const gaps = Math.max(0, rows.length - 1) * (parseFloat(style.rowGap) || 0);
  const need = rows.reduce((sum, row) => sum + row, gaps) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  return need > grid.clientHeight + 1;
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
  /** 6818: no line to this person for 5 s — the sentence for the screen reader; everyone else sees the circle. */
  connecting: string | null;
  /** 5058: extra grid placement (the top tile of the 3-split spans both columns). */
  spanClass?: string;
  onMute: () => void;
  onKick: () => void;
}

function ParticipantTile({
  participant, displayName, isModerator, isGuest, isActiveSpeaker,
  isSpeakerView, isPrimarySpeaker, showModControls, connecting, spanClass = '', onMute, onKick,
}: ParticipantTileProps) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  // 4893: a participant who turns the camera off mid-call stops sending — the
  // picture track goes mute (and the element would keep its last frame). Mute
  // and unmute redraw the tile; a mute track is no picture.
  const [, setTrackTick] = useState(0);
  useEffect(() => {
    const tracks = participant.stream?.getVideoTracks() ?? [];
    if (tracks.length === 0) return;
    const redraw = () => setTrackTick((n) => n + 1);
    tracks.forEach((tr) => { tr.addEventListener('mute', redraw); tr.addEventListener('unmute', redraw); });
    return () => tracks.forEach((tr) => { tr.removeEventListener('mute', redraw); tr.removeEventListener('unmute', redraw); });
  }, [participant.stream]);
  const hasVideo = participant.stream?.getVideoTracks().some(t => t.readyState === 'live' && t.enabled && !t.muted) ?? false;

  // The picture only, always muted: the person's sound has an element of its
  // own (`CallSound`, 6764), so a picture that does not come takes no voice
  // with it. The element stays mounted (504h, one pixel without a picture) and
  // is started by hand — the Android WebView does not start one filled later.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const stream = participant.stream ?? null;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.muted = true;
    if (stream) void el.play().catch(() => {});
  }, [participant.stream]);

  const initials = displayName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const besideCircle = connecting && showModControls ? NAME_BESIDE_CIRCLE[hasVideo ? 'picture' : 'initials'] : null;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.8 }}
      transition={{ duration: 0.3 }}
      data-call-tile={isPrimarySpeaker && isSpeakerView ? 'big' : 'small'}
      className={`relative rounded-2xl overflow-hidden ${
        isPrimarySpeaker && isSpeakerView ? `col-span-2 row-span-2 ${PINNED_BIG_TILE}` : ''
      } ${spanClass} ${isActiveSpeaker ? 'ring-2 ring-accent' : 'ring-1 ring-line'} ${connecting ? '[container-type:size]' : ''} bg-background`}
    >
      {/* The picture (6764: muted, the sound is `CallSound`'s): fills the tile, one pixel without one. */}
      {participant.stream && (
        <CallVideo
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-hidden="true"
          className={
            hasVideo
              ? 'w-full h-full object-cover'
              : 'absolute top-0 start-0 w-px h-px opacity-0 pointer-events-none'
          }
        />
      )}
      {!hasVideo && !connecting && (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-background">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center text-xl font-bold ${
            isActiveSpeaker ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg-muted'
          }`}>
            {initials}
          </div>
        </div>
      )}
      {connecting && (
        <LineMissing sentence={connecting} overPicture={hasVideo} underButtons={showModControls}>
          <div className={`w-16 h-16 rounded-full flex items-center justify-center text-xl font-bold ${
            isActiveSpeaker ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg-muted'
          }`}>
            {initials}
          </div>
        </LineMissing>
      )}

      {/* Name + Moderator Badge — Aufschrift auf dem Videobild (0.1.27):
          weiss auf eigener Fläche (trägt auch ohne Bild im hellen Theme), Bedeutung über Symbol + Text, nicht über Farbe. */}
      <div className={`absolute bottom-0 inset-x-0 p-2 flex ${besideCircle?.row ?? ''}`}>
        <MediaLabel className="min-w-0">
          {isModerator && (
            <>
              <Crown size={12} className={`shrink-0 ${besideCircle?.crown ?? ''}`} aria-hidden="true" />
              <span className="sr-only">{t('spaceCall.isModerator')}</span>
            </>
          )}
          <span className="text-xs font-medium truncate">{displayName}</span>
          {isGuest && <Badge className={`shrink-0 ${besideCircle?.badge ?? ''}`}>{t('spaceCall.guestBadge')}</Badge>}
          {isActiveSpeaker && (
            <>
              <Volume2 size={12} className="shrink-0 animate-pulse" aria-hidden="true" />
              <span className="sr-only">{t('spaceCall.isSpeaking')}</span>
            </>
          )}
        </MediaLabel>
      </div>

      {/* Moderator-Controls */}
      {showModControls && (
        <div className="absolute top-2 end-2 flex gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => { e.stopPropagation(); onMute(); }}
            className={`${MEDIA_SURFACE} hover:bg-danger hover:text-danger-fg`}
            title={t('spaceCall.muteParticipant')}
            aria-label={t('spaceCall.muteParticipant')}
          >
            <MicOff size={14} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => { e.stopPropagation(); onKick(); }}
            className={`${MEDIA_SURFACE} hover:bg-danger hover:text-danger-fg`}
            title={t('spaceCall.removeParticipant')}
            aria-label={t('spaceCall.removeParticipant')}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>
      )}
    </motion.div>
  );
}

// ── No Line (6818) ──────────────────────────────────────────────────────────

/**
 * Where the circle stands on a tile with the moderator's buttons: under them,
 * on a low tile beside them, and on one too narrow for that (under 136 px)
 * bottom end, where the name gives way. A picture's circle has a ground around
 * it, so its tile counts as low earlier.
 */
const CIRCLE_UNDER_BUTTONS = {
  initials: 'pb-9 pt-13 [@container(max-height:129px)_and_(min-width:136px)]:items-start [@container(max-height:129px)_and_(min-width:136px)]:justify-start [@container(max-height:129px)_and_(min-width:160px)]:p-2 [@container(max-height:129px)_and_(min-width:136px)_and_(max-width:159px)]:px-1 [@container(max-height:129px)_and_(min-width:136px)_and_(max-width:159px)]:py-3 [@container(max-height:129px)_and_(max-width:135px)]:p-2 [@container(max-height:129px)_and_(max-width:135px)]:items-end [@container(max-height:129px)_and_(max-width:135px)]:justify-end',
  picture: '[@container(min-height:150px)_and_(max-height:209px)]:pb-9 [@container(min-height:150px)_and_(max-height:209px)]:pt-13 [@container(max-height:149px)_and_(min-width:136px)]:items-start [@container(max-height:149px)_and_(min-width:136px)]:justify-start [@container(max-height:149px)_and_(min-width:160px)]:p-2 [@container(max-height:149px)_and_(min-width:136px)_and_(max-width:159px)]:px-1 [@container(max-height:149px)_and_(min-width:136px)_and_(max-width:159px)]:py-3 [@container(max-height:149px)_and_(max-width:135px)]:p-1 [@container(max-height:149px)_and_(max-width:135px)]:items-end [@container(max-height:149px)_and_(max-width:135px)]:justify-end',
};

/**
 * The row of the name where the circle stands in it: crown and guest badge are
 * not seen there while it turns, else nothing is left of the name. The screen
 * reader still reads both.
 */
const NAME_BESIDE_CIRCLE = {
  initials: { row: '[@container(max-height:129px)_and_(max-width:135px)]:pe-10', crown: '[@container(max-height:129px)_and_(max-width:135px)]:hidden', badge: '[@container(max-height:129px)_and_(max-width:135px)]:sr-only' },
  picture: { row: '[@container(max-height:149px)_and_(max-width:135px)]:pe-10', crown: '[@container(max-height:149px)_and_(max-width:135px)]:hidden', badge: '[@container(max-height:149px)_and_(max-width:135px)]:sr-only' },
};

/**
 * The turning circle on the tile of whoever this device has no line to. The
 * paddings keep it off the name below and the moderator's buttons above; a tile
 * too low for both drops the initials, a very low one has it beside the buttons.
 * No two of the size rules for one padding hold at once: their order is not ours.
 */
function LineMissing({ sentence, overPicture, underButtons, children }: {
  sentence: string;
  /** The last picture still stands: the circle lies on it, on a ground of its own. */
  overPicture: boolean;
  underButtons: boolean;
  /** The initials. */
  children: React.ReactNode;
}) {
  return (
    <div data-line-missing="" className={`absolute inset-0 pointer-events-none [container-type:size] ${overPicture ? '' : 'bg-background'}`}>
      <span className="sr-only">{sentence}</span>
      <div className={`w-full h-full flex flex-col items-center justify-center gap-2 ${
        underButtons ? (overPicture ? CIRCLE_UNDER_BUTTONS.picture : CIRCLE_UNDER_BUTTONS.initials)
          : overPicture ? '[@container(max-height:209px)]:pb-9' : 'pb-9 [@container(max-height:129px)]:pt-1'
      }`}>
        {!overPicture && (
          <div className={underButtons ? '[@container(max-height:209px)]:hidden' : '[@container(max-height:169px)]:hidden'}>{children}</div>
        )}
        <span data-line-circle="" className={`shrink-0 ${overPicture ? `rounded-full p-2 ${underButtons ? '[@container(max-height:149px)]:p-0.5' : '[@container(max-height:129px)]:p-0.5'} ${MEDIA_SURFACE}` : 'text-fg'}`}>
          <Loader2 size={40} aria-hidden="true" className={`animate-spin ${!underButtons ? '' : overPicture ? '[@container(max-height:149px)_and_(max-width:159px)]:size-6' : '[@container(max-height:129px)_and_(max-width:159px)]:size-6'}`} />
        </span>
      </div>
    </div>
  );
}

// ── Own Tile (5058) ─────────────────────────────────────────────────────────

/**
 * 5058/6752: the own field in the split, in the speaker grid and in the row
 * under a big shared screen — label „Du", the own
 * camera mirrored like the corner picture, initials without a picture. The
 * eye top right hides it on this device only.
 */
function OwnTile({
  stream, hasVideo, initials, sizeClass = '', onHide,
}: {
  stream: MediaStream | null;
  hasVideo: boolean;
  /** `null`: no name to show (unknown, or behind a lock) — a person symbol. */
  initials: string | null;
  /** 6752: the fixed width in the row under a big shared screen. */
  sizeClass?: string;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const bindVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && stream && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.8 }}
      transition={{ duration: 0.3 }}
      className={`relative rounded-2xl overflow-hidden ${sizeClass} ring-1 ring-line bg-background`}
      data-own-tile=""
    >
      {hasVideo ? (
        <CallVideo
          ref={bindVideo}
          autoPlay
          playsInline
          muted
          aria-hidden="true"
          className="w-full h-full object-cover pointer-events-none"
          style={{ transform: 'scaleX(-1)' }}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-background">
          <div className="w-16 h-16 rounded-full flex items-center justify-center text-xl font-bold bg-surface-2 text-fg-muted">
            {initials ?? <User size={28} aria-hidden="true" />}
          </div>
        </div>
      )}
      <div className="absolute bottom-0 inset-x-0 p-2 flex">
        <MediaLabel className="min-w-0">
          <span className="text-xs font-medium truncate">{t('spaceCall.ownTile')}</span>
        </MediaLabel>
      </div>
      <div className="absolute top-2 end-2 flex gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          onClick={(e) => { e.stopPropagation(); onHide(); }}
          className={MEDIA_SURFACE}
          title={t('spaceCall.hideSelf')}
          aria-label={t('spaceCall.hideSelf')}
        >
          <EyeOff size={14} aria-hidden="true" />
        </Button>
      </div>
    </motion.div>
  );
}

// ── Local Video PiP ─────────────────────────────────────────────────────────

/**
 * 6752: only for two people without a big shared screen. It starts top left
 * under the header, placed by CSS so it follows a resize; top right a tile
 * carries the moderator's buttons.
 */
function LocalPip({
  stream, cameraLive, cameraUnavailable, slim, containerRef,
}: {
  stream: MediaStream | null;
  cameraLive: boolean;
  cameraUnavailable: boolean;
  /** 6864: a low window's slim header — it starts higher, else it reaches into the bar. */
  slim: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hasVideo = !cameraUnavailable && cameraLive;

  // 4893: the own picture can come mid-call (camera on in a voice call) — the
  // element mounts then; the ref binds it as soon as it is there.
  const bindVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && stream && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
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
      className={`absolute ${slim ? 'top-[calc(3.25rem_+_env(safe-area-inset-top))]' : 'top-[calc(6.5rem_+_env(safe-area-inset-top))]'} start-4 w-24 h-32 rounded-2xl border-2 border-line shadow-2xl z-10 cursor-grab active:cursor-grabbing overflow-hidden`}
      style={{ touchAction: 'none' }}
    >
      {hasVideo ? (
        <CallVideo
          ref={bindVideo}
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
            {cameraUnavailable ? t('call.noCamera') : t('call.cameraOff')}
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
  isLocal = false,
  children,
}: {
  stream: MediaStream;
  sharerName: string;
  /** 5043: the own screen (computer) — „Bildschirm wird geteilt", no name sentence. */
  isLocal?: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="relative w-full h-full bg-background rounded-xl overflow-hidden border-2 border-accent/30">
      <CallVideo
        ref={videoRef}
        autoPlay
        playsInline
        className="w-full h-full object-contain"
      />
      <div data-share-label="" className="absolute top-3 start-3 bg-accent backdrop-blur-sm rounded-lg px-3 py-1 flex items-center gap-2">
        <Monitor size={14} className="text-fg" aria-hidden="true" />
        <span className="text-xs text-fg font-medium">
          {isLocal ? t('call.screenShareActive') : t('call.screenShareRemote', { name: sharerName })}
        </span>
      </div>
      {children}
    </div>
  );
}

// ── Haupt-Overlay ───────────────────────────────────────────────────────────

export default function SpaceCallOverlay({
  callState, activeSince, mediaType, spaceName,
  participants, localStream, localScreenStream, moderatorIds, myDeviceId, isScreenSharing,
  callError = null,
  cameraProblem = null,
  micLoss = null,
  screenProblem = null,
  reconnecting = false,
  sfuStranded = false, onRejoin, lineDown = false,
  getDisplayName, readAudioLevels, onLeave, onToggleMic, onToggleCamera, onSetCamera,
  onSwitchCamera, onToggleScreenShare, onMuteRemote, onKick, guestIds, asGuest,
  onAddParticipant,
  locked = false,
  ownTile = false,
  questions,
  testBar,
}: SpaceCallOverlayProps) {
  const { t, i18n } = useTranslation();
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
  // 6766: what lies under this window is out of reach for Tab and screen reader.
  useCallWindow(containerRef, callState !== 'idle');
  // 6873: read from the tracks, never kept here — a moderator switches them too.
  const { mic: micOn, camera: ownCameraLive } = useOwnTracksOn(localStream);
  // 5144: a test device's microphone starts off (media-stream-manager) — the button says so.
  const mutedHere = micOn === null ? testCallsSilent() : !micOn;
  // 6831: gone for good — nobody hears this side, whatever its switch says. Muted by the person: nothing to say.
  const micGone = micLoss !== null && micLoss !== 'fetching' ? micLoss : null;
  const isMuted = mutedHere || micGone !== null;
  const micFetching = micLoss === 'fetching';
  const elapsed = useCallElapsed(activeSince);
  // 504o — Lautsprecher/Hörer wie im 1:1-Anruf (CallOverlay): Start IMMER Hörer,
  // Knopf schaltet auf Lautsprecher. Nur auf nativer Android-Hülle (AudioManager).
  // Only the Android shell routes audio (set_call_audio_mode); the iPhone app
  // has no such command yet (3375ab) — no switch that does nothing.
  // 504o/4470: the call's sound output (headset, earpiece, loudspeaker) — set,
  // followed and released in useCallAudioRoute; only the Android shell routes.
  // 4893: a house video call — or the own camera on in a voice call — runs on
  // the loudspeaker where the earpiece would play.
  const audioRoute = useCallAudioRoute(callState === 'active', mediaType === 'video' || ownCameraLive);
  // 4893: one camera switch at a time (camera prompt, renegotiation).
  const [cameraBusy, setCameraBusy] = useState(false);
  // 556: the questions sheet over the call.
  const [questionsOpen, setQuestionsOpen] = useState(false);
  const isMod = !!myDeviceId && moderatorIds.includes(myDeviceId);
  // 556g: open questions; a moderator counts the waiting ones too.
  const questionCount = questions ? callQuestionsBadgeCount(questions.view.questions, isMod) : 0;
  // 4893: the video layout (own picture, controls that hide) also
  // while the own camera is on in a call that started as voice.
  const isVideoCall = mediaType === 'video' || ownCameraLive;
  const totalParticipants = participants.length + 1; // +1 fuer mich

  // FSK >= 16 Gate fuer Screen Sharing — the rule is the core's (5202au).
  const fsk = loadFsk();
  const canScreenShare = !!testBar || SpaceCallManager.screenShareAllowedAt(fsk?.level ?? 0);
  const screenShareSupported = !!testBar || SpaceCallManager.isScreenShareSupported();

  // Aktiver Screen-Share finden. 5043 (Aras Q923, designer 5043n): in der
  // Handy-App steht der eigene geteilte Bildschirm NICHT groß da — oben nur
  // „Bildschirm wird geteilt“, die Kacheln bleiben im Raster. Am Computer
  // bleibt er groß wie bisher.
  const hintOnly = ownShareHintOnly();
  const ownScreenShare = isScreenSharing && !!localScreenStream && hintOnly;
  const activeScreenShare = useMemo(() => {
    if (isScreenSharing && localScreenStream && !hintOnly) {
      return { stream: localScreenStream, sharerName: t('call.screenShareActive'), isLocal: true };
    }
    for (const p of participants) {
      if (p.screenStream) {
        return { stream: p.screenStream, sharerName: namen(p.deviceId), isLocal: false };
      }
    }
    return null;
  }, [isScreenSharing, localScreenStream, hintOnly, participants, namen, t]);
  // 6818: whom there is no line to. Behind a lock all have one name, said once.
  const { missing, announced } = useMissingLines(participants);
  const namesOf = (ids: Iterable<string>) => formatNameList(i18n.language, [...new Set([...ids].map(namen))]);
  const connectingTo = (ids: Iterable<string>) => t('spaceCall.connectingTo', { names: namesOf(ids) });
  // In the row under a big shared screen they come first, else their tile lies outside the window.
  const tiles = activeScreenShare && missing.size
    ? [...participants.filter((p) => missing.has(p.deviceId)), ...participants.filter((p) => !missing.has(p.deviceId))]
    : participants;
  const useSpeakerView = totalParticipants > 4;
  // 5058/6752: where I stand — a field of my own from 3 people on and under a
  // big shared screen, else the small draggable picture (`groupCallSplit`).
  // The last show/hide choice stays on the device.
  const [selfHidden, setSelfHidden] = useState(() => loadGroupCallSelfHidden());
  const setSelfHiddenKept = useCallback((hidden: boolean) => {
    setSelfHidden(hidden);
    saveGroupCallSelfHidden(hidden);
  }, []);
  const splitPlan = groupCallSplit({ ownTile, videoLayout: isVideoCall, totalParticipants, bigScreenShare: !!activeScreenShare, selfHidden });
  const splitLayout = splitPlan.split;
  const showOwnTile = splitPlan.showOwnTile;
  // 6755: the tiles scroll where they do not fit, and only then the grid is a
  // stop for the keyboard. Asked at every draw: the running time draws each
  // second, so a turned phone or somebody coming is seen without a watcher.
  const tilesRef = useRef<HTMLDivElement>(null);
  const tilesMayScroll = !activeScreenShare && totalParticipants > 2;
  const [tilesOverflow, setTilesOverflow] = useState(false);
  useLayoutEffect(() => {
    setTilesOverflow(tilesMayScroll && !!tilesRef.current && rowsOverflow(tilesRef.current));
  });
  // 5059b: sharing from another app, the Android app's picture-in-picture window shows only the speaker.
  const inPictureInPicture = usePictureInPicture();

  // ── Active speaker ────────────────────────────────────────────────────────
  // 6743: by the sound that arrives, never by the track — a muted one is live too.
  // While nobody talks nobody is marked; the big tile stays with who talked last.
  const { speakingId, lastId } = useActiveSpeaker(callState === 'active' && participants.length > 0, readAudioLevels, participants);
  const focusedSpeaker = participants.find((p) => p.deviceId === (speakingId ?? lastId)) ?? participants[0];

  // ── Auto-Hide Controls ────────────────────────────────────────────────────
  // 6735: a key, or focus inside the call, shows them too — and they stay
  // while focus sits in them.
  const { visible: controlsVisible, show: resetHideTimer } = useCallControlsAutoHide(
    containerRef, callState === 'active' && isVideoCall, 4000,
  );

  const formatTime = (s: number) =>
    `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

  const handleToggleCamera = useCallback(() => {
    // 4893: in the running call the camera really goes on or off (voice ↔ video).
    if (onSetCamera && callState === 'active') {
      if (cameraBusy) return;
      const want = !ownCameraLive;
      setCameraBusy(true);
      // 7072: drawn at once, so the next tap counts (as in CallOverlay).
      void onSetCamera(want).finally(() => flushSync(() => setCameraBusy(false)));
      return;
    }
    onToggleCamera();
  }, [onToggleCamera, onSetCamera, callState, cameraBusy, ownCameraLive]);

  // 5060bb: the iPhone shell draws its own small window — the speaker's tile goes to it.
  const pipSpeaker = focusedSpeaker;
  const pipTileName = pipSpeaker ? namen(pipSpeaker.deviceId) : null;
  const pipTileSpeaking = !!pipSpeaker && pipSpeaker.deviceId === speakingId;
  const ownShareOnPhone = isScreenSharing && hintOnly && callState === 'active';
  useEffect(() => {
    setScreenSharePipTile(ownShareOnPhone && pipTileName ? { name: pipTileName, initials: pipTileName.split(' ').map((w) => w[0] ?? '').join('').slice(0, 2).toUpperCase(), speaking: pipTileSpeaking } : null);
  }, [ownShareOnPhone, pipTileName, pipTileSpeaking]);
  useEffect(() => () => setScreenSharePipTile(null), []);

  // 6864: in a low window header and bar are slim and the bar has one row. How
  // many buttons it holds is measured at every draw, like the tiles above: the
  // buttons grow with the text size.
  const slim = useSlimCallWindow(containerRef, callState);
  const barRef = useRef<HTMLDivElement>(null);
  // 5530ok: „Neu beitreten" goes with the line or the card. Who stood on it goes
  // on at the first button of the bar (the microphone), not at the page's start.
  // Asked of the page as the button goes, never counted by focus events: a window
  // that is not in front (another program lies over it) gets none (5530pk).
  const rejoinRef = useRef<HTMLButtonElement | null>(null);
  const stoodOnRejoin = useRef(false);
  const keepRejoin = useCallback((button: HTMLButtonElement | null) => {
    const gone = rejoinRef.current;
    if (!button && gone) stoodOnRejoin.current = gone.ownerDocument.activeElement === gone;
    rejoinRef.current = button;
  }, []);
  const canRejoin = sfuStranded && !lineDown && !!onRejoin;
  useEffect(() => {
    if (canRejoin || !stoodOnRejoin.current) return;
    stoodOnRejoin.current = false;
    barRef.current?.querySelector('button')?.focus();
  }, [canRejoin]);
  const [barSlots, setBarSlots] = useState(Infinity);
  useLayoutEffect(() => {
    const row = barRef.current;
    const button = row?.querySelector('button');
    if (!slim || !row || !button) return;
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    setBarSlots(Math.floor((row.clientWidth + gap + 0.5) / (button.getBoundingClientRect().width + gap)));
  });

  // 6945: who shares stands at the top of the big picture, and the notices that
  // hang start under that line. Not in the lowest windows: there the button of
  // the lost call needs the room more.
  const noticesRef = useRef<HTMLDivElement>(null);
  const [noticesStart, setNoticesStart] = useState<number | null>(null);
  useLayoutEffect(() => {
    const area = noticesRef.current?.parentElement;
    const label = slim || !activeScreenShare ? null : area?.querySelector('[data-share-label]');
    setNoticesStart(area && label ? Math.round(label.getBoundingClientRect().bottom - area.getBoundingClientRect().top) + 4 : null);
  });

  if (callState === 'idle') return null;

  // 5060am: while the own share runs in the phone app the controls stay (one tap stops it).
  /** The own small picture (`LocalPip`) is there. */
  const ownPip = isVideoCall && callState === 'active' && !splitPlan.ownField;
  // 6831: a sentence that stays takes the room below the header, and what follows stands under it.
  // 6945: in the lowest windows the card of the lost call needs that room for its button. While it
  // stands nobody hears anybody, so the microphone's sentence is there for the screen reader only.
  const micUnseen = slim && sfuStranded;
  const problemStays = !!callError || (!mutedHere && micGone !== null && !micUnseen);
  // 6864: under a slim header the first notices' box holds its room, so what follows starts at 0.
  const belowHeader = slim ? (problemStays ? 'pt-2' : '') : problemStays ? 'pt-2 [@media(max-height:500px)]:pt-24' : 'pt-24';
  const showControls = controlsVisible || !isVideoCall || callState !== 'active' || (isScreenSharing && hintOnly);
  // 4893: with the switch, a camera that is off is no missing camera.
  const cameraSwitch = !!onSetCamera && callState === 'active';
  const cameraUnavailable = mediaType === 'video' && !cameraSwitch && !localStream?.getVideoTracks().some(t => t.readyState === 'live');

  // 6864: the bar's buttons, and which of them a low window puts behind the menu.
  const cameraButton = (mediaType === 'video' || cameraSwitch) && !cameraUnavailable;
  const sound = callState === 'active' ? testBar?.sound ?? audioRoute.state : null;
  const shareLabel = isScreenSharing ? t('call.screenShareStop') : t('call.screenShare');
  const questionsLabel = questionCount > 0 ? t('spaceCall.questions.buttonCount', { count: questionCount }) : t('spaceCall.questions.button');
  const barButtons = new Set<CallBarKey>();
  if (ownCameraLive) barButtons.add('switch');
  if (canScreenShare && screenShareSupported) barButtons.add('share');
  if (questions && callState === 'active') barButtons.add('questions');
  if (onAddParticipant) barButtons.add('add');
  const barFixed = 2 + (cameraButton ? 1 : 0) + (callAudioControl(sound).kind === 'none' ? 0 : 1);
  const inMenu = slim ? callBarMenuKeys(barButtons, barFixed, barSlots, isScreenSharing) : new Set<CallBarKey>();
  const inRow = (key: CallBarKey) => barButtons.has(key) && !inMenu.has(key);
  const menuEntries: Record<CallBarKey, AppMenuAction> = {
    switch: { id: 'switch', label: t('spaceCall.switchCamera'), icon: RotateCcw, onClick: onSwitchCamera },
    share: { id: 'share', label: shareLabel, icon: isScreenSharing ? MonitorOff : Monitor, onClick: onToggleScreenShare },
    questions: { id: 'questions', label: questionsLabel, icon: MessageCircleQuestion, onClick: () => setQuestionsOpen(true) },
    add: { id: 'add', label: t('call.addParticipant'), icon: UserPlus, onClick: onAddParticipant },
  };
  const questionsBadge = (
    <span aria-hidden="true" className="absolute -top-1 -end-1 pointer-events-none">
      <Badge form="count" tone="accent" count={questionCount} ariaLabel={t('spaceCall.questions.buttonCount', { count: questionCount })} />
    </span>
  );

  // 6766: the three states share one root (same elements around it), so the window
  // and the focus in it stay when joining turns into the call.
  // ── Joining State ─────────────────────────────────────────────────────────
  if (callState === 'joining') {
    return (
      <OverCallContext.Provider value={true}>
      <motion.div
        ref={containerRef}
        tabIndex={-1}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="inset-visible z-[100] bg-background flex flex-col items-center justify-center gap-6 safe-area focus:outline-none"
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
      </OverCallContext.Provider>
    );
  }

  // ── Leaving State ─────────────────────────────────────────────────────────
  if (callState === 'leaving') {
    return (
      <OverCallContext.Provider value={true}>
      <motion.div
        ref={containerRef}
        tabIndex={-1}
        initial={{ opacity: 1 }}
        animate={{ opacity: 0 }}
        transition={{ duration: 0.5 }}
        className="inset-visible z-[100] bg-background flex items-center justify-center focus:outline-none"
      >
        <p className="text-fg-muted text-sm">{t('spaceCall.leaving')}</p>
      </motion.div>
      </OverCallContext.Provider>
    );
  }

  // The initials without a picture; behind a lock, or without a known name, a person symbol.
  const ownName = showOwnTile && nameZeigen ? ownKnownDisplayName() : null;
  const ownTileField = showOwnTile && (
    <OwnTile
      key="own-tile"
      stream={localStream}
      hasVideo={ownCameraLive && !cameraUnavailable}
      initials={ownName ? ownName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase() : null}
      sizeClass={activeScreenShare ? 'shrink-0 w-40' : ''}
      onHide={() => setSelfHiddenKept(true)}
    />
  );

  // ── Active Call ───────────────────────────────────────────────────────────
  return (
    <OverCallContext.Provider value={true}>
    <motion.div
      ref={containerRef}
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="inset-visible z-[100] bg-background flex flex-col focus:outline-none"
      onClick={resetHideTimer}
    >
      {inPictureInPicture && isScreenSharing && pipSpeaker && (
        <CallPipTile name={namen(pipSpeaker.deviceId)} stream={pipSpeaker.stream ?? null} speaking={pipTileSpeaking} />
      )}
      {/* Header */}
      <CallControlsLayer
            shown={showControls}
            offsetY={-20}
            className={`absolute top-0 inset-x-0 z-20 flex items-center justify-between text-white ${slim
              ? 'h-[calc(2.75rem_+_env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-2 gap-2'
              : 'pt-[calc(3rem_+_env(safe-area-inset-top))] pb-4 px-4'}`}
          >
            {/* Kopfzeile liegt auf dem Videobild → Aufschrift auf Medien (0.1.27):
                Scrim trägt die Lesbarkeit, die Schrift bleibt weiss. */}
            {/* The text sits well inside the edge, where the scrim has faded out,
                and without video the ground is the light theme: every text here
                carries its own surface (MediaLabel). */}
            <MediaScrim side="top" />
            <div className="relative min-w-0 flex items-center gap-2">
              {nameZeigen && (
                <MediaLabel className="min-w-0 text-sm font-bold">
                  <span className="truncate max-w-[180px]">{spaceName}</span>
                </MediaLabel>
              )}
              {nameZeigen && asGuest && <Badge>{t('spaceCall.guestBadge')}</Badge>}
              <MediaLabel className="shrink-0 text-xs font-medium">
                <Users size={12} aria-hidden="true" />
                {totalParticipants}
              </MediaLabel>
            </div>
            <div className="relative flex items-center gap-2">
              {splitPlan.ownField && selfHidden && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={(e) => { e.stopPropagation(); setSelfHiddenKept(false); }}
                  className={MEDIA_SURFACE}
                  title={t('spaceCall.showSelf')}
                  aria-label={t('spaceCall.showSelf')}
                >
                  <Eye size={14} aria-hidden="true" />
                </Button>
              )}
              <MediaLabel className="text-xs font-medium"><span data-call-duration={elapsed}>{formatTime(elapsed)}</span></MediaLabel>
            </div>
      </CallControlsLayer>

      {/* 6945 (6864 in the lowest windows): the notices stand in one column, so
          none lies on another and none on the button bar. At its head, with room
          of its own above the tiles, what stays (6831: the refusal, the lost
          microphone), else it would cover the moderator's buttons for the rest of
          the call; a low window with the usual header has no such room — there it
          stands in the header, between name and time. Everything else hangs over
          the tiles, below. 6809: beside the own small picture's start place. */}
      <CallProblems
        refusal={callError}
        mic={mutedHere ? null : micGone}
        micUnseen={micUnseen}
        camera={null}
        screen={null}
        callState={callState}
        controlsShown={controlsVisible || !isVideoCall}
        // Beside it a long sentence needs twice the height: in a narrow window it takes the whole
        // width while reconnecting stands under it, else that would not be whole above the bar.
        // 370, not 360: a phone with a fractional pixel ratio (Galaxy, 2.8125) is a little wider than its 360.
        className={cn('z-30', ownPip && 'ps-32', reconnecting && '[@media(max-width:370px)]:ps-4', slim ? 'relative shrink-0 pt-[calc(2.75rem_+_env(safe-area-inset-top))]' : problemStays
          ? 'relative shrink-0 pt-[calc(6rem_+_env(safe-area-inset-top))] [@media(max-height:500px)]:absolute [@media(max-height:500px)]:top-3 [@media(max-height:500px)]:pt-0 [@media(max-height:500px)]:justify-end [@media(max-height:500px)]:pe-24'
          : 'absolute top-24')}
        boxClassName={cn('max-w-md w-full', problemStays && !slim && '[@media(max-height:500px)]:max-w-[max(16rem,calc(100vw_-_24rem))] [@media(max-height:500px)]:w-auto')}
      />

      {/* 5043: own share running — the hint above the tiles (no own big view).
          It stays too, so the notices that hang start under it (6945). */}
      {ownScreenShare && (
        <div className={`${slim || problemStays ? belowHeader : 'pt-[calc(6rem_+_env(safe-area-inset-top))]'} px-2 shrink-0 flex justify-center`}>
          <div data-own-share-hint="" className="bg-accent backdrop-blur-sm rounded-lg px-3 py-1 flex items-center gap-2">
            <Monitor size={14} className="text-fg" aria-hidden="true" />
            <span className="text-xs text-fg font-medium">{t('call.screenShareActive')}</span>
          </div>
        </div>
      )}

      {/* 6945: from here to the button bar, however many rows it has. The notices
          that hang end .5rem above its buttons (the bar's own room above them is
          1.5rem, .5rem when slim). */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={noticesRef}
        data-call-notices=""
        style={noticesStart === null ? undefined : { top: noticesStart }}
        className={cn('absolute inset-x-0 z-30 flex flex-col gap-1 overflow-clip pointer-events-none', slim ? 'bottom-0' : '-bottom-4', slim || ownScreenShare
          ? 'top-1'
          : problemStays ? 'top-1 [@media(max-height:500px)]:top-24' : 'top-[calc(6rem_+_env(safe-area-inset-top))]')}
      >
        {/* Reconnect-Hinweis: Signaling-Verbindung wird neu aufgebaut (z.B. nach
            Server-Neustart). Der Anruf läuft über das P2P-Mesh weiter. Immer
            sichtbar (nicht auto-versteckt) und per aria-live angekündigt.
            Ansage-Bereich steht vorher schon da (0.1.64): sonst bliebe der Hinweis
            beim Erscheinen stumm. */}
        <LiveRegion tone="polite" className="shrink-0 flex justify-center px-4">
          {reconnecting && (
            <div data-reconnecting="" className={`flex items-center gap-2 rounded-full bg-warning px-4 ${slim ? 'py-1' : 'py-2'} text-sm font-medium text-warning-fg shadow-lg motion-safe:animate-pulse`}>
              <WifiOff size={16} aria-hidden="true" />
              <span>{t('spaceCall.reconnecting')}</span>
            </div>
          )}
        </LiveRegion>

        {/* 3278: Knoten weg, zu viele fuers Mesh — Zustand mit dem Knopf, der ihn
            loest (0.1.13). Kommt waehrend des Anrufs dazu, darum im Ansage-Bereich
            (0.1.64); auf dem Anruf-Bild in eigener Flaeche wie die Absage darueber.
            6945: it gives way first; its text scrolls, its button stays in sight. In
            the lowest windows it is as low as that button allows. */}
        <LiveRegion tone="polite" className={`${slim ? '[&:not(:empty)]:min-h-16' : '[&:not(:empty)]:min-h-21'} flex justify-center items-stretch px-4`}>
          {sfuStranded && (
            <div data-sfu-lost="" className="max-w-md w-full min-h-0 flex flex-col rounded-2xl bg-surface shadow-lg pointer-events-auto">
              <StatusCard
                className={slim ? 'min-h-0 py-2' : 'min-h-0'}
                textScrolls
                tone="warning"
                icon={<WifiOff size={18} aria-hidden="true" />}
                title={t('spaceCall.sfuLostTitle')}
                description={lineDown
                  ? t('spaceCall.sfuLostOffline')
                  : t('spaceCall.sfuLostBody', { cap: MESH_PARTICIPANT_CAP, count: totalParticipants })}
                action={canRejoin ? (
                  <Button
                    ref={keepRejoin}
                    size="sm"
                    variant="secondary"
                    onClick={onRejoin}
                  >{t('spaceCall.sfuLostRejoin')}</Button>
                ) : undefined}
              />
            </div>
          )}
        </LiveRegion>

        <CallProblems
          mic={null}
          camera={cameraProblem}
          screen={screenProblem}
          callState={callState}
          controlsShown={controlsVisible || !isVideoCall}
          // Under the card it is past the own small picture's start place already; in a narrow
          // window under a sentence that stays it would not fit above the bar beside it.
          className={cn('shrink-0', ownPip && !sfuStranded && 'ps-32', problemStays && '[@media(max-width:370px)]:ps-4')}
          boxClassName="max-w-md w-full"
          passing={problemStays ? 'beside' : 'alone'}
        />
      </div>

      {/* 6818: the circle on the tile, for whoever cannot see it. */}
      <LiveRegion tone="polite">
        {announced.length > 0 && <span className="sr-only">{connectingTo(announced)}</span>}
      </LiveRegion>

      {/* Screen Share: prominente Position (grosses Fenster) */}
      {activeScreenShare && (
        <div className={`${ownScreenShare ? 'pt-2' : belowHeader} px-2 flex-1 min-h-0 ${slim ? '' : 'max-h-[60vh]'}`}>
          <ScreenShareView
            stream={activeScreenShare.stream}
            sharerName={activeScreenShare.sharerName}
            isLocal={activeScreenShare.isLocal}
          >
            {/* 6818: a low window folds the row of tiles away, the circle with it. */}
            {missing.size > 0 && (
              <div data-line-missing-low="" className="hidden [@media(max-height:500px)]:flex absolute bottom-3 inset-x-3 justify-center pointer-events-none">
                <MediaLabel className="min-w-0">
                  <Loader2 size={24} aria-hidden="true" className="shrink-0 animate-spin" />
                  <span aria-hidden="true" className="text-xs font-medium truncate">{namesOf(missing)}</span>
                  <span className="sr-only">{connectingTo(missing)}</span>
                </MediaLabel>
              </div>
            )}
          </ScreenShareView>
        </div>
      )}

      {/* Participant Grid / Speaker View. 6750: the control bar below stands in
          the flow, so the tiles end above it however many rows its buttons
          need; no row grows with its picture, so none pushes under it.
          Under a big shared screen on a low window (a phone held sideways)
          the row gives its height to the screen; `invisible` takes its buttons
          out of the tab order. The sound does not hang on the tiles (6764). */}
      {participants.map((p) => p.stream && <CallSound key={`sound-${p.deviceId}`} stream={p.stream} />)}
      {/* 6755: three boxes for one list, so no picture is mounted anew when the
          layout changes: the outer one keeps clear of the header, the frame
          holds the pinned big tile, and the grid in it scrolls. It has no
          position of its own, else the pinned tile would scroll along. Its
          2 px inside keep the ring of whoever speaks uncut; with two people the
          tile fills the frame, so there nothing may clip. */}
      <div className={activeScreenShare
        ? 'h-32 shrink-0 [@media(max-height:500px)]:h-0 [@media(max-height:500px)]:invisible'
        : `flex-1 min-h-0 ${tilesMayScroll ? `${ownScreenShare ? 'pt-1.5' : problemStays ? (slim ? 'pt-1.5' : 'pt-1.5 [@media(max-height:500px)]:pt-[5.875rem]') : slim ? '' : 'pt-[5.875rem]'} px-1.5` : `${ownScreenShare ? 'pt-2' : belowHeader} px-2`}`}>
      <div className={`relative h-full ${tilesMayScroll ? 'overflow-clip' : ''}`}>
      <div
        ref={tilesRef}
        data-call-tiles=""
        {...(tilesOverflow ? { tabIndex: 0, role: 'group', 'aria-label': t('spaceCall.activeParticipants', { count: totalParticipants }) } : {})}
        className={`h-full gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
          activeScreenShare
            ? 'flex overflow-x-auto p-2 [@media(max-height:500px)]:py-0'
            : tilesMayScroll
            ? `grid overflow-y-auto overscroll-contain p-0.5 auto-rows-[minmax(5.25rem,1fr)] ${
                useSpeakerView ? SPEAKER_GRID
                  : splitLayout ? `${SPLIT_ROWS} ${splitPlan.cols === 1 ? 'grid-cols-1' : 'grid-cols-2'}`
                  : 'grid-cols-2'
              }`
            : 'grid auto-rows-[minmax(0,1fr)] grid-cols-1'
        }`}
      >
        <AnimatePresence mode="popLayout">
          {/* 6752: first in the row under a shared screen (seen without scrolling), last in a grid. */}
          {activeScreenShare && ownTileField}
          {tiles.map((p, i) => (
            <ParticipantTile
              key={p.deviceId}
              participant={p}
              displayName={namen(p.deviceId)}
              isModerator={moderatorIds.includes(p.deviceId)}
              isGuest={!!guestIds?.includes(p.deviceId)}
              isActiveSpeaker={p.deviceId === speakingId}
              isSpeakerView={!activeScreenShare && useSpeakerView}
              isPrimarySpeaker={!activeScreenShare && useSpeakerView && p.deviceId === focusedSpeaker?.deviceId}
              showModControls={isMod && p.deviceId !== myDeviceId}
              connecting={missing.has(p.deviceId) ? connectingTo([p.deviceId]) : null}
              // 5058: in the 3-split the first one spans the top row — with
              // the own tile (2 others + you) and hidden with 3 others.
              // Under a big shared screen the tiles stand in a scrolling row, wide
              // enough for a name.
              spanClass={activeScreenShare ? 'shrink-0 w-40' : splitPlan.firstSpans && i === 0 ? 'col-span-2' : ''}
              onMute={() => onMuteRemote(p.deviceId)}
              onKick={() => onKick(p.deviceId)}
            />
          ))}
          {!activeScreenShare && ownTileField}
        </AnimatePresence>
      </div>
      </div>
      </div>
      </div>

      {/* Local PiP (video layout, two people) */}
      {ownPip && (
        <LocalPip
          stream={localStream}
          cameraLive={ownCameraLive}
          cameraUnavailable={!!cameraUnavailable}
          slim={slim}
          containerRef={containerRef}
        />
      )}

      {/* Controls */}
      <CallControlsLayer
            shown={showControls}
            offsetY={40}
            transition={{ duration: 0.2 }}
            className={`relative mt-auto shrink-0 z-20 ${slim
              ? 'pb-[calc(0.5rem_+_env(safe-area-inset-bottom))] pt-2 px-3'
              : 'pb-[calc(2.5rem_+_env(safe-area-inset-bottom))] pt-6 px-6'}`}
            onClick={e => e.stopPropagation()}
          >
            {/* Leiste liegt auf dem Videobild → 0.1.27: Scrim + weisse Aufschrift.
                Dieselben Knöpfe wie im 1:1-Anruf — ein gemeinsamer Baustein
                (`CallControlButton`), keine seiten-eigenen Kreise mehr.
                `flex-wrap`: bis zu 7 Knöpfe laufen auf einem schmalen Schirm
                sonst aus dem Bild, statt in die zweite Reihe zu rutschen.
                6864: a low window has one row; what it cannot hold is in the menu. */}
            <MediaScrim side="bottom" />
            <div ref={barRef} data-call-bar="" className={`relative flex justify-center ${slim ? 'gap-2' : 'flex-wrap gap-3 sm:gap-5'}`}>
              {/* Mic — stumm ist ein echter Warn-Zustand (0.1.27) → voll rot */}
              <CallControlButton
                compact={slim}
                onClick={onToggleMic}
                state={isMuted ? 'warn' : 'off'}
                label={isMuted ? t('call.micOn') : t('call.micOff')}
                icon={isMuted ? <MicOff size={24} aria-hidden="true" /> : micFetching ? <Loader2 size={32} className="animate-spin" aria-hidden="true" /> : <Mic size={24} aria-hidden="true" />}
              />

              {/* Camera — im Video-Call, seit 4893 in jedem laufenden Anruf.
                  Im Sprachanruf ist „aus" der Normalzustand, „an" hell (0.1.27);
                  im Videoanruf bleibt „aus" die Warnung. */}
              {cameraButton && (
                <CallControlButton
                  compact={slim}
                  onClick={handleToggleCamera}
                  state={mediaType === 'video' ? (ownCameraLive ? 'off' : 'warn') : (ownCameraLive ? 'on' : 'off')}
                  label={ownCameraLive ? t('call.cameraOff') : t('call.cameraOn')}
                  icon={ownCameraLive ? <Video size={24} aria-hidden="true" /> : <VideoOff size={24} aria-hidden="true" />}
                />
              )}

              {/* Kamera wechseln (nur mit laufender Kamera) */}
              {inRow('switch') && (
                <CallControlButton
                  compact={slim}
                  onClick={onSwitchCamera}
                  label={t('spaceCall.switchCamera')}
                  icon={<RotateCcw size={24} aria-hidden="true" />}
                />
              )}

              {/* Screen Share — FSK >= 16 Gate + Geräte-Erkennung.
                  Teilen läuft ist KEIN Warn-Zustand → heller An-Zustand statt
                  Akzent-Blau (0.1.27); `MonitorOff` trägt ihn mit. */}
              {/* 1057m: Unter FSK 16 gibt es den Knopf GAR NICHT — der gesperrte
                  Knopf MIT Alters-Begründung ist nach Katalog-Regel 1 ausgeschlossen.
                  3548b: Ebenso ohne `getDisplayMedia` (Android-/iOS-Hülle, Handy-
                  Browser): kein abgeblendeter Knopf und kein Hinweis „nicht
                  unterstützt" — was das Gerät nicht kann, steht nicht da (Aras).
                  Erkannt wird die Fähigkeit selbst, kein User-Agent. */}
              {inRow('share') && (
                <CallControlButton
                  compact={slim}
                  onClick={onToggleScreenShare}
                  state={isScreenSharing ? 'on' : 'off'}
                  label={shareLabel}
                  icon={isScreenSharing ? <MonitorOff size={24} aria-hidden="true" /> : <Monitor size={24} aria-hidden="true" />}
                />
              )}

              {/* Ton-Ausgabe (504o, 4470) — nur auf nativer Android-Hülle.
                  Lautsprecher an warnt nicht → hell, nicht rot (0.1.27). */}
              <CallAudioRouteButton compact={slim} state={sound} onSelect={audioRoute.select} />

              {/* 556: Fragen — the number of open questions on the button
                  (0.1.39 count); the button's name says it in words. */}
              {inRow('questions') && (
                <span className="relative inline-flex">
                  <CallControlButton
                    compact={slim}
                    onClick={() => setQuestionsOpen(true)}
                    label={questionsLabel}
                    icon={<MessageCircleQuestion size={24} aria-hidden="true" />}
                  />
                  {questionsBadge}
                </span>
              )}

              {/* Teilnehmer hinzufügen */}
              {inRow('add') && onAddParticipant && (
                <CallControlButton
                  compact={slim}
                  onClick={onAddParticipant}
                  label={t('call.addParticipant')}
                  icon={<UserPlus size={24} aria-hidden="true" />}
                />
              )}

              {/* 6864: what the one row of a low window cannot hold */}
              {inMenu.size > 0 && (
                <span className="relative inline-flex">
                  <AppMenu
                    side="top"
                    align="end"
                    // Over the call window (z-[100]), like the sound output's menu.
                    contentClassName="z-[111]"
                    trigger={(
                      <CallControlButton popup compact onClick={() => {}} label={t('common.menu')} icon={<MoreVertical size={24} aria-hidden="true" />} />
                    )}
                    actions={(['switch', 'share', 'questions', 'add'] as const).filter((key) => inMenu.has(key)).map((key) => menuEntries[key])}
                  />
                  {inMenu.has('questions') && questionsBadge}
                </span>
              )}

              {/* Auflegen */}
              <CallControlButton
                compact={slim}
                onClick={onLeave}
                state="hangup"
                label={t('call.hangup')}
                icon={<PhoneOff size={24} aria-hidden="true" />}
              />
            </div>
            {/* 1057m/3548b: Unter der Leiste steht kein Satz zum Bildschirm-Teilen —
                weder eine Altersgrenze noch „nicht unterstützt"; der Knopf fehlt
                dort einfach. */}
      </CallControlsLayer>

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
    </OverCallContext.Provider>
  );
}
