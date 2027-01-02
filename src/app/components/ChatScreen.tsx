import { clockStamp, formatClockStamp } from "@/app/lib/clock-format";
import { VOICE_AUDIO_CONSTRAINTS, voiceRecorderMime } from "@/app/lib/voice-recorder";
import { recordedFile } from "@/app/lib/mp4-length";
import { TEST_APP, TEST_HANGUP_EVENT } from "@/app/lib/test-app";
import { ownIdentityForRoom } from '@/app/lib/identities/haus-identity';
import { identityIdOfChat, shownPlaceOf } from '@/app/lib/identities/identity-place';
import { useState, useRef, useEffect, useCallback, useMemo, useContext, lazy, Suspense, Fragment, type ReactNode } from "react";
import { useToday } from "@/app/hooks/use-today";
import { chatDayLabel, dayBarCuts, messageDayKey } from "@/app/lib/message-when";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronDown, Mic, Send, Smile, Check, Image as ImageIcon, Camera, FileText, X, Trash2, Reply, Pencil, Download, Search, FolderOpen, Ban, Plus, PhoneIncoming, PhoneOutgoing, PhoneMissed, Bell, BellOff, Copy, RotateCw, AlertCircle, Home, Flag, Bookmark, BookmarkX, CalendarOff, Phone, Cloud as CloudIcon } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import IncomingTransferBubbles from "./IncomingTransferBubbles";
import PhoneGalleryView from "./PhoneGalleryView";
import CloudPickerPage from "./CloudPickerPage";
import { isDeviceGalleryAvailable } from "@/app/lib/native/device-gallery-bridge";
import { CHAT_HANDOFF_EVENT, takeHandedOffFiles } from "@/app/lib/chat-file-handoff";
import i18n from "@/i18n/i18n";
import { lineDownReasonKeys, requestLineHere } from "@/app/lib/signaling-line-state";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import { ShieldedContext } from "@/app/components/ui/overlay";
import AppMenu, { AppContextMenu, ContextMenuButton } from "./AppMenu";
import { CenteredAlertDialog, AlertDialogTitle } from "@/app/components/ui/AppDialog";
import { PageDeleteQuestion } from "@/app/components/PageBar";
import { ContactDeleteQuestion } from "@/app/components/ContactDeleteQuestion";
import RadioCardGroup from "./RadioCardGroup";
import { messagePreview, quotedText, VOICE_STORED_TEXT } from "@/app/lib/message-preview";
import { REPLY_OWN_LABEL, replyForWire, type WireReply } from "@/app/lib/reply-quote";
import { clearChatEverywhere, clearChatHere, correctChatMessage, deleteChatMessages } from "@/app/lib/chat-removals";
import { loadHistory, saveHistory, isPersistableRoom, withdrawTextSending, type StoredMessage } from "@/app/lib/chats";
import { useContactAbsence } from "@/app/hooks/use-contact-absence";
import { hideAbsenceLineToday, isAbsenceLineHiddenToday, isAbsentToday } from "@/app/lib/contact-absence-store";
import { formatAbsenceDay, type ShownAbsence } from "@/app/lib/contact-absence";
import { openCallbacks, unansweredLastCallId } from "@/app/lib/callback-request";
import { deleteChatMedia, externalizeMedia, hasMedia } from "@/app/lib/chat-media";
import { cameraConstraints, grabPhotoFrame } from "@/app/lib/camera-capture";
import CameraViewfinder from "./CameraViewfinder";
import { useMediaUrl, useChatMediaView } from "@/app/hooks/use-chat-media";
import { useTailWindow } from "@/app/hooks/use-tail-window";
import { useMessageStop } from "@/app/hooks/use-message-stop";
import { MissingMediaNotice } from "@/app/components/MissingMediaNotice";
import { useDraft } from "@/app/hooks/use-draft";
import { isOlderInHistory } from "@/app/lib/chats";
import MediaPreviewTile from "@/app/components/MediaPreviewTile";
import ContentLink from "@/app/components/ContentLink";
import { logDiag } from "@/app/lib/diagnostics";
import NoticeBox from "@/app/components/NoticeBox";
import { useReleaseAnswer } from "@/app/lib/release-answer";
import FileLink from '@/app/components/FileLink';
import FileSaveResult from "@/app/components/FileSaveResult";
import { useFileSaves } from "@/app/lib/save-file";
import InlineError from "@/app/components/InlineError";
import LiveRegion from "@/app/components/LiveRegion";
import SendingSign from "@/app/components/SendingSign";
import VoicePlayer from "@/app/components/VoicePlayer";
import { useSendingRead } from "@/app/hooks/use-sending-state";
import { useGroupMembershipEnded } from "@/app/hooks/use-group-membership-ended";
import { membershipEndedSentence } from "@/app/lib/group-membership-ended";
import { readChatSendingStates, type ChatSendingStates, type ChatSign } from "@/app/lib/sending-read";
import { resendChatSending } from "@/app/lib/sending-resend";
import type { SendingState } from "@/app/lib/sending-state";
import { showAppToast } from "@/app/lib/app-toast";
import { stripMediaMetadata } from "@/app/lib/media-metadata";
import { loadChatStorageState, CHAT_STORAGE_STATE_EVENT, type ChatStorageTrouble } from "@/app/lib/chat-storage-state";
import {
  canAskForHistory,
  noteRestoreAsk,
  loadRestoreAsk,
  getIncomingRestoreRequest,
  acceptRestoreRequest,
  declineRestoreRequest,
  clearRestoreStateForRoom,
  RESTORE_REQUEST_EVENT,
  RESTORE_FLUSH_EVENT,
  type IncomingRestoreRequest,
} from "@/app/lib/history-restore";
import { mayLackSharedHistory } from "@/app/lib/history-restore-offer";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { resolveCanonicalRoomId, getPeerIdFromRoomId, resolveGroupSenderName, localContactNickname, resolvePeerLabel } from "@/app/lib/app-helpers";
import { notifyCallHandledElsewhere, CALL_HANDLED_ELSEWHERE_EVENT, type CallHandledElsewhereDetail } from "@/app/lib/call-ring-sync";
import Button from "./Button";
import { CallRecordingResult } from "./CallRecordingResult";
import { callRecordingsInRow, useCallRecordingResults } from "@/app/lib/call-recording-file";
import GroupCallLiveCard, { GuestCallReturnCard } from "./GroupCallLiveCard";
import TextField from "./TextField";
import HeaderTitle from "./HeaderTitle";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import MenschenSettingsTab from "./settings/MenschenSettingsTab";
import { loadGroupMembers, type GroupMember } from "@/app/lib/menschen-group-members";
import { isProvenKinship } from "@/app/lib/group-actor-proof";
import { getInitials } from "@/app/lib/initials";
import { localImageSrc } from "@/app/lib/safe-image-src";
import GroupMemberSheet from "./GroupMemberSheet";
import { withPickedFileMime } from "@/app/lib/picked-file-type";
import type { P2PStatus, CallSignal, CallTransport, ChatClearReach } from "@/app/lib/p2p-manager";
import CallOverlay from './CallOverlay';
import { type CallState, type CallType, ringAcceptMaxMs } from '@/app/lib/call-manager';
import { CallOrchestrator } from '@/app/lib/call-orchestrator';
import type { CameraProblem } from '@/app/lib/camera-problem';
import type { OwnCallTrouble } from '@/app/lib/call-manager';
import { isDeclineOfRinging } from '@/app/lib/call-decline';
import { dialOverlayState } from '@/app/lib/call-ring-confirm';
import { deliveryTargetsFor, deliveryWakeFor, type DeliveryTarget } from '@/app/lib/delivery-pipeline';
import { sendDeliveryWake } from '@/app/lib/delivery-push';
import { mayHaveGuardianTargets, resolveGuardianTargets } from '@/app/lib/signal/guardian-targets';
import { getEffectiveDndForSender } from '@/app/lib/block-dnd';
import { isChatMuted, setChatMuted } from '@/app/lib/chat-mute';
import { useCallRecording } from '@/app/hooks/useCallRecording';
import { ContactDetailModal } from './ContactDetailModal';
import ReportSheet from './ReportSheet';
import { reportKindOf, type ReportTarget } from '@/app/lib/report-send';
import { markedIds, setMarked, MESSAGE_MARKS_EVENT } from '@/app/lib/message-marks';
import { messageWhen } from '@/app/lib/message-when';
import { blockContact, isBlocked, loadContacts } from "@/app/auth/contacts";
import { getContactNote, saveContactNote } from "@/app/lib/contact-notes";
import type { Contact } from "@/app/types";
import { loadIdentity, getSigningKey, getVerwalter } from "@/app/auth/identity";
import { sendCallCancelPush, sendCallRejectPush } from "@/app/lib/signal/push-wakeup";
import { buildCallChatMessage, saveCallLogEntry, type CallDirection } from "@/app/lib/calls";
import { logCallDiag, shortId } from "@/app/lib/call-diagnostics";
import { nativeNotifyCallScreenVisible, nativeNotifyCallEnded } from "@/app/lib/native/bridge";
import { CALL_SCREEN_VISIBLE_EVENT, CALL_CANCEL_EVENT } from "@/app/lib/boot-call";
import { getSharedContactProfile, isDeletedAccountContact, SHARED_PROFILES_CHANGED_EVENT } from "@/app/lib/shared-contact-profiles";
import { isDeviceId } from "@/app/auth/crypto";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { isCallContact } from "@/app/lib/menschen-unknown";
import { askNotificationPermissionOnUse } from "@/app/lib/notif-permission-ask";
import { insertReceived } from "@/app/lib/message-time";
// Der Emoji-Waehler wird erst beim Antippen des Smiley-Knopfes geholt — er
// bringt die komplette Emoji-Datenbank mit und gehoert darum nicht ins
// Start-Buendel. Siehe EmojiPicker.tsx.
const EmojiPicker = lazy(() => import("@/app/components/EmojiPicker"));
type Message = StoredMessage;

interface ChatScreenProps {
  /**
   * Gruppen-Anruf (11.12): die Anruf-Knöpfe einer Gruppe starten den
   * Mesh-Gruppen-Call der App-Ebene statt des 1:1-Orchestrators.
   */
  /**
   * Startet den Mesh-Gruppen-Anruf der App-Ebene. Rückgabe: `null` = läuft,
   * sonst der GRUND, warum nicht — der Chat zeigt ihn an seiner Stelle
   * (`0 App Module.md` 0.1.56), statt dass die App-Ebene eine Einblendung wirft.
   * `onLateReason` bekommt den Grund, wenn der Anruf erst WÄHREND des Wartens
   * endet (1966ae: der Empfang stellt sich als ausgefallen heraus).
   */
  onStartGroupCall?: (type: CallType, onLateReason: (reason: string) => void) => string | null;
  /**
   * 5042 (11.12): in a group chat, the group's call that runs without me —
   * its card with „Beitreten" stands at the top of the chat. `onJoin` answers
   * `null` (joining) or the reason why not.
   */
  runningGroupCall?: { groupId: string; onJoin: (withCamera: boolean) => string | null };
  /** 5530hp: back into the house call this person invited me to as a guest (the card shows only while it runs). */
  guestCallReturn?: { chatId: string; onJoin: (withCamera: boolean) => void };
  chatId: string;
  chatName: string;
  chatAvatar: string;
  isGroup: boolean;
  roomId: string;
  onBack: () => void;
  /** Forgejo #24: Konto restlos löschen (inkl. alter Geräte-IDs) — aus dem Chat-Menü. */
  onDeleteContact?: (contactId: string) => void;
  /** 4477apj: the person was blocked here — the app leaves the chat for Menschen. */
  onBlockContact?: (contactId: string) => void;
  onLastMessage?: (text: string) => void;
  /** null = voll zugriff, string = Sperrgrund (wird angezeigt) */
  chatLockReason?: string | null;
  /** P2P Status + Send kommen jetzt von App.tsx (P2PManager) */
  p2pStatus: P2PStatus;
  p2pError: string | null;
  /** `sentAt` — the message's `at`; it travels as the send time (`message-time.ts`). */
  /** 1827: `callback` marks a request to call back (`callback-request.ts`). */
  sendP2PMessage: (text: string, msgId: string, sentAt?: number, reply?: WireReply, callback?: boolean) => Promise<'delivered' | 'pending' | false>;
  sendP2PFile: (fileData: Blob | string, fileName: string, fileMime: string, msgId: string, mediaId?: string, sentAt?: number) => Promise<boolean>;
  sendP2PEdit: (msgId: string, newText: string) => Promise<boolean>;
  sendP2PDelete: (msgId: string) => Promise<boolean>;
  /** „Für beide löschen": sendet ein chat_clear-Signal oder queued bei Offline */
  sendP2PChatClear: (reach: ChatClearReach) => Promise<'delivered' | 'pending' | false>;
  /** Toast-Anzeige (wird in App.tsx zentral gerendert) */
  /** App.tsx ruft handler(msg) auf wenn eine P2P-Nachricht für diesen Room ankommt */
  registerMessageHandler: (handler: (msg: StoredMessage) => void) => void;
  unregisterMessageHandler: () => void;
  /** App.tsx ruft handler(msgId, status) auf wenn eine pending Nachricht zugestellt wurde */
  registerStatusHandler: (handler: (msgId: string, status: StoredMessage['status']) => void) => void;
  unregisterStatusHandler: () => void;
  /** App.tsx ruft handler(msgId, newText) auf wenn der Peer eine Nachricht bearbeitet */
  registerEditHandler: (handler: (msgId: string, newText: string) => void) => void;
  unregisterEditHandler: () => void;
  /** App.tsx ruft handler(msgId) auf wenn der Peer eine Nachricht löscht */
  registerDeleteHandler: (handler: (msgId: string) => void) => void;
  unregisterDeleteHandler: () => void;
  /** App.tsx ruft handler() auf wenn der Peer den ganzen Verlauf löscht */
  registerClearHandler: (handler: () => void) => void;
  unregisterClearHandler: () => void;
  /**
   * Anruf-Signaling — Multi-Device-tauglich (506): pro Pair-Room (Gerät) statt fix
   * an die eine Chat-Room. Der Anruf-Orchestrator fächert über mehrere Geräte aus.
   */
  sendCallSignal: (roomId: string, signal: CallSignal) => Promise<boolean>;
  /** Warmt die Signaling-/P2P-Verbindung zu einer Ziel-Room (Fan-out, lazy mesh). */
  connectCallRoom: (roomId: string) => void;
  registerCallSignalHandler: (handler: (roomId: string, signal: CallSignal) => void) => void;
  unregisterCallSignalHandler: () => void;
  /** Meldet App.tsx die Pair-Rooms des laufenden Anrufs (Signal-Routing). */
  setActiveCallRooms: (rooms: string[]) => void;
  /** 3489: tells App.tsx whether the call is talking (its line stands) — for the test mode. */
  setCallTalking?: (talking: boolean) => void;
  /**
   * 454g — Transport-Sicherheit der Anruf-Leitung (geprüfte Signal-Sitzung vs.
   * ungeprüfter ECDH-Schlüssel). Quelle für den sichtbaren Sicherheits-Status im
   * Anruf-Bildschirm und die Kind-fail-closed-Sperre beim Starten.
   *
   * 635 (Schicht 3): Optionaler `roomId` — ohne Argument die aktive Chat-Room
   * (heutiges Verhalten), mit Argument die Transport-Sicherheit einer BELIEBIGEN
   * Fan-out-Ziel-Room. Nötig, um den Anruf zu starten, sobald IRGENDEIN
   * aufgelöstes Geräte-Ziel der Person eine geprüfte Linie hat — nicht nur das
   * eine eingefrorene Haupt-Gerät (633i: der eigentliche Tor-Posten).
   */
  getCallChannelSecurity?: (roomId?: string) => CallTransport;
  /**
   * 635 (Schicht 3): P2P-Status einer BELIEBIGEN Pair-Room (nicht nur der aktiven
   * Chat-Room). App.tsx liest ihn aus der `p2pStatuses`-Map. Zusammen mit
   * `getCallChannelSecurity(roomId)` erlaubt das, den Anruf-Start an die ZUERST
   * verbindende Ziel-Room zu hängen statt an das eine eingefrorene Haupt-Gerät.
   */
  getRoomP2PStatus?: (roomId: string) => P2PStatus;
  /**
   * Anruf-Schnellstart: true, sobald Anruf-Signale zu dieser Room JETZT
   * zustellbar sind — geprüfte Signal-Session plus offener Pair-Room-WS
   * (call_relay-Notweg) ODER offener DataChannel. Der Anruf startet damit
   * sofort, ohne den vollen DataChannel-Aufbau der Gegenseite abzuwarten
   * (P2PManager.isCallPathReady).
   */
  isCallPathReady?: (roomId: string) => boolean;
  /**
   * 2958il (P64): the server said nothing gets across this pair room
   * (P2PManager.isPairRefused). Carries no reason.
   */
  isPairRefused?: (roomId: string) => boolean;
  onChatCleared?: () => void;
  /** 1021s: Wenn gesetzt, springt der Chat beim Öffnen zur Nachricht und hebt sie kurz hervor. */
  deepLinkMessageId?: string | null;
  /** 1021s: Wird aufgerufen sobald die DeepLink-Anzeige verbraucht ist. */
  onDeepLinkConsumed?: () => void;
  /**
   * 1155d: Klick auf eine task_discussion_marker-Pille springt zur passenden
   * Container-Bubble im Alltag. App.tsx setzt den Deep-Link-State und
   * navigiert zum Kalender-Screen.
   */
  onOpenTaskDiscussion?: (containerId: string, messageId: string) => void;
  /** 1188: Bei Gruppen-Chat — Tap auf Header öffnet das Gruppen-Profil. */
  onOpenGroupProfile?: (groupId: string) => void;
  /** 6660: „Chat öffnen" in the member window over a group chat — the 1:1 chat with this member. */
  onOpenGroupMember?: (groupId: string, member: GroupMember) => void;
  /**
   * Konto-Menü des Standard-Kopfs (AppHeader, 0.1.1). Seit der Chat den
   * Standard-Kopf nutzt, hängt auch hier rechts der eigene Profil-Avatar —
   * dieselben vier Handler wie bei jedem anderen Screen.
   */
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

// 440ae: Gesprächsdauer als m:ss (z.B. „1:05"); ab einer Stunde h:mm:ss.
function formatCallDuration(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`;
}

// ── Audio-Player für Sprachnachrichten ───────────────────────────────────────

function ImageBubble({
  msg,
  onPreview,
}: {
  msg: Message;
  onPreview: (src: string) => void;
}) {
  const { t } = useTranslation();
  // Behalten je Gerät (851o): auf einem „nur Vorschau"-Gerät liegt hier nur das
  // Spiegelbild — dann die Kachel mit „Original laden" zeigen; sonst das Vollbild.
  const { full, preview, loading, loadOriginal } = useChatMediaView(msg, 'direct');
  if (full) {
    return (
      <img
        src={full}
        alt={msg.fileName ?? t('chat.image.alt')}
        className="rounded-lg max-w-full max-h-64 object-contain mb-1 cursor-pointer"
        onClick={() => onPreview(full)}
      />
    );
  }
  if (preview) {
    const isVideo = msg.fileMime?.startsWith('video/') ?? false;
    return (
      <button
        type="button"
        onClick={loadOriginal}
        aria-label={t('common.loadOriginal')}
        aria-busy={loading}
        className="block mb-1 rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <MediaPreviewTile
          previewUrl={preview}
          loading={loading}
          alt={msg.fileName ?? t('chat.image.alt')}
          isVideo={isVideo}
          loadLabel={t('common.loadOriginal')}
          className="rounded-lg"
          mediaClassName="max-h-64 max-w-full object-contain"
        />
      </button>
    );
  }
  return <MissingMediaNotice msg={msg} origin="direct" />;
}

function FileBubble({ msg }: { msg: Message }) {
  // Videos reisen als `type:'file'` und können auf einem „nur Vorschau"-Gerät aufs
  // Spiegelbild reduziert sein (Behalten je Gerät, 851ai) → eigener Weg mit
  // Poster-Standbild + „Original laden". Sonstige Dateien (PDF/ZIP …) werden nie
  // reduziert und behalten die Download-Zeile.
  const isVideo = msg.fileMime?.startsWith('video/') ?? false;
  return isVideo ? <VideoFileBubble msg={msg} /> : <PlainFileBubble msg={msg} />;
}

function PlainFileBubble({ msg }: { msg: Message }) {
  const { t } = useTranslation();
  const url = useMediaUrl(msg);
  if (!url) return <MissingMediaNotice msg={msg} origin="direct" />;
  return (
    <FileLink
      url={url}
      name={msg.fileName ?? 'datei'}
      className="flex items-center gap-2 p-2 rounded-lg mb-1 bg-current/15"
      resultClassName="mb-2"
    >
      <Download size={18} aria-hidden="true" />
      <span className="text-sm truncate">{msg.fileName ?? t('chat.file.fallbackName')}</span>
    </FileLink>
  );
}

function VideoFileBubble({ msg }: { msg: Message }) {
  const { t } = useTranslation();
  const { full, preview, loading, loadOriginal } = useChatMediaView(msg, 'direct');
  if (full) {
    // Volloriginal da → Download-Zeile wie bei jeder Datei (bisheriges Verhalten).
    return (
      <FileLink
        url={full}
        name={msg.fileName ?? 'video'}
        className="flex items-center gap-2 p-2 rounded-lg mb-1 bg-current/15"
        resultClassName="mb-2"
      >
        <Download size={18} aria-hidden="true" />
        <span className="text-sm truncate">{msg.fileName ?? t('chat.file.fallbackName')}</span>
      </FileLink>
    );
  }
  if (preview) {
    // Nur Vorschau-Gerät: Poster-Standbild + „Original laden" (holt das Video aus der eigenen Cloud).
    return (
      <button
        type="button"
        onClick={loadOriginal}
        aria-label={t('common.loadOriginal')}
        aria-busy={loading}
        className="block mb-1 rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <MediaPreviewTile
          previewUrl={preview}
          loading={loading}
          alt={msg.fileName ?? t('chat.image.alt')}
          isVideo
          loadLabel={t('common.loadOriginal')}
          className="rounded-lg"
          mediaClassName="max-h-64 max-w-full object-contain"
        />
      </button>
    );
  }
  return <MissingMediaNotice msg={msg} origin="direct" />;
}

function GalleryThumb({ msg }: { msg: Message }) {
  const { t } = useTranslation();
  const { full, preview, loading, loadOriginal } = useChatMediaView(msg, 'direct');
  if (full) {
    return (
      <img
        src={full}
        alt={msg.fileName ?? t('chat.image.alt')}
        className="w-full aspect-square object-cover rounded-lg cursor-pointer hover:opacity-80 transition-opacity"
        onClick={() => window.open(full, '_blank')}
      />
    );
  }
  if (preview) {
    const isVideo = msg.fileMime?.startsWith('video/') ?? false;
    return (
      <button
        type="button"
        onClick={loadOriginal}
        aria-label={t('common.loadOriginal')}
        aria-busy={loading}
        className="block w-full rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <MediaPreviewTile
          previewUrl={preview}
          loading={loading}
          alt={msg.fileName ?? t('chat.image.alt')}
          isVideo={isVideo}
          loadLabel={t('common.loadOriginal')}
          className="aspect-square rounded-lg"
        />
      </button>
    );
  }
  return <div className="w-full aspect-square rounded-lg bg-surface-2 animate-none" aria-hidden="true" />;
}

function GalleryFile({ msg, children }: { msg: Message; children: React.ReactNode }) {
  // Wie FileBubble: ein reduziertes Video darf hier nicht verschwinden (früher
  // `url===null → return null`), sondern bekommt „Original laden" (851ai).
  const isVideo = msg.fileMime?.startsWith('video/') ?? false;
  return isVideo
    ? <GalleryVideoFile msg={msg}>{children}</GalleryVideoFile>
    : <PlainGalleryFile msg={msg}>{children}</PlainGalleryFile>;
}

function PlainGalleryFile({ msg, children }: { msg: Message; children: React.ReactNode }) {
  const url = useMediaUrl(msg);
  const { t } = useTranslation();
  if (!url) return null;
  return (
    <FileLink
      url={url}
      name={msg.fileName ?? t('chat.file.fallbackName')}
      className="flex items-center gap-3 bg-surface border border-line rounded-xl p-3 hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      resultClassName="mt-2"
    >
      {children}
    </FileLink>
  );
}

function GalleryVideoFile({ msg, children }: { msg: Message; children: React.ReactNode }) {
  const { t } = useTranslation();
  const { full, preview, loading, loadOriginal } = useChatMediaView(msg, 'direct');
  if (full) {
    return (
      <FileLink
        url={full}
        name={msg.fileName ?? t('chat.file.fallbackName')}
        className="flex items-center gap-3 bg-surface border border-line rounded-xl p-3 hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        resultClassName="mt-2"
      >
        {children}
      </FileLink>
    );
  }
  if (preview) {
    // Reduziertes Video im Galerie-Dokumente-Bereich: schlanke Kennung (Zeile) +
    // „Original laden" statt eines toten Download-Links.
    return (
      <button
        type="button"
        onClick={loadOriginal}
        aria-label={t('common.loadOriginal')}
        aria-busy={loading}
        className="flex w-full text-start items-center gap-3 bg-surface border border-line rounded-xl p-3 hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {children}
      </button>
    );
  }
  return null;
}

export function AudioMessage({ msg, timestamp, sendingState, sendingSign }: { msg: Message; timestamp?: string; sendingState?: SendingState | null; sendingSign?: ChatSign | null }) {
  const src = useMediaUrl(msg) ?? '';
  // Fehlen die Bytes hier ganz (1830), sagt die Stelle es, statt still leer zu bleiben.
  if (!src) return msg.mediaId ? <MissingMediaNotice msg={msg} origin="direct" /> : null;
  return (
    <VoicePlayer
      src={src}
      trailing={timestamp && (
        <span className="inline-flex items-center gap-1">
          <span>{timestamp}</span>
          {/* 1834 (0.1.68): dasselbe Zeichen hinter derselben Uhrzeit wie in jeder
              anderen eigenen Blase — hier steht die Uhrzeit unter dem Regler. */}
          <SendingSign state={sendingState} sign={sendingSign} />
        </span>
      )}
    />
  );
}

/** Erkennt ob eine Nachricht eine Sprachnachricht ist (auch wenn type='file') */
function isVoiceMessage(msg: { type: string; fileName?: string; fileMime?: string }) {
  if (msg.type === 'audio') return true;
  if (msg.fileName?.match(/^voice\./i)) return true;
  if (msg.fileMime?.startsWith('audio/')) return true;
  return false;
}

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/g;

function truncateUrl(url: string, max = 50): string {
  try {
    const u = new URL(url);
    const display = u.hostname + u.pathname;
    return display.length > max ? display.slice(0, max) + '…' : display;
  } catch {
    return url.length > max ? url.slice(0, max) + '…' : url;
  }
}

function linkifyText(text: string): (string | JSX.Element)[] {
  const parts = text.split(URL_REGEX);
  return parts.map((part, i) => {
    if (!/^https?:\/\//.test(part)) return part;
    // ContentLink entscheidet beides an einer Stelle: klickbar (838b) und gegen
    // die lokalen Gefahren-Listen geprüft (866b).
    return (
      <ContentLink
        key={i}
        href={part}
        className="underline break-all hover:opacity-80"
        blockedClassName="break-all"
      >
        {truncateUrl(part)}
      </ContentLink>
    );
  });
}

/**
 * Pair-Room (`id1:id2`) — genau EIN Gegenüber am anderen Ende. Ein Gruppen-Raum
 * (`room-id.ts`) ist das nicht: viele Mitglieder, kein einzelner Peer. Gate für
 * alles, was sich an dieses eine Gegenüber richtet: der Geräte-Spiegel (er
 * braucht die Kontakt-Liste als Gegenstück, die es für Gruppen nicht gibt) und
 * „Für beide löschen" (bei einer Gruppe undefiniert — `savePendingChatClear`
 * sagt dasselbe).
 *
 * NICHT das Gate fürs lokale Ablegen — dafür ist `isPersistableRoom`
 * zuständig, das Gruppen-Räume einschließt. Die beiden auseinanderzuhalten ist
 * der Kern: der Verlauf einer Gruppe liegt lokal wie jeder andere.
 */
const isPairRoom = (roomId: string) => roomId.includes(':');

/** Vor dem ersten Lesen weiß der Chat über keine Sendung etwas — also kein Zeichen. */
const EMPTY_SENDING_STATES: ChatSendingStates = { states: new Map(), signs: new Map(), bytesGone: new Set(), nextChangeAt: null };


/**
 * 6911: the input never grows past the room the page has. At the largest text with the
 * keyboard and a banner open, five lines were taller than that: the input ran below the
 * keyboard, the phone pushed the page up to show the caret, and the header went under the
 * status bar. Taken off the window: keyboard, banner row (or status bar), system bar,
 * header (4rem), the input's own frame and a strip of the conversation (4.5rem) — and the
 * reply or edit bar (4.5rem). Never below one line; the field scrolls inside.
 */
const COMPOSER_CAP = '[&_textarea]:max-h-[max(3.5rem,calc(100dvh_-_var(--kb-inset,0px)_-_var(--vv-top,0px)_-_max(var(--banner-row-bottom,0px),env(safe-area-inset-top,0px))_-_env(safe-area-inset-bottom,0px)_-_8.5rem))]';
const COMPOSER_CAP_WITH_BAR = '[&_textarea]:max-h-[max(3.5rem,calc(100dvh_-_var(--kb-inset,0px)_-_var(--vv-top,0px)_-_max(var(--banner-row-bottom,0px),env(safe-area-inset-top,0px))_-_env(safe-area-inset-bottom,0px)_-_13rem))]';

export default function ChatScreen({
  chatId, chatName, chatAvatar, isGroup, roomId, onBack, onDeleteContact, onBlockContact, onLastMessage, onStartGroupCall, runningGroupCall, guestCallReturn,
  chatLockReason, p2pStatus, p2pError, sendP2PMessage, sendP2PFile,
  sendP2PEdit, sendP2PDelete, sendP2PChatClear,
  registerMessageHandler, unregisterMessageHandler,
  registerStatusHandler, unregisterStatusHandler,
  registerEditHandler, unregisterEditHandler,
  registerDeleteHandler, unregisterDeleteHandler,
  registerClearHandler, unregisterClearHandler,
  sendCallSignal, connectCallRoom, registerCallSignalHandler, unregisterCallSignalHandler,
  setActiveCallRooms,
  setCallTalking,
  getCallChannelSecurity,
  getRoomP2PStatus,
  isCallPathReady,
  isPairRefused,
  onChatCleared,
  deepLinkMessageId,
  onDeepLinkConsumed,
  onOpenTaskDiscussion,
  onOpenGroupProfile,
  onOpenGroupMember,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: ChatScreenProps) {
  const { t } = useTranslation();
  /** The person of this chat is blocked now: to Menschen, whatever was open below the chat. */
  const leaveBlocked = () => { if (onBlockContact) onBlockContact(chatId); else onBack(); };
  // 838b: Zentraler Link-Schalter — steuert, ob nackte URLs im Chat klickbar sind.
  // Nachrichtenverlauf: aus localStorage laden (enthält auch Hintergrund-Nachrichten)
  const [messages, setMessages] = useState<Message[]>(() =>
    loadHistory(roomId)
  );
  // Der `messages`-State gehört zu genau EINEM Raum, der Seed oben läuft aber nur
  // beim Mount. Beim Chat-Wechsel tauscht App.tsx nur die `roomId`-Prop (der
  // Screen bleibt `chatConversation`, es gibt keinen Remount und kein `key`) —
  // ohne diesen Abgleich behielte der State den Verlauf des VORIGEN Chats, und
  // der Persist-Effekt schriebe ihn unter die NEUE Raum-Id: der Verlauf des
  // geöffneten Chats wäre überschrieben. Real erreichbar, ohne den Screen zu
  // verlassen: Toast oder Benachrichtigung einer anderen Unterhaltung antippen
  // (`openChat` aus dem offenen Chat heraus). Der Abgleich läuft im Render und
  // nicht in einem Effekt, damit er VOR dem Persist-Effekt greift; ein Effekt
  // käme zu spät, er liefe in derselben Runde mit dem alten State.
  const messagesRoomRef = useRef(roomId);
  if (messagesRoomRef.current !== roomId) {
    messagesRoomRef.current = roomId;
    setMessages(loadHistory(roomId));
  }

  // 1834 (0.1.68, Card 0.89): der Zustand JEDER eigenen Sendung — Uhr, Haken, X
  // oder, wo dieses Gerät es nicht weiß, nichts. Gelesen am Sendungs-Buch und an
  // den wartenden Aufträgen, nie an `msg.status`: das steht an drei Stellen auf
  // „delivered", ohne dass je eine Quittung kam.
  const ownSendingIds = useMemo(
    () => messages.filter((m) => m.sender === 'me' && m.type !== 'call').map((m) => m.id),
    [messages],
  );
  const sending = useSendingRead<ChatSendingStates>(
    `${roomId}|${ownSendingIds.join(',')}`,
    // 5743: a file whose ended order left asks its bytes at the message's own medium.
    // 6290: and its send time — „Currently not deliverable" counts a day from it.
    (now) => readChatSendingStates(ownSendingIds, now, (id) => messages.find((m) => m.id === id), (id) => messages.find((m) => m.id === id)?.at),
    EMPTY_SENDING_STATES,
  );
  const sendingStateOf = (msg: Message): SendingState | null =>
    msg.sender === 'me' ? sending.states.get(msg.id) ?? null : null;
  // 6290 (0.1.68): the ticks behind the time — Sent, Delivered (in a group with the count), or Currently not deliverable.
  const sendingSignOfMsg = (msg: Message): ChatSign | null =>
    msg.sender === 'me' ? sending.signs.get(msg.id) ?? null : null;
  // Wird eine Nachricht nicht zugestellt, WÄHREND der Chat offen ist, sagt es der
  // Ansage-Bereich einmal höflich (0.1.64) — nicht beim Öffnen für alles, was
  // schon vorher nicht ankam, und nie „zugestellt" (das wäre Geplapper).
  const [sendingAnnouncement, setSendingAnnouncement] = useState('');
  const previousSendingRef = useRef<{ roomId: string; states: Map<string, SendingState> } | null>(null);
  useEffect(() => {
    const before = previousSendingRef.current;
    previousSendingRef.current = { roomId, states: sending.states };
    if (!before || before.roomId !== roomId) return;
    const kippte = [...sending.states].some(
      ([id, state]) => state === 'not-delivered' && before.states.has(id) && before.states.get(id) !== 'not-delivered',
    );
    if (!kippte) return;
    // Leeren und im nächsten Takt setzen: derselbe Satz ein zweites Mal wird nur
    // angesagt, wenn sich der Inhalt des Bereichs dazwischen geändert hat.
    setSendingAnnouncement('');
    const timer = setTimeout(() => setSendingAnnouncement(t('chat.delivery.announceNotDelivered')), 50);
    return () => clearTimeout(timer);
  }, [sending.states, roomId, t]);

  /**
   * 896 — Eine SELBST erzeugte Nachricht in den Zustand UND sofort synchron in den
   * gespeicherten Verlauf schreiben.
   *
   * Der Persist-Effekt weiter unten war bis jetzt der EINZIGE Punkt, an dem eigene
   * Nachrichten in den Speicher gehen — und er ist ein `useEffect`, läuft also erst
   * nach dem Rendern. Genau daran ging im EMPFANG schon einmal eine Nachricht
   * verloren (455, Aras: „sehe den Chat sofort, Nachricht ist nicht drin, auch nach
   * App-Neustart weg"); Android friert Hintergrund-WebViews ein, dort laufen
   * passive Effekte unter Umständen gar nicht mehr. Der Empfangspfad schreibt
   * seither synchron — das Senden nicht.
   *
   * Wer auf „Senden" tippt und das Gerät sofort sperrt, oder wessen Sprachnachricht/
   * Datei erst fertig wird, während die App schon im Hintergrund ist, verliert die
   * Nachricht aus dem EIGENEN Verlauf. Über die Outbox (message-fanout schreibt vor
   * dem Senden) geht sie trotzdem raus und kommt beim Empfänger an: ein Chat, in dem
   * die eigene Nachricht fehlt, die der andere beantwortet.
   *
   * Idempotent — der Effekt schreibt später denselben Stand, die Id-Prüfung hält
   * Doppel raus. Gleiches Muster wie der Empfangspfad in use-p2p-handlers.
   */
  const appendOwnMessage = useCallback((msg: Message) => {
    setMessages((prev) => [...prev, msg]);
    if (!isPersistableRoom(roomId)) return;
    const hist = loadHistory(roomId);
    if (hist.some((m) => m.id === msg.id)) return;
    saveHistory(roomId, [...hist, msg]);
  }, [roomId]);

  // Support #91: angefangene Nachricht überlebt Verlassen des Chats und einen
  // Neuaufbau der Oberfläche. Schlüssel je Room, damit jeder Chat seinen
  // eigenen angefangenen Text behält. Wird beim Bearbeiten einer bestehenden
  // Nachricht mitbenutzt (`handleEdit` schreibt ihren Text ins Feld) — bricht
  // die Sitzung dann ab, steht der Text noch im Feld, aber als gewöhnlicher
  // Entwurf: der Bearbeiten-Bezug ist weg. Sichtbar und harmlos; der Text
  // verloren zu geben wäre schlechter.
  const [inputText, setInputText, clearInputDraft] = useDraft(roomId ? `chat:${roomId}` : null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  // Support #91: Welche Nachricht gerade bearbeitet wird, überlebt den Neuaufbau
  // zusammen mit dem Text. Ohne diesen Bezug stünde der Text nach einem
  // Neuaufbau als NEUE Nachricht im Feld und ein Fingertipp auf Senden postete
  // sie ein zweites Mal. `""` heißt „nicht am Bearbeiten" (alle Prüfstellen
  // fragen nur, ob überhaupt etwas gesetzt ist).
  const [editingMessageId, setEditingMessageId, clearEditingDraft] =
    useDraft(roomId ? `chat-editing:${roomId}` : null);
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  // 3276: „nur bei mir" oder „für beide" — jedes Öffnen beginnt bei „nur bei mir".
  const [clearScope, setClearScope] = useState<'local' | 'both'>('local');
  const openClearDialog = () => { setClearScope('local'); setIsClearDialogOpen(true); };

  // ── 901: Chat-Rückholung ──────────────────────────────────────────────────
  //
  // Beides lebt IN DIESEM CHAT, nicht als freischwebende Meldung: die Frage
  // eines Kontakts („mein Gerät ist neu, gibst du mir unseren Verlauf?") und der
  // eigene Weg, sie zu stellen. Erst der Zusammenhang — mit WEM man da redet —
  // macht die Frage beurteilbar (Aras, 876j).
  const canonicalRoomId = useMemo(
    // 3301 (H4c): a profile's conversation reads its own side of the room.
    () => (isPairRoom(roomId) ? resolveCanonicalRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId) : roomId),
    [roomId],
  );
  const [restoreRequest, setRestoreRequest] = useState<IncomingRestoreRequest | null>(null);
  /** Habe ich hier schon selbst gefragt? (dann steht „warte auf Antwort") */
  const [restoreAsked, setRestoreAsked] = useState(false);

  useEffect(() => {
    if (isGroup || !isPairRoom(roomId)) {
      setRestoreRequest(null);
      setRestoreAsked(false);
      return;
    }
    const read = () => {
      setRestoreRequest(getIncomingRestoreRequest(canonicalRoomId));
      setRestoreAsked(!!loadRestoreAsk(canonicalRoomId) || !!loadRestoreAsk(roomId));
    };
    read();
    window.addEventListener(RESTORE_REQUEST_EVENT, read);
    return () => window.removeEventListener(RESTORE_REQUEST_EVENT, read);
  }, [roomId, canonicalRoomId, isGroup]);

  /**
   * Gefragt wird nur in einem 1:1-Chat, der WIRKLICH leer ist. Wer seinen
   * Verlauf hat, holt ihn nicht zurück — und die leere Lage ist zugleich die
   * Schranke dagegen, dass sich jemand in eine laufende Unterhaltung
   * hineinschreibt.
   */
  const restoreCanAsk = useMemo(() => {
    if (messages.length !== 0 || isGroup || !canAskForHistory(canonicalRoomId)) return false;
    // Empty is not enough: a contact made on THIS device has nothing to fetch
    // back. Offer it only when the contact predates this device (4.85).
    const contacts = loadContacts();
    const contactId = contacts.some((c) => c.deviceId === chatId) ? chatId : findContactByDevice(chatId);
    const contact = contactId ? contacts.find((c) => c.deviceId === contactId) : undefined;
    if (!contact) return true;
    return mayLackSharedHistory(contact.addedAt, loadIdentity()?.createdAt);
  }, [messages.length, isGroup, canonicalRoomId, chatId]);

  // Absage rund um den Anruf. Der Anruf-Knopf sitzt im Kopf des Chats — unter
  // ihm ist kein Platz, also steht die Zeile oben im Verlauf, unmittelbar
  // darunter, und bleibt stehen (`0 App Module.md` 0.1.56). Ein Toast war hier
  // besonders schlecht: wer anruft, hält das Gerät ans Ohr und liest nicht.
  const [callError, setCallError] = useState<string | null>(null);
  // 1827: calling someone whose absence runs stops on the caller's own device
  // and asks first (draft `Abwesenheit-Anruf-1827.html`). Held: the call type
  // „Trotzdem anrufen" starts, and the absence the dialog names.
  const [absenceCall, setAbsenceCall] = useState<{ type: CallType; shown: ShownAbsence } | null>(null);
  // 5335: a 1:1 call to someone not in my contacts asks first (the call
  // there rings only for contacts) — the type waits here for „call anyway".
  const [noContactCall, setNoContactCall] = useState<CallType | null>(null);
  // Was aus dem Löschen wurde: „für beide" kann beim Gegenüber liegen bleiben.
  // Der Satz gehört an die Stelle, an der gelöscht wurde, und bleibt dort.
  const [clearResult, setClearResult] = useState<{ text: string; ok: boolean } | null>(null);
  // Voller Speicher: der Verlauf wird gekürzt (oder die jüngste Nachricht passt
  // gar nicht mehr). Das passiert beim Ablegen — auch beim EMPFANGEN, wo gerade
  // niemand etwas gedrückt hat. Also ein Zustand, kein Knopf-Ergebnis: er steht
  // über dem Verlauf und bleibt, bis das Speichern wieder klappt (0.1.56).
  const [storageTrouble, setStorageTrouble] = useState<ChatStorageTrouble | null>(
    () => loadChatStorageState(roomId),
  );
  useEffect(() => {
    const lesen = () => setStorageTrouble(loadChatStorageState(roomId));
    lesen();
    window.addEventListener(CHAT_STORAGE_STATE_EVENT, lesen);
    return () => window.removeEventListener(CHAT_STORAGE_STATE_EVENT, lesen);
  }, [roomId]);

  /** „Verlauf zurückholen" — die Frage lokal vormerken und rausschicken lassen. */
  const handleAskForHistory = useCallback(() => {
    if (!isPairRoom(roomId)) return;
    noteRestoreAsk(roomId, canonicalRoomId);
    setRestoreAsked(true);
    window.dispatchEvent(new CustomEvent(RESTORE_FLUSH_EVENT, { detail: { roomId, ask: true } }));
    // Kein Erfolgs-Toast: das Banner darüber schaltet sichtbar auf „warte auf
    // Antwort" um — das ist die Rückmeldung (0.1.56).
  }, [roomId, canonicalRoomId]);

  /** „Ja" — der gemeinsame Verlauf geht an dieses eine Gerät, für diese eine Anfrage. */
  const handleGrantRestore = useCallback(() => {
    const granted = acceptRestoreRequest(canonicalRoomId);
    setRestoreRequest(null);
    if (!granted) return;
    window.dispatchEvent(
      new CustomEvent(RESTORE_FLUSH_EVENT, {
        detail: { roomId: granted.transportRoomId, grant: { requestId: granted.grant.requestId, grantedAt: granted.grant.grantedAt } },
      }),
    );
    // Kein Erfolgs-Toast: die Frage verschwindet aus dem Verlauf.
  }, [canonicalRoomId]);

  /** „Nein" — es geht NICHTS zurück, auch keine Absage (kein Druck auf den Fragenden). */
  const handleDenyRestore = useCallback(() => {
    declineRestoreRequest(canonicalRoomId);
    setRestoreRequest(null);
  }, [canonicalRoomId]);

  // Forgejo #24: Bestätigung für „Konto löschen" (Eintrag samt alter Geräte-IDs tilgen).
  const [isDeleteContactDialogOpen, setIsDeleteContactDialogOpen] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 4317: „Fotos" has its own picture-and-video-only input. An accept list of
  // only those types lets the Android app open the system photo picker; the
  // mixed list of „Dokument" opens the document picker („Dateien"), which
  // Family Link holds under an expired screen-time limit on a child phone.
  const mediaInputRef = useRef<HTMLInputElement>(null);
  // 4317: in the Android app „Fotos & Videos" opens the phone gallery (the app
  // reads the photos itself — no picker that Family Link can hold) and the
  // plus menu has „Aus der Wolke". Elsewhere the inputs above stay.
  const phoneGalleryHere = isDeviceGalleryAvailable();
  const [attachPage, setAttachPage] = useState<null | 'gallery' | 'cloud'>(null);
  // 3522: the chat this screen shows right now, and whether it still stands —
  // read by a multi-pick that is still preparing its later files.
  const shownRoomRef = useRef<string | null>(roomId);
  useEffect(() => {
    shownRoomRef.current = roomId;
    return () => { shownRoomRef.current = null; };
  }, [roomId]);

  // ── Menü-Features ───────────────────────────────────────────────────────────
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [showMediaGallery, setShowMediaGallery] = useState(false);
  // 5812bw: the page „Chat" of the Menschen settings, opened by the head's gear.
  const [showChatSettings, setShowChatSettings] = useState(false);
  // 3384 — marked messages: only this device knows them (message-marks.ts).
  const [marks, setMarks] = useState<Set<string>>(() => markedIds(roomId));
  const [showMarked, setShowMarked] = useState(false);
  useEffect(() => {
    setMarks(markedIds(roomId));
    const onChange = (e: Event) => {
      const r = (e as CustomEvent<{ roomId?: string }>).detail?.roomId;
      if (!r || r === roomId) setMarks(markedIds(roomId));
    };
    window.addEventListener(MESSAGE_MARKS_EVENT, onChange);
    return () => window.removeEventListener(MESSAGE_MARKS_EVENT, onChange);
  }, [roomId]);
  // 446f: Pro-Chat stummschalten — kein Ton/Banner für diesen Chat.
  const [muted, setMuted] = useState(() => isChatMuted(chatId));
  const [showContactDetail, setShowContactDetail] = useState(false);
  // 63b: editierbarer Detail-Kontakt mit eigenen lokalen Notiz-Feldern.
  const [contactDetailData, setContactDetailData] = useState<Contact | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const previewSaves = useFileSaves();
  const closePreview = () => { setPreviewImage(null); previewSaves.clear(); };
  // 1188: Mitglieder-Zähler für Gruppen-Header.
  const [groupMemberCount, setGroupMemberCount] = useState<number>(() => isGroup ? loadGroupMembers(chatId).length : 0);
  useEffect(() => {
    if (!isGroup) return;
    const refresh = () => setGroupMemberCount(loadGroupMembers(chatId).length);
    refresh();
    window.addEventListener('aregoland-group-members-changed', refresh);
    return () => window.removeEventListener('aregoland-group-members-changed', refresh);
  }, [isGroup, chatId]);

  // 0.1.78: taken out of this group. What leaves the device is gone — the
  // composer, reply, edit, „für alle löschen" — and the one sentence stands in
  // the composer's place. Reading, copying and deleting locally stay.
  const releaseAnswer = useReleaseAnswer(isGroup ? "" : chatId);
  const membershipEnded = useGroupMembershipEnded(isGroup ? chatId : null);
  const lockLine = membershipEnded ? membershipEndedSentence(t) : (chatLockReason ?? null);

  // Forgejo #98: Der Absender-Name über einer Gruppen-Blase wird beim RENDERN
  // aufgelöst statt aus dem beim Empfang eingefrorenen `senderLabel` gelesen.
  // Zwei Gründe: (1) Alt-Nachrichten tragen dort noch die rohe Geräte-ID, weil
  // ein namenloses Konto seine Kennung als `senderName` mitschickt — die
  // Kennung darf nie in der Oberfläche stehen; (2) ein später gelernter Name
  // (Kontakt-Austausch, Gruppen-Mitgliederliste) greift so rückwirkend für den
  // ganzen Verlauf. Je Absender EINMAL aufgelöst; der jüngste mitgereiste Name
  // gewinnt, darum von hinten.
  const groupSenderNames = useMemo(() => {
    const out = new Map<string, string>();
    if (!isGroup) return out;
    // Bewusste Abhängigkeit: der Auflöser liest die Mitglieder-Liste der
    // Gruppe. Wächst sie (Bootstrap nach der ersten Nachricht), muss der Name
    // neu bestimmt werden — der Zähler ist das einzige Signal dafür.
    void groupMemberCount;
    const myDeviceId = loadIdentity()?.deviceId ?? null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      const id = m.senderDeviceId;
      if (!id || out.has(id)) continue;
      out.set(id, resolveGroupSenderName({
        groupId: chatId,
        senderDeviceId: id,
        wireName: m.senderLabel,
        myDeviceId,
      }));
    }
    return out;
  }, [isGroup, chatId, messages, groupMemberCount]);

  /** Was über der Blase steht — nie eine rohe Kennung, sonst nichts. */
  const groupSenderLabelFor = useCallback((m: Message): string | null => {
    if (!isGroup || m.sender !== 'them') return null;
    if (m.senderDeviceId) return groupSenderNames.get(m.senderDeviceId) ?? null;
    // Ohne Geräte-ID ist das gespeicherte Label alles, was es gibt (Alt-Bestand).
    const raw = m.senderLabel?.trim();
    if (!raw) return null;
    return isDeviceId(raw) ? t('menschen.unknownLabel') : raw;
  }, [isGroup, groupSenderNames, t]);

  // 6660 (4.87): who of the group wrote it — the entry of the member list, or
  // null when the sender is no longer in the group. A list names one device per
  // person; a proven second device of a member is that member.
  const groupSenderMembers = useMemo(() => {
    const out = new Map<string, GroupMember>();
    if (!isGroup) return out;
    void groupMemberCount; // re-read when the list changed, as for the names above
    const members = loadGroupMembers(chatId);
    for (const id of groupSenderNames.keys()) {
      const m = members.find((x) => x.deviceId === id) ?? members.find((x) => isProvenKinship(x.deviceId, id));
      if (m) out.set(id, m);
    }
    return out;
  }, [isGroup, chatId, groupSenderNames, groupMemberCount]);
  // The member window over the chat; closing it leaves the chat where it was.
  const [memberOpen, setMemberOpen] = useState<GroupMember | null>(null);
  useEffect(() => { setMemberOpen(null); }, [chatId]);

  // 3375bi — „Melden" (0.1.104): the chat menu reports the person or the
  // group, the message menu one message of somebody else.
  const [reportOpen, setReportOpen] = useState<{ reported: Message | null } | null>(null);

  // 68: Chat-Kopf nutzt dieselbe geteilte Profil-Quelle wie das Kontakt-Detail
  // (63a/63c) — Name, Bild und Status-Text aus getSharedContactProfile, Fallback
  // auf den lokalen Snapshot (chatName/chatAvatar). Nur für Einzelkontakte.
  // 6330: everything the header shows of the person is read again when a
  // contact's shared profile, contact entry or chat entry changes. Before, it
  // was read once at opening: a name withdrawn („Niemand") or given back
  // („Alle Kontakte") while the chat stood open reached the Menschen row but
  // not this header until a reload. `chatName`/`chatAvatar` follow the chat
  // entry in App (the open chat's snapshot is refreshed there).
  const [profileVersion, setProfileVersion] = useState(0);
  useEffect(() => {
    if (isGroup) return;
    const bump = (e: Event) => {
      const id = (e as CustomEvent<{ deviceId?: string } | undefined>).detail?.deviceId;
      if (id && id !== chatId) return;
      setProfileVersion((v) => v + 1);
    };
    const events = ['aregoland-shared-profile-updated', SHARED_PROFILES_CHANGED_EVENT, 'aregoland-contacts-changed'];
    for (const ev of events) window.addEventListener(ev, bump);
    return () => { for (const ev of events) window.removeEventListener(ev, bump); };
  }, [isGroup, chatId]);
  const sharedProfile = useMemo(() => {
    void profileVersion;
    return isGroup ? null : getSharedContactProfile(chatId);
  }, [isGroup, chatId, profileVersion]);
  // 74: Hat der Kontakt sein Konto gelöscht, erscheint er als „Gelöschtes Konto"
  // ohne Bild — überschreibt jeden Namens-/Bild-Schnappschuss. Der Chatverlauf
  // bleibt lesbar.
  const accountDeleted = useMemo(() => {
    void profileVersion;
    return isGroup ? false : isDeletedAccountContact(chatId);
  }, [isGroup, chatId, profileVersion]);
  // Lokaler Kontakt-Eintrag — liefert einen echten Anzeigenamen, falls der
  // Chat-Snapshot (chatName) nur die rohe Geräte-ID trägt (z.B. Chat wurde aus
  // einer eingehenden Nachricht angelegt, bevor ein Profil-Name bekannt war).
  const storedContact = useMemo(() => {
    void profileVersion;
    return isGroup ? null : loadContacts().find((c) => c.deviceId === chatId) ?? null;
  }, [isGroup, chatId, profileVersion]);
  // Verknüpftes Kind: der vom Verwalter im FamilyTab vergebene Name landet NUR im
  // `linked_children`-Cache, nicht im Kontakt-Eintrag oder im geteilten Profil.
  // Dieselbe Überlagerung wie die Menschen-Liste (4.1, `menschen.ts`) — sonst zeigt
  // der Chat-Kopf bei einem Kind ohne geteiltes Profil die nackte Geräte-ID.
  const childOverlay = useMemo(() => {
    if (isGroup) return null;
    const c = loadLinkedChildren().find((x) => x.childId === chatId);
    if (!c) return null;
    const name = c.displayName?.trim();
    const alId = c.alId?.trim() || null;
    if (!name || name === c.childId) return { realName: null, alId };
    // Echter Name (nicht der AL-ID-Fallback) gewinnt überall; nur AL-ID ersetzt
    // ausschließlich die blanke Geräte-ID.
    return { realName: name !== (c.alId ?? '').trim() ? name : null, alId };
  }, [isGroup, chatId]);
  // 732 (Forgejo #70): Mein eigener, lokal vergebener Spitzname (Kontakt-Detail →
  // „Deine Notizen") schlägt jede andere Namens-Quelle — auch den Namen, den der
  // Kontakt selbst gesetzt hat (Aras: „mein Eintrag soll angezeigt werden, nicht
  // was der Kontakt bei sich hat"). Der Zähler zieht die Änderung sofort nach:
  // das Kontakt-Detail-Modal wird aus DIESEM Kopf geöffnet, ohne ihn bliebe beim
  // Schließen der alte Name stehen.
  const [notesVersion, setNotesVersion] = useState(0);
  useEffect(() => {
    const bump = () => setNotesVersion((v) => v + 1);
    window.addEventListener('aregoland-contact-notes-changed', bump);
    return () => window.removeEventListener('aregoland-contact-notes-changed', bump);
  }, []);
  const localNick = useMemo(() => {
    void notesVersion; // Neu lesen, sobald die Notizen sich ändern.
    return isGroup ? '' : localContactNickname(chatId);
  }, [isGroup, chatId, notesVersion]);
  // Niemals die blanke Geräte-ID als Name zeigen. Reihenfolge wie in der Liste:
  // eigener lokaler Spitzname › echter Kind-Name › geteiltes Profil › lokaler
  // Kontakt-Name (sofern nicht selbst die ID) › Snapshot (sofern nicht selbst die
  // ID) › AL-ID als lesbarere Notlösung › „Unbekannt".
  // 478: Der lokale Kontakt-Name UND der finale Fallback durften vorher die rohe
  // Geräte-ID durchreichen. Bei einem vom Verwalter freigegebenen Kontakt, dessen
  // verschlüsselter Anzeigename beim Kind nicht ankam (Entschlüsselung scheiterte →
  // displayName fiel auf die Kontakt-ID), war `storedContact.displayName` selbst die
  // rohe ID und stand ungeprüft an Stelle 3 — der Chat-Kopf zeigte „AC-DRD…" statt
  // AL-ID/„Unbekannt" (Aras 478). Jetzt wird die ID an JEDER Stufe per isDeviceId
  // ausgesiebt; der letzte Fallback ist „Unbekannt" (Gruppen behalten ihren echten Namen).
  // 711 (Forgejo #59): Auch der GETEILTE Profil-Name kann selbst die rohe Geräte-ID
  // sein (namenloser Kontakt, `identity.displayName` = deviceId). Darum den geteilten
  // displayName ebenfalls aussieben und — wie in der Menschen-Liste — auf den vom
  // Kontakt gesetzten Spitznamen (nickname) zurückfallen, bevor die AL-ID greift.
  const displayName = accountDeleted
    ? t('menschen.deletedAccount')
    : (localNick ||
       childOverlay?.realName ||
       (sharedProfile?.displayName && !isDeviceId(sharedProfile.displayName) ? sharedProfile.displayName : null) ||
       (sharedProfile?.nickname && !isDeviceId(sharedProfile.nickname) ? sharedProfile.nickname : null) ||
       (storedContact?.displayName && !isDeviceId(storedContact.displayName) ? storedContact.displayName : null) ||
       (chatName && !isDeviceId(chatName) ? chatName : null) ||
       childOverlay?.alId ||
       storedContact?.alId ||
       (isGroup ? chatName : t('menschen.unknownLabel')));
  // 429 (Forgejo #20): Bleibt nach der ganzen Auflösungs-Kette nur die nackte
  // Geräte-ID übrig (kein Name, keine AL-ID), darf der Anruf-Screen sie NICHT als
  // Anrufer-Name zeigen — gleiche Notlösung wie der eingehende-Anruf-Banner: „Unbekannt".
  // Nur für das Anruf-Overlay; der Chat-Kopf behält seine eigene Anzeige.
  const callContactName =
    !isGroup && displayName === chatId ? t('call.unknownCaller') : displayName;
  const displayAvatar = accountDeleted ? '' : (sharedProfile?.avatarBase64 || chatAvatar);
  // 469: Online-Status (grüner Punkt + online/offline-Text) ist entfernt. Im
  // Chat-Kopf steht nur noch der vom Kontakt geteilte Status-Text, falls vorhanden.
  const presenceOrStatus = sharedProfile?.status?.trim() || '';

  // ── Sprachnachricht ─────────────────────────────────────────────────────────
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);

  // ── Kamera-Capture ──────────────────────────────────────────────────────────
  const [showCamera, setShowCamera] = useState(false);
  // The refusal when the camera does not open; stays until the next try (0.1.56).
  const [cameraError, setCameraError] = useState<string | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const openCamera = useCallback(async () => {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia(cameraConstraints('photo'));
      cameraStreamRef.current = stream;
      setShowCamera(true);
      // 571 sensors-Sonde: Kamera an (Foto im Chat).
      logDiag('sensors', 'camera on (photo)');
    } catch {
      setCameraError(t('chat.camera.openFailed'));
    }
  }, [t]);

  const closeCamera = useCallback(() => {
    const had = !!cameraStreamRef.current;
    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    setShowCamera(false);
    if (had) logDiag('sensors', 'camera off (photo)');
  }, []);

  const capturePhoto = useCallback(async (video: HTMLVideoElement) => {
    // Auf PHOTO_MAX_EDGE herunterrechnen, statt den Video-Frame in voller
    // Auflösung (bis 1920×1080) zu nehmen: das ist ein Vielfaches an Bytes für
    // Pixel, die auf keinem Bildschirm ankommen — sie reisen über die Leitung
    // und belegen auf BEIDEN Geräten Platz. Dieselbe Kante wie bei jedem anderen
    // Foto der App (Kreis, Tagebuch — `compressPhotoToDataUrl`); hier direkt am
    // Canvas, weil der Frame schon eins ist und ein Umweg über eine Datei nur
    // ein zweites Mal kodieren würde (`grabPhotoFrame`, shared with Kreis 5365).
    const canvas = grabPhotoFrame(video);
    if (!canvas) return;
    closeCamera();

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const base64 = dataUrl.split(',')[1];
    const sentAt = Date.now();
    const msgId = sentAt.toString();
    const ts = clockStamp(sentAt);

    const newMsg: Message = {
      id: msgId,
      text: t('chat.messageText.image'),
      sender: 'me',
      timestamp: ts,
      at: sentAt,
      status: 'sent',
      type: 'image',
      fileData: dataUrl,
      fileName: `foto_${msgId}.jpg`,
      fileMime: 'image/jpeg',
    };
    // Bytes in den Medien-Speicher, bevor die Nachricht in den Zustand geht:
    // aus dem Zustand heraus schreibt `saveHistory` sie sonst inline in den
    // localStorage — genau das, was die Trennung verhindern soll.
    const storedMsg = await externalizeMedia(newMsg, 'direct');
    appendOwnMessage(storedMsg); // 896: sofort persistent, nicht erst im Effekt
    onLastMessageRef.current?.(t('chat.messageText.image'));

    const sent = await sendP2PFile(base64, `foto_${msgId}.jpg`, 'image/jpeg', msgId, undefined, sentAt);
    setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, status: sent ? m.status : 'pending' } : m));
  }, [closeCamera, sendP2PFile, appendOwnMessage, t]);

  // Kamera-Cleanup beim Unmount
  useEffect(() => {
    return () => {
      cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // ── Anruf-State (via CallManager) ──────────────────────────────────────────
  const [callState, setCallState] = useState<CallState>('idle');
  // Steht gerade eine Vollbild-Sperre? `LockShield` um den Chat sagt es.
  const screenLocked = useContext(ShieldedContext);
  const [callType, setCallType] = useState<CallType>('audio');
  // 435b: true ab dem Tippen auf „Anrufen" bis der echte Anruf startet
  // (callState verlässt 'idle') oder es abgebrochen wird / scheitert. Trägt den
  // sofortigen ausgehenden Anruf-Bildschirm, solange die P2P-Verbindung noch steht.
  const [outgoingDialing, setOutgoingDialing] = useState(false);
  // Synchroner Spiegel von outgoingDialing für den Doppelklick-/Re-Entry-Schutz in
  // initiateCall — ein State-Read im useCallback wäre veraltet (nicht in den Deps).
  const outgoingDialingRef = useRef(false);
  // Outgoing: the callee's device confirmed it rings (or the fallback for older
  // callees passed). Until then the call window keeps the connecting screen
  // instead of „Es klingelt …" (call-ring-confirm.ts).
  const [peerRinging, setPeerRinging] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [cameraProblem, setCameraProblem] = useState<CameraProblem | null>(null);
  const [ownTrouble, setOwnTrouble] = useState<OwnCallTrouble | null>(null);
  // 5043: screen share in the 1:1 call — ours running, and the other side's screen.
  const [ownScreenStream, setOwnScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);

  // Stable refs für die Anruf-Anbindung — der Orchestrator wird EINMAL gebaut und
  // liest die jeweils aktuelle Prop über diese Refs (Props können je Render eine
  // neue Identität haben).
  const sendCallSignalRef = useRef(sendCallSignal);
  useEffect(() => { sendCallSignalRef.current = sendCallSignal; }, [sendCallSignal]);
  const connectCallRoomRef = useRef(connectCallRoom);
  useEffect(() => { connectCallRoomRef.current = connectCallRoom; }, [connectCallRoom]);
  const setActiveCallRoomsRef = useRef(setActiveCallRooms);
  useEffect(() => { setActiveCallRoomsRef.current = setActiveCallRooms; }, [setActiveCallRooms]);
  const setCallTalkingRef = useRef(setCallTalking);
  useEffect(() => { setCallTalkingRef.current = setCallTalking; }, [setCallTalking]);

  // Anruf-Orchestrator: kapselt den Multi-Device-Fan-out, bietet aber die gleiche
  // Oberfläche wie der frühere einzelne CallManager (FAST-PATH = ein Gerät).
  const callManagerRef = useRef<CallOrchestrator | null>(null);
  if (!callManagerRef.current) {
    callManagerRef.current = new CallOrchestrator({
      sendForRoom: (roomId, signal) => sendCallSignalRef.current(roomId, signal),
      connect: (roomId) => connectCallRoomRef.current(roomId),
      onRoomsChange: (rooms) => setActiveCallRoomsRef.current(rooms),
    });
  }
  const cm = callManagerRef.current;

  // 424n: true zwischen „ausgehenden Anruf-Push abgeschickt" und „Anruf
  // verbunden/beendet". Ist er beim Ende noch true, hat der Empfänger nie
  // angenommen → wir räumen dessen klingelnde Benachrichtigung per Push weg.
  const outgoingWakeRef = useRef(false);
  // 538o: Die beim Ausgangs-Anruf geweckten Ziel-Geräte (Multi-Device-Fan-out). Pro
  // Gerät der Person ging ein Weck-Push raus; legt der Anrufer vor dem Annehmen auf,
  // müssen ALLE diese klingelnden Geräte wieder weggeräumt werden, nicht nur das eine
  // bekannte. Fällt auf das bekannte Gerät zurück, wenn (noch) keine Ziele bekannt sind.
  const outgoingWokenTargetsRef = useRef<Array<{ deviceId: string; room: string }>>([]);

  // 440ae: Meta-Daten des laufenden Anrufs, um beim Ende einen Anruf-Verlaufs-
  // Eintrag zu protokollieren (Richtung, Start, ob jemals verbunden, Dauer).
  // Richtung wird beim Starten (ausgehend) bzw. beim Eintreffen des Offers
  // (eingehend) gesetzt; `wasActive`/`activeAt` beim Übergang nach 'active'.
  const callMetaRef = useRef<{
    direction: 'incoming' | 'outgoing';
    startedAt: number;
    activeAt: number;
    wasActive: boolean;
    // 3426p: outgoing only — the callee accepted (its 'accepted'/callaccept
    // signal or its answer arrived), even if the line never came up before the
    // hang-up.
    answered?: boolean;
  } | null>(null);

  // Arego-IDs fuer Glare-Resolution setzen
  useEffect(() => {
    const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
    if (identity) cm.setDeviceIds(identity.deviceId, chatId);
  }, [cm, chatId, roomId]);


  // CallManager Callbacks registrieren
  useEffect(() => {
    cm.onStateChange((state, type) => {
      setCallState(state === 'ended' ? 'idle' : state);
      setCallType(type);
      setCallTalkingRef.current?.(state === 'active');
      // 666k: „Angenommen — verbindet"-Hinweis nur während Wählen/Klingeln;
      // sobald der Anruf echt verbindet (oder endet), zurücksetzen.
      if (state !== 'ringing') setRemoteAcceptPending(false);
    });
    cm.onPeerRingingChange(setPeerRinging);
    // 3426aa: the in-call accept takes the same way as the server's callaccept
    // (666): „Angenommen — Verbindung wird hergestellt …", longer windows.
    cm.onRemoteAccepted((room) => {
      window.dispatchEvent(new CustomEvent('aregoland-call-accept-pending', { detail: { room } }));
    });
    cm.onStreamsChange((local, remote, problem, trouble) => {
      setLocalStream(local);
      setRemoteStream(remote);
      setCameraProblem(problem);
      setOwnTrouble(trouble);
    });
    cm.onScreenShareChange((ownScreen, remoteScreen) => {
      setOwnScreenStream(ownScreen);
      setRemoteScreenStream(remoteScreen);
    });
    // Anruf-Aufbau gescheitert: statt still zu verschwinden eine klare
    // Meldung zeigen. Fehlername in Klammern hilft bei der Diagnose.
    cm.onError((err, phase) => {
      const name = (err as { name?: string } | null)?.name ?? '';
      // Read through the global i18n so the effect stays bound to `[cm]`
      // and still speaks the language that is set when the error comes.
      const reason = i18n.t(
        name === 'NotAllowedError'
          ? 'chat.call.errMediaDenied'
          : name === 'NotReadableError'
            ? 'chat.call.errMediaBusy'
            : name === 'NotFoundError'
              ? 'chat.call.errMediaMissing'
              : phase === 'accept'
                ? 'chat.call.errAcceptFailed'
                : 'chat.call.errSetupFailed',
      );
      // Der Anruf-Aufbau ist eine eigene Handlung — die Absage gehört an ihren
      // Ort und bleibt dort stehen (0.1.56). `setCallError` ist stabil, der
      // Effekt bleibt darum an `[cm]` gebunden.
      setCallError(name ? `${reason} (${name})` : reason);
    });
    return () => { setCallTalkingRef.current?.(false); cm.destroy(); };
  }, [cm]);

  // 635 (Schicht 3): P2P-Status einer beliebigen Pair-Room. Für die aktive
  // Chat-Room kommt er aus der `p2pStatus`-Prop (heutiger Pfad), für die übrigen
  // Fan-out-Ziel-Rooms aus `getRoomP2PStatus`.
  const roomStatus = useCallback((rid: string): P2PStatus => {
    if (rid === roomId) return p2pStatus;
    return getRoomP2PStatus?.(rid) ?? 'disconnected';
  }, [roomId, p2pStatus, getRoomP2PStatus]);

  // 635 (Schicht 3): Wählt die Pair-Room, über die der Anruf JETZT starten kann —
  // verbunden UND geprüfte Signal-Linie. Das eingefrorene Haupt-Gerät (der Anker)
  // hat Vorrang (heutiges Verhalten, FAST-PATH), aber JEDES aufgelöste Geräte-Ziel
  // der Person zählt: ist das Haupt-Gerät tot, aber ein Geschwister-Gerät online,
  // startet der Anruf über dessen Room statt still hängenzubleiben (633i). Der
  // Orchestrator fächert ab Start ohnehin über alle Ziele auf (first-answer-wins).
  const pickReadyTargetRoom = useCallback((): string | null => {
    if (isGroup) return roomStatus(roomId) === 'connected' ? roomId : null;
    const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
    if (!identity) return null;
    // 1661: dieselbe Ziel-Menge wie das Klingeln und der Orchestrator — aus der
    // Zeile `call`. Sie hier getrennt aufzulösen hieße, dass drei Stellen über
    // dieselbe Frage abstimmen.
    const targets = deliveryTargetsFor("call", { fromDeviceId: identity.deviceId, anchors: [chatId] });
    let fallback: string | null = null;
    for (const tgt of targets) {
      // Anruf-Schnellstart: bereit, sobald Anruf-Signale ZUSTELLBAR sind —
      // geprüfte Signal-Session + call_relay-Notweg (WS) oder DataChannel.
      // Der Anrufer wartet damit NICHT mehr auf den vollen DataChannel-Aufbau
      // des (evtl. kalt startenden) Gegenüber-Geräts; das Offer wiederholt sich
      // alle 2 s über den Relay, bis die Gegenseite den Signaling-Room joint.
      // Ohne die Prop (ältere Einbettung) gilt das bisherige Kriterium.
      const ready = isCallPathReady
        ? isCallPathReady(tgt.roomId)
        : (roomStatus(tgt.roomId) === 'connected' && getCallChannelSecurity?.(tgt.roomId) === 'signal');
      if (ready) {
        if (tgt.isAnchor) return tgt.roomId; // bekanntes/Haupt-Gerät bevorzugt
        if (!fallback) fallback = tgt.roomId;
      }
    }
    return fallback;
  }, [isGroup, chatId, roomId, roomStatus, getCallChannelSecurity, isCallPathReady]);

  /**
   * 2958il (P64): every device this call would ring sits behind a refused pair
   * room — nothing gets across, the call can only end. It ends at once with
   * the same words as any unreached device (S2 „ein Nein kommt sofort"), never
   * naming why (4.60). Until then the relay ring went into the split room and
   * the caller saw „Es klingelt …" (ring-confirm fallback) for 30 s.
   */
  const allCallTargetsRefused = useCallback((): boolean => {
    if (isGroup || !isPairRefused) return false;
    const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
    if (!identity) return false;
    const targets = deliveryTargetsFor("call", { fromDeviceId: identity.deviceId, anchors: [chatId] });
    return targets.length > 0 && targets.every((tgt) => isPairRefused(tgt.roomId));
  }, [isGroup, chatId, isPairRefused, roomId]);

  const startCall = useCallback(async (type: CallType) => {
    setCallError(null);
    if (lockLine) {
      setCallError(t('chat.call.errLocked'));
      return;
    }
    // 635 (Schicht 3): Start sobald IRGENDEIN Ziel-Gerät der Person eine geprüfte
    // Linie hat — nicht nur das eine bekannte Haupt-Gerät. pickReadyTargetRoom
    // deckt den FAST-PATH (Haupt-Gerät online) wie den Geschwister-Fall ab.
    const readyRoom = pickReadyTargetRoom();
    if (!readyRoom) {
      // Kein Ziel verbunden → klares Feedback (am bekannten Haupt-Gerät orientiert).
      if (p2pStatus !== 'connected') {
        // 1337: Klares Feedback statt stummem Schlucken des Klicks.
        const msg =
          p2pStatus === 'error'
            ? (p2pError ?? t('chat.call.errNoLine'))
            : p2pStatus === 'disconnected'
              ? t('chat.call.errPeerOffline')
              : t('chat.call.errConnecting');
        setCallError(msg);
        return;
      }
      // 454cn — fail-closed für ALLE Konten: kein Anruf über die ungeprüfte
      // Erstkontakt-Leitung (ECDH). Steht die geprüfte sichere Linie (Signal) noch
      // nicht, lieber gar nicht anrufen — mit klarer Meldung statt stummem
      // Fehlschlag. Der harte Backstop sitzt zusätzlich im P2PManager
      // (sendCallSignal). Im Normalfall steht die Linie via 454k ab Sekunde 1.
      setCallError(t('call.security.childBlockedToast'));
      return;
    }
    // 440ae: ausgehenden Anruf vormerken — die genaue Richtung/Dauer wird beim
    // Anruf-Ende protokolliert.
    callMetaRef.current = { direction: 'outgoing', startedAt: Date.now(), activeAt: 0, wasActive: false };
    // Der Orchestrator fächert selbst über alle Geräte des Kontakts auf und sendet
    // pro Ziel-Room (sendForRoom im Konstruktor).
    await cm.startCall(type);
  }, [p2pStatus, p2pError, lockLine, cm, pickReadyTargetRoom, t, onStartGroupCall]);

  const acceptCall = useCallback(async () => {
    // 506: Nimmt dieses Gerät einen eingehenden Anruf an, den anderen eigenen
    // Geräten Bescheid geben → ihr paralleler Ring (Fan-out) endet sofort.
    if (cm.getState() === 'incoming') {
      const callerId = getPeerIdFromRoomId(cm.getPrimaryRoom() ?? '', ownIdentityForRoom(cm.getPrimaryRoom() ?? roomId)?.deviceId);
      if (callerId) notifyCallHandledElsewhere(callerId);
    }
    await cm.acceptCall();
  }, [cm, roomId]);

  // 426: Anruf direkt aus dem Toast/Banner annehmen. App.tsx feuert dieses Event,
  // wenn der Nutzer dort schon „Annehmen" getippt hat. Wir merken das vor und
  // nehmen an, sobald der eingehende Offer als 'incoming' verarbeitet ist — ohne
  // dass im Klingel-Screen ein zweites Mal getippt werden muss.
  // 739ac: room-genau + zeitlich begrenzt + SOFORT-Annahme, wenn der Anruf hier
  // schon 'incoming' läuft. Der offene Chat verarbeitet das Offer selbst (es gibt
  // dann kein App-Banner) — das native „Annehmen" von der Benachrichtigung kam an
  // diesem Screen bisher nie an, der Nutzer musste im Klingel-Screen ein zweites
  // Mal tippen. Die Vormerkung verfällt nach dem Anrufer-Warte-Deckel und gilt
  // nur für ihren Raum, damit sie keinen späteren fremden Anruf auto-annimmt.
  const autoAcceptRef = useRef<{ room: string | null; at: number } | null>(null);
  useEffect(() => {
    const onAutoAccept = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room ?? null;
      // Läuft der eingehende Anruf hier bereits (und passt der Raum, wenn bekannt):
      // sofort annehmen — der [callState]-Effekt unten feuert ohne State-Wechsel nicht.
      if (cm.getState() === 'incoming' && (!room || cm.getPrimaryRoom() === room)) {
        void acceptCall();
        return;
      }
      autoAcceptRef.current = { room, at: Date.now() };
    };
    // 955: Gegenstück — der Nutzer hat im Aufbau-Fenster aufgelegt. Die
    // Vormerkung bleibt sonst bis zu zwei Minuten scharf und nähme ein danach
    // eintreffendes Angebot automatisch an; läuft der Anruf hier schon, wird er
    // beendet. Ohne das telefoniert der Nutzer, obwohl er aufgelegt hat.
    const onCancel = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (!room) return;
      const armed = autoAcceptRef.current;
      if (armed && (!armed.room || armed.room === room)) autoAcceptRef.current = null;
      if (cm.getState() !== 'idle' && cm.getPrimaryRoom() === room) cm.hangup('Annehmen zurückgenommen');
    };
    window.addEventListener('aregoland-accept-incoming-call', onAutoAccept);
    window.addEventListener(CALL_CANCEL_EVENT, onCancel);
    return () => {
      window.removeEventListener('aregoland-accept-incoming-call', onAutoAccept);
      window.removeEventListener(CALL_CANCEL_EVENT, onCancel);
    };
  }, [cm, acceptCall]);
  useEffect(() => {
    const armed = autoAcceptRef.current;
    if (callState !== 'incoming' || !armed) return;
    if (Date.now() - armed.at > ringAcceptMaxMs()) { autoAcceptRef.current = null; return; }
    // Vormerkung für einen anderen Raum: stehen lassen — sie wartet auf ihren.
    if (armed.room && cm.getPrimaryRoom() !== armed.room) return;
    autoAcceptRef.current = null;
    void acceptCall();
  }, [callState, acceptCall, cm]);

  const hangup = useCallback((why?: string) => {
    cm.hangup(why ?? 'Auflegen gedrückt');
  }, [cm]);
  // 3461bn: the test mode hangs up a test call the same way (lib/testmode/app-bridge.ts).
  useEffect(() => {
    if (!TEST_APP) return;
    const onTestHangup = () => hangup('Testlauf legt auf');
    window.addEventListener(TEST_HANGUP_EVENT, onTestHangup);
    return () => window.removeEventListener(TEST_HANGUP_EVENT, onTestHangup);
  }, [hangup]);

  const rejectCall = useCallback(() => {
    // 506: Schwester-Geräte über das Ablehnen informieren → ihr Ring endet sofort.
    const callerId = getPeerIdFromRoomId(cm.getPrimaryRoom() ?? '', ownIdentityForRoom(cm.getPrimaryRoom() ?? roomId)?.deviceId);
    if (callerId) notifyCallHandledElsewhere(callerId);
    cm.reject();
    // 440an: Ablehnen zusätzlich per Server-Push an den Anrufer zustellen — der
    // P2P-Kanal liefert das hangup zwar normalerweise (Chat offen), aber der Push
    // schließt die Lücke, falls die Verbindung gerade nicht trägt: der Anrufer
    // verstummt sofort und sieht „Anruf abgelehnt", ohne „versuch nochmal"-Toast.
    if (!isGroup) {
      const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
      if (identity) {
        void sendCallRejectPush(identity.deviceId, getSigningKey(identity), chatId, roomId, identity.publicKeyJwk);
      }
    }
  }, [cm, isGroup, chatId, roomId]);

  // 506: Hat ein anderes eigenes Gerät den eingehenden Anruf bereits behandelt,
  // beendet dieses Gerät seinen Ring (nur wenn es genau für diesen Anrufer klingelt).
  useEffect(() => {
    const onHandledElsewhere = (e: Event) => {
      const callerDeviceId = (e as CustomEvent<CallHandledElsewhereDetail>).detail?.callerDeviceId;
      if (!callerDeviceId || cm.getState() !== 'incoming') return;
      const myCaller = getPeerIdFromRoomId(cm.getPrimaryRoom() ?? '', ownIdentityForRoom(cm.getPrimaryRoom() ?? roomId)?.deviceId);
      if (myCaller && myCaller === callerDeviceId) cm.reject();
    };
    window.addEventListener(CALL_HANDLED_ELSEWHERE_EVENT, onHandledElsewhere);
    return () => window.removeEventListener(CALL_HANDLED_ELSEWHERE_EVENT, onHandledElsewhere);
  }, [cm, roomId]);

  // 454cn — Keine sichtbare Verschlüsselungs-/Verifikations-Anzeige mehr (Chat
  // UND Anruf, alle Konten). Die geprüfte Signal-Linie ist durch die ID-Bindung
  // (454r/454af/454ax) und das fail-closed-Senden ohnehin Pflicht, ein Status
  // wäre nur Online-Status-artiges Rauschen (Aras 454cm). Die Sicherheits-Logik
  // (getCallChannelSecurity) lebt weiter unter der Haube im P2PManager
  // (fail-closed), wird hier aber nicht mehr für eine Anzeige gelesen.

  // ── Call-Recording ──────────────────────────────────────────────────────────
  // Recording-Signale gehen an den GEWINNER des Anrufs (das Gerät, mit dem das
  // Gespräch läuft) — fällt zurück auf die bekannte Chat-Room, falls noch kein
  // Anruf steht.
  const sendRecordSignal = useCallback(
    (signal: CallSignal) => sendCallSignalRef.current(cm.getPrimaryRoom() ?? roomId, signal),
    [cm, roomId],
  );
  const [recordingState, recordingActions] = useCallRecording(
    sendRecordSignal, callType, localStream, remoteStream, chatName, chatId,
  );
  const recordingResults = useCallRecordingResults(chatId);

  // Klingelton beim eingehenden Anruf nur, wenn keine Ruhezeit ihn stummt.
  // (Gruppen-Calls: kein 1:1-Ruhe-Kontext → Ton an.)
  // 955: Und gar nicht, wenn für diesen Raum schon ein Annehmen vorgemerkt ist —
  // dann klingelt nichts mehr, der Nutzer hat längst zugesagt und wartet nur auf
  // die Leitung. Der Klingel-Zustand wird dabei bloß durchlaufen; ein Ton dort
  // wäre der zweite Anlauf desselben Anrufs.
  const autoAcceptPending =
    autoAcceptRef.current !== null &&
    (!autoAcceptRef.current.room || autoAcceptRef.current.room === roomId);
  const callSoundEnabled = autoAcceptPending
    ? false
    : isGroup
    ? true
    : (() => { const m = getEffectiveDndForSender(chatId); return m === null || m === 'normal'; })();

  // 440ae: Beendeten Anruf als Verlaufs-Zeile in den Chat + ins Anruf-Log
  // schreiben. Aus Sicht dieses Geräts: ausgehend (egal ob angenommen), bei
  // eingehend → „eingehend" wenn verbunden, sonst „verpasst". Dauer nur bei
  // tatsächlichem Gespräch. Gruppen haben (noch) keine 1:1-Anrufe → kein Log.
  const logEndedCall = useCallback(() => {
    const meta = callMetaRef.current;
    callMetaRef.current = null;
    if (!meta || isGroup) {
      callRecordingsInRow(chatId, '');
      return;
    }
    const direction: CallDirection =
      meta.direction === 'outgoing' ? 'outgoing' : meta.wasActive ? 'incoming' : 'missed';
    // 2958kl: Brach die Leitung vor dem Ende ab (Auflegen der Gegenseite kam
    // nie an, die Reconnect-Frist beendete), endete das Gespräch beim Abbruch.
    const lostAt = callManagerRef.current?.getLastMediaLostAt() ?? null;
    const endedAt = lostAt !== null && lostAt >= meta.activeAt ? lostAt : Date.now();
    const durationSeconds = meta.wasActive
      ? Math.max(0, Math.round((endedAt - meta.activeAt) / 1000))
      : meta.answered ? 0 : null;
    const ts = meta.startedAt || Date.now();
    const callMsg = buildCallChatMessage({ callType, direction, durationSeconds, timestamp: ts });
    callRecordingsInRow(chatId, callMsg.id);
    appendOwnMessage(callMsg); // 896: sofort persistent, nicht erst im Effekt
    saveCallLogEntry({
      id: callMsg.id,
      contactId: chatId,
      contactName: chatName,
      callType,
      direction,
      timestamp: ts,
      durationSeconds,
    });
    window.dispatchEvent(new CustomEvent('aregoland-call-logged'));
  }, [isGroup, callType, chatId, chatName, chatAvatar, appendOwnMessage]);

  // Aufnahme aufräumen wenn Anruf endet
  const prevCallStateRef = useRef(callState);
  // 955: Zuletzt gemeldeter Anruf-Bildschirm-Zustand (Raum + steht/steht nicht).
  // Über den Raum, nicht nur über den Zustandswechsel: Wechselt der Chat, während
  // hier schon ein Anruf läuft, gäbe es keinen Zustandswechsel — die App-Ebene
  // bekäme nie ihre Übergabe und ihr Aufbau-Fenster bliebe über dem Chat stehen.
  const reportedCallScreenRef = useRef<{ roomId: string; active: boolean } | null>(null);
  useEffect(() => {
    const prev = prevCallStateRef.current;
    // 440ae: Beim Eintreffen eines eingehenden Anrufs (Übergang nach 'incoming')
    // die Meta-Daten frisch als „eingehend" setzen — überschreibt auch eine
    // vorherige ausgehende Vormerkung (Glare: wir wurden zum Angerufenen).
    if (callState === 'incoming' && prev !== 'incoming') {
      callMetaRef.current = { direction: 'incoming', startedAt: Date.now(), activeAt: 0, wasActive: false };
    }
    // 440am: Sobald der Anruf-Screen (CallOverlay) erscheint, der nativen Hülle
    // melden — bei einem über dem Sperrbildschirm angenommenen Anruf entfernt sie
    // damit ihre „Verbindung wird aufgebaut"-Abdeckung, sodass Ton/Bild sichtbar
    // werden. Auf entsperrtem Gerät/im Browser ein No-Op.
    // 669: Anruf-Typ mitgeben — bei Video hält der Anruf-Vordergrunddienst nur
    // dann auch die Kamera, wenn er ihren FGS-Typ deklariert; ohne ihn entzieht
    // Android beim Minimieren die Kamera und der Video-Anruf bricht ab.
    if (prev === 'idle' && callState !== 'idle') {
      nativeNotifyCallScreenVisible(callType === 'video');
    }
    // 955: Der App-Ebene melden, ob hier gerade ein Anruf-Bildschirm steht. Sie
    // hält bis dahin ihr Aufbau-Fenster („Verbindung wird hergestellt …") über
    // dem Chat — ohne diese Meldung blitzte zwischen Annehmen und Anruf kurz der
    // Chat auf. Beide Richtungen melden: „steht jetzt" löst ab, „steht nicht
    // mehr" verhindert ein hängendes Fenster, wenn der Anruf gar nicht zustande
    // kommt.
    // 955: „Steht" heißt VERBUNDEN oder im Aufbau — NICHT 'incoming'. Der
    // Klingel-Zustand wird beim Auto-Annehmen nur durchlaufen (`handleOffer`
    // setzt ihn, bevor die Leitung überhaupt fertig ist), und er zeigt einen
    // Klingel-Bildschirm mit zweitem „Annehmen"-Knopf. Löste die App-Ebene dort
    // schon ab, sähe der Nutzer nach dem Annehmen genau das, was 955 beseitigen
    // soll. Der Raum gehört in den Vergleich: Wechselt der Chat, während hier ein
    // Anruf läuft, gäbe es sonst keine Meldung und das Aufbau-Fenster bliebe stehen.
    const active = callState === 'connecting' || callState === 'active';
    const callRoom = cm.getPrimaryRoom() ?? roomId;
    const reported = reportedCallScreenRef.current;
    if (reported?.active !== active || reported?.roomId !== callRoom) {
      reportedCallScreenRef.current = { roomId: callRoom, active };
      window.dispatchEvent(new CustomEvent(CALL_SCREEN_VISIBLE_EVENT, {
        detail: { roomId: callRoom, active },
      }));
    }
    // Verbunden → Gesprächsdauer ab hier zählen.
    if (callState === 'connecting' && callMetaRef.current?.direction === 'outgoing') callMetaRef.current.answered = true;
    if (callState === 'active' && prev !== 'active' && callMetaRef.current && !callMetaRef.current.wasActive) {
      callMetaRef.current.activeAt = Date.now();
      callMetaRef.current.wasActive = true;
    }
    if (prev !== 'idle' && callState === 'idle') {
      recordingActions.cleanup();
      logEndedCall();
      // 440am: Anruf vorbei → der nativen Hülle melden. Lief er über dem
      // Sperrbildschirm (ohne Entsperren angenommen), sperrt sie das Gerät jetzt
      // wieder. No-Op auf entsperrtem Gerät/im Browser.
      nativeNotifyCallEnded();
      // 424n: Anruf vorbei. War es ein ausgehender Anruf, den der Empfänger nie
      // angenommen hat (outgoingWakeRef noch gesetzt), die bei ihm noch klingelnde
      // Benachrichtigung per Push wegräumen.
      if (outgoingWakeRef.current) {
        outgoingWakeRef.current = false;
        if (!isGroup) {
          const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
          if (identity) {
            // 538o: Abbruch-Push an ALLE geweckten Geräte (Fan-out), nicht nur das bekannte.
            const key = getSigningKey(identity);
            const targets = outgoingWokenTargetsRef.current.length
              ? outgoingWokenTargetsRef.current
              : [{ deviceId: chatId, room: roomId }];
            for (const t of targets) {
              void sendCallCancelPush(identity.deviceId, key, t.deviceId, t.room, identity.publicKeyJwk);
            }
            outgoingWokenTargetsRef.current = [];
          }
        }
      }
    }
    // 'active' = Empfänger hat angenommen → keine Rücknahme mehr nötig.
    if (callState === 'active') { outgoingWakeRef.current = false; outgoingWokenTargetsRef.current = []; }
    prevCallStateRef.current = callState;
  });

  // 6821: the chat closed before the call's end was drawn (a declined call and
  // straight back, or a chat left mid-call, which `cm.destroy()` hangs up): no
  // render sees 'idle' any more, so the effect above never told the shell. Its
  // ongoing-call service („Anruf läuft") then stayed, and the 'p2p' source left
  // behind kept a later group call from ending it.
  useEffect(() => () => {
    if (prevCallStateRef.current === 'idle') return;
    prevCallStateRef.current = 'idle';
    nativeNotifyCallEnded();
  }, []);

  // 669: Kamera-FGS-Typ nachreichen, sobald der lokale VIDEO-Stream steht. Deckt
  // den allerersten Video-Anruf ab: dort kommt die Kamera-Erlaubnis erst mit dem
  // getUserMedia-Dialog — der Vordergrunddienst startete davor zwangsläufig
  // mic-only (Kamera-Typ ohne Erlaubnis wäre ab Android 14 ein harter Fehler).
  // Die native Seite wertet den laufenden Dienst dann auf; ist der Kamera-Typ
  // schon gesetzt, ist der Aufruf ein No-Op.
  // 4386: the same for the microphone — on Android 14+ the service does not
  // start without RECORD_AUDIO, which the first call only gets with the
  // getUserMedia dialog (#193); once the local audio stands it starts here.
  useEffect(() => {
    if (callState === 'idle' || !localStream) return;
    if (callType === 'video' && localStream.getVideoTracks().length) {
      nativeNotifyCallScreenVisible(true);
    } else if (localStream.getAudioTracks().length) {
      nativeNotifyCallScreenVisible(false);
    }
  }, [callState, callType, localStream]);

  // Call-Signal Handler registrieren.
  // WICHTIG (440ah): Dieser Effekt darf während eines laufenden Anrufs NICHT
  // ab- und neu registrieren. `recordingActions` wird vom useCallRecording-Hook
  // bei jeder Änderung von callType/localStream/remoteStream/chatName neu erzeugt
  // — alles Dinge, die sich MITTEN im Anruf ändern (Stream kommt an, Name löst
  // spät auf). Stünde `recordingActions` in der Dep-Liste, würde der Handler in
  // genau dieser Lücke kurz abgemeldet — und der eingehende ANSWER bzw. eine
  // ICE-Kandidaten fielen durch (App-Fallback kennt nur offer/ice/hangup). Genau
  // das ist der 440c-Fehler, nur von der ChatScreen-Seite. Darum hält ein Ref den
  // jeweils aktuellen recordingActions, und der Effekt hängt nur an stabilen
  // Werten (roomId, die memoisierten Register-Callbacks, der stabile CallManager).
  const recordingActionsRef = useRef(recordingActions);
  useEffect(() => { recordingActionsRef.current = recordingActions; }, [recordingActions]);
  useEffect(() => {
    const handler = (signalRoomId: string, signal: CallSignal) => {
      // Recording-Signale an den Hook weiterleiten (über Ref → kein Re-Subscribe).
      // Sie kommen über die Gewinner-Room; der Hook braucht die Room nicht.
      if (['record-request', 'record-accept', 'record-reject', 'record-stop'].includes(signal.action)) {
        recordingActionsRef.current.handleRecordingSignal(signal.action);
        return;
      }
      // 3483: the callee declined on the line — the same as the server's push
      // (440an below): „Anruf abgelehnt“, not a ringing that just stops.
      if (isDeclineOfRinging(signal, cm.getState())) {
        window.dispatchEvent(new CustomEvent('aregoland-call-rejected-by-peer', { detail: { room: roomId } }));
      }
      void cm.handleSignal(signalRoomId, signal);
    };
    registerCallSignalHandler(handler);
    return () => unregisterCallSignalHandler();
  }, [roomId, registerCallSignalHandler, unregisterCallSignalHandler, cm]);

  // Auto-Start Anruf (aus Kontakt-Detail oder MenschenScreen).
  // 1337: P2P-Verbindung kann bei frisch geöffnetem Chat noch nicht stehen.
  // Vor dem Toast bis zu 5s auf 'connected' warten — der nächste useEffect
  // springt an sobald p2pStatus sich ändert.
  const pendingCallTypeRef = useRef<CallType | null>(null);
  const pendingCallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Anruf-Schnellstart: Kurz-Poll während der Wähl-Phase. Das Session-Frühladen
  // und der WS-Join der gewärmten Ziel-Rooms sind schnelle, aber stille Vorgänge
  // (kein 'connected'-Ereignis — der DataChannel steht ja bewusst noch nicht).
  // Der Poll prüft darum eng getaktet, ob der Relay-Pfad sendbar ist, und startet
  // den vorgemerkten Anruf. Läuft NUR solange ein Anruf vorgemerkt ist.
  const pendingCallPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 635 (Schicht 1): tryFlushPendingCall ist später definiert; initiateCall pokt es
  // über diesen Ref, nachdem die server-aufgelösten Verwalter-Geräte gewärmt sind
  // (falls eines davon schon verbunden ist und kein neues 'connected' mehr feuert).
  const tryFlushPendingCallRef = useRef<(() => void) | null>(null);

  // 666k: Zeitpunkt des ERSTEN callaccept-Signals des Angerufenen. Jedes weitere
  // Signal verlängert den Wähl-Timer erneut (der Angerufene wiederholt es,
  // solange seine Leitung noch aufbaut), gedeckelt auf ringAcceptMaxMs()
  // ab dem ersten Signal (Pendant zum Warte-Deckel im CallManager) — fremde/
  // wiederholte Signale strecken die Wähl-Phase also nicht endlos.
  const acceptFirstSignalAtRef = useRef<number | null>(null);
  // 666k: Anrufer-Feedback „Angenommen — Verbindung wird hergestellt": der
  // Angerufene HAT angenommen, seine Leitung baut noch auf. Ohne dieses Signal
  // hört der Anrufer nur Klingeln und legt auf, bevor die Aufwach-Kette des
  // gesperrten/geschlossenen Geräts durch ist.
  const [remoteAcceptPending, setRemoteAcceptPending] = useState(false);

  const clearPendingCall = useCallback(() => {
    pendingCallTypeRef.current = null;
    acceptFirstSignalAtRef.current = null;
    setRemoteAcceptPending(false);
    if (pendingCallTimerRef.current) {
      clearTimeout(pendingCallTimerRef.current);
      pendingCallTimerRef.current = null;
    }
    if (pendingCallPollRef.current) {
      clearInterval(pendingCallPollRef.current);
      pendingCallPollRef.current = null;
    }
  }, []);

  // 435b: Ausgehenden Wähl-Zustand beenden. cancelWake=true räumt zusätzlich die
  // beim Empfänger schon klingelnde Wach-Benachrichtigung weg (Anrufer bricht ab,
  // bevor der Empfänger angenommen hat) — sonst klingelt ein geschlossenes Gerät
  // endlos. Greift, solange noch kein echter Anruf läuft (callState === 'idle').
  const endOutgoingDialing = useCallback((cancelWake: boolean) => {
    clearPendingCall();
    outgoingDialingRef.current = false;
    setOutgoingDialing(false);
    if (cancelWake && outgoingWakeRef.current) {
      outgoingWakeRef.current = false;
      if (!isGroup) {
        const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
        if (identity) {
          // 538o: Abbruch-Push an ALLE geweckten Geräte (Fan-out), nicht nur das bekannte.
          const key = getSigningKey(identity);
          const targets = outgoingWokenTargetsRef.current.length
            ? outgoingWokenTargetsRef.current
            : [{ deviceId: chatId, room: roomId }];
          for (const t of targets) {
            void sendCallCancelPush(identity.deviceId, key, t.deviceId, t.room, identity.publicKeyJwk);
          }
          outgoingWokenTargetsRef.current = [];
        }
      }
    }
  }, [clearPendingCall, isGroup, chatId, roomId]);

  /**
   * 1966z/1966ad: Der Grund, warum ein 1:1-Anruf nicht zustande kommen KANN —
   * der Empfang ist bekannt ausgefallen (das Hintergrund-Stück kam nicht, seine
   * Einrichtung warf, oder der Riegel ist nach der Frist noch zu), die gemeinsame
   * Leitung geht also nie auf. `null` im gewöhnlichen ersten Augenblick nach dem
   * Start: dort geht die Leitung gleich auf, und der Anruf wartet wie bisher.
   * Gefragt wird beim Tippen und bei jedem Warte-Schritt; der Text ist der des
   * Hinweises (A22), nicht „Gegenseite nicht erreicht".
   *
   * 1902r: Derselbe Fall, wenn ein ANDERES Fenster dieses Geräts die Leitung
   * hält (`lineDownReasonKeys`). Gemessen: das zurückgetretene Fenster weckte
   * die Gegenseite für einen Anruf, der nie kommen konnte, und sagte nach 20 s
   * „versuch es gleich noch einmal" — kein Versuch hilft, nur „Hier verwenden".
   * Weil die Frage VOR dem Wecken steht, weckt es jetzt niemanden.
   */
  const listenDownReason = useCallback((): string | null => {
    const keys = lineDownReasonKeys();
    return keys ? t(keys.desc) : null;
  }, [t]);

  // Nutzer löst einen Anruf aus (84a): Empfänger per Anruf-Push wecken (auch bei
  // geschlossener/gesperrter App), dann den P2P-Offer starten — bzw. vormerken,
  // bis die Verbindung steht. Der woken Empfänger reconnectet, der vorgemerkte
  // Offer geht dann automatisch raus (Effekt unten). Wecken läuft best-effort.
  const initiateCall = useCallback((type: CallType, opts?: { anyway?: boolean }) => {
    // 3934: every way out before the ring says so in the call trail — a call
    // that never rang was otherwise silent (the test's „kein Anruf-Push“).
    const held = (why: string) => logCallDiag('Anruf nicht gestartet', why);
    if (lockLine) {
      held('Leitung gesperrt');
      setCallError(t('chat.call.errLocked'));
      return;
    }
    // 3547: a call is a notification use — without the permission the next
    // incoming call never rings (Android shows no call notification at all).
    askNotificationPermissionOnUse();
    // Gruppen-Chat: der Anruf ist ein Mesh-Gruppen-Call (11.12) — App-Ebene
    // übernimmt (Klingeln + Call-Raum), hier läuft kein 1:1-Orchestrator an.
    if (isGroup && onStartGroupCall) {
      setCallError(onStartGroupCall(type, setCallError));
      return;
    }
    // 1827: the contact's absence runs — nothing rings yet; the dialog asks
    // (write, ask for a call back, call anyway, cancel). Every way into a call
    // runs through here (header, Menschen row, contact details).
    if (!isGroup && !opts?.anyway) {
      const away = isAbsentToday(chatId);
      if (away) {
        held('Abwesenheit fragt');
        setAbsenceCall({ type, shown: away });
        return;
      }
      // 5335: not in my own contacts — the call there rings only for
      // contacts, so ask before anything rings. Judged from my own data only
      // (card 4.60: no question to the network or the other side), with the
      // receiving gate's own notion: a proven further device of a contact is
      // that contact; a linked child or my guardian counts as a contact too
      // (isCallContact). A failed read keeps today's way (it rings).
      if (!isCallContact(chatId, ownIdentityForRoom(roomId)?.deviceId)) {
        held('kein Kontakt fragt');
        setNoContactCall(type);
        return;
      }
    }
    // 1966z/1966ad: Ist der Empfang bekannt ausgefallen, sofort mit dem Grund des
    // Hinweises scheitern — beim Tippen hier, beim Warten in `tryFlushPendingCall`
    // (dieselbe Frage, `listenDownReason`). Der Gruppen-Chat bekommt seinen Grund
    // aus dem Gruppen-Anruf der App-Ebene, der Einstieg über
    // 'aregoland-start-call' (Menschen, Kontakt-Details) läuft hier zusammen.
    const latchReason = listenDownReason();
    if (latchReason) {
      held(`Empfang aus: ${latchReason}`);
      setCallError(latchReason);
      return;
    }
    // 2958il (P64): known before ringing — wake nobody, say the plain words.
    if (allCallTargetsRefused()) {
      held('alle Ziele lehnen ab');
      setCallError(t('chat.call.errUnreachable'));
      return;
    }
    // Doppelklick-/Re-Entry-Schutz: läuft schon ein Wähl-Vorgang (outgoingDialing)
    // oder ein echter Anruf (callState ≠ 'idle'), den zweiten Auslöser verwerfen.
    // Der Orchestrator sperrt zwar den echten Doppel-Start (call-orchestrator.ts:107),
    // aber ohne diesen Schutz liefen die UI-Nebenwirkungen (Weck-Push-Fan-out,
    // Pending-Timer) doppelt. Ref statt State, weil im useCallback synchron gelesen.
    if (outgoingDialingRef.current || prevCallStateRef.current !== 'idle') {
      held(outgoingDialingRef.current ? 'wählt schon' : `Anruf läuft schon (${prevCallStateRef.current})`);
      return;
    }
    // 435b: Sofort sichtbares Feedback — ausgehender Anruf-Bildschirm noch bevor
    // P2P steht. Wird gelöscht, sobald der echte Anruf startet (callState-Effekt)
    // oder abgebrochen wird / der Timeout greift.
    outgoingDialingRef.current = true;
    setCallType(type);
    setOutgoingDialing(true);
    if (!isGroup) {
      const identity = ownIdentityForRoom(roomId); // 3301 (H4e): the identity of this conversation
      if (!identity) held('keine eigene Identität zum Raum — kein Weck-Push');
      if (identity) {
        const signingKey = getSigningKey(identity);
        // 538o: Den Weck-Push an ALLE Geräte der Person fan-outen, nicht nur an das
        // eine bekannte (Aras' Bug „nur ein Gerät klingelt / Handy weckt nicht").
        //
        // 1661 (Schritt B): Ziele UND Weck-Kanal kommen aus der Zeile `call`
        // statt aus zwei Aufrufen von Hand. `anchor-fanout` ist dieselbe
        // Auflösung wie das bisherige `resolveCallTargets` (ohne geteilte Liste
        // genau das bekannte Gerät, kein Verhaltenswechsel), und `call-push`
        // sagt: NUR der native Anruf-Push, kein gewöhnlicher Weckruf daneben —
        // das ist der gemessene Unterschied zum Gruppen-Klingeln.
        const waker = { deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, signingKey };
        // 448ab: callType (audio/video) mitgeben → native Anruf-Benachrichtigung
        // des geschlossenen Empfänger-Geräts zeigt „Eingehender Videoanruf".
        const how = deliveryWakeFor("call");
        // Der Zuschnitt kommt aus der TÜR und ist nicht hier nachgebaut: der
        // Raum trägt die Sende-Marke, und ein von Hand geschriebenes
        // `{ deviceId, roomId: string }` würde sie verlieren (Schritt E).
        const ring = (tgt: Pick<DeliveryTarget, "deviceId" | "roomId">) => {
          if (how) sendDeliveryWake(waker, tgt, how, { callType: type });
        };
        const targets = deliveryTargetsFor("call", { fromDeviceId: identity.deviceId, anchors: [chatId] });
        if (!how || targets.length === 0) held(!how ? 'Zeile call weckt nicht' : 'kein Ziel-Gerät zum Wecken');
        for (const tgt of targets) {
          ring(tgt);
          // 635 (Schicht 3): Pair-Room JEDES Ziel-Geräts sofort wärmen (lazy mesh),
          // nicht erst beim startCall. So kann ein lebendes Geschwister-Gerät schon
          // verbinden, WÄHREND das eingefrorene Haupt-Gerät tot bleibt — sein
          // 'connected'-Ereignis löst dann tryFlushPendingCall → startCall aus.
          connectCallRoom(tgt.roomId);
        }
        outgoingWokenTargetsRef.current = targets.map((t) => ({ deviceId: t.deviceId, room: t.roomId }));
        // 424n: Merken, dass wir den Empfänger geweckt haben. Legt der Anrufer
        // auf, BEVOR der Empfänger annimmt, müssen wir dessen klingelnde
        // Benachrichtigung wieder wegräumen (sonst klingelt ein geschlossenes
        // Gerät endlos). Wird gelöscht, sobald der Anruf 'active' wird.
        outgoingWakeRef.current = true;
        // 635 (Schicht 1): Für eine berechtigte Kind↔Verwalter-Beziehung beim Server
        // die LEBENDEN Geräte des Verbunds auflösen (Presence) und ebenfalls
        // wecken+wärmen. Heilt #25 ohne Neu-Koppeln: ist der eingefrorene Kontakt
        // tot, aber ein lebendes Verwalter-Gerät erreichbar, kommt der Anruf trotzdem
        // an. Async + best-effort — der Override fließt über die Zeile `call` in
        // pickReadyTargetRoom/Orchestrator ein, sobald aufgelöst. Bei normalen
        // Kontakten liefert der Server 403 → kein Override, kein Verhaltenswechsel.
        // 3359: darum fragt nur, wer Verwalter, verknüpftes Kind oder schon
        // bekannter Verbund ist — sonst stand vor jedem Anruf ein 403 in der Diagnose.
        const familyIds = new Set<string>(getVerwalter());
        try { for (const child of loadLinkedChildren()) if (child.childId) familyIds.add(child.childId); } catch { /* kein Kinder-Cache */ }
        if (mayHaveGuardianTargets(chatId, familyIds)) void resolveGuardianTargets(identity.deviceId, signingKey, chatId, identity.publicKeyJwk)
          .then((extra) => {
            if (!extra.length) return;
            const known = new Set(outgoingWokenTargetsRef.current.map((t) => t.deviceId));
            const expanded = deliveryTargetsFor("call", { fromDeviceId: identity.deviceId, anchors: [chatId] });
            for (const tgt of expanded) {
              if (known.has(tgt.deviceId)) continue;
              ring(tgt);
              connectCallRoom(tgt.roomId);
            }
            outgoingWokenTargetsRef.current = expanded.map((t) => ({ deviceId: t.deviceId, room: t.roomId }));
            // Ist die Verbindung zu einem neu aufgelösten Gerät inzwischen geprüft,
            // startet der vorgemerkte Anruf darüber (sonst greift das 'connected'-
            // Ereignis des wärmenden Mesh).
            tryFlushPendingCallRef.current?.();
          });
      }
    }
    // 538: Sofort starten NUR wenn Verbindung UND geprüfte Signal-Linie stehen.
    // Steht die Verbindung, aber die Signal-Linie ist noch nicht konvergiert
    // (getCallChannelSecurity !== 'signal'), NICHT direkt startCall rufen — das
    // würde sofort den „Sichere Leitung steht noch nicht"-Toast werfen und der
    // Klick wäre verloren. Stattdessen vormerken: tryFlushPendingCall startet den
    // Anruf automatisch, sobald die Signal-Konvergenz das 'connected'-Ereignis
    // re-emittiert. Im Normalfall (454k: Signal ab Sekunde 1) ist das hier sofort.
    if (pickReadyTargetRoom()) {
      startCall(type);
      return;
    }
    // Noch nicht verbunden / Signal noch nicht konvergiert: Empfänger wird geweckt;
    // Anruf vormerken, bis P2P + Signal-Linie stehen. Längeres Fenster als bei
    // reiner Online-Verbindung — eine kalt gestartete App braucht für Push →
    // Aufwachen → Reconnect ein paar Sekunden.
    pendingCallTypeRef.current = type;
    // Anruf-Schnellstart: eng getaktet prüfen, ob der Relay-Pfad der gewärmten
    // Ziel-Rooms sendbar ist (Session-Frühladen + WS-Join sind still — s. Ref).
    if (pendingCallPollRef.current) clearInterval(pendingCallPollRef.current);
    pendingCallPollRef.current = setInterval(() => tryFlushPendingCallRef.current?.(), 300);
    if (pendingCallTimerRef.current) clearTimeout(pendingCallTimerRef.current);
    pendingCallTimerRef.current = setTimeout(() => {
      if (pendingCallTypeRef.current) {
        setCallError(listenDownReason() ?? t('chat.call.errUnreachable'));
        // 435b: Wähl-Bildschirm schließen und die Wach-Benachrichtigung beim
        // nie-erreichten Empfänger wegräumen.
        endOutgoingDialing(true);
      }
    }, 20_000);
  }, [lockLine, isGroup, chatId, startCall, endOutgoingDialing, connectCallRoom, pickReadyTargetRoom, listenDownReason, allCallTargetsRefused, t, roomId]);

  useEffect(() => {
    const handler = (e: Event) => {
      const type = (e as CustomEvent).detail?.type as CallType;
      if (!type) return;
      initiateCall(type);
    };
    window.addEventListener('aregoland-start-call', handler);
    // 2943 (K LOW 10): say that this chat listens now. App holds a call that
    // was asked for before this screen stood (Menschen, contact details) and
    // hands it over on this signal — instead of guessing 300 ms.
    window.dispatchEvent(new CustomEvent('aregoland-chat-call-ready', { detail: { chatId } }));
    return () => {
      window.removeEventListener('aregoland-start-call', handler);
      // 4082: App hands a call straight to the chat that still listens.
      window.dispatchEvent(new CustomEvent('aregoland-chat-call-gone', { detail: { chatId } }));
    };
  }, [initiateCall, chatId]);

  // 440an: Der Angerufene hat ABGELEHNT (Server-Relay, P2P-unabhängig zugestellt
  // über use-p2p-handlers). Den ausgehenden Wähl-/Klingel-Zustand sofort beenden:
  // Wähl-Bildschirm schließen + den 20s-Pending-Timer löschen (unterdrückt den
  // „versuch nochmal"-Toast) + einen ggf. schon laufenden Klingel-Anruf beenden.
  // Klare Rückmeldung statt stummem Verschwinden: „Anruf abgelehnt".
  useEffect(() => {
    const onPeerRejected = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (!room || room !== roomId) return;
      endOutgoingDialing(false);
      const s = cm.getState();
      if (s === 'ringing' || s === 'connecting') cm.hangup('Ablehnung der Gegenseite');
      // Die Gegenseite hat abgelehnt — ein Ereignis von dort, kein Ergebnis
      // der eigenen Handlung. Es gehört trotzdem an DIESEN Chat, weil er offen
      // vor dem Nutzer steht: die Zeile bleibt stehen, statt zu verschwinden.
      setCallError(t('chat.call.errRejected'));
    };
    window.addEventListener('aregoland-call-rejected-by-peer', onPeerRejected);
    return () => window.removeEventListener('aregoland-call-rejected-by-peer', onPeerRejected);
  }, [roomId, endOutgoingDialing, cm, t]);

  // 666: Der Angerufene hat ANGENOMMEN, seine Leitung steht aber noch nicht
  // (Annehmen am gesperrten Gerät — die aufgetaute WebView braucht für Reconnect
  // + Signal-Konvergenz mehrere Sekunden, oft mehr als das Klingelfenster noch
  // hergibt). Server-Signal callaccept (P2P-unabhängig, use-p2p-handlers):
  // beide Warte-Fristen des Anrufers EINMAL verlängern, damit die Offer-
  // Wiederholung die Aufwach-Kette überlebt: (a) den 20-s-„Empfänger konnte
  // nicht erreicht werden"-Timer der Wähl-Phase (der Anruf ist ja erreichbar,
  // er braucht nur länger), (b) das 30-s-Klingelfenster des laufenden Anrufs.
  useEffect(() => {
    const onPeerAcceptPending = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (!room) return;
      // Der Accept kommt vom Pair-Room ANRUFER↔angenommenes Gerät — beim
      // Mehrgeräte-Fan-out ist das nicht zwingend die Haupt-Room dieses Chats.
      const isOurs = room === roomId
        || outgoingWokenTargetsRef.current.some((t) => t.room === room);
      if (!isOurs) return;
      logCallDiag('Angenommen-Signal vom Angerufenen — warte auf seine Leitung', `room=${shortId(room)}`);
      setRemoteAcceptPending(true);
      // 3426aa: accepted is answered — a hang-up from here logs a time, not „Keine Antwort".
      if (callMetaRef.current?.direction === 'outgoing') callMetaRef.current.answered = true;
      // 666k: Wähl-Timer bei JEDEM Signal neu aufziehen (der Angerufene
      // wiederholt es, solange seine Leitung aufbaut), gedeckelt ab dem ersten
      // Signal — Pendant zum Klingelfenster-Deckel im CallManager.
      if (pendingCallTypeRef.current && pendingCallTimerRef.current) {
        const now = Date.now();
        if (acceptFirstSignalAtRef.current === null) acceptFirstSignalAtRef.current = now;
        if (now - acceptFirstSignalAtRef.current <= ringAcceptMaxMs()) {
          clearTimeout(pendingCallTimerRef.current);
          pendingCallTimerRef.current = setTimeout(() => {
            if (pendingCallTypeRef.current) {
              setCallError(listenDownReason() ?? t('chat.call.errUnreachable'));
              endOutgoingDialing(true);
            }
          }, 30_000);
        }
      }
      cm.noteRemoteAcceptPending(room);
    };
    window.addEventListener('aregoland-call-accept-pending', onPeerAcceptPending);
    return () => window.removeEventListener('aregoland-call-accept-pending', onPeerAcceptPending);
  }, [roomId, endOutgoingDialing, cm, listenDownReason, t]);

  // 538: Vorgemerkten Anruf starten, sobald Verbindung UND geprüfte Signal-Linie
  // stehen. Beide Bedingungen müssen erfüllt sein — sonst würde startCall sofort
  // den „Sichere Leitung steht noch nicht"-Toast werfen und über clearPendingCall
  // die Vormerkung löschen, sodass die spätere Signal-Konvergenz keinen Retry mehr
  // auslöst (der Nutzer hängt fest). Wir warten daher, bis getCallChannelSecurity
  // === 'signal' ist; der 20s-Timer in initiateCall fängt den Fall ab, dass die
  // Leitung nie zustande kommt.
  const tryFlushPendingCall = useCallback(() => {
    if (!pendingCallTypeRef.current) return;
    // 1966ad: Stellt sich der Empfang WÄHREND des Wartens als ausgefallen heraus,
    // endet der Anruf in diesem Augenblick mit dem Grund des Hinweises — statt
    // bis zum Ablauf der Frist „Sichere Verbindung wird erstellt …" zu zeigen und
    // dann die Gegenseite zu beschuldigen. Die 300-ms-Abfrage der Warte-Phase
    // ruft hier herein, darum kommt der Grund spätestens so viel später.
    const latchReason = listenDownReason();
    if (latchReason) {
      setCallError(latchReason);
      endOutgoingDialing(true);
      return;
    }
    // 2958il (P64): the no came while waiting (the warmed rooms' join, or the
    // block itself) — end now instead of after the 20-s window.
    if (allCallTargetsRefused()) {
      setCallError(t('chat.call.errUnreachable'));
      endOutgoingDialing(true);
      return;
    }
    // 635 (Schicht 3): Starten, sobald IRGENDEINE Ziel-Room verbunden + Signal ist
    // (pickReadyTargetRoom), nicht nur die eine eingefrorene Haupt-Room.
    if (pickReadyTargetRoom()) {
      const type = pendingCallTypeRef.current;
      clearPendingCall();
      startCall(type);
    }
  }, [startCall, clearPendingCall, endOutgoingDialing, pickReadyTargetRoom, listenDownReason, allCallTargetsRefused, t]);
  useEffect(() => { tryFlushPendingCallRef.current = tryFlushPendingCall; }, [tryFlushPendingCall]);

  // Erste Verbindung / p2pStatus-Wechsel.
  useEffect(() => { tryFlushPendingCall(); }, [tryFlushPendingCall]);

  // 538: Signal-Konvergenz (ECDH→Signal) re-emittiert 'connected' OHNE den
  // p2pStatus-String zu ändern — der Effekt oben feuert dann nicht erneut. Dieses
  // Fenster-Ereignis (use-p2p-handlers) deckt genau diesen Fall ab.
  // 635 (Schicht 3): KEIN Room-Filter mehr. Ein vorgemerkter Anruf startet, sobald
  // IRGENDEINE aufgelöste Ziel-Room verbindet (Geschwister-Gerät der Person), nicht
  // nur die eingefrorene Haupt-Room. tryFlushPendingCall prüft via
  // pickReadyTargetRoom selbst, ob die verbindende Room ein gültiges Anruf-Ziel ist.
  useEffect(() => {
    const onConnected = () => { tryFlushPendingCall(); };
    window.addEventListener('aregoland-p2p-connected', onConnected);
    return () => window.removeEventListener('aregoland-p2p-connected', onConnected);
  }, [tryFlushPendingCall]);

  // Beim Unmount oder Chat-Wechsel Pending-Anruf verwerfen. 538: ChatScreen wird
  // ohne `key` gerendert (App.tsx) — die Instanz wird beim Chat-Wechsel
  // wiederverwendet, nicht neu gemountet. Darum auch den ausgehenden Wähl-Zustand
  // (`outgoingDialing`) zurücksetzen, sonst bliebe das Dialing-Overlay mit dem
  // FALSCHEN (neuen) Kontakt hängen, ohne dass Pending/Timer es je schließen.
  useEffect(() => () => { clearPendingCall(); outgoingDialingRef.current = false; setOutgoingDialing(false); }, [clearPendingCall, chatId]);

  // 435b: Sobald der echte Anruf läuft (CallManager verlässt 'idle'), den
  // vorgelagerten Wähl-Bildschirm ablösen — das CallOverlay zeigt ab jetzt den
  // echten Zustand ('ringing' → 'connecting' → 'active').
  useEffect(() => {
    if (callState !== 'idle') { outgoingDialingRef.current = false; setOutgoingDialing(false); }
  }, [callState]);

  // Stable ref für onLastMessage
  const onLastMessageRef = useRef(onLastMessage);
  useEffect(() => { onLastMessageRef.current = onLastMessage; }, [onLastMessage]);

  // ── Message-Handler bei App.tsx registrieren ───────────────────────────────
  // Wenn eine P2P-Nachricht ankommt während dieser Chat offen ist,
  // ruft App.tsx diesen Handler auf statt in localStorage zu schreiben.
  useEffect(() => {
    const handler = (msg: StoredMessage) => {
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        // 3522bz: in its place by the sender's send time within one sender's burst.
        return insertReceived(prev, msg);
      });
      // 7097: an older message that comes late keeps the newer one's preview.
      if (!isOlderInHistory(roomId, msg.id)) onLastMessageRef.current?.(messagePreview(msg));
    };
    registerMessageHandler(handler);
    return () => unregisterMessageHandler();
  }, [roomId, registerMessageHandler, unregisterMessageHandler]);

  // Status-Updates: wenn pending → delivered (Nachricht wurde nachträglich zugestellt)
  useEffect(() => {
    const handler = (msgId: string, newStatus: StoredMessage['status']) => {
      setMessages((prev) => prev.map((m) =>
        m.id === msgId ? { ...m, status: newStatus } : m
      ));
    };
    registerStatusHandler(handler);
    return () => unregisterStatusHandler();
  }, [roomId, registerStatusHandler, unregisterStatusHandler]);

  // Edit-Signal vom Peer: Nachricht im lokalen State aktualisieren
  useEffect(() => {
    const handler = (msgId: string, newText: string) => {
      // 7137: with the stored moment of the correction — this state is written
      // back, and without it the Nest and my other devices keep the old text.
      const editedAt = loadHistory(roomId).find((m) => m.id === msgId)?.editedAt ?? Date.now();
      setMessages((prev) => prev.map((m) =>
        m.id === msgId ? { ...m, text: newText, isEdited: true, editedAt } : m
      ));
    };
    registerEditHandler(handler);
    return () => unregisterEditHandler();
  }, [roomId, registerEditHandler, unregisterEditHandler]);

  // Delete-Signal vom Peer: Nachricht aus lokalem State entfernen
  useEffect(() => {
    const handler = (msgId: string) => {
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
    };
    registerDeleteHandler(handler);
    return () => unregisterDeleteHandler();
  }, [roomId, registerDeleteHandler, unregisterDeleteHandler]);

  // Chat-Clear-Signal vom Peer: kompletten lokalen State leeren
  useEffect(() => {
    const handler = () => {
      // 7137: what came after the clear stays.
      const here = new Set(loadHistory(resolveCanonicalRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId)).map((m) => m.id));
      setMessages((all) => all.filter((m) => here.has(m.id)));
      // Ereignis von der Gegenseite, kein Ergebnis einer eigenen Handlung —
      // das darf ein Toast bleiben (0.1.20). Ein Ziel braucht er nicht: der
      // betroffene Verlauf steht bereits offen vor dem Nutzer. Gerufen wird der
      // Baustein direkt; die frühere Prop-Durchreichung übersetzte „warning" in
      // die Gefahr-Rolle und war damit ein zweiter Weg mit anderer Bedeutung.
      showAppToast({ text: t('chat.clearedByPeer'), type: 'info' });
    };
    registerClearHandler(handler);
    return () => unregisterClearHandler();
  }, [roomId, registerClearHandler, unregisterClearHandler, t]);

  // Verlauf bei jeder Änderung persistieren — 1:1 UND Gruppe, darum
  // `isPersistableRoom` und nicht `isPairRoom`: dieser Effekt ist der EINZIGE
  // Punkt, an dem SELBST gesendete Nachrichten in den Speicher gehen. Am
  // Pair-Room-Gate ist jede gesendete Gruppen-Nachricht nach dem Neuladen weg.
  useEffect(() => {
    if (isPersistableRoom(roomId)) saveHistory(roomId, messages);
  }, [messages, roomId]);

  // 506 Phase 4c: ein gespiegelter Eintrag eines Schwestergeräts landet im lokalen
  // Verlauf (chat-mirror-sync) und feuert 'aregoland-chat-history-changed'. Ist der
  // betroffene Chat gerade offen, fehlende Einträge live aus dem Verlauf in den
  // State mischen (Entdopplung über die msgId).
  //
  // 1649: `isPersistableRoom` und nicht `isPairRoom` — dieselbe Verwechslung wie
  // beim Persist-Effekt darüber. Am Pair-Room-Riegel sah ein offener KREIS nichts
  // von dem, was gerade auf dem anderen eigenen Gerät geschrieben wurde; es lag
  // im Speicher und erschien erst beim nächsten Öffnen.
  //
  // Die GEGENRICHTUNG (eigene Nachricht an die eigenen Geräte schicken) steht
  // nicht mehr hier: sie hängt seit 1649 am Speicher-Punkt selbst
  // (`chats.ts` → `setHistoryMirror`), damit sie kein Schreiber mehr vergessen
  // kann. Der frühere Effekt brauchte dafür zwei Merker (`seededRoom`,
  // `mirroredIds`) gegen das Zurück-Echoen; der Speicher-Punkt vergleicht
  // stattdessen mit dem, was schon dasteht — ein hereingespiegelter Eintrag ist
  // beim Zurückschreiben längst gespeichert und kann darum nicht zurücklaufen.
  useEffect(() => {
    if (!isPersistableRoom(roomId)) return;
    const canonical = resolveCanonicalRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId);
    const onHistoryChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ roomId?: string; removed?: string[] }>).detail;
      if (detail?.roomId !== canonical && detail?.roomId !== roomId) return;
      const stored = loadHistory(canonical);
      // 7137: what another own device deleted goes here too, and its correction shows.
      const removed = new Set(detail?.removed ?? []);
      setMessages((all) => {
        const prev = all.some((m) => removed.has(m.id)) ? all.filter((m) => !removed.has(m.id)) : all;
        const have = new Map(prev.map((m) => [m.id, m]));
        if (!stored.some((m) => !have.has(m.id) || (m.editedAt ?? 0) > (have.get(m.id)!.editedAt ?? 0))) return prev;
        // Die REIHENFOLGE aus dem Speicher übernehmen, nicht nur hinten anhängen.
        // Eine Chat-Nachricht trägt bloß die Uhrzeit („14:32"), kein Datum — die
        // Reihenfolge IST die Zeitangabe. Der Spiegel hängt zwar immer hinten an
        // (da war „anhängen" gleichbedeutend), die Rückholung (901) setzt aber
        // einen ganzen ALTEN Block VOR das Vorhandene; angehängt stünde der
        // zurückgeholte Verlauf unter den neueren Nachrichten. Was nur im State
        // steht (gerade gesendet, noch nicht geschrieben), bleibt hinten — das
        // ist ohnehin das Jüngste.
        const storedIds = new Set(stored.map((m) => m.id));
        return [...stored, ...prev.filter((m) => !storedIds.has(m.id))];
      });
    };
    window.addEventListener("aregoland-chat-history-changed", onHistoryChanged);
    return () => window.removeEventListener("aregoland-chat-history-changed", onHistoryChanged);
  }, [roomId]);

  // Beim Öffnen sofort unten an der neuesten Nachricht stehen (instant, kein
  // sichtbares Durchscrollen des Verlaufs) — erst danach sanft nachscrollen.
  // 3891: the history arrives async and images/videos/fonts grow the list after
  // that scroll — the chat then opened short of the bottom. So the first moments
  // after opening scroll instantly (a long smooth scroll is cut short by a
  // late layout shift), and while the person has not scrolled away themselves,
  // every later height change keeps the view at the bottom.
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const openedAtRef = useRef(Date.now());
  const stickToBottomRef = useRef(true);
  const programmaticScrollUntilRef = useRef(0);
  /** 4220u: the person scrolled up away from the newest message — the jump button shows. */
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  useEffect(() => {
    openedAtRef.current = Date.now();
    stickToBottomRef.current = true;
    setAwayFromLatest(false);
  }, [roomId]);
  const shownMessageIds = useMemo(() => new Set(messages.map((m) => m.id)), [messages]);
  // 4433e (0.1.118): a long chat draws its newest messages, older ones as the person scrolls up.
  const tail = useTailWindow(messages, roomId, scrollAreaRef);
  // 7205: one Tab stop for all bubbles, the arrows go between them (call lines and pills have no menu).
  const messageStop = useMessageStop(
    useMemo(
      () => tail.shown
        .filter((m) => m.type !== 'call' && !(m.callbackRequest && !isGroup) && !(m.type === 'task_discussion_marker' && m.relatedTaskId))
        .map((m) => m.id),
      [tail.shown, isGroup],
    ),
    scrollAreaRef,
  );
  const recordingsOfThisCall = useMemo(() => recordingResults.filter((r) => r.callId === null), [recordingResults]);
  const recordingsWithoutRow = useMemo(
    () => (recordingResults.length ? recordingResults.filter((r) => r.callId !== null && !messages.some((m) => m.id === r.callId)) : recordingResults),
    [recordingResults, messages],
  );
  // 6261 (4.124): a day bar before the first shown message of each local day —
  // „Heute", „Gestern", older days as their date. `today` is live, so the words
  // move on at midnight while the chat stays open. A message without a moment
  // (old entries) and one that draws nothing open no bar. Each message sits in
  // a Fragment keyed by its id, so a bar appearing above it never remounts it.
  const today = useToday();
  const withDayBars = (shown: Message[], draw: (msg: Message) => ReactNode): ReactNode[] => {
    const drawn = shown
      .map((msg) => ({ msg, el: draw(msg) }))
      .filter((x) => x.el !== null && x.el !== undefined && x.el !== false);
    const bars = dayBarCuts(drawn.map((x) => messageDayKey(x.msg)));
    const words = { today: t('chat.today'), yesterday: t('chat.yesterday') };
    return drawn.map(({ msg, el }, i) => {
      const day = bars[i];
      return (
        <Fragment key={msg.id}>
          {day !== null && (
            <div className="flex justify-center my-4" data-day-bar={day}>
              {/* deckend, nicht /80 — siehe Anruf-Pille: eine Hintergrund-Vorlage darf
                  nicht durchscheinen, sonst stimmt der Auto-Kontrast nicht mehr. */}
              <span className="bg-surface border border-line text-fg-muted text-xs px-3 py-1 rounded-full shadow-sm">{chatDayLabel(day, today, words)}</span>
            </div>
          )}
          {el}
        </Fragment>
      );
    });
  };
  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const area = scrollAreaRef.current;
    stickToBottomRef.current = true;
    setAwayFromLatest(false);
    if (behavior === "smooth" && area) {
      // A jump of more than two screens is no follow-up but a landing — instant.
      const distance = area.scrollHeight - area.scrollTop - area.clientHeight;
      if (distance > area.clientHeight * 2) behavior = "auto";
    }
    if (behavior === "auto" && area) {
      area.scrollTop = area.scrollHeight;
      return;
    }
    programmaticScrollUntilRef.current = Date.now() + 800;
    messagesEndRef.current?.scrollIntoView({ behavior });
  };
  useEffect(() => {
    scrollToBottom(Date.now() - openedAtRef.current < 1500 ? "auto" : "smooth");
  }, [messages, replyTo, editingMessageId]);
  useEffect(() => {
    const area = scrollAreaRef.current;
    if (!area) return;
    const follow = () => {
      if (stickToBottomRef.current) area.scrollTop = area.scrollHeight;
    };
    // 4220u (Aras: the chat often opened somewhere above the newest message):
    // ANY scroll event could end the following — also the ones the browser
    // fires itself while pictures above load (scroll anchoring, a late layout
    // shift that lands between our scroll and the next resize). One such
    // event at the wrong moment read as „the person scrolled up", and the
    // chat stayed where it was. Now only a scroll right after the person's
    // own input (wheel, touch, keys, the scrollbar) decides it.
    let intentUntil = 0;
    const intent = () => { intentUntil = Date.now() + 1000; };
    const onScroll = () => {
      // Our own smooth scroll passes through „not at the bottom" — that is no
      // decision of the person to read further up.
      if (Date.now() < programmaticScrollUntilRef.current) return;
      const atBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 48;
      if (atBottom) { stickToBottomRef.current = true; setAwayFromLatest(false); return; }
      if (Date.now() > intentUntil) { follow(); return; }
      stickToBottomRef.current = false;
      setAwayFromLatest(area.scrollHeight - area.scrollTop - area.clientHeight > area.clientHeight / 2);
    };
    const intentEvents = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const ev of intentEvents) area.addEventListener(ev, intent, { passive: true });
    const resize = new ResizeObserver(follow);
    resize.observe(area);
    const observeChildren = () => {
      for (const child of Array.from(area.children)) resize.observe(child);
    };
    observeChildren();
    const mutation = new MutationObserver(observeChildren);
    mutation.observe(area, { childList: true });
    // load does not bubble — caught on the way down (images, video posters).
    area.addEventListener("load", follow, true);
    area.addEventListener("loadedmetadata", follow, true);
    area.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
      area.removeEventListener("load", follow, true);
      area.removeEventListener("loadedmetadata", follow, true);
      area.removeEventListener("scroll", onScroll);
      for (const ev of intentEvents) area.removeEventListener(ev, intent);
    };
  }, []);

  // 1021s: DeepLink-Scroll — wenn von der Menschen-Suche aus eine Nachricht angetippt wurde
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const consumedDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deepLinkMessageId || consumedDeepLinkRef.current === deepLinkMessageId) return;
    let highlightTimeout: ReturnType<typeof setTimeout> | null = null;
    const tryScroll = () => {
      // 4433e: a message above the drawn part is drawn first; the retry below finds it.
      if (tail.reveal(deepLinkMessageId)) return false;
      const el = document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(deepLinkMessageId)}"]`);
      if (!el) return false;
      stickToBottomRef.current = false;
      // 4220u: our own jump — the scroll it makes is no reason to follow the bottom.
      programmaticScrollUntilRef.current = Date.now() + 1500;
      setAwayFromLatest(true);
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMsgId(deepLinkMessageId);
      highlightTimeout = setTimeout(() => setHighlightedMsgId(null), 1800);
      consumedDeepLinkRef.current = deepLinkMessageId;
      onDeepLinkConsumed?.();
      return true;
    };
    if (tryScroll()) return () => { if (highlightTimeout) clearTimeout(highlightTimeout); };
    // History wird async geladen — kurz warten und nochmal probieren
    const retry = setTimeout(tryScroll, 250);
    return () => {
      clearTimeout(retry);
      if (highlightTimeout) clearTimeout(highlightTimeout);
    };
    // 4433e: `tail.hiddenCount` — after a reveal the window grew, and this runs again with the message drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkMessageId, messages.length, tail.hiddenCount]);

  /** 3384 — from „Markierte Nachrichten" back to the message, with the same highlight as a deep link. */
  const jumpToMessage = (id: string) => {
    // 4433e: a marked message above the drawn part is drawn first, then reached.
    const drawnFirst = tail.reveal(id);
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`);
      if (!el) return;
      stickToBottomRef.current = false;
      // 4220u: our own jump — the scroll it makes is no reason to follow the bottom.
      programmaticScrollUntilRef.current = Date.now() + 1500;
      setAwayFromLatest(true);
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMsgId(id);
      setTimeout(() => setHighlightedMsgId((h) => (h === id ? null : h)), 1800);
    }, drawnFirst ? 150 : 50);
  };
  /** A marked message as one line: its text, or what it is. */
  const markedLine = (m: StoredMessage): string => {
    const kind = reportKindOf(m);
    if (kind === 'text') return m.text;
    const word = t(`chat.report.kind.${kind}`);
    return m.text && kind !== 'voice' ? `${word} · ${m.text}` : word;
  };

  // ── Senden ─────────────────────────────────────────────────────────────────

  const handleSendMessage = async () => {
    if (!inputText.trim()) return;

    // Der Text ist ab hier übernommen (er wird gleich lokal gespeichert, und um
    // die Zustellung kümmert sich die Outbox) — also den Entwurf JETZT
    // abschließen, vor dem ersten `await`. Sonst schriebe ein Verlassen des
    // Chats mitten im Senden den bereits gesendeten Text wieder als Entwurf
    // zurück. Die laufende Funktion arbeitet mit `inputText` weiter: der
    // React-Wert wechselt erst beim nächsten Render.
    clearInputDraft();
    clearEditingDraft();
    // 3412: the first message sent is the moment to ask for the notification
    // permission (the answer would otherwise come unannounced).
    askNotificationPermissionOnUse();

    if (editingMessageId) {
      // 7137: stored at once, and on to the own devices and the Nest.
      const editedAt = correctChatMessage(roomId, editingMessageId, inputText)?.editedAt ?? Date.now();
      setMessages((prev) => prev.map((msg) =>
        msg.id === editingMessageId ? { ...msg, text: inputText, isEdited: true, editedAt } : msg
      ));
      // Edit-Signal an Peer senden
      sendP2PEdit(editingMessageId, inputText);
    } else {
      const sentAt = Date.now();
      const newMessage: Message = {
        id: sentAt.toString(),
        text: inputText,
        sender: "me",
        timestamp: clockStamp(sentAt),
        at: sentAt,
        status: "sent",
        type: "text",
        // In a circle the quoted message's author is its member, not the circle's name.
        replyTo: replyTo ? { id: replyTo.id, text: replyTo.text, sender: replyTo.sender === "me" ? REPLY_OWN_LABEL : (replyTo.senderLabel || chatName) } : undefined,
      };
      appendOwnMessage(newMessage); // 896: sofort persistent, nicht erst im Effekt
      onLastMessageRef.current?.(inputText);

      // 3382y: the quote travels with the text — the receiver shows it too.
      const result = await sendP2PMessage(inputText, newMessage.id, sentAt, replyTo ? replyForWire(replyTo) : undefined);
      // 802 (4.77): kein optimistisches 'delivered' mehr — send()==true beweist keine
      // Zustellung. Nur bei Warten auf 'pending' setzen; auf 'delivered' schaltet erst
      // die Empfangs-Quittung (onDeliveryAck → registerStatusHandler unten).
      if (result === 'pending') {
        setMessages((prev) => prev.map((m) =>
          m.id === newMessage.id ? { ...m, status: 'pending' } : m
        ));
      }
    }
    setReplyTo(null);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSendMessage(); }
  };

  const insertEmoji = (emoji: any) => {
    const native = emoji.native as string;
    const ta = textareaRef.current;
    if (!ta) { setInputText((prev) => prev + native); return; }
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    setInputText(inputText.slice(0, start) + native + inputText.slice(end));
    requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = start + native.length; ta.focus(); });
  };

  // Click-Outside schließt Emoji-Picker
  useEffect(() => {
    if (!showEmojiPicker) return;
    const handler = (e: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showEmojiPicker]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    // 3522: several pictures (or files) in one go — each becomes its own
    // message, in the order picked, exactly as if picked one after another.
    const picked = Array.from(e.target.files ?? []);
    if (picked.length === 0) return;
    e.target.value = ''; // reset für erneute Auswahl
    await sendPickedFiles(picked);
  };

  // 4317: the one send path for picked files — the file input, the phone
  // gallery, „Aus der Wolke" and files handed over from „An wen senden?".
  const sendPickedFiles = async (picked: File[]) => {
    if (picked.length === 0) return;
    const pickedIn = roomId;
    const sends: Promise<void>[] = [];
    // One time per message and a distinct id even when they are made in the
    // same millisecond — the id is the send time (`msgId = sentAt`).
    let lastAt = 0;
    for (const one of picked) {
      // The send goes to the chat that is open when it is called. Left (or
      // switched) while the earlier ones were prepared: the rest is not made —
      // nothing shows here that did not go, and nothing goes to another chat.
      if (shownRoomRef.current !== pickedIn) break;
      // 2067: an empty MIME from the Android picker is resolved from the
      // extension — otherwise a video travels as a bare file and the recipient
      // gets no player.
      // 3405: the picked file goes out as it is — a camera's GPS position,
      // capture time and device go out with it unless they are taken out here.
      let file: File;
      try {
        file = await stripMediaMetadata(withPickedFileMime(one));
      } catch {
        showAppToast({ text: t('spaces.fileReadFailed'), type: 'danger' });
        continue;
      }

      // 879: KEINE Größen-Grenze — auch nicht mehr die unausgesprochene.
      //
      // Bis hierher gab es keine Zahl, aber sehr wohl eine Grenze: die Datei wurde
      // mit `readAsDataURL` KOMPLETT als eine Base64-Zeichenkette gelesen, und die
      // lag danach mehrfach da (Nachricht, Medien-Speicher, Wiederhol-Queue je
      // Ziel-Gerät). Eine JS-Zeichenkette fasst rund 512 MB — darüber starb der
      // Tab, ohne dass irgendwo eine Grenze stand.
      //
      // Jetzt wandert die Datei als Blob weiter: der Medien-Speicher legt sie roh
      // ab, der Sende-Pfad liest sie stückweise (`Blob.slice`) und der Empfänger
      // legt die Stücke sofort auf die Platte. Bricht die Leitung ab, wird beim
      // nächsten Anlauf dort weitergemacht — torrent-artig. Einzige Schranke ist
      // der Platz auf der Platte.
      const isImage = file.type.startsWith('image/');
      const sentAt = Math.max(Date.now(), lastAt + 1);
      lastAt = sentAt;
      const msgId = sentAt.toString();

      const newMsg: Message = {
        id: msgId,
        text: file.name,
        sender: 'me',
        timestamp: clockStamp(sentAt),
        at: sentAt,
        status: 'sent',
        type: isImage ? 'image' : 'file',
        fileBlob: file,
        fileName: file.name,
        fileMime: file.type,
      };
      const storedMsg = await externalizeMedia(newMsg, 'direct');
      // 3522cd: left while THIS one was prepared (its metadata, its storage —
      // seconds for a big picture): it is not made either. Checked only at the
      // loop's top, it went out and never showed — P99 on the Galaxy: j and k
      // of five reached B and stood nowhere in A's chat. What shows is what goes.
      if (shownRoomRef.current !== pickedIn) {
        if (storedMsg.mediaId) void deleteChatMedia([storedMsg.mediaId]).catch(() => {});
        break;
      }
      appendOwnMessage(storedMsg); // 896: sofort persistent, nicht erst im Effekt
      onLastMessageRef.current?.(isImage ? i18n.t('chat.messageText.image') : file.name);

      // Gestückelt über P2P senden. `mediaId` reicht der Wiederhol-Queue als
      // Verweis — die Bytes liegen schon im Medien-Speicher und werden nicht je
      // Ziel-Gerät ein weiteres Mal abgelegt.
      // 3522: started right away and not awaited here — the next picture does
      // not wait for this one's bytes, and the send has read its chat already.
      sends.push(sendP2PFile(file, file.name, file.type, msgId, storedMsg.mediaId, sentAt).then((sent) => {
        setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, status: sent ? m.status : 'pending' } : m));
      }));
    }
    await Promise.all(sends);
  };

  // 4317: files picked for THIS chat in „An wen senden?" (a Wolke file, a
  // phone-gallery tile, a share from another app) — taken once and sent the
  // normal way. Runs when the chat opens and when a hand-over arrives while
  // it is already open.
  const sendPickedRef = useRef(sendPickedFiles);
  sendPickedRef.current = sendPickedFiles;
  useEffect(() => {
    const take = () => {
      const files = takeHandedOffFiles(chatId);
      if (files.length > 0) void sendPickedRef.current(files);
    };
    take();
    window.addEventListener(CHAT_HANDOFF_EVENT, take);
    return () => window.removeEventListener(CHAT_HANDOFF_EVENT, take);
  }, [chatId]);

  // ── Sprachnachricht aufnehmen ───────────────────────────────────────────────

  const startRecording = useCallback(async () => {
    try {
      // 5438: rate wish — Linux WebKitGTK records nothing from a rate-0 microphone.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS });
      recordingStreamRef.current = stream;
      recordingChunksRef.current = [];

      const mimeType = voiceRecorderMime();

      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      const fileOf = recordedFile(recorder);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordingChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        // Stream stoppen
        recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
        recordingStreamRef.current = null;

        const blob = await fileOf(recordingChunksRef.current, mimeType);
        if (blob.size < 1000) return; // zu kurz, verwerfen

        // Base64 konvertieren
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = reader.result as string;
          const base64 = dataUrl.split(',')[1];
          const sentAt = Date.now();
          const msgId = sentAt.toString();
          const ts = clockStamp(sentAt);

          const newMsg: Message = {
            id: msgId, text: VOICE_STORED_TEXT, sender: 'me', timestamp: ts, at: sentAt,
            status: 'sent', type: 'audio',
            fileData: dataUrl, fileName: 'voice.webm', fileMime: mimeType,
          };
          const storedMsg = await externalizeMedia(newMsg, 'direct');
          appendOwnMessage(storedMsg); // 896: sofort persistent, nicht erst im Effekt
          onLastMessageRef.current?.(i18n.t('chat.messageText.voice'));

          const sent = await sendP2PFile(base64, 'voice.webm', mimeType, msgId, undefined, sentAt);
          setMessages((prev) => prev.map((m) => m.id === msgId ? { ...m, status: sent ? m.status : 'pending' } : m));
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(100); // 100ms timeslice für regelmäßige Daten
      setIsRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    } catch (err) {
      console.error('[Voice] Mikrofon nicht verfügbar:', err);
    }
  }, [sendP2PFile, appendOwnMessage]);

  const stopRecording = useCallback(() => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    setRecordingSeconds(0);
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
  }, []);

  const cancelRecording = useCallback(() => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    setIsRecording(false);
    setRecordingSeconds(0);
    // Recorder stoppen ohne ondataavailable auszulösen
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.ondataavailable = null;
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    recordingStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordingStreamRef.current = null;
    mediaRecorderRef.current = null;
    recordingChunksRef.current = [];
  }, []);

  /** 7205: what comes next is typing. On a touch screen the keyboard stays down until one taps the field (0.1.8). */
  const toTextField = () => { if (!window.matchMedia('(pointer: coarse)').matches) textareaRef.current?.focus(); };
  const handleReply = (msg: Message) => { setReplyTo(msg); clearEditingDraft(); toTextField(); };
  const handleEdit = (msg: Message) => { setEditingMessageId(msg.id); setInputText(msg.text); setReplyTo(null); toTextField(); };
  // 7137: out of the stored history at once (the effect above never writes an
  // empty list, so a chat's only message came back), and on every own device.
  const handleDeleteMessage = (msgId: string) => {
    messageStop.beforeRemove(msgId);
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
    deleteChatMessages(roomId, [msgId]);
  };
  const handleDeleteForBoth = (msgId: string) => {
    handleDeleteMessage(msgId);
    sendP2PDelete(msgId);
  };

  // ── 1827: absence and „Um Rückruf bitten" ──────────────────────────────────
  // The contact's absence as it shows today; the line on top can be hidden for
  // the day. Requests to call back are open until a call line closes them.
  const { shown: contactAbsence, today: absenceToday } = useContactAbsence(isGroup ? null : chatId);
  const [absenceLineHidden, setAbsenceLineHidden] = useState(() => !isGroup && isAbsenceLineHiddenToday(chatId));
  useEffect(() => {
    setAbsenceLineHidden(!isGroup && isAbsenceLineHiddenToday(chatId, absenceToday));
  }, [isGroup, chatId, absenceToday]);
  // 4476it: with a deleted account nothing is open and nobody is asked any more.
  const nobodyCalls = isGroup || accountDeleted;
  const openCallback = useMemo(() => (nobodyCalls ? { mine: null, theirs: null } : openCallbacks(messages, chatId)), [nobodyCalls, chatId, messages]);
  const unansweredCallId = useMemo(() => (nobodyCalls ? null : unansweredLastCallId(messages)), [nobodyCalls, messages]);

  /** A request to call back — a Sendung of the row `message` with its marker. */
  const sendCallbackRequest = async () => {
    if (isGroup || openCallback.mine) return;
    const sentAt = Date.now();
    const text = t('absence.callbackMine');
    const request: Message = {
      id: sentAt.toString(),
      text,
      sender: 'me',
      timestamp: clockStamp(sentAt),
      at: sentAt,
      status: 'sent',
      type: 'text',
      callbackRequest: true,
    };
    appendOwnMessage(request);
    onLastMessageRef.current?.(t('absence.callbackWaiting'));
    const result = await sendP2PMessage(text, request.id, sentAt, undefined, true);
    if (result === 'pending') {
      setMessages((prev) => prev.map((m) => (m.id === request.id ? { ...m, status: 'pending' } : m)));
    }
  };

  /** „Zurücknehmen": gone here, out of the queue (so an undelivered one never goes), and deleted for both. */
  const withdrawCallbackRequest = (msgId: string) => {
    handleDeleteMessage(msgId);
    withdrawTextSending(msgId);
    sendP2PDelete(msgId);
  };

  /**
   * Lokales Aufräumen (UI + localStorage) — gemeinsam für „Nur lokal" und „Für
   * beide". Räumt 1:1 UND Gruppe, darum `isPersistableRoom`: `clearChatHere`
   * hängt an keiner Peer-ID, es räumt reine Raum-Schlüssel (Verlauf,
   * Warteschlangen) plus die Medien-Bytes und verträgt eine Gruppen-Id
   * unverändert. Am Pair-Room-Gate leert `setMessages([])` nur die Ansicht: der
   * Verlauf steht beim nächsten Öffnen wieder da und die Bilder bleiben liegen.
   */
  const performLocalClear = (everywhere = false): ChatClearReach | null => {
    setMessages([]);
    let reach: ChatClearReach | null = null;
    if (everywhere) reach = clearChatEverywhere(roomId); // 7137: my other devices and the Nest too
    else if (isPersistableRoom(roomId)) clearChatHere(roomId);
    // 901: Mit dem Verlauf geht auch alles Rückhol-Zubehör dieses Chats — eine
    // offene Frage hätte keinen Gegenstand mehr, und eine eigene Anfrage würde
    // sonst genau das zurückholen, was gerade bewusst gelöscht wurde.
    clearRestoreStateForRoom(canonicalRoomId);
    setRestoreRequest(null);
    setRestoreAsked(false);
    setIsClearDialogOpen(false);
    onChatCleared?.();
    return reach;
  };

  const handleClearLocal = () => {
    performLocalClear();
  };

  const handleClearForBoth = async () => {
    const reach = performLocalClear(isPairRoom(roomId));
    if (!reach) return;
    try {
      const result = await sendP2PChatClear(reach);
      // Der eigene Verlauf ist sichtbar leer — was beim GEGENÜBER daraus wurde,
      // sieht man dagegen nicht. Genau das sagt die Zeile oben im Verlauf, und
      // sie bleibt stehen (0.1.56), statt nach sechs Sekunden zu verschwinden.
      if (result === 'delivered') {
        setClearResult({ text: t('chat.clearDialog.doneBoth'), ok: true });
      } else if (result === 'pending') {
        setClearResult({ text: t('chat.clearDialog.donePending'), ok: true });
      } else {
        setClearResult({ text: t('chat.clearDialog.doneLocalOnly'), ok: false });
      }
    } catch {
      setClearResult({ text: t('chat.clearDialog.doneLocalOnly'), ok: false });
    }
  };

  // ── UI ─────────────────────────────────────────────────────────────────────

  // 4317: the phone gallery („Fotos & Videos") and „Aus der Wolke" stand in
  // the chat's place while open; what they pick goes out through sendPickedFiles.
  const pickerNav = { onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp };
  if (attachPage === 'gallery') {
    return (
      <PhoneGalleryView
        mode="pick"
        nav={pickerNav}
        onBack={() => setAttachPage(null)}
        onSend={(files) => { setAttachPage(null); void sendPickedFiles(files); }}
      />
    );
  }
  if (attachPage === 'cloud') {
    return (
      <CloudPickerPage
        nav={pickerNav}
        onCancel={() => setAttachPage(null)}
        onSend={(files) => { setAttachPage(null); void sendPickedFiles(files); }}
      />
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg relative">
      {/* Kopf — der Standard-AppHeader (0.1.1), kein Eigenbau mehr: Höhe, Fläche,
          Rahmen, Abstände, Zurück-Pfeil, Drei-Punkte und Profil kommen aus dem
          Standard und reagieren aufs Erscheinungsbild. Die eine dokumentierte
          Chat-Ausnahme (0.1.1 Ausnahme 3): Titel ist der Kontakt (Avatar + Name),
          und die Anruf-Knöpfe bleiben als einzige sichtbare Zusatz-Aktion rechts
          vor dem Drei-Punkte-Menü. Alles Übrige liegt im Drei-Punkte-Menü. */}
      <AppHeader
        conversation
        onBack={onBack}
        leadingContent={
          <button
            type="button"
            // hover:bg-fg/5 statt einer deckenden Fläche: der Kopf kann ein
            // Hintergrundbild tragen (0.1.1) — eine opake Tönung würde es zudecken.
            className="flex items-center gap-2 min-w-0 flex-1 min-h-[44px] cursor-pointer hover:bg-fg/5 p-1 -mx-1 [@container(max-width:375px)]:gap-[4px] [@container(max-width:375px)]:px-0 [@container(max-width:375px)]:mx-0 rounded-lg transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={isGroup ? t('chat.openGroupProfile') : t('chat.openContactDetail')}
            // The label alone would not say whose chat this is (7088).
            aria-describedby="chat-head-lines"
            onClick={() => {
              if (isGroup && onOpenGroupProfile) onOpenGroupProfile(chatId);
              else {
                setContactDetailData({
                  id: chatId,
                  // 74: Bei gelöschtem Konto „Gelöschtes Konto"; sonst der aufgelöste
                  // Anzeigename (419) statt des rohen Snapshots/der Geräte-ID.
                  name: displayName,
                  avatar: accountDeleted ? '' : chatAvatar,
                  type: isGroup ? "group" : "individual",
                  categories: [],
                  status: presenceOrStatus,
                  // 63b: eigene lokale Notizen mitladen (nur für Einzelkontakte).
                  ...(isGroup ? {} : getContactNote(chatId) ?? {}),
                });
                setShowContactDetail(true);
              }
            }}
          >
            {/* 32 px wie der Avatar-als-Titel in der Verwalter-Ansicht — im Kopf
                teilen sich Kontakt-Avatar, Name und vier Knöpfe rechts den Platz. */}
            {/* 2819: Ohne Bild der gleiche Initialen-Kreis wie in der Menschen-Liste
                (4.2: der Avatar ist überall derselbe) — ein leeres src zeigte sonst
                das Kaputt-Bild-Symbol. */}
            <div className={`w-[32px] h-[32px] rounded-full overflow-hidden border border-line shrink-0 ${displayAvatar ? '' : 'bg-icon-blue-solid text-white flex items-center justify-center'}`}>
              {displayAvatar ? (
                <ImageWithFallback src={displayAvatar} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-xs font-bold select-none" aria-hidden="true">{getInitials(displayName)}</span>
              )}
            </div>
            <div id="chat-head-lines" className="flex-1 min-w-0">
              {/* Der Kontakt-Name IST der Titel des Kopfs — darum das <h1> hier
                  (leadingContent ersetzt den Titel-Bereich des AppHeader). */}
              <HeaderTitle title={displayName} oneLine />
              {/* 3301 (U4): who I am here, first, so it stays readable when narrow —
                  only for a conversation under a Haus profile, never while it is hidden. */}
              {!isGroup && (() => {
                // App passes the plain peer as `chatId` — the profile is known by the room (3301di).
                const place = shownPlaceOf(identityIdOfChat(chatId, roomId));
                return place ? (
                  <p className="text-xs text-fg-muted truncate flex items-center gap-1">
                    <Home size={12} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{t('ownProfiles.placeLine', { nick: place.nickname, haus: place.spaceName })}</span>
                  </p>
                ) : null;
              })()}
              {/* 454cn/469: Keine Verbindungs-/Sicherheits- und keine Online-Status-
                  Anzeige mehr — nur der vom Kontakt geteilte Status-Text, falls da.
                  Kein „P2P · Ende-zu-Ende verschlüsselt"/„E2E"/WLAN mehr (Aras 454cm).
                  Ohne Status-Text bleibt die Zeile ganz weg (kein leerer Knoten). */}
              {(isGroup || presenceOrStatus) && (
                <p className="text-xs text-fg-muted truncate">
                  {isGroup
                    ? t('chat.groupMembers', { count: groupMemberCount })
                    : presenceOrStatus}
                </p>
              )}
            </div>
          </button>
        }
        /* 1188: Gruppen-Chat hat (vorerst) keinen Anruf-Knopf — Multi-Party-Audio
           folgt in einer eigenen Welle. 1:1-Chats: Anruf-Knöpfe immer im Kopf.
           1337: Nicht disabled bei p2pStatus != connected — startCall wirft einen
           Toast, statt den Klick stumm zu schlucken. */
        // 4476hq: none at a deleted account — nobody answers it (as in Menschen, 3641g).
        callActions={
          isGroup || accountDeleted
            ? undefined
            : { onAudio: () => initiateCall('audio'), onVideo: () => initiateCall('video') }
        }
        // 5812bw (0.1.61): the chat's own gear „Chat einstellen" before the
        // avatar — it opens Einstellungen › Menschen › Chat, the same page.
        pageGear={{ label: t('chat.settingsGear'), onSettings: () => setShowChatSettings(true) }}
        actions={[
          {
            id: "search",
            label: t('chat.menu.search'),
            icon: Search,
            onClick: () => { setShowSearch(true); setTimeout(() => searchInputRef.current?.focus(), 100); },
          },
          { id: "media", label: t('chat.menu.media'), icon: FolderOpen, onClick: () => setShowMediaGallery(true) },
          { id: "marked", label: t('chat.menu.marked'), icon: Bookmark, onClick: () => setShowMarked(true) },
          {
            id: "mute",
            label: muted ? t('chat.menu.unmute') : t('chat.menu.mute'),
            icon: muted ? Bell : BellOff,
            onClick: () => { const next = !muted; setMuted(next); setChatMuted(chatId, next); },
          },
          {
            id: "clearHistory",
            label: t('chat.menu.clearHistory'),
            icon: Trash2,
            danger: true,
            onClick: () => openClearDialog(),
            separatorBefore: true,
          },
          // 3375bi: above „Blockieren"; in a group (no „Blockieren") under „Chatverlauf löschen".
          {
            id: "report",
            label: isGroup ? t('chat.menu.reportGroup') : t('chat.menu.report'),
            icon: Flag,
            onClick: () => setReportOpen({ reported: null }),
          },
          // 4476it: blocking a deleted account does nothing (3641g).
          ...(!isGroup && !accountDeleted && !isBlocked(chatId)
            ? [{ id: "block", label: t('chat.menu.block'), icon: Ban, onClick: () => { blockContact(chatId); leaveBlocked(); } }]
            : []),
          ...(!isGroup && onDeleteContact
            ? [{
                id: "deleteContact",
                label: t('chat.menu.deleteContact'),
                icon: Trash2,
                danger: true,
                onClick: () => setIsDeleteContactDialogOpen(true),
              }]
            : []),
        ]}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      {/* Suchleiste */}
      <AnimatePresence>
        {showSearch && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-background border-b border-line overflow-hidden"
          >
            <div className="px-4 py-2 flex items-center gap-2">
              {/* Such-Form des Eingabefelds (0.1.37): Lupe und Leeren-Kreuz
                  gehören zum Baustein. Das X daneben schliesst die ganze
                  Suchleiste — das ist etwas anderes als „Feld leeren". */}
              <TextField
                form="search"
                ref={searchInputRef}
                value={searchQuery}
                onChange={setSearchQuery}
                ariaLabel={t('chat.search.label')}
                placeholder={t('chat.search.placeholder')}
                size="sm"
                className="flex-1"
              />
              <button onClick={() => { setShowSearch(false); setSearchQuery(''); }} className="min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t("common.close")}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3384 — „Markierte Nachrichten": oldest first, each with its date; a tap jumps to it in the chat. */}
      <AnimatePresence>
        {showMarked && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-30 bg-background flex flex-col"
          >
            <div className="px-4 py-3 flex items-center gap-3 border-b border-line">
              <button data-device-back onClick={() => setShowMarked(false)} className="min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg rounded-full hover:bg-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t("common.back")}>
                <ArrowLeft className="rtl-mirror" size={20} aria-hidden="true" />
              </button>
              <h3 className="text-base font-bold text-fg">{t('chat.menu.marked')}</h3>
            </div>
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {(() => {
                const list = messages.filter((m) => marks.has(m.id));
                if (!list.length) return <p className="text-fg-muted text-sm text-center mt-12">{t('chat.marked.empty')}</p>;
                return list.map((m) => (
                  <div key={m.id} className={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
                    <p className="text-[11px] text-fg-muted mb-1">{messageWhen(m)}</p>
                    <button
                      type="button"
                      onClick={() => { setShowMarked(false); jumpToMessage(m.id); }}
                      className={`max-w-[80%] min-w-0 rounded-2xl px-4 py-2 shadow-sm text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${m.sender === 'me' ? 'bg-accent text-accent-fg rounded-se-none' : 'bg-surface text-fg rounded-ss-none border border-line'}`}
                    >
                      {m.sender !== 'me' && groupSenderLabelFor(m) && <span className="block text-[11px] font-semibold opacity-80">{groupSenderLabelFor(m)}</span>}
                      <span className="block text-[15px] leading-relaxed whitespace-pre-wrap break-words" style={{ overflowWrap: 'anywhere' }}>{markedLine(m)}</span>
                    </button>
                  </div>
                ));
              })()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Medien-Galerie — 5812bu (0.1.124 „The page pattern"): a page of its
          own inside the chat's area (in a column frame it stays in the chat's
          column), the one app header (back = close, also the device's; the
          account menu) and the card „Medien und Dokumente" with the grid or the
          empty sentence. */}
      {/* 5812bw: „Chat einstellen" — the settings page „Chat" in the chat's
          area like the media page; back closes it, back in the chat. */}
      {showChatSettings && (
        <div className="absolute inset-0 z-30 bg-background text-fg flex flex-col" data-chat-settings-page="">
          <MenschenSettingsTab
            page="chat"
            t={t}
            onBack={() => setShowChatSettings(false)}
            onOpenProfile={() => { setShowChatSettings(false); onOpenProfile(); }}
            onOpenQRCode={() => { setShowChatSettings(false); onOpenQRCode(); }}
            onOpenSettings={() => { setShowChatSettings(false); onOpenSettings(); }}
            onOpenHelp={onOpenHelp ? () => { setShowChatSettings(false); onOpenHelp(); } : undefined}
          />
        </div>
      )}
      {showMediaGallery && (
        <div className="absolute inset-0 z-30 bg-background text-fg flex flex-col" data-media-page="">
          <AppHeader
            title={t('chat.media.title')}
            onBack={() => setShowMediaGallery(false)}
            onOpenProfile={() => { setShowMediaGallery(false); onOpenProfile(); }}
            onOpenQRCode={() => { setShowMediaGallery(false); onOpenQRCode(); }}
            onOpenSettings={() => { setShowMediaGallery(false); onOpenSettings(); }}
            onOpenHelp={onOpenHelp ? () => { setShowMediaGallery(false); onOpenHelp(); } : undefined}
          />
          <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
            <section className="max-w-lg mx-auto">
              <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t('chat.media.title')}</h3>
              <div className="bg-surface rounded-2xl border border-line p-4">
              {(() => {
                const media = messages.filter((m) => m.type === 'image' && hasMedia(m));
                const audio = messages.filter((m) => isVoiceMessage(m) && hasMedia(m));
                const files = messages.filter((m) => m.type === 'file' && !isVoiceMessage(m) && hasMedia(m));
                const hasContent = media.length > 0 || audio.length > 0 || files.length > 0;

                if (!hasContent) return (
                  <p className="text-fg-muted text-sm text-center py-6">{t('chat.media.empty')}</p>
                );

                return (
                  <div className="space-y-6">
                    {media.length > 0 && (
                      <div>
                        <h4 className="text-xs text-fg-muted font-semibold uppercase mb-3">{t('chat.media.images', { count: media.length })}</h4>
                        <div className="grid grid-cols-3 gap-2">
                          {media.map((m) => (
                            <GalleryThumb key={m.id} msg={m} />
                          ))}
                        </div>
                      </div>
                    )}
                    {audio.length > 0 && (
                      <div>
                        <h4 className="text-xs text-fg-muted font-semibold uppercase mb-3">{t('chat.media.voice', { count: audio.length })}</h4>
                        <div className="space-y-2">
                          {audio.map((m) => (
                            <div key={m.id} className="bg-surface border border-line rounded-xl p-3">
                              <AudioMessage msg={m} />
                              <span className="text-[10px] text-fg-muted">{formatClockStamp(m.timestamp)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {files.length > 0 && (
                      <div>
                        <h4 className="text-xs text-fg-muted font-semibold uppercase mb-3">{t('chat.media.documents', { count: files.length })}</h4>
                        <div className="space-y-2">
                          {files.map((m) => (
                            <GalleryFile key={m.id} msg={m}>
                              <FileText size={20} className="text-accent shrink-0" aria-hidden="true" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm text-fg truncate">{m.fileName ?? t('chat.file.fallbackName')}</p>
                                <p className="text-[10px] text-fg-muted">{formatClockStamp(m.timestamp)}</p>
                              </div>
                              <Download size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
                            </GalleryFile>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* 454cn: Kein Sicherheits-Warn-Banner mehr (alle Konten). Die Linie ist
          per fail-closed ohnehin geprüft, bevor gesendet wird — es gibt keinen
          unsicheren Zustand zum Anzeigen (Aras 454cm). */}

      {/* 901: Die Rückhol-Frage eines Kontakts. Sie sitzt fest unter dem Kopf
          (nicht in der scrollenden Liste), damit sie nicht wegrutscht — aber im
          Chat mit genau dieser Person, denn nur so ist sie beurteilbar. Nichts
          tun IST die Ablehnung: es gibt keinen Zeitablauf, der in ein Ja kippt,
          und keine Vorauswahl. */}
      {/* Ansage-Bereich steht vorher schon da (0.1.64): die Frage kommt per Nachricht
          herein, während der Chat offen ist — sonst bliebe sie beim Erscheinen stumm. */}
      {/* 1834 (0.1.68): EIN Ansage-Bereich für „nicht zugestellt", der vorher schon
          dasteht (0.1.64) — kein role="alert" an jeder Blase. Nur für die
          Sprachausgabe: sichtbar ist das X an der Blase selbst. */}
      <LiveRegion tone="polite" className="sr-only">{sendingAnnouncement}</LiveRegion>
      <LiveRegion tone="polite" className="px-4 pt-3">
        {/* 5042: a call runs in this group without me — the same card as in the group window. */}
        {isGroup && runningGroupCall && <GroupCallLiveCard groupId={runningGroupCall.groupId} onJoin={runningGroupCall.onJoin} />}
        {guestCallReturn && <GuestCallReturnCard chatId={guestCallReturn.chatId} onJoin={guestCallReturn.onJoin} />}
        {restoreRequest && (
          <NoticeBox tone="warning">
            <p className="font-semibold mb-1">{t('chat.restore.requestTitle')}</p>
            <p className="mb-2">{t('chat.restore.requestBody', { name: resolvePeerLabel(restoreRequest.fromDeviceId, restoreRequest.fromName) })}</p>
            <div className="flex gap-2">
              {/* Die Aufschrift ist kurz („Ja, erlauben"/„Nein"), das Vorlese-Label
                  sagt die ganze Handlung — wer sich von Knopf zu Knopf hangelt,
                  hört sonst nur „Nein" ohne zu wissen, worauf. */}
              <Button
                size="sm"
                variant="primary"
                onClick={handleGrantRestore}
                aria-label={t('chat.restore.allowAria', { name: resolvePeerLabel(restoreRequest.fromDeviceId, restoreRequest.fromName) })}
              >
                {t('chat.restore.allow')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={handleDenyRestore}
                aria-label={t('chat.restore.denyAria', { name: resolvePeerLabel(restoreRequest.fromDeviceId, restoreRequest.fromName) })}
              >
                {t('chat.restore.deny')}
              </Button>
            </div>
          </NoticeBox>
        )}
      </LiveRegion>

      {/* Messages Area */}
      <div ref={scrollAreaRef} className="flex-1 overflow-y-auto p-4 space-y-4 bg-background">
        {/* 6682: a person the guardian released, whose switch refused this child's request. */}
        <LiveRegion tone="polite">
          {!isGroup && releaseAnswer === "off" && <NoticeBox tone="info">{t('chat.releaseRefused', { name: displayName })}</NoticeBox>}
        </LiveRegion>
        {/* 1827: the contact's absence — one line on top, „Hinweis ausblenden"
            hides it for today; the header stays as it is. */}
        {!isGroup && contactAbsence && !absenceLineHidden && (
          <div className="flex items-start gap-2 rounded-xl border border-line bg-surface ps-3 py-2 text-sm text-fg">
            <CalendarOff size={16} className="shrink-0 mt-0.5 text-fg-muted" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <b>{t('absence.chatLine', {
                name: displayName,
                a: formatAbsenceDay(contactAbsence.absence.from, i18n.language),
                b: formatAbsenceDay(contactAbsence.absence.until, i18n.language),
              })}</b>
              {contactAbsence.absence.text && <> <i className="text-fg-muted">„{contactAbsence.absence.text}“</i></>}
              <br />
              {t('absence.chatLineWait')}
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="-my-2"
              onClick={() => { hideAbsenceLineToday(chatId, absenceToday); setAbsenceLineHidden(true); }}
              aria-label={t('absence.hideLine')}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
        )}

        {/* Die Absage zum Anruf steht direkt unter dem Kopf, in dem sein Knopf
            sitzt, und bleibt bis zum nächsten Versuch stehen (0.1.56). */}
        {/* Immer gerendert, nur der Satz ist bedingt: sonst bliebe die Absage stumm (0.1.64). */}
        <InlineError className="mb-2">{callError}</InlineError>
        {/* 1902r: Hält ein anderes Fenster die Leitung, steht der Weg hinaus
            gleich an der Absage — derselbe Text und derselbe Weg wie im Hinweis
            der Banner-Zeile (A22). */}
        {callError !== null && callError === t('settings.lineElsewhereDesc') && (
          <div className="mb-2">
            <Button size="sm" variant="secondary" onClick={() => { requestLineHere(); setCallError(null); }}>
              {t('settings.lineElsewhereAction')}
            </Button>
          </div>
        )}

        {/* Voller Speicher — der Zustand gilt für DIESEN Verlauf und bleibt
            sichtbar, statt als Einblendung vorbeizuziehen. */}
        {/* Beide Ansage-Bereiche stehen vorher schon da (0.1.64): der Zustand springt
            beim Speichern um — sonst bliebe die Meldung beim Erscheinen stumm. */}
        <InlineError className="mb-2">{storageTrouble === 'unsaved' ? t('chat.storageFullUnsaved') : null}</InlineError>
        <LiveRegion tone="polite">
          {storageTrouble === 'trimmed' && (
            <NoticeBox tone="warning" className="mb-2">
              <p>{t('chat.storageFullTrimmed')}</p>
            </NoticeBox>
          )}
        </LiveRegion>

        {/* Was aus „für beide löschen" wurde — der eigene Verlauf ist sichtbar
            leer, der Stand beim Gegenüber ist es nicht. */}
        {/* Ansage-Bereiche stehen vorher schon da (0.1.64): das Ergebnis kommt nach dem
            Löschen — sonst bliebe es beim Erscheinen stumm. */}
        <LiveRegion tone="polite">
          {clearResult?.ok && (
            <NoticeBox tone="safe" className="mb-2">
              <p>{clearResult.text}</p>
            </NoticeBox>
          )}
        </LiveRegion>
        <InlineError className="mb-2">{clearResult && !clearResult.ok ? clearResult.text : null}</InlineError>

        {/* 901: Leerer Chat auf einem Gerät, das den Verlauf verloren hat — hier
            fragt man beim Kontakt nach. Bewusst kein automatisches Anfragen bei
            jedem Kontakt: der Nutzer entscheidet je Chat, und der Kontakt
            bekommt nur dann eine Frage, wenn wirklich jemand danach fragt.
            Ehrlich benannt, was zurückkommt (nur geschriebene Nachrichten) und
            was nicht (Bilder, Sprachnachrichten, Dateien). */}
        {!isGroup && !isBlocked(chatId) && restoreCanAsk && (
          <NoticeBox tone="info">
            <p className="font-semibold mb-1">{t('chat.restore.emptyTitle')}</p>
            <p className="mb-2">
              {restoreAsked
                ? t('chat.restore.emptyWaiting', { name: displayName })
                : t('chat.restore.emptyBody', { name: displayName })}
            </p>
            {!restoreAsked && (
              <Button
                size="sm"
                variant="secondary"
                onClick={handleAskForHistory}
                aria-label={t('chat.restore.askAria', { name: displayName })}
              >
                {t('chat.restore.ask')}
              </Button>
            )}
          </NoticeBox>
        )}

        {/* 4433e (0.1.118): above the oldest drawn message — near the view, the next ones are drawn. */}
        {tail.hiddenCount > 0 && <div ref={tail.sentinelRef} aria-hidden="true" className="h-px shrink-0" />}
        {withDayBars(tail.shown, (msg) => {
          // 440ae: Anruf-Verlaufs-Zeile (zentrierte Pille mit Telefon-Icon,
          // Richtung, Medium, Dauer und Uhrzeit) — wie eine normale Anrufliste.
          if (msg.type === 'call') {
            const dir = msg.callDirection ?? 'incoming';
            const isVideo = msg.callMediaType === 'video';
            const isMissed = dir === 'missed';
            const CallIcon = dir === 'outgoing' ? PhoneOutgoing : isMissed ? PhoneMissed : PhoneIncoming;
            const label =
              dir === 'outgoing'
                ? (isVideo ? t('call.logOutgoingVideo') : t('call.logOutgoing'))
                : isMissed
                  ? (isVideo ? t('call.logMissedVideo') : t('call.logMissed'))
                  : (isVideo ? t('call.logIncomingVideo') : t('call.logIncoming'));
            const detail =
              msg.callDurationSeconds != null
                ? formatCallDuration(msg.callDurationSeconds)
                : dir === 'outgoing'
                  ? t('call.logNoAnswer')
                  : null;
            return (
              <div key={msg.id} data-msg-id={msg.id} className="flex flex-col items-center gap-1 px-2">
                <div
                  className={`max-w-full flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 px-3 py-1.5 rounded-2xl border text-sm bg-surface ${
                    isMissed ? 'border-danger/40 text-danger' : 'border-line text-fg'
                  }`}
                >
                  {/* Fläche DECKEND (bg-surface), nicht als -soft-Tönung: unter der
                      Pille kann eine dunkle Hintergrund-Vorlage liegen, und eine
                      durchscheinende Tönung würde sie durchlassen — der
                      Auto-Kontrast rechnet aber gegen --background, nicht gegen
                      die Vorlage. Auf deckendem bg-surface stimmt er wieder. Die
                      Bedeutung trägt Rand + Schriftfarbe, die Abstufung
                      Gewicht/Größe. */}
                  <CallIcon size={15} className="shrink-0" aria-hidden="true" />
                  <span className="font-medium whitespace-nowrap">{label}</span>
                  {detail && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="whitespace-nowrap">{detail}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="text-xs whitespace-nowrap">{formatClockStamp(msg.timestamp)}</span>
                </div>
                {/* 1827: nobody answered the latest call — ask for a call back right here. */}
                {msg.id === unansweredCallId && !openCallback.mine && (
                  <Button variant="secondary" size="sm" onClick={() => { void sendCallbackRequest(); }}>
                    {t('absence.callAskBack')}
                  </Button>
                )}
                {/* 7139: what became of this call's recording, for who recorded it. */}
                {recordingResults.some((r) => r.callId === msg.id) && (
                  <CallRecordingResult results={recordingResults.filter((r) => r.callId === msg.id)} />
                )}
              </div>
            );
          }
          // 1827: a request to call back — a pill in the call-line form while it
          // is open; a call back closes it on both sides (`callback-request.ts`).
          if (msg.callbackRequest && !isGroup) {
            const isMe = msg.sender === 'me';
            if (openCallback.mine?.id !== msg.id && openCallback.theirs?.id !== msg.id) return null;
            const state = sendingStateOf(msg);
            return (
              <div key={msg.id} data-msg-id={msg.id} className="flex flex-col items-center gap-1 px-2">
                <div className="max-w-full flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 px-3 py-1.5 rounded-2xl border text-sm bg-surface border-line text-fg">
                  {isMe
                    ? <PhoneOutgoing size={15} className="shrink-0" aria-hidden="true" />
                    : <PhoneIncoming size={15} className="shrink-0" aria-hidden="true" />}
                  <span className="font-medium">{isMe ? t('absence.callbackMine') : t('absence.callbackTheirs', { name: displayName })}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-xs whitespace-nowrap">{formatClockStamp(msg.timestamp)}</span>
                  {isMe && <SendingSign state={state} sign={sendingSignOfMsg(msg)} />}
                </div>
                {isMe ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    {state === 'not-delivered' && !membershipEnded && (
                      <Button variant="secondary" size="sm" onClick={() => { void resendChatSending(msg.id); }}>
                        {t('chat.actions.resend')}
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => withdrawCallbackRequest(msg.id)}>
                      {t('absence.callbackWithdraw')}
                    </Button>
                  </div>
                ) : (
                  <Button size="sm" onClick={() => initiateCall('audio')}>
                    <Phone size={16} aria-hidden="true" />
                    {t('absence.callbackCallBack')}
                  </Button>
                )}
              </div>
            );
          }
          // 1155d: task_discussion_marker → Pille statt Bubble. Klick springt
          // zur Container-Bubble im Alltag-Tab.
          if (msg.type === 'task_discussion_marker' && msg.relatedTaskId) {
            const isMe = msg.sender === 'me';
            const authorLabel = isMe ? t('day.miniChatYou') : displayName;
            const verb = t('day.taskDiscussionVerb', { title: msg.relatedTaskTitle ?? t('day.miniChatFallbackTitle') });
            const preview = msg.text.length > 80 ? msg.text.slice(0, 80) + '…' : msg.text;
            const clickable = !!onOpenTaskDiscussion;
            // 2754 (0.1.68): the pill stands in the history and has a time, so
            // it carries the sign behind it like a bubble. Its way out is no
            // menu — its tap leads into the discussion — but the inline action
            // under the time line, outside the tap (no button in a button).
            const notDelivered = sendingStateOf(msg) === 'not-delivered';
            return (
              <div
                key={msg.id}
                data-msg-id={msg.id}
                className={`flex justify-center transition-all ${highlightedMsgId === msg.id ? 'ring-2 ring-warning rounded-2xl' : ''}`}
              >
                {/* Deckendes bg-surface aus demselben Grund wie die Anruf-Pille:
                    eine -soft-Tönung liesse eine dunkle Hintergrund-Vorlage
                    durchscheinen und der Auto-Kontrast (rechnet gegen
                    --background) würde daneben liegen. „Von mir" trägt der
                    Akzent-Rand, nicht die Fläche. */}
                <div
                  className={`max-w-[85%] rounded-xl border bg-surface overflow-hidden ${
                    isMe ? 'border-accent/40' : 'border-line'
                  }`}
                >
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => onOpenTaskDiscussion?.(msg.relatedTaskId!, msg.id)}
                    className={`w-full flex items-start gap-2 px-3 py-2 text-start transition-colors hover:bg-surface-2 ${
                      clickable ? 'cursor-pointer' : 'cursor-default'
                    }`}
                  >
                    <span className="text-base shrink-0 mt-0.5" aria-hidden="true">📋</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12px] text-fg-muted">
                        <span className="font-semibold">{authorLabel}</span>
                        <span className="mx-1" aria-hidden="true">·</span>
                        <span>{verb}</span>
                      </span>
                      <span className="block text-[13px] text-fg mt-0.5 line-clamp-2">
                        {preview}
                      </span>
                      <span className="flex items-center gap-1 text-[10px] text-fg-muted mt-0.5">
                        <span>{formatClockStamp(msg.timestamp)}</span>
                        <SendingSign state={sendingStateOf(msg)} sign={sendingSignOfMsg(msg)} />
                      </span>
                    </span>
                  </button>
                  {notDelivered && (
                    <div className="px-3 pb-2 ps-9">
                      <Button variant="secondary" size="sm" onClick={() => { void resendChatSending(msg.id); }}>
                        {t('chat.actions.resend')}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          }
          const senderLabel = groupSenderLabelFor(msg);
          const senderMember = msg.senderDeviceId ? groupSenderMembers.get(msg.senderDeviceId) ?? null : null;
          return (
          <div key={msg.id} data-msg-id={msg.id} className={`flex ${msg.sender === "me" ? "justify-end" : "justify-start"} transition-all ${highlightedMsgId === msg.id ? "ring-2 ring-warning rounded-2xl" : ""}`}>
            {isGroup && msg.sender === 'them' && (
              <GroupSenderPicture label={senderLabel} member={senderMember} onOpen={setMemberOpen} />
            )}
            <AppContextMenu
              // 1834 (0.1.68): bei einer nicht zugestellten Nachricht öffnet schon
              // kurzes Tippen dieses Menü — ein X ist genau die Stelle, auf die
              // man tippt, und der Ausweg steht darin zuoberst.
              openOnTap={sendingStateOf(msg) === 'not-delivered'}
              openOnKey
              actions={[
                ...(sendingStateOf(msg) !== 'not-delivered'
                  ? []
                  : membershipEnded
                    // 0.1.78: locked, not missing — an entry that does nothing
                    // when tapped is a „geht nicht" without a reason. It carries
                    // the FIRST sentence verbatim; the way out stands once, in
                    // the composer's place, not at every single message.
                    ? [{
                        id: 'resend-membership-ended',
                        label: t('chat.actions.resend'),
                        disabledLabel: t('kreis.membershipEnded'),
                        disabled: true,
                        icon: AlertCircle,
                      }]
                  : sending.bytesGone.has(msg.id)
                    // Die eine Ausnahme: die Bytes der Datei sind auf DIESEM Gerät
                    // weg, „Erneut senden" hätte nichts zu senden. Der Grund steht
                    // an seiner Stelle — er gehört dem Menschen selbst (P14), sagt
                    // über den anderen nichts (P9), und er ist gesperrt, weil er
                    // nichts auslöst. Warn-Glyph statt Kreispfeil: der liest sich
                    // neben diesem Satz als „tipp mich".
                    ? [{
                        id: 'resend-bytes-gone',
                        label: t('chat.delivery.fileGone'),
                        disabledLabel: t('chat.delivery.fileGone'),
                        disabled: true,
                        icon: AlertCircle,
                      }]
                    : [{
                        id: 'resend',
                        label: t('chat.actions.resend'),
                        icon: RotateCw,
                        // Die Blase bleibt, wo sie ist, und zeigt wieder die Uhr,
                        // sobald die neue Frist im Auftrag steht (0.1.68).
                        onClick: () => { void resendChatSending(msg.id); },
                      }]),
                ...(membershipEnded
                  ? []
                  : [{ id: 'reply', label: t('chat.actions.reply'), icon: Reply, onClick: () => handleReply(msg) }]),
                ...(msg.type !== 'image' && !isVoiceMessage(msg) && !!msg.text
                  ? [{
                      id: 'copy',
                      label: t('chat.actions.copy'),
                      icon: Copy,
                      onClick: () => {
                        // „Kopiert" bleibt eine Einblendung: die Nachricht selbst
                        // ändert sich nicht, es gibt also keine Stelle, an der man
                        // es sonst sähe. Kein Ziel, also auch kein Antippen —
                        // das ist die Quittung einer Zwischenablage-Aktion, keine
                        // Absage (0.1.20/0.1.56).
                        navigator.clipboard?.writeText(msg.text)
                          .then(() => showAppToast({ text: t('chat.toast.copied'), type: 'info' }))
                          .catch(() => showAppToast({ text: t('chat.toast.copyFailed'), type: 'danger' }));
                      },
                    }]
                  : []),
                // 3384 — marking: any message, own or not; only this device knows it.
                marks.has(msg.id)
                  ? { id: 'unmark', label: t('chat.actions.unmark'), icon: BookmarkX, onClick: () => { setMarked(roomId, msg.id, false); } }
                  : { id: 'mark', label: t('chat.actions.mark'), icon: Bookmark, onClick: () => { setMarked(roomId, msg.id, true); } },
                ...(msg.sender === 'me' && !membershipEnded
                  ? [{ id: 'edit', label: t('chat.actions.edit'), icon: Pencil, onClick: () => handleEdit(msg) }]
                  : []),
                // 3375bi — only a message of somebody else can be reported (0.1.104).
                ...(msg.sender === 'them'
                  ? [{ id: 'report', label: t('chat.actions.report'), icon: Flag, onClick: () => setReportOpen({ reported: msg }) }]
                  : []),
                // Löschen flach statt seitlichem Untermenü — Flyouts werden auf
                // schmalen Handy-Schirmen am Rand abgeschnitten (der Menü-Baustein
                // 0.1.33 kennt darum gar keine seitlichen Untermenüs).
                {
                  id: 'delete-me',
                  label: t('chat.actions.deleteForMe'),
                  icon: Trash2,
                  danger: true,
                  separatorBefore: true,
                  onClick: () => handleDeleteMessage(msg.id),
                },
                // 7140: only my own message — nobody's device takes out what another person wrote.
                ...(membershipEnded || msg.sender !== 'me'
                  ? []
                  : [{
                      id: 'delete-both',
                      label: t(isGroup ? 'chat.actions.deleteForEveryone' : 'chat.actions.deleteForBoth'),
                      icon: Trash2,
                      danger: true,
                      onClick: () => handleDeleteForBoth(msg.id),
                    }]),
              ]}
            >
                {/* pointer-coarse: Long-Press öffnet das Aktionsmenü — die native
                    Android-Textauswahl (Griffe + System-Toolbar + Scroll-Sprung)
                    würde gleichzeitig losgehen und kollidieren. Kopieren geht auf
                    Touch über den Menü-Eintrag; am Desktop bleibt Text markierbar. */}
                {/* The ring stands off the bubble: my own bubble has the ring's colour. */}
                <div {...messageStop.propsOf(msg.id)} className={`max-w-[75%] min-w-0 rounded-2xl px-4 py-2 shadow-sm relative group cursor-pointer overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none] ${msg.sender === "me" ? "bg-accent text-accent-fg rounded-se-none" : "bg-surface text-fg rounded-ss-none border border-line"}`}>
                  {/* 1188: Sender-Label über them-Bubbles im Gruppen-Chat.
                      Forgejo #98: beim Rendern aufgelöst (groupSenderLabelFor). */}
                  {senderLabel && (senderMember
                    ? <GroupSenderName label={senderLabel} onOpen={() => setMemberOpen(senderMember)} />
                    : <p className="text-[11px] font-semibold text-accent mb-1 truncate">{senderLabel}</p>)}
                  {/* Zitat/Anhang tönen sich über currentColor aus der Blasen-
                      Schrift — eine Regel für beide Blasen-Sorten, statt je ein
                      fester Blau- und Grau-Wert. */}
                  {msg.replyTo && (
                    <div className="mb-2 rounded-lg p-2 text-xs border-s-4 bg-current/15 border-current/50">
                      <p className="font-bold opacity-80 mb-0.5">{msg.replyTo.sender === REPLY_OWN_LABEL ? t('contactDetail.you') : msg.replyTo.sender}</p>
                      <p className="line-clamp-1 opacity-70">{quotedText(msg.replyTo.text)}</p>
                    </div>
                  )}
                  {msg.type === 'image' && hasMedia(msg) && (
                    <ImageBubble msg={msg} onPreview={setPreviewImage} />
                  )}
                  {isVoiceMessage(msg) && hasMedia(msg) && (
                    <AudioMessage msg={msg} timestamp={formatClockStamp(msg.timestamp)} sendingState={sendingStateOf(msg)} sendingSign={sendingSignOfMsg(msg)} />
                  )}
                  {msg.type === 'file' && !isVoiceMessage(msg) && hasMedia(msg) && (
                    <FileBubble msg={msg} />
                  )}
                  {msg.type !== 'image' && !isVoiceMessage(msg) && (
                    <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words" style={{ overflowWrap: 'anywhere' }}>
                      {searchQuery && msg.text.toLowerCase().includes(searchQuery.toLowerCase())
                        ? msg.text.split(new RegExp(`(${searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')).map((part, i) =>
                            part.toLowerCase() === searchQuery.toLowerCase()
                              ? <mark key={i} className="bg-warning text-warning-fg rounded px-0.5">{part}</mark>
                              : linkifyText(part)
                          )
                        : linkifyText(msg.text)}
                    </p>
                  )}
                  {/* Sprachnachricht: Uhrzeit steht inline in der Player-Zeile —
                      keine zweite Zeile, die Blase bleibt eine Zeile hoch.
                      `hasMedia` statt `fileData`: seit die Bytes im Medien-
                      Speicher liegen, trägt die Nachricht nur noch die Id — auf
                      `fileData` zu prüfen war ab dann immer falsch und die
                      Uhrzeit stand doppelt da. */}
                  {!(isVoiceMessage(msg) && hasMedia(msg)) && (
                    // Nur EINE Deckkraft-Stufe auf der Zeile: ein zweites
                    // opacity-80 am „bearbeitet" multipliziert sich (0,64) und
                    // reisst WCAG-AA. Die Kursive unterscheidet es genug.
                    <div className="flex items-center justify-end gap-1 mt-1 opacity-80">
                      {msg.isEdited && <span className="text-[10px] italic me-1">{t('chat.edited')}</span>}
                      {marks.has(msg.id) && <Bookmark size={10} className="shrink-0" role="img" aria-label={t('chat.marked.aria')} />}
                      <span className="text-[10px]">{formatClockStamp(msg.timestamp)}</span>
                      {/* 1834 (0.1.68): der Zustand der EIGENEN Sendung, direkt
                          hinter der Uhrzeit — nie „gelesen", nie ein Grund, und
                          wo das Gerät es nicht weiß, gar nichts. 454az hatte das
                          Häkchen als Lese-Anzeige entfernt; es kommt nicht zurück,
                          es gibt jetzt ein Zeichen für den Zustand der Sendung. */}
                      <SendingSign state={sendingStateOf(msg)} sign={sendingSignOfMsg(msg)} />
                    </div>
                  )}
                  <ContextMenuButton label={t('chat.actions.menu')} />
                </div>
            </AppContextMenu>
          </div>
          );
        })}
        {/* 3522 (0.1.111): files on their way here, until they stand above as messages. */}
        <IncomingTransferBubbles roomId={roomId} isGroup={isGroup} shownIds={shownMessageIds} onAppear={() => scrollToBottom()} />
        {/* 7139: a recording whose call left no row here (chat left in mid-call, row deleted). */}
        {callState === 'idle' && recordingsWithoutRow.length > 0 && (
          <div className="flex flex-col items-center gap-1 px-2">
            <CallRecordingResult results={recordingsWithoutRow} />
          </div>
        )}
        <div ref={messagesEndRef} />
        {/* 4220u (Aras): scrolled up, one tap back to the newest message. */}
        {awayFromLatest && (
          <div className="sticky bottom-2 flex justify-end pointer-events-none">
            <Button
              variant="secondary"
              size="icon"
              className="pointer-events-auto shadow-lg"
              aria-label={t('chat.jumpToLatest')}
              title={t('chat.jumpToLatest')}
              onClick={() => scrollToBottom()}
            >
              <ChevronDown size={20} aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      {/* 5812bv (0.1.124, 0.1.8): „Chatverlauf löschen" and „Kontakt löschen"
          from the chat menu ask in the chat's bottom area — the input row
          gives way to the two-stage question while it stands, no window
          opens over the chat. */}
      {isClearDialogOpen ? (
        <div className="sticky bottom-0 z-20" data-chat-delete-question="history">
          <PageDeleteQuestion
            title={t('chat.clearDialog.title')}
            confirmLabel={t('chat.clearDialog.confirm')}
            finalDescription={clearScope === 'both' && isPairRoom(roomId)
              ? t('chat.clearDialog.finalBoth')
              : t('chat.clearDialog.finalLocal')}
            onCancel={() => setIsClearDialogOpen(false)}
            onConfirm={() => {
              setIsClearDialogOpen(false);
              if (clearScope === 'both' && isPairRoom(roomId)) handleClearForBoth();
              else handleClearLocal();
            }}
          >
            {/* „Für beide" only in the pair room (see handleClearForBoth). */}
            {isPairRoom(roomId) && (
              <RadioCardGroup<'local' | 'both'>
                ariaLabel={t('chat.clearDialog.title')}
                options={[
                  { value: 'local', label: t('chat.clearDialog.localOnly') },
                  { value: 'both', label: t('chat.actions.deleteForBoth') },
                ]}
                value={clearScope}
                onChange={setClearScope}
              />
            )}
          </PageDeleteQuestion>
        </div>
      ) : isDeleteContactDialogOpen ? (
        <div className="sticky bottom-0 z-20" data-chat-delete-question="contact">
          <ContactDeleteQuestion
            name={displayName}
            from="chat"
            onCancel={() => setIsDeleteContactDialogOpen(false)}
            onConfirm={() => { setIsDeleteContactDialogOpen(false); onDeleteContact?.(chatId); }}
          />
        </div>
      ) : (
      /* Input Area */
      <div className="bg-background border-t border-line sticky bottom-0 z-20">
        {/* 0.1.78: the lock line arrives from outside while the person may
            already be here (removed from the group; the contact request still
            open), so its region stands in EVERY branch and is empty while the
            composer is live (0.1.13, 0.1.64). Damped text, no box, no icon. */}
        <LiveRegion tone="polite" className="p-4 text-center">
          {!isBlocked(chatId) && lockLine && <p className="text-fg-muted text-sm">{lockLine}</p>}
        </LiveRegion>
        {isBlocked(chatId) ? (
          <div className="p-4 text-center flex items-center justify-center gap-2">
            <Ban size={16} className="text-warning" aria-hidden="true" />
            <p className="text-warning text-sm font-medium">{t('chat.blockedBanner')}</p>
          </div>
        ) : lockLine ? null : (
        <>
        <AnimatePresence>
          {replyTo && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="bg-surface/50 backdrop-blur-md border-b border-line px-4 py-2 flex items-center justify-between">
              <div className="flex items-start gap-3 overflow-hidden">
                <Reply size={20} className="text-accent mt-1 shrink-0" aria-hidden="true" />
                <div className="border-s-2 border-accent ps-3">
                  <p className="text-accent text-xs font-bold mb-0.5">{t('chat.reply.to', { name: replyTo.sender === "me" ? t('chat.reply.you') : displayName })}</p>
                  <p className="text-fg-muted text-sm line-clamp-1">{quotedText(replyTo.text)}</p>
                </div>
              </div>
              <button onClick={() => setReplyTo(null)} className="min-h-[44px] min-w-[44px] -my-[6px] flex items-center justify-center hover:bg-fg/10 rounded-full text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('chat.reply.discard')}><X size={20} aria-hidden="true" /></button>
            </motion.div>
          )}
          {editingMessageId && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="bg-surface/50 backdrop-blur-md border-b border-line px-4 py-2 flex items-center justify-between">
              <div className="flex items-center gap-3"><Pencil size={18} className="text-accent" aria-hidden="true" /><p className="text-accent text-sm font-bold">{t('chat.edit.title')}</p></div>
              <button onClick={() => { clearEditingDraft(); clearInputDraft(); }} className="min-h-[44px] min-w-[44px] -my-[6px] flex items-center justify-center hover:bg-fg/10 rounded-full text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('chat.edit.cancel')}><X size={20} aria-hidden="true" /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Emoji Picker */}
        <AnimatePresence>
          {showEmojiPicker && (
            <motion.div
              ref={emojiPickerRef}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={{ duration: 0.15 }}
              className="absolute bottom-20 start-2 end-2 z-30 flex justify-center"
            >
              <Suspense fallback={<div className="h-80 w-full max-w-sm rounded-2xl bg-surface" aria-hidden="true" />}>
                <EmojiPicker onEmojiSelect={insertEmoji} />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="p-3 flex items-end gap-2">
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileSelect} accept="image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.zip" />
          <input ref={mediaInputRef} type="file" multiple className="hidden" onChange={handleFileSelect} accept="image/*,video/*" />

          {isRecording ? (
            /* ── Aufnahme-UI ──────────────────────────────────────────────── */
            <>
              <button
                onClick={cancelRecording}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg bg-surface-2 hover:bg-surface rounded-full transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={t('chat.recording.cancel')}
              >
                <X size={20} aria-hidden="true" />
              </button>
              <div className="flex-1 bg-danger-soft rounded-2xl flex items-center min-h-[48px] border border-danger/30 px-4 gap-3">
                <div className="w-2.5 h-2.5 rounded-full bg-danger animate-pulse shrink-0" aria-hidden="true" />
                <span className="text-danger text-sm font-mono font-medium">
                  {Math.floor(recordingSeconds / 60).toString().padStart(2, '0')}:{(recordingSeconds % 60).toString().padStart(2, '0')}
                </span>
                <span className="text-danger text-xs">{t('chat.recording.running')}</span>
              </div>
              <Button
                variant="danger"
                size="icon"
                onPointerUp={stopRecording}
                className="shadow-lg animate-pulse"
                aria-label={t("chat.stopRecording")}
              >
                <Send size={20} className="ms-0.5" aria-hidden="true" />
              </Button>
            </>
          ) : (
            /* ── Normales Eingabefeld ─────────────────────────────────────── */
            <>
              <PlusIconWrapper onPickMedia={() => (phoneGalleryHere ? setAttachPage('gallery') : mediaInputRef.current?.click())} onPickCloud={phoneGalleryHere ? () => setAttachPage('cloud') : undefined} onPickFile={() => fileInputRef.current?.click()} onCamera={openCamera} describedBy={cameraError ? 'chat-camera-error' : undefined} />

              {/* Mehrzeilige Form des Eingabefelds (0.1.37) mit dem Emoji-Knopf
                  im Slot `buttons` — er bleibt, wo er war (am Anfang der Hülle).
                  Rahmen, Fläche, Wachstum und der Fokus-Ring gehören damit dem
                  Baustein; vorher war das ein eigener Rahmen um ein
                  durchsichtiges `textarea`. */}
              <TextField
                form="multiline"
                ref={textareaRef}
                value={inputText}
                onChange={setInputText}
                ariaLabel={t('chat.input.label')}
                placeholder={editingMessageId ? t('chat.input.placeholderEdit') : t('chat.input.placeholder')}
                rows={1}
                maxRows={5}
                onKeyDown={handleKeyPress}
                onFocus={() => setShowEmojiPicker(false)}
                buttons={[{
                  icon: Smile,
                  label: t('chat.emoji.insert'),
                  onClick: () => setShowEmojiPicker((v) => !v),
                  pressed: showEmojiPicker,
                  side: 'start',
                }]}
                className={`flex-1 ${replyTo || editingMessageId ? COMPOSER_CAP_WITH_BAR : COMPOSER_CAP}`}
              />

              {inputText.trim() ? (
                <Button
                  size="icon"
                  onClick={handleSendMessage}
                  className="shadow-lg transform hover:scale-105 active:scale-95"
                  aria-label={editingMessageId ? t("common.save") : t("chat.send")}
                >
                  {editingMessageId ? <Check size={20} aria-hidden="true" /> : <Send size={20} className="ms-0.5" aria-hidden="true" />}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="icon"
                  onPointerDown={(e) => { e.preventDefault(); startRecording(); }}
                  className="shadow-lg select-none"
                  aria-label={t("chat.startRecording")}
                >
                  <Mic size={20} aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </div>
        {/* Under the attach button that opened the camera; always rendered (0.1.64). */}
        <InlineError id="chat-camera-error" className="px-3 pb-2">{cameraError}</InlineError>
        </>
        )}
      </div>
      )}

      {/* Anruf-Overlay — 435b: 'dialing' zeigt den ausgehenden Anruf-Bildschirm
          sofort beim Tippen, schon bevor die P2P-Verbindung steht.
          Am Dokument-Rumpf, nicht hier im Chat (Card 0.60): der Chat liegt unter
          `LockShield`, das Fenster (z-[100]) über jeder Sperre. Hier drin wäre es
          hinter der Sperre sichtbar und stillgelegt — kein Auflegen. Draußen
          gilt für es dasselbe wie für Streifen und Aufbau-Fenster in `App.tsx`:
          bedienbar, und der Name richtet sich nach „Anruf: wer anruft". Der
          Anbieter darunter sagt dasselbe dem, was das Fenster selbst aufmacht. */}
      {createPortal(
      <ShieldedContext.Provider value={false}>
      <AnimatePresence>
        {(callState !== 'idle' || outgoingDialing) && (
          <CallOverlay
            locked={screenLocked}
            callState={dialOverlayState(callState, outgoingDialing, peerRinging)}
            activeSince={cm.getActiveSince()}
            callType={callType}
            contactName={callContactName}
            contactAvatar={chatAvatar}
            onAccept={acceptCall}
            onReject={rejectCall}
            onHangup={callState !== 'idle' ? () => hangup() : () => endOutgoingDialing(true)}
            localStream={localStream}
            remoteStream={remoteStream}
            cameraProblem={cameraProblem}
            micLoss={ownTrouble?.mic ?? null}
            onMicRetry={() => { cm.retryMic(); }}
            screenProblem={ownTrouble?.screen ?? null}
            onSetCamera={(on) => cm.setCamera(on)}
            onSwitchCamera={() => { void cm.switchCamera(); }}
            isScreenSharing={!!ownScreenStream}
            ownScreenStream={ownScreenStream}
            remoteScreenStream={remoteScreenStream}
            onToggleScreenShare={() => {
              if (cm.isScreenSharing()) void cm.stopScreenShare();
              else void cm.startScreenShare();
            }}
            recording={recordingState}
            recordingActions={recordingActions}
            recordingResults={recordingsOfThisCall}
            soundEnabled={callSoundEnabled}
            remoteAcceptPending={remoteAcceptPending}
          />
        )}
      </AnimatePresence>
      </ShieldedContext.Provider>,
      document.body,
      )}

      {/* 1827: calling someone whose absence runs — asked on the caller's own
          device before anything rings. „Um Rückruf bitten" only while no
          request of mine is open. */}
      <CenteredAlertDialog
        open={!!absenceCall}
        onOpenChange={(open) => { if (!open) setAbsenceCall(null); }}
        ariaLabel={t('absence.callTitle', { name: displayName })}
      >
        {absenceCall && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg mb-2">{t('absence.callTitle', { name: displayName })}</AlertDialogTitle>
            <p className="text-sm text-fg-muted leading-relaxed">
              {(() => {
                const range = t('absence.callText', {
                  a: formatAbsenceDay(absenceCall.shown.absence.from, i18n.language),
                  b: formatAbsenceDay(absenceCall.shown.absence.until, i18n.language),
                });
                // 6440c: a date like „15.12." already ends the sentence — no second period.
                return absenceCall.shown.absence.text
                  ? <>{range} — <i>„{absenceCall.shown.absence.text}“</i></>
                  : range.endsWith('.') ? range : `${range}.`;
              })()}
            </p>
            <div className="grid grid-cols-1 gap-2 mt-5">
              <Button onClick={() => { setAbsenceCall(null); setTimeout(() => textareaRef.current?.focus(), 50); }}>
                {t('absence.callWrite')}
              </Button>
              {!openCallback.mine && (
                <Button variant="secondary" onClick={() => { setAbsenceCall(null); void sendCallbackRequest(); }}>
                  {t('absence.callAskBack')}
                </Button>
              )}
              <Button variant="secondary" onClick={() => { const type = absenceCall.type; setAbsenceCall(null); initiateCall(type, { anyway: true }); }}>
                {t('absence.callAnyway')}
              </Button>
              <Button variant="secondary" onClick={() => setAbsenceCall(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          </>
        )}
      </CenteredAlertDialog>

      {/* 5335: calling someone who is not in my contacts — asked on the
          caller's own device before anything rings or any call push goes out. */}
      <CenteredAlertDialog
        open={!!noContactCall}
        onOpenChange={(open) => { if (!open) setNoContactCall(null); }}
        ariaLabel={t('chat.call.noContactTitle', { name: displayName })}
      >
        {noContactCall && (
          <>
            <AlertDialogTitle className="text-lg font-bold text-fg mb-2">{t('chat.call.noContactTitle', { name: displayName })}</AlertDialogTitle>
            <p className="text-sm text-fg-muted leading-relaxed">{t('chat.call.noContactText')}</p>
            <div className="grid grid-cols-1 gap-2 mt-5">
              <Button onClick={() => { setNoContactCall(null); setTimeout(() => textareaRef.current?.focus(), 50); }}>
                {t('absence.callWrite')}
              </Button>
              <Button variant="secondary" onClick={() => { const type = noContactCall; setNoContactCall(null); initiateCall(type, { anyway: true }); }}>
                {t('absence.callAnyway')}
              </Button>
              <Button variant="secondary" onClick={() => setNoContactCall(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          </>
        )}
      </CenteredAlertDialog>

      {/* Kontakt-Detail Modal */}
      {showContactDetail && contactDetailData && (
        <ContactDetailModal
          contact={contactDetailData}
          onClose={() => { setShowContactDetail(false); setContactDetailData(null); }}
          onUpdateContact={(updated) => {
            // 63b: eigene lokale Notiz-Felder persistieren (rein lokal, nur für den Betrachter).
            if (updated.type !== "group") {
              saveContactNote(updated.id, {
                phone: updated.phone, email: updated.email, address: updated.address,
                birthday: updated.birthday, note: updated.note, nickname: updated.nickname,
              });
            }
            setContactDetailData(updated);
          }}
          // 4477apj: removed or blocked on this page, the chat below it goes too.
          onRemoveContact={onDeleteContact}
          onBlockContact={leaveBlocked}
          onStartCall={(_contact, type) => { setShowContactDetail(false); setContactDetailData(null); initiateCall(type); }}
          // 5812bq: the contact is a page over the chat (0.1.124); its account menu leaves it.
          onOpenProfile={() => { setShowContactDetail(false); setContactDetailData(null); onOpenProfile(); }}
          onOpenQRCode={() => { setShowContactDetail(false); setContactDetailData(null); onOpenQRCode(); }}
          onOpenSettings={() => { setShowContactDetail(false); setContactDetailData(null); onOpenSettings(); }}
          onOpenHelp={onOpenHelp ? () => { setShowContactDetail(false); setContactDetailData(null); onOpenHelp(); } : undefined}
        />
      )}


      {/* 6660 (4.15): the member window over the group chat. */}
      {isGroup && (
        <GroupMemberSheet
          groupId={chatId}
          member={memberOpen}
          onClose={() => setMemberOpen(null)}
          onOpenChat={(m) => { setMemberOpen(null); onOpenGroupMember?.(chatId, m); }}
        />
      )}

      {/* 3375bi — „Melden" (0.1.104). */}
      {reportOpen && (() => {
        const reported = reportOpen.reported;
        const senderOf = (m: Message) => isGroup
          ? { name: groupSenderLabelFor(m) ?? t('menschen.unknownLabel'), deviceId: m.senderDeviceId ?? null }
          : { name: displayName, deviceId: chatId };
        const person = reported ? senderOf(reported) : null;
        const target: ReportTarget = reported
          ? { kind: 'message', name: person!.name, deviceId: person!.deviceId }
          : isGroup ? { kind: 'group', name: displayName } : { kind: 'person', name: displayName, deviceId: chatId };
        const firstName = target.kind === 'group' ? target.name : target.name.split(' ')[0];
        return (
          <ReportSheet
            open
            onClose={() => setReportOpen(null)}
            target={target}
            firstName={firstName}
            history={messages}
            reported={reported}
            senderOf={senderOf}
            canBlock={!!target.deviceId && !isBlocked(target.deviceId) && !isDeletedAccountContact(target.deviceId)}
            onBlocked={() => { if (!isGroup) leaveBlocked(); }}
            onOpenHelp={onOpenHelp}
            roomId={roomId}
            // 5812bt: the report is a page (0.1.124); its account menu leaves it.
            onOpenProfile={() => { setReportOpen(null); onOpenProfile(); }}
            onOpenQRCode={() => { setReportOpen(null); onOpenQRCode(); }}
            onOpenSettings={() => { setReportOpen(null); onOpenSettings(); }}
          />
        );
      })()}

      {/* Kamera-Capture Overlay — the app's one viewfinder (5365) */}
      <CameraViewfinder open={showCamera} stream={cameraStreamRef.current} mode="photo" onShutter={(video) => void capturePhoto(video)} onClose={closeCamera} />

      {/* Image Preview Lightbox */}
      <AnimatePresence>
        {previewImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            /* Wie der Kamera-Sucher: der abdunkelnde Grund ist eine Medien-
               Fläche und bleibt fest schwarz; die Knöpfe darauf tragen Rollen. */
            className="inset-visible z-50 bg-black/90 flex items-center justify-center"
            onClick={closePreview}
          >
            <button
              data-device-back
              onClick={closePreview}
              className="absolute top-4 end-4 min-h-[44px] min-w-[44px] flex items-center justify-center bg-surface/80 rounded-full text-fg hover:bg-surface transition-colors z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t("common.close")}
            >
              <X size={24} aria-hidden="true" />
            </button>
            <a
              href={previewImage}
              download="bild.png"
              onClick={(e) => { e.stopPropagation(); previewSaves.link(previewImage)(e); }}
              className="absolute top-4 end-[4.5rem] min-h-[44px] min-w-[44px] flex items-center justify-center bg-surface/80 rounded-full text-fg hover:bg-surface transition-colors z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t('chat.image.download')}
            >
              <Download size={24} aria-hidden="true" />
            </a>
            <img
              src={previewImage}
              alt={t('chat.image.previewAlt')}
              className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg"
              onClick={(e) => e.stopPropagation()}
            />
            <div className="absolute inset-x-0 bottom-0 z-10 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pointer-events-none">
              <FileSaveResult save={previewSaves.at(previewImage)} className="max-w-md shadow-lg pointer-events-auto" ownSurface />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * 6660 (4.87): the round picture beside a message of another group member, in
 * the look of the member list. It opens the member window and is the message's
 * one keyboard stop for it; a sender who left the group is shown, not tappable.
 */
function GroupSenderPicture({ label, member, onOpen }: { label: string | null; member: GroupMember | null; onOpen: (member: GroupMember) => void }) {
  const { t } = useTranslation();
  const name = label ?? t('menschen.unknownLabel');
  const src = localImageSrc(member?.avatar);
  const picture = (
    <span className="w-8 h-8 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center" aria-hidden="true">
      {src
        ? <ImageWithFallback src={src} alt="" className="w-full h-full object-cover" />
        : <span className="text-xs font-bold select-none">{getInitials(name)}</span>}
    </span>
  );
  // 44 px to tap, 32 px to see: the negative margins keep the circle at the bubble's top.
  const box = 'shrink-0 w-11 h-11 -mt-1.5 -ms-1.5 me-0.5 flex items-center justify-center rounded-full';
  if (!member) return <span className={box}>{picture}</span>;
  return (
    <button
      type="button"
      onClick={() => onOpen(member)}
      aria-label={t('menschen.openProfile', { name })}
      className={`${box} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
    >
      {picture}
    </button>
  );
}

/** A press this long opens the message menu (AppContextMenu, 700 ms) — its release is no tap on the name. */
const NAME_TAP_MAX_MS = 600;

/** 6660: the name above the bubble opens the same window; no second keyboard stop, the picture is it. */
function GroupSenderName({ label, onOpen }: { label: string; onOpen: () => void }) {
  const downAt = useRef<number | null>(null);
  return (
    <button
      type="button"
      tabIndex={-1}
      onPointerDown={() => { downAt.current = Date.now(); }}
      onClick={() => {
        const held = downAt.current === null ? 0 : Date.now() - downAt.current;
        downAt.current = null;
        if (held < NAME_TAP_MAX_MS) onOpen();
      }}
      className="block max-w-full text-[11px] font-semibold text-accent mb-1 truncate text-start"
    >
      {label}
    </button>
  );
}

/**
 * Anhang-Menü am Plus-Knopf. Nutzt den gemeinsamen Menü-Baustein (0.1.33) wie
 * jedes andere Menü. Die früheren farbigen Icon-Kacheln pro Zeile sind weg: sie
 * waren der Grund für eine seiten-eigene, neutrale Auswahl-Fläche (eine
 * deckende Akzent-Fläche schlug durch die 18-%-Tönung und ließ den Glyph
 * verschwinden). Ohne Kacheln trägt die Zeile ein nacktes Icon und die normale
 * Akzent-Auswahl greift — ein Look statt zweier.
 */
function PlusIconWrapper({ onPickMedia, onPickCloud, onPickFile, onCamera, describedBy }: { onPickMedia?: () => void; onPickCloud?: () => void; onPickFile?: () => void; onCamera?: () => void; describedBy?: string }) {
  const { t } = useTranslation();
  return (
    <AppMenu
      align="start"
      side="top"
      sideOffset={10}
      contentClassName="mb-2 ms-2 data-[side=top]:animate-slideUpAndFade"
      trigger={
        <Button
          variant="secondary"
          size="icon"
          aria-describedby={describedBy}
          className="shrink-0"
        >
          {/* Name as content, not aria-label: an AppMenu trigger is a popup
              button, and Android drops an attribute name there (3636). */}
          <span className="sr-only">{t('chat.attach.label')}</span>
          <Plus size={20} aria-hidden="true" />
        </Button>
      }
      actions={[
        { id: 'photos', label: t('chat.attach.photos'), icon: ImageIcon, onClick: () => onPickMedia?.() },
        { id: 'camera', label: t('chat.attach.camera'), icon: Camera, onClick: () => onCamera?.() },
        ...(onPickCloud ? [{ id: 'cloud', label: t('chat.attach.fromCloud'), icon: CloudIcon, onClick: () => onPickCloud() }] : []),
        { id: 'document', label: t('chat.attach.document'), icon: FileText, onClick: () => onPickFile?.() },
      ]}
    />
  );
}
