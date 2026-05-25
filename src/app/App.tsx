import { useState, useEffect, useCallback, useRef, Component, type ReactNode, type ErrorInfo } from "react";

// ── Error Boundary ──────────────────────────────────────────────────────────
class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('[ErrorBoundary]', error, info.componentStack); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: '#f87171', background: '#111827', minHeight: '100vh', fontFamily: 'monospace' }}>
          <h2 style={{ fontSize: 18, marginBottom: 12 }}>Fehler beim Rendern</h2>
          <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap', color: '#fca5a5' }}>{this.state.error.message}</pre>
          <pre style={{ fontSize: 10, whiteSpace: 'pre-wrap', color: '#6b7280', marginTop: 8 }}>{this.state.error.stack}</pre>
          {/* 1356: Inline-Styles bleiben — wenn React mid-render crashed,
              ist Tailwind nicht garantiert geladen. minHeight 44 für EAA. */}
          <button onClick={() => { this.setState({ error: null }); window.location.reload(); }}
            style={{ marginTop: 16, padding: '12px 20px', minHeight: 44, background: '#2563eb', color: 'white', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
            Neu laden
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
import Button from "@/app/components/Button";
import WelcomeScreen from "@/app/components/WelcomeScreen";
import PhotoBackupOnboardingPrompt from "@/app/components/PhotoBackupOnboardingPrompt";
import ProfileScreen from "@/app/components/ProfileScreen";
import QRCodeScreen from "@/app/components/QRCodeScreen";
import SettingsScreen from "@/app/components/SettingsScreen";
import HelpScreen from "@/app/components/HelpScreen";
import DashboardScreen from "@/app/components/DashboardScreen";
import WeatherScreen from "@/app/components/WeatherScreen";
import { syncWeatherWidgetOnce } from "@/app/lib/weather";
import ChildProfileScreen from "@/app/components/ChildProfileScreen";
import MenschenScreen from "@/app/components/MenschenScreen";
import { ContactDetailModal } from "@/app/components/ContactDetailModal";
import GroupProfileScreen from "@/app/components/GroupProfileScreen";
import {
  loadGroupMembers, loadGroupMeta, saveGroupMeta, addGroupMember, removeGroupMember,
  isGroupId, type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { type MenschenEntry } from "@/app/lib/menschen";
import { runMenschenMigrationOnce } from "@/app/lib/menschen-migration";
import { runGroupToSpaceRollbackOnce } from "@/app/lib/group-to-space-rollback";
import SpacesScreen from "@/app/components/SpacesScreen";
import DiscoverScreen from "@/app/components/DiscoverScreen";
import ChatScreen from "@/app/components/ChatScreen";
import CloudScreen from "@/app/components/CloudScreen";
import CalendarScreen from "@/app/components/CalendarScreen";
import { type CalendarEvent } from "@/app/types";
import { loadIdentity, createIdentity, UserIdentity, setKindStatus, getSigningKey, initMainDeviceIfMissing, applyMainDeviceFlag } from "@/app/auth/identity";
import { handleIncomingSenderKeyShare } from "@/app/lib/sender-key-distribution";
import { handleIncomingWelcome as handleIncomingMlsWelcome, joinFromWelcome, applyIncomingCommit, decryptApplicationMessage } from "@/app/lib/mls";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import { signData } from "@/app/auth/crypto";
import { loadFsk, initFsk, saveFsk, type FskLevel, type FskStatus } from "@/app/auth/fsk";
import { deriveRoomId, decodePayload, createSharePayload, encodePayload } from "@/app/auth/share";
import { saveContact, isNonceUsed, markNonceUsed, loadContacts, removeContact, initContactSync, isBlocked } from "@/app/auth/contacts";
import { markMissedCallsSeen, removeCallLogEntriesFor, clearCallsSeenFor } from "@/app/lib/calls";
import { startDeviceSync } from "@/app/lib/device-sync";
import { initCalendarSync } from "@/app/lib/calendar-sync";
import { initTasksSync } from "@/app/lib/tasks-sync";
import { initCloudFileSync } from "@/app/lib/cloud-file-sync";
import { mountCloudShareHost, unmountCloudShareHost } from "@/app/lib/cloud-share-host";
import { initPhotoBackupManager } from "@/app/lib/photo-backup-manager";
import { ensureRootFolderOnStart as ensureDesktopRootFolderOnStart, installDesktopRelayHandler, isTauri as isAregolandDesktop } from "@/app/lib/tauri-bridge";
import { ensureProfilesInitialized, listProfiles, getActiveProfileId, switchProfile, type ProfileMeta } from "@/app/lib/profiles";
import ProfilePickerModal from "@/app/components/ProfilePickerModal";
import IntrusionAlertBanner from "@/app/components/IntrusionAlertBanner";
import UpdateBanner from "@/app/components/UpdateBanner";
import UpdateRequiredScreen from "@/app/components/UpdateRequiredScreen";
import NativeUpdateBanner from "@/app/components/NativeUpdateBanner";
import NativeUpdateRequiredScreen from "@/app/components/NativeUpdateRequiredScreen";
import AccountLockedModal, { SELF_LOCK_KEY, isSelfLocked, setSelfLock } from "@/app/components/AccountLockedModal";
import LockScreen from "@/app/components/LockScreen";
import { isAppLockActive } from "@/app/auth/app-lock";
import { markVerwalterApproved, isChildLocked } from "@/app/lib/child-lock";
import { saveLinkedChildrenFromServer } from "@/app/lib/guardian-children";
import { addPendingChildRequest } from "@/app/lib/parent-inbox";
import { migratePendingRequestsOnce, loadUnknownPolicy } from "@/app/lib/menschen-unknown";
import {
  savePersistedChat, loadPersistedChats, updateChatLastMessage, deletePersistedChats, removePersistedChat,
  clearChatUnread, incrementChatUnread, getTotalUnread, deleteAllHistory,
  loadHistory, saveHistory, type StoredMessage,
  savePendingMessage, loadPendingMessages, removePendingMessages, updateMessagesStatus,
  deleteAllPending,
  savePendingChatClear, hasPendingChatClear, clearPendingChatClear, clearChatLocal,
  loadContactStatuses, setContactStatus, getContactStatus, deleteContactStatus, deleteAllContactStatuses,
  type ContactStatus,
} from "@/app/lib/chats";
import { P2PManager, type P2PStatus, type CallSignal } from "@/app/lib/p2p-manager";
import { removePendingRequest, sendSpaceSync, lookupIsChild, fetchFounderDeletionStatus, type SpaceSyncPayload } from "@/app/lib/spaces-api";
import { loadTemplatesForSpace, replaceTemplates as replaceTaskTemplates } from "@/app/lib/room-task-templates";
import {
  loadSubscriptions as loadCalendarSubscriptions,
  fetchSubscriptionFeed as fetchCalendarSubscriptionFeed,
  refreshAllSubscriptions as refreshAllCalendarSubscriptions,
} from "@/app/lib/calendar-subscriptions";
import { SpaceVersionStore } from "@/app/lib/gossip";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { getActiveBlockDndForSender } from "@/app/lib/block-dnd";
import {
  addInvitation,
  addCalendarPending,
  removeCalendarPending,
  loadCalendarPending,
  listPendingRooms,
  type PendingCalendarItem,
} from "@/app/lib/calendar-invitations";
import { applyReceivedRsvp } from "@/app/lib/calendar-events-store";
import {
  addInboxEntry as addProposalInboxEntry,
  saveVisibleSpaceIds,
} from "@/app/lib/calendar-proposals";
import {
  addSlotRequest,
  updateSlotOutboxStatus,
} from "@/app/lib/slot-requests";
import { addEventAlternativeProposal } from "@/app/lib/event-alternative-proposals";
import {
  addTaskPending,
  loadTaskPending,
  removeTaskPending,
  listTaskPendingRooms,
  handleTaskInvite,
  handleTaskStatusUpdate,
  handleTaskListInvite,
  handleTaskListItemStatus,
  type PendingTaskItem,
} from "@/app/lib/task-invitations";
import {
  addRoomTaskPending,
  loadRoomTaskPending,
  removeRoomTaskPending,
  listRoomTaskPendingRooms,
  handleRoomTaskUpsert,
  handleRoomTaskRemove,
  handleRoomTaskComment,
  type PendingRoomTaskItem,
} from "@/app/lib/room-task-pending";
import type {
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  RoomTaskUpsertMessage,
  RoomTaskRemoveMessage,
  RoomTaskCommentMessage,
} from "@/app/lib/p2p-manager";
import { firePushTrigger } from "@/app/lib/push-triggers";
import { loadTasks, loadTaskLists } from "@/app/lib/tasks";
import { Phone, PhoneOff, Video } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import i18n from "@/i18n/i18n";

function readNotifSettings() {
  try { return { push: true, messages: true, calls: true, sounds: true, ...JSON.parse(localStorage.getItem('aregoland_notifications') ?? '{}') }; }
  catch { return { push: true, messages: true, calls: true, sounds: true }; }
}

// Migration (Aufgabe 1066): localStorage-Keys/Properties mit deutschen Bestandteilen
// einmalig auf englische Pendants umschreiben. Liest alte Keys, schreibt neue, löscht alte.
(function migrateLegacyStorageKeys() {
  try {
    const renameKey = (oldKey: string, newKey: string) => {
      const v = localStorage.getItem(oldKey);
      if (v !== null && localStorage.getItem(newKey) === null) {
        localStorage.setItem(newKey, v);
      }
      if (v !== null) localStorage.removeItem(oldKey);
    };
    renameKey('aregoland_kind_in_raum', 'aregoland_child_in_space');
    renameKey('aregoland_verwalter_approved', 'aregoland_guardian_approved');
    const idRaw = localStorage.getItem('aregoland_identity');
    if (idRaw) {
      const id = JSON.parse(idRaw);
      let changed = false;
      if ('ist_kind' in id) { id.is_child = id.ist_kind; delete id.ist_kind; changed = true; }
      if ('verwalter' in id) { id.guardians = id.verwalter; delete id.verwalter; changed = true; }
      if (changed) localStorage.setItem('aregoland_identity', JSON.stringify(id));
    }
  } catch { /* ignore */ }
})();

/** Extrahiert die Aregoland-ID des Gegenübers aus einer Room-ID (myId:peerId sortiert). */
function getPeerIdFromRoomId(roomId: string, myId: string | null | undefined): string | null {
  if (!myId || !roomId.includes(':')) return null;
  const parts = roomId.split(':');
  return parts.find((p) => p !== myId) ?? null;
}

/**
 * 1188: Liefert für eine Gruppen-Mitgliederliste die Pair-Room-Adressierung
 * pro Empfänger (ohne den Sender selbst).
 */
function buildGroupRecipients(myAregolandId: string, members: GroupMember[]): Array<{ aregolandId: string; roomId: string }> {
  return members
    .filter((m) => m.aregolandId !== myAregolandId)
    .map((m) => ({ aregolandId: m.aregolandId, roomId: deriveRoomId(myAregolandId, m.aregolandId) }));
}

/**
 * Empfangs-Hook für Fremde (1146b ersetzt 1021m + 1021k):
 * - Kind-Konto (4.9-Hardlock): Anfrage landet in der Verwalter-Inbox, NICHT auf
 *   der Kind-Seite. Caller bricht ab.
 * - Erwachsenen-Konto: keine Sammelstelle mehr. Pakete von Unbekannten, die der
 *   P2P-/Inbox-Receiver durchgelassen hat (unknown_policy=allow), laufen den
 *   normalen Pfad — der Eintrag erscheint mit „Unbekannt"-Markierung in der
 *   Menschen-Liste (siehe 4.12).
 */
function routeStrangerForChildLock(args: {
  senderId: string;
  senderName: string;
  myId: string;
  request:
    | { kind: 'message'; preview: string }
    | { kind: 'call'; callKind: 'audio' | 'video' };
  publicKeyJwk?: JsonWebKey;
}): boolean {
  if (!isChildLocked()) return false;
  addPendingChildRequest({
    childId: args.myId,
    fromAregolandId: args.senderId,
    fromDisplayName: args.senderName,
    fromPublicKeyJwk: args.publicKeyJwk,
    kind: args.request.kind,
    preview: args.request.kind === 'message' ? args.request.preview : undefined,
  });
  return true;
}

export default function App() {
  const [currentScreen, setCurrentScreen] = useState<"welcome" | "dashboard" | "profile" | "qrcode" | "settings" | "help" | "childProfile" | "menschen" | "spaces" | "discover" | "chatConversation" | "groupProfile" | "cloud" | "calendar" | "weather">(() => {
    // Sofort prüfen ob Identity existiert — kein Flash zum WelcomeScreen
    const hasIdentity = !!localStorage.getItem("aregoland_identity");
    return hasIdentity ? "dashboard" : "welcome";
  });
  const [returnTo, setReturnTo] = useState<"dashboard" | "menschen" | "spaces" | "calendar" | "discover" | "cloud" | "weather">("dashboard");
  const [qrCodeMode, setQrCodeMode] = useState<"display" | "scan">("display");
  const [activeChatData, setActiveChatData] = useState<{ id: string; name: string; avatarUrl: string; isGroup: boolean; roomId: string } | null>(null);
  /** 1188: Aktuell offene Gruppen-Profil-Ansicht (groupId, Rückkehr-Screen). */
  const [groupProfileData, setGroupProfileData] = useState<{ groupId: string } | null>(null);
  /** 1201: App-Level ContactDetailModal — Avatar-Tap auf Person aus MenschenScreen. */
  const [contactDetail, setContactDetail] = useState<import("@/app/types").Contact | null>(null);
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  // 1258 Sub c: App-Sperre (Biometrie/PIN). Beim Cold-Start blockiert, bis
  // entsperrt — wenn keine Sperre aktiv ist, direkt offen.
  const [appLocked, setAppLocked] = useState<boolean>(() => isAppLockActive());
  const [fskStatus, setFskStatus] = useState(() => loadFsk());
  // Multi-Profile (1070 Sub c): Profil-Picker beim App-Start wenn mehrere Profile existieren.
  const [profilePicker, setProfilePicker] = useState<{ profiles: ProfileMeta[]; activeId: string | null } | null>(null);
  // Sub f (1070): Selbst-Lock — Modal blockiert App bis EUDI bestätigt
  const [accountLocked, setAccountLocked] = useState<boolean>(() => isSelfLocked());
  const [totalUnread, setTotalUnread] = useState(() => getTotalUnread());
  const [onlineContacts, setOnlineContacts] = useState<Set<string>>(new Set());
  const [hiddenStatusContacts, setHiddenStatusContacts] = useState<Set<string>>(new Set());
  const [chatListVersion, setChatListVersion] = useState(0);
  const [contactsVersion, setContactsVersion] = useState(0);
  const [contactStatusMap, setContactStatusMap] = useState<Record<string, ContactStatus>>(() => loadContactStatuses());


  // In-App Toast-Benachrichtigung (auf jedem Screen sichtbar)
  const [toast, setToast] = useState<{ text: string; type: 'info' | 'warning'; onClick?: () => void; actionLabel?: string; onAction?: () => void } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  // Deep-Link in einen Space (spaceId + tab)
  const [spaceDeepLink, setSpaceDeepLink] = useState<{
    spaceId: string;
    tab?: string;
    autoCall?: 'audio' | 'video';
    channelId?: string;
    focusMessageId?: string;
  } | null>(null);

  // 1021s: DeepLink in einen Chat zu einer bestimmten Nachricht (von der Menschen-Suche aus)
  const [chatDeepLinkMessageId, setChatDeepLinkMessageId] = useState<string | null>(null);

  // 1155d: DeepLink aus einer Chat-Diskussions-Pille zur passenden Container-Bubble
  // im Alltag. CalendarScreen reicht das an DayView durch; dort wird die passende
  // Bubble auf-geklappt, gescrollt und der Kommentar hervorgehoben.
  const [alltagDeepLink, setAlltagDeepLink] = useState<{ containerId: string; messageId: string } | null>(null);

  // Eingehender Anruf wenn Chat nicht offen
  const [incomingCall, setIncomingCall] = useState<{
    roomId: string; chatId: string; chatName: string; chatAvatar: string;
    callType: 'audio' | 'video';
  } | null>(null);
  const pendingCallOfferRef = useRef<CallSignal | null>(null);
  const pendingCallIceRef = useRef<CallSignal[]>([]);

  /** Setzt Contact-Status in localStorage + React State gleichzeitig */
  const updateContactStatus = useCallback((aregolandId: string, status: ContactStatus) => {
    setContactStatus(aregolandId, status);
    setContactStatusMap((prev) => ({ ...prev, [aregolandId]: status }));
  }, []);

  // P2P Status Map für UI (roomId → { status, error })
  const [p2pStatuses, setP2PStatuses] = useState<Record<string, { status: P2PStatus; error: string | null }>>({});

  // Handler-Refs: wenn ein ChatScreen offen ist, leitet er eingehende Nachrichten/Status-Updates/Call-Signale hierüber
  const activeChatHandlerRef = useRef<((msg: StoredMessage) => void) | null>(null);
  const activeChatStatusRef = useRef<((msgId: string, newStatus: StoredMessage['status']) => void) | null>(null);
  const activeChatCallRef = useRef<((signal: import("@/app/lib/p2p-manager").CallSignal) => void) | null>(null);
  const activeChatEditRef = useRef<((msgId: string, newText: string) => void) | null>(null);
  const activeChatDeleteRef = useRef<((msgId: string) => void) | null>(null);
  const activeChatClearRef = useRef<(() => void) | null>(null);
  const activeChatDataRef = useRef(activeChatData);
  useEffect(() => { activeChatDataRef.current = activeChatData; }, [activeChatData]);
  const currentScreenRef = useRef(currentScreen);
  useEffect(() => { currentScreenRef.current = currentScreen; }, [currentScreen]);

  // ── P2P Connection Manager ─────────────────────────────────────────────────
  const managerRef = useRef<P2PManager | null>(null);
  if (!managerRef.current) managerRef.current = new P2PManager();
  const manager = managerRef.current;

  // Manager-Callbacks registrieren (einmalig)
  useEffect(() => {
    // Eingehende P2P-Nachricht
    manager.onMessage((roomId, msg) => {
      // Welcher Chat gehört zu diesem Room?
      const chat = loadPersistedChats().find((c) => c.roomId === roomId);

      // Kind-Konto (4.9-Hardlock): Nachricht von Unbekanntem geht in die
      // Verwalter-Inbox, nicht auf die Kind-Seite. Erwachsene bekommen den
      // Eintrag direkt mit „Unbekannt"-Markierung in die Liste (1146b);
      // blockierte Sender wurden bereits im P2P-Receiver verworfen.
      if (!chat) {
        const me = loadIdentity();
        const senderId = getPeerIdFromRoomId(roomId, me?.aregolandId);
        if (me && senderId) {
          const preview = msg.type === 'image' ? 'Bild'
            : msg.type === 'file' ? (msg.fileName ?? 'Datei')
            : msg.text.length > 60 ? msg.text.slice(0, 60) + '...' : msg.text;
          if (
            routeStrangerForChildLock({
              senderId,
              senderName: senderId,
              myId: me.aregolandId,
              request: { kind: 'message', preview },
            })
          ) {
            return;
          }
        }
      }

      const msgId = msg.senderMsgId ?? `p2p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const stored: StoredMessage = {
        id: msgId,
        text: msg.text,
        sender: 'them',
        timestamp: msg.timestamp,
        status: 'delivered',
        type: msg.type ?? 'text',
        fileData: msg.fileData,
        fileName: msg.fileName,
        fileMime: msg.fileMime,
        relatedTaskId: msg.relatedTaskId,
        relatedTaskTitle: msg.relatedTaskTitle,
      };

      const chatId = chat?.id;

      // Ist der Chat gerade offen?
      const isOpen =
        currentScreenRef.current === 'chatConversation' &&
        activeChatDataRef.current?.roomId === roomId &&
        activeChatHandlerRef.current;

      if (isOpen) {
        // Live an ChatScreen weiterleiten — als gelesen markieren
        stored.status = 'read';
        activeChatHandlerRef.current!(stored);
        // Lesebestätigung an Sender zurücksenden
        if (msg.senderMsgId) manager.sendReadReceipt(roomId, [msg.senderMsgId]);
      } else {
        // Hintergrund: in localStorage speichern
        const history = loadHistory(roomId);
        history.push(stored);
        saveHistory(roomId, history);
      }

      // 1155d: Offene Mini-Chats in der DayView-Bubble auf neue Diskussions-
      // Kommentare aufmerksam machen — sie reloaden dann ihre History.
      if (stored.type === 'task_discussion_marker') {
        window.dispatchEvent(new CustomEvent('aregoland-chat-history-changed', { detail: { roomId } }));
      }

      // Chat-Liste immer aktualisieren
      if (chatId) {
        const lastMessageText = msg.type === 'task_discussion_marker' && msg.relatedTaskTitle
          ? `📋 ${msg.relatedTaskTitle}: ${msg.text}`
          : msg.text;
        updateChatLastMessage(chatId, lastMessageText);
        setChatListVersion((v) => v + 1);
        if (!isOpen) {
          incrementChatUnread(chatId);
          setTotalUnread(getTotalUnread());
          // In-App Toast-Popup
          const name = chat?.name ?? chatId;
          const preview = msg.type === 'image' ? 'Bild'
            : msg.type === 'file' ? (msg.fileName ?? 'Datei')
            : msg.type === 'task_discussion_marker' && msg.relatedTaskTitle
            ? `📋 ${msg.relatedTaskTitle}: ${msg.text.length > 40 ? msg.text.slice(0, 40) + '...' : msg.text}`
            : msg.text.length > 60 ? msg.text.slice(0, 60) + '...' : msg.text;
          setToast({ text: `${name}: ${preview}`, type: 'info' });
          // Browser-Notification (mit Block-DND-Auswertung)
          const blockDnd = getActiveBlockDndForSender(chat?.id ?? null);
          if ('Notification' in window && Notification.permission === 'granted') {
            const ns = readNotifSettings();
            if (ns.push && ns.messages && blockDnd !== 'silent') {
              new Notification(name, {
                body: msg.text,
                icon: '/favicon.ico',
                tag: `aregoland-msg-${chatId}`,
                silent: !ns.sounds || blockDnd === 'vibration',
              });
            }
          }
          // Block-DND: Vibration explizit triggern (falls Geraet das unterstuetzt)
          if (blockDnd === 'vibration' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate([200]);
          }
        }
      }
    });

    // Status-Updates → React State + Pending-Flush
    manager.onStatusChange((roomId, status, error) => {
      setP2PStatuses((prev) => ({ ...prev, [roomId]: { status, error } }));

      // Wenn Verbindung hergestellt → pending Nachrichten senden
      if (status === 'connected') {
        flushPending(roomId);
        flushPendingCalendar(roomId);
        flushPendingTasks(roomId);
        flushPendingRoomTasks(roomId);
      }
    });

    async function flushPendingTasks(roomId: string) {
      const items = loadTaskPending(roomId);
      for (const item of items as PendingTaskItem[]) {
        let ok = false;
        let key = '';
        if (item.kind === 'task_invite') {
          ok = await manager.sendTaskInvite(roomId, item.msg);
          key = item.taskId;
        } else if (item.kind === 'task_status_update') {
          ok = await manager.sendTaskStatusUpdate(roomId, item.msg);
          key = item.taskId;
        } else if (item.kind === 'task_list_invite') {
          ok = await manager.sendTaskListInvite(roomId, item.msg);
          key = item.listId;
        } else if (item.kind === 'task_list_item_status') {
          ok = await manager.sendTaskListItemStatus(roomId, item.msg);
          key = `${item.listId}:${item.taskId}`;
        }
        if (ok) removeTaskPending(roomId, item.kind, key);
        else break;
      }
    }

    // Räume-Aufgaben-Outbox (1158a) — pro Peer-Room nachreichen
    async function flushPendingRoomTasks(roomId: string) {
      const items = loadRoomTaskPending(roomId);
      for (const item of items as PendingRoomTaskItem[]) {
        let ok = false;
        let key = '';
        if (item.kind === 'room_task_upsert') {
          ok = await manager.sendRoomTaskUpsert(roomId, item.msg);
          key = `${item.spaceId}:${item.taskId}`;
        } else if (item.kind === 'room_task_remove') {
          ok = await manager.sendRoomTaskRemove(roomId, item.msg);
          key = `${item.spaceId}:${item.taskId}`;
        } else if (item.kind === 'room_task_comment') {
          ok = await manager.sendRoomTaskComment(roomId, item.msg);
          key = `${item.spaceId}:${item.taskId}:${item.commentId}`;
        }
        if (ok) removeRoomTaskPending(roomId, item.kind, key);
        else break;
      }
    }

    async function flushPendingCalendar(roomId: string) {
      const items = loadCalendarPending(roomId);
      for (const item of items) {
        let ok = false;
        let key = '';
        if (item.kind === 'invite') {
          ok = await manager.sendCalendarInvite(roomId, item.invite);
          key = item.eventId;
        } else if (item.kind === 'rsvp') {
          ok = await manager.sendCalendarRsvp(roomId, item.rsvp);
          key = item.eventId;
        } else if (item.kind === 'proposal') {
          ok = await manager.sendCalendarProposal(roomId, item.proposal);
          key = item.proposalId;
        } else if (item.kind === 'proposal_response') {
          ok = await manager.sendCalendarProposalResponse(roomId, item.response);
          key = item.proposalId;
        } else if (item.kind === 'event_alternative_proposal') {
          ok = await manager.sendEventAlternativeProposal(roomId, item.message);
          key = item.proposalId;
        }
        if (ok) removeCalendarPending(roomId, item.kind, key);
        else break; // Verbindung wieder weg
      }
    }

    async function flushPending(roomId: string) {
      // Ausstehender Chat-Clear hat Vorrang — Peer braucht den Verlauf eh nicht mehr
      if (hasPendingChatClear(roomId)) {
        const ok = await manager.sendChatClear(roomId);
        if (ok) clearPendingChatClear(roomId);
      }

      const pending = loadPendingMessages(roomId);
      if (pending.length === 0) return;

      const delivered: string[] = [];
      for (const { msgId, text } of pending) {
        const ok = await manager.send(roomId, text, msgId);
        if (ok) delivered.push(msgId);
        else break; // Verbindung wieder weg → aufhören
      }

      if (delivered.length === 0) return;

      // History + Pending-Queue aktualisieren
      updateMessagesStatus(roomId, delivered, 'delivered');
      removePendingMessages(roomId, delivered);

      // Wenn ChatScreen offen → lokalen State aktualisieren
      if (activeChatDataRef.current?.roomId === roomId && activeChatStatusRef.current) {
        for (const msgId of delivered) {
          activeChatStatusRef.current(msgId, 'delivered');
        }
      }
    }

    // Anruf-Signaling → an ChatScreen oder globalen Handler weiterleiten
    manager.onCallSignal((roomId, signal) => {
      console.log('[App] Call-Signal empfangen:', signal.action, 'roomId:', roomId, 'chatOffen:', activeChatDataRef.current?.roomId === roomId, 'handler:', !!activeChatCallRef.current);

      // Chat ist offen → direkt weiterleiten
      if (activeChatDataRef.current?.roomId === roomId && activeChatCallRef.current) {
        activeChatCallRef.current(signal);
        return;
      }

      // Chat ist NICHT offen → Anruf puffern
      if (signal.action === 'offer') {
        const chat = loadPersistedChats().find((c) => c.roomId === roomId);

        // Kind-Konto (4.9-Hardlock): Anruf eines Unbekannten klingelt nicht
        // durch, sondern landet in der Verwalter-Inbox. Erwachsene bekommen das
        // Banner direkt — Block-Filter greift bereits im P2P-Receiver (1146b).
        if (!chat) {
          const me = loadIdentity();
          const senderId = getPeerIdFromRoomId(roomId, me?.aregolandId);
          if (me && senderId) {
            if (
              routeStrangerForChildLock({
                senderId,
                senderName: senderId,
                myId: me.aregolandId,
                request: { kind: 'call', callKind: signal.callType },
              })
            ) {
              return;
            }
          }
        }

        pendingCallOfferRef.current = signal;
        pendingCallIceRef.current = [];
        if (chat) {
          // Block-DND: Vibration ggf. ausloesen, Banner bei 'silent' optional unterdruecken
          const blockDnd = getActiveBlockDndForSender(chat.id);
          if (blockDnd === 'vibration' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate([400, 200, 400]);
          }
          if (blockDnd !== 'silent') {
            setIncomingCall({
              roomId, chatId: chat.id, chatName: chat.name,
              chatAvatar: chat.avatarUrl, callType: signal.callType,
            });
          }
        }
      } else if (signal.action === 'ice' && pendingCallOfferRef.current) {
        pendingCallIceRef.current.push(signal);
      } else if (signal.action === 'hangup') {
        pendingCallOfferRef.current = null;
        pendingCallIceRef.current = [];
        setIncomingCall(null);
      }
    });

    // Kalender-Einladung vom Peer empfangen → in Invitations-Store ablegen.
    // Privacy-Shield Voll (1179): `blocked === true` markiert die Variante ohne
    // Title/Ort/Note — wir kennen nur das Zeitfenster.
    manager.onCalendarInvite((_roomId, invite) => {
      addInvitation({
        eventId: invite.eventId,
        title: invite.blocked ? '' : invite.title,
        date: invite.date,
        startTime: invite.startTime,
        duration: invite.duration as CalendarEvent['duration'],
        organizerAregolandId: invite.organizerAregolandId,
        organizerName: invite.organizerName,
        note: invite.blocked ? undefined : invite.note,
        address: invite.blocked ? undefined : invite.address,
        blocked: invite.blocked,
      });
      // CalendarScreen hört auf 'aregoland-calendar-invitations-changed' (in saveInvitations)
    });

    // Kalender-RSVP vom Peer (Eingeladenem) empfangen → an Termin im Store anwenden
    manager.onCalendarRsvp((_roomId, rsvp) => {
      applyReceivedRsvp(rsvp.eventId, rsvp.responderAregolandId, rsvp.status);
    });

    // Aufgabe 1083: Kind-Termin-Vorschlag (an Verwalter) empfangen → Inbox
    manager.onCalendarProposal((_roomId, proposal) => {
      const me = loadIdentity();
      addProposalInboxEntry({
        proposalId: proposal.proposalId,
        childAregolandId: proposal.childAregolandId,
        childName: proposal.childName,
        parentAregolandId: me?.aregolandId ?? '',
        title: proposal.title,
        date: proposal.date,
        startTime: proposal.startTime,
        duration: proposal.duration,
        customDurationMinutes: proposal.customDurationMinutes,
        note: proposal.note,
        createdAt: new Date().toISOString(),
      });
    });

    // Aufgabe 1083: Verwalter-Antwort auf Kind-Vorschlag empfangen → CalendarScreen reagiert
    manager.onCalendarProposalResponse((_roomId, response) => {
      window.dispatchEvent(new CustomEvent('aregoland-receive-calendar-proposal-response', {
        detail: {
          proposalId: response.proposalId,
          parentAregolandId: response.parentAregolandId,
          parentName: response.parentName,
          approved: response.approved,
          declineNote: response.declineNote,
        },
      }));
    });

    // Aufgabe 1080a: Persönliche Terminanfrage empfangen → Inbox + UI-Event
    manager.onSlotRequest((_roomId, request) => {
      addSlotRequest({
        requestId: request.requestId,
        requesterAregolandId: request.requesterAregolandId,
        requesterName: request.requesterName,
        candidates: request.candidates,
        note: request.note,
      });
    });

    // Aufgabe 1080a: Antwort auf eigene Anfrage empfangen → Outbox aktualisieren + Toast
    manager.onSlotResponse((_roomId, response) => {
      const status = response.kind === 'accept' ? 'accepted'
        : response.kind === 'decline' ? 'declined'
        : 'countered';
      const slot = response.chosenSlot ?? response.counterSlot;
      updateSlotOutboxStatus(response.requestId, status, slot, response.note);
      window.dispatchEvent(new CustomEvent('aregoland-receive-slot-response', {
        detail: {
          requestId: response.requestId,
          responderAregolandId: response.responderAregolandId,
          responderName: response.responderName,
          kind: response.kind,
          chosenSlot: response.chosenSlot,
          counterSlot: response.counterSlot,
          note: response.note,
        },
      }));
    });

    // Welle D / 1080b: Konflikt-Gegenvorschlag empfangen → Inbox + CalendarScreen reagiert
    manager.onEventAlternativeProposal((_roomId, alt) => {
      addEventAlternativeProposal({
        proposalId: alt.proposalId,
        eventId: alt.eventId,
        fromAregolandId: alt.fromAregolandId,
        fromName: alt.fromName,
        kind: alt.kind,
        counterDate: alt.counterDate,
        counterStartTime: alt.counterStartTime,
        counterDurationMinutes: alt.counterDurationMinutes,
        note: alt.note,
        receivedAt: new Date().toISOString(),
      });
      window.dispatchEvent(new CustomEvent('aregoland-receive-event-alternative-proposal', {
        detail: alt,
      }));
    });

    // Aufgaben-Einladung empfangen (1108d) → in lokalen Tasks-Topf
    manager.onTaskInvite((_roomId, msg) => {
      const me = loadIdentity();
      if (!me) return;
      handleTaskInvite(msg, me.aregolandId, me.displayName);
    });

    // Aufgaben-Status-Update eines Mitglieds empfangen (1108d) → LWW-Merge
    // + Push-Trigger 1/2 aus 1155e: Member done / Member snoozed
    manager.onTaskStatusUpdate((_roomId, msg) => {
      handleTaskStatusUpdate(msg);
      const me = loadIdentity();
      if (me && me.aregolandId === msg.aregolandId) return;
      const task = loadTasks().find((t) => t.id === msg.taskId);
      const title = task?.title ?? 'Aufgabe';
      if (msg.status === 'done') {
        firePushTrigger('task_member_done', {
          title,
          body: `${msg.name} hat erledigt`,
          tag: `aregoland-task-done-${msg.taskId}-${msg.aregolandId}`,
        });
      } else if (msg.status === 'snoozed') {
        firePushTrigger('task_member_snoozed', {
          title,
          body: `${msg.name} hat verschoben`,
          tag: `aregoland-task-snoozed-${msg.taskId}-${msg.aregolandId}`,
        });
      }
    });

    // Listen-Einladung empfangen (1108d) → Listen-Metadaten anlegen
    manager.onTaskListInvite((_roomId, msg) => {
      const me = loadIdentity();
      if (!me) return;
      handleTaskListInvite(msg, me.aregolandId);
    });

    // Listen-Item-Status-Update eines Mitglieds empfangen (1108d) → LWW-Merge
    // + Push-Trigger 3 aus 1155e: Listen-Item abgehakt durch Mitglied
    manager.onTaskListItemStatus((_roomId, msg) => {
      handleTaskListItemStatus(msg);
      const me = loadIdentity();
      if (me && me.aregolandId === msg.aregolandId) return;
      if (msg.status !== 'done') return;
      const item = loadTasks().find((t) => t.id === msg.taskId);
      const list = loadTaskLists().find((l) => l.id === msg.listId);
      const itemTitle = item?.title ?? 'Item';
      const listTitle = list?.title;
      firePushTrigger('list_item_member_done', {
        title: listTitle ? `${listTitle}: ${itemTitle}` : itemTitle,
        body: `${msg.name} hat abgehakt`,
        tag: `aregoland-list-item-done-${msg.taskId}-${msg.aregolandId}`,
      });
    });

    // Räume-Aufgaben Upsert empfangen (1158a) → LWW-Merge in raum-lokalen Topf
    manager.onRoomTaskUpsert((_roomId, msg) => {
      handleRoomTaskUpsert(msg);
      window.dispatchEvent(new CustomEvent('aregoland:room-tasks-changed', {
        detail: { spaceId: msg.spaceId, taskId: msg.task.id, kind: 'upsert' },
      }));
    });

    // Räume-Aufgaben Remove empfangen (1158a) → idempotent löschen
    manager.onRoomTaskRemove((_roomId, msg) => {
      handleRoomTaskRemove(msg);
      window.dispatchEvent(new CustomEvent('aregoland:room-tasks-changed', {
        detail: { spaceId: msg.spaceId, taskId: msg.taskId, kind: 'remove' },
      }));
    });

    // Räume-Aufgaben Kommentar empfangen (1158a) → append-only mit Dedup
    manager.onRoomTaskComment((_roomId, msg) => {
      handleRoomTaskComment(msg);
      window.dispatchEvent(new CustomEvent('aregoland:room-tasks-changed', {
        detail: { spaceId: msg.spaceId, taskId: msg.comment.roomTaskId, kind: 'comment' },
      }));
    });

    // 1188: Gruppen-Nachricht empfangen — schreibt in den lokalen Gruppen-Verlauf
    // statt in den 1:1-Verlauf. Beim ersten Empfang einer unbekannten Gruppe
    // legen wir die Stammdaten (Meta + Mitglieder) anhand der mitgelieferten
    // Felder lokal an, damit der Empfänger sofort einen Gruppen-Eintrag in
    // der Menschen-Liste hat.
    manager.onGroupMessage((_connRoomId, msg) => {
      const me = loadIdentity();
      if (!me) return;

      // Stammdaten-Bootstrap beim ersten Empfang.
      if (msg.groupMeta && !loadGroupMeta(msg.groupId)) {
        saveGroupMeta({
          id: msg.groupId,
          name: msg.groupMeta.name,
          avatar: msg.groupMeta.avatar,
          createdAt: new Date().toISOString(),
        });
      }
      if (Array.isArray(msg.members) && loadGroupMembers(msg.groupId).length === 0) {
        // Wir hängen uns selbst auch in die Liste, sonst sehen wir uns nicht im Profil.
        const mirror: GroupMember[] = msg.members.map((m) => ({
          aregolandId: m.aregolandId,
          displayName: m.displayName,
          avatar: m.avatar,
          role: m.role ?? 'member',
        }));
        if (!mirror.some((m) => m.aregolandId === me.aregolandId)) {
          mirror.push({ aregolandId: me.aregolandId, displayName: me.displayName, role: 'member' });
        }
        for (const m of mirror) addGroupMember(msg.groupId, m);
      }

      const groupRoomId = msg.groupId;
      const msgId = msg.senderMsgId ?? `g2p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const senderLabel = msg.senderName || msg.senderAregolandId;
      const stored: StoredMessage = {
        id: msgId,
        text: msg.text,
        sender: 'them',
        timestamp: msg.timestamp,
        status: 'delivered',
        type: (msg.type as StoredMessage['type']) ?? 'text',
        fileData: msg.fileData,
        fileName: msg.fileName,
        fileMime: msg.fileMime,
        senderLabel,
        senderAregolandId: msg.senderAregolandId,
      };

      // PersistedChat-Eintrag sicherstellen.
      const persisted = loadPersistedChats().find((c) => c.id === groupRoomId);
      if (!persisted) {
        const metaNow = loadGroupMeta(groupRoomId);
        savePersistedChat({
          id: groupRoomId,
          name: metaNow?.name ?? msg.groupMeta?.name ?? 'Gruppe',
          avatarUrl: metaNow?.avatar ?? msg.groupMeta?.avatar ?? '',
          isGroup: true,
          lastMessage: msg.text,
          roomId: groupRoomId,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          sortKey: Date.now(),
          unreadCount: 0,
        });
      }

      const isOpen =
        currentScreenRef.current === 'chatConversation' &&
        activeChatDataRef.current?.roomId === groupRoomId &&
        activeChatHandlerRef.current;

      if (isOpen) {
        stored.status = 'read';
        activeChatHandlerRef.current!(stored);
      } else {
        const history = loadHistory(groupRoomId);
        history.push(stored);
        saveHistory(groupRoomId, history);
        incrementChatUnread(groupRoomId);
        setTotalUnread(getTotalUnread());
        // In-App-Toast — analog zum 1:1-Pfad
        const metaNow = loadGroupMeta(groupRoomId);
        const groupName = metaNow?.name ?? msg.groupMeta?.name ?? 'Gruppe';
        const preview = msg.type === 'image' ? 'Bild'
          : msg.type === 'file' ? (msg.fileName ?? 'Datei')
          : msg.text.length > 60 ? msg.text.slice(0, 60) + '...' : msg.text;
        setToast({ text: `${groupName} · ${senderLabel}: ${preview}`, type: 'info' });
      }

      updateChatLastMessage(groupRoomId, `${senderLabel}: ${msg.text}`);
      setChatListVersion((v) => v + 1);
    });

    // 1188: Gruppen-Lifecycle-Event empfangen — Mitglieder-Liste und Meta-Daten
    // werden im lokalen Spiegel nachgezogen. Idempotent.
    manager.onGroupEvent((_connRoomId, evt) => {
      if (evt.action === 'member_added' && evt.member) {
        addGroupMember(evt.groupId, {
          aregolandId: evt.member.aregolandId,
          displayName: evt.member.displayName,
          avatar: evt.member.avatar,
          role: evt.member.role ?? 'member',
        });
      } else if ((evt.action === 'member_removed' || evt.action === 'left') && evt.memberAregolandId) {
        removeGroupMember(evt.groupId, evt.memberAregolandId);
      } else if (evt.action === 'meta_updated' && evt.groupMeta) {
        const current = loadGroupMeta(evt.groupId);
        saveGroupMeta({
          id: evt.groupId,
          name: evt.groupMeta.name,
          avatar: evt.groupMeta.avatar ?? current?.avatar,
          createdAt: current?.createdAt ?? new Date().toISOString(),
        });
        const persisted = loadPersistedChats().find((c) => c.id === evt.groupId);
        if (persisted) {
          savePersistedChat({
            ...persisted,
            name: evt.groupMeta.name,
            avatarUrl: evt.groupMeta.avatar ?? persisted.avatarUrl,
          });
          setChatListVersion((v) => v + 1);
        }
      }
    });

    // Kontakt-Entfernung vom Peer über DataChannel empfangen
    manager.onContactRemoved((connRoomId, aregolandId) => {
      // Name vor dem Löschen nachschlagen
      const contact = loadContacts().find((c) => c.aregolandId === aregolandId);
      const name = contact?.displayName ?? aregolandId;
      handleContactRemovedByPeer(aregolandId, name, connRoomId);
    });

    // Lesebestätigung vom Peer empfangen → Nachrichten-Status auf 'read' setzen
    manager.onReadReceipt((roomId, msgIds) => {
      updateMessagesStatus(roomId, msgIds, 'read');
      // Wenn ChatScreen offen → lokalen State aktualisieren
      if (activeChatDataRef.current?.roomId === roomId && activeChatStatusRef.current) {
        for (const msgId of msgIds) {
          activeChatStatusRef.current(msgId, 'read');
        }
      }
    });

    // Edit-Signal vom Peer empfangen → Nachricht in History + ChatScreen aktualisieren
    manager.onMessageEdit((roomId, msgId, newText) => {
      // localStorage aktualisieren
      const history = loadHistory(roomId);
      const idx = history.findIndex((m) => m.id === msgId);
      if (idx !== -1) {
        history[idx] = { ...history[idx], text: newText, isEdited: true };
        saveHistory(roomId, history);
      }
      // Wenn ChatScreen offen → lokalen State aktualisieren
      if (activeChatDataRef.current?.roomId === roomId && activeChatEditRef.current) {
        activeChatEditRef.current(msgId, newText);
      }
    });

    // Delete-Signal vom Peer empfangen → Nachricht aus History + ChatScreen entfernen
    manager.onMessageDelete((roomId, msgId) => {
      // localStorage aktualisieren
      const history = loadHistory(roomId);
      const filtered = history.filter((m) => m.id !== msgId);
      if (filtered.length !== history.length) {
        saveHistory(roomId, filtered);
      }
      // Wenn ChatScreen offen → lokalen State aktualisieren
      if (activeChatDataRef.current?.roomId === roomId && activeChatDeleteRef.current) {
        activeChatDeleteRef.current(msgId);
      }
    });

    // Chat-Clear-Signal vom Peer empfangen → kompletten Verlauf lokal löschen
    manager.onChatClear((roomId) => {
      clearChatLocal(roomId);
      const chat = loadPersistedChats().find((c) => c.roomId === roomId);
      if (chat) {
        updateChatLastMessage(chat.id, '');
        setChatListVersion((v) => v + 1);
      }
      // Wenn ChatScreen offen → lokalen State leeren
      if (activeChatDataRef.current?.roomId === roomId && activeChatClearRef.current) {
        activeChatClearRef.current();
      }
    });

    // Kontakt-Austausch über DataChannel — Status prüfen
    manager.onContactDiscovered((info) => {
      const status = getContactStatus(info.aregolandId);
      if (status === 'removed') return; // entfernter Kontakt → nicht re-adden via Handshake

      // Prüfen ob Kontakt wirklich neu ist (für Toast)
      const isNew = !loadContacts().some((c) => c.aregolandId === info.aregolandId);

      // Kind-Konto (4.9-Hardlock): Unbekannter Peer landet in der Verwalter-
      // Inbox, nicht im Kontakt-Store. Erwachsene speichern den Kontakt nicht
      // automatisch, sondern lassen den Eintrag mit „Unbekannt"-Markierung in
      // der Liste stehen, bis der Nutzer explizit „Als Kontakt speichern"
      // wählt (1146b). Block-Filter greift bereits im P2P-Receiver.
      if (isNew) {
        const me = loadIdentity();
        if (me && me.aregolandId !== info.aregolandId) {
          if (
            routeStrangerForChildLock({
              senderId: info.aregolandId,
              senderName: info.displayName,
              myId: me.aregolandId,
              request: { kind: 'message', preview: '' },
              publicKeyJwk: info.publicKeyJwk,
            })
          ) {
            return;
          }
          // Erwachsene: Eintrag soll als „Unbekannt" in der Liste erscheinen —
          // wir speichern KEINEN Kontakt, sondern legen nur einen PersistedChat
          // an, sobald die Pair-Room steht. Saving als Kontakt geschieht erst
          // explizit über die Aktion „Als Kontakt speichern" im Listen-Eintrag.
          if (loadUnknownPolicy() === 'allow') {
            const matchingRoom = manager.getRoomIds().find((rid) => rid.includes(info.aregolandId));
            if (matchingRoom && !loadPersistedChats().some((c) => c.id === info.aregolandId)) {
              savePersistedChat({
                id: info.aregolandId, name: info.displayName, avatarUrl: '',
                isGroup: false, lastMessage: '', roomId: matchingRoom,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                sortKey: Date.now(), unreadCount: 0,
              });
              setChatListVersion((v) => v + 1);
            }
            return;
          }
        }
      }

      saveContact({
        aregolandId: info.aregolandId,
        displayName: info.displayName,
        publicKeyJwk: info.publicKeyJwk,
        addedAt: new Date().toISOString(),
      });

      // PersistedChat anlegen wenn noch nicht vorhanden (damit Chat in Liste erscheint)
      const existingChats = loadPersistedChats();
      if (!existingChats.some((c) => c.id === info.aregolandId)) {
        // Room-ID aus den aktiven Verbindungen ableiten
        const matchingRoom = manager.getRoomIds().find((rid) => rid.includes(info.aregolandId));
        if (matchingRoom) {
          savePersistedChat({
            id: info.aregolandId, name: info.displayName, avatarUrl: '',
            isGroup: false, lastMessage: '', roomId: matchingRoom,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            sortKey: Date.now(), unreadCount: 0,
          });
        }
      }

      // Status auf 'pending' setzen wenn noch kein Status existiert
      if (isNew && !status) {
        updateContactStatus(info.aregolandId, 'pending');
      }

      setContactsVersion((v) => v + 1);
      setChatListVersion((v) => v + 1);

      // In-App Toast + Browser-Notification für neue Kontakte
      if (isNew) {
        console.log('[App] Neuer Kontakt via P2P entdeckt:', info.displayName, info.aregolandId);
        setToast({ text: `${info.displayName} hat dich als Kontakt hinzugefügt`, type: 'info' });
        if ('Notification' in window && Notification.permission === 'granted') {
          if (readNotifSettings().push) {
            new Notification('Neuer Kontakt', {
              body: `${info.displayName} hat dich als Kontakt hinzugefügt`,
              icon: '/favicon.ico',
              tag: `aregoland-contact-${info.aregolandId}`,
            });
          }
        }
      }
    });

    return () => manager.disconnectAll();
  }, [manager]);

  // ── Verbindungen starten wenn Identität da ────────────────────────────────
  useEffect(() => {
    if (!identity) return;

    // Identity-Payload für alle Verbindungen
    manager.setIdentityPayload(
      JSON.stringify({
        aregolandId: identity.aregolandId,
        displayName: identity.displayName,
        publicKeyJwk: identity.publicKeyJwk,
      }),
    );

    // Signal Key-Manager initialisieren (ARE-342)
    const serverBase = `${window.location.protocol}//${window.location.host}`;
    import('@/app/lib/signal/key-manager').then(({ initializeKeyManager }) => {
      initializeKeyManager(identity.aregolandId, getSigningKey(identity), serverBase)
        .then((result) => {
          manager.setSignalStore(result.store);
          console.log('[App] Signal Key-Manager initialisiert', result.isNewIdentity ? '(neue Identität)' : '(geladen)');
        })
        .catch((err) => console.warn('[App] Signal Key-Manager Fehler:', err));
    });

    // Für jeden persistierten Chat eine Verbindung starten
    const chats = loadPersistedChats();
    const me = identity ?? loadIdentity();
    for (const chat of chats) {
      if (chat.roomId.includes(':')) {
        manager.connect(chat.roomId);
      } else if (chat.isGroup && me && isGroupId(chat.roomId)) {
        // 1188: Gruppen-Chat — pro Mitglied (außer mir) die Pair-Room aufmachen,
        // damit eingehende Gruppen-Nachrichten live ankommen.
        for (const m of loadGroupMembers(chat.roomId)) {
          if (m.aregolandId === me.aregolandId) continue;
          manager.connect(deriveRoomId(me.aregolandId, m.aregolandId));
        }
      }
    }

    // Notification-Permission anfordern
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, [identity?.aregolandId, manager]);

  // ── Zentrale Logik: Kontakt wurde vom Peer entfernt ─────────────────────────
  const handleContactRemovedByPeer = useCallback((aregolandId: string, displayName: string, roomId: string | null) => {
    // Status auf 'removed' setzen — Chat bleibt sichtbar, aber gesperrt
    updateContactStatus(aregolandId, 'removed');

    // System-Nachricht in Chat-History schreiben
    if (roomId) {
      const history = loadHistory(roomId);
      history.push({
        id: `sys-${Date.now()}`,
        text: `${displayName} hat dich aus den Kontakten entfernt.`,
        sender: 'them',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        status: 'read',
        type: 'text',
      });
      saveHistory(roomId, history);
    }

    // Kontakt aus Kontaktliste entfernen (aber PersistedChat bleibt!)
    removeContact(aregolandId);
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
    setOnlineContacts((prev) => { const next = new Set(prev); next.delete(aregolandId); return next; });

    // P2P-Verbindung trennen
    if (roomId) manager.disconnect(roomId);

    // In-App Toast + Browser-Notification
    setToast({ text: `${displayName} hat dich aus den Kontakten entfernt`, type: 'warning' });
    if ('Notification' in window && Notification.permission === 'granted') {
      if (readNotifSettings().push) {
        new Notification('Kontakt entfernt', {
          body: `${displayName} hat dich aus den Kontakten entfernt`,
          icon: '/favicon.ico',
          tag: `aregoland-remove-${aregolandId}`,
        });
      }
    }
  }, [manager, updateContactStatus]);

  // Einmaliger Beta-Willkommens-Toast
  const [showBetaWelcome, setShowBetaWelcome] = useState(false);
  const dismissBetaWelcome = useCallback(() => {
    setShowBetaWelcome(false);
    sessionStorage.setItem('aregoland_beta_welcome_seen', 'true');
  }, []);

  // Dark Mode beim Start anwenden
  useEffect(() => {
    const isDark = localStorage.getItem('aregoland_dark_mode') !== 'false';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.classList.toggle('light', !isDark);
  }, []);

  // Big-Bang-Menschen-Welle: Einmal-Migrations-Marker setzen (siehe 1021n)
  useEffect(() => { runMenschenMigrationOnce(); }, []);

  // Aufgabe 1311: Wetter-Widget (Android-Hülle).
  //  - Beim Start einmal den aktiven Standort an die native Bruecke pushen,
  //    damit das Widget nach Tab-Schließung/OTA-Update den aktuellen Stand kennt.
  //  - Wenn der User auf das Homescreen-Widget tippt, dispatched die native
  //    Schicht 'aregolandnative:open-weather' — App wechselt auf den Wetter-Screen.
  useEffect(() => {
    syncWeatherWidgetOnce();
    const onOpenWeather = () => setCurrentScreen("weather");
    window.addEventListener("aregolandnative:open-weather", onOpenWeather);
    return () => window.removeEventListener("aregolandnative:open-weather", onOpenWeather);
  }, []);

  // Aufgabe 1175b: Bestand-Migration für Hauptgerät-Markierung. Idempotent — alle
  // EUDI-verknüpften Identitäten ohne Marker bekommen das aktuell aktive Gerät als
  // Hauptgerät zugewiesen. Bei erfolgreichem Server-Sync wird die LocalStorage-Marke
  // gesetzt und das Init überspringt sich beim nächsten App-Start.
  useEffect(() => { initMainDeviceIfMissing(); }, []);

  // 1227a: Aregoland-Desktop-Erststart — wenn die App in Tauri läuft und noch
  // kein Wolke-Wurzelordner gewählt ist, einmalig den System-Dialog öffnen.
  // Im normalen Web-Browser ist `isAregolandDesktop()` false und der Hook
  // tut nichts.
  useEffect(() => {
    if (!isAregolandDesktop()) return;
    ensureDesktopRootFolderOnStart().catch((err) => {
      console.warn('[Desktop-1227a] Wurzel-Ordner-Setup fehlgeschlagen:', err);
    });
  }, []);

  // 1254b (Card 10.x): Wolke-Direkt-Download-Sender-Host starten, sobald die
  // Aregoland-Identität geladen ist. Hält pro aktivem eigenem Share-Token eine
  // WS-Verbindung zur Signal-Bridge und bedient Empfänger-Anfragen, solange
  // dieser Tab offen ist. Beim Identitäts-Wechsel (Logout/Re-Login) räumt der
  // Hook auf.
  useEffect(() => {
    const id = identity?.aregolandId;
    if (!id) {
      unmountCloudShareHost();
      return;
    }
    mountCloudShareHost(id).catch((err) => {
      console.warn('[Cloud-1254b] Share-Host konnte nicht starten:', err);
    });
    return () => { unmountCloudShareHost(); };
  }, [identity?.aregolandId]);

  // 1146b: Alt-Anfragen-Welt (`aregoland_pending_requests` + `aregoland_request_mode`)
  // einmalig in normale PersistedChats mit „Unbekannt"-Markierung migrieren.
  useEffect(() => { migratePendingRequestsOnce(); }, []);

  // 1167a: Rollback der 1160c-Migration — implizite Stub-Räume (nur Gründer
  // als Mitglied) aus dem Bestand entfernen. Einmalig pro Browser-Profil.
  useEffect(() => { runGroupToSpaceRollbackOnce(); }, []);

  // 4.11: is_child-Backfill für Bestandsdaten — einmalig pro Browser-Profil
  // (Marker `aregoland_is_child_backfill_done`). Sammelt alle Member-IDs ohne
  // is_child-Flag aus `aregoland_spaces` und fragt sie per /is-child/lookup
  // ab. Treffer werden auf den Mitgliedern als `is_child = true` markiert,
  // Nicht-Treffer als `false` (Stale-Schutz wenn ein Mitglied erwachsen
  // geworden ist). Bestätigung erst, wenn der Lookup tatsächlich Antwort
  // gegeben hat — bei Netzfehler bleibt der Marker leer und der Versuch
  // wiederholt sich beim nächsten App-Start.
  useEffect(() => {
    const MARKER = 'aregoland_is_child_backfill_done';
    if (localStorage.getItem(MARKER)) return;
    let cancelled = false;
    (async () => {
      try {
        const raw = localStorage.getItem('aregoland_spaces');
        if (!raw) { localStorage.setItem(MARKER, '1'); return; }
        const spaces: any[] = JSON.parse(raw);
        if (!Array.isArray(spaces) || spaces.length === 0) {
          localStorage.setItem(MARKER, '1');
          return;
        }
        const missing = new Set<string>();
        for (const s of spaces) {
          if (!Array.isArray(s?.members)) continue;
          for (const m of s.members) {
            if (m && typeof m.aregolandId === 'string' && typeof m.is_child !== 'boolean') {
              missing.add(m.aregolandId);
            }
          }
        }
        if (missing.size === 0) { localStorage.setItem(MARKER, '1'); return; }
        const ids = Array.from(missing);
        const result = await lookupIsChild(ids);
        if (cancelled) return;
        if (!result || Object.keys(result).length === 0) {
          // Netzwerk-/Server-Fehler — Marker nicht setzen, beim nächsten Start erneut.
          return;
        }
        let changed = false;
        for (const s of spaces) {
          if (!Array.isArray(s?.members)) continue;
          for (const m of s.members) {
            if (m && typeof m.aregolandId === 'string' && typeof m.is_child !== 'boolean' && Object.prototype.hasOwnProperty.call(result, m.aregolandId)) {
              m.is_child = !!result[m.aregolandId];
              changed = true;
            }
          }
        }
        if (changed) localStorage.setItem('aregoland_spaces', JSON.stringify(spaces));
        localStorage.setItem(MARKER, '1');
      } catch {
        // Defekte Daten — Marker setzen, damit wir nicht endlos retryen.
        localStorage.setItem(MARKER, '1');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Beim Start prüfen ob bereits eine Identität existiert → direkt zum Startscreen
  // Server ist die einzige Wahrheitsquelle — /whoami überschreibt lokale Daten
  useEffect(() => {
    const existing = loadIdentity();
    if (existing) {
      setIdentity(existing);
      // Multi-Profile (1070 Sub c): Legacy-Konto als „Persönlich"-Profil registrieren wenn noch keine Profil-Meta da ist.
      const profiles = ensureProfilesInitialized(existing.aregolandId);
      if (profiles.length > 1) {
        setProfilePicker({ profiles, activeId: getActiveProfileId() });
      }
      // FSK-Status laden — Legacy-Accounts ohne FSK erhalten initFsk
      let fsk = loadFsk();
      if (!fsk) fsk = initFsk();
      setFskStatus(fsk);

      // Server als Wahrheitsquelle: /whoami überschreibt lokale FSK, Abo, Kind-Status.
      // 1137a: 410 = Konto wurde gelöscht → Auto-Reset triggern.
      fetch(`/whoami/${encodeURIComponent(existing.aregolandId)}`)
        .then(r => {
          if (r.status === 410) { triggerAccountAutoReset(); return null; }
          return r.ok ? r.json() : null;
        })
        .then(data => {
          if (data) {
            // FSK-Level vom Server übernehmen, verified/method lokal beibehalten
            const serverFsk: FskLevel = [0, 6, 12, 16, 18].includes(data.fsk_stufe) ? data.fsk_stufe : 0;
            const localVerified = fsk?.verified ?? false;
            const updatedFsk: FskStatus = {
              level: serverFsk,
              verified: localVerified || (serverFsk > 0 && !!fsk?.method),
              verifiedAt: fsk?.verifiedAt ?? null,
              method: fsk?.method ?? null,
            };
            saveFsk(updatedFsk);
            setFskStatus(updatedFsk);

            // Kind-Status vom Server übernehmen
            if (data.guardian_1) setKindStatus(data.guardian_1);
            if (data.guardian_2) setKindStatus(data.guardian_2);
          }
        })
        .catch(() => {}); // Offline: lokale Daten als Fallback

      // Multi-Device-Sync starten (1070 Sub b) — verteilt Kontakte/Blocklist P2P
      // an alle anderen verknüpften Geräte unter demselben EUDI-Hash.
      startDeviceSync().then(() => { initContactSync(); initCalendarSync(); initTasksSync(); initCloudFileSync(); }).catch(() => {});

      // Auth passiert jetzt per WebSocket-Handshake, nicht per HTTP
      const saved = localStorage.getItem("aregoland_start_screen");
      const screenMap: Record<string, string> = {
        community: "spaces",
        chatList: "menschen",
        chats: "menschen",
        people: "menschen",
        contacts: "menschen",
        calls: "menschen",
        connect: "discover",
      };
      const mapped = screenMap[saved ?? ""] ?? saved;
      if (mapped && mapped !== saved) localStorage.setItem("aregoland_start_screen", mapped);
      const validScreens = ["dashboard", "menschen", "calendar", "spaces", "discover", "cloud"];
      if (mapped && validScreens.includes(mapped)) {
        setCurrentScreen(mapped as any);
        setReturnTo("dashboard");
      } else {
        setCurrentScreen("dashboard");
      }
    }
  }, []);

  // Identitaets-Guard: WelcomeScreen darf NIE sichtbar sein wenn lokal eine Identitaet existiert.
  // Schuetzt vor Identitaetsverlust durch fehlerhafte Navigation (z.B. Zurueck aus FSK-Verifizierung).
  useEffect(() => {
    if (currentScreen !== "welcome") return;
    const stored = loadIdentity();
    if (!stored) return;
    if (!identity) setIdentity(stored);
    setCurrentScreen("dashboard");
    setReturnTo("dashboard");
  }, [currentScreen, identity]);

  // Nativer Shell: FCM-Token registrieren (ARE-1052) — No-Op im Browser
  useEffect(() => {
    if (!identity) return;
    let cleanup: (() => void) | null = null;
    import("@/app/lib/native/bridge").then(({ setupNativePushRegistration }) => {
      cleanup = setupNativePushRegistration(identity);
    });
    return () => { cleanup?.(); };
  }, [identity?.aregolandId]);

  // 1228b: Foto-Backup-Manager binden (No-Op im Browser). Hört auf den
  // MediaStore-Observer der nativen Hülle und schiebt neue Aufnahmen durch
  // den bestehenden E2E-Upload-Pfad in den „Aufnahmen"-Top-Ordner.
  useEffect(() => {
    if (!identity) return;
    const cleanup = initPhotoBackupManager(identity);
    return () => cleanup();
  }, [identity?.aregolandId]);

  // Beta-Willkommens-Toast nach Login anzeigen (einmalig)
  useEffect(() => {
    if (identity && sessionStorage.getItem('aregoland_beta_welcome_seen') !== 'true') {
      setShowBetaWelcome(true);
    }
  }, [identity]);

  // Persistenter Inbox-Listener + Online-Presence
  useEffect(() => {
    if (!identity) return;

    // 1263b: Auto-Reconnect mit Exponential-Backoff. Wenn die Verbindung kappt
    // (Mobile-Background, Netz-Blip, Service-Worker-Interferenz), versucht der
    // Client 1s/2s/5s/15s/60s erneut (cap bei 60 s). Bei erfolgreichem Connect
    // joint `onopen` automatisch `inbox:<me>` neu — der Server-Inbox-Join holt
    // anschließend den 24-h-Puffer ab. Ein visibilitychange-Listener triggert
    // beim Foreground sofort einen Re-Check, ohne auf den nächsten Backoff-Tick
    // zu warten.
    const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 15000, 60000] as const;
    let unmounted = false;
    let currentWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;

    const handleOpen = (ws: WebSocket) => {
      reconnectAttempt = 0;
      // Auth-Handshake: Arego-ID + FSK + Kontakte in einer Nachricht
      const fskData = loadFsk();
      const contacts = loadContacts();
      const hideOnline = localStorage.getItem("aregoland_hide_online") !== "false";
      ws.send(JSON.stringify({
        type: 'auth',
        aregolandId: identity.aregolandId,
        displayName: identity.displayName,
        publicKeyJwk: identity.publicKeyJwk,
        fsk_stufe: fskData?.level ?? 0,
        watchIds: contacts.map((c) => c.aregolandId),
        hideOnlineStatus: hideOnline,
        // 1227c: in Tauri-Webview → Session als Aregoland-Desktop registrieren,
        // damit Cross-Device-Bridge-Anfragen anderer Geräte hier landen.
        ...(isAregolandDesktop() ? { client_type: 'aregoland-desktop' } : {}),
      }));

      // 1227c: Cross-Device-Relay-Handler installieren — verarbeitet
      // eingehende `desktop_relay_*`-Nachrichten und antwortet über dieselbe
      // WS. No-Op außerhalb von Tauri.
      installDesktopRelayHandler(ws);

      // Inbox-Room joinen nach Auth
      ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${identity.aregolandId}` }));

      // Aufgabe 1082: cal-sub:<token>-Räume joinen für alle Community-Kalender-Abos.
      // Server pingt diese Räume bei Event-Snapshot-Updates — Client refetcht dann.
      try {
        for (const s of loadCalendarSubscriptions()) {
          if (s?.subToken) ws.send(JSON.stringify({ type: 'join', roomId: `cal-sub:${s.subToken}` }));
        }
        // Beim Connect alle Abos initial auffrischen — falls Server-Updates verpasst wurden.
        refreshAllCalendarSubscriptions().catch(() => {});
      } catch { /* ignore */ }

      // Invite-Registry Heartbeat (alle 2 Tage)
      try {
        const lastHb = localStorage.getItem('aregoland_invite_heartbeat');
        if (!lastHb || Date.now() - new Date(lastHb).getTime() > 2 * 24 * 60 * 60 * 1000) {
          fetch('/invite/heartbeat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ founderId: identity.aregolandId }),
          }).then(() => localStorage.setItem('aregoland_invite_heartbeat', new Date().toISOString())).catch(() => {});
        }
      } catch { /* ignore */ }
    };

    // 1186e: Verwalter hat fremden Kontakt für dieses Konto genehmigt — sowohl WS-Push
    // (`child_contact_approved`) als auch Offline-Queue-Eintrag (`kategorie === 'contact_approved'`)
    // landen hier. Wir speichern den Kontakt lokal, markieren ihn als guardian-approved
    // (sonst filtert der 4.9-Hardlock ihn raus), legen einen PersistedChat an und
    // verbinden den P2P-Room.
    const applyApprovedContact = (payload: { contact_aregoland_id?: unknown; contact_display_name?: unknown; contact_public_key_jwk?: unknown }) => {
      if (!identity) return;
      const contactId = typeof payload.contact_aregoland_id === 'string' ? payload.contact_aregoland_id : null;
      if (!contactId || contactId === identity.aregolandId) return;
      const displayName = typeof payload.contact_display_name === 'string' && payload.contact_display_name
        ? payload.contact_display_name : contactId;
      const publicKeyJwk = (payload.contact_public_key_jwk && typeof payload.contact_public_key_jwk === 'object')
        ? payload.contact_public_key_jwk as JsonWebKey : null;
      markVerwalterApproved(contactId);
      const existingContacts = loadContacts();
      const alreadyKnown = existingContacts.some(c => c.aregolandId === contactId);
      if (!alreadyKnown && publicKeyJwk) {
        saveContact({
          aregolandId: contactId,
          displayName,
          publicKeyJwk,
          addedAt: new Date().toISOString(),
        });
        updateContactStatus(contactId, 'mutual');
      }
      const rid = deriveRoomId(identity.aregolandId, contactId);
      const existingChat = loadPersistedChats().find(c => c.id === contactId);
      if (!existingChat) {
        savePersistedChat({
          id: contactId, name: displayName, avatarUrl: '',
          isGroup: false, lastMessage: '', roomId: rid,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          sortKey: Date.now(), unreadCount: 0,
        });
      }
      manager.connect(rid);
      setContactsVersion(v => v + 1);
      setChatListVersion(v => v + 1);
    };

    const handleMessage = (ws: WebSocket, e: MessageEvent) => {
      try {
        const msg = JSON.parse(e.data as string);

        // Auth-Handshake Antwort
        if (msg.type === 'auth_ok') {
          // Kind-Status vom Server synchronisieren (Server = Wahrheitsquelle)
          try {
            const idRaw = localStorage.getItem('aregoland_identity');
            if (idRaw) {
              const id = JSON.parse(idRaw);
              const serverIstKind = !!msg.is_child;
              if (id.is_child !== serverIstKind) {
                id.is_child = serverIstKind;
                if (!serverIstKind) {
                  delete id.accountType;
                  id.guardians = [];
                } else {
                  id.guardians = msg.guardians ?? [];
                }
                localStorage.setItem('aregoland_identity', JSON.stringify(id));
              }
            }
          } catch {}

          // Initiale Presence-Daten aus Auth-Antwort
          if (msg.statuses) {
            setOnlineContacts((prev) => {
              const next = new Set(prev);
              for (const [id, online] of Object.entries(msg.statuses)) {
                if (online === true) next.add(id); else next.delete(id);
              }
              return next;
            });
            setHiddenStatusContacts((prev) => {
              const next = new Set(prev);
              for (const [id, online] of Object.entries(msg.statuses)) {
                if (online === null) next.add(id); else next.delete(id);
              }
              return next;
            });
          }

          // 1158f: Verknüpfte Kinder lokal cachen — Quelle für Eltern-Sicht auf
          // Kind-RoomTasks (Aggregator, Räume-Tab, Kalender-Bridge).
          saveLinkedChildrenFromServer(msg.linked_children);

          // Familien-Kontakte automatisch anlegen (Verwalter <-> Kind)
          console.log('[App] auth_ok family_contacts:', msg.family_contacts?.length ?? 0, msg.family_contacts);
          if (Array.isArray(msg.family_contacts) && msg.family_contacts.length > 0 && identity) {
            const existingContacts = loadContacts();
            let changed = false;
            for (const fc of msg.family_contacts) {
              console.log('[App] family_contact prüfe:', fc.aregolandId, 'key?', !!fc.publicKeyJwk);
              if (!fc.aregolandId || !fc.publicKeyJwk || fc.aregolandId === identity.aregolandId) continue;
              // FSK-Hardlock: jeder Familie-Kontakt aus dem auth_ok-Sync gilt als guardians-genehmigt (Aufgabe 1021k).
              markVerwalterApproved(fc.aregolandId);
              const exists = existingContacts.some(c => c.aregolandId === fc.aregolandId);
              if (!exists) {
                // Kontakt speichern
                saveContact({
                  aregolandId: fc.aregolandId,
                  displayName: fc.displayName || fc.aregolandId,
                  publicKeyJwk: fc.publicKeyJwk,
                  addedAt: new Date().toISOString(),
                });
                // Status: mutual (Familie)
                updateContactStatus(fc.aregolandId, 'mutual');
                // Kategorie: Familie
                try {
                  const cats = JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}');
                  cats[fc.aregolandId] = ['family'];
                  localStorage.setItem('aregoland_contact_categories', JSON.stringify(cats));
                } catch {}
                // PersistedChat anlegen
                const rid = deriveRoomId(identity.aregolandId, fc.aregolandId);
                const existingChat = loadPersistedChats().find(c => c.id === fc.aregolandId);
                if (!existingChat) {
                  savePersistedChat({
                    id: fc.aregolandId, name: fc.displayName || fc.aregolandId, avatarUrl: '',
                    isGroup: false, lastMessage: '', roomId: rid,
                    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    sortKey: Date.now(), unreadCount: 0,
                  });
                }
                manager.connect(rid);
                changed = true;
              }
            }
            if (changed) {
              setContactsVersion(v => v + 1);
              setChatListVersion(v => v + 1);
            }
          }

          // Offline-Queue: Ausstehende Verwalter-Einstellungen abholen (Kind-Konten)
          if (identity && msg.is_child) {
            const ts = new Date().toISOString();
            signData(getSigningKey(identity), identity.aregolandId + 'pending' + ts).then(sig => {
              const params = new URLSearchParams({ requester_id: identity.aregolandId, signature: sig, timestamp: ts });
              fetch(`/child-settings/pending/${encodeURIComponent(identity.aregolandId)}?${params}`)
                .then(r => r.ok ? r.json() : null)
                .then(data => {
                  if (data?.pending?.length) {
                    for (const entry of data.pending) {
                      // Aufgabe 1083: visible_spaces — payload als JSON-Whitelist persistieren.
                      if (entry.kategorie === 'visible_spaces' && typeof entry.payload_encrypted === 'string' && entry.payload_encrypted) {
                        try {
                          const parsed = JSON.parse(entry.payload_encrypted);
                          if (Array.isArray(parsed)) {
                            saveVisibleSpaceIds(parsed.filter((x: unknown): x is string => typeof x === 'string'));
                          }
                        } catch { /* ignore */ }
                      }
                      // 1186e: Verwalter hat fremden Kontakt offline genehmigt — Kontakt + Approval anwenden.
                      if (entry.kategorie === 'contact_approved' && typeof entry.payload_encrypted === 'string' && entry.payload_encrypted) {
                        try {
                          const parsed = JSON.parse(entry.payload_encrypted);
                          applyApprovedContact(parsed);
                        } catch { /* ignore */ }
                      }
                      window.dispatchEvent(new CustomEvent('aregoland-child-settings-update', {
                        detail: { type: 'child_settings_update', child_id: identity.aregolandId, kategorie: entry.kategorie, guardian_id: entry.guardian_id, payload_encrypted: entry.payload_encrypted },
                      }));
                    }
                  }
                }).catch(() => {});
            }).catch(() => {});
          }

          // Aufgabe 1209: Beim Reconnect Erben-Übergabe-Status für alle bekannten
          // Spaces synchronisieren — fängt Offline-verpasste Server-Pushes ab.
          try {
            const SPACES_KEY = 'aregoland_spaces';
            const existingSpaces: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            const spaceIds = existingSpaces.map((s: any) => s.id).filter(Boolean);
            if (spaceIds.length) {
              fetchFounderDeletionStatus(spaceIds).then(deletions => {
                const fresh: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
                let dirty = false;
                for (const s of fresh) {
                  const fd = deletions[s.id];
                  if (fd) {
                    const nextFd = {
                      oldFounderId: fd.old_founder_id,
                      founderDeletedAt: fd.founder_deleted_at,
                      graceEndsAt: fd.grace_ends_at,
                      currentHeirIndex: fd.current_heir_index ?? 0,
                      currentHeirWindowEndsAt: fd.current_heir_window_ends_at,
                      reason: fd.reason ?? 'unpaid',
                    };
                    const cur = s.founderDeletion;
                    if (!cur
                      || cur.currentHeirIndex !== nextFd.currentHeirIndex
                      || cur.currentHeirWindowEndsAt !== nextFd.currentHeirWindowEndsAt
                      || cur.graceEndsAt !== nextFd.graceEndsAt) {
                      s.founderDeletion = nextFd;
                      dirty = true;
                    }
                  } else if (s.founderDeletion) {
                    delete s.founderDeletion;
                    dirty = true;
                  }
                }
                if (dirty) {
                  localStorage.setItem(SPACES_KEY, JSON.stringify(fresh));
                  notifySpacesChanged();
                }
              }).catch(() => {});
            }
          } catch {}

          return;
        }

        if (msg.type === 'auth_error') {
          console.error('Auth fehlgeschlagen:', msg.error, msg.message);
          // 1137a: Server hat das Konto verworfen — lokal aufräumen, Welcome zeigen.
          if (msg.error === 'account_deleted') {
            triggerAccountAutoReset();
          }
          return;
        }

        // 1137a: Server-seitiger Lösch-Ping an alle online verbundenen Geräte
        // unter dem gemeinsamen EUDI-Hash. Direkter Auto-Reset, kein zweiter
        // Roundtrip nötig.
        if (msg.type === 'account_deleted') {
          triggerAccountAutoReset();
          return;
        }

        // Aufgabe 1175b: Hauptgerät-Markierung wurde gewechselt — Server pusht
        // den neuen Träger an alle online verknüpften Geräte. Lokales Flag
        // anpassen, damit `getMyMainDevice()` korrekt antwortet, und ein Event
        // dispatchen, damit die DevicesTab-UI live reagieren kann.
        if (msg.type === 'main_device_changed') {
          const mainId = typeof msg.main_aregoland_id === 'string' ? msg.main_aregoland_id : null;
          applyMainDeviceFlag(mainId);
          window.dispatchEvent(new CustomEvent('aregoland-main-device-changed', {
            detail: {
              mainAregolandId: mainId,
              timestamp: msg.timestamp ?? new Date().toISOString(),
            },
          }));
          return;
        }

        // Aufgabe 1226a: Wolke-Speicher-Modus eines verknüpften Geräts wurde
        // umgestellt. Lokale UI (DevicesTab) refresht über den CustomEvent.
        if (msg.type === 'cloud_device_mode_changed') {
          window.dispatchEvent(new CustomEvent('aregoland-cloud-device-mode-changed', {
            detail: {
              targetAregolandId: msg.target_aregoland_id,
              mode: msg.mode,
              timestamp: msg.timestamp ?? new Date().toISOString(),
            },
          }));
          return;
        }

        // 1227c: PC-Wolke ist wieder online. Server hat unsere bei
        // Cross-Device-Upload/-Download gepufferte Anfrage abgespult; das
        // UI (CloudScreen / SpaceCloudTab) hört auf das Event und kann
        // gespeicherte Anfragen erneut auslösen.
        if (msg.type === 'desktop_back_online') {
          window.dispatchEvent(new CustomEvent('aregoland-desktop-back-online', {
            detail: {
              owner: msg.owner,
              requestId: msg.request_id,
              op: msg.op,
              storageKey: msg.storage_key,
              queuedAt: msg.queued_at,
            },
          }));
          return;
        }

        // 1175c: Sender-Key-Share von einem anderen Raum-Mitglied empfangen.
        // Server hat den Envelope unverändert relayt — wir entschlüsseln mit
        // unserer 1:1-libsignal-Session und persistieren den AES-Sender-Key.
        if (msg.type === 'space_sender_key_share' && msg.payload && identity) {
          handleIncomingSenderKeyShare(msg.payload, identity.aregolandId).catch(err => {
            console.warn('[sender-keys] incoming share handler failed', err);
          });
          return;
        }

        // Sub f (Aufgabe 1070): Intrusion-Alert vom Server. Wird live an alle online
        // verknüpften Geräte des Eigentümers gepusht und nicht persistiert.
        if (msg.type === 'intrusion_alert') {
          window.dispatchEvent(new CustomEvent('aregoland-intrusion-alert', {
            detail: {
              targetAregolandId: msg.target_aregoland_id ?? null,
              timestamp: msg.timestamp ?? new Date().toISOString(),
              reason: msg.reason ?? 'unknown',
              ip: msg.source?.ip ?? null,
              userAgent: msg.source?.user_agent ?? null,
            },
          }));
          return;
        }

        if (msg.type === 'presence_update' && msg.statuses) {
          setOnlineContacts((prev) => {
            const next = new Set(prev);
            for (const [id, online] of Object.entries(msg.statuses)) {
              if (online === true) next.add(id); else next.delete(id);
            }
            return next;
          });
          setHiddenStatusContacts((prev) => {
            const next = new Set(prev);
            for (const [id, online] of Object.entries(msg.statuses)) {
              if (online === null) next.add(id); else next.delete(id);
            }
            return next;
          });
          return;
        }

        // Kind-Eltern-Verknuepfung — Toast anzeigen (Dedup: nur einmal pro child_id/parent_id)
        if (msg.type === 'child_linked') {
          const dedupKey = `child_linked_${msg.child_id ?? ''}_${msg.parent_id ?? ''}`;
          if (sessionStorage.getItem(dedupKey)) return; // Bereits verarbeitet
          sessionStorage.setItem(dedupKey, '1');

          if (msg.role === 'child' && msg.parent_id) {
            // Kind: Verwalter lokal speichern
            setKindStatus(msg.parent_id);
          }

          // Automatisch als Kontakte verknüpfen — eigene Identität an Gegenseite senden
          const currentId = identity ?? loadIdentity();
          if (currentId) {
            const targetId = msg.role === 'parent' ? msg.child_id : msg.parent_id;
            if (targetId) {
              const myPayload = createSharePayload(currentId, 24 * 60 * 60 * 1000);
              const proto = location.protocol === 'https:' ? 'wss' : 'ws';
              const reverseWs = new WebSocket(`${proto}://${location.host}/ws-signal`);
              reverseWs.onopen = () => {
                reverseWs.send(JSON.stringify({ type: 'join', roomId: `inbox:${targetId}` }));
                reverseWs.send(JSON.stringify({ type: 'contact_reverse', payload: encodePayload(myPayload), family: true }));
                setTimeout(() => reverseWs.close(), 3000);
              };
              reverseWs.onerror = () => reverseWs.close();
            }
          }

          // Toast anzeigen
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-green-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
          toastEl.textContent = msg.role === 'parent'
            ? 'Kind erfolgreich verkn\u00fcpft'
            : 'Du wurdest mit einem Elternteil verkn\u00fcpft';
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 4000);
          return;
        }

        // Kind-Aktionsanfrage — Verwalter bekommt Toast zum Zulassen/Ablehnen
        // Toast wird via createElement + textContent aufgebaut, damit Felder aus
        // eingehenden WS-Nachrichten (child_id, details, action) kein HTML/JS
        // im Verwalter-Browser ausführen können.
        if (msg.type === 'child_action_request' && msg.child_id) {
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-3 rounded-xl shadow-2xl text-sm font-medium max-w-sm text-center space-y-2';

          const messageEl = document.createElement('p');
          messageEl.appendChild(document.createTextNode(`${msg.child_id} m\u00f6chte: `));
          const detailsEl = document.createElement('strong');
          detailsEl.textContent = msg.details ?? msg.action ?? '';
          messageEl.appendChild(detailsEl);
          toastEl.appendChild(messageEl);

          const buttonRow = document.createElement('div');
          buttonRow.style.display = 'flex';
          buttonRow.style.gap = '8px';
          buttonRow.style.justifyContent = 'center';

          const allowBtn = document.createElement('button');
          allowBtn.textContent = 'Zulassen';
          allowBtn.style.cssText = 'padding:6px 16px;border-radius:8px;background:#16a34a;color:white;font-weight:600;border:none;cursor:pointer';

          const denyBtn = document.createElement('button');
          denyBtn.textContent = 'Ablehnen';
          denyBtn.style.cssText = 'padding:6px 16px;border-radius:8px;background:#dc2626;color:white;font-weight:600;border:none;cursor:pointer';

          buttonRow.appendChild(allowBtn);
          buttonRow.appendChild(denyBtn);
          toastEl.appendChild(buttonRow);

          document.body.appendChild(toastEl);
          const respond = (approved: boolean) => {
            ws.send(JSON.stringify({ type: 'child_action_response', child_id: msg.child_id, request_id: msg.request_id, approved, action: msg.action }));
            toastEl.remove();
          };
          allowBtn.addEventListener('click', () => respond(true));
          denyBtn.addEventListener('click', () => respond(false));
          setTimeout(() => toastEl.remove(), 30000);
          return;
        }

        // Kind bekommt Antwort auf Aktionsanfrage
        if (msg.type === 'child_action_response') {
          const toastEl = document.createElement('div');
          toastEl.className = `fixed top-4 left-1/2 -translate-x-1/2 z-50 ${msg.approved ? 'bg-green-600' : 'bg-red-600'} text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center`;
          toastEl.textContent = msg.approved ? 'Dein Verwalter hat die Aktion erlaubt.' : 'Dein Verwalter hat die Aktion abgelehnt.';
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 4000);
          return;
        }

        // Verwalter: Kind hat FSK hochgestuft
        if (msg.type === 'child_fsk_upgraded' && msg.child_id) {
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
          toastEl.textContent = `Dein Kind hat sich auf FSK ${msg.new_fsk} hochgestuft.`;
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 5000);
          return;
        }

        // Kind: Verwalter hat Profil aktualisiert (legacy)
        if (msg.type === 'child_profile_updated') {
          try {
            const profile = JSON.parse(localStorage.getItem('aregoland_profile') ?? '{}');
            if (msg.firstName !== undefined) profile.firstName = msg.firstName;
            if (msg.lastName !== undefined) profile.lastName = msg.lastName;
            if (msg.nickname !== undefined) profile.nickname = msg.nickname;
            localStorage.setItem('aregoland_profile', JSON.stringify(profile));
            const idRaw = localStorage.getItem('aregoland_identity');
            if (idRaw) {
              const id = JSON.parse(idRaw);
              const fullName = [msg.firstName, msg.lastName].filter(Boolean).join(' ');
              if (fullName) id.displayName = fullName;
              localStorage.setItem('aregoland_identity', JSON.stringify(id));
            }
            window.dispatchEvent(new Event('aregoland-profile-updated'));
          } catch {}
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
          toastEl.textContent = 'Dein Verwalter hat deinen Namen ge\u00e4ndert.';
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 4000);
          return;
        }

        // Kind/Verwalter: Vollständiges Profil-Sync vom Verwalter
        if (msg.type === 'child_profile_sync' && msg.child_id && msg.profile) {
          // ACK sofort senden damit Server die Nachricht als zugestellt markiert
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'child_profile_sync_ack', child_id: msg.child_id }));
          }
          const isMe = identity && msg.child_id === identity.aregolandId;
          if (isMe) {
            // Ich bin das Kind — Profil übernehmen
            try {
              const current = JSON.parse(localStorage.getItem('aregoland_profile') ?? '{}');
              const p = msg.profile;
              if (p.firstName !== undefined) current.firstName = p.firstName;
              if (p.lastName !== undefined) current.lastName = p.lastName;
              if (p.nickname !== undefined) current.nickname = p.nickname;
              if (p.status !== undefined) current.status = p.status;
              if (p.addresses !== undefined) current.addresses = p.addresses;
              if (p.socialLinks !== undefined) current.socialLinks = p.socialLinks;
              if (p.contactEntries !== undefined) current.contactEntries = p.contactEntries;
              if (p.avatarBase64 !== undefined) current.avatarBase64 = p.avatarBase64;
              localStorage.setItem('aregoland_profile', JSON.stringify(current));
              const idRaw = localStorage.getItem('aregoland_identity');
              if (idRaw) {
                const id = JSON.parse(idRaw);
                const fullName = [p.firstName, p.lastName].filter(Boolean).join(' ');
                if (fullName) id.displayName = fullName;
                localStorage.setItem('aregoland_identity', JSON.stringify(id));
              }
              window.dispatchEvent(new Event('aregoland-profile-updated'));
            } catch {}
            const toastEl = document.createElement('div');
            toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
            toastEl.textContent = 'Dein Verwalter hat dein Profil aktualisiert.';
            document.body.appendChild(toastEl);
            setTimeout(() => toastEl.remove(), 4000);
          } else {
            // Ich bin der andere Verwalter — Kind-Profil lokal speichern
            try {
              const childProfiles = JSON.parse(localStorage.getItem('aregoland_child_profiles') ?? '{}');
              childProfiles[msg.child_id] = { ...childProfiles[msg.child_id], ...msg.profile, updatedAt: new Date().toISOString() };
              localStorage.setItem('aregoland_child_profiles', JSON.stringify(childProfiles));
              window.dispatchEvent(new Event('aregoland-child-profile-updated'));
            } catch {}
          }
          return;
        }

        // Aufgabe 1209: Erben-Übergabe-Push vom Server. Broadcasts gehen an
        // alle Online-User — wir filtern lokal anhand der eigenen Space-Liste.
        // Vier Push-Typen, alle mit space_id:
        //   - space_founder_deleted: 60-Tage-Frist beginnt
        //   - space_heir_advanced:   nächster Erbe ist dran (Window verstrichen
        //                             oder vorheriger hat abgelehnt)
        //   - space_heir_accepted:   neuer Founder steht fest
        //   - space_grace_expired:   60 Tage vorbei, Raum wird gelöscht
        if (msg.type === 'space_founder_deleted' && msg.space_id) {
          try {
            const SPACES_KEY = 'aregoland_spaces';
            const existing: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            const idx = existing.findIndex((s: any) => s.id === msg.space_id);
            if (idx >= 0) {
              existing[idx] = {
                ...existing[idx],
                founderDeletion: {
                  oldFounderId: msg.old_founder_id,
                  founderDeletedAt: msg.founder_deleted_at,
                  graceEndsAt: msg.grace_ends_at,
                  currentHeirIndex: msg.current_heir_index ?? 0,
                  currentHeirWindowEndsAt: msg.current_heir_window_ends_at,
                  reason: msg.reason ?? 'unpaid',
                },
              };
              localStorage.setItem(SPACES_KEY, JSON.stringify(existing));
              notifySpacesChanged();
              const spaceName = existing[idx]?.name || 'Aregoland';
              try {
                if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                  new Notification(spaceName, {
                    body: `Der Gründer wurde gelöscht. 60-Tage-Übergabe-Frist gestartet.`,
                    tag: `space-founder-deleted-${msg.space_id}`,
                  });
                }
              } catch {}
            }
          } catch {}
          return;
        }
        if (msg.type === 'space_heir_advanced' && msg.space_id) {
          try {
            const SPACES_KEY = 'aregoland_spaces';
            const existing: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            const idx = existing.findIndex((s: any) => s.id === msg.space_id);
            if (idx >= 0 && existing[idx]?.founderDeletion) {
              existing[idx] = {
                ...existing[idx],
                founderDeletion: {
                  ...existing[idx].founderDeletion,
                  currentHeirIndex: msg.current_heir_index,
                  currentHeirWindowEndsAt: msg.current_heir_window_ends_at,
                  graceEndsAt: msg.grace_ends_at ?? existing[idx].founderDeletion.graceEndsAt,
                },
              };
              localStorage.setItem(SPACES_KEY, JSON.stringify(existing));
              notifySpacesChanged();
            }
          } catch {}
          return;
        }
        if (msg.type === 'space_heir_accepted' && msg.space_id) {
          try {
            const SPACES_KEY = 'aregoland_spaces';
            const existing: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            const idx = existing.findIndex((s: any) => s.id === msg.space_id);
            if (idx >= 0) {
              const newFounderId = msg.new_founder_id;
              const oldFounderId = msg.old_founder_id ?? existing[idx]?.founderDeletion?.oldFounderId;
              existing[idx] = {
                ...existing[idx],
                founderId: newFounderId,
                members: (existing[idx].members ?? []).map((m: any) => {
                  if (m.aregolandId === newFounderId) return { ...m, role: 'founder' };
                  if (m.aregolandId === oldFounderId) return { ...m, role: 'admin' };
                  return m;
                }),
                founderDeletion: undefined,
              };
              delete existing[idx].founderDeletion;
              localStorage.setItem(SPACES_KEY, JSON.stringify(existing));
              notifySpacesChanged();
              const spaceName = existing[idx]?.name || 'Aregoland';
              const isMe = identity?.aregolandId === newFounderId;
              try {
                if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                  new Notification(spaceName, {
                    body: isMe
                      ? `Du hast die Gründerschaft von ${spaceName} übernommen.`
                      : `Die Gründerschaft von ${spaceName} wurde übergeben.`,
                    tag: `space-heir-accepted-${msg.space_id}`,
                  });
                }
              } catch {}
            }
          } catch {}
          return;
        }
        if (msg.type === 'space_grace_expired' && msg.space_id) {
          try {
            const SPACES_KEY = 'aregoland_spaces';
            const DELETED_KEY = 'aregoland_deleted_spaces';
            const existing: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            const filtered = existing.filter((s: any) => s.id !== msg.space_id);
            if (filtered.length !== existing.length) {
              const spaceName = existing.find((s: any) => s.id === msg.space_id)?.name || 'Aregoland';
              localStorage.setItem(SPACES_KEY, JSON.stringify(filtered));
              const deletedList: string[] = JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]');
              if (!deletedList.includes(msg.space_id)) deletedList.push(msg.space_id);
              localStorage.setItem(DELETED_KEY, JSON.stringify(deletedList));
              notifySpacesChanged();
              try {
                if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                  new Notification(spaceName, {
                    body: `Niemand hat die Gründerschaft übernommen. ${spaceName} wurde gelöscht.`,
                    tag: `space-grace-expired-${msg.space_id}`,
                  });
                }
              } catch {}
            }
          } catch {}
          return;
        }

        // Aufgabe 1178b: Slug-Aktivierung/Ablehnung. SpacesScreen lauscht auf das
        // CustomEvent und refetcht den URL-Antrag-Stand für den passenden Space.
        // payload: { space_id, status: 'approved' | 'rejected', slug, html_url?, reason? }
        if (msg.type === 'space_url_status' && msg.space_id) {
          try {
            window.dispatchEvent(new CustomEvent('aregoland-space-url-status', {
              detail: {
                space_id: msg.space_id,
                status: msg.status,
                slug: msg.slug,
                html_url: msg.html_url ?? null,
                reason: msg.reason ?? null,
              },
            }));
          } catch {}
          const toastEl = document.createElement('div');
          if (msg.status === 'approved' && msg.slug) {
            toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-green-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-sm text-center';
            toastEl.textContent = `Deine öffentliche URL ist aktiv: aregoland.eu/${msg.slug}`;
          } else if (msg.status === 'rejected') {
            toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-red-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-sm text-center';
            toastEl.textContent = msg.reason
              ? `Dein URL-Antrag wurde abgelehnt: ${msg.reason}`
              : 'Dein URL-Antrag wurde abgelehnt.';
          } else {
            return;
          }
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 6000);
          return;
        }

        // 1217c: Haus-Knoten — neue Registrierung / Widerruf. Server schickt
        // den Event nur an den Setzer/Widerrufer. SpacesScreen hört auf die
        // CustomEvents und refresht seine Knoten-Liste live.
        if (msg.type === 'space_node_registered' && msg.node) {
          window.dispatchEvent(new CustomEvent('aregoland-space-node-registered', {
            detail: { node: msg.node },
          }));
          return;
        }
        if (msg.type === 'space_node_revoked' && msg.id && msg.space_id) {
          window.dispatchEvent(new CustomEvent('aregoland-space-node-revoked', {
            detail: { id: msg.id, space_id: msg.space_id, revoked_at: msg.revoked_at ?? null },
          }));
          return;
        }

        // Verwalter: Kind hat eigene Felder bearbeitet (Nickname, Social Media ab FSK 16)
        if (msg.type === 'child_profile_self_edit' && msg.child_id && msg.profile) {
          try {
            const childProfiles = JSON.parse(localStorage.getItem('aregoland_child_profiles') ?? '{}');
            const existing = childProfiles[msg.child_id] ?? {};
            if (msg.profile.nickname !== undefined) existing.nickname = msg.profile.nickname;
            if (msg.profile.socialLinks !== undefined) existing.socialLinks = msg.profile.socialLinks;
            if (msg.profile.contactEntries !== undefined) existing.contactEntries = msg.profile.contactEntries;
            existing.updatedAt = new Date().toISOString();
            childProfiles[msg.child_id] = existing;
            localStorage.setItem('aregoland_child_profiles', JSON.stringify(childProfiles));
            window.dispatchEvent(new Event('aregoland-child-profile-updated'));
          } catch {}
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
          toastEl.textContent = 'Dein Kind hat sein Profil bearbeitet.';
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 4000);
          return;
        }

        // Kind: FSK 18 — Loslösung vom Verwalter
        if (msg.type === 'child_detached') {
          const isMe = identity && msg.child_id === identity.aregolandId;
          if (isMe) {
            // Eigenes Konto: Verwalter-Daten entfernen
            try {
              const idRaw = localStorage.getItem('aregoland_identity');
              if (idRaw) {
                const id = JSON.parse(idRaw);
                delete id.is_child;
                id.guardians = [];
                id.accountType = 'adult';
                localStorage.setItem('aregoland_identity', JSON.stringify(id));
              }
              window.dispatchEvent(new Event('aregoland-profile-updated'));
            } catch {}
            const toastEl = document.createElement('div');
            toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-green-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
            toastEl.textContent = 'Du bist jetzt volljährig — dein Konto ist eigenständig!';
            document.body.appendChild(toastEl);
            setTimeout(() => toastEl.remove(), 6000);
          } else {
            // Verwalter: Kind aus linkedChildren entfernen
            try {
              const childProfiles = JSON.parse(localStorage.getItem('aregoland_child_profiles') ?? '{}');
              delete childProfiles[msg.child_id];
              localStorage.setItem('aregoland_child_profiles', JSON.stringify(childProfiles));
              window.dispatchEvent(new Event('aregoland-child-profile-updated'));
            } catch {}
            const toastEl = document.createElement('div');
            toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
            toastEl.textContent = `Dein Kind (FSK ${msg.new_fsk}) ist jetzt eigenständig.`;
            document.body.appendChild(toastEl);
            setTimeout(() => toastEl.remove(), 5000);
          }
          return;
        }

        // Kind: Verwalter hat fremden Kontakt genehmigt (1186e — Verwalter-Inbox-Approve-Flow)
        if (msg.type === 'child_contact_approved' && typeof msg.contact_aregoland_id === 'string') {
          applyApprovedContact(msg);
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-green-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
          toastEl.textContent = `Dein Verwalter hat ${msg.contact_display_name || msg.contact_aregoland_id} als Kontakt freigegeben.`;
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 4000);
          return;
        }

        // Kind: Verwalter hat Einstellung geaendert (child_settings_update)
        if (msg.type === 'child_settings_update' && msg.child_id && msg.kategorie) {
          // Aufgabe 1083: visible_spaces \u2014 payload ist JSON-Array von Space-IDs (Whitelist).
          if (msg.kategorie === 'visible_spaces' && typeof msg.payload_encrypted === 'string' && msg.payload_encrypted) {
            try {
              const parsed = JSON.parse(msg.payload_encrypted);
              if (Array.isArray(parsed)) {
                saveVisibleSpaceIds(parsed.filter((x: unknown): x is string => typeof x === 'string'));
              }
            } catch { /* ignore \u2014 falsches Format */ }
          }
          window.dispatchEvent(new CustomEvent('aregoland-child-settings-update', { detail: msg }));
          const toastEl = document.createElement('div');
          toastEl.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-blue-600 text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center';
          toastEl.textContent = `Dein Verwalter hat eine Einstellung ge\u00e4ndert (${msg.kategorie}).`;
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 4000);
          return;
        }

        // Verwalter: Kind hat Verwalter-Zugriff geaendert (Selbstbestimmung ab FSK 16)
        if (msg.type === 'guardian_access_changed' && msg.child_id !== undefined) {
          window.dispatchEvent(new CustomEvent('aregoland-guardian-access-changed', { detail: msg }));
          const toastEl = document.createElement('div');
          toastEl.className = `fixed top-4 left-1/2 -translate-x-1/2 z-50 ${msg.guardian_settings_allowed ? 'bg-green-600' : 'bg-orange-600'} text-white px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium max-w-xs text-center`;
          toastEl.textContent = msg.guardian_settings_allowed
            ? 'Dein Kind hat Verwalter-Einstellungen wieder aktiviert.'
            : 'Dein Kind hat Verwalter-Einstellungen deaktiviert.';
          document.body.appendChild(toastEl);
          setTimeout(() => toastEl.remove(), 5000);
          return;
        }

        // Kontakt-Entfernung über Inbox empfangen
        if (msg.type === 'contact_removed' && typeof msg.aregolandId === 'string') {
          const removedId = msg.aregolandId;
          const name = msg.displayName ?? removedId;
          const rid = identity ? deriveRoomId(identity.aregolandId, removedId) : null;
          handleContactRemovedByPeer(removedId, name, rid);
          return;
        }

        // Beitrittsanfrage empfangen (Gründer)
        if (msg.type === 'join_request' && typeof msg.user_name === 'string') {
          const reqSpaceId = msg.space_id;
          const reqUserId = msg.user_id;
          const reqUserName = msg.user_name || msg.user_id;
          setToast({
            text: `Neue Beitrittsanfrage von ${reqUserName}`,
            type: 'info',
            onClick: () => {
              setSpaceDeepLink({ spaceId: reqSpaceId, tab: 'members' });
              setCurrentScreen('spaces');
              setToast(null);
            },
            actionLabel: 'Annehmen',
            onAction: async () => {
              if (!identity) return;
              // Space-Name aus localStorage holen
              try {
                const spaces: any[] = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]');
                const sp = spaces.find((s: any) => s.id === reqSpaceId);
                await fetch('/join-request/respond', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    user_id: reqUserId, space_id: reqSpaceId,
                    gruender_id: identity.aregolandId, action: 'approve',
                    space_name: sp?.name ?? '', space_template: sp?.template ?? 'community',
                    space_description: sp?.description ?? '', gruender_name: identity.displayName,
                  }),
                });
                // Mitglied lokal hinzufügen
                if (sp) {
                  sp.members = [...(sp.members ?? []), { aregolandId: reqUserId, displayName: reqUserName, role: 'guest', joinedAt: new Date().toISOString() }];
                  localStorage.setItem('aregoland_spaces', JSON.stringify(spaces));
                  notifySpacesChanged();
                }
              } catch { /* ignore */ }
              setToast(null);
            },
          });
          return;
        }

        // Beitrittsantwort empfangen (Antragsteller)
        if (msg.type === 'join_response' && typeof msg.space_id === 'string') {
          const spaceName = msg.space_name || 'Space';
          if (msg.action === 'approve') {
            // Space lokal anlegen
            try {
              const SPACES_KEY = 'aregoland_spaces';
              const existing: unknown[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
              if (!existing.some((s: any) => s.id === msg.space_id) && identity) {
                const members: any[] = [];
                if (msg.gruender_id && msg.gruender_name) {
                  members.push({
                    aregolandId: msg.gruender_id,
                    displayName: msg.gruender_name,
                    role: 'founder',
                    joinedAt: new Date().toISOString(),
                  });
                }
                members.push({
                  aregolandId: identity.aregolandId,
                  displayName: identity.displayName,
                  role: 'guest',
                  joinedAt: new Date().toISOString(),
                });
                const newSpace = {
                  id: msg.space_id,
                  name: spaceName,
                  description: msg.space_description ?? '',
                  template: msg.space_template ?? 'community',
                  color: 'from-purple-600 to-fuchsia-500',
                  identityRule: 'nickname',
                  founderId: msg.gruender_id ?? '',
                  members,
                  posts: [], channels: [], rooms: [], customRoles: [],
                  tags: [],
                  createdAt: new Date().toISOString(),
                  visibility: 'public',
                  // Aufgabe 1170a: Beitrittsanfrage angenommen — bis der erste
                  // Sync-Payload vom Gründer kommt, sieht der neue Joiner alle
                  // Features (keine Regression). LWW-Sync überschreibt später.
                  features: {
                    channels: true, rooms: true, tasks: true, events: true,
                    news: true, timetable: true, absence: true, customRoles: true,
                    fsk: true, publicVisibility: true, identityRule: true,
                  },
                };
                existing.push(newSpace);
                localStorage.setItem(SPACES_KEY, JSON.stringify(existing));
                notifySpacesChanged();
              }
            } catch { /* ignore */ }
            removePendingRequest(msg.space_id);
            const approvedSpaceId = msg.space_id;
            setToast({
              text: `Deine Anfrage für „${spaceName}" wurde angenommen`,
              type: 'info',
              onClick: () => {
                setSpaceDeepLink({ spaceId: approvedSpaceId, tab: 'overview' });
                setCurrentScreen('spaces');
                setToast(null);
              },
            });
          } else {
            removePendingRequest(msg.space_id);
            setToast({
              text: `Deine Anfrage für „${spaceName}" wurde abgelehnt`,
              type: 'warning',
              onClick: () => {
                setCurrentScreen('spaces');
                setToast(null);
              },
            });
          }
          return;
        }

        // Space-Sync-Request von Mitglied — Founder antwortet mit vollständigen Daten
        if (msg.type === 'space_sync_request' && typeof msg.requester_id === 'string' && typeof msg.space_id === 'string') {
          try {
            const SPACES_KEY = 'aregoland_spaces';
            const APPEARANCE_KEY = 'aregoland_space_appearance';
            const spaces: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            // Gossip: Jedes Mitglied kann antworten (nicht nur Founder)
            const space = spaces.find((s: any) => s.id === msg.space_id);
            if (space) {
              const appearance = (() => { try { const all = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? '{}'); return all[space.id] ?? undefined; } catch { return undefined; } })();
              const payload: SpaceSyncPayload = {
                space_id: space.id,
                name: space.name,
                description: space.description ?? '',
                template: space.template,
                color: space.color,
                identityRule: space.identityRule ?? 'nickname',
                founderId: space.founderId,
                members: (space.members ?? []).map((m: any) => ({ aregolandId: m.aregolandId, displayName: m.displayName, role: m.role, joinedAt: m.joinedAt })),
                channels: (space.channels ?? []).map((ch: any) => ({ id: ch.id, spaceId: ch.spaceId, name: ch.name, isGlobal: ch.isGlobal, readRoles: ch.readRoles, writeRoles: ch.writeRoles, membersVisible: ch.membersVisible, createdAt: ch.createdAt })),
                customRoles: space.customRoles ?? [],
                // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben noch `subrooms`.
                // Aufgabe 1195b: parentRoomId für rekursive Verschachtelung mit übertragen.
                // Aufgabe 1196b: orgVisibility mit-syncen, fehlend → Default
                // 'house_members' beim Empfänger (Migration in lib/org-tree.ts).
                rooms: ((space.rooms ?? space.subrooms) ?? []).map((sr: any) => ({ id: sr.id, spaceId: sr.spaceId, name: sr.name, creatorId: sr.creatorId, memberIds: sr.memberIds, channels: sr.channels ?? [], createdAt: sr.createdAt, ...(sr.parentRoomId ? { parentRoomId: sr.parentRoomId } : {}), ...(sr.orgVisibility ? { orgVisibility: sr.orgVisibility } : {}) })),
                tags: space.tags ?? [],
                visibility: space.visibility ?? 'private',
                appearance,
                // Aufgabe 1170a: Features mitschicken. Fallback all-on, falls
                // das lokal gespeicherte Space-Objekt noch kein features-Feld
                // hat (Migration nicht gelaufen / anderer Tab).
                features: space.features ?? {
                  channels: true, rooms: true, tasks: true, events: true,
                  news: true, timetable: true, absence: true, customRoles: true,
                  fsk: true, publicVisibility: true, identityRule: true,
                },
                // Aufgabe 1171b: Reports-Inbox mitschicken, damit neue
                // Mitglieder mit Empfänger-Rolle alle offenen Meldungen sehen.
                reports: space.reports ?? [],
                // Aufgabe 1177: Aufgaben-Vorlagen mitschicken (Voll-Ersetzung
                // beim Empfänger über LWW).
                taskTemplates: loadTemplatesForSpace(space.id),
                // Aufgabe 1173a: Erbfolge-Felder mitschicken.
                founderLastSeen: space.founderLastSeen,
                heirOrder: space.heirOrder ?? [],
                inactivitySuccessionDays: space.inactivitySuccessionDays ?? 90,
              };
              sendSpaceSync(msg.requester_id, payload).catch(() => {});
            }
          } catch { /* ignore */ }
          return;
        }

        // Aufgabe 1082: Server hat Subscriber-Update gepusht — Feed neu ziehen.
        if (msg.type === 'calendar_subscription_update' && typeof msg.space_id === 'string') {
          const targetSpace = msg.space_id;
          const subs = loadCalendarSubscriptions().filter(s => s.spaceId === targetSpace);
          for (const s of subs) fetchCalendarSubscriptionFeed(s).catch(() => {});
          return;
        }

        // Space-Sync empfangen (von jedem Mitglied, nicht nur Gründer)
        if (msg.type === 'space_sync' && typeof msg.space_id === 'string') {
          try {
            // Gelöschte Spaces ignorieren
            const deletedSpaces: string[] = JSON.parse(localStorage.getItem('aregoland_deleted_spaces') ?? '[]');
            if (deletedSpaces.includes(msg.space_id)) return;
            // Version prüfen — nur akzeptieren wenn neuer
            if (msg.versionMeta && !SpaceVersionStore.shouldAccept(msg.space_id, msg.versionMeta)) {
              return; // Lokale Version ist neuer oder gleich
            }
            const SPACES_KEY = 'aregoland_spaces';
            const APPEARANCE_KEY = 'aregoland_space_appearance';
            const existing: any[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
            const idx = existing.findIndex((s: any) => s.id === msg.space_id);
            const mergedSpace = {
              ...(idx >= 0 ? existing[idx] : {}),
              id: msg.space_id,
              name: msg.name ?? existing[idx]?.name ?? '',
              description: msg.description ?? '',
              template: msg.template ?? 'community',
              color: msg.color ?? existing[idx]?.color ?? 'from-purple-600 to-fuchsia-500',
              identityRule: msg.identityRule ?? 'nickname',
              founderId: msg.founderId ?? '',
              members: msg.members ?? existing[idx]?.members ?? [],
              posts: existing[idx]?.posts ?? [],
              channels: msg.channels ?? existing[idx]?.channels ?? [],
              // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze + alte Geräte schicken noch `subrooms`.
              rooms: (() => {
                const local: any[] = (existing[idx]?.rooms ?? existing[idx]?.subrooms) ?? [];
                const remote: any[] = (msg.rooms ?? msg.subrooms) ?? [];
                if (remote.length === 0) return local;
                const merged = [...local];
                for (const rSr of remote) {
                  const li = merged.findIndex((s: any) => s.id === rSr.id);
                  if (li >= 0) {
                    // Merge: creator hat Autoritaet ueber Config, memberIds = Union
                    const localSr = merged[li];
                    const useRemote = !localSr.createdAt || rSr.createdAt > localSr.createdAt;
                    const unionMembers = Array.from(new Set([...(localSr.memberIds ?? []), ...(rSr.memberIds ?? [])]));
                    merged[li] = { ...(useRemote ? rSr : localSr), memberIds: unionMembers };
                  } else {
                    merged.push(rSr);
                  }
                }
                return merged;
              })(),
              customRoles: msg.customRoles ?? [],
              tags: msg.tags ?? [],
              visibility: msg.visibility ?? 'private',
              createdAt: existing[idx]?.createdAt ?? new Date().toISOString(),
              // Aufgabe 1170a: Features per LWW übernehmen. shouldAccept (oben)
              // hat schon entschieden, dass dieser Payload neuer ist — also
              // gewinnt msg.features. Fehlt das Feld, bleibt der lokale Stand.
              features: msg.features ?? existing[idx]?.features ?? {
                channels: true, rooms: true, tasks: true, events: true,
                news: true, timetable: true, absence: true, customRoles: true,
                fsk: true, publicVisibility: true, identityRule: true,
              },
              // Aufgabe 1171b: Reports-Inbox per Union mergen (per id), damit
              // auch parallele Meldungen aus verschiedenen Branches nicht
              // verloren gehen. Lokaler „gesehen"-Status bleibt unabhängig
              // davon (`aregoland_space_report_seen`).
              reports: (() => {
                const local: any[] = existing[idx]?.reports ?? [];
                const remote: any[] = msg.reports ?? [];
                if (remote.length === 0) return local;
                const byId = new Map<string, any>();
                for (const r of local) byId.set(r.id, r);
                for (const r of remote) if (!byId.has(r.id)) byId.set(r.id, r);
                return Array.from(byId.values());
              })(),
              // Aufgabe 1173a: Erbfolge-Felder per LWW übernehmen.
              founderLastSeen: msg.founderLastSeen ?? existing[idx]?.founderLastSeen,
              heirOrder: msg.heirOrder ?? existing[idx]?.heirOrder ?? [],
              inactivitySuccessionDays: msg.inactivitySuccessionDays ?? existing[idx]?.inactivitySuccessionDays ?? 90,
            };
            // Aufgabe 1177: Aufgaben-Vorlagen komplett ersetzen (LWW über
            // versionMeta — shouldAccept hat oben schon entschieden). Fehlt
            // das Feld, hat der Sender keine Vorlagen — leere Liste.
            if (Array.isArray(msg.taskTemplates)) {
              replaceTaskTemplates(msg.space_id, msg.taskTemplates as any[]);
            } else {
              replaceTaskTemplates(msg.space_id, []);
            }
            // Aufgabe 1173a: Erbfolge-Detection. Wenn der eingehende Sync einen
            // anderen Gründer trägt als bisher lokal bekannt, gibt's zwei
            // relevante Fälle:
            //   - Ich bin der neue Gründer → Toast/Notification „Du bist neuer Gründer".
            //   - Ich war der alte Gründer und bin's nicht mehr → Hinweis „Während
            //     deiner Abwesenheit wurde [Name] Gründer".
            // Hinweise werden idempotent pro Space-id+founderId-Wechsel im
            // localStorage gemerkt, damit sie nicht bei jedem Sync wieder feuern.
            try {
              const oldFounderId: string | undefined = existing[idx]?.founderId;
              const newFounderId: string | undefined = msg.founderId;
              if (oldFounderId && newFounderId && oldFounderId !== newFounderId && identity?.aregolandId) {
                const SUCCESSION_NOTICE_KEY = 'aregoland_succession_notices';
                const noticeRaw: Record<string, string> = (() => {
                  try { return JSON.parse(localStorage.getItem(SUCCESSION_NOTICE_KEY) ?? '{}'); } catch { return {}; }
                })();
                const noticeKey = `${msg.space_id}:${newFounderId}`;
                if (!noticeRaw[noticeKey]) {
                  const newFounderMember = (msg.members ?? []).find((m: any) => m.aregolandId === newFounderId);
                  const newFounderName = newFounderMember?.displayName ?? newFounderId;
                  if (identity.aregolandId === newFounderId) {
                    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                      new Notification(mergedSpace.name || 'Aregoland', {
                        body: `Du bist neuer Gründer von ${mergedSpace.name}.`,
                        tag: `space-succession-${msg.space_id}`,
                      });
                    }
                    noticeRaw[noticeKey] = new Date().toISOString();
                    localStorage.setItem(SUCCESSION_NOTICE_KEY, JSON.stringify(noticeRaw));
                  } else if (identity.aregolandId === oldFounderId) {
                    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                      new Notification(mergedSpace.name || 'Aregoland', {
                        body: `Während deiner Abwesenheit wurde ${newFounderName} Gründer dieses Raums.`,
                        tag: `space-succession-${msg.space_id}`,
                      });
                    }
                    noticeRaw[noticeKey] = new Date().toISOString();
                    localStorage.setItem(SUCCESSION_NOTICE_KEY, JSON.stringify(noticeRaw));
                  }
                }
              }
            } catch { /* ignore */ }

            // 1171b: Neue Meldungen erkennen, die an meine Rolle gerichtet sind,
            // und Browser-Notification feuern (gleiches Muster wie Event-Posts).
            try {
              const oldReportIds = new Set<string>((existing[idx]?.reports ?? []).map((r: any) => r.id));
              const newReports: any[] = (msg.reports ?? []).filter((r: any) => !oldReportIds.has(r.id));
              const myMember = (mergedSpace.members ?? []).find((m: any) => m.aregolandId === identity?.aregolandId);
              const myRole = myMember?.role;
              const myInboxNew = newReports.filter(r => r.targetRoleId === myRole);
              if (myInboxNew.length > 0 && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                const title = mergedSpace.name || 'Aregoland';
                const body = myInboxNew.length === 1
                  ? `Neue Meldung in ${title}`
                  : `${myInboxNew.length} neue Meldungen in ${title}`;
                new Notification(title, { body, tag: `space-report-${mergedSpace.id}` });
              }
            } catch { /* ignore */ }
            if (idx >= 0) {
              existing[idx] = mergedSpace;
            } else {
              existing.push(mergedSpace);
            }
            localStorage.setItem(SPACES_KEY, JSON.stringify(existing));
            notifySpacesChanged();

            // Appearance separat speichern
            if (msg.appearance) {
              const allApp = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? '{}');
              allApp[msg.space_id] = msg.appearance;
              localStorage.setItem(APPEARANCE_KEY, JSON.stringify(allApp));
            }
            // Version aktualisieren
            if (msg.versionMeta) {
              SpaceVersionStore.set(msg.space_id, msg.versionMeta);
            }
          } catch { /* ignore */ }
          return;
        }

        // Sym-Pairing-Handshake (Aufgabe 1146a): A hat B's QR/Kurzcode
        // eingelesen → B speichert A direkt als mutual-Kontakt, ohne zweiten
        // Scan. Der eingelesene Code ist die wechselseitige Einwilligung.
        if (msg.type === 'sym_pairing' && typeof msg.payload === 'string') {
          // FSK-Hardlock (4.9): Sym-Pairing an Kind-Konto wird verworfen.
          // Anfragen an Kinder gehen über die Verwalter-Inbox, nicht über QR.
          if (isChildLocked()) return;
          const p = decodePayload(msg.payload);
          if (!p || p.exp < Date.now()) return;
          // 1146b: Blockierte Sender werden auch hier verworfen — sie sollen
          // nicht durch QR-Pairing-Handshakes „zurückkommen". Unknown-Policy
          // greift bewusst NICHT, weil der QR-Scan explizite Einwilligung ist.
          if (isBlocked(p.aregolandId)) return;
          // Idempotenz: Nonce verbraucht → no-op (auch bei Mehrfach-Delivery
          // durch Offline-Outbox + Reconnect).
          if (isNonceUsed(p.n)) return;
          markNonceUsed(p.n);

          const alreadyMutual = getContactStatus(p.aregolandId) === 'mutual';

          saveContact({
            aregolandId: p.aregolandId,
            displayName: p.displayName,
            publicKeyJwk: p.publicKeyJwk,
            addedAt: new Date().toISOString(),
          });
          updateContactStatus(p.aregolandId, 'mutual');

          const rid = identity ? deriveRoomId(identity.aregolandId, p.aregolandId) : null;
          if (rid) {
            const existing = loadPersistedChats().find((c) => c.id === p.aregolandId);
            if (!existing) {
              savePersistedChat({
                id: p.aregolandId, name: p.displayName, avatarUrl: '',
                isGroup: false, lastMessage: '', roomId: rid,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                sortKey: Date.now(), unreadCount: 0,
              });
            }
            manager.connect(rid);
          }

          setContactsVersion((v) => v + 1);
          setChatListVersion((v) => v + 1);

          if (!alreadyMutual) {
            setToast({ text: `${p.displayName} hat dich als Kontakt hinzugefügt`, type: 'info' });
            if ('Notification' in window && Notification.permission === 'granted' && readNotifSettings().push) {
              new Notification('Neuer Kontakt', {
                body: `${p.displayName} hat dich als Kontakt hinzugefügt`,
                icon: '/favicon.ico',
                tag: `aregoland-contact-${p.aregolandId}`,
              });
            }
          }
          return;
        }

        if (msg.type !== 'contact_reverse' || typeof msg.payload !== 'string') return;
        console.log('[App] contact_reverse empfangen via Inbox-WS');
        const p = decodePayload(msg.payload);
        if (!p || p.exp < Date.now()) { console.warn('[App] contact_reverse ungültig oder abgelaufen'); return; }
        if (isNonceUsed(p.n)) return;
        // 1146b: Blockierte Sender werden auch beim Familien-Auto-Linking
        // (`contact_reverse`) verworfen.
        if (isBlocked(p.aregolandId)) return;
        markNonceUsed(p.n);

        const isFamily = !!msg.family; // Familie-Verknüpfung → direkt mutual
        const prevStatus = getContactStatus(p.aregolandId);
        const rid = identity ? deriveRoomId(identity.aregolandId, p.aregolandId) : null;

        // Kontakt speichern
        saveContact({
          aregolandId: p.aregolandId,
          displayName: p.displayName,
          publicKeyJwk: p.publicKeyJwk,
          addedAt: new Date().toISOString(),
        });

        if (isFamily) {
          // Familie-Verknüpfung: direkt als mutual setzen + Chat anlegen
          updateContactStatus(p.aregolandId, 'mutual');

          // In Kategorie "Familie" einsortieren
          try {
            const cats = JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}');
            if (!cats[p.aregolandId] || !cats[p.aregolandId].includes('family')) {
              cats[p.aregolandId] = ['family'];
              localStorage.setItem('aregoland_contact_categories', JSON.stringify(cats));
            }
          } catch {}

          if (rid) {
            const existing = loadPersistedChats().find((c) => c.id === p.aregolandId);
            if (!existing) {
              savePersistedChat({
                id: p.aregolandId, name: p.displayName, avatarUrl: '',
                isGroup: false, lastMessage: '', roomId: rid,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                sortKey: Date.now(), unreadCount: 0,
              });
            }
            manager.connect(rid);
          }
        } else if (prevStatus === 'removed') {
          // War entfernt → jetzt 'pending' (sie haben mich re-added, ich muss noch zurück-adden)
          updateContactStatus(p.aregolandId, 'pending');

          // System-Nachricht
          if (rid) {
            const history = loadHistory(rid);
            history.push({
              id: `sys-${Date.now()}`,
              text: `${p.displayName} hat dich erneut als Kontakt hinzugefügt. Füge ${p.displayName} zurück hinzu um wieder schreiben zu können.`,
              sender: 'them', timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              status: 'read', type: 'text',
            });
            saveHistory(rid, history);
            manager.connect(rid);
          }
        } else if (prevStatus === 'mutual') {
          // Bereits gegenseitig → nichts ändern
        } else {
          // Neuer Kontakt oder 'pending' → setze auf 'pending' (ich muss sie noch hinzufügen)
          if (prevStatus !== 'pending') {
            updateContactStatus(p.aregolandId, 'pending');
          }

          // PersistedChat anlegen wenn noch nicht vorhanden
          if (rid) {
            const existing = loadPersistedChats().find((c) => c.id === p.aregolandId);
            if (!existing) {
              savePersistedChat({
                id: p.aregolandId, name: p.displayName, avatarUrl: '',
                isGroup: false, lastMessage: '', roomId: rid,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                sortKey: Date.now(), unreadCount: 0,
              });
            }
            manager.connect(rid);
          }
        }

        setContactsVersion((v) => v + 1);
        setChatListVersion((v) => v + 1);

        // In-App Toast + Browser-Notification
        const toastText = isFamily
          ? `${p.displayName} wurde als Familienkontakt hinzugef\u00fcgt`
          : `${p.displayName} hat dich als Kontakt hinzugef\u00fcgt`;
        setToast({ text: toastText, type: 'info' });
        if ('Notification' in window && Notification.permission === 'granted') {
          if (readNotifSettings().push) {
            new Notification('Neuer Kontakt', {
              body: `${p.displayName} hat dich als Kontakt hinzugefügt`,
              icon: '/favicon.ico',
              tag: `aregoland-contact-${p.aregolandId}`,
            });
          }
        }
      } catch { /* ignorieren */ }
    };

    const scheduleReconnect = () => {
      if (unmounted) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
      reconnectAttempt++;
      reconnectTimer = setTimeout(connect, delay);
    };

    const connect = () => {
      if (unmounted) return;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }

      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${window.location.host}/ws-signal`);
      currentWs = ws;
      (window as any).__aregolandWs = ws;

      ws.onopen = () => handleOpen(ws);
      ws.onmessage = (e) => handleMessage(ws, e);
      ws.onerror = () => {};
      ws.onclose = () => {
        if (currentWs === ws) {
          currentWs = null;
          (window as any).__aregolandWs = null;
        }
        scheduleReconnect();
      };
    };

    // Beim App-Foreground sofort prüfen — wartet nicht auf den nächsten
    // Backoff-Tick. Mobile-Browsers schließen die WS oft direkt beim Backgrounding;
    // der Tab kommt nach Sekunden bis Minuten wieder, aber Backoff wäre schon
    // hochgelaufen.
    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState !== 'visible') return;
      if (currentWs && currentWs.readyState === WebSocket.OPEN) return;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      reconnectAttempt = 0;
      connect();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    connect();

    return () => {
      unmounted = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentWs) {
        try { currentWs.onclose = null; } catch { /* ignore */ }
        try { currentWs.close(); } catch { /* ignore */ }
        currentWs = null;
      }
      (window as any).__aregolandWs = null;
    };
  }, [identity?.aregolandId]);

  // ── Navigation ─────────────────────────────────────────────────────────────

  const handleGetStarted = async () => {
    let existing = loadIdentity();
    if (!existing) {
      // 1258a: Identität wird im Hintergrund mit Software-Schlüssel und leerem
      // Anzeigename erstellt — den Namen setzt der Nutzer später unter
      // Einstellungen → Profil. Kein Multi-Step, kein Hardware-Opt-in.
      try {
        existing = await createIdentity("");
      } catch (err) {
        console.error('Identitäts-Erstellung fehlgeschlagen:', err);
        return;
      }
    }
    setIdentity(existing);
    setFskStatus(loadFsk());
    // Device-Sync starten — neue Identität (z.B. via Welcome-Add-Device) hat sich
    // gerade etabliert und muss jetzt mit anderen verknüpften Geräten gossipen.
    startDeviceSync().then(() => { initContactSync(); initCalendarSync(); initTasksSync(); initCloudFileSync(); }).catch(() => {});
    const saved = localStorage.getItem("aregoland_start_screen");
    const screenMap: Record<string, string> = {
      community: "spaces",
      chatList: "menschen",
      chats: "menschen",
      people: "menschen",
      contacts: "menschen",
      calls: "menschen",
    };
    const mapped = screenMap[saved ?? ""] ?? saved;
    if (mapped && mapped !== saved) localStorage.setItem("aregoland_start_screen", mapped);
    const validScreens = ["dashboard", "menschen", "calendar", "spaces", "discover", "cloud"];
    if (mapped && validScreens.includes(mapped)) {
      setCurrentScreen(mapped as any);
      setReturnTo("dashboard");
    } else {
      setCurrentScreen("dashboard");
      setReturnTo("dashboard");
    }
  };

  // Aufgabe 1137a: Auto-Reset bei „ID nicht (mehr) bekannt". Wird vom
  // WS-`account_deleted`-Event, vom WS-`auth_error: account_deleted` und vom
  // HTTP 410 auf /whoami getriggert. Idempotent — mehrfaches Auslösen schadet
  // nicht (Lokal-Wipe ist re-entrant, Welcome-Screen ist Stable-State).
  const autoResetTriggered = useRef(false);
  const triggerAccountAutoReset = useCallback(async () => {
    if (autoResetTriggered.current) return;
    autoResetTriggered.current = true;
    // i18n-Bundle direkt — App.tsx nutzt selbst keinen useTranslation-Hook.
    let toastText = 'Dieses Konto wurde gelöscht — App wird zurückgesetzt.';
    try {
      const { default: i18n } = await import('@/i18n/i18n');
      toastText = i18n.t('settings.accountAutoResetToast');
    } catch {}
    setToast({ text: toastText, type: 'warning' });
    try { (window as any).__aregolandWs?.close?.(); } catch {}
    try { manager.disconnectAll(); } catch {}
    await wipeLocalAccount();
    setContactStatusMap({});
    setTotalUnread(0);
    setIdentity(null);
    setCurrentScreen("welcome");
  }, []);

  const navigateTo = (screen: "profile" | "qrcode" | "settings" | "help") => {
    // returnTo setzen fuer alle Screens die ueber AppHeader-Dropdown navigieren
    if (currentScreen !== "profile" && currentScreen !== "qrcode" && currentScreen !== "settings" && currentScreen !== "help") {
      setReturnTo(currentScreen as any);
    }
    if (screen === "qrcode") setQrCodeMode("display");
    setCurrentScreen(screen);
  };

  const openSupport = useCallback(() => {
    setSpaceDeepLink({ spaceId: '__aregoland_official__', tab: 'support' });
    setCurrentScreen('spaces');
  }, []);

  const openHelp = () => navigateTo("help");
  const [pendingBedienungFile, setPendingBedienungFile] = useState<string | null>(null);
  const openHelpBedienung = (file: string) => {
    setPendingBedienungFile(file);
    navigateTo("help");
  };

  // ── Chat öffnen ────────────────────────────────────────────────────────────

  const openChat = (chatId: string, data: { id: string; name: string; avatarUrl: string; isGroup: boolean; roomId: string }) => {
    clearChatUnread(chatId);
    // 1201: Verpasste Anrufe für diesen Kontakt als gesehen markieren —
    // entfernt Missed-Call-Markierung aus der Menschen-Liste (Card 4.2).
    markMissedCallsSeen(chatId);
    setTotalUnread(getTotalUnread());
    setActiveChatData(data);
    setCurrentScreen("chatConversation");
    // Verbindung sicherstellen
    if (data.roomId.includes(':')) {
      manager.connect(data.roomId);
    } else if (data.isGroup && isGroupId(data.roomId)) {
      // 1188: Gruppen-Chat — pro Mitglied die 1:1-Pair-Room aufmachen.
      const me = identity ?? loadIdentity();
      if (me) {
        for (const m of loadGroupMembers(data.roomId)) {
          if (m.aregolandId === me.aregolandId) continue;
          manager.connect(deriveRoomId(me.aregolandId, m.aregolandId));
        }
      }
    }

    // Lesebestätigungen für alle ungelesenen Nachrichten von "them" senden
    if (data.roomId.includes(':')) {
      const history = loadHistory(data.roomId);
      const unreadTheirIds = history
        .filter((m) => m.sender === 'them' && m.status !== 'read')
        .map((m) => m.id);
      if (unreadTheirIds.length > 0) {
        // Kurz warten bis Verbindung steht
        setTimeout(() => manager.sendReadReceipt(data.roomId, unreadTheirIds), 500);
      }
    }
  };

  const handleStartChat = (contact: import("@/app/types").Contact) => {
    const currentIdentity = identity ?? loadIdentity();
    const isRealContact = contact.id.startsWith("AC-");
    const roomId = currentIdentity && isRealContact
      ? deriveRoomId(currentIdentity.aregolandId, contact.id)
      : contact.id;

    const chatData = { id: contact.id, name: contact.name, avatarUrl: contact.avatar ?? '', isGroup: contact.type === 'group', roomId };

    if (isRealContact) {
      // Explizites Hinzufügen → Status = mutual (ich darf schreiben)
      updateContactStatus(contact.id, 'mutual');
      savePersistedChat({
        id: chatData.id, name: chatData.name, avatarUrl: chatData.avatarUrl,
        isGroup: chatData.isGroup, lastMessage: '', roomId: chatData.roomId,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        sortKey: Date.now(), unreadCount: 0,
      });
    }
    openChat(chatData.id, chatData);
  };

  // ── Menschen-Liste: Klick-Pattern (1021c) ─────────────────────────────────

  const handleMenschenOpenChat = (entry: MenschenEntry) => {
    const persisted = loadPersistedChats().find((c) => c.id === entry.id);
    if (persisted) {
      openChat(entry.id, { id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId });
      return;
    }
    // Eintrag aus Anruf-Log oder Kontakten ohne Chat → wie handleStartChat
    const stored = loadContacts().find((c) => c.aregolandId === entry.id);
    const contact: import("@/app/types").Contact = {
      id: entry.id,
      name: stored?.displayName ?? entry.name,
      avatar: entry.avatar,
      categories: entry.categories ?? [],
      type: entry.kind === "group" ? "group" : "individual",
    };
    handleStartChat(contact);
  };

  const handleMenschenStartCall = (entry: MenschenEntry, type: "audio" | "video") => {
    handleMenschenOpenChat(entry);
    setTimeout(() => {
      const evt = new CustomEvent("aregoland-start-call", { detail: { type } });
      window.dispatchEvent(evt);
    }, 300);
  };

  // 1188: Avatar-Tap auf einen Gruppen-Eintrag öffnet das Gruppen-Profil
  // (statt direkt den Chat). Bei Personen-/Raum-Einträgen läuft das weiter
  // über `handleMenschenOpenChat` bzw. den Raum-DeepLink.
  const handleOpenGroupProfile = useCallback((groupId: string) => {
    setGroupProfileData({ groupId });
    setCurrentScreen("groupProfile");
  }, []);

  // 1201: Avatar-Tap auf eine Person aus MenschenScreen — öffnet
  // ContactDetailModal auf App-Level (statt direkt den Chat). Der Contact
  // wird aus Stored-Contact (falls vorhanden) oder dem Entry gebaut.
  const handleOpenContactDetailFromEntry = useCallback((entry: MenschenEntry) => {
    const stored = loadContacts().find((c) => c.aregolandId === entry.id);
    const contact: import("@/app/types").Contact = {
      id: entry.id,
      name: stored?.displayName ?? entry.name,
      avatar: entry.avatar,
      categories: entry.categories ?? [],
      type: entry.kind === "group" ? "group" : "individual",
    };
    setContactDetail(contact);
  }, []);

  // 1188: Gruppen-Lifecycle-Events an alle aktuellen Mitglieder verschicken.
  const sendGroupEventToMembers = useCallback(async (groupId: string, partial: Omit<import("@/app/lib/p2p-manager").P2PGroupEvent, '_t' | 'senderAregolandId' | 'senderName' | 'ts' | 'groupId'>) => {
    const me = identity ?? loadIdentity();
    if (!me) return;
    const members = loadGroupMembers(groupId);
    const recipients = buildGroupRecipients(me.aregolandId, members);
    if (recipients.length === 0) return;
    // Sicherstellen, dass die Pair-Rooms verbunden sind.
    for (const r of recipients) manager.connect(r.roomId);
    await manager.sendGroupEvent({
      evt: {
        _t: 'group_event',
        groupId,
        senderAregolandId: me.aregolandId,
        senderName: me.displayName,
        ts: new Date().toISOString(),
        ...partial,
      },
      perMemberRoomIds: recipients,
    });
  }, [identity, manager]);

  // 1021s: Tap-Handler für Such-Treffer aus der Menschen-Suche
  const handleSearchOpenChatAtMessage = (entryId: string, messageId: string) => {
    const persisted = loadPersistedChats().find((c) => c.id === entryId);
    if (!persisted) return;
    setChatDeepLinkMessageId(messageId);
    openChat(entryId, { id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId });
  };

  const handleSearchOpenRoomMessage = (spaceId: string, _channelId: string, _messageId: string) => {
    // Channel/Message-DeepLink in SpacesScreen ist noch nicht verdrahtet — bis dahin Raum auf "chats"-Tab öffnen.
    setSpaceDeepLink({ spaceId, tab: "chats" });
    setCurrentScreen("spaces");
  };

  const handleSearchOpenCallContact = (contactId: string, name: string, avatar: string) => {
    const persisted = loadPersistedChats().find((c) => c.id === contactId);
    if (persisted) {
      openChat(contactId, { id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId });
      return;
    }
    const stored = loadContacts().find((c) => c.aregolandId === contactId);
    handleStartChat({
      id: contactId,
      name: stored?.displayName ?? name,
      avatar,
      categories: [],
      type: "individual",
    });
  };

  // ── Kontakt entfernen (gegenseitig) ─────────────────────────────────────────

  const handleRemoveContact = useCallback((contactId: string) => {
    const currentIdentity = identity ?? loadIdentity();
    if (!currentIdentity) return;

    const roomId = deriveRoomId(currentIdentity.aregolandId, contactId);
    const myName = currentIdentity.displayName;

    // 1. Sym-Removal-Push an Gegenseite über HTTP-Endpoint (1332). Vorher
    // (Pre-1332) lief das über einen temp-WS, der `inbox:<contactId>` jointe
    // und `contact_removed` als Relay-Frame sendete — fire-and-forget ohne
    // Erfolgssignal und mit dem unerwünschten Seiteneffekt, beim Join die
    // 24-h-Pending des Empfängers in das eigene temp-WS zu spülen und sie
    // dadurch zu löschen. Der neue Pfad ruft serverseitig deliverToInbox,
    // dasselbe Backend wie /sym-pairing. Bei Online-Empfänger kommt der
    // Hinweis live durch, sonst landet er im 24-h-Puffer und wird beim
    // nächsten Inbox-Rejoin des Empfängers abgeholt.
    const sendSymRemoval = async (): Promise<void> => {
      const url = `${location.protocol}//${location.host}/sym-removal/${encodeURIComponent(contactId)}`;
      const body = JSON.stringify({ aregolandId: currentIdentity.aregolandId, displayName: myName });
      const backoffMs = [500, 1500, 4500];
      for (let attempt = 0; attempt < backoffMs.length; attempt++) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
          });
          if (res.ok) return;
          if (res.status >= 400 && res.status < 500) return; // Eigener Fehler, Retry zwecklos
        } catch { /* Netz-Fehler — retry */ }
        if (attempt < backoffMs.length - 1) {
          await new Promise((r) => setTimeout(r, backoffMs[attempt]));
        }
      }
    };
    sendSymRemoval().catch(() => { /* best-effort, lokales Remove läuft so oder so */ });

    // 2. Zusätzlich über P2P DataChannel — wenn die Pair-Connection gerade
    // steht, kommt der Hinweis hier eine Sekunde früher an als über das
    // Inbox-Backend. Schadlos parallel, weil der Empfangshandler idempotent ist.
    manager.sendContactRemove(roomId, currentIdentity.aregolandId);

    // 3. Lokal: Kontakt entfernen, Status löschen (PersistedChat bleibt NICHT — Sender will es weg)
    removeContact(contactId);
    deleteContactStatus(contactId);
    setContactStatusMap((prev) => { const next = { ...prev }; delete next[contactId]; return next; });
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
    setOnlineContacts((prev) => { const next = new Set(prev); next.delete(contactId); return next; });

    // 4. P2P-Verbindung trennen (nach kurzem Delay damit DataChannel-Signal noch rausgeht)
    setTimeout(() => manager.disconnect(roomId), 500);
  }, [identity, manager]);

  // ── Send-Funktion für ChatScreen ───────────────────────────────────────────

  /** Sendet P2P oder queued als pending. Gibt 'delivered' | 'pending' | false zurück. */
  const sendP2PMessage = useCallback(async (text: string, msgId: string): Promise<'delivered' | 'pending' | false> => {
    const data = activeChatDataRef.current;
    if (!data) return false;
    const me = identity ?? loadIdentity();
    if (!me) return false;
    if (data.isGroup && isGroupId(data.roomId)) {
      // 1188: Gruppen-Fanout über die jeweiligen 1:1-Pair-Rooms.
      const members = loadGroupMembers(data.roomId);
      const meta = loadGroupMeta(data.roomId);
      const recipients = buildGroupRecipients(me.aregolandId, members);
      if (recipients.length === 0) return 'delivered'; // niemand außer mir
      const results = await manager.sendGroupText({
        groupId: data.roomId,
        msgId,
        text,
        senderAregolandId: me.aregolandId,
        senderName: me.displayName,
        perMemberRoomIds: recipients,
        groupMeta: meta ? { name: meta.name, avatar: meta.avatar } : undefined,
        members,
      });
      return results.some((r) => r.delivered) ? 'delivered' : 'pending';
    }
    const roomId = data.roomId;
    if (!roomId.includes(':')) return false;
    const sent = await manager.send(roomId, text, msgId);
    if (sent) return 'delivered';
    // P2P nicht verbunden → in Pending-Queue speichern
    savePendingMessage(roomId, msgId, text);
    return 'pending';
  }, [manager, identity]);

  /** Sendet Datei chunked über P2P DataChannel */
  const sendP2PFile = useCallback(async (fileData: string, fileName: string, fileMime: string, msgId: string): Promise<boolean> => {
    const data = activeChatDataRef.current;
    if (!data) return false;
    const me = identity ?? loadIdentity();
    if (!me) return false;
    if (data.isGroup && isGroupId(data.roomId)) {
      const members = loadGroupMembers(data.roomId);
      const meta = loadGroupMeta(data.roomId);
      const recipients = buildGroupRecipients(me.aregolandId, members);
      if (recipients.length === 0) return true;
      const results = await manager.sendGroupFile({
        groupId: data.roomId,
        msgId,
        fileData,
        fileName,
        fileMime,
        senderAregolandId: me.aregolandId,
        senderName: me.displayName,
        perMemberRoomIds: recipients,
        groupMeta: meta ? { name: meta.name, avatar: meta.avatar } : undefined,
        members,
      });
      return results.some((r) => r.delivered);
    }
    const roomId = data.roomId;
    if (!roomId.includes(':')) return false;
    return manager.sendFile(roomId, fileData, fileName, fileMime, msgId);
  }, [manager, identity]);

  /** Sendet ein Edit-Signal an den Peer */
  const sendP2PEdit = useCallback(async (msgId: string, newText: string): Promise<boolean> => {
    const roomId = activeChatDataRef.current?.roomId;
    if (!roomId || !roomId.includes(':')) return false;
    return manager.sendEdit(roomId, msgId, newText);
  }, [manager]);

  /** Sendet ein Delete-Signal an den Peer */
  const sendP2PDelete = useCallback(async (msgId: string): Promise<boolean> => {
    const roomId = activeChatDataRef.current?.roomId;
    if (!roomId || !roomId.includes(':')) return false;
    return manager.sendDelete(roomId, msgId);
  }, [manager]);

  /**
   * „Für beide löschen"-Signal an Peer.
   * Liefert 'delivered' wenn live geschickt, 'pending' wenn als Outbox-Marker
   * gespeichert (Peer offline), false wenn nicht persistierbar (kein P2P-Room).
   */
  const sendP2PChatClear = useCallback(async (): Promise<'delivered' | 'pending' | false> => {
    const roomId = activeChatDataRef.current?.roomId;
    if (!roomId || !roomId.includes(':')) return false;
    const sent = await manager.sendChatClear(roomId);
    if (sent) return 'delivered';
    savePendingChatClear(roomId);
    return 'pending';
  }, [manager]);

  // ── Eingehenden Anruf annehmen/ablehnen ─────────────────────────────────────

  const acceptIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    const { chatId, roomId, chatName, chatAvatar } = incomingCall;
    setIncomingCall(null);

    // Chat öffnen
    openChat(chatId, { id: chatId, name: chatName, avatarUrl: chatAvatar, isGroup: false, roomId });

    // Gepufferte Signale an ChatScreen weiterleiten sobald Handler registriert ist
    const replay = () => {
      if (activeChatCallRef.current) {
        if (pendingCallOfferRef.current) activeChatCallRef.current(pendingCallOfferRef.current);
        for (const ice of pendingCallIceRef.current) activeChatCallRef.current(ice);
        pendingCallOfferRef.current = null;
        pendingCallIceRef.current = [];
      } else {
        // Handler noch nicht registriert → nochmal versuchen
        setTimeout(replay, 50);
      }
    };
    setTimeout(replay, 50);
  }, [incomingCall, openChat]);

  const rejectIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    manager.sendCallSignal(incomingCall.roomId, { _t: 'call', action: 'hangup', callType: incomingCall.callType });
    pendingCallOfferRef.current = null;
    pendingCallIceRef.current = [];
    setIncomingCall(null);
  }, [incomingCall, manager]);

  // ── Kalender-Einladungen senden (CalendarScreen → P2P) ──────────────────────
  useEffect(() => {
    if (!identity) return;
    const myAregolandId = identity.aregolandId;
    const myName = identity.displayName;

    const onSendInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ event: CalendarEvent; inviteeAregolandIds: string[] }>).detail;
      if (!detail?.event || !detail?.inviteeAregolandIds) return;
      const ev = detail.event;
      // Privacy-Shield Voll (1179): wenn shielded + shieldedRecipients gesetzt,
      // entscheidet die Whitelist pro Empfänger über Voll-Invite vs blocked-only.
      // shielded ohne shieldedRecipients fällt im aufrufenden Pfad (CalendarScreen)
      // bereits auf Lite zurück (kein Dispatch). Voll-Invite ist identisch zur
      // bisherigen Form, blocked-only droppt Title/Address/Note und setzt blocked=true.
      const shieldedWhitelist = ev.shielded && ev.shieldedRecipients !== undefined
        ? new Set(ev.shieldedRecipients)
        : null;
      const buildInvite = (recipientId: string): import('@/app/lib/p2p-manager').CalendarInviteMessage => {
        const isBlocked = shieldedWhitelist !== null && !shieldedWhitelist.has(recipientId);
        if (isBlocked) {
          return {
            _t: 'calendar_invite' as const,
            eventId: ev.id,
            title: '',
            date: ev.date,
            startTime: ev.startTime,
            duration: ev.duration,
            organizerAregolandId: ev.organizerAregolandId ?? myAregolandId,
            organizerName: myName,
            blocked: true,
          };
        }
        return {
          _t: 'calendar_invite' as const,
          eventId: ev.id,
          title: ev.title,
          date: ev.date,
          startTime: ev.startTime,
          duration: ev.duration,
          organizerAregolandId: ev.organizerAregolandId ?? myAregolandId,
          organizerName: myName,
          note: ev.note,
          address: ev.address,
        };
      };
      for (const inviteeId of detail.inviteeAregolandIds) {
        if (inviteeId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, inviteeId);
        const invite = buildInvite(inviteeId);
        const sent = await manager.sendCalendarInvite(roomId, invite);
        if (!sent) {
          // Offline → in Pending-Queue ablegen, bei Reconnect leeren
          const item: PendingCalendarItem = { kind: 'invite', eventId: ev.id, invite };
          addCalendarPending(roomId, item);
        }
      }
    };

    const onSendRsvp = async (e: Event) => {
      const detail = (e as CustomEvent<{ eventId: string; organizerAregolandId: string; status: 'accepted' | 'declined' | 'maybe' }>).detail;
      if (!detail?.eventId || !detail?.organizerAregolandId) return;
      if (detail.organizerAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.organizerAregolandId);
      const rsvp = {
        _t: 'calendar_rsvp' as const,
        eventId: detail.eventId,
        responderAregolandId: myAregolandId,
        responderName: myName,
        status: detail.status,
      };
      const sent = await manager.sendCalendarRsvp(roomId, rsvp);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'rsvp', eventId: detail.eventId, rsvp });
      }
    };

    // Aufgabe 1083: Kind-Vorschlag senden (Kind → Verwalter)
    const onSendProposal = async (e: Event) => {
      const detail = (e as CustomEvent<{ proposal: import("@/app/lib/calendar-proposals").CalendarProposal }>).detail;
      const p = detail?.proposal;
      if (!p) return;
      if (p.parentAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, p.parentAregolandId);
      const proposalMsg = {
        _t: 'calendar_proposal' as const,
        proposalId: p.proposalId,
        childAregolandId: p.childAregolandId,
        childName: p.childName ?? myName,
        title: p.title,
        date: p.date,
        startTime: p.startTime,
        duration: p.duration,
        customDurationMinutes: p.customDurationMinutes,
        note: p.note,
      };
      const sent = await manager.sendCalendarProposal(roomId, proposalMsg);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'proposal', proposalId: p.proposalId, proposal: proposalMsg });
      }
    };

    // Aufgabe 1083: Verwalter-Antwort senden (Verwalter → Kind)
    const onSendProposalResponse = async (e: Event) => {
      const detail = (e as CustomEvent<{ proposalId: string; childAregolandId: string; approved: boolean; declineNote?: string }>).detail;
      if (!detail?.proposalId || !detail?.childAregolandId) return;
      if (detail.childAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.childAregolandId);
      const responseMsg = {
        _t: 'calendar_proposal_response' as const,
        proposalId: detail.proposalId,
        parentAregolandId: myAregolandId,
        parentName: myName,
        approved: detail.approved,
        declineNote: detail.declineNote,
      };
      const sent = await manager.sendCalendarProposalResponse(roomId, responseMsg);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'proposal_response', proposalId: detail.proposalId, response: responseMsg });
      }
    };

    // Aufgabe 1080a: Persönliche Terminanfrage senden
    const onSendSlotRequest = async (e: Event) => {
      const detail = (e as CustomEvent<{ request: import('@/app/lib/p2p-manager').SlotRequestMessage; recipientAregolandId: string }>).detail;
      if (!detail?.request || !detail?.recipientAregolandId) return;
      if (detail.recipientAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.recipientAregolandId);
      const sent = await manager.sendSlotRequest(roomId, detail.request);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'slot_request', requestId: detail.request.requestId, request: detail.request });
      }
    };

    // Aufgabe 1080a: Antwort auf Terminanfrage senden
    const onSendSlotResponse = async (e: Event) => {
      const detail = (e as CustomEvent<{ response: import('@/app/lib/p2p-manager').SlotResponseMessage; recipientAregolandId: string }>).detail;
      if (!detail?.response || !detail?.recipientAregolandId) return;
      if (detail.recipientAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.recipientAregolandId);
      const sent = await manager.sendSlotResponse(roomId, detail.response);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'slot_response', requestId: detail.response.requestId, response: detail.response });
      }
    };

    // Welle D / 1080b: Konflikt-Gegenvorschlag senden
    const onSendEventAlt = async (e: Event) => {
      const detail = (e as CustomEvent<{
        targetAregolandId: string;
        eventId: string;
        proposalId: string;
        kind: 'counter' | 'decline';
        counterDate?: string;
        counterStartTime?: string;
        counterDurationMinutes?: number;
        note?: string;
      }>).detail;
      if (!detail?.targetAregolandId || !detail?.eventId || !detail?.proposalId) return;
      if (detail.targetAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.targetAregolandId);
      const altMsg = {
        _t: 'event_alternative_proposal' as const,
        eventId: detail.eventId,
        proposalId: detail.proposalId,
        fromAregolandId: myAregolandId,
        fromName: myName,
        kind: detail.kind,
        counterDate: detail.counterDate,
        counterStartTime: detail.counterStartTime,
        counterDurationMinutes: detail.counterDurationMinutes,
        note: detail.note,
      };
      const sent = await manager.sendEventAlternativeProposal(roomId, altMsg);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'event_alternative_proposal', proposalId: detail.proposalId, message: altMsg });
      }
    };

    // Aufgaben-Einladung senden (1108d)
    const onSendTaskInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskInviteMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskInvite(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, { kind: 'task_invite', taskId: detail.msg.taskId, msg: detail.msg });
        }
      }
    };

    // Aufgaben-Status-Wechsel an alle Eingeladenen + Sender broadcasten (1108d)
    const onSendTaskStatusUpdate = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskStatusUpdateMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskStatusUpdate(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, { kind: 'task_status_update', taskId: detail.msg.taskId, msg: detail.msg });
        }
      }
    };

    // Listen-Einladung senden (1108d)
    const onSendTaskListInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListInviteMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskListInvite(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, { kind: 'task_list_invite', listId: detail.msg.listId, msg: detail.msg });
        }
      }
    };

    // Listen-Item-Status-Wechsel broadcasten (1108d)
    const onSendTaskListItemStatus = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListItemStatusMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskListItemStatus(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, {
            kind: 'task_list_item_status',
            listId: detail.msg.listId,
            taskId: detail.msg.taskId,
            msg: detail.msg,
          });
        }
      }
    };

    // ── Räume-Aufgaben Fan-Out (1158a) ──────────────────────────────────────
    // Sender feuert pro Raum-Mitglied (außer sich selbst) eine 1:1-Pair-Room-
    // Nachricht. Bei offline-Peer landet das Paket in der raum-Aufgaben-Outbox
    // und wird beim Reconnect via `flushPendingRoomTasks` nachgereicht.

    const onSendRoomTaskUpsert = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskUpsertMessage;
        recipientAregolandIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendRoomTaskUpsert(roomId, detail.msg);
        if (!sent) {
          addRoomTaskPending(roomId, {
            kind: 'room_task_upsert',
            spaceId: detail.msg.spaceId,
            taskId: detail.msg.task.id,
            msg: detail.msg,
          });
        }
      }
    };

    const onSendRoomTaskRemove = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskRemoveMessage;
        recipientAregolandIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendRoomTaskRemove(roomId, detail.msg);
        if (!sent) {
          addRoomTaskPending(roomId, {
            kind: 'room_task_remove',
            spaceId: detail.msg.spaceId,
            taskId: detail.msg.taskId,
            msg: detail.msg,
          });
        }
      }
    };

    const onSendRoomTaskComment = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskCommentMessage;
        recipientAregolandIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendRoomTaskComment(roomId, detail.msg);
        if (!sent) {
          addRoomTaskPending(roomId, {
            kind: 'room_task_comment',
            spaceId: detail.msg.spaceId,
            taskId: detail.msg.comment.roomTaskId,
            commentId: detail.msg.comment.id,
            msg: detail.msg,
          });
        }
      }
    };

    /**
     * 1155d: Container-Diskussions-Kommentar senden. Wird vom Mini-Chat in
     * der DayView-ContainerBubble gefeuert. Routing: peerAregolandId → 1:1-Room.
     * Beim Versand-Fehler bleibt der Kommentar nur lokal sichtbar (kein Replay-
     * Mechanismus für v1 — Best-Effort gemäß Aregoland-Filter).
     */
    const onSendTaskDiscussion = async (e: Event) => {
      const detail = (e as CustomEvent<{
        peerAregolandId: string;
        msgId: string;
        text: string;
        relatedTaskId: string;
        relatedTaskTitle: string;
      }>).detail;
      if (!detail?.peerAregolandId || !detail?.msgId || !detail?.text) return;
      if (detail.peerAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.peerAregolandId);
      // Verbindung sicherstellen (sonst send falls)
      manager.connect(roomId);
      await manager.sendTaskDiscussion(
        roomId,
        detail.text,
        detail.msgId,
        detail.relatedTaskId,
        detail.relatedTaskTitle,
      );
    };

    window.addEventListener('aregoland-send-calendar-invite', onSendInvite);
    window.addEventListener('aregoland-send-calendar-rsvp', onSendRsvp);
    window.addEventListener('aregoland-send-calendar-proposal', onSendProposal);
    window.addEventListener('aregoland-send-calendar-proposal-response', onSendProposalResponse);
    window.addEventListener('aregoland-send-slot-request', onSendSlotRequest);
    window.addEventListener('aregoland-send-slot-response', onSendSlotResponse);
    window.addEventListener('aregoland-send-event-alternative-proposal', onSendEventAlt);
    window.addEventListener('aregoland-send-task-invite', onSendTaskInvite);
    window.addEventListener('aregoland-send-task-status-update', onSendTaskStatusUpdate);
    window.addEventListener('aregoland-send-task-list-invite', onSendTaskListInvite);
    window.addEventListener('aregoland-send-task-list-item-status', onSendTaskListItemStatus);
    window.addEventListener('aregoland-send-task-discussion', onSendTaskDiscussion);
    window.addEventListener('aregoland-send-room-task-upsert', onSendRoomTaskUpsert);
    window.addEventListener('aregoland-send-room-task-remove', onSendRoomTaskRemove);
    window.addEventListener('aregoland-send-room-task-comment', onSendRoomTaskComment);

    // Beim Mount: alle bereits offenen Verbindungen auf gepufferte Pakete prüfen
    for (const roomId of listPendingRooms()) {
      const items = loadCalendarPending(roomId);
      (async () => {
        for (const item of items) {
          let ok = false;
          let key = '';
          if (item.kind === 'invite') { ok = await manager.sendCalendarInvite(roomId, item.invite); key = item.eventId; }
          else if (item.kind === 'rsvp') { ok = await manager.sendCalendarRsvp(roomId, item.rsvp); key = item.eventId; }
          else if (item.kind === 'proposal') { ok = await manager.sendCalendarProposal(roomId, item.proposal); key = item.proposalId; }
          else if (item.kind === 'proposal_response') { ok = await manager.sendCalendarProposalResponse(roomId, item.response); key = item.proposalId; }
          else if (item.kind === 'slot_request') { ok = await manager.sendSlotRequest(roomId, item.request); key = item.requestId; }
          else if (item.kind === 'slot_response') { ok = await manager.sendSlotResponse(roomId, item.response); key = item.requestId; }
          else if (item.kind === 'event_alternative_proposal') { ok = await manager.sendEventAlternativeProposal(roomId, item.message); key = item.proposalId; }
          if (ok) removeCalendarPending(roomId, item.kind, key);
          else break;
        }
      })();
    }

    // Beim Mount: alle gepufferten Task-Invite/Status-Pakete nachreichen (1108d)
    for (const roomId of listTaskPendingRooms()) {
      const items = loadTaskPending(roomId);
      (async () => {
        for (const item of items as PendingTaskItem[]) {
          let ok = false;
          let key = '';
          if (item.kind === 'task_invite') {
            ok = await manager.sendTaskInvite(roomId, item.msg);
            key = item.taskId;
          } else if (item.kind === 'task_status_update') {
            ok = await manager.sendTaskStatusUpdate(roomId, item.msg);
            key = item.taskId;
          } else if (item.kind === 'task_list_invite') {
            ok = await manager.sendTaskListInvite(roomId, item.msg);
            key = item.listId;
          } else if (item.kind === 'task_list_item_status') {
            ok = await manager.sendTaskListItemStatus(roomId, item.msg);
            key = `${item.listId}:${item.taskId}`;
          }
          if (ok) removeTaskPending(roomId, item.kind, key);
          else break;
        }
      })();
    }

    // Beim Mount: alle gepufferten Räume-Aufgaben-Pakete nachreichen (1158a)
    for (const roomId of listRoomTaskPendingRooms()) {
      const items = loadRoomTaskPending(roomId);
      (async () => {
        for (const item of items as PendingRoomTaskItem[]) {
          let ok = false;
          let key = '';
          if (item.kind === 'room_task_upsert') {
            ok = await manager.sendRoomTaskUpsert(roomId, item.msg);
            key = `${item.spaceId}:${item.taskId}`;
          } else if (item.kind === 'room_task_remove') {
            ok = await manager.sendRoomTaskRemove(roomId, item.msg);
            key = `${item.spaceId}:${item.taskId}`;
          } else if (item.kind === 'room_task_comment') {
            ok = await manager.sendRoomTaskComment(roomId, item.msg);
            key = `${item.spaceId}:${item.taskId}:${item.commentId}`;
          }
          if (ok) removeRoomTaskPending(roomId, item.kind, key);
          else break;
        }
      })();
    }

    return () => {
      window.removeEventListener('aregoland-send-calendar-invite', onSendInvite);
      window.removeEventListener('aregoland-send-calendar-rsvp', onSendRsvp);
      window.removeEventListener('aregoland-send-calendar-proposal', onSendProposal);
      window.removeEventListener('aregoland-send-calendar-proposal-response', onSendProposalResponse);
      window.removeEventListener('aregoland-send-slot-request', onSendSlotRequest);
      window.removeEventListener('aregoland-send-event-alternative-proposal', onSendEventAlt);
      window.removeEventListener('aregoland-send-slot-response', onSendSlotResponse);
      window.removeEventListener('aregoland-send-task-invite', onSendTaskInvite);
      window.removeEventListener('aregoland-send-task-status-update', onSendTaskStatusUpdate);
      window.removeEventListener('aregoland-send-task-list-invite', onSendTaskListInvite);
      window.removeEventListener('aregoland-send-task-list-item-status', onSendTaskListItemStatus);
      window.removeEventListener('aregoland-send-task-discussion', onSendTaskDiscussion);
      window.removeEventListener('aregoland-send-room-task-upsert', onSendRoomTaskUpsert);
      window.removeEventListener('aregoland-send-room-task-remove', onSendRoomTaskRemove);
      window.removeEventListener('aregoland-send-room-task-comment', onSendRoomTaskComment);
    };
  }, [identity, manager]);

  // ── Render ─────────────────────────────────────────────────────────────────

  const activeRoomId = activeChatData?.roomId ?? '';
  const activeP2P = p2pStatuses[activeRoomId];

  return (
    <AppErrorBoundary>
    {appLocked && <LockScreen onUnlock={() => setAppLocked(false)} />}
    <div className="size-full flex flex-col">
      <div className="flex-1 min-h-0 relative">
      {profilePicker && (
        <ProfilePickerModal
          profiles={profilePicker.profiles}
          activeId={profilePicker.activeId}
          onPick={(id) => {
            if (id !== profilePicker.activeId) {
              try { switchProfile(id); window.location.reload(); return; } catch {}
            }
            setProfilePicker(null);
          }}
        />
      )}
      {/* Sub f (1070): Übernahme-Versuch-Banner + Selbst-Lock-Modal */}
      <IntrusionAlertBanner
        onSelfLock={() => { setSelfLock(); setAccountLocked(true); }}
        onOpenEmergencyContacts={() => {
          navigateTo("help");
          setTimeout(() => window.dispatchEvent(new CustomEvent("aregoland-open-emergency")), 100);
        }}
      />
      {/* 1261b: Versions-Drift — Soft-Banner als Hinweis, Hard-Block nach Frist. */}
      <UpdateBanner />
      {/* 1261c: Native-APK-Update via Play Store + Grace-Period (nur Android-Shell). */}
      <NativeUpdateBanner />
      <UpdateRequiredScreen />
      <NativeUpdateRequiredScreen />
      {accountLocked && (
        <AccountLockedModal
          onUnlock={() => setAccountLocked(false)}
          onOpenEmergencyContacts={() => {
            navigateTo("help");
            setTimeout(() => window.dispatchEvent(new CustomEvent("aregoland-open-emergency")), 100);
          }}
        />
      )}
      {currentScreen === "welcome" && (
        <WelcomeScreen
          onGetStarted={handleGetStarted}
        />
      )}

      {currentScreen === "dashboard" && (
        <DashboardScreen
          chatUnreadCount={totalUnread}
          onNavigate={(target) => {
            if (target === "menschen") setCurrentScreen("menschen");
            else if (target === "calendar") setCurrentScreen("calendar");
            else if (target === "community") setCurrentScreen("spaces");
            else if (target === "discover") setCurrentScreen("discover");
            else if (target === "cloud") setCurrentScreen("cloud");
            else alert(`Funktion "${target}" ist noch nicht verfügbar.`);
          }}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
          onOpenWeather={() => setCurrentScreen("weather")}
        />
      )}

      {currentScreen === "chatConversation" && activeChatData && (
        <ChatScreen
          chatId={activeChatData.id}
          chatName={activeChatData.name}
          chatAvatar={activeChatData.avatarUrl}
          isGroup={activeChatData.isGroup}
          roomId={activeChatData.roomId}
          onBack={() => setCurrentScreen("menschen")}
          isContactOnline={
            localStorage.getItem("aregoland_hide_online") !== "false"
              ? undefined  // eigener Status versteckt → Gegenseitigkeit
              : hiddenStatusContacts.has(activeChatData.id)
                ? undefined  // Kontakt hat Status versteckt → Indicator ausblenden
                : onlineContacts.has(activeChatData.id)
          }
          chatLockReason={
            contactStatusMap[activeChatData.id] === 'removed'
              ? `${activeChatData.name} hat dich aus den Kontakten entfernt.`
              : contactStatusMap[activeChatData.id] === 'pending'
              ? `${activeChatData.name} hat dich hinzugefügt. Füge ${activeChatData.name} zurück hinzu um antworten zu können.`
              : null
          }
          p2pStatus={activeP2P?.status ?? 'connecting'}
          p2pError={activeP2P?.error ?? null}
          sendP2PMessage={sendP2PMessage}
          sendP2PFile={sendP2PFile}
          sendP2PEdit={sendP2PEdit}
          sendP2PDelete={sendP2PDelete}
          sendP2PChatClear={sendP2PChatClear}
          showToast={(text, type) => setToast({ text, type })}
          onLastMessage={(text) => { updateChatLastMessage(activeChatData.id, text); setChatListVersion((v) => v + 1); }}
          registerMessageHandler={(handler) => { activeChatHandlerRef.current = handler; }}
          unregisterMessageHandler={() => { activeChatHandlerRef.current = null; }}
          registerStatusHandler={(handler) => { activeChatStatusRef.current = handler; }}
          unregisterStatusHandler={() => { activeChatStatusRef.current = null; }}
          registerEditHandler={(handler) => { activeChatEditRef.current = handler; }}
          unregisterEditHandler={() => { activeChatEditRef.current = null; }}
          registerDeleteHandler={(handler) => { activeChatDeleteRef.current = handler; }}
          unregisterDeleteHandler={() => { activeChatDeleteRef.current = null; }}
          registerClearHandler={(handler) => { activeChatClearRef.current = handler; }}
          unregisterClearHandler={() => { activeChatClearRef.current = null; }}
          sendCallSignal={async (signal) => manager.sendCallSignal(activeChatData.roomId, signal)}
          registerCallSignalHandler={(handler) => { activeChatCallRef.current = handler; }}
          unregisterCallSignalHandler={() => { activeChatCallRef.current = null; }}
          onChatCleared={() => { updateChatLastMessage(activeChatData.id, ''); setChatListVersion((v) => v + 1); }}
          deepLinkMessageId={chatDeepLinkMessageId}
          onDeepLinkConsumed={() => setChatDeepLinkMessageId(null)}
          onOpenTaskDiscussion={(containerId, messageId) => {
            setAlltagDeepLink({ containerId, messageId });
            setCurrentScreen("calendar");
          }}
          onOpenGroupProfile={handleOpenGroupProfile}
        />
      )}

      {currentScreen === "profile" && (
        <ProfileScreen
          onBack={() => setCurrentScreen(returnTo)}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
        />
      )}
      {currentScreen === "qrcode" && (
        <QRCodeScreen
          onBack={() => setCurrentScreen(returnTo)}
          initialMode={qrCodeMode}
          onOpenProfile={() => navigateTo("profile")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
        />
      )}
      {currentScreen === "settings" && (
        <SettingsScreen
          onBack={() => setCurrentScreen(returnTo)}
          onFskUpdated={() => setFskStatus(loadFsk())}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenHelp={openHelp}
          onResetAccount={() => {
            manager.disconnectAll();
            // Alles komplett leeren — kein einziger Wert darf übrig bleiben
            localStorage.clear();
            sessionStorage.clear();
            // IndexedDB komplett löschen
            if (indexedDB.databases) {
              indexedDB.databases().then(dbs => { for (const db of dbs) { if (db.name) indexedDB.deleteDatabase(db.name); } });
            }
            // Caches leeren (Service Worker)
            if (caches) {
              caches.keys().then(names => { for (const name of names) caches.delete(name); });
            }
            setContactStatusMap({});
            setTotalUnread(0);
            setIdentity(null);
            setCurrentScreen("welcome");
          }}
        />
      )}
      {currentScreen === "help" && (
        <HelpScreen
          onBack={() => setCurrentScreen(returnTo)}
          onOpenSupport={openSupport}
          initialBedienungFile={pendingBedienungFile}
          onInitialBedienungConsumed={() => setPendingBedienungFile(null)}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
        />
      )}
      {currentScreen === "menschen" && (
        <MenschenScreen
          onBack={() => setCurrentScreen("dashboard")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
          onSelectEntry={handleMenschenOpenChat}
          onStartCall={handleMenschenStartCall}
          onOpenGroupProfile={handleOpenGroupProfile}
          onOpenContactDetail={handleOpenContactDetailFromEntry}
          onOpenChatAtMessage={handleSearchOpenChatAtMessage}
          onOpenRoomMessage={handleSearchOpenRoomMessage}
          onOpenCallContact={handleSearchOpenCallContact}
          entriesVersion={chatListVersion + contactsVersion}
          identity={identity}
          onContactAdded={() => { setContactsVersion((v) => v + 1); setChatListVersion((v) => v + 1); }}
          onCreateGroup={(groupId) => {
            const persisted = loadPersistedChats().find((c) => c.id === groupId);
            if (persisted) {
              openChat(groupId, {
                id: persisted.id,
                name: persisted.name,
                avatarUrl: persisted.avatarUrl,
                isGroup: true,
                roomId: persisted.roomId,
              });
            }
          }}
        />
      )}
      {currentScreen === "groupProfile" && groupProfileData && identity && (
        <GroupProfileScreen
          groupId={groupProfileData.groupId}
          myAregolandId={identity.aregolandId}
          onBack={() => setCurrentScreen("menschen")}
          onStartChat={() => {
            const persisted = loadPersistedChats().find((c) => c.id === groupProfileData.groupId);
            const meta = loadGroupMeta(groupProfileData.groupId);
            if (persisted) {
              openChat(persisted.id, {
                id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl,
                isGroup: true, roomId: persisted.roomId,
              });
            } else if (meta) {
              // Sollte selten passieren — PersistedChat anlegen.
              savePersistedChat({
                id: meta.id, name: meta.name, avatarUrl: meta.avatar ?? '',
                isGroup: true, lastMessage: '', roomId: meta.id,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                sortKey: Date.now(), unreadCount: 0,
              });
              openChat(meta.id, {
                id: meta.id, name: meta.name, avatarUrl: meta.avatar ?? '',
                isGroup: true, roomId: meta.id,
              });
            }
          }}
          onStartCall={() => {
            setToast({ text: 'Gruppen-Anruf folgt — vorerst nur Direkt-Anrufe.', type: 'info' });
          }}
          onOpenMember={(member) => {
            // 1:1-Chat dieses Mitglieds öffnen.
            if (!identity) return;
            const rid = deriveRoomId(identity.aregolandId, member.aregolandId);
            const persisted = loadPersistedChats().find((c) => c.id === member.aregolandId);
            if (persisted) {
              openChat(member.aregolandId, {
                id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl,
                isGroup: false, roomId: persisted.roomId,
              });
            } else {
              savePersistedChat({
                id: member.aregolandId, name: member.displayName, avatarUrl: member.avatar ?? '',
                isGroup: false, lastMessage: '', roomId: rid,
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                sortKey: Date.now(), unreadCount: 0,
              });
              openChat(member.aregolandId, {
                id: member.aregolandId, name: member.displayName, avatarUrl: member.avatar ?? '',
                isGroup: false, roomId: rid,
              });
            }
          }}
          onGroupLeft={() => {
            // Aus PersistedChat-Liste raus, zurück zu Menschen.
            const all = loadPersistedChats().filter((c) => c.id !== groupProfileData.groupId);
            localStorage.setItem('aregoland_chats', JSON.stringify(all));
            setChatListVersion((v) => v + 1);
            setGroupProfileData(null);
            setCurrentScreen("menschen");
          }}
          onMemberAdded={(member) => {
            void sendGroupEventToMembers(groupProfileData.groupId, {
              action: 'member_added',
              member,
            });
          }}
          onMemberRemoved={(aregolandId) => {
            const me = identity;
            const isSelf = !!me && aregolandId === me.aregolandId;
            void sendGroupEventToMembers(groupProfileData.groupId, {
              action: isSelf ? 'left' : 'member_removed',
              memberAregolandId: aregolandId,
            });
          }}
          onMetaUpdated={(meta) => {
            const persisted = loadPersistedChats().find((c) => c.id === meta.id);
            if (persisted) {
              savePersistedChat({
                ...persisted,
                name: meta.name,
                avatarUrl: meta.avatar ?? persisted.avatarUrl,
              });
              setChatListVersion((v) => v + 1);
            }
            void sendGroupEventToMembers(meta.id, {
              action: 'meta_updated',
              groupMeta: { name: meta.name, avatar: meta.avatar },
            });
          }}
        />
      )}
      {currentScreen === "childProfile" && (
        <ChildProfileScreen
          onBack={() => setCurrentScreen("menschen")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
        />
      )}
      {currentScreen === "calendar" && (
        <CalendarScreen
          onBack={() => setCurrentScreen("dashboard")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
          miniChatDeepLink={alltagDeepLink}
          onMiniChatDeepLinkConsumed={() => setAlltagDeepLink(null)}
          onOpenContainerChat={(peerId) => {
            const persisted = loadPersistedChats().find((c) => c.id === peerId);
            if (persisted) {
              openChat(peerId, {
                id: persisted.id,
                name: persisted.name,
                avatarUrl: persisted.avatarUrl,
                isGroup: persisted.isGroup,
                roomId: persisted.roomId,
              });
              return;
            }
            const contact = loadContacts().find((c) => c.aregolandId === peerId);
            if (!contact || !identity) return;
            handleStartChat({
              id: peerId,
              name: contact.displayName,
              avatar: '',
              categories: [],
              type: 'individual',
            });
          }}
          onOpenSpaceTasks={(spaceId) => {
            // 1158c — Sprung aus der „Aus Räumen"-Sektion des Alltag-Tabs in
            // den Aufgaben-Tab des Raums. SpacesScreen verbraucht den
            // `spaceDeepLink` beim Mount.
            setSpaceDeepLink({ spaceId, tab: "tasks" });
            setCurrentScreen("spaces");
          }}
        />
      )}
      {currentScreen === "spaces" && (
        <SpacesScreen
          onBack={() => setCurrentScreen("dashboard")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
          onShowToast={(text, type) => setToast({ text, type: type ?? 'info' })}
          deepLink={spaceDeepLink}
          onDeepLinkConsumed={() => setSpaceDeepLink(null)}
          onOpenTaskDiscussion={(containerId, messageId) => {
            // 1160b — Klick auf eine task_discussion_marker-Pille im Raum-Chat.
            // Springt in den Alltag-Tab und hebt den Kommentar in der
            // Container-Bubble hervor (gleiches Muster wie ChatScreen 1155d).
            setAlltagDeepLink({ containerId, messageId });
            setCurrentScreen("calendar");
          }}
        />
      )}
      {currentScreen === "discover" && (
        <DiscoverScreen
          onBack={() => setCurrentScreen("dashboard")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
        />
      )}
      {currentScreen === "cloud" && (
        <CloudScreen
          onBack={() => setCurrentScreen("dashboard")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
        />
      )}
      {currentScreen === "weather" && (
        <WeatherScreen
          onBack={() => setCurrentScreen("dashboard")}
          onOpenProfile={() => navigateTo("profile")}
          onOpenQRCode={() => navigateTo("qrcode")}
          onOpenSettings={() => navigateTo("settings")}
          onOpenHelp={openHelp}
        />
      )}

      {/* 1201: App-Level ContactDetailModal — Avatar-Tap auf Person aus
          MenschenScreen öffnet dieses Modal. Aktionen aus dem Modal
          (Chat, Anruf, Blockieren, Entfernen) routen an die App-Handler. */}
      {contactDetail && (
        <ContactDetailModal
          contact={contactDetail}
          onClose={() => setContactDetail(null)}
          onUpdateContact={(updated) => setContactDetail(updated)}
          tabs={[]}
          onStartChat={(c) => {
            setContactDetail(null);
            const persisted = loadPersistedChats().find((p) => p.id === c.id);
            if (persisted) {
              openChat(c.id, { id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId });
            } else {
              handleStartChat(c);
            }
          }}
          onStartCall={(c, type) => {
            setContactDetail(null);
            const persisted = loadPersistedChats().find((p) => p.id === c.id);
            if (persisted) {
              openChat(c.id, { id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId });
            } else {
              handleStartChat(c);
            }
            // ChatScreen lauscht auf das Event und startet den Anruf, sobald p2pStatus=connected.
            setTimeout(() => {
              window.dispatchEvent(new CustomEvent("aregoland-start-call", { detail: { type } }));
            }, 300);
          }}
          onRemoveContact={(contactId) => {
            // 1299: Vollständige lokale Tilgung — sonst tauchen Reste aus
            // CallLog oder PersistedChat als Geister-Einträge in der
            // Menschen-Liste auf (siehe buildMenschenEntries-Aggregation).
            const me = identity ?? loadIdentity();
            removeContact(contactId);
            deleteContactStatus(contactId);
            removePersistedChat(contactId);
            removeCallLogEntriesFor(contactId);
            clearCallsSeenFor(contactId);
            if (me) {
              const roomId = deriveRoomId(me.aregolandId, contactId);
              clearChatLocal(roomId);
              manager.disconnect(roomId);
            }
            try {
              const cats = JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}');
              if (contactId in cats) {
                delete cats[contactId];
                localStorage.setItem('aregoland_contact_categories', JSON.stringify(cats));
              }
            } catch { /* localStorage-Parse-Fehler ignorieren */ }
            setContactStatusMap((prev) => { const next = { ...prev }; delete next[contactId]; return next; });
            setOnlineContacts((prev) => { const next = new Set(prev); next.delete(contactId); return next; });
            setContactsVersion((v) => v + 1);
            setChatListVersion((v) => v + 1);
            setContactDetail(null);
          }}
          onBlockContact={(contactId) => {
            void contactId;
            setContactDetail(null);
          }}
        />
      )}

      {/* In-App Toast-Benachrichtigung */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ y: -80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -80, opacity: 0 }}
            onClick={toast.onClick}
            className={`fixed top-4 left-4 right-4 z-[300] p-4 rounded-2xl shadow-2xl backdrop-blur-xl border ${
              toast.onClick ? 'cursor-pointer active:scale-[0.98] transition-transform' : ''
            } ${
              toast.type === 'warning'
                ? 'bg-red-950/90 border-red-800 text-red-200'
                : 'bg-blue-950/90 border-blue-800 text-blue-200'
            }`}
          >
            <div className={`flex items-center ${toast.actionLabel ? 'justify-between' : 'justify-center'} gap-3`}>
              <p className="text-sm font-medium flex-1">{toast.text}</p>
              {toast.actionLabel && toast.onAction && (
                <Button
                  size="sm"
                  onClick={(e) => { e.stopPropagation(); toast.onAction!(); }}
                  className="bg-green-600 hover:bg-green-500 active:bg-green-700 focus-visible:ring-green-500 text-xs"
                >
                  {toast.actionLabel}
                </Button>
              )}
            </div>
            {toast.onClick && <p className="text-[10px] opacity-50 mt-1 text-center">Antippen zum Öffnen</p>}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Globaler Incoming-Call-Banner — zeigt an wenn Chat nicht offen ist */}
      <AnimatePresence>
        {incomingCall && (
          <motion.div
            initial={{ y: -100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -100, opacity: 0 }}
            className="fixed top-0 inset-x-0 z-[200] p-4 bg-gray-900/95 backdrop-blur-xl border-b border-gray-700 shadow-2xl"
          >
            <div className="flex items-center gap-4 max-w-lg mx-auto">
              <div className="p-3 rounded-full bg-blue-600/20 text-blue-400">
                {incomingCall.callType === 'video' ? <Video size={24} /> : <Phone size={24} />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-white font-bold truncate">{incomingCall.chatName}</p>
                <p className="text-gray-400 text-sm">
                  {incomingCall.callType === 'video' ? 'Eingehender Videoanruf...' : 'Eingehender Anruf...'}
                </p>
              </div>
              <div className="flex gap-3">
                <Button
                  variant="danger"
                  size="icon"
                  onClick={rejectIncomingCall}
                  aria-label={i18n.t('common.reject', { defaultValue: 'Ablehnen' })}
                  className="shadow-lg"
                >
                  <PhoneOff size={20} aria-hidden="true" />
                </Button>
                <Button
                  size="icon"
                  onClick={acceptIncomingCall}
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

      {/* Beta-Willkommens-Toast (einmalig) */}
      <AnimatePresence>
        {showBetaWelcome && (
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50"
          >
            <div className="bg-gray-800 border border-gray-700 rounded-2xl p-6 max-w-sm w-full shadow-xl">
              <h3 className="text-base font-bold text-white mb-3">{i18n.t('betaWelcome.title')}</h3>
              <p className="text-sm text-gray-300 leading-relaxed mb-3">
                {i18n.t('betaWelcome.paragraph1')}
              </p>
              <p className="text-sm text-gray-300 leading-relaxed mb-4">
                {i18n.t('betaWelcome.feedbackPrefix')}
                {/* 1356: inline Link bleibt als <button>, aber min-h-[44px] für Touch-Ziel. */}
                <button
                  type="button"
                  onClick={() => { dismissBetaWelcome(); openSupport(); }}
                  className="inline-flex items-center min-h-[44px] px-1 text-amber-400 font-medium hover:text-amber-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded"
                >
                  {i18n.t('betaWelcome.supportLink')}
                </button>
              </p>
              <Button
                variant="warn"
                onClick={dismissBetaWelcome}
                block
                className="bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-black"
              >
                {i18n.t('betaWelcome.dismissButton')}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 1228b: Foto-Backup-Onboarding-Prompt — einmalig pro Identity, nur
          in der nativen Hülle. Im Browser ist die Bridge nicht da und der
          Prompt rendert nichts. */}
      <PhotoBackupOnboardingPrompt identity={identity} />
      </div>
    </div>
    </AppErrorBoundary>
  );
}
