import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import SelectField from "./SelectField";
import { showAppToast } from "@/app/lib/app-toast";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import {
  ArrowLeft, Users, LayoutGrid, Calendar, MessageCircle, Settings,
  Shield, ShieldOff, QrCode, Plus, ChevronRight, Hash, User, Trash2, Edit2, Share2,
  Heart, Home, Clock, Globe,
  Info, Check, X, UserPlus, UserMinus, Crown, Eye, ChevronDown, ChevronUp,
  Pin, ThumbsUp, MessageSquare, Megaphone, Newspaper, Send, Lock, Layers,
  Paperclip, Mic, Play, Pause, Download, FileText, Square,
  Search, Tag, Sparkles, ArrowUpDown, EyeOff, Camera, RotateCcw, Copy, Phone,
  ClipboardList, Filter, ListChecks, Rss, Euro,
  Flag, AlertTriangle, Smile, Unlock, Network, Ban, Inbox, Repeat, ShieldAlert,
  Library, AlertCircle, CloudOff,
} from "lucide-react";
import { useTranslation } from "@/i18n/react";
import i18n from '@/i18n/i18n';
import { loadIdentity, isChildAccount, loadAlId, type LinkedChild } from "@/app/auth/identity";
import { loadFsk, normalizeFskLevels, fskLevelsFloor, fskLevelAllowed, type FskLevel } from "@/app/auth/fsk";
import { LANGUAGES } from "@/app/lib/languages";
import CrisisHelpCard from "./CrisisHelpCard";
import { isCrisisQuery } from "@/app/lib/crisis-help";
import { getActiveAbsences } from "@/app/lib/member-absence";
import { isAccountUnverified, areChildRoomLikesBlocked, areChildCallsBlocked, isChildSpaceSearchOff } from "@/app/lib/child-lock";
// 1129a/b: Die Zwölfer-Grenze beim Beitreten. Der Riegel steht am Server
// (`spaceJoinGuardianDenial`); hier läuft nur die Oberfläche davor.
import {
  spaceJoinGate,
  spaceJoinBlockedKey,
  addSpaceJoinWish,
  loadSpaceJoinWishes,
  withdrawSpaceJoinWish,
  spaceJoinWishState,
  pruneSpaceJoinWishesIfSelfDetermined,
  isSpaceSearchHidden,
  SPACE_JOIN_WISH_EVENT,
  type SpaceJoinWish,
} from "@/app/lib/space-join-guardian";
import { requestSpaceJoinApproval } from "@/app/lib/parent-inbox";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { reportAbsence, withdrawAbsence, requestAbsenceSyncFrom, subscribeAbsenceChanged } from "@/app/lib/absence-sync";
import { getEntriesBySpace, addTimetableEntry, updateTimetableEntry, deleteTimetableEntry } from "@/app/lib/timetable";
import { loadRoomTasks, createAllowed, getRewardBalance, pointsToStars, isRewardActiveForSpace, POINTS_PER_STAR } from "@/app/lib/room-tasks";
import RoomTaskManagerSection from "./RoomTaskManagerSection";
import SpaceEventManagerSection from "./SpaceEventManagerSection";
import { getConfigByChild, addScheduleConfig, updateScheduleConfig, buildDayPlan, getScheduleSummary, getHolidayForDate, getHolidaysBySpace, addHoliday, updateHoliday, deleteHoliday } from "@/app/lib/school-schedule";
import type { TimetableEntry, TimetableEntryStatus, ChildScheduleConfig, DayPlanEntry, DayPlanEntryType } from "@/app/types";
import { addTemplate, generateSlots, getTemplatesBySpace, filterSlotsForMember, addRequest, getRequestsByTemplate, updateRequestStatus, updateSlotStatus, updateTemplate, removeTemplate, purgeExpiredTemplates } from "@/app/lib/booking";
import { bookSlotAsMember, submitRequestAsMember, distributeBookingState, requestBookingSyncFrom, subscribeBookingChanged, notifyBookingChanged } from "@/app/lib/booking-sync";
import StatusDot from "./StatusDot";
import type { AbsenceStatusType, MemberAbsenceStatus, SlotFlexibility, BookingTemplate, BookingRequest, BookingRequestStatus } from "@/app/types";
import { loadContacts, removeContact } from "@/app/auth/contacts";
import { sendContactRequest } from "@/app/lib/contact-pairing";
import { encryptStringWithCode, decryptStringWithCode } from "@/app/lib/short-code-crypto";
import { isProtectedChildInRoom, getVerwalterForKindInRoom, registerKindInRoom, unregisterKindInRoom } from "@/app/lib/menschen-kind-schutz";
import { EntityManagerRow } from "./EntityManagerSheet";
import Toggle, { ToggleTrack } from "./Toggle";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import ScannedElsewhereNotice from "@/app/components/ScannedElsewhereNotice";
import { DragArea, DragPreview, SortableList, moveItem, type DragMoveInfo } from "@/app/components/ui/DragDrop";
import SettingsSection from "./spaces/SettingsSection";
import WebsiteSection from "./spaces/WebsiteSection";
import { renewSite, activateSite, fetchSiteBlocks, type SiteBlockPayload, type HausAdresse } from "@/app/lib/space-site-publish";
import { OrgDraggable, OrgDroppable } from "./spaces/OrgDragDrop";
import SortableTile from "./spaces/SortableTile";
import WorldTab from "./spaces/WorldTab";
import MyRoomsTab from "./spaces/MyRoomsTab";
import StatusTab from "./spaces/StatusTab";
import ReportsTab from "./spaces/ReportsTab";
import { registerPublicSpace, unregisterPublicSpace, purgeSpaceOnServer, searchPublicSpaces, fetchPublicTags, maybeHeartbeat, sendJoinRequest, buildJoinSealed, fetchJoinRequests, respondJoinRequest, loadPendingRequests, savePendingRequest, removePendingRequest, reconcilePendingRequests, maybeFskHeartbeat, fetchFskStatus, fetchCaldavToken, enableCaldavToken, disableCaldavToken, buildCaldavFeedUrl, initSpaceSubscription, fetchSpaceSubscription, paySpaceSubscription, setSpaceAutoRenew, publishSpaceChannelAcl, checkUrlSlugAvailable, fetchSpaceUrlRequest, submitSpaceUrlRequest, submitSpaceProtectionRequest, isEmailShaped, acceptHeir, declineHeir, giveFounderAnchor, maybeClaimFounderAnchor, maybeMirrorFounderGoneAction, postInviteCode, inviteCreateCanonical, type SpaceAnchorResult, type PublicSpace, type JoinRequest, type PendingJoinRequest, type SpaceFeatures, type SpaceReport, type SpaceUrlRequest, type UrlSlugReason } from "@/app/lib/spaces-api";
import { isCurrentHeir, buildEffectiveHeirOrder, heirStaggerIndex, isHeirDueAt, normalizeFounderGoneAction, normalizeHeirMode,
  DEFAULT_FOUNDER_GONE_ACTION, DEFAULT_HEIR_MODE, HEIR_GRACE_DAYS, HEIR_WINDOW_DAYS,
  type FounderGoneAction, type HeirMode } from "@/app/lib/space-heirs";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { markSpaceVisited, daysSinceLastSeen } from "@/app/lib/space-member-seen";
import { reconcileOwnMemberDevicesForSpace } from "@/app/lib/space-member-devices-sync";
import { publishSpaceAlId } from "@/app/lib/space-member-al-id";
import { adoptRosterAlIdsIntoContacts } from "@/app/lib/space-roster-contact-al-id";
import { collectCleanupCandidates, applyMemberCleanup, CLEANUP_THRESHOLD_DAYS, type CleanupAction, type CleanupThresholdDays } from "@/app/lib/space-member-cleanup";
import { applyTopUpToSpacePayState, effectiveSpacePayStatus, ensureSpacePayState, makeInitialSpacePayState, spaceDeleteDaysRemaining, spaceGraceDaysRemaining, spaceShowsGraceBanner, spaceShowsSuspendedOverlay, spaceWritesAllowed, type SpacePayStatus } from "@/app/auth/space-subscription";
import { setSoftBlock, listSoftBlocks, revokeSoftBlock, findActiveBlock as findActiveSoftBlock, formatBlockExpiry, type SoftBlock, type SoftBlockScope, type SoftBlockSuggestion } from "@/app/lib/soft-blocks";
import { setSpaceBan, listSpaceBansForSpace, revokeSpaceBan, type SpaceBan } from "@/app/lib/space-bans";
import { listSpaceNodes, claimSpaceNode, revokeSpaceNode, isNodeOnline, type SpaceNode } from "@/app/lib/space-nodes";
import { toDateStr, parseDate } from "@/app/lib/calendar-grid";
import { PAY_ENFORCEMENT_ENABLED, PAY_TOP_UP_PRICE, formatDateDE as formatPayDateDE, daysUntilIso } from "@/app/lib/pay-status";
import { loadSubscriptions, subscribeToSpaceCalendar, unsubscribeFromSpaceCalendar, broadcastSpaceCalendar, subscribeSubscriptionsChanged, isChildCalendarSubscribeRequiresApproval, requestChildCalendarSubscription } from "@/app/lib/calendar-subscriptions";
import { SeenSet, SpaceVersionStore, BACKFILL_MAX, buildDigest, computeBackfill, randomBackfillDelay, BackfillThrottle, BackfillReceiveLimiter, GossipForwardGate, sanitizeOriginPeerId, type SpaceVersionMeta } from "@/app/lib/gossip";
import { restoreHistoryFloor } from "@/app/lib/restore-choice";
import QrCodeTile from "./QrCodeTile";
import { stampAregoCode, parseAregoCode } from "@/app/lib/arego-code";
import ProfileAvatar from "./ProfileAvatar";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { ROOM_QUEUE_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import ChoicePills from "./ChoicePills";
import NoticeBox from "./NoticeBox";
import SpaceAnchorFailureNotice from "./SpaceAnchorFailureNotice";
import InlineError from "./InlineError";
import { loadChatStorageState, CHAT_STORAGE_STATE_EVENT, type ChatStorageTrouble } from "@/app/lib/chat-storage-state";
import { MediaScrim, MEDIA_SURFACE, MEDIA_SURFACE_HOVER } from "./MediaOverlay";
import Badge, { type BadgeTone } from "./Badge";
import ColorPicker from "./ColorPicker";
import IconPicker from "./IconPicker";
import ProgressBar from "./ProgressBar";
import MultiSelect from "./MultiSelect";
import RadioCardGroup from "./RadioCardGroup";
import { PALETTE_SOLID_CLASS, toPaletteTone, type PaletteTone } from "@/app/lib/palette-color";
import { spaceTextClass, spaceTextMutedClass, type SpaceTextColor } from "@/app/lib/space-text-color";
// Haus-Look (0.1.54 / 6.86): der Gründer stellt ihn hier ein, und die offene
// Haus-Ansicht ist genau die Reichweite, in der er gilt.
import { TINT_CHOICES, TINT_KEY, type TintChoice } from "@/app/lib/theme";
import { useSpaceLook } from "@/app/hooks/use-space-look";
import Tabs from "./Tabs";
import CollapsibleSection from "./CollapsibleSection";
import TextField, { type TextFieldElement } from "./TextField";
import NumberField from "./NumberField";
import SpaceCallOverlay from "./SpaceCallOverlay";
import AddParticipantSheet from "./AddParticipantSheet";
import { SpaceCallManager, type SpaceCallState, type SpaceCallE2EE, type SpaceCallParticipant, type CallMediaType } from "@/app/lib/space-call-manager";
import { nativeNotifyCallScreenVisible, nativeNotifyCallEnded } from "@/app/lib/native/bridge";
import { getRoomChildren, getRoomAncestors, getRoomDescendants, findRoomById, validateRoomParent } from "@/app/lib/room-tree";
import { canAccessRoom, getRoomEffectiveMembers } from "@/app/lib/room-membership";
import { type OrgVisibility, DEFAULT_ORG_VISIBILITY, effectiveOrgVisibility, buildOrgTree, type OrgTreeNode } from "@/app/lib/org-tree";
import {
  type SpaceChatMessage,
  loadSpaceChatMessages,
  saveSpaceChatMessage,
  subscribeSpaceChatsChanged,
  signSpaceChatMessage,
  verifySpaceChatMessage,
  isUnsignedMessage,
  encryptSpaceChatMessage,
  buildBackfillWire,
  acceptIncomingWire,
  fitsStoredBudget,
  decryptSpaceChatMessage,
  encryptSpaceChatMessageMls,
  decryptSpaceChatMessageMls,
  loadPendingDecrypt,
  addPendingDecrypt,
  removePendingDecrypt,
  admitToPendingDecrypt,
  isSpaceChatMessageStored,
} from "@/app/lib/space-chats";
import { hasMedia, deleteChatMedia } from "@/app/lib/chat-media";
import {
  SpaceFileTransport,
  acceptFileWant,
  acceptFileChunk,
  isChunkedFileMessage,
  shouldAutoRequest,
  rememberFileConsent,
  storedBytesFor,
  CHUNKED_MIN_BYTES,
  FILE_WANT_TYPE,
  FILE_CHUNK_TYPE,
} from "@/app/lib/space-chat-files";
import { fileFingerprint } from "@/app/lib/file-chunk-store";
// Byte-Größen in Worten: derselbe Formatierer wie beim Speicher-Limit (2.4.26) —
// 1024er-Basis bis Terabyte, damit „2,0 GB" überall dasselbe heißt.
import { formatBytes, type StorageFitBlocker } from "@/app/lib/storage-limit";
import { useMediaUrl, useChatMediaView } from "@/app/hooks/use-chat-media";
import { useDraft } from "@/app/hooks/use-draft";
import { rememberSpacePlace } from "@/app/lib/ui-restore";
import MediaPreviewTile from "@/app/components/MediaPreviewTile";
import { getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { wakeSpaceMembers, reassertSpaceWakePref } from "@/app/lib/space-wake";
import { decideNotif } from "@/app/lib/notif-gate";
import { postAppNotification } from "@/app/lib/app-notification";
import { targetForSpace } from "@/app/lib/notification-target";
import { spaceEventAllowed, getRoomFloatingSettings } from "@/app/lib/menschen-rooms";
import { markChannelRead, seedChannelRead, channelHasUnseen, countUnseenChannels } from "@/app/lib/space-chat-unread";
import { redistributeFolderKeysToMember } from "@/app/lib/space-cloud-folder-key-sync";
import { signData, isDeviceId } from "@/app/auth/crypto";
import { resolveSenderDisplayName, resolveMemberName, ownDisplayName, ownKnownDisplayName, resolvePeerLabel } from "@/app/lib/app-helpers";
import SpaceCloudTab from "./SpaceCloudTab";
import SpaceDownloadsTab from "./SpaceDownloadsTab";
import SpaceLibraryView from "./SpaceLibraryView";
import EntityCard from "./EntityCard";
import { countLibraryEntitlements, refreshLibraryThrottled } from "@/app/lib/space-library";
import { ENTITLEMENTS_CHANGED_EVENT } from "@/app/lib/space-download-entitlements";
import {
  isChannelEncryptedReady,
  subscribeSenderKeysChanged,
  loadOwnSenderKey,
  loadReceivedSenderKey,
} from "@/app/lib/sender-keys";
import {
  reconcileSpaceSenderKeys,
  rotateSenderKeysForRevokedReaders,
  getOrCreateOwnSenderKey,
  distributeOwnSenderKey,
  rotateAndDistributeOwnSenderKey,
} from "@/app/lib/sender-key-distribution";
import {
  runMlsBootstrapForSpace,
  reconcileMlsMembershipForSpace,
  getActiveEncryptionMode,
  getMlsRegistrationId,
  hasGroupForSpace,
  MLS_GROUPS_CHANGED_EVENT,
} from "@/app/lib/mls";
import {
  type SpaceCustomEmoji,
  loadCustomEmojis,
  addCustomEmoji,
  deleteCustomEmoji,
  replaceCustomEmojis,
  subscribeCustomEmojisChanged,
  resizeEmojiImage,
  EMOJI_SHORTCODE_PATTERN,
  EMOJI_RENDER_PATTERN,
  EMOJI_MAX_BYTES,
  EMOJI_ACCEPT,
} from "@/app/lib/space-custom-emojis";
import {
  uploadSpaceIcon,
  dropSpaceIconRef,
  uploadEmojiBundle,
  dropEmojiBundleRef,
  ensureSpaceImagesLoaded,
  migrateLocalImagesToRefs,
} from "@/app/lib/space-image-transfer";
import { clearSpaceImageRefs } from "@/app/lib/space-image-refs";
import {
  // Konstanten
  DEFAULT_INACTIVITY_SUCCESSION_DAYS,
  SUCCESSION_HEIR_STAGGER_DAYS,
  SPACES_KEY,
  ALL_FEATURES_ON,
  ALL_FEATURES_OFF,
  FEATURE_GROUPS,
  FEATURE_NOT_IMPLEMENTED,
  EMOJI_QUICK,
  EMOJI_QUICK_NAME_KEYS,
  SPACE_TAGS,
  INVITE_TTLS,
  INVITABLE_ROLES,
  ROLE_ORDER,
  ROLE_COLORS,
  TEMPLATES,
  // Types
  type Space,
  type SpaceMember,
  type SpaceComment,
  type SpacePost,
  type SpaceChannel,
  type CustomRole,
  type Room,
  type SpaceTemplate,
  type SpaceRole,
  type SpaceAppearance,
  type JoinIdentityRequirement,
  // Helpers
  loadSpaces,
  canToggleFeature,
  featureHasContent,
  createGlobalChannel,
  saveSpaces,
  loadAppearance,
  saveAppearance,
  loadSpaceTextColor,
  resizeIconImage,
  isReportSeen,
  markReportSeen,
  memberDisplayName,
  applyOrder,
  saveOrder,
  canSeeContent,
  canSeeChannel,
  canWriteChannel,
  computeRestrictedChannelAcls,
  computeCallAcl,
  computeCallModeratorAcl,
  isHighRole,
  getTemplate,
  renameRoleInSpace,
  removeRoleFromSpace,
  memberHasRole,
  memberRoleList,
  addMemberRole,
  removeMemberRole,
  setMemberRole,
  rolesDroppedBySet,
  assignNeedsConfirm,
  addRemovedMember,
  clearRemovedMember,
  applyFounderHandover,
  spaceFskLevels, memberHasDevice, isSameSpacePerson, memberDeviceIds } from "@/app/lib/spaces-domain";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
// Aufgabe 863: Rollen-/Gründer-Signatur — der Gründer signiert Rollen-Grants +
// die manuelle Übergabe, damit Empfänger sie als berechtigt anerkennen.
import {
  createRoleGrant, createFounderTransfer,
  // 863f: Rollen-Vollmacht (Weg b) — automatische Ausstellung/Erneuerung/Widerruf
  // durch den Gründer, Vollmacht-Pfad beim Vergeben durch Bevollmächtigte.
  createRoleDelegation, mergeRoleDelegations, delegationAllowsAt, planDelegationChanges,
  entitledRoleManagers,
  type RoleDelegation,
} from "@/app/lib/space-role-signature";
// 925: Signatur der Rechte-Matrix — jede Änderung an den eigenen Rollen (und
// ihren Häkchen) wird unterschrieben, sonst nimmt sie kein anderes Gerät an.
import { signSpaceRoleMatrix, roleMatrixIsCurrent } from "@/app/lib/space-role-matrix-signature";
import { createSpaceAlIdGrant, spaceAlIdGrantIsCurrent, spaceAlIdForDisplay } from "@/app/lib/space-al-id-grant";
// 1153: Beim Wegräumen eines Hauses geht seine Zwangstausch-Meldung mit (2.1.19).
import { forgetForcedSpaceAlIdNotice } from "@/app/lib/al-id-forced-notice";
import { loadSpaceAnchorFailures, subscribeSpaceAnchorFailures, type SpaceAnchorFailure } from "@/app/lib/space-anchor-failure";
// 1525 Schritt C: Die Haus-Kennung bindet an ihren Gründer.
import { createSpaceId } from "@/app/lib/space-id";
// 1151: Nachweis über die FSK-Stufen-Menge des Hauses (Gründer-Pfad).
import { createSpaceFskGrant, spaceFskGrantIsCurrent, grantableFskLevels } from "@/app/lib/space-fsk-grant";
// 1097: Haus-Tod — der Gründer unterschreibt das Ende, jedes Mitglieds-Gerät
// schaltet daraufhin alles ab (Card 6.87).
import { createSpaceDeath, recordSpaceDeath, isSpaceDead, SPACE_DIED_EVENT } from "@/app/lib/space-death";
import { broadcastSpaceDeath } from "@/app/lib/space-death-sync";
import { createSpaceRemoval } from "@/app/lib/space-removal";
import { attachSpaceSocketAuth } from "@/app/lib/space-socket-auth";
import { getSessionToken } from "@/app/auth/session-token";
import { broadcastSpaceRemoval } from "@/app/lib/space-removal-sync";
import { purgeSpaceData, allowSpaceAgain } from "@/app/lib/space-purge";
// 898: Wer die Haus-Wolke verwalten darf (CAP_MANAGE-Notiz des Gründers), darf
// auch die Raum-Wolke-Rechte vergeben — der Kreis speist den Vollmacht-Planer.
import { loadDelegationPolicy } from "@/app/lib/space-cloud-delegation-policy";
import { AdaptiveSheet, DialogTitle, DialogClose, ConfirmDialog } from "./ui/AppDialog";
import { signalingWsUrl, apiUrl } from "@/app/lib/server-base";
import { writeLocal } from "@/app/lib/local-store";

// 1171b: Long-Press-Handler für Chat-Nachrichten. `onContextMenu` deckt sowohl
// den Desktop-Rechtsklick als auch das Long-Press-Gesto auf iOS/Android
// Browsern ab (Browser feuern dann ein contextmenu-Event auf das Element).
// Zusätzlich wird ein expliziter „Mehr"-Button auf jeder Bubble gerendert,
// damit es ein eindeutiges, sichtbares Affordance gibt.

// 187j: Multi-Role-Permission. Founder/Admin gewähren immer; sonst zählt, ob
// IRGENDEINE Custom-Rolle des Mitglieds das Recht trägt (nicht nur die
// Primär-Rolle). Sicherheitsrelevant: ersetzt das alte
// `customRoles.find(cr => cr.name === myRole)?.permissions.X`, das ein
// Recht aus einer nicht-primären Rolle übersah.
function memberGrantsPerm(
  member: Pick<SpaceMember, "role" | "roles"> | undefined,
  customRoles: CustomRole[] | undefined,
  perm: keyof CustomRole["permissions"],
): boolean {
  if (!member) return false;
  const roles = memberRoleList(member);
  if (roles.includes("founder") || roles.includes("admin")) return true;
  const crs = customRoles ?? [];
  return roles.some(r => Boolean(crs.find(cr => cr.name === r)?.permissions[perm]));
}

// ── Component ──

interface SpacesScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  deepLink?: {
    spaceId: string;
    tab?: string;
    autoCall?: 'audio' | 'video';
    /**
     * 1160b: Sprung in einen konkreten Channel mit optionaler Highlight-Message.
     * Wird gesetzt, wenn der Mini-Chat unter einer Multi-Member-Bubble auf
     * „Im Chat öffnen" klickt oder die Hauptchat-Pille einen Raum-Chat
     * referenziert.
     */
    channelId?: string;
    focusMessageId?: string;
  } | null;
  onDeepLinkConsumed?: () => void;
  /**
   * 1160b: Klick auf eine task_discussion_marker-Pille im Raum-Chat-Verlauf.
   * App.tsx setzt damit den `alltagDeepLink` und schaltet auf den Alltag-Tab.
   */
  onOpenTaskDiscussion?: (containerId: string, messageId: string) => void;
  /**
   * 328d: Haus-Einladung von außen — entweder per `?invite=`-Web-Link beim
   * App-Start oder aus dem allgemeinen QR-Scanner (QRCodeScreen). Roh-Code
   * (Registry-Kurzcode ODER Base64-space-invite); der Beitritt läuft über
   * dieselbe Logik wie der Haus-eigene Scanner.
   */
  initialInvite?: string | null;
  onInviteConsumed?: () => void;
}

// Status-Ton + Textfarbe + Label-Schlüssel je Anfrage-Status (Moderator-Inbox,
// Aufgabe 190d). Farbe trägt nie allein die Bedeutung — daneben steht immer der
// Text (EAA: nicht nur über Farbe unterscheiden).
const BOOKING_REQUEST_STATUS_META: Record<BookingRequestStatus, { tone: string; text: string; labelKey: string }> = {
  pending:  { tone: "bg-warning", text: "text-warning", labelKey: "spaces.bookingRequestStatusPending" },
  accepted: { tone: "bg-accent", text: "text-accent", labelKey: "spaces.bookingRequestStatusAccepted" },
  declined: { tone: "bg-danger",   text: "text-danger",   labelKey: "spaces.bookingRequestStatusDeclined" },
  counter:  { tone: "bg-accent",  text: "text-accent",  labelKey: "spaces.bookingRequestStatusCounter" },
};

// 366u: Zeichenvorrat des 6-Zeichen-Einladungscodes — identisch zum CHARSET des
// Servers (ohne verwechselbare Zeichen I/O/0/1). Der Client erzeugt den Code
// jetzt selbst, damit er Haus-/Gründer-Name VOR dem Registrieren mit dem aus dem
// Code abgeleiteten Schlüssel sealen kann (der Server vergab den Code früher erst
// NACH dem Empfang der Klartext-Namen — zu spät zum Verschlüsseln).
const INVITE_CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// ── Medien-Bubbles im Haus-Chat ─────────────────────────────────────────────
//
// Die Bytes liegen im Medien-Speicher, die Nachricht trägt nur die `mediaId` —
// geholt wird erst beim Rendern. Eigene Komponenten, weil ein Hook nicht in
// einer `.map()`-Schleife stehen darf.

function SpaceImageBubble({ msg, children }: { msg: SpaceChatMessage; children?: React.ReactNode }) {
  const { t } = useTranslation();
  // Behalten je Gerät (851o, Haus-Chat = Herkunft 'space'): nur Vorschau-Gerät →
  // Spiegelbild + „Original laden"; sonst das Vollbild.
  const { full, preview, loading, loadOriginal } = useChatMediaView(msg, "space");
  if (full) {
    return (
      <div>
        <img
          src={full}
          alt={msg.fileName ?? t("chat.image.alt")}
          className="max-w-full rounded-t-2xl cursor-pointer"
          onClick={() => window.open(full, "_blank")}
        />
        {children}
      </div>
    );
  }
  if (preview) {
    const isVideo = msg.fileMime?.startsWith("video/") ?? false;
    return (
      <div>
        <button
          type="button"
          onClick={loadOriginal}
          aria-label={t("common.loadOriginal")}
          aria-busy={loading}
          className="block w-full overflow-hidden rounded-t-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <MediaPreviewTile
            previewUrl={preview}
            loading={loading}
            alt={msg.fileName ?? t("chat.image.alt")}
            isVideo={isVideo}
            loadLabel={t("common.loadOriginal")}
            className="rounded-t-2xl"
            mediaClassName="max-w-full object-contain"
          />
        </button>
        {children}
      </div>
    );
  }
  return <div className="px-3 py-2 text-xs opacity-70">{t("chat.mediaLoading")}</div>;
}

function SpaceAudioBubble({
  msg, isMe, playing, onToggle,
}: {
  msg: SpaceChatMessage;
  isMe: boolean;
  playing: boolean;
  onToggle: (url: string) => void;
}) {
  const { t } = useTranslation();
  const url = useMediaUrl(msg);
  if (!url) return <div className="px-3 py-2 text-xs opacity-70">{t("chat.mediaLoading")}</div>;
  return (
    <div className="px-3 py-2 flex items-center gap-2">
      <button
        onClick={() => onToggle(url)}
        aria-label={playing ? t("common.pause") : t("common.play")}
        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${isMe ? "bg-fg/20 hover:bg-fg/30" : "bg-surface-2 hover:bg-surface-2"} transition-colors`}
      >
        {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} className="ms-0.5" aria-hidden="true" />}
      </button>
      <div className="flex-1">
        <div className={`h-1 rounded-full ${isMe ? "bg-fg/30" : "bg-surface-2"}`}>
          <div className={`h-1 rounded-full w-0 ${isMe ? "bg-fg/70" : "bg-accent"}`} />
        </div>
      </div>
      <Mic size={12} className="opacity-50 shrink-0" aria-hidden="true" />
    </div>
  );
}

/**
 * 870: Eine große Datei, deren Bytes noch nicht auf diesem Gerät liegen. Die
 * Nachricht ist vollständig da (Name, Größe, Abdruck, Signatur) — die Bytes
 * kommen gestückelt nach, entweder von selbst oder auf Antippen.
 *
 * Es gibt hier KEINEN „zu groß"-Zustand: jede Datei ist ladbar, egal wie groß.
 */
function SpacePendingFileBubble({
  msg, channelId, progress, tooBig, onLoad,
}: {
  msg: SpaceChatMessage;
  channelId: string;
  progress?: { done: number; total: number };
  /** 870r: Gesetzt, wenn die Datei auf dieses Gerät gar nicht passt. */
  tooBig?: StorageFitBlocker;
  onLoad: () => void;
}) {
  const { t } = useTranslation();
  // Wie viel schon auf der Platte liegt. Ohne diesen Blick sähe eine zu 95 %
  // geladene Datei nach einem App-Neustart aus wie eine, die noch gar nicht
  // angefangen ist — die Teile sind ja da, es fragt nur keiner nach.
  const [storedBytes, setStoredBytes] = useState(0);
  const total = msg.fileSize ?? 0;
  const msgId = msg.id;
  const running = !!progress;
  useEffect(() => {
    let alive = true;
    void storedBytesFor(channelId, msgId, total).then(bytes => { if (alive) setStoredBytes(bytes); });
    return () => { alive = false; };
    // `running` statt `progress`: nachsehen lohnt nur, wenn eine Übertragung
    // beginnt oder endet — bei jedem Fortschritts-Schritt wäre es ein
    // Datenbank-Zugriff je Prozent, für eine Zahl, die sich dabei gar nicht ändert
    // (gezählt werden nur fertig abgelegte Teile).
  }, [channelId, msgId, total, running]);
  const name = msg.fileName ?? t("chat.file.fallbackName");
  const percent = progress && progress.total > 0
    ? Math.round((progress.done / progress.total) * 100)
    : 0;
  const started = storedBytes > 0;
  // 870r: Passt sie überhaupt hierher? Dann steht da, WARUM nicht — und kein
  // Knopf, der nie zum Ziel führen kann. Die Datei ist nicht verloren: sie liegt
  // bei den anderen und lässt sich auf einem Gerät mit mehr Platz holen.
  if (tooBig) {
    return (
      <div className="px-3 py-2 flex items-start gap-2">
        <AlertTriangle size={18} className="shrink-0 text-warning mt-0.5" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="text-sm truncate">{name}</div>
          <div className="text-[11px] text-warning">
            {tooBig.reason === "limit"
              ? t("spaces.fileOverLimit", { size: formatBytes(total), limit: formatBytes(tooBig.capacityBytes) })
              : t("spaces.fileOverDevice", { size: formatBytes(total), space: formatBytes(tooBig.capacityBytes) })}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="px-3 py-2 flex items-center gap-2">
      <FileText size={18} className="shrink-0 opacity-70" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-sm truncate">{name}</div>
        {running ? (
          <ProgressBar
            value={percent}
            label={t("spaces.fileLoadingPercent", { percent })}
            ariaLabel={name}
            className="mt-1"
          />
        ) : (
          <div className="text-[11px] opacity-70">
            {started
              ? t("spaces.fileStoredOf", { done: formatBytes(storedBytes), total: formatBytes(total) })
              : formatBytes(total)}
          </div>
        )}
      </div>
      {!running && (
        <Button variant="soft" size="sm" onClick={onLoad} className="text-xs shrink-0">
          {started ? t("spaces.continueFile") : t("spaces.loadFile")}
        </Button>
      )}
    </div>
  );
}

function SpaceFileBubble({ msg }: { msg: SpaceChatMessage }) {
  // Haus-Chat-Videos (type:'file', Video-MIME) können auf einem Vorschau-Gerät
  // reduziert sein (851ai) → Poster + „Original laden"; sonstige Dateien behalten
  // die Download-Zeile.
  const isVideo = msg.fileMime?.startsWith("video/") ?? false;
  return isVideo ? <SpaceVideoFileBubble msg={msg} /> : <PlainSpaceFileBubble msg={msg} />;
}

function PlainSpaceFileBubble({ msg }: { msg: SpaceChatMessage }) {
  const { t } = useTranslation();
  const url = useMediaUrl(msg);
  if (!url) return <div className="px-3 py-2 text-xs opacity-70">{t("chat.mediaLoading")}</div>;
  return (
    <a href={url} download={msg.fileName} className="px-3 py-2 flex items-center gap-2 hover:opacity-80 transition-opacity">
      <FileText size={18} className="shrink-0 opacity-70" aria-hidden="true" />
      <span className="text-sm truncate flex-1">{msg.fileName ?? t("chat.file.fallbackName")}</span>
      <Download size={14} className="shrink-0 opacity-50" aria-hidden="true" />
    </a>
  );
}

function SpaceVideoFileBubble({ msg }: { msg: SpaceChatMessage }) {
  const { t } = useTranslation();
  const { full, preview, loading, loadOriginal } = useChatMediaView(msg, "space");
  if (full) {
    return (
      <a href={full} download={msg.fileName} className="px-3 py-2 flex items-center gap-2 hover:opacity-80 transition-opacity">
        <FileText size={18} className="shrink-0 opacity-70" aria-hidden="true" />
        <span className="text-sm truncate flex-1">{msg.fileName ?? t("chat.file.fallbackName")}</span>
        <Download size={14} className="shrink-0 opacity-50" aria-hidden="true" />
      </a>
    );
  }
  if (preview) {
    return (
      <button
        type="button"
        onClick={loadOriginal}
        aria-label={t("common.loadOriginal")}
        aria-busy={loading}
        className="block w-full overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <MediaPreviewTile
          previewUrl={preview}
          loading={loading}
          alt={msg.fileName ?? t("chat.image.alt")}
          isVideo
          loadLabel={t("common.loadOriginal")}
          mediaClassName="max-w-full object-contain"
        />
      </button>
    );
  }
  return <div className="px-3 py-2 text-xs opacity-70">{t("chat.mediaLoading")}</div>;
}

function generateInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => INVITE_CODE_CHARSET[b % INVITE_CODE_CHARSET.length]).join('');
}

/**
 * 1133i — der Vor-Ort-QR eines Kinder-Hauses.
 *
 * In ein Haus, dessen oberste Stufe unter FSK 16 liegt, kommt man nur über einen
 * QR, den Gründer oder Admin in Person zeigt. Sechs Zeichen kann man vorlesen,
 * abtippen und in einen Link legen — genau das darf bei einem Haus voller Kinder
 * unter 16 nicht sein. An seine Stelle tritt ein langes Zufallswort: dasselbe
 * Alphabet (der Server hebt beim Nachschlagen auf Großschreibung an, und der
 * Code bleibt der Schlüssel zum Entsiegeln der Namen), aber 26 Zeichen aus 32
 * ≈ 130 Bit. Abtippen wird niemand.
 *
 * Der Riegel selbst steht im Server (`spaceNeedsQrInvite`), nicht hier — diese
 * Seite entscheidet nur, was sie anbietet.
 */
/**
 * Wie oft ein gescheiterter Gründer-Anker von selbst noch einmal versucht wird.
 *
 * Fünf Minuten, und die Zahl ist mit Absicht groß: der häufigste Grund (Netz
 * weg) wird schon vom `online`-Ereignis abgedeckt und wirkt sofort. Dieser Takt
 * ist nur für den Fall, den der Browser nicht meldet — der Server antwortete
 * nicht, während das Gerät online war. Enger getaktet wäre er Lärm auf einer
 * Leitung, die ohnehin nicht antwortet (**P13**).
 */
const ANCHOR_RETRY_MS = 5 * 60_000;

const QR_INVITE_TOKEN_LENGTH = 26;
function generateQrInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(QR_INVITE_TOKEN_LENGTH));
  return 'QR' + Array.from(bytes, (b) => INVITE_CODE_CHARSET[b % INVITE_CODE_CHARSET.length]).join('');
}

/**
 * 1133i — Braucht dieses Haus den Vor-Ort-QR statt des Kurzcodes?
 *
 * Maßgeblich ist die OBERSTE Stufe der Menge: ein Haus `{0,6,12}` ist ein reines
 * Kinder-Haus, in das seit 1133h ohnehin kein Erwachsener hineinkommt. Steht 16
 * oder 18 in der Menge, hat das Haus erwachsene Mitglieder und bleibt beim
 * Kurzcode.
 *
 * Das ist nur die Vorab-Vermutung fürs Anzeigen. Kennt dieses Gerät die Menge
 * noch nicht, steht in `spaceFskLevels` die nach oben offene Ersatzmenge und die
 * Vermutung fällt auf „normales Haus" — dann korrigiert der Server mit
 * `qr_only`, und `registerInviteToRegistry` stellt den QR trotzdem aus.
 */
function spaceNeedsQrInvite(space: Pick<Space, "fsk" | "fskLevels">): boolean {
  return Math.max(...spaceFskLevels(space), 0) < 16;
}

/**
 * 880: Haus-Weck-Rufe (`kind:'space'`, inhaltsfrei) laufen über
 * {@link wakeSpaceMembers} in `space-wake.ts`. Wer geweckt werden darf,
 * entscheidet dort der veröffentlichte Weck-Wunsch des jeweiligen Empfängers:
 * `important` (@Erwähnung, News/Ankündigung, Moderator-Ereignisse) weckt jeden
 * außer „Stumm", `chat` (die normale Nachricht) nur, wer „Alle" gewählt hat.
 * Deckel und wandernder Startpunkt ebenfalls dort, die Vorfahrt der
 * 1:1-Nachricht in `push-wakeup.ts`.
 */

/**
 * 873u: Alle Kanäle eines Hauses flach — die eigenen plus die der Unter-Räume.
 * Für die Ungelesen-Marken (jeder Kanal hat seine eigene).
 */
function collectSpaceChannels(space: {
  channels?: readonly SpaceChannel[];
  rooms?: readonly { channels?: readonly SpaceChannel[] }[];
}): SpaceChannel[] {
  const out: SpaceChannel[] = [...(space.channels ?? [])];
  for (const r of space.rooms ?? []) out.push(...(r.channels ?? []));
  return out;
}

/**
 * 873i: Wen darf ein Beitrag (News/Ankündigung/Termin) wecken? Nur Mitglieder, die
 * ihn auch SEHEN dürfen — ein rollen-beschränkter Beitrag soll niemanden wecken,
 * der danach nichts findet. Der Autor selbst fällt in wakeSpaceTargets weg.
 */
function postWakeTargets(
  space: { members?: readonly { deviceId: string; role?: string; roles?: readonly string[] }[] },
  post: { public?: boolean; readRoles?: readonly string[] },
): string[] {
  return (space.members ?? [])
    .filter(m => canSeeContent(m.roles ?? m.role, post))
    .map(m => m.deviceId);
}

/**
 * Ton eines Rollen-Schildchens (0.1.39). Die eingebauten Rollen tragen ihre
 * Funktions-Rolle (Gründer = Warnung, Admin = Gefahr, Gast = neutral), eine
 * Custom-Rolle ihren Palette-Ton. Vorher wurde die Farbe einer Custom-Rolle als
 * Inline-Stil aus der gespeicherten Hex-Farbe zusammengesetzt
 * (`backgroundColor: farbe + "30"`) — das kippte in Hell/Dunkel mit, hielt keinen
 * geprüften Kontrast und liess sich vom Erscheinungsbild nicht erreichen.
 */
/**
 * Voll-deckende Fläche für den kleinen Rollen-Punkt. Die Palette-Töne kommen aus
 * der EINEN Liste in `palette-color.ts` (0.1.42), die Funktions-Rollen aus ihren
 * eigenen Rollen — kein zweiter Klassen-Katalog.
 */
function roleDotClass(tone: BadgeTone): string {
  if (tone === "warning") return "bg-warning";
  if (tone === "danger") return "bg-danger";
  if (tone === "accent") return "bg-accent";
  if (tone === "neutral") return "bg-surface-2";
  return PALETTE_SOLID_CLASS[tone as PaletteTone];
}

function roleBadgeTone(roleId: string, customRoles?: CustomRole[]): BadgeTone {
  if (roleId === "founder") return "warning";
  if (roleId === "admin") return "danger";
  if (roleId === "guest") return "neutral";
  const cr = customRoles?.find(c => c.name === roleId);
  return cr ? toPaletteTone(cr.color) : "neutral";
}

export default function SpacesScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, deepLink, onDeepLinkConsumed, onOpenTaskDiscussion, initialInvite, onInviteConsumed }: SpacesScreenProps) {
  const { t } = useTranslation();
  const identity = useMemo(() => loadIdentity(), []);
  // 223b: FSK live halten — saveFsk feuert `aregoland-fsk-updated`. Sonst bleiben
  // Erstellen-Gate (canCreateSpace) und Raum-FSK-Filter (passesFsk) auf dem
  // Mount-Wert hängen, bis die Ansicht neu lädt.
  const [userFsk, setUserFsk] = useState(() => loadFsk());
  useEffect(() => {
    const refreshFsk = () => setUserFsk(loadFsk());
    window.addEventListener("storage", refreshFsk);
    window.addEventListener("aregoland-fsk-updated", refreshFsk);
    return () => {
      window.removeEventListener("storage", refreshFsk);
      window.removeEventListener("aregoland-fsk-updated", refreshFsk);
    };
  }, []);
  // 552h: Haus-„Gefällt-mir"/Upvote-Zähler sind für Kind-Konten gesperrt, bis der
  // Verwalter sie freigibt (EU-Leitlinie 6.3.1.9). Live halten — die Freigabe
  // kommt E2E vom Verwalter und feuert `aregoland-room-likes-changed`.
  const [childLikesBlocked, setChildLikesBlocked] = useState(() => areChildRoomLikesBlocked());
  useEffect(() => {
    const refresh = () => setChildLikesBlocked(areChildRoomLikesBlocked());
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-room-likes-changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-room-likes-changed", refresh);
    };
  }, []);
  const [spaces, setSpaces] = useState<Space[]>(() => applyOrder(loadSpaces()));
  // 681: Die Antwort auf einen Versions-Sync kommt versiegelt über den
  // Inbox-Pfad an (use-inbox-listener `space_sync`), der nur localStorage
  // schreibt + `notifySpacesChanged` feuert — nicht mehr über den früheren
  // Meta-WS-Merge, der direkt in diesen State schrieb. Ohne Abo hier bliebe
  // die offene Ansicht stale und der nächste lokale `persistSpace` würde den
  // gemergten localStorage-Stand mit alten In-Memory-Daten überschreiben.
  useEffect(() => subscribeSpacesChanged(() => {
    const ordered = applyOrder(loadSpaces());
    // 873u: Kanäle, die wir zum ersten Mal sehen, mit ihrem aktuellen Stand als
    // gelesen einbuchen — sonst leuchtete nach einem Beitritt der ganze Bestand
    // als „neu" auf. Erst was DANACH kommt, gilt als ungelesen.
    for (const s of ordered) seedChannelRead(collectSpaceChannels(s));
    setSpaces(ordered);
    setSelectedSpace(prev => prev ? (ordered.find(s => s.id === prev.id) ?? prev) : prev);
  }), []);
  const [view, setView] = useState<"list" | "newMenu" | "templates" | "features" | "create" | "detail" | "discover" | "scanInvite" | "library">("list");
  // 1154: Die Haus-Suche ist ab jetzt von ZWEI Stellen erreichbar — aus dem
  // Kopf-Menü der Liste und aus „Neues Haus". Der Zurück-Pfeil muss dorthin
  // führen, wo der Mensch hergekommen ist; ein fester Rücksprung auf „Neues
  // Haus" setzte ihn sonst auf einen Schirm, den er nie geöffnet hat.
  const [discoverFrom, setDiscoverFrom] = useState<"list" | "newMenu">("newMenu");
  /**
   * Wie viele gebundene Inhalte mein Konto besitzt (Card 6.96). Nur dafür da, ob
   * der Weg ins Regal in der Haus-Liste überhaupt dasteht — ein leeres Regal ist
   * kein Hinweis, sondern Lärm (**P13**). Zieht am Berechtigungs-Ereignis nach,
   * damit eine gerade eingetroffene Berechtigung den Einstieg sofort erscheinen
   * lässt.
   */
  const [libraryCount, setLibraryCount] = useState<number>(() => {
    try { return countLibraryEntitlements(); } catch { return 0; }
  });
  useEffect(() => {
    const recount = () => {
      try { setLibraryCount(countLibraryEntitlements()); } catch { /* Speicher weg */ }
    };
    recount();
    // Und einmal (gedrosselt) bei den Häusern nachfragen. Ohne das gäbe es ein
    // Henne-und-Ei: der Weg ins Regal steht nur da, wenn schon eine Berechtigung
    // hier liegt — und die kommt erst, wenn jemand danach fragt. Auf einem
    // frischen Gerät bliebe die Bibliothek sonst unsichtbar.
    try { refreshLibraryThrottled(); } catch { /* offline */ }
    window.addEventListener(ENTITLEMENTS_CHANGED_EVENT, recount);
    return () => window.removeEventListener(ENTITLEMENTS_CHANGED_EVENT, recount);
  }, []);
  const [selectedTemplate, setSelectedTemplate] = useState<SpaceTemplate | null>(null);
  // Aufgabe 1170b: in der Templates-View aufgeklappte Kachel (zeigt die zwei
  // Aktions-Buttons „Sofort erstellen" + „Anpassen"). Nur eine Kachel zur Zeit
  // offen.
  const [expandedTemplate, setExpandedTemplate] = useState<SpaceTemplate | null>(null);
  // Aufgabe 1170b: Features, die der neue Raum bekommen soll. Wird beim
  // Vorlagen-Klick aus tmpl.defaultFeatures gesetzt; in der Häkchen-Sicht
  // kann der Gründer einzelne Toggle umlegen.
  const [selectedFeatures, setSelectedFeatures] = useState<SpaceFeatures>(() => ({ ...ALL_FEATURES_OFF }));
  const [selectedSpace, setSelectedSpace] = useState<Space | null>(null);

  // Haus-Look (0.1.54 / 6.86): gilt, solange die Haus-Ansicht offen ist — und
  // damit für alles darunter (Übersicht, Räume, Chats, Aufgaben). Verlassen,
  // Modul-Wechsel und App-Ende räumen ihn ab, weil dieser Screen dabei abgebaut
  // wird. Gemerkt wird nichts: der Look hängt an dem Haus, das gerade auf dem
  // Schirm ist, nie an einem gespeicherten „ich bin in Haus X".
  useSpaceLook(view === "detail" && selectedSpace ? selectedSpace.id : null);

  // Kachel-Reorder: Maus/Stift greifen erst nach 8 px Weg (damit ein Klick auf
  // die Kachel ein Klick bleibt), der Finger nach 200 ms Langdruck (bis dahin
  // scrollt ein Wisch normal). Die Tastatur-Bedienung (Leertaste greifen,
  // Pfeile verschieben, WCAG 2.1.1) steckt fest in `SortableList`.
  const tileActivation = { distance: 8 };
  const tileTouchActivation = { delay: 200, tolerance: 5 };

  // Search & filter & sort
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterTag, setFilterTag] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<"activity" | "name" | "tags" | "joined">("activity");
  const searchInputRef = useRef<TextFieldElement>(null);
  const isDragging = useRef(false);

  // Create form
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [customTagInput, setCustomTagInput] = useState("");
  // 204d: sichtbare Warnung, wenn in einem MLS-gelockten Raum nicht
  // verschluesselt gesendet werden kann (fail-closed statt Klartext).
  const [sendError, setSendError] = useState<string | null>(null);
  // Aufgabe 1173a: Hinweis-Banner nach Raum-Erstellung mit Erbfolge-Empfehlung.
  // Wird einmalig direkt nach handleCreateSpace gesetzt und vom „Verstanden"-
  // Knopf geschlossen. Default: bei jeder Erstellung anzeigen (kein Skip-Flag).
  const [successionHint, setSuccessionHint] = useState<{ spaceId: string; spaceName: string } | null>(null);
  // Space appearance
  const [spaceIcon, setSpaceIcon] = useState<{ type: "emoji" | "image"; value: string } | null>(null);
  const [spaceBanner, setSpaceBanner] = useState<{ type: "color"; value: string } | null>(null);
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showBannerPicker, setShowBannerPicker] = useState(false);
  // Die 16 Haus-Symbole als Menge für die Symbol-Auswahl (0.1.47) — einmal für
  // beide Stellen (Haus anlegen und Haus-Einstellungen). Der lesbare Name
  // gehört dem Aufrufer, nicht dem Baustein: nur hier ist bekannt, dass „🏫"
  // in diesem Feld die Schule meint.
  const emojiIconOptions = useMemo(
    () => EMOJI_QUICK.map(em => ({ key: em, icon: em, label: t(EMOJI_QUICK_NAME_KEYS[em]) })),
    [t],
  );
  // 194b: Fehlermeldung beim Icon-Bild (Verarbeitung fehlgeschlagen oder
  // Speicher voll) — wird inline am Erscheinungsbild-Block angezeigt statt
  // stumm geschluckt.
  const [appearanceError, setAppearanceError] = useState<string | null>(null);
  const iconFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);

  // Detail
  const [activeTab, setActiveTab] = useState<"overview" | "news" | "chats" | "tasks" | "events" | "members" | "settings" | "world" | "myRooms" | "status" | "timetable" | "reports" | "organigram">("overview");

  // 1222d: Sub-Tab im geöffneten Raum — Kanäle oder Haus-Wolke. Wir merken
  // uns die Wahl pro Session, damit Raum-Wechsel sie nicht zurücksetzen.
  // 6.94: dritter Bereich „Downloads" — was das Haus BEREITSTELLT, neben der
  // Wolke daneben (dem Arbeits-Speicher) und den Kanälen.
  const [roomSubTab, setRoomSubTab] = useState<"chats" | "files" | "downloads">("chats");

  // Aufgabe 1196c: ausgeklappte Organigramm-Knoten (Default: alles auf).
  // Set hält die Raum-IDs, die der Nutzer eingeklappt hat — leer = alles offen.
  const [organigramCollapsed, setOrganigramCollapsed] = useState<Set<string>>(new Set());

  // Aufgabe 1196d: Edit-Mode im Organigramm. Nur Founder/Admin schaltet ihn ein,
  // ermöglicht Drag-and-Drop: Rolle → Mitglied (setzt member.role), Mitglied → Raum
  // (erweitert Privacy-Maske memberIds). `organigramActiveDragType` steuert das
  // Highlighting der passenden Drop-Targets während eines Drag-Vorgangs.
  const [organigramEditMode, setOrganigramEditMode] = useState(false);
  const [organigramActiveDragType, setOrganigramActiveDragType] = useState<"role" | "member" | null>(null);
  const [organigramActiveDragLabel, setOrganigramActiveDragLabel] = useState<string>("");
  const organigramActivation = { distance: 6 };
  const organigramTouchActivation = { delay: 200, tolerance: 8 };
  // 526b: Tastatur-Alternative zum freien Verschieben (Spatial-Drag) im Organigramm-
  // Edit-Mode. Das Ziehen aus der Palette ist mit der Maus/Touch gar nicht per
  // Tastatur nachstellbar (WCAG 2.1.1) — deshalb pro Raum ein „Mitglied zuweisen"-
  // Knopf (öffnet Picker → addMemberToRoom) und pro Mitglied-Chip ein „Rolle ändern"-
  // Knopf (öffnet Picker → handleChangeRole). Lösen dieselbe Zuordnung wie der Drag aus.
  const [orgAddMemberRoomId, setOrgAddMemberRoomId] = useState<string | null>(null);
  const [orgChangeRoleMember, setOrgChangeRoleMember] = useState<{ deviceId: string; name: string } | null>(null);

  // Kachel-Grid Reihenfolge
  type TileId = "news" | "chats" | "tasks" | "events" | "members" | "settings" | "world" | "myRooms" | "status" | "timetable" | "reports" | "organigram" | "reportAbsence" | "createBookingSlots";
  const TILE_DEFAULTS: TileId[] = ["reportAbsence", "createBookingSlots", "news", "chats", "tasks", "events", "myRooms", "timetable", "status", "members", "organigram", "reports", "settings", "world"];
  const loadTileOrder = (spaceId: string): TileId[] => {
    try {
      const raw: TileId[] = JSON.parse(localStorage.getItem(`aregoland_space_tiles_${spaceId}`) ?? "[]");
      if (!raw.length) return TILE_DEFAULTS;
      const valid = new Set(TILE_DEFAULTS);
      const filtered = raw.filter(id => valid.has(id));
      for (const d of TILE_DEFAULTS) { if (!filtered.includes(d)) filtered.push(d); }
      return filtered;
    } catch { return TILE_DEFAULTS; }
  };
  const saveTileOrder = (spaceId: string, order: TileId[]) => {
    writeLocal(`aregoland_space_tiles_${spaceId}`, JSON.stringify(order));
  };
  // 195b: Kachel-Reihenfolge wird pro Raum frisch aus localStorage gelesen
  // (loadTileOrder im Render), NICHT in geteiltem State gehalten. Sonst würde
  // die im ersten geöffneten Raum geladene Reihenfolge allen weiteren Räumen
  // aufgedrückt. Diese State-Variable triggert nur den Re-Render nach einem
  // Drag — der Wert selbst wird nicht gelesen.
  const [, setTileGridVersion] = useState(0);

  // Settings tag picker
  const [showSettingsTagPicker, setShowSettingsTagPicker] = useState(false);
  const [settingsCustomTag, setSettingsCustomTag] = useState("");
  // Beschreibung im Einstellungs-Tab: das Eingabefeld (0.1.37) ist controlled,
  // die Stelle war vorher ein uncontrolled `defaultValue` + Speichern beim
  // Verlassen. Der Wert wird darum beim Haus-Wechsel neu gesetzt; gespeichert
  // wird weiterhin erst beim Verlassen des Feldes.
  const [settingsDescription, setSettingsDescription] = useState("");

  // Invite
  const [inviteRole, setInviteRole] = useState<SpaceRole>("guest");
  const [inviteTtlId, setInviteTtlId] = useState("24h");
  const [customTtlValue, setCustomTtlValue] = useState("14");
  const [customTtlUnit, setCustomTtlUnit] = useState<"hours" | "days">("days");
  const [inviteEncoded, setInviteEncoded] = useState("");
  const [inviteShortCode, setInviteShortCode] = useState("");
  // 1133i: Ist der ausgestellte Code der Vor-Ort-QR eines Kinder-Hauses? Dann
  // zeigt das Panel keinen abtippbaren Code, keinen Kopier-Knopf und kein Teilen
  // — nur das Bild, das der Gründer in Person hinhält. Gesetzt wird das erst
  // nach der Antwort des Servers, denn er entscheidet die Gestalt.
  const [inviteQrOnly, setInviteQrOnly] = useState(false);
  const [inviteCodeLoading, setInviteCodeLoading] = useState(false);
  // 1173: Warum kein Code da ist. Vorher stand an dieser Stelle fest „Server
  // nicht erreichbar" — seit 1137 signiert `registerInviteToRegistry` vor dem
  // Aufruf, und ein abgebrochener Fingerabdruck landete in derselben Zeile.
  // `postInviteCode` wirft nie (es fängt selbst und liefert `status: 0`), der
  // umschließende `catch` ist also praktisch nur noch der Signier-Pfad.
  //   sign    — nicht bestätigt (Touch abgebrochen, Keystore/Passkey-Fehler)
  //   offline — Anfrage kam gar nicht an (`status: 0`)
  //   denied  — Server hat geantwortet und abgelehnt (401/403/400)
  //   retry   — 5× Code-Kollision, sonst nichts kaputt
  const [inviteCodeError, setInviteCodeError] = useState<"sign" | "offline" | "denied" | "retry" | null>(null);
  const [inviteCodeCopied, setInviteCodeCopied] = useState(false);
  const [settingsInviteOpen, setSettingsInviteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState<Record<string, boolean>>({});
  // Aufgabe 1161: externer CalDAV-Feed pro Raum. Der angezeigte Zustand kam bis
  // Deckblatt 1182 aus `sessionStorage` — der endet mit dem Tab, also stand der
  // Feed in jedem neuen Tab und auf jedem anderen Gerät auf „aus", obwohl er
  // lief und die alte Adresse weiter auslieferte. Jetzt wird er beim Aufklappen
  // vom Server GELESEN (fetchCaldavToken, schreibt nie), nicht mehr geraten.
  //
  //   'loading' — wir fragen gerade nach
  //   'on'      — Feed läuft, `caldavToken` trägt die Adresse
  //   'off'     — Feed ist aus
  //   'unknown' — wir konnten nicht nachsehen. Bewusst ein eigener Zustand:
  //               „weiß ich nicht" als „aus" anzuzeigen wäre genau der Fehler,
  //               den 1182 behebt (S6 — kein stilles Herabstufen).
  const [caldavState, setCaldavState] = useState<'loading' | 'on' | 'off' | 'unknown'>('loading');
  const [caldavToken, setCaldavToken] = useState<string | null>(null);
  // Läuft gerade eine ÄNDERUNG (an/neu/aus)? Getrennt vom Lese-Zustand oben.
  const [caldavLoading, setCaldavLoading] = useState(false);
  const [caldavCopied, setCaldavCopied] = useState(false);
  // „Nochmal nachsehen" nach einem fehlgeschlagenen Abruf (P14 — der Nutzer
  // bekommt den Weg mitgeliefert, nicht nur die Meldung).
  const [caldavReloadTick, setCaldavReloadTick] = useState(0);
  // Single-Open-Akkordeon: das Öffnen einer Sektion schließt jede andere offene Sektion
  // (inkl. der separat verwalteten QR-Code-Sektion).
  const toggleSection = (key: string) => {
    setSettingsOpen(prev => (prev[key] ? {} : { [key]: true }));
    setSettingsInviteOpen(false);
  };

  const getInviteTtlMs = () => {
    if (inviteTtlId === "custom") {
      const val = parseInt(customTtlValue || "1");
      return customTtlUnit === "hours" ? val * 60 * 60 * 1000 : val * 24 * 60 * 60 * 1000;
    }
    return INVITE_TTLS.find(t => t.id === inviteTtlId)?.ms ?? 24 * 60 * 60 * 1000;
  };

  const getInviteTtlLabel = () => {
    if (inviteTtlId === "custom") {
      const val = customTtlValue || "1";
      return `${val} ${customTtlUnit === "hours" ? t('spaces.ttlHours') : t('spaces.ttlDays')}`;
    }
    return t(`spaces.ttl_${inviteTtlId}`);
  };

  // Mitglieder-Sortierung: Name oder Beitritts-Reihenfolge (kein User-Ordering)
  const [memberSort, setMemberSort] = useState<"name" | "date">("name");
  const [memberSortAsc, setMemberSortAsc] = useState(true);
  // 1171a: Aufklapp-Status der „Wartet auf Rollen-Zuweisung"-Sektion (Default offen).
  const [pendingMembersOpen, setPendingMembersOpen] = useState(true);
  // 903: Aufräum-Blatt für inaktive Mitglieder. Der Zeitraum ist ein reiner
  // ANSICHTS-Filter (nichts passiert von allein), die Entscheidung steht pro
  // Person in `cleanupDecisions` und ist ohne den „Übernehmen"-Druck folgenlos.
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupThreshold, setCleanupThreshold] = useState<CleanupThresholdDays>(180);
  const [cleanupDecisions, setCleanupDecisions] = useState<Record<string, CleanupAction>>({});
  const [cleanupBusy, setCleanupBusy] = useState(false);
  // Re-Render-Trigger nach Toggle der Kind-in-Raum-Markierung (localStorage-Schreiben)
  const [kidMarkBump, setKidMarkBump] = useState(0);

  // Chats
  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [channelWriteRoles, setChannelWriteRoles] = useState<Set<string>>(new Set(["guest"]));
  const [channelReadRoles, setChannelReadRoles] = useState<Set<string>>(new Set(["guest"]));
  // 1171a: Vorraum-Flag — Channels mit `public === true` sehen Gäste.
  const [channelPublic, setChannelPublic] = useState(false);
  const [openChannel, setOpenChannel] = useState<SpaceChannel | null>(null);
  const [showChannelRoles, setShowChannelRoles] = useState(false);
  const [chatMessages, setChatMessages] = useState<SpaceChatMessage[]>([]);
  // Support #91: angefangene Kanal-Nachricht überlebt Kanalwechsel, Weggehen aus
  // dem Haus und einen Neuaufbau der Oberfläche. Schlüssel je Kanal, damit jeder
  // Kanal seinen eigenen angefangenen Text behält.
  const [chatInput, setChatInput, clearChatInputDraft] = useDraft(
    openChannel ? `space-chat:${openChannel.id}` : null,
  );
  const chatEndRef = useRef<HTMLDivElement>(null);
  // 863f: Wiederhol-Bremse für die Vollmacht-Pflege (Signatur des letzten Laufs
  // je Haus) — siehe `maintainRoleDelegations`.
  const delegationRunSigRef = useRef<Map<string, string>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const metaWsRef = useRef<WebSocket | null>(null);
  const seenSetsRef = useRef<Record<string, SeenSet>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [playingAudio, setPlayingAudio] = useState<string | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement>>({});
  const [showMentions, setShowMentions] = useState(false);
  const [mentionFilter, setMentionFilter] = useState("");
  const [uploadProgress, setUploadProgress] = useState<{ msgId: string; percent: number; fileName: string } | null>(null);
  const [showLargeFileWarning, setShowLargeFileWarning] = useState<File | null>(null);
  // 870: Der Stück-Verkehr des offenen Kanals — fragt große Dateien an, nimmt
  // Stücke entgegen, liefert sie an andere Mitglieder aus. Lebt an der
  // WS-Verbindung (frisch je `connectToChannel`, weg beim Schließen).
  const fileTransportRef = useRef<SpaceFileTransport | null>(null);
  /** Stand der laufenden Datei-Übertragungen je Nachricht (Stücke von/insgesamt). */
  const [fileProgress, setFileProgress] = useState<Record<string, { done: number; total: number }>>({});
  /** 870r: Dateien, die auf dieses Gerät gar nicht passen — samt Grund. */
  const [fileTooBig, setFileTooBig] = useState<Record<string, StorageFitBlocker>>({});
  // 1160b: Deep-Link aus Mini-Chat „Im Chat öffnen" oder Hauptchat-Pille mit
  // `relatedTaskId`. `pendingChannelOpenId` wird vom deepLink-Pfad gesetzt;
  // ein Effekt wartet bis `selectedSpace` passt und ruft dann
  // `handleOpenChannel` (inkl. WS-Connect) auf. `spaceChatHighlightId` wird
  // anschließend beim Render scharfgestellt + nach 1.8s wieder geleert.
  const [pendingChannelOpenId, setPendingChannelOpenId] = useState<string | null>(null);
  const [spaceChatHighlightId, setSpaceChatHighlightId] = useState<string | null>(null);
  // 1175c: Re-Render-Trigger fuer das Sender-Keys-Schloss im Channel-Header.
  // `subscribeSenderKeysChanged` feuert bei jedem Save in `aregoland_sender_keys`
  // oder `aregoland_received_sender_keys` — wir bumpen die Version, damit die
  // `isChannelEncryptedReady`-Heuristik live aktualisiert wird.
  const [senderKeysVersion, setSenderKeysVersion] = useState(0);
  // 664: Warte-Puffer-Anlauf des offenen Channels — gesetzt in
  // `connectToChannel`, aufgerufen wenn ein Sender-Key-Share eintrifft
  // (gepufferte, bisher unentschluesselbare Nachrichten erneut versuchen).
  const retryPendingDecryptRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    const unsub = subscribeSenderKeysChanged(() => {
      setSenderKeysVersion(v => v + 1);
      void retryPendingDecryptRef.current?.();
    });
    return unsub;
  }, []);
  // 1253: Dasselbe für den MLS-Gruppen-Stand. Er entsteht, wenn ein Welcome
  // verarbeitet wurde (`MLS_GROUPS_CHANGED_EVENT`) — genau der Moment, in dem
  // dieses Gerät im Haus mitlesen darf. Zwei Dinge hängen daran: der
  // Warte-Puffer läuft an, und der Wartehinweis unten verschwindet.
  const [mlsGroupsVersion, setMlsGroupsVersion] = useState(0);
  useEffect(() => {
    const onGroups = () => {
      setMlsGroupsVersion(v => v + 1);
      void retryPendingDecryptRef.current?.();
    };
    window.addEventListener(MLS_GROUPS_CHANGED_EVENT, onGroups);
    return () => window.removeEventListener(MLS_GROUPS_CHANGED_EVENT, onGroups);
  }, []);

  // 1253: Liest DIESES Gerät im geöffneten Haus überhaupt mit?
  //
  // Ein Haus auf MLS verschlüsselt für seine Leaves. Wer keinen lokalen
  // Gruppen-Stand hat, ist kein Leaf — er sieht die Nachrichten kommen und kann
  // sie nicht öffnen. Bis hierher passierte das lautlos (ein `console.warn` und
  // weg), und mit 1253 kommt ein weiterer Grund dazu: die Geräte eines
  // Mitglieds löst nicht mehr der Server auf, sondern das Mitglied stellt seine
  // Liste selbst signiert aus — bis sie beim Gründer ankommt, bekommt ein
  // Zweitgerät kein Leaf. Genau dieser Wartezustand darf nicht wie „hier ist
  // eben nichts" aussehen (P14).
  //
  // Bewusst am WIRKLICHEN Zustand gemessen (habe ich einen Gruppen-Stand?),
  // nicht am vermuteten Grund: der Hinweis stimmt dann für jede Ursache — Beweis
  // noch unterwegs, Gründer offline, KeyPackage noch nicht ausgetauscht — und
  // geht von selbst weg, sobald das Welcome verarbeitet ist.
  const mlsWaitingSpaceId = selectedSpace && getActiveEncryptionMode(selectedSpace) === 'mls'
    ? selectedSpace.id
    : null;
  const [mlsLeafPending, setMlsLeafPending] = useState(false);
  useEffect(() => {
    if (!mlsWaitingSpaceId) { setMlsLeafPending(false); return; }
    let cancelled = false;
    void (async () => {
      try {
        const registrationId = await getMlsRegistrationId();
        const has = await hasGroupForSpace(mlsWaitingSpaceId, registrationId);
        if (!cancelled) setMlsLeafPending(!has);
      } catch {
        // Kein Urteil möglich → nicht behaupten, es sei etwas kaputt (S10).
        if (!cancelled) setMlsLeafPending(false);
      }
    })();
    return () => { cancelled = true; };
  }, [mlsWaitingSpaceId, mlsGroupsVersion]);

  // Aufgabe 1172a: Custom-Emojis pro Raum. State enthält die Liste für den
  // aktuell geöffneten Raum — wird beim Raum-Wechsel neu geladen und über
  // subscribeCustomEmojisChanged synchron gehalten (Settings-Sektion,
  // Picker und Chat-Render lesen aus demselben State).
  const [customEmojis, setCustomEmojis] = useState<SpaceCustomEmoji[]>([]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [newEmojiShortcode, setNewEmojiShortcode] = useState("");
  const [newEmojiUploadError, setNewEmojiUploadError] = useState<string | null>(null);
  const [newEmojiPreview, setNewEmojiPreview] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [deleteEmojiId, setDeleteEmojiId] = useState<string | null>(null);
  const emojiFileRef = useRef<HTMLInputElement>(null);

  // Rooms (innerhalb eines Space; bis 1195 hießen sie „Subrooms")
  const [showCreateRoom, setShowCreateRoom] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [roomMemberIds, setRoomMemberIds] = useState<Set<string>>(new Set());
  const [openRoom, setOpenRoom] = useState<Room | null>(null);
  // 180e: Raum-Lösch-Bestätigung. deleteRoomId = Raum, der gerade zum Löschen
  // ansteht (null = kein Dialog offen). Stage 2 ist die Doppel-Bestätigung,
  // die nur erscheint, wenn Unter-Räume mitkaskadieren.
  const [deleteRoomId, setDeleteRoomId] = useState<string | null>(null);
  const [deleteRoomStage, setDeleteRoomStage] = useState<1 | 2>(1);
  // Der Bestätigen-Knopf schließt seinen Dialog automatisch. Beim Wechsel von
  // Stufe 1 → 2 würde dieses Auto-Schließen sonst auch deleteRoomId leeren und
  // Stufe 2 nie zeigen. Die Ref hält den Ziel-Stand synchron im Click-Event, so
  // dass onOpenChange unterscheiden kann: echtes Abbrechen vs. Stufen-Wechsel.
  const deleteRoomStageRef = useRef<1 | 2>(1);
  // Aufgabe 1195b: Eltern-Raum für rekursive Verschachtelung. null = direkt
  // unterm Haus. UI-Setter folgt in 1195c (Sub a3). Bis dahin nur über
  // programmatische API (createRoomInSpace).
  const [pendingParentRoomId, setPendingParentRoomId] = useState<string | null>(null);

  // (Overview Widgets entfernt — ersetzt durch Kachel-Grid)

  // Custom Roles
  const [showCreateRole, setShowCreateRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  // Rollen-Farbe ist ein Palette-Ton (0.1.42), keine freie Hex-Farbe mehr.
  // Bestandsrollen tragen noch Hex — `toPaletteTone` liest sie beim Bearbeiten.
  const [newRoleColor, setNewRoleColor] = useState<PaletteTone>("blue");
  const [newRolePerms, setNewRolePerms] = useState<CustomRole["permissions"]>({ inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false, reactNews: false, viewSettings: false, visibleSettingsSections: [], manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, moderateCalls: false, manageRoles: false });
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  // 187k (Weg 2): aktuell geöffnete Rolle in der „Mitglieder dieser Rolle"-
  // Ansicht. Hält den Rollen-Bezeichner (built-in `admin` oder Custom-Rollen-
  // Name) — `null` = Sheet zu. Add/Remove laufen über addMemberRole/
  // removeMemberRole (multi-role).
  const [manageRoleTarget, setManageRoleTarget] = useState<string | null>(null);
  // 1004c: Rückfrage vor einer Zuweisung, die Rollen wegnimmt. „Rolle zuweisen"
  // ERSETZT die Rollen-Liste — trägt das Mitglied noch andere Rollen, sollen die
  // nicht stillschweigend verschwinden. `null` = keine Rückfrage offen; der
  // Normalfall (genau eine Rolle) läuft ohne Dialog durch.
  const [pendingRoleAssign, setPendingRoleAssign] = useState<
    { spaceId: string; deviceId: string; newRole: SpaceRole; name: string; dropped: (SpaceRole | string)[] } | null
  >(null);
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  // 1173b: Confirmation-Dialog beim Kanal-Erstellen ohne eigene
  // Sicht-Permission. `pendingCreateChannel === "create"` → neuer Kanal,
  // `"edit"` → Bearbeiten. (Raum-Erstellung läuft seit 1195c inline im
  // CreateRoomSheet — kein separater "room"-Branch mehr.)
  const [pendingCreateChannel, setPendingCreateChannel] = useState<null | "create" | "edit">(null);
  const [deleteStep, setDeleteStep] = useState(0); // 0=none, 1=confirm, 2=transfer, 3=final
  const [transferToMember, setTransferToMember] = useState<string | null>(null);
  // 1266: Schutz-Schalter-Antrag (generisches Schema). Ersetzt den reinen FSK-
  // Antrag aus 1258d — selber Forgejo-Pfad, erweitert um den FSK-Modul-Toggle.
  // States `fskAntragInstitution`/`fskAntragWebsite`/`fskAntragEmail`/
  // `fskAntragSent` bleiben — sie werden für den Schutz-Antrag gebraucht.
  // (366ad: Freischaltcode-Eingabe entfernt — kein Selbst-Freischalten mehr.)
  const [fskAntragInstitution, setFskAntragInstitution] = useState("");
  const [fskAntragWebsite, setFskAntragWebsite] = useState("");
  const [fskAntragEmail, setFskAntragEmail] = useState("");
  // 1156: Der Antrag wählt eine MENGE statt eines Zielwerts — „alle FSK müssten
  // separat beantragbar sein, oder alle auf einmal. Nicht mehr nur einer."
  // (Aras). Leer bis zur ersten Wahl: der Absende-Knopf bleibt so lange gesperrt,
  // statt eine Stufe vorzugeben, die der Gründer gar nicht wollte.
  const [fskAntragStufen, setFskAntragStufen] = useState<FskLevel[]>([]);
  // Was der Antrag ANBIETET: die Obergrenze vom Anker (`fskRequestable`), sonst
  // das, was das Haus schon trägt. Der Rückfall ist bewusst der strengere Stand —
  // solange die Antwort des Ankers aussteht, wüsste dieses Gerät die Grenze nicht,
  // und „alle fünf" böte in genau diesem Fenster einem Kind FSK 18 an (S10).
  const fskAntragAngebot = useMemo<FskLevel[]>(() => {
    if (!selectedSpace) return [];
    return normalizeFskLevels(selectedSpace.fskRequestable) ?? spaceFskLevels(selectedSpace);
  }, [selectedSpace]);
  // Die Wahl wird am Angebot gemessen, nicht nur beim Klicken: wechselt der
  // Gründer das Haus, stünde eine Stufe aus dem vorigen sonst weiter gewählt da,
  // ohne dass sie noch angeboten wird — und liefe in die Absage des Servers.
  const fskAntragGewaehlt = useMemo<FskLevel[]>(
    () => fskAntragAngebot.filter((l) => fskAntragStufen.includes(l)),
    [fskAntragAngebot, fskAntragStufen],
  );
  const [fskAntragSent, setFskAntragSent] = useState(false);
  // 1103a: sperrt den Absende-Knopf, solange der Server antwortet — sonst legt
  // ein Doppeltipp zwei Anträge an.
  const [fskAntragSubmitting, setFskAntragSubmitting] = useState(false);
  // Die Absage zum Antrag — sie steht unter dem Absende-Knopf und bleibt dort
  // stehen, bis der nächste Versuch startet (0.1.56). Vorher war sie ein Toast
  // und damit nach sechs Sekunden weg, während der Gründer noch überlegte,
  // was er ändern soll.
  const [fskAntragError, setFskAntragError] = useState<string | null>(null);
  type ProtectionField = "fsk" | "featureFsk";
  const [protectionField, setProtectionField] = useState<ProtectionField>("fsk");
  const [protectionJustification, setProtectionJustification] = useState("");
  // 1134a: Die FSK-Freigabe erlischt, wenn das Haus den Gründer wechselt. Der
  // Server sagt das über `GET /fsk/status`; ohne diesen Hinweis stünde der neue
  // Gründer vor einem Haus, das ohne erkennbaren Grund wieder FSK 18 ist.
  const [fskApprovalRevoked, setFskApprovalRevoked] = useState(false);
  // 1168 Sub c: Voucher-Stub im Raum-Abo (9.3-Pattern, ohne Funktion).
  const [roomVoucherCode, setRoomVoucherCode] = useState("");
  // 1178a: Öffentliche URL — Antrag-Flow
  const [urlRequest, setUrlRequest] = useState<SpaceUrlRequest | null>(null);
  // Aufgabe 1421k: der Stand der Webseiten-Bausteine. Gelesen wird er aus
  // derselben Quelle, die auch der Besucher sieht (/public-space/<kürzel>) —
  // so steht in der Einstellung nie etwas anderes als draußen. Der Zähler
  // stösst das Nachlesen nach jeder Änderung an.
  const [siteBlocks, setSiteBlocks] = useState<Record<string, { enabled: boolean; payload: Record<string, unknown> }>>({});
  const [siteReloadTick, setSiteReloadTick] = useState(0);
  // 1435: das Impressum aus dem Adress-Antrag. Solange der Gruender es nie
  // angefasst hat, steht GENAU DAS auf der Seite — das Bearbeiten-Blatt fuellt
  // seine Felder damit vor.
  const [siteImpressum, setSiteImpressum] = useState<SiteBlockPayload | undefined>(undefined);
  // 1545: Die Adressen des Hauses — ALLE, nicht die eine aus dem Antrag. Sie
  // kommen vom Server ([[6.111]]); zusammenbauen lassen sie sich hier nicht,
  // weil unser eigenes Haus auf der blanken Wurzel liegt und gar kein Kürzel
  // zu zeigen hat (Aras, 1435m: „ja ich will es weg. Ich sehe es in der App
  // aber drin!").
  const [siteAdressen, setSiteAdressen] = useState<HausAdresse[]>([]);
  // 1545q: Das Einschalten des Webauftritts. Bis dahin gab es dafür in der App
  // gar keinen Weg — der Server konnte es, niemand rief es auf.
  const [siteAnschalten, setSiteAnschalten] = useState(false);
  const [siteAnschaltFehler, setSiteAnschaltFehler] = useState<string | null>(null);
  // 1421l: die angeschriebene Laufzeit der Seite und ob sie gerade ruht.
  const [siteLaufzeit, setSiteLaufzeit] = useState<{ laeuftBis: string | null; ruht: boolean }>({ laeuftBis: null, ruht: false });
  const [urlRequestLoading, setUrlRequestLoading] = useState(false);
  const [urlSheetOpen, setUrlSheetOpen] = useState(false);
  const [urlSlug, setUrlSlug] = useState("");
  const [urlSlugStatus, setUrlSlugStatus] = useState<"idle" | "checking" | "available" | "invalid_format" | "reserved" | "taken" | "blocked">("idle");
  // Absage zum URL-Antrag, die NICHT am Wunsch-Namen liegt (Bremse, Ausfall bei
  // uns). Sie steht unter dem Absende-Knopf; was am Namen liegt, steht am Feld.
  const [urlError, setUrlError] = useState<string | null>(null);
  // Absage am Kalender-Zugang (an/aus/neu vergeben/kopieren). Sie steht unter
  // den Knöpfen dieses Abschnitts und bleibt, bis der nächste Versuch läuft.
  const [caldavError, setCaldavError] = useState<string | null>(null);
  // Wie „Kopiert!" am Kopier-Knopf: der neu vergebene Zugang ist am Knopf kurz
  // bestätigt. Die Adresse darüber ändert sich zwar, aber ein Fremd-Token sieht
  // aus wie das vorige — ohne dieses Zeichen bliebe der Tipp ohne Antwort.
  const [caldavRegenerated, setCaldavRegenerated] = useState(false);
  // Absage im Erbfolge-Banner — sie steht unter dessen Knöpfen (0.1.56).
  const [heirError, setHeirError] = useState<string | null>(null);
  // Absage an EINEM Mitglied (Kontakt-Anfrage) — sie steht unter dessen Knopf,
  // darum die Geräte-Kennung dazu (0.1.56).
  const [memberActionError, setMemberActionError] = useState<{ deviceId: string; text: string } | null>(null);
  // Eine gesendete Kontakt-Anfrage hinterlässt hier nichts Sichtbares — sie
  // liegt beim Empfänger. Damit der Knopf nicht so aussieht, als sei nichts
  // passiert, merkt sich die Ansicht die Anfrage und beschriftet ihn um.
  const [contactRequested, setContactRequested] = useState<Set<string>>(new Set());
  // Absage im Organigramm-Bearbeitungsmodus. Gezogen und fallen gelassen wird
  // überall auf der Tafel — der eine Ort, den beide Wege gemeinsam haben, ist
  // ihre Palette; dort steht die Zeile (0.1.56).
  const [organigramError, setOrganigramError] = useState<string | null>(null);
  // Was der Aufräum-Lauf getan hat, in Zahlen. Die Mitglieder-Liste zeigt zwar
  // das Ergebnis, aber nicht, WIE VIELE zu Gästen wurden und wie viele weg sind
  // — darum bleibt das Blatt offen und trägt die Bestätigung, statt sie einem
  // Toast mitzugeben, der nach sechs Sekunden weg ist (0.1.56).
  const [cleanupResult, setCleanupResult] = useState<string | null>(null);
  // Zwei Absagen in den Gründer-Einstellungen: die Unterschrift fürs Schließen
  // bzw. fürs Übergeben kam nicht zustande (Touch abgebrochen, Schlüssel-Chip
  // sagt nein). Beide stehen unter ihrem eigenen Knopf und bleiben (0.1.56).
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [transferError, setTransferError] = useState<string | null>(null);
  // Das Emoji-Bündel geht NACH dem Speichern in den Objekt-Speicher. Scheitert
  // das, ist das Formular längst leer und kein Knopf mehr im Spiel — die Meldung
  // gehört darum an den Abschnitt und bleibt dort stehen (0.1.56, „Zustand statt
  // Handlung"). Vorher landete sie in der Fehlerzeile des Formulars, das gerade
  // geleert worden war, bzw. in einem Toast.
  const [emojiSyncError, setEmojiSyncError] = useState<string | null>(null);
  // „Kopiert!" am Knopf statt Toast: Kopieren hinterlässt nichts Sichtbares,
  // also sagt es der Knopf selbst — am Ort, und ohne Einblendung (0.1.56).
  const [publicUrlCopied, setPublicUrlCopied] = useState(false);
  // Absage beim Aufladen des Haus-Abos — unter dem Aufladen-Knopf.
  const [topUpError, setTopUpError] = useState<string | null>(null);
  // Absage beim Entfernen eines Haus-Knotens — im Blatt unter dessen Knopf.
  const [revokeNodeError, setRevokeNodeError] = useState<string | null>(null);
  // Absage an EINER Kachel der Haus-Suche (Beitreten ohne Konto, Kalender-Abo
  // hat nicht geklappt). Sie steht an der Kachel, an der getippt wurde, und
  // bleibt dort — dasselbe Muster wie der Grund einer geschlossenen Anfrage.
  const [discoverError, setDiscoverError] = useState<{ spaceId: string; text: string } | null>(null);
  // Absage beim Buchen eines Termins. Das Blatt bleibt dafür offen, bis die
  // Antwort da ist — vorher schloss es sofort, und die Absage kam als Toast in
  // eine Ansicht, in der der gewählte Termin gar nicht mehr stand (0.1.56).
  const [slotBookError, setSlotBookError] = useState<string | null>(null);
  // Absage und Bestätigung der Abwesenheits-Meldung. Beide bleiben IM Blatt
  // stehen: gemeldet wird für Tage in der Zukunft, und danach ist auf dem
  // Bildschirm nichts, woran man ablesen könnte, ob es geklappt hat (0.1.56).
  const [absenceError, setAbsenceError] = useState<string | null>(null);
  const [absenceDone, setAbsenceDone] = useState(false);
  // Absage rund um den Haus-Anruf (Beitreten voll, Anmeldung abgelehnt,
  // Bildschirm-Teilen geht nicht). Der Knopf sitzt im Kopf des Hauses — dort
  // ist unter ihm kein Platz, also steht die Zeile oben im Haus-Inhalt,
  // unmittelbar darunter, und bleibt stehen (0.1.56). Ein Toast war hier
  // besonders schlecht: wer im Gehen anruft, schaut nicht sechs Sekunden lang
  // auf den Bildschirm.
  const [spaceCallError, setSpaceCallError] = useState<string | null>(null);
  // Voller Speicher im offenen Kanal — Zustand, kein Knopf-Ergebnis (0.1.56).
  const [channelStorageTrouble, setChannelStorageTrouble] = useState<ChatStorageTrouble | null>(null);
  useEffect(() => {
    const lesen = () => setChannelStorageTrouble(openChannel ? loadChatStorageState(openChannel.id) : null);
    lesen();
    window.addEventListener(CHAT_STORAGE_STATE_EVENT, lesen);
    return () => window.removeEventListener(CHAT_STORAGE_STATE_EVENT, lesen);
  }, [openChannel]);
  // Die Kalender-Bitte an die Verwalter hinterlässt an der Kachel nichts —
  // darum beschriftet sich ihr Knopf um und bleibt so (0.1.56).
  const [calendarRequested, setCalendarRequested] = useState<Set<string>>(new Set());
  // Eine gestellte Termin-Anfrage liegt beim Moderator, nicht in der eigenen
  // Ansicht — das Blatt bleibt darum offen und trägt die Bestätigung (0.1.56).
  const [bookingRequestDone, setBookingRequestDone] = useState(false);
  const [urlName, setUrlName] = useState("");
  const [urlStreet, setUrlStreet] = useState("");
  const [urlPlz, setUrlPlz] = useState("");
  const [urlCity, setUrlCity] = useState("");
  const [urlCountry, setUrlCountry] = useState("Deutschland");
  const [urlContact, setUrlContact] = useState("");
  const [urlNotes, setUrlNotes] = useState("");
  const [urlDisclaimer, setUrlDisclaimer] = useState(false);
  const [urlSubmitting, setUrlSubmitting] = useState(false);

  // 1217c: Haus-Knoten-Verwaltung. spaceNodes wird beim Öffnen der Sektion
  // geladen, refresht über WS-Events `space_node_registered`/`-revoked`, plus
  // 30 s-Polling während die Sektion offen ist (Online-Indikator hängt am
  // serverseitig angereicherten is_online aus aktiven WS-Sessions).
  const [spaceNodes, setSpaceNodes] = useState<SpaceNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [nodesFilter, setNodesFilter] = useState("");
  const [showAddNodeDialog, setShowAddNodeDialog] = useState(false);
  const [addNodeToken, setAddNodeToken] = useState("");
  const [addNodeLabel, setAddNodeLabel] = useState("");
  const [addNodeScopeMode, setAddNodeScopeMode] = useState<"all" | "rooms">("all");
  const [addNodeRoomIds, setAddNodeRoomIds] = useState<Set<string>>(new Set());
  const [addNodeSubmitting, setAddNodeSubmitting] = useState(false);
  const [addNodeError, setAddNodeError] = useState<string | null>(null);
  const [revokeNodeId, setRevokeNodeId] = useState<string | null>(null);
  const [revokeNodeBusy, setRevokeNodeBusy] = useState(false);

  // 1217e: Speicher-Anbieter (Card 6.73 Sub e). Foundation-Schicht — UI bietet
  // aktuell nur den Default (Aregoland-Hetzner). Weitere Anbieter (OneDrive,
  // Google Drive, NextCloud, eigener S3) folgen mit der Dokumente-Welle.

  // News/Posts
  const [showCreatePost, setShowCreatePost] = useState(false);
  // Support #91: angefangener Haus-Beitrag bleibt stehen — je Haus ein eigener
  // Entwurf, damit er beim Wechsel nicht im falschen Haus auftaucht.
  const [postTitle, setPostTitle, clearPostTitleDraft] = useDraft(
    selectedSpace ? `space-post-title:${selectedSpace.id}` : null,
  );
  const [postText, setPostText, clearPostTextDraft] = useDraft(
    selectedSpace ? `space-post-text:${selectedSpace.id}` : null,
  );
  const [postBadge, setPostBadge] = useState<SpacePost["badge"]>("news");
  const [postPinned, setPostPinned] = useState(false);
  // 1171a: Vorraum-Flag — Posts mit `public === true` sehen auch Gäste.
  const [postPublic, setPostPublic] = useState(false);
  const [postEventDate, setPostEventDate] = useState("");
  const [postEventTime, setPostEventTime] = useState("");
  const [postEventLocation, setPostEventLocation] = useState("");
  const [newsFilter, setNewsFilter] = useState<"all" | "announcement" | "news" | "event">("all");
  const [expandedComments, setExpandedComments] = useState<Set<string>>(new Set());
  const [commentText, setCommentText] = useState<Record<string, string>>({});

  // Status Board
  const [statusFilter, setStatusFilter] = useState<AbsenceStatusType | "all">("all");
  const [statusSort, setStatusSort] = useState<"name" | "date">("date");

  // 1171b: Melden-Sheet — wird sowohl für Nachrichten (`type: 'message'`) als
  // auch für Mitglieder (`type: 'member'`) verwendet. Bei Nachrichten ist
  // `channelId` gesetzt und `preview` der Nachrichten-Text.
  const [reportSheet, setReportSheet] = useState<{
    type: 'message' | 'member';
    targetId: string;
    channelId?: string;
    preview?: string;
  } | null>(null);
  const [reportTargetRole, setReportTargetRole] = useState<string>("founder");
  const [reportAnonymous, setReportAnonymous] = useState(false);
  const [reportNote, setReportNote] = useState("");
  // Re-Render-Trigger nach „als gesehen markieren" (lokaler localStorage-Schreiber).
  const [reportSeenBump, setReportSeenBump] = useState(0);

  // 1176: Soft-Block (Niu Niu Niu). Drei-Schritt-Flow ab Meldungen-Tab:
  // 1) Bagatell-Hinweis-Modal (Schutz vor Überreaktion),
  // 2) Soft-Block-Sheet (Scope/Dauer/Begründung),
  // 3) POST /soft-block + Re-Fetch des Listenstands.
  const [softBlockBagatelle, setSoftBlockBagatelle] = useState<{ report: SpaceReport } | null>(null);
  const [softBlockSheet, setSoftBlockSheet] = useState<{ report: SpaceReport } | null>(null);
  const [softBlockScope, setSoftBlockScope] = useState<SoftBlockScope>('space-post');
  const [softBlockDays, setSoftBlockDays] = useState<number>(1);
  const [softBlockReason, setSoftBlockReason] = useState<string>("");
  const [softBlockSuggestion, setSoftBlockSuggestion] = useState<SoftBlockSuggestion | null>(null);
  // Pro Report den gesetzten Soft-Block speichern, damit der „bearbeitet"-
  // Status im Meldungen-Tab dauerhaft sichtbar ist. Map: reportId → SoftBlock.
  const [softBlocksByReport, setSoftBlocksByReport] = useState<Record<string, SoftBlock>>({});
  // 1208: Permanent-Bann — parallel zum Soft-Block-Flow.
  const [permanentBanBagatelle, setPermanentBanBagatelle] = useState<{ report: SpaceReport } | null>(null);
  const [permanentBanSheet, setPermanentBanSheet] = useState<{ report: SpaceReport; targetId: string } | null>(null);
  const [permanentBanReason, setPermanentBanReason] = useState<string>("");
  const [permanentBansByReport, setPermanentBansByReport] = useState<Record<string, SpaceBan>>({});
  const [spacePermanentBans, setSpacePermanentBans] = useState<Record<string, SpaceBan[]>>({});
  // Pro Raum die Blocks aller Mitglieder cachen (für den Status der Meldungen).
  const [spaceSoftBlocks, setSpaceSoftBlocks] = useState<Record<string, SoftBlock[]>>({});
  // 1197: MEINE eigenen Zeit-Sperren. Anders als der Dauer-Bann und der Rauswurf
  // bleibt die Zeit-Sperre sichtbar — er bleibt ja Mitglied, das Haus steht, er
  // liest mit. Dann greift der ERSTE Ausgang von P14: der Grund steht dort, wo es
  // nicht ging, und bleibt stehen, solange die Sperre läuft. Nicht als Meldung,
  // die aufblitzt, wenn er es versucht — er soll es sehen, ohne erst scheitern zu
  // müssen. Geholt beim Öffnen des Hauses (`/soft-blocks`, signierte Abfrage: die
  // vollen Datensätze samt Grund gibt der Server nur dem Betroffenen selbst).
  const [mySoftBlocks, setMySoftBlocks] = useState<SoftBlock[]>([]);

  // Timetable
  const [timetableDay, setTimetableDay] = useState<number>(() => {
    const d = new Date().getDay();
    return d >= 1 && d <= 5 ? d : 1;
  });
  const [showTimetableForm, setShowTimetableForm] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimetableEntry | null>(null);
  const [ttSubject, setTtSubject] = useState("");
  const [ttTeacher, setTtTeacher] = useState("");
  const [ttRoom, setTtRoom] = useState("");
  const [ttStart, setTtStart] = useState("08:00");
  const [ttEnd, setTtEnd] = useState("08:45");
  const [ttStatus, setTtStatus] = useState<TimetableEntryStatus>("normal");
  const [ttSubTeacher, setTtSubTeacher] = useState("");
  const [ttSubRoom, setTtSubRoom] = useState("");
  const [ttNote, setTtNote] = useState("");
  const [cancellationCount, setCancellationCount] = useState(0);
  const [showChildScheduleModal, setShowChildScheduleModal] = useState(false);
  const [csChildId, setCsChildId] = useState("");
  const [csOgsStart, setCsOgsStart] = useState("");
  const [csOgsEnd, setCsOgsEnd] = useState("");
  const [csHortStart, setCsHortStart] = useState("");
  const [csHortEnd, setCsHortEnd] = useState("");
  const [csBusArr, setCsBusArr] = useState("");
  const [csBusDep, setCsBusDep] = useState("");
  const [csNotes, setCsNotes] = useState("");
  const [csExistingId, setCsExistingId] = useState<string | null>(null);
  const [dayPlanDate, setDayPlanDate] = useState(() => toDateStr(new Date()));
  const [dayPlanChildId, setDayPlanChildId] = useState<string | null>(null);
  const [showHolidayForm, setShowHolidayForm] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<import("@/app/types").SchoolHoliday | null>(null);
  const [hdTitle, setHdTitle] = useState("");
  const [hdStart, setHdStart] = useState("");
  const [hdEnd, setHdEnd] = useState("");
  const [hdType, setHdType] = useState<"holiday" | "closure" | "teacher_day">("holiday");
  const [hdError, setHdError] = useState("");

  // Absence Report Modal
  const [showAbsenceModal, setShowAbsenceModal] = useState(false);
  const [absenceStep, setAbsenceStep] = useState(0);
  const [absenceIsParent, setAbsenceIsParent] = useState(false);
  const [absenceLinkedChildren, setAbsenceLinkedChildren] = useState<LinkedChild[]>([]);
  const [absenceSelectedChild, setAbsenceSelectedChild] = useState<string | null>(null);
  const [absenceType, setAbsenceType] = useState<AbsenceStatusType>("sick");
  const [absenceLabel, setAbsenceLabel] = useState("");
  const [absenceNote, setAbsenceNote] = useState("");
  const [absenceStartDate, setAbsenceStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [absenceEndDate, setAbsenceEndDate] = useState("");
  const [absenceRangeMode, setAbsenceRangeMode] = useState<"today" | "range">("today");
  // Eigene noch aktive Meldungen (von mir gemeldet — auch für meine Kinder), zum Zurücknehmen
  const [myAbsenceReports, setMyAbsenceReports] = useState<MemberAbsenceStatus[]>([]);

  // Booking Template Creator Modal
  const [showBookingWizard, setShowBookingWizard] = useState(false);
  const [bookingStep, setBookingStep] = useState(0);
  const [bookingTitle, setBookingTitle] = useState("");
  const [bookingDate, setBookingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bookingStartTime, setBookingStartTime] = useState("08:00");
  const [bookingEndTime, setBookingEndTime] = useState("12:00");
  const [bookingSlotDuration, setBookingSlotDuration] = useState(15);
  const [bookingBreakMin, setBookingBreakMin] = useState(5);
  const [bookingSlotFlex, setBookingSlotFlex] = useState<SlotFlexibility>("fixed");
  const [bookingMaxPerMember, setBookingMaxPerMember] = useState(1);

  // Booking Slot Picker (Member view)
  const [showSlotPicker, setShowSlotPicker] = useState(false);
  const [slotPickerTemplate, setSlotPickerTemplate] = useState<BookingTemplate | null>(null);
  const [slotPickerConfirm, setSlotPickerConfirm] = useState<string | null>(null); // slotId pending confirm

  // Booking Request Form (Member view — flexible/no-slot)
  const [showBookingRequest, setShowBookingRequest] = useState(false);
  const [bookingReqTemplateId, setBookingReqTemplateId] = useState("");
  const [bookingReqTimes, setBookingReqTimes] = useState<string[]>([""]);
  const [bookingReqMessage, setBookingReqMessage] = useState("");
  // Aufgabe 190b: zählt hoch bei eingehendem Buchungs-Sync, damit die
  // Vorlagen-Liste (spaceBookingTemplates) neu aus dem Storage abgeleitet wird.
  const [bookingVersion, setBookingVersion] = useState(0);

  // Aufgabe 190e: Moderator bearbeitet/löscht eigene Vorlagen.
  const [showEditTemplate, setShowEditTemplate] = useState(false);
  const [editTemplateId, setEditTemplateId] = useState<string | null>(null);
  const [editTemplateTitle, setEditTemplateTitle] = useState("");
  const [editTemplateDate, setEditTemplateDate] = useState("");
  const [editTemplateMaxPerMember, setEditTemplateMaxPerMember] = useState(1);
  const [deleteTemplateId, setDeleteTemplateId] = useState<string | null>(null);

  const openBookingWizard = useCallback(() => {
    setBookingStep(0);
    setBookingTitle("");
    setBookingDate(new Date().toISOString().slice(0, 10));
    setBookingStartTime("08:00");
    setBookingEndTime("12:00");
    setBookingSlotDuration(15);
    setBookingBreakMin(5);
    setBookingSlotFlex("fixed");
    setBookingMaxPerMember(1);
    setShowBookingWizard(true);
  }, []);

  const bookingPreviewSlots = useMemo(() => {
    if (!showBookingWizard) return [];
    return generateSlots(bookingStartTime, bookingEndTime, bookingSlotDuration, bookingBreakMin);
  }, [showBookingWizard, bookingStartTime, bookingEndTime, bookingSlotDuration, bookingBreakMin]);

  const submitBookingTemplate = useCallback(() => {
    if (!selectedSpace || !identity || !bookingTitle.trim()) return;
    addTemplate({
      spaceId: selectedSpace.id,
      title: bookingTitle.trim(),
      createdBy: identity.deviceId,
      date: bookingDate,
      startTime: bookingStartTime,
      endTime: bookingEndTime,
      slotDuration: bookingSlotDuration,
      slotFlex: bookingSlotFlex,
      breakBetween: bookingBreakMin,
      maxBookingsPerMember: bookingMaxPerMember,
    });
    // Aufgabe 190b: neue Vorlage gefiltert an alle Mitglieder verteilen.
    distributeBookingState(selectedSpace.id, identity.deviceId).catch(() => {});
    // Kein Erfolgs-Toast: die neue Vorlage steht in der Liste.
    setShowBookingWizard(false);
  }, [selectedSpace, identity, bookingTitle, bookingDate, bookingStartTime, bookingEndTime, bookingSlotDuration, bookingSlotFlex, bookingBreakMin, bookingMaxPerMember]);

  // Space booking templates for member view (memoized)
  const spaceBookingTemplates = useMemo(() => {
    if (!selectedSpace) return [];
    return getTemplatesBySpace(selectedSpace.id);
    // bookingVersion: re-derive nach eingehendem Sync (Aufgabe 190b);
    // showBookingWizard/showSlotPicker: re-derive nach Schließen der Modals.
  }, [selectedSpace, showBookingWizard, showSlotPicker, bookingVersion]);

  // Aufgabe 190b: UI bei eingehendem Buchungs-Sync auffrischen.
  useEffect(() => subscribeBookingChanged(() => setBookingVersion(v => v + 1)), []);

  // Aufgabe 190e: TTL-Cleanup beim Öffnen eines Hauses — Vorlagen, deren Datum
  // länger als 30 Tage zurückliegt, lokal aufräumen (samt zugehöriger Anfragen).
  // Jedes Gerät purged unabhängig anhand des gemeinsamen `date`-Feldes.
  useEffect(() => {
    if (!selectedSpace) return;
    const removed = purgeExpiredTemplates(30);
    if (removed > 0) notifyBookingChanged();
  }, [selectedSpace?.id]);

  // Aufgabe 190b: beim Öffnen eines Hauses den aktuellen Buchungsstand beim
  // Gründer anfragen (deckt neu beigetretene Mitglieder ohne frische
  // Moderator-Änderung ab). Nur als Mitglied, nicht als Gründer selbst.
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if (selectedSpace.founderId && selectedSpace.founderId !== identity.deviceId) {
      requestBookingSyncFrom(selectedSpace.founderId, selectedSpace.id, identity.deviceId).catch(() => {});
    }
  }, [selectedSpace?.id, selectedSpace?.founderId, identity?.deviceId]);

  // Aufgabe 189f: beim Öffnen eines Hauses den aktuellen Abwesenheits-Stand beim
  // Gründer ziehen (deckt Geräte ohne frische eigene Meldung ab). Nur als
  // Mitglied, nicht als Gründer selbst (der hält die Wahrheit lokal).
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if (selectedSpace.founderId && selectedSpace.founderId !== identity.deviceId) {
      requestAbsenceSyncFrom(selectedSpace.founderId, selectedSpace.id, identity.deviceId).catch(() => {});
    }
  }, [selectedSpace?.id, selectedSpace?.founderId, identity?.deviceId]);

  // 903: Lebenszeichen — beim Öffnen eines Hauses den eigenen Roster-Eintrag
  // stempeln („zuletzt hier") und den Stempel dem Gründer schicken. Der eigene
  // Takt-Schutz (6h) steckt in `markSpaceVisited`, hier ist bewusst keine
  // Bedingung nötig. Bumpt KEINE Space-Version und löst keinen Voll-Sync aus —
  // sonst funkt sich ein großes Haus mit jedem Öffnen selbst zu (Card 6.23).
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    markSpaceVisited(selectedSpace.id);
    // 880: Beim selben Anlass prüfen, ob mein veröffentlichter Weck-Wunsch noch
    // zu meiner Einstellung passt, und ihn sonst mit frischem Stempel
    // richtigstellen. Fängt zwei Fälle: ein anderes eigenes Gerät hat den Modus
    // umgestellt, oder jemand hat meinen Roster-Eintrag gefälscht (der Wunsch ist
    // nicht signiert, siehe `SpaceMember.wake`). Stimmt alles, passiert nichts.
    reassertSpaceWakePref(selectedSpace.id, getRoomFloatingSettings(selectedSpace.id).notifications);
    // 1101a: Beim selben Anlass die eigene öffentliche Kennung (AL-ID) in den
    // Roster stellen — sie ist die einzige Kennung, die in der Mitgliederliste
    // steht, und muss dafür P2P dorthin kommen (der Server darf nicht gefragt
    // werden, S2). Tut nichts, wenn sie schon richtig drin steht — also nach dem
    // ersten Öffnen nie wieder, bis die AL-ID selbst wechselt.
    publishSpaceAlId(selectedSpace.id);
    // 1221: Und beim selben Anlass die eigene Geräte-Liste ins Haus stellen —
    // sie ist der Weg, auf dem dieses Haus meine anderen Geräte erreicht. Deckt
    // vor allem das frisch gegründete/beigetretene Haus ab (man landet danach
    // darin); sonst warteten meine anderen Geräte bis zum nächsten App-Start.
    // Tut nichts, wenn die Liste schon stimmt.
    void reconcileOwnMemberDevicesForSpace(selectedSpace.id).catch(() => {});
  }, [selectedSpace?.id, identity?.deviceId]);

  // Aufgabe 189f: nach eingehendem Abwesenheits-Sync die eigene Melde-Liste
  // (Rücknahme-Ansicht im Melde-Dialog) live nachziehen.
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    return subscribeAbsenceChanged(() => {
      const todayStr = new Date().toISOString().slice(0, 10);
      setMyAbsenceReports(
        getActiveAbsences(selectedSpace.id, todayStr).filter(a => a.reportedBy === identity.deviceId),
      );
    });
  }, [selectedSpace?.id, identity?.deviceId]);

  const openSlotPicker = useCallback((tmpl: BookingTemplate) => {
    setSlotPickerTemplate(tmpl);
    setSlotPickerConfirm(null);
    setSlotBookError(null);
    setShowSlotPicker(true);
  }, []);

  const confirmBookSlot = useCallback(() => {
    if (!slotPickerTemplate || !slotPickerConfirm || !identity || !selectedSpace) return;
    setSlotBookError(null);
    // Aufgabe 190b: autoritatives Buchen über das Sync-Teilsystem. Bin ich
    // selbst der Moderator, wird lokal fortgeschrieben + verteilt; sonst
    // optimistisch lokal + Aktion an den Moderator. Quota/Verfügbarkeit prüft
    // bookSlotAsMember; bei Ablehnung korrigiert der nächste Moderator-Sync.
    bookSlotAsMember(selectedSpace.id, slotPickerTemplate, slotPickerConfirm, identity.deviceId)
      .then((r) => {
        if (r.ok) {
          // Kein Erfolgs-Toast: der Termin steht danach als deiner in der Liste.
          setShowSlotPicker(false);
          return;
        }
        // Die Absage bleibt IM Blatt stehen — der Mensch sieht den Termin, den er
        // wollte, und daneben, warum er ihn nicht bekommt.
        setSlotBookError(r.reason === "quota"
          ? t("spaces.bookingMaxReached")
          : t("spaces.bookingAllBooked"));
      })
      .catch(() => setSlotBookError(t("spaces.bookingAllBooked")));
  }, [slotPickerTemplate, slotPickerConfirm, identity, selectedSpace, t]);

  const openBookingRequestForm = useCallback((templateId: string) => {
    setBookingReqTemplateId(templateId);
    setBookingReqTimes([""]);
    setBookingReqMessage("");
    setBookingRequestDone(false);
    setShowBookingRequest(true);
  }, []);

  const submitBookingRequest = useCallback(() => {
    if (!identity || !bookingReqTemplateId || !selectedSpace) return;
    const tmpl = getTemplatesBySpace(selectedSpace.id).find(x => x.id === bookingReqTemplateId);
    if (!tmpl) return;
    const times = bookingReqTimes.filter(t => t.trim());
    // Anfrage lokal anlegen (mit fester id) und dieselbe an den Moderator
    // weiterreichen — so bleibt die id beim Echo des Moderator-Syncs stabil
    // und es entsteht kein Duplikat (Aufgabe 190b).
    const rec = addRequest({
      templateId: bookingReqTemplateId,
      requestedBy: identity.deviceId,
      preferredTimes: times.length > 0 ? times : undefined,
      message: bookingReqMessage.trim() || undefined,
    });
    submitRequestAsMember(selectedSpace.id, tmpl, rec, identity.deviceId).catch(() => {});
    setBookingRequestDone(true);
  }, [identity, bookingReqTemplateId, bookingReqTimes, bookingReqMessage, selectedSpace]);

  // ── Moderator-Anfragen-Inbox (Aufgabe 190d, Modul 6.12) ──
  // Der Vorlagen-Ersteller sieht eingegangene Anfragen flexibler Vorlagen und
  // beantwortet sie autoritativ. Jeder Statuswechsel wird über
  // distributeBookingState (190b) an das anfragende Mitglied zurückverteilt, so
  // dass die Anfrage 'pending' verlässt.
  const [showRequestInbox, setShowRequestInbox] = useState(false);
  const [inboxTemplateId, setInboxTemplateId] = useState<string | null>(null);
  // Slot-Zuweisungs-Untermodus innerhalb der Inbox: welche Anfrage wird gerade
  // mit einem Slot beantwortet und in welchem Modus.
  const [assignState, setAssignState] = useState<{ reqId: string; kind: "accept" | "counter"; slotId: string | null } | null>(null);

  // Anfragen je eigener Vorlage (für Badge + Inbox), neu abgeleitet nach Sync.
  const myTemplateRequests = useMemo(() => {
    const map: Record<string, BookingRequest[]> = {};
    if (!identity) return map;
    spaceBookingTemplates.forEach(tmpl => {
      if (tmpl.createdBy === identity.deviceId) {
        map[tmpl.id] = getRequestsByTemplate(tmpl.id);
      }
    });
    return map;
    // bookingVersion: re-derive nach eingehendem Sync (submit_request → upsertRequest).
  }, [spaceBookingTemplates, identity, bookingVersion]);

  const openRequestInbox = useCallback((templateId: string) => {
    setInboxTemplateId(templateId);
    setAssignState(null);
    setShowRequestInbox(true);
  }, []);

  // Anfrage annehmen: gewählten Slot dem anfragenden Mitglied zuweisen
  // (updateSlotStatus booked) und Anfrage auf 'accepted' setzen.
  const acceptRequestWithSlot = useCallback((req: BookingRequest, slotId: string) => {
    if (!selectedSpace || !identity) return;
    updateSlotStatus(req.templateId, slotId, "booked", req.requestedBy);
    updateRequestStatus(req.id, "accepted");
    notifyBookingChanged();
    distributeBookingState(selectedSpace.id, identity.deviceId).catch(() => {});
    // Kein Erfolgs-Toast: die Anfrage steht in der Inbox jetzt auf „angenommen".
    setAssignState(null);
  }, [selectedSpace, identity]);

  const declineRequest = useCallback((req: BookingRequest) => {
    if (!selectedSpace || !identity) return;
    updateRequestStatus(req.id, "declined");
    notifyBookingChanged();
    // Kein Erfolgs-Toast: die Anfrage steht jetzt auf „abgelehnt".
    distributeBookingState(selectedSpace.id, identity.deviceId).catch(() => {});
  }, [selectedSpace, identity]);

  // Gegenvorschlag: Anfrage auf 'counter' mit vorgeschlagenem Slot setzen. Der
  // Slot wird noch nicht belegt — das Mitglied muss den Vorschlag erst annehmen.
  const counterRequestWithSlot = useCallback((req: BookingRequest, slotId: string) => {
    if (!selectedSpace || !identity) return;
    updateRequestStatus(req.id, "counter", slotId);
    notifyBookingChanged();
    distributeBookingState(selectedSpace.id, identity.deviceId).catch(() => {});
    // Kein Erfolgs-Toast: die Anfrage trägt jetzt den Gegenvorschlag.
    setAssignState(null);
  }, [selectedSpace, identity]);

  // ── Aufgabe 190e: Vorlage bearbeiten / löschen (Moderator) ──
  const openEditTemplate = useCallback((tmpl: BookingTemplate) => {
    setEditTemplateId(tmpl.id);
    setEditTemplateTitle(tmpl.title);
    setEditTemplateDate(tmpl.date);
    setEditTemplateMaxPerMember(tmpl.maxBookingsPerMember ?? 1);
    setShowEditTemplate(true);
  }, []);

  const submitEditTemplate = useCallback(() => {
    if (!selectedSpace || !identity || !editTemplateId || !editTemplateTitle.trim()) return;
    updateTemplate(editTemplateId, {
      title: editTemplateTitle.trim(),
      date: editTemplateDate,
      maxBookingsPerMember: editTemplateMaxPerMember,
    });
    notifyBookingChanged();
    // Aufgabe 190b: aktualisierte (gefilterte) Sicht an alle Mitglieder verteilen.
    distributeBookingState(selectedSpace.id, identity.deviceId).catch(() => {});
    setShowEditTemplate(false);
    // Kein Erfolgs-Toast: die Vorlage zeigt die neuen Werte.
    setEditTemplateId(null);
  }, [selectedSpace, identity, editTemplateId, editTemplateTitle, editTemplateDate, editTemplateMaxPerMember]);

  const confirmDeleteTemplate = useCallback(() => {
    if (!selectedSpace || !identity || !deleteTemplateId) return;
    removeTemplate(deleteTemplateId);
    notifyBookingChanged();
    // Aufgabe 190b: die Löschung propagiert über den Sync — applyIncomingSync
    // ersetzt das Vorlagen-Set des Moderators komplett, so verschwindet die
    // entfernte Vorlage auch in der Sicht aller Mitglieder.
    distributeBookingState(selectedSpace.id, identity.deviceId).catch(() => {});
    // Kein Erfolgs-Toast: die Vorlage ist aus der Liste weg.
    setDeleteTemplateId(null);
  }, [selectedSpace, identity, deleteTemplateId]);

  const openAbsenceModal = useCallback(() => {
    // Determine if user is a parent (has linked children)
    try {
      const profiles = JSON.parse(localStorage.getItem("aregoland_child_profiles") ?? "{}");
      const childIds = Object.keys(profiles);
      if (childIds.length > 0) {
        setAbsenceIsParent(true);
        setAbsenceLinkedChildren(childIds.map(id => ({
          child_id: id,
          fsk_stufe: 0,
          // 1187: nie der Anfang einer Geräte-Kennung als Name eines Kindes.
          // Die Auflösung kennt die verknüpften Kinder (linked_children) und
          // endet bei der AL-ID bzw. „Unbekannt".
          displayName: profiles[id]?.displayName || profiles[id]?.nickname || resolvePeerLabel(id),
          firstName: profiles[id]?.firstName,
        })));
      } else {
        setAbsenceIsParent(false);
        setAbsenceLinkedChildren([]);
      }
    } catch {
      setAbsenceIsParent(false);
      setAbsenceLinkedChildren([]);
    }
    setAbsenceStep(0);
    setAbsenceSelectedChild(null);
    setAbsenceType("sick");
    setAbsenceLabel("");
    setAbsenceNote("");
    setAbsenceStartDate(new Date().toISOString().slice(0, 10));
    setAbsenceEndDate("");
    setAbsenceRangeMode("today");
    setAbsenceError(null);
    setAbsenceDone(false);
    if (selectedSpace && identity) {
      const todayStr = new Date().toISOString().slice(0, 10);
      setMyAbsenceReports(
        getActiveAbsences(selectedSpace.id, todayStr).filter(a => a.reportedBy === identity.deviceId),
      );
    } else {
      setMyAbsenceReports([]);
    }
    setShowAbsenceModal(true);
  }, [selectedSpace, identity]);

  const submitAbsenceReport = useCallback(() => {
    if (!selectedSpace || !identity) return;
    const startDate = absenceRangeMode === "today" ? new Date().toISOString().slice(0, 10) : absenceStartDate;
    const endDate = absenceRangeMode === "range" && absenceEndDate ? absenceEndDate : undefined;
    // Bug 3: End-Datum darf nicht vor dem Start-Datum liegen, sonst filtert
    // getActiveAbsences die Meldung dauerhaft raus, obwohl der Toast Erfolg meldet.
    if (endDate && endDate < startDate) {
      // Kein Toast: das End-Datum-Feld trägt den Grund bereits als Fehlerzeile
      // („Ende liegt vor dem Beginn") — dort, wo der Wert geändert wird.
      return;
    }
    const childForReport = absenceIsParent && absenceSelectedChild ? absenceSelectedChild : undefined;
    // Bug 4: Kind ist oft kein Space-Member — Anzeigename mitspeichern, sonst
    // zeigt das Board die rohe ID.
    // 961: Für einen selbst den AUFGELÖSTEN Namen mitspeichern (echter Name →
    // lesbare AL-ID), nicht das rohe Feld — ohne gesetzten Namen wäre es leer und
    // das Board stünde ohne Beschriftung da. Bewusst `ownKnownDisplayName` und
    // nicht `ownDisplayName`: der Platzhalter „Unbekannt" darf nie als Name in
    // einen synchronisierten Datensatz einfrieren, sonst ließe er sich beim
    // Empfänger nicht mehr von einem echten Namen unterscheiden.
    const displayName = childForReport
      ? absenceLinkedChildren.find(c => c.child_id === childForReport)?.displayName
      : (ownKnownDisplayName() ?? undefined);
    const record = {
      memberId: childForReport ?? identity.deviceId,
      spaceId: selectedSpace.id,
      type: absenceType,
      label: absenceType === "other" ? absenceLabel : undefined,
      startDate,
      endDate,
      note: absenceNote || undefined,
      reportedBy: identity.deviceId,
      childId: childForReport,
      displayName,
    };
    // Aufgabe 189f: lokal speichern UND gründer-autoritativ synchronisieren,
    // damit die Meldung auf allen Geräten/beim Moderator ankommt. Der Erfolgs-
    // Toast kommt erst, wenn die lokale Speicherung geklappt hat (sonst:
    // Speicher voll/nicht verfügbar).
    setAbsenceError(null);
    reportAbsence(record).then(() => {
      // Das Blatt bleibt offen und trägt die Bestätigung: die Meldung gilt für
      // Tage, die noch kommen — auf dem Bildschirm dahinter ändert sich nichts,
      // woran man sie ablesen könnte.
      setAbsenceDone(true);
      const todayStr = new Date().toISOString().slice(0, 10);
      setMyAbsenceReports(
        getActiveAbsences(selectedSpace.id, todayStr).filter(a => a.reportedBy === identity.deviceId),
      );
    }).catch(() => {
      setAbsenceError(t("spaces.absenceSaveError"));
    });
  }, [selectedSpace, identity, absenceIsParent, absenceSelectedChild, absenceLinkedChildren, absenceType, absenceLabel, absenceStartDate, absenceEndDate, absenceRangeMode, absenceNote, t]);

  // Bug 2: eine versehentliche Meldung zurücknehmen können. Aufgabe 189f: die
  // Rücknahme propagiert über den Gründer-Sync an alle Geräte/den Moderator.
  const withdrawAbsenceReport = useCallback((id: string) => {
    if (!selectedSpace) return;
    withdrawAbsence(selectedSpace.id, id).catch(() => {});
    // Kein Erfolgs-Toast: die Meldung verschwindet aus der Liste darüber.
    setMyAbsenceReports(prev => prev.filter(r => r.id !== id));
  }, [selectedSpace]);

  // Discover — öffentliche Space-Suche
  const [discoverSpaces, setDiscoverSpaces] = useState<PublicSpace[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSort, setDiscoverSort] = useState<"name" | "mitglieder" | "neueste" | "aktivitaet">("name");
  const [discoverLang, setDiscoverLang] = useState<string>(localStorage.getItem('aregoland_language') ?? 'de');
  const [discoverSearch, setDiscoverSearch] = useState("");
  const [discoverTag, setDiscoverTag] = useState<string | null>(null);
  const [discoverTags, setDiscoverTags] = useState<string[]>([]);
  // Aufgabe 193d (Audit 6.15): Konto-FSK ist die harte Alters-Schranke der
  // Raum-Suche (nie ein Haus über der eigenen Freigabe zeigen). Der zusätzliche
  // FSK-Filter lässt den Nutzer enger stellen — die Auswahl reicht von 0 bis zur
  // eigenen Konto-Stufe (Standard = volle eigene Stufe = alles Erlaubte zeigen).
  const accountFsk: FskLevel = (userFsk?.level ?? 0) as FskLevel;
  const [discoverFsk, setDiscoverFsk] = useState<FskLevel>(() => (loadFsk()?.level ?? 0) as FskLevel);
  // Konto-Hochstufung zieht die Schranke nach, eine Herabstufung klemmt sie auf
  // die neue (niedrigere) Konto-Stufe.
  //
  // Der Unterschied, an dem das hängt: Solange der Nutzer den Filter nie
  // angefasst hat, ist er kein Wunsch, sondern nur der Vorgabewert „alles
  // Erlaubte" — und der muss der eigenen Stufe folgen. Vorher klemmte diese
  // Stelle ausschließlich nach unten; der Vorgabewert klebte damit auf der
  // Stufe, die beim Öffnen des Hauses galt. Das ist kein Randfall: eine
  // Hand-Freischaltung wendet der Server erst IM Handshake an (`applyAccountFsk`,
  // siehe `auth/fsk.ts`), der Boot-`/whoami` läuft davor. Ein frisch auf 12
  // gehobenes Konto suchte dann mit `bis FSK 0` weiter und fand nichts, obwohl
  // die Suche jeder Stufe offensteht (Katalog `Agenten/FSK-Stufen.md`,
  // „Haus-Suche") — genau die Stufe, die es nie gewählt hat, filterte sein
  // Ergebnis.
  //
  // Eine EIGENE Wahl bleibt dagegen stehen und wird nur nach unten geklemmt: sie
  // ist der Wunsch der Oberfläche („zeig mir nur Häuser bis 6"), den eine
  // Hochstufung nicht überschreiben darf. Beides ändert nichts am Schutz — die
  // Schranke ist die Konto-Stufe am Server (1057c), der Wunsch kann nur
  // verschärfen.
  const discoverFskChosen = useRef(false);
  useEffect(() => {
    setDiscoverFsk(prev => {
      if (!discoverFskChosen.current) return accountFsk;
      return prev > accountFsk ? accountFsk : prev;
    });
  }, [accountFsk]);

  // Aufgabe 1082: abonnierte Community-Kalender (Set von spaceIds für UI-Feedback)
  const [subscribedSpaceIds, setSubscribedSpaceIds] = useState<Set<string>>(() =>
    new Set(loadSubscriptions().map(s => s.spaceId))
  );
  useEffect(() => {
    const refresh = () => setSubscribedSpaceIds(new Set(loadSubscriptions().map(s => s.spaceId)));
    return subscribeSubscriptionsChanged(refresh);
  }, []);

  // Die Häuser, deren Anker-Aufruf gerade läuft — eine Klinke gegen Gleichlauf,
  // keine Anzeige. Darum ein `useRef`: ein Zustand würde bei jedem Aufruf neu
  // zeichnen und wäre für den nächsten Aufrufer im selben Wimpernschlag noch
  // gar nicht aktuell.
  const anchorInFlight = useRef<Set<string>>(new Set());

  // 1168 Sub c: Den Server-Stand des Raum-Abos für EIN eigenes Haus abgleichen.
  // Heartbeat-Pattern — Server erkennt fehlende Subscription-Zeilen und legt
  // einen 7-Tage-Trial an.
  //
  // Als eigener Aufruf und nicht mehr nur im Mount-Effekt, weil derselbe Weg
  // jetzt FÜNF Anlässe hat: das Anlegen des Hauses, der Mount, das Öffnen des
  // Hauses, der Wiederholungs-Takt eines gescheiterten Ankers und der Knopf im
  // Hinweis. Ein Fehlschlag
  // bleibt liegen und wird weiter versucht (**P16**) — das geht nur, wenn es
  // einen Weg gibt, der sich noch einmal gehen lässt.
  const syncSpaceAnchor = useCallback(async (spaceId: string, spaceName?: string): Promise<SpaceAnchorResult | null> => {
    if (!identity) return null;
    // EIN Anker-Aufruf je Haus gleichzeitig. Vier Anlässe können denselben
    // Aufruf auslösen (Mount, Öffnen, Takt, Knopf) — ohne Klinke liefen zwei
    // POSTs nebeneinander, `attempts` zählte doppelt, und bei gegenläufigen
    // Antworten gewänne die späte: die Karte bliebe nach einem Erfolg stehen
    // oder verschwände nach einem Fehlschlag. Der Knopf-Merker (`anchorRetrying`)
    // reicht dafür nicht, er sperrt nur den Knopf.
    if (anchorInFlight.current.has(spaceId)) return null;
    anchorInFlight.current.add(spaceId);
    let result: SpaceAnchorResult;
    try {
      result = await initSpaceSubscription(spaceId, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk }, spaceName);
    } finally {
      anchorInFlight.current.delete(spaceId);
    }
    // Das Ablegen des Fehlschlags macht `initSpaceSubscription` selbst — hier
    // gibt es dann nur nichts zu übernehmen.
    if (!result.ok) return result;
    const state = result.state;
    // 1140: Die per Hand freigegebene Stufen-Menge reist in DIESER Antwort
    // mit — sie ist der einzige Aufruf, den auch ein Haus geht, das nie im
    // Verzeichnis steht. Bis hierher kam eine Freigabe nirgends an: jede
    // setzende Stelle schrieb die feste 18, und der Server durfte nur
    // senken, statt zu setzen.
    const serverLevels = normalizeFskLevels(state.fsk_levels);
    // 1156: Auf demselben Weg kommt die Obergrenze fürs BEANTRAGEN. Nur der
    // Gründer erfährt sie — und nur hier. Der Grund von 1156 (`GET
    // /fsk/status/:id` stand offen und hätte dort bei einem Haus mit Freigabe
    // die verdeckte Gründungs-Stufe verraten) ist mit 1266 weg; geblieben ist
    // die eine Antwort, aus der das Antrags-Formular sie liest.
    const serverRequestable = normalizeFskLevels(state.fsk_requestable);
    // Lebenszeichen an der SERVER-Antwort, nicht am lokalen Wert. Vorher
    // hing es an `selectedSpace.fsk < 18` — und weil kein Haus je unter 18
    // kam, lief es nie; die Freigabe wäre nach 30 Tagen still verfallen.
    //
    // 1133g: … aber nur, wenn die Menge auch aus einer Hand-Freigabe stammt.
    // Seit die Gründungs-Stufe die zweite Quelle ist, heißt „unter 18" nicht
    // mehr „freigegeben": ein Haus mit der Stufe seines Gründers hat keine
    // Freigabe-Zeile, das Lebenszeichen liefe dort auf ein 404 — und weil ein
    // Fehlversuch nichts merkt, bei jedem Mount erneut. `!== false` statt
    // `=== true`: ein Alt-Server ohne das Feld verhält sich wie bisher.
    if (serverLevels && fskLevelsFloor(serverLevels) < 18 && state.fsk_approved !== false) {
      maybeFskHeartbeat(spaceId, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    }
    setSpaces(prev => {
      const next = prev.map(s => s.id === spaceId ? {
        ...s,
        paidUntil: state.paid_until,
        autoRenew: state.auto_renew,
        payStatus: state.pay_status as SpacePayStatus,
        // Menge und ihre Untergrenze zusammen setzen — sonst zeigten
        // Anzeige (`fsk`) und Filter (`fskLevels`) auf verschiedene Stände.
        ...(serverLevels ? { fskLevels: serverLevels, fsk: fskLevelsFloor(serverLevels) } : {}),
        // Fehlt sie (Alt-Server), bleibt ein schon bekannter Stand stehen —
        // das Antrags-Formular fällt sonst auf „nur was das Haus hat" zurück.
        ...(serverRequestable ? { fskRequestable: serverRequestable } : {}),
        // 1101c (Aras): Jedes Haus trägt seine AL-H-ID, auch eins, das nie
        // im Verzeichnis stand. Dieser Aufruf läuft für JEDES eigene Haus,
        // ist also der Weg, über den auch der Bestand seine Kennung nachholt.
        // `?? s.alId` statt hartem Überschreiben: bleibt die Antwort das Feld
        // schuldig (Alt-Server), soll eine schon bekannte Kennung stehen
        // bleiben — sie ist unveränderlich, ein Verlust wäre nie richtig.
        ...(state.al_id ? { alId: state.al_id } : {}),
      } : s);
      saveSpaces(next);
      return next;
    });
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.deviceId]);

  // Beim Mount jedes eigene Haus einmal ankern. Nacheinander, nicht parallel:
  // es ist ein Hintergrund-Abgleich, kein Wartevorgang, und ein Schwall
  // gleichzeitiger Aufrufe bringt niemandem etwas.
  useEffect(() => {
    if (!identity) return;
    let cancelled = false;
    (async () => {
      for (const space of spaces.filter(s => s.founderId === identity.deviceId)) {
        if (cancelled) return;
        await syncSpaceAnchor(space.id, space.name);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.deviceId, syncSpaceAnchor]);

  // Die Häuser, deren Anker nicht durchging. Ein ZUSTAND, kein Ereignis: er
  // steht am Haus und bleibt, bis er wirklich behoben ist (0.1.13, **P14**).
  const [anchorFailures, setAnchorFailures] = useState<SpaceAnchorFailure[]>(() => loadSpaceAnchorFailures());
  useEffect(() => {
    const lesen = () => setAnchorFailures(loadSpaceAnchorFailures());
    lesen();
    return subscribeSpaceAnchorFailures(lesen);
  }, []);
  // Welche gerade laufen — nur damit der Knopf nicht zweimal gedrückt wird.
  const [anchorRetrying, setAnchorRetrying] = useState<Set<string>>(new Set());
  const retryAnchor = useCallback(async (space: Space) => {
    setAnchorRetrying(prev => new Set(prev).add(space.id));
    try { await syncSpaceAnchor(space.id, space.name); }
    finally { setAnchorRetrying(prev => { const n = new Set(prev); n.delete(space.id); return n; }); }
  }, [syncSpaceAnchor]);

  // Der laufende Stand der Häuser für den Wiederholungs-Takt. Über einen Ref
  // und nicht über die Abhängigkeiten des Effekts: sonst würde der Takt bei
  // jeder Änderung an irgendeinem Haus neu aufgesetzt und liefe nie ab.
  const spacesRef = useRef(spaces);
  useEffect(() => { spacesRef.current = spaces; }, [spaces]);

  // **P16**: Ein Fehlschlag bleibt liegen und wird weiter versucht, statt still
  // zu verschwinden.
  //
  // Drei Anlässe, und alle drei braucht es: Der Mount-Effekt oben deckt den
  // App-Start ab — er hilft dem nicht, bei dem es beim Anlegen schiefging und
  // der danach stundenlang in der App bleibt. `online` deckt den häufigsten
  // Grund ab (Netz war weg) und wirkt sofort. Der Takt deckt den Rest ab: ein
  // Server, der nicht antwortete, während das Gerät online war — davon erfährt
  // der Browser nichts, dort hilft nur nachfragen.
  //
  // Auch `fremd` wird weiter versucht, obwohl kein Versuch es von selbst löst:
  // wenn WIR den Anker freigeben (der Weg, den der Hinweis nennt), soll das Haus
  // von allein wieder in Ordnung kommen, statt auf einen Neustart zu warten.
  useEffect(() => {
    if (!identity) return;
    let laufend = false;
    const wiederholen = async () => {
      if (laufend) return; // kein Stapel paralleler Läufe
      laufend = true;
      try {
        for (const offen of loadSpaceAnchorFailures()) {
          const space = spacesRef.current.find(s => s.id === offen.spaceId);
          if (!space || space.founderId !== identity.deviceId) continue;
          // In einem toten Haus ist der Anker gegenstandslos — die Karte ist
          // dort ohnehin ausgeblendet. Weiter dagegen zu klopfen wäre Lärm für
          // etwas, an dem niemand mehr etwas ändern kann (**P13**).
          if (isSpaceDead(space.id)) continue;
          await syncSpaceAnchor(space.id, space.name);
        }
      } finally { laufend = false; }
    };
    const takt = setInterval(wiederholen, ANCHOR_RETRY_MS);
    window.addEventListener("online", wiederholen);
    return () => { clearInterval(takt); window.removeEventListener("online", wiederholen); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.deviceId, syncSpaceAnchor]);

  // 1168 Sub c: Beim Öffnen eines Raums den Server-Pay-Stand neu laden, damit
  // Mitglieder den aktuellen Sperr-Status sehen (auch ohne erneute Sync via
  // P2P). Für Räume in denen ich nicht Mitglied bin würde sich der Aufruf
  // nicht lohnen — wir filtern in der Effekt-Closure.
  useEffect(() => {
    if (!selectedSpace || view !== "detail") return;
    let cancelled = false;
    fetchSpaceSubscription(selectedSpace.id).then(state => {
      if (cancelled || !state) return;
      setSpaces(prev => {
        const next = prev.map(s => s.id === selectedSpace.id ? {
          ...s,
          paidUntil: state.paid_until,
          autoRenew: state.auto_renew,
          payStatus: state.pay_status as SpacePayStatus,
        } : s);
        saveSpaces(next);
        return next;
      });
      setSelectedSpace(s => s && s.id === selectedSpace.id ? {
        ...s,
        paidUntil: state.paid_until,
        autoRenew: state.auto_renew,
        payStatus: state.pay_status as SpacePayStatus,
      } : s);
    }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view]);

  // Beim ÖFFNEN eines eigenen Hauses mit offenem Anker sofort noch einmal
  // versuchen. Das ist der Moment, in dem der Mensch hinsieht: entweder der
  // Hinweis verschwindet, weil es inzwischen geht, oder er steht mit seinem
  // Grund da — statt mit einem Grund, der seit dem letzten Takt veraltet ist.
  useEffect(() => {
    if (!identity || !selectedSpace || view !== "detail") return;
    if (selectedSpace.founderId !== identity.deviceId) return;
    if (!anchorFailures.some(f => f.spaceId === selectedSpace.id)) return;
    syncSpaceAnchor(selectedSpace.id, selectedSpace.name);
    // Bewusst nur an der Haus-Kennung: `anchorFailures` steht mit drin, um beim
    // Öffnen den aktuellen Stand zu sehen, darf den Effekt aber nicht bei jedem
    // Fehlschlag neu zünden — sonst liefe er gegen sich selbst.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view]);

  // 1178a: Slug-Verfügbarkeit (debounced) prüfen, sobald der Gründer im
  // Antrag-Sheet etwas in das Slug-Feld tippt.
  useEffect(() => {
    if (!urlSheetOpen) return;
    const slug = urlSlug.trim().toLowerCase();
    if (!slug) { setUrlSlugStatus("idle"); return; }
    setUrlSlugStatus("checking");
    let cancelled = false;
    const timer = setTimeout(async () => {
      const r = await checkUrlSlugAvailable(slug);
      if (cancelled) return;
      if (r.available) setUrlSlugStatus("available");
      else setUrlSlugStatus(r.reason ?? "invalid_format");
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [urlSlug, urlSheetOpen]);

  // 1178a: Aktuellen Status des URL-Antrags laden, sobald der Gründer in den
  // Settings-Tab eines Raumes wechselt. Nur Gründer brauchen den Stand.
  useEffect(() => {
    if (!selectedSpace || view !== "detail" || activeTab !== "settings") return;
    if (selectedSpace.founderId !== identity?.deviceId) {
      setUrlRequest(null);
      return;
    }
    let cancelled = false;
    setUrlRequestLoading(true);
    fetchSpaceUrlRequest(selectedSpace.id).then(req => {
      if (cancelled) return;
      setUrlRequest(req);
    }).finally(() => { if (!cancelled) setUrlRequestLoading(false); });
    return () => { cancelled = true; };
    // 1421l: `siteReloadTick` hängt mit drin — nach dem Verlängern oder
    // Zurückholen muss die Laufzeit neu gelesen werden, sonst zeigt die Sektion
    // weiter das alte Datum und der Gründer glaubt, es habe nicht geklappt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view, activeTab, siteReloadTick]);

  // 1421k: Der Stand der Webseiten-Bausteine — gelesen aus derselben Quelle,
  // die auch der Besucher sieht (`/public-space/<kürzel>`). Damit steht in der
  // Einstellung nie etwas anderes als draußen; ein zweiter, lokaler Stand
  // liefe früher oder später auseinander, und dann wüsste der Gründer nicht
  // mehr, was wirklich öffentlich ist (**S6**).
  //
  // Nur bei freigeschalteter Adresse: ohne sie gibt es keine Seite und
  // entsprechend nichts zu lesen.
  //
  // 1545q: Der Lader hing bis hierher am ADRESS-ANTRAG (`status === "approved"`).
  // Damit sah ein Haus mit der automatischen AL-H-ID-Adresse nichts — es hat
  // keinen Antrag, und die Sektion blieb leer. Gefragt wird jetzt der Server:
  // `fetchSiteBlocks` nimmt die Haus-Kennung, kein Kürzel, und sagt selbst,
  // welche Adressen das Haus hat. Die öffentliche Sicht kommt nur noch dazu,
  // WENN es ein Kürzel gibt.
  useEffect(() => {
    const slug = urlRequest?.status === "approved" ? urlRequest.slug_wish : null;
    if (!selectedSpace || view !== "detail" || activeTab !== "settings") {
      setSiteBlocks({}); setSiteAdressen([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const oeffentlich = slug
        ? await fetch(apiUrl(`/public-space/${encodeURIComponent(slug)}`))
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null) as
              { site?: { blocks?: Record<string, Record<string, unknown>> }; dormant?: boolean } | null
        : null;
      if (cancelled) return;
      // Eine RUHENDE Seite antwortet nur mit `dormant` — kein Inhalt, kein
      // Impressum. Die Sektion zeigt dann den Zurückholen-Knopf.
      if (oeffentlich?.dormant) {
        setSiteBlocks({}); setSiteImpressum(undefined);
        setSiteLaufzeit({ laeuftBis: null, ruht: true });
        return;
      }

      // 1435: Was die öffentliche Antwort liefert, ist die Liste der
      // EINGESCHALTETEN Bausteine — ein ausgeschalteter fehlt dort ganz, und
      // das bleibt so. Für die Einstellung reicht es damit nicht: der Gründer
      // muss auch den Text eines ausgeschalteten Bausteins bearbeiten können,
      // ohne ihn blind zu überschreiben. Dafür gibt es die zweite, signierte
      // Tür — sie liest denselben Tisch, nur vollständig.
      const stand: Record<string, { enabled: boolean; payload: Record<string, unknown> }> = {};
      for (const [id, payload] of Object.entries(oeffentlich?.site?.blocks ?? {})) {
        stand[id] = { enabled: true, payload };
      }

      const eigen = selectedSpace ? await fetchSiteBlocks(selectedSpace.id) : null;
      if (cancelled) return;
      if (eigen) {
        for (const [id, eintrag] of Object.entries(eigen.blocks)) {
          stand[id] = { enabled: eintrag.enabled, payload: eintrag.payload as Record<string, unknown> };
        }
        setSiteImpressum(eigen.impressumSnapshot);
        setSiteAdressen(eigen.adressen);
        // Die Laufzeit hing bis 1545q allein am Adress-Antrag — den gibt es bei
        // der automatischen Adresse nicht. Sie steht an jeder Adresse gleich
        // (ein Auftritt, nicht mehrere), also genügt die erste. Nur setzen,
        // wenn der Antrag nichts sagt: sonst überschriebe die eigene Auskunft
        // den Stand, den der Antrag gerade frisch gebracht hat.
        const ersteAdresse = eigen.adressen[0];
        if (ersteAdresse && !urlRequest?.laeuft_bis) {
          setSiteLaufzeit({
            laeuftBis: ersteAdresse.laeuftBis ?? null,
            ruht: !!ersteAdresse.ruhtSeit,
          });
        }
      }
      // Ohne die zweite Tür (kein Netz, älterer Server) bleibt der öffentlich
      // sichtbare Stand stehen: weniger Wissen, aber nie ein falsches (**P16**).
      setSiteBlocks(stand);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view, activeTab, urlRequest?.status, urlRequest?.slug_wish, siteReloadTick]);

  // 1134a: Freigabe-Stand des Hauses laden, sobald der Gründer in den
  // Settings-Tab wechselt — gleicher Weg wie beim URL-Antrag darüber. Nur der
  // Gründer braucht ihn: er ist der Einzige, der den Schutz-Antrag neu stellen
  // kann, und die Schutz-Sektion sieht ohnehin nur er.
  useEffect(() => {
    if (!selectedSpace || view !== "detail" || activeTab !== "settings") return;
    if (selectedSpace.founderId !== identity?.deviceId) {
      setFskApprovalRevoked(false);
      return;
    }
    // 1266: Der Endpunkt ist gründer-signiert. Kann dieses Gerät gar nicht
    // unterschreiben (Identität ohne privaten Schlüssel / ohne Passkey), gibt es
    // hier keine Auskunft — dann bleibt der Hinweis aus und der lokale Stand des
    // Hauses steht unangetastet (P16: nichts behaupten, was wir nicht wissen).
    // Ohne den Fang risse der Wurf den ganzen Haus-Schirm mit.
    let fskAuth: { signingKey: ReturnType<typeof getSigningKey>; publicKeyJwk: JsonWebKey };
    try {
      fskAuth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    } catch {
      setFskApprovalRevoked(false);
      return;
    }
    let cancelled = false;
    // Erst zurücksetzen: sonst trüge ein Haus für einen Wimpernschlag den
    // Hinweis des zuletzt geöffneten (der Zustand hängt an der Komponente, nicht
    // am Haus). Lieber nichts zeigen, bis der Server geantwortet hat.
    setFskApprovalRevoked(false);
    fetchFskStatus(selectedSpace.id, identity.deviceId, fskAuth).then(status => {
      if (cancelled) return;
      // `null` = Server nicht erreichbar → nichts behaupten.
      setFskApprovalRevoked(!!status?.revoked);
      // In einer zugeklappten Sektion erführe der neue Gründer es nie. Also
      // aufklappen — aber nur, wenn gerade nichts anderes offen ist: eine
      // Sektion, die jemand selbst geöffnet hat, schlägt hier niemand zu.
      if (status?.revoked) {
        setSettingsOpen(prev => (Object.values(prev).some(Boolean) ? prev : { spaceFsk: true }));
      }
      // 1140: Zweiter Weg für die Stufen-Menge, neben dem Gründer-Anker. Genau
      // hier schaut der Gründer nach seinem Antrag hin — und dieser Endpunkt
      // braucht KEINE KONTO-STUFE, greift also auch dann, wenn der Anker gerade
      // abgewiesen wird (er verlangt `space:create`). Er liefert die FREIGABE;
      // sie ist die Wahrheit, der lokale Stand nur ihr Abbild.
      //
      // 1266: Eine Unterschrift braucht er inzwischen sehr wohl — sie belegt
      // Schlüsselbesitz und Gründerschaft, nicht ein Alter. Genau darum bleibt
      // dieser zweite Weg heil: hinge am Nachweis eine Stufe, verlöre ihn der
      // minderjährige Gründer, für den er gebaut wurde.
      const statusLevels = normalizeFskLevels(status?.fsk_stufen);
      if (statusLevels && JSON.stringify(statusLevels) !== JSON.stringify(selectedSpace.fskLevels)) {
        persistSpace({ ...selectedSpace, fskLevels: statusLevels, fsk: fskLevelsFloor(statusLevels) });
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSpace?.id, view, activeTab]);

  // 1178b: WS-Push „space_url_status" triggert ein Re-Fetch — der Settings-Tab
  // soll den neuen Stand ohne Reload zeigen, sobald Aras aktiviert/ablehnt.
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (!detail || !selectedSpace || detail.space_id !== selectedSpace.id) return;
      fetchSpaceUrlRequest(selectedSpace.id).then(req => setUrlRequest(req));
    };
    window.addEventListener('aregoland-space-url-status', handler);
    return () => window.removeEventListener('aregoland-space-url-status', handler);
  }, [selectedSpace?.id]);

  // Aufgabe 1082: beim Mount Snapshot aller eigenen öffentlichen Räume an Subscriber pushen.
  // Damit wird der server-seitige Feed-Cache initial seeded — sonst sehen frisch
  // abonnierte Clients leere Listen, bis der nächste Event-Post passiert.
  useEffect(() => {
    const seed = () => {
      try {
        const list: Space[] = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
        for (const s of list) {
          if (s.visibility !== "public") continue;
          // Aufgabe 155b: nur der Gründer darf den Feed signiert ersetzen.
          if (!identity || s.founderId !== identity.deviceId) continue;
          const events = (s.posts ?? [])
            .filter((p: SpacePost) => p.badge === "event" && p.eventDate)
            .map((p: SpacePost) => ({
              post_id: p.id,
              title: p.title,
              event_date: p.eventDate!,
              event_time: p.eventTime ?? null,
              event_location: p.eventLocation ?? null,
              description: p.text ?? null,
              // Aufgabe 1178b: public-Flag im Seed mitsenden, damit der erste
              // Server-Cache nach App-Start nicht alle Events als „öffentlich"
              // im Public-Render zeigt.
              public: !!p.public,
            }));
          if (events.length > 0) broadcastSpaceCalendar(s.id, events, identity).catch(() => {});
        }
      } catch { /* ignore */ }
    };
    const timer = setTimeout(seed, 1500);
    return () => clearTimeout(timer);
  }, [identity]);

  // Beitrittsanfragen
  const [pendingRequests, setPendingRequests] = useState<PendingJoinRequest[]>(() => loadPendingRequests());
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [joinRequestSent, setJoinRequestSent] = useState<Set<string>>(new Set());
  // Aufgabe 415: Beitritts-Bestätigung. Der Anfragende sieht zuerst, welche
  // Angabe das Haus verlangt (none/displayName/fullName), und willigt durch den
  // Beitritt bewusst ein. Bei 'fullName' tippt er seinen Namen extra für dieses
  // Haus ein. Wird von Discover-Beitritt UND Kurzcode-Einlösung gefüllt.
  const [pendingJoin, setPendingJoin] = useState<{
    spaceId: string;
    spaceName: string;
    founderId: string;
    requirement: JoinIdentityRequirement;
  } | null>(null);
  const [joinFullNameInput, setJoinFullNameInput] = useState("");
  const [joinSubmitting, setJoinSubmitting] = useState(false);

  // ── Space Call State ──
  const [spaceCallState, setSpaceCallState] = useState<SpaceCallState>("idle");
  const [spaceCallMediaType, setSpaceCallMediaType] = useState<CallMediaType>("audio");
  const [spaceCallParticipants, setSpaceCallParticipants] = useState<SpaceCallParticipant[]>([]);
  const [spaceCallLocalStream, setSpaceCallLocalStream] = useState<MediaStream | null>(null);
  const [spaceCallLocalScreenStream, setSpaceCallLocalScreenStream] = useState<MediaStream | null>(null);
  const [spaceCallIsScreenSharing, setSpaceCallIsScreenSharing] = useState(false);
  const [spaceCallModeratorIds, setSpaceCallModeratorIds] = useState<string[]>([]);
  const [spaceCallReconnecting, setSpaceCallReconnecting] = useState(false);
  const spaceCallManagerRef = useRef<SpaceCallManager | null>(null);
  const [showAddParticipant, setShowAddParticipant] = useState(false);

  // Kinderschutz: Verwalter-Schalter „Anrufe" — versteckt die Haus-Anruf-Knöpfe
  // und sperrt den Beitritt. 786: live halten. Vorher ein useMemo mit leerer
  // Abhängigkeitsliste — der Schalter hätte erst nach einem Neustart gegriffen.
  const [callsAllowed, setCallsAllowed] = useState(() => !areChildCallsBlocked());
  useEffect(() => {
    const refresh = () => setCallsAllowed(!areChildCallsBlocked());
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-child-settings-changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-child-settings-changed", refresh);
    };
  }, []);

  // 1129a/b: Wie kommt dieses Konto in ein Haus, und darf es überhaupt suchen?
  // Beides live halten — beide hängen an Werten, die der Verwalter jederzeit
  // zustellen kann (FSK-Stufe, Schalter „Häuser finden"), und ein Schalter, der
  // erst nach einem Neustart greift, ist keiner (Lehre aus 786).
  const [joinGate, setJoinGate] = useState(() => spaceJoinGate());
  const [spaceSearchOff, setSpaceSearchOff] = useState(() => isChildSpaceSearchOff());
  // Offene Bitten ans Verwalter-Gerät — daraus wird „Verwalter gefragt" statt
  // „Beitreten". Seit 1515 trägt jede Bitte ihre Uhr mit: läuft die Frist ab,
  // ohne dass etwas zurückkommt, steht an der Kachel der Grund und der
  // Beitreten-Knopf ist wieder erreichbar (**P14**).
  const [joinWishes, setJoinWishes] = useState<SpaceJoinWish[]>(() => loadSpaceJoinWishes());
  // Die Absage im Beitritts-Dialog. Sie steht unter dessen Knopf und bleibt
  // dort, bis der nächste Versuch startet oder der Dialog zugeht (0.1.56).
  const [joinError, setJoinError] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => {
      // Ab FSK 12 gibt es keinen Verwalter-Weg mehr — alte Bitten wären eine
      // Anzeige, die nie aufgelöst wird.
      pruneSpaceJoinWishesIfSelfDetermined();
      setJoinGate(spaceJoinGate());
      setSpaceSearchOff(isChildSpaceSearchOff());
      setJoinWishes(loadSpaceJoinWishes());
      // Stimmt der Verwalter zu, während die Liste offen ist, fällt die Bitte weg
      // UND die Anfrage entsteht (`handleChildSpaceJoinApproved` schreibt beide).
      // Ohne dieses Nachlesen stünde danach wieder „Beitreten" da, obwohl die
      // Anfrage längst beim Gründer liegt.
      setPendingRequests(loadPendingRequests());
    };
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-space-search-changed", refresh);
    window.addEventListener("aregoland-fsk-updated", refresh);
    window.addEventListener("aregoland-profile-updated", refresh);
    window.addEventListener(SPACE_JOIN_WISH_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-space-search-changed", refresh);
      window.removeEventListener("aregoland-fsk-updated", refresh);
      window.removeEventListener("aregoland-profile-updated", refresh);
      window.removeEventListener(SPACE_JOIN_WISH_EVENT, refresh);
    };
  }, []);
  const searchHidden = isSpaceSearchHidden(spaceSearchOff);

  /**
   * 1197: Meine eigenen Zeit-Sperren holen. Nur für mich selbst — der Server gibt
   * die vollen Datensätze (mit dem Grund, den das Haus getippt hat) allein dem
   * Betroffenen heraus, darum die signierte Abfrage.
   */
  const refreshMySoftBlocks = useCallback(async () => {
    if (!identity) { setMySoftBlocks([]); return; }
    try {
      const { blocks } = await listSoftBlocks(identity.deviceId, {
        callerId: identity.deviceId,
        signingKey: getSigningKey(identity),
        publicKeyJwk: identity.publicKeyJwk,
      });
      setMySoftBlocks(blocks);
    } catch { /* offline — der nächste Haus-Wechsel holt es nach */ }
  }, [identity]);

  // Beim Öffnen eines Hauses nachziehen: der Hinweis soll schon dastehen, bevor
  // er es versucht.
  useEffect(() => {
    if (!selectedSpace) return;
    void refreshMySoftBlocks();
  }, [selectedSpace?.id, refreshMySoftBlocks]);

  /** Meine laufende Sperre für eine Aktion in DIESEM Haus (null = frei). */
  const myPostBlock = useMemo(
    () => (selectedSpace ? findActiveSoftBlock(mySoftBlocks, 'space-post', selectedSpace.id) : null),
    [mySoftBlocks, selectedSpace?.id],
  );
  const myCallBlock = useMemo(
    () => (selectedSpace ? findActiveSoftBlock(mySoftBlocks, 'space-call', selectedSpace.id) : null),
    [mySoftBlocks, selectedSpace?.id],
  );

  const maxCallParticipants = useMemo(() => {
    try {
      const id = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
      if (!id.is_child && id.accountType !== "child") return Infinity;
      const settings = JSON.parse(localStorage.getItem("aregoland_child_settings") ?? "{}");
      return settings.max_call_participants ?? Infinity;
    } catch { return Infinity; }
  }, []);

  // SpaceCallManager initialisieren
  useEffect(() => {
    const mgr = new SpaceCallManager({
      onStateChange: setSpaceCallState,
      onParticipantsChange: setSpaceCallParticipants,
      onLocalStream: setSpaceCallLocalStream,
      onError: (err) => {
        console.error("[SpaceCall] Fehler:", err.code);
        // 1197: Kennung → Text, hier und nicht im Server. Zwei Kennungen bleiben
        // STUMM: `space_banned` und `not_a_member`. Sie sagten dem Betroffenen
        // genau das, was er nicht erfahren soll — dass er ausgesperrt bzw.
        // hinausgeworfen wurde. Der Server schickt sie seit 1197 nicht mehr; der
        // Riegel steht hier trotzdem, falls ein älterer Server antwortet.
        if (err.code === "space_banned" || err.code === "not_a_member") return;
        const text = err.code === "soft_blocked" && err.expiresAt
          ? t("spaceCall.errorSoftBlocked", { date: formatBlockExpiry(err.expiresAt) })
          : t(`spaceCall.error_${err.code}`, { defaultValue: t("spaceCall.errorGeneric") });
        setSpaceCallError(text);
        // Der Grund des Hauses steht danach an seinem Ort (Hinweis im Haus) —
        // dafür den eigenen Sperr-Stand nachziehen.
        if (err.code === "soft_blocked") void refreshMySoftBlocks();
      },
      onModeratorsChange: setSpaceCallModeratorIds,
      onReconnectingChange: setSpaceCallReconnecting,
      onKicked: () => {
        // Ereignis von woanders (ein Moderator hat gehandelt) — bleibt Toast
        // und läuft jetzt direkt über den Baustein statt über die Prop, die
        // „warning" heimlich in die Gefahr-Rolle übersetzte (0.1.20).
        showAppToast({ text: t("spaceCall.kicked"), type: "warning" });
      },
      onMutedByModerator: (track) => {
        showAppToast({ text: t("spaceCall.mutedByModerator"), type: "info" });
      },
      onScreenShareChange: (sharing, deviceId) => {
        // Eigener Screen-Share treibt das Local-Stream-Bild im Overlay,
        // Fremd-Share aktualisiert nur die Teilnehmer-Liste (Manager-Callback).
        if (deviceId === identity?.deviceId) {
          setSpaceCallIsScreenSharing(sharing);
          setSpaceCallLocalScreenStream(sharing ? spaceCallManagerRef.current?.getScreenStream() ?? null : null);
        }
      },
    });
    spaceCallManagerRef.current = mgr;
    return () => { mgr.destroy(); spaceCallManagerRef.current = null; };
  }, []);

  // Anruf-Vordergrunddienst für den Haus-Anruf — dieselbe Mechanik wie im
  // 1:1-Anruf (ChatScreen): Ohne laufenden Vordergrunddienst mit Mikrofon-/
  // Kamera-Typ entzieht Android der App beim Minimieren Mikrofon und Kamera und
  // der Gruppen-Anruf bricht ab. Quelle 'space', damit ein parallel laufender
  // 1:1-Anruf den Dienst behält, wenn der Haus-Anruf zuerst endet (und
  // umgekehrt). Der Effekt-Cleanup deckt auch den Unmount mitten im Anruf ab
  // (mgr.destroy() → leave() rendert keinen State mehr). Bewusst NUR der
  // idle/nicht-idle-Wechsel als Abhängigkeit: der Medien-Typ steht beim Beitritt
  // fest, und ein Re-Run würde den Dienst kurz stoppen (ended + visible).
  const inSpaceCall = spaceCallState !== "idle";
  useEffect(() => {
    if (!inSpaceCall) return;
    nativeNotifyCallScreenVisible(spaceCallMediaType === "video", "space");
    return () => nativeNotifyCallEnded("space");
  }, [inSpaceCall]);

  // Kamera-FGS-Typ nachreichen, sobald der lokale VIDEO-Stream steht (wie im
  // 1:1-Anruf): Beim allerersten Video-Beitritt kommt die Kamera-Erlaubnis erst
  // mit dem getUserMedia-Dialog — der Vordergrunddienst startete davor
  // zwangsläufig mic-only. Die native Seite wertet den laufenden Dienst dann
  // auf; ist der Kamera-Typ schon gesetzt, ist der Aufruf ein No-Op.
  useEffect(() => {
    if (spaceCallState !== "idle" && spaceCallMediaType === "video" && spaceCallLocalStream?.getVideoTracks().length) {
      nativeNotifyCallScreenVisible(true, "space");
    }
  }, [spaceCallState, spaceCallMediaType, spaceCallLocalStream]);

  // 1217c: Haus-Knoten — fetcht beim Öffnen der „nodes"-Sektion, refresht bei
  // WS-Events vom Server, pollt alle 30 s während die Sektion offen ist
  // (Online-Indikator). Wird beim Wechsel des selectedSpace neu aufgebaut.
  useEffect(() => {
    if (!selectedSpace || !settingsOpen["nodes"] || !identity?.deviceId) {
      setSpaceNodes([]);
      return;
    }
    const spaceId = selectedSpace.id;
    const callerId = identity.deviceId;
    const signingKey = getSigningKey(identity);
    let cancelled = false;
    const load = async () => {
      setNodesLoading(true);
      const nodes = await listSpaceNodes(spaceId, callerId, signingKey);
      if (!cancelled) {
        setSpaceNodes(nodes);
        setNodesLoading(false);
      }
    };
    void load();
    const poll = window.setInterval(() => { void load(); }, 30_000);
    const onRegistered = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as { node?: SpaceNode } | undefined;
      if (detail?.node?.space_id === spaceId) void load();
    };
    const onRevoked = (ev: Event) => {
      const detail = (ev as CustomEvent).detail as { space_id?: string } | undefined;
      if (detail?.space_id === spaceId) void load();
    };
    window.addEventListener("aregoland-space-node-registered", onRegistered);
    window.addEventListener("aregoland-space-node-revoked", onRevoked);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.removeEventListener("aregoland-space-node-registered", onRegistered);
      window.removeEventListener("aregoland-space-node-revoked", onRevoked);
    };
  }, [selectedSpace?.id, settingsOpen["nodes"], identity?.deviceId]);

  // 1182: Zustand des externen Kalender-Feeds beim Aufklappen der Sektion vom
  // Server holen. Lesen, nicht erzeugen — `fetchCaldavToken` legt kein Token an
  // (das tut nur der „Aktivieren"-Knopf). Genau darum hängt der Abruf hier am
  // Aufklappen: bloßes Öffnen darf keinen Feed einschalten.
  //
  // Am `selectedSpace.id` mit aufgehängt, damit beim Haus-Wechsel nie die
  // Adresse des vorigen Hauses stehenbleibt — die Sektion bleibt beim Wechsel
  // ja offen. Erreicht uns der Server nicht, wird 'unknown' gesetzt, NICHT
  // 'off': ein „aus", das wir nicht wissen, wäre wieder die alte Lüge.
  useEffect(() => {
    if (!selectedSpace || !settingsOpen["caldav"] || !identity?.deviceId) {
      setCaldavToken(null);
      setCaldavState('loading');
      return;
    }
    const spaceId = selectedSpace.id;
    const gruenderId = identity.deviceId;
    // Kann dieses Gerät gar nicht unterschreiben (Identität ohne privaten
    // Schlüssel / ohne Passkey), gibt es keine Auskunft — aber auch dann kein
    // „aus": wir WISSEN es nicht. Ohne den Fang risse der Wurf hier den ganzen
    // Haus-Schirm mit.
    let auth: { signingKey: ReturnType<typeof getSigningKey>; publicKeyJwk: JsonWebKey };
    try {
      auth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    } catch {
      setCaldavToken(null);
      setCaldavState('unknown');
      return;
    }
    let cancelled = false;
    setCaldavState('loading');
    void (async () => {
      const status = await fetchCaldavToken(spaceId, gruenderId, auth);
      if (cancelled) return;
      if (!status) {
        setCaldavToken(null);
        setCaldavState('unknown');
        return;
      }
      setCaldavToken(status.token);
      setCaldavState(status.active ? 'on' : 'off');
    })();
    return () => { cancelled = true; };
  }, [selectedSpace?.id, settingsOpen["caldav"], identity?.deviceId, caldavReloadTick]);

  /**
   * Bruecke fuer den Call-Sender-Key (6.24): synthetischer Channel
   * `call:<spaceId>`, eigener AES-GCM-256-Key pro Teilnehmer, Verteilung via
   * `distributeOwnSenderKey`.
   *
   * Anders als der Chat-Channel (dort haelt nur das Hauptgeraet den
   * Channel-Key) ist im Call jedes Geraet ein eigenstaendiger Mesh-Peer mit
   * eigener deviceId; Empfaenger entschluesseln Frames anhand des
   * Sender-Keys, den sie pro Sender-deviceId erhalten haben. Daher erzeugt
   * und verteilt JEDES Geraet (Haupt-, Zweit-, Drittgeraet) seinen eigenen
   * Call-Sender-Key — sonst fiele der Encrypt-Worker auf dem Zweit-/Drittgeraet
   * auf Klartext-Pass-Through zurueck (Aufgabe 49).
   *
   * 1221: Der Chat-Pfad macht es jetzt genauso. Das frühere `isMainDevice`-Tor
   * an den Sender-Key-Funktionen ist weg — der synthetische `call:<spaceId>`-
   * Channel war nur der Vorreiter.
   */
  const buildCallE2EE = useCallback((spaceId: string): SpaceCallE2EE | undefined => {
    if (!identity) return undefined;
    const callChannelId = `call:${spaceId}`;
    getOrCreateOwnSenderKey(callChannelId);

    const b64ToBytes = (b64: string): Uint8Array => {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    };
    return {
      loadOwnKey: async () => {
        const own = loadOwnSenderKey(callChannelId);
        return own ? b64ToBytes(own.keyBase64) : null;
      },
      loadPeerKey: async (peerId) => {
        const rec = loadReceivedSenderKey(peerId, callChannelId);
        return rec ? b64ToBytes(rec.keyBase64) : null;
      },
      distribute: async (peerIds) => {
        if (peerIds.length === 0) return;
        await distributeOwnSenderKey({
          myDeviceId: identity.deviceId,
          spaceId,
          channelId: callChannelId,
          memberIds: peerIds,
        });
      },
      rotateAndDistribute: async (remainingIds) => {
        await rotateAndDistributeOwnSenderKey({
          myDeviceId: identity.deviceId,
          spaceId,
          channelId: callChannelId,
          memberIds: remainingIds,
        });
      },
      subscribeKeyChanges: (handler) => subscribeSenderKeysChanged((changedChannelId) => handler(changedChannelId)),
    };
  }, [identity]);

  // 202g: Eigentums-Nachweis-Provider für die Call-WS-auth. Der Manager ruft ihn
  // pro Socket-Öffnung (auch beim Reconnect), damit der ±5-min-Zeitstempel frisch
  // ist. Signatur über `<id>auth<ts>` — identisch zum allgemeinen WS-auth-Pfad
  // (use-inbox-listener); der Server akzeptiert die ID dann als bewiesen und
  // lässt sie durch das Mitglieds-Gate.
  const buildCallAuthProvider = useCallback(() => {
    if (!identity) return undefined;
    return async () => {
      try {
        const ts = Date.now().toString();
        const signature = await signData(getSigningKey(identity), identity.deviceId + "auth" + ts);
        return { signature, timestamp: ts, publicKeyJwk: identity.publicKeyJwk };
      } catch {
        return null;
      }
    };
  }, [identity]);

  const handleJoinSpaceCall = useCallback(async (mediaType: CallMediaType) => {
    if (!selectedSpace || !identity || !callsAllowed) return;
    // 1097: In einem toten Haus wird nicht mehr telefoniert.
    if (isSpaceDead(selectedSpace.id)) return;
    const mgr = spaceCallManagerRef.current;
    if (!mgr || mgr.getState() !== "idle") return;
    // Kinderschutz-Gate: max-Teilnehmer client-seitig pruefen, damit der Join
    // gar nicht erst aufgemacht wird. Server gated zusaetzlich. Bei Nicht-Kind
    // ist maxCallParticipants Infinity und der Fetch entfaellt.
    if (Number.isFinite(maxCallParticipants)) {
      try {
        // 1273 Schritt D: Der Weg verlangt jetzt den Sitzungs-Nachweis und
        // antwortet nur, wer zum Haus gehört. Ohne diese Kopfzeile bekäme dieser
        // Aufruf IMMER ein 404 — die Kinderschutz-Vorschau wäre damit still tot,
        // und der Riegel am Beitritt müsste allein tragen (was er auch täte,
        // aber erst NACH dem Aufbau, also ohne den Hinweis am Bildschirm).
        const callInfoToken = getSessionToken();
        const res = await fetch(`/space-call/${encodeURIComponent(selectedSpace.id)}/info`,
          callInfoToken ? { headers: { 'x-session-token': callInfoToken } } : undefined);
        if (res.ok) {
          const info = await res.json() as { participantCount?: number };
          if (typeof info.participantCount === 'number' && info.participantCount >= maxCallParticipants) {
            setSpaceCallError(t("spaceCall.maxParticipantsReached"));
            return;
          }
        }
      } catch { /* Netz-Fehler: Server-Gate faengt es */ }
    }
    setSpaceCallError(null);
    setSpaceCallMediaType(mediaType);
    mgr.join(selectedSpace.id, identity.deviceId, mediaType, buildCallE2EE(selectedSpace.id), buildCallAuthProvider());
  }, [selectedSpace, identity, callsAllowed, maxCallParticipants, t, buildCallE2EE, buildCallAuthProvider]);

  const handleLeaveSpaceCall = useCallback(() => {
    spaceCallManagerRef.current?.leave();
  }, []);

  const getSpaceCallDisplayName = useCallback((deviceId: string) => {
    // 1101a: Die Geräte-ID (auch ihr Anfang) steht nirgends mehr in der
    // Oberfläche. Kennt der Roster den Teilnehmer nicht, greift dieselbe
    // Kaskade wie überall (Kontakt/Profil/Chat → AL-ID → Platzhalter).
    const member = selectedSpace?.members.find(m => memberHasDevice(m, deviceId));
    if (member) return memberDisplayName(member);
    return resolveMemberName(deviceId, identity?.deviceId ?? "");
  }, [selectedSpace, identity?.deviceId]);

  // 570a: Der Support-Chat ist aus dem Official-Raum in die Hilfe herausgelöst
  // (Hilfe → Support-Chat, SupportChatTab.tsx). Hier lebt keine Support-Logik mehr.

  // Scan invite
  const [scanInput, setScanInput] = useState("");
  const inviteScanContainerRef = useRef<HTMLDivElement>(null);
  const [inviteScanError, setInviteScanError] = useState("");
  // Die Absage zum GETIPPTEN Code. Eigener Zustand, weil sie einen eigenen Ort
  // hat: unter der Code-Zeile, nicht über dem Kamerabild (0.1.56). Vorher
  // teilten sich beide Wege eine Meldung — wer einen Code eintippte, bekam sie
  // über die Kamera gelegt, samt „Nochmal versuchen", das den Scanner startet.
  const [inviteTypedError, setInviteTypedError] = useState("");
  // Eine Einladung, mit der die App von außen geöffnet wurde (Link/QR), und die
  // nicht trägt. Dazu hat gerade niemand einen Knopf gedrückt — die Meldung
  // steht darum oben in der Liste und bleibt, bis sie gelesen ist.
  const [inviteLinkError, setInviteLinkError] = useState("");
  // Absagen im Meldungen-Tab. Sie hängen an EINER Meldung — darum die Nummer
  // dazu: die Zeile steht unter den Knöpfen genau dieser Meldung (0.1.56),
  // nicht irgendwo am Tab.
  const [moderationError, setModerationError] = useState<{ reportId: string; text: string } | null>(null);
  // Absagen in den beiden Sperr-Blättern — je unter deren Absende-Knopf.
  const [softBlockError, setSoftBlockError] = useState<string | null>(null);
  // Eine abgeschickte Meldung hinterlässt beim Melder NICHTS Sichtbares — sie
  // geht an die Moderatoren, nicht in seine Ansicht. Darum weicht das Formular
  // einer Bestätigung, die stehen bleibt (0.1.56, „Der Erfolg ist kein
  // Gegenstück"); vorher trug ein Toast sie sechs Sekunden lang.
  const [reportSent, setReportSent] = useState(false);
  const [permanentBanError, setPermanentBanError] = useState<string | null>(null);
  const [inviteJoined, setInviteJoined] = useState(false);

  // Deep-Link: direkt in einen Space + Tab navigieren (optional mit autoCall)
  useEffect(() => {
    if (!deepLink) return;
    // Spaces neu laden (könnte gerade per join_response hinzugefügt worden sein)
    const ordered = applyOrder(loadSpaces());
    setSpaces(ordered);
    const target = ordered.find(s => s.id === deepLink.spaceId);
    if (target) {
      setSelectedSpace(target);
      setView("detail");
      setActiveTab((deepLink.tab ?? "overview") as typeof activeTab);
      // Auto-Call starten (z.B. bei Promote von 1:1 → Gruppen-Call)
      // 1097: Auch der Auto-Anruf aus einem Deep-Link (z.B. 1:1 → Gruppen-Call)
      // greift in einem toten Haus nicht mehr.
      if (deepLink.autoCall && identity && !isSpaceDead(target.id)) {
        const mediaType = deepLink.autoCall;
        setTimeout(() => {
          const mgr = spaceCallManagerRef.current;
          if (mgr && mgr.getState() === "idle") {
            setSpaceCallMediaType(mediaType);
            mgr.join(target.id, identity.deviceId, mediaType, buildCallE2EE(target.id), buildCallAuthProvider());
          }
        }, 300);
      }
      // 1160b: Channel-Deep-Link aus dem Mini-Chat („Im Chat öffnen") oder
      // einer task_discussion_marker-Pille im Raum-Chat. chats-Tab aktivieren,
      // Channel-Open im Folge-Effekt anstoßen (wartet auf neuen Render mit
      // gesetztem selectedSpace + frischem connectToChannel-Callback).
      if (deepLink.channelId) {
        setActiveTab("chats");
        setPendingChannelOpenId(deepLink.channelId);
        if (deepLink.focusMessageId) {
          setSpaceChatHighlightId(deepLink.focusMessageId);
        }
      }
    }
    onDeepLinkConsumed?.();
  }, [deepLink]);

  // Stiller Heartbeat für öffentliche Spaces (alle 3 Tage, für Nutzer unsichtbar)
  //
  // Aufgabe 1421l: Er läuft jetzt für JEDES eigene öffentliche Haus, sobald die
  // App den Haus-Bildschirm zeigt — nicht mehr nur für das eine, das der
  // Gründer gerade geöffnet hat. Das war die Wurzel des Frist-Problems: die
  // 30 Tage maßen nicht, ob das Haus lebt, sondern ob ein bestimmter Mensch ein
  // bestimmtes Haus mit einem bestimmten Gerät AUFGEMACHT hat. Wer die App
  // benutzte, ohne dieses Haus anzutippen, verlor es trotzdem.
  //
  // `maybeHeartbeat` drosselt selbst auf 3 Tage je Haus, ein Durchlauf über
  // alle eigenen Häuser kostet also im Regelfall nichts.
  useEffect(() => {
    if (!identity) return;
    const meine = spaces.filter(
      (s) => (s.visibility ?? "private") === "public" && s.founderId === identity.deviceId,
    );
    for (const haus of meine) {
      maybeHeartbeat({
        space_id: haus.id,
        name: haus.name,
        beschreibung: haus.description,
        sprache: localStorage.getItem('aregoland_language') ?? 'de',
        tags: haus.tags ?? [],
        mitgliederzahl: haus.members.length,
        gruender_id: identity.deviceId,
        fsk: haus.fsk,
        join_identity: haus.joinIdentityRequirement ?? 'displayName',
      }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk }).catch(() => {
        // Kein Netz: der nächste Start versucht es wieder. Ein Fehler hier darf
        // den Haus-Bildschirm nicht mitreißen.
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity?.deviceId, spaces.length]);

  // Der frühere, an das GEÖFFNETE Haus gebundene Heartbeat — er bleibt für den
  // Nachzug von AL-H-ID und Stufen-Menge stehen (die braucht nur das Haus, das
  // gerade auf dem Schirm ist).
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if ((selectedSpace.visibility ?? "private") !== "public") return;
    if (selectedSpace.founderId !== identity.deviceId) return;
    maybeHeartbeat({
      space_id: selectedSpace.id,
      name: selectedSpace.name,
      beschreibung: selectedSpace.description,
      sprache: localStorage.getItem('aregoland_language') ?? 'de',
      tags: selectedSpace.tags ?? [],
      mitgliederzahl: selectedSpace.members.length,
      gruender_id: identity.deviceId,
      fsk: selectedSpace.fsk,
      // Aufgabe 415: Beitritts-Anforderung beim Heartbeat mit-aktualisieren.
      join_identity: selectedSpace.joinIdentityRequirement ?? 'displayName',
    }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk }).then(({ alId, fskLevels }) => {
      // Aufgabe 359: AL-H-ID lokal nachziehen, falls der Heartbeat eine lieferte
      // und sie noch nicht am Haus hängt (z.B. Häuser von vor dem Deploy).
      // 1140: dasselbe für die Stufen-Menge — der Server antwortet mit dem, was
      // er wirklich gespeichert hat, und das kann über der gemeldeten liegen.
      const levelsChanged = fskLevels && JSON.stringify(fskLevels) !== JSON.stringify(selectedSpace.fskLevels);
      if ((alId && alId !== selectedSpace.alId) || levelsChanged) {
        persistSpace({
          ...selectedSpace,
          ...(alId ? { alId } : {}),
          ...(levelsChanged && fskLevels ? { fskLevels, fsk: fskLevelsFloor(fskLevels) } : {}),
        });
      }
    });
  }, [selectedSpace?.id, selectedSpace?.visibility]);

  // Stiller FSK-Heartbeat fuer freigeschaltete Spaces (fsk<18), unabhaengig von
  // der Sichtbarkeit. Laeuft fuer JEDEN eigenen Space (auch private), sonst
  // verliert ein privater Familien-/Kinderraum nach der Server-Ablauffrist
  // still seine FSK-Freischaltung.
  //
  // 1140: Dieser Weg allein reichte nie — er hängt am LOKALEN Wert, und der war
  // für jedes Haus 18. Der Anker-Effekt weiter oben ist seither der eigentliche
  // Auslöser (er fragt den Server). Diese Stelle bleibt als zweiter Weg für das
  // geöffnete Haus stehen, falls der Anker-Aufruf gerade nicht durchkam;
  // `maybeFskHeartbeat` drosselt ohnehin auf 7 Tage, doppelt schadet nicht.
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if (selectedSpace.founderId !== identity.deviceId) return;
    if (selectedSpace.fsk < 18) {
      maybeFskHeartbeat(selectedSpace.id, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    }
  }, [selectedSpace?.id, selectedSpace?.fsk]);

  // Beitrittsanfragen für Gründer laden wenn Mitglieder-Tab geöffnet
  useEffect(() => {
    if (!selectedSpace || !identity) return;
    if (activeTab !== "members") return;
    if (selectedSpace.founderId !== identity.deviceId) return;
    // 366u: privateKeyJwk mitgeben, damit fetchJoinRequests die verschlüsselten
    // Anfrager-Namen (`enc:pw1:`) entsiegelt — der Gründer ist der Empfänger.
    fetchJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, identity.privateKeyJwk).then(setJoinRequests);
  }, [activeTab, selectedSpace?.id]);

  const loadDiscoverSpaces = useCallback(async () => {
    setDiscoverLoading(true);
    // Aufgabe 193d: effektive Obergrenze = min(Konto-FSK, gewählter Filter).
    // An den Server als Vorfilter, und nach dem Laden nochmal hart client-seitig
    // gegen die Konto-FSK gefiltert — das offene Listing ist keine Vertrauens-
    // grenze, der Client entscheidet endgültig, was ein Konto sehen darf.
    const effectiveMaxFsk = Math.min(discoverFsk, accountFsk);
    const results = await searchPublicSpaces({
      sprache: discoverLang || undefined,
      sort: discoverSort,
      tag: discoverTag ?? undefined,
      q: discoverSearch.trim() || undefined,
      maxFsk: effectiveMaxFsk,
    });
    // 1140: Schranke und Wunsch getrennt — die Schranke ist die eigene Stufe in
    // der Menge des Hauses, der Wunsch (`discoverFsk`) arbeitet weiter auf der
    // Untergrenze („zeig mir nur Häuser bis 6").
    setDiscoverSpaces(results.filter(ps => {
      const levels = normalizeFskLevels(ps.fsk_levels) ?? normalizeFskLevels(ps.fsk ?? 18) ?? [18];
      return fskLevelAllowed(levels, accountFsk) && fskLevelsFloor(levels) <= effectiveMaxFsk;
    }));
    setDiscoverLoading(false);
  }, [discoverSort, discoverLang, discoverSearch, discoverTag, discoverFsk, accountFsk]);

  useEffect(() => {
    if (view === "discover") {
      loadDiscoverSpaces();
      fetchPublicTags().then(setDiscoverTags);
    }
  }, [view, loadDiscoverSpaces]);

  // 1220: Beim Betreten der Suche den eigenen Anfrage-Stand nachlesen.
  //
  // Eine Zusage des Gründers wird genau einmal zugestellt und seit 379a nirgends
  // gepuffert; die Anfrage-Zeile ist beim Antworten schon weg. War dieses Gerät
  // in dem Moment offline, kommt sie NIE — die Marke blieb liegen und die Kachel
  // stand für immer auf „Angefragt", ohne Grund und ohne Ausweg (**P14**). Die
  // Suche ist der Ort, an dem dieses Warten sichtbar ist, also wird hier
  // nachgelesen: Der Server sagt nur, ob die Anfrage noch offen ist — genau das
  // steht danach an der Kachel.
  //
  // Sagt er nichts (kein Netz, Nachweis abgelehnt), bleibt alles wie es war: eine
  // abgerissene Verbindung erklärt keine wartende Anfrage für beendet.
  useEffect(() => {
    if (view !== "discover" || !identity) return;
    let cancelled = false;
    reconcilePendingRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk)
      .then(next => { if (!cancelled && next) setPendingRequests(next); })
      .catch(() => { /* nichts erfahren → Anzeige bleibt, wie sie ist */ });
    return () => { cancelled = true; };
  }, [view, identity?.deviceId]);

  const processInvitePayload = useCallback((encoded: string): boolean => {
    try {
      const json = new TextDecoder().decode(Uint8Array.from(atob(encoded.trim()), c => c.charCodeAt(0)));
      const payload = JSON.parse(json);
      if (payload.type !== "space-invite") return false;
      if (payload.exp && payload.exp < Date.now()) { setInviteScanError(t('spaces.inviteExpired')); return false; }
      // 1097: Eine Einladung in ein geschlossenes Haus führt nirgendwo mehr hin —
      // und legt es hier vor allem nicht neu an. Alte QR-Codes und Links
      // überleben das Schließen, dieser Riegel muss also hier stehen.
      if (isSpaceDead(payload.spaceId)) { setInviteScanError(t('spaces.deadTitle')); return false; }
      const existing = spaces.find(s => s.id === payload.spaceId);
      if (existing) {
        setSelectedSpace(existing);
        setView("detail");
        return true;
      }
      // 1129a: Der Einladungs-QR ist derselbe Weg wie der Kurzcode — sonst wäre
      // der Riegel mit einem weitergereichten Link umgangen, und genau dieser
      // offene Kontakt-Weg zu Fremden ist der Grund für die Stufen (Katalog
      // „Haus"). Dieser Alt-Pfad (base64-Nutzlast) legte das Haus bisher direkt
      // lokal an, ohne den Gründer zu fragen; für ein Konto unter FSK 12 läuft
      // er jetzt über dieselbe Beitrittsanfrage wie alles andere.
      //
      // Bewusst `setPendingJoin` statt `openJoinDialog`: der Dialog-Öffner steht
      // weiter unten in der Datei und wäre hier nur über die Schließung
      // erreichbar — die zwei Setzer sind dasselbe, ohne die Reihenfolge-Falle.
      if (joinGate !== 'free') {
        // Ohne Gründer-ID gibt es niemanden, an den eine Anfrage gehen könnte —
        // dann endet der Weg hier, statt das Haus doch lokal anzulegen.
        if (!payload.founderId) {
          setInviteScanError(t(joinGate === 'blocked' ? spaceJoinBlockedKey() : 'spaces.joinGuardianNeeded'));
          return true;
        }
        setJoinFullNameInput("");
        setPendingJoin({
          spaceId: payload.spaceId,
          spaceName: payload.spaceName ?? "Haus",
          founderId: payload.founderId,
          requirement: 'displayName',
        });
        return true;
      }
      const tmpl = getTemplate(payload.template ?? "custom");
      const initialMembers: SpaceMember[] = [];
      // Gründer als Mitglied hinzufügen (falls im Payload)
      if (payload.founderId && payload.founderName) {
        initialMembers.push({
          deviceId: payload.founderId,
          displayName: payload.founderName,
          role: "founder",
          joinedAt: new Date().toISOString(),
        });
      }
      // Eigenes Mitglied — 1171a: Beitritt setzt immer `guest`, der Gründer
      // weist im Mitglieder-Tab eine Rolle zu. `payload.role` (Bestand) wird
      // bewusst ignoriert, um Auto-Eskalation zu verhindern.
      if (identity) {
        initialMembers.push({
          deviceId: identity.deviceId,
          displayName: identity.displayName,
          role: "guest",
          joinedAt: new Date().toISOString(),
        });
      }
      const newSpace: Space = {
        id: payload.spaceId,
        name: payload.spaceName,
        description: payload.spaceDesc ?? "",
        template: payload.template ?? "custom",
        color: tmpl.gradient,
        founderId: payload.founderId ?? "",
        members: initialMembers,
        posts: [],
        channels: [],
        rooms: [],
        customRoles: [],
        tags: [],
        createdAt: new Date().toISOString(),
        visibility: "private",
        // 1258d: Beitritt via Einladung — FSK auf 18 (safe default), bis der
        // Sync vom Gründer den tatsächlichen Wert nachreicht.
        fsk: 18,
        // Aufgabe 1170a: Beitritt via Einladung — Features kommen via Sync vom
        // Gründer. Bis dahin alles an (keine Regression beim Joiner).
        features: { ...ALL_FEATURES_ON },
      };
      const updated = [...spaces, newSpace];
      // 1445: Erst ablegen, dann behaupten. Liegt das Haus nicht, ist der
      // Beitritt nicht geschehen — sonst stünde „beigetreten" für etwas, das
      // nach dem nächsten Start weg ist (**P16**).
      if (!saveSpaces(updated)) {
        setInviteScanError(t('spaces.inviteJoinFailed'));
        return false;
      }
      setSpaces(updated);
      setSelectedSpace(newSpace);
      setView("detail");
      setActiveTab("overview");
      setInviteJoined(true);
      return true;
    } catch { return false; }
  }, [spaces, identity, joinGate, t]);

  // Aufgabe 415: Beitritts-Bestätigung öffnen. Zeigt dem Anfragenden die
  // Anforderung des Hauses (none/displayName/fullName), bevor er beitritt. Erst
  // im Dialog wird die Anfrage tatsächlich gesendet (submitPendingJoin).
  const openJoinDialog = useCallback((info: {
    spaceId: string; spaceName: string; founderId: string; requirement?: JoinIdentityRequirement;
  }) => {
    setJoinFullNameInput("");
    setPendingJoin({
      spaceId: info.spaceId,
      spaceName: info.spaceName,
      founderId: info.founderId,
      requirement: info.requirement ?? 'displayName',
    });
  }, []);

  // Aufgabe 415: Bestätigte Beitrittsanfrage senden. Je nach Anforderung reist
  // gar kein Name ('none'), der Anzeigename ('displayName') oder der selbst
  // eingetippte volle Name ('fullName') verschlüsselt mit. Der Prüfgrad ist heute
  // immer 'self' (selbst angegeben) — der EUDI-geprüfte Pfad dockt später daran an.
  const submitPendingJoin = useCallback(async () => {
    if (!pendingJoin || !identity) return;
    const { spaceId, spaceName, founderId, requirement } = pendingJoin;
    let user_name = "";
    let name_kind: 'none' | 'displayName' | 'fullName' = 'displayName';
    if (requirement === 'none') {
      name_kind = 'none';
    } else if (requirement === 'fullName') {
      const full = joinFullNameInput.trim();
      if (!full) return; // Knopf ist ohnehin deaktiviert
      user_name = full;
      name_kind = 'fullName';
    } else {
      user_name = identity.displayName;
      name_kind = 'displayName';
    }
    setJoinSubmitting(true);
    setJoinError(null);
    // 1129a (Aras 1104t): Unter FSK 12 stellt das Kind die Anfrage nicht selbst —
    // der Server weist sie ab. Aus demselben Knopf wird eine Bitte an die
    // Verwalter; erst nach signierter Zustimmung entsteht die Beitrittsanfrage
    // (`/child-settings/approve-space-join`). Gleiche Bauform wie beim
    // Kalender-Abo-Wunsch (154q).
    //
    // Der Namens-/Kennungs-Blob wird HIER gebaut (nur dieses Gerät hat Name und
    // AL-ID) und reist verschlossen über den Verwalter zum Gründer.
    if (joinGate !== 'free') {
      setJoinSubmitting(false);
      if (joinGate === 'blocked') {
        // Ohne Verwalter gibt es niemanden, der zustimmen könnte. Kein „warte
        // auf jemanden", der nicht existiert.
        //
        // Die Absage bleibt im offenen Dialog stehen (0.1.56). Vorher schloss er
        // sich und ein Warn-Toast trug den Grund sechs Sekunden lang davon — wer
        // ihn verpasste, sah nur einen Knopf, bei dem nichts passiert.
        setJoinError(t(spaceJoinBlockedKey()));
        return;
      }
      const sealed = await buildJoinSealed({
        user_name, gruender_id: founderId, name_kind, name_verification: 'self',
      });
      requestSpaceJoinApproval({ spaceId, spaceName, gruenderId: founderId, sealed });
      addSpaceJoinWish(spaceId);
      // Kein Erfolgs-Toast: die Zeile des Hauses trägt ab jetzt „Warte auf
      // Verwalter" (`joinWishes`, das Speichern feuert sein Ereignis selbst) —
      // dieser geänderte Zustand IST die Rückmeldung, und er bleibt stehen.
      setPendingJoin(null);
      setJoinFullNameInput("");
      return;
    }
    // 1157: Eigentümer-Nachweis mitgeben — sonst weist der Server die Anfrage
    // als 401 ab (gleiche Bauart wie beim Antworten, 185e).
    const versuch = await sendJoinRequest({
      user_id: identity.deviceId,
      user_name,
      space_id: spaceId,
      gruender_id: founderId,
      name_kind,
      name_verification: 'self',
    }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    setJoinSubmitting(false);
    if (versuch.ok) {
      savePendingRequest({ space_id: spaceId, space_name: spaceName, gruender_id: founderId, sent_at: new Date().toISOString() });
      setPendingRequests(loadPendingRequests());
      setJoinRequestSent(prev => new Set([...prev, spaceId]));
      // 873i: Den Gründer auch bei geschlossener App wecken — eine Beitrittsanfrage
      // blieb sonst liegen, bis er zufällig online kam. (Nur der Gründer ist hier
      // bekannt; weitere Moderatoren erfahren es über den Haus-Abgleich.)
      // 880: Ohne Mitglieder-Liste — als Nicht-Mitglied kennen wir die Weck-Wünsche
      // des Hauses nicht; der Gründer zählt damit als Standard und wird für dieses
      // wichtige Ereignis geweckt.
      wakeSpaceMembers(identity, { id: spaceId }, { important: [founderId] });
      // Kein Erfolgs-Toast: die Zeile des Hauses trägt jetzt die Anfrage-Marke
      // („Anfrage läuft", aus `joinRequestSent`/`pendingRequests`).
      setPendingJoin(null);
      setJoinFullNameInput("");
    } else {
      // Jeder Grund bekommt seinen eigenen Satz, und jeder sagt, wer ihn
      // auflösen kann (**P14**). Vorher stand hier für ALLE Fälle „konnte nicht
      // gesendet werden. Bitte versuche es erneut" — ein Rat, der bei einem
      // geschlossenen Haus, einer Ablehnung und einem Ausfall bei uns gleich
      // dreimal ins Leere läuft.
      setJoinError(
        versuch.reason === 'space_closed' ? t('spaces.joinFailedClosed') :
        versuch.reason === 'no_guardian' ? t(spaceJoinBlockedKey()) :
        versuch.reason === 'needs_guardian' ? t('spaces.joinFailedNeedsGuardian') :
        versuch.reason === 'declined' ? t('spaces.joinFailedDeclined') :
        versuch.reason === 'identity' ? t('spaces.joinFailedIdentity') :
        versuch.reason === 'offline' ? t('spaces.joinFailedOffline') :
        t('spaces.joinFailedServer', { code: versuch.code ?? '' })
      );
    }
  }, [pendingJoin, identity, joinFullNameInput, t, joinGate]);

  /**
   * 1515: Das Kind nimmt seine eigene Bitte an die Verwalter zurück. Danach
   * steht wieder „Beitreten" da — es kann dasselbe Haus also erneut fragen oder
   * es einfach liegen lassen.
   *
   * Kein Toast und keine Erfolgs-Meldung: die Kachel selbst ändert sich, und
   * DAS ist die Rückmeldung (gleiche Bauform wie beim Stellen der Bitte). Neu
   * eingelesen wird über `SPACE_JOIN_WISH_EVENT`, das das Ablegen selbst feuert.
   *
   * Nimmt der Speicher es nicht an, steht der Grund an derselben Kachel: die
   * Bitte liegt dann WEITER bei den Verwaltern, und ein „ist zurückgezogen",
   * das nur auf dem Schirm steht, wäre nach dem nächsten Start wieder weg
   * (**P16**).
   */
  const withdrawJoinWish = useCallback((spaceId: string) => {
    setDiscoverError(null);
    if (!withdrawSpaceJoinWish(spaceId)) {
      setDiscoverError({ spaceId, text: t('spaces.joinWishWithdrawFailed') });
    }
  }, [t]);

  // Registry-basierte Einladung einlösen (Kurzcode → Server-Lookup)
  const redeemInviteCode = useCallback(async (code: string): Promise<boolean> => {
    const clean = code.trim().toUpperCase();
    // 1133i: Neben dem Kurzcode kommt jetzt auch der Vor-Ort-Token eines
    // Kinder-Hauses hier an (`QR` + 26 Zeichen). Die alte Längen-Schranke 4–8
    // hätte ihn stumm verworfen — der Beitritt wäre am Base64-Weg gelandet und
    // von dort ins Leere gelaufen.
    const isQrToken = clean.length === QR_INVITE_TOKEN_LENGTH + 2 && clean.startsWith('QR');
    if (!isQrToken && (clean.length < 4 || clean.length > 8)) return false;
    try {
      const res = await fetch(`/invite/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        if (res.status === 404) setInviteScanError(t('spaces.inviteCodeInvalid'));
        return false;
      }
      const data = await res.json();
      // 366u: Haus-Name + Gründer-Name aus dem mit dem Code abgeleiteten Schlüssel
      // entsiegeln (`enc:sc1:`). Alt-Codes ohne `sealed` tragen die Namen weiter
      // im Klartext (`data.spaceName`/`data.founderName`).
      if (typeof data.sealed === 'string' && data.sealed) {
        try {
          const parsed = JSON.parse(await decryptStringWithCode(clean, data.sealed)) as { spaceName?: unknown; founderName?: unknown };
          if (typeof parsed.spaceName === 'string' && parsed.spaceName) data.spaceName = parsed.spaceName;
          if (typeof parsed.founderName === 'string' && parsed.founderName) data.founderName = parsed.founderName;
        } catch { /* Blob unlesbar (abweichender Code) → Klartext-Werte behalten */ }
      }
      // 1097: Kurzcode in ein geschlossenes Haus — wie beim QR-Beitritt: kein
      // Beitritt, kein Neuanlegen. Der Code kann das Schließen überlebt haben.
      if (isSpaceDead(data.spaceId)) { setInviteScanError(t('spaces.deadTitle')); return false; }
      // Bereits Mitglied?
      const existing = spaces.find(s => s.id === data.spaceId);
      if (existing) {
        // Kein Toast: die App springt ins Haus, und dort zu stehen sagt
        // deutlicher als ein Satz, dass man längst Mitglied ist.
        setSelectedSpace(existing);
        setView("detail");
        return true;
      }
      // Aufgabe 415: Statt sofort zu senden, erst die Beitritts-Bestätigung
      // öffnen — der Anfragende sieht die Anforderung des Hauses (aus dem Kurzcode
      // mitgereicht) und willigt bewusst ein. Der eigentliche Versand läuft in
      // submitPendingJoin.
      if (identity && data.founderId) {
        openJoinDialog({
          spaceId: data.spaceId,
          spaceName: data.spaceName ?? "Haus",
          founderId: data.founderId,
          requirement: data.joinIdentity as JoinIdentityRequirement | undefined,
        });
        return true;
      }
      // 1129a: Ohne Gründer-ID führt der Kurzcode nur noch ins lokale Anlegen —
      // für ein Konto unter FSK 12 gibt es dort niemanden, der zustimmen könnte,
      // also endet der Weg hier statt an einer Beitrittsanfrage ins Leere.
      if (joinGate !== 'free') {
        setInviteScanError(t(joinGate === 'blocked' ? spaceJoinBlockedKey() : 'spaces.joinGuardianNeeded'));
        return true;
      }
      // Fallback: Space direkt lokal erstellen (wie bisher)
      const tmpl = getTemplate((data.template ?? "custom") as SpaceTemplate);
      const initialMembers: SpaceMember[] = [];
      if (data.founderId && data.founderName) {
        initialMembers.push({ deviceId: data.founderId, displayName: data.founderName, role: "founder", joinedAt: new Date().toISOString() });
      }
      if (identity) {
        // 1171a: Kurzcode-Fallback — Beitritt erzwingt `guest`, Gründer
        // promotet später bewusst.
        initialMembers.push({ deviceId: identity.deviceId, displayName: identity.displayName, role: "guest" as SpaceRole, joinedAt: new Date().toISOString() });
      }
      const newSpace: Space = {
        id: data.spaceId, name: data.spaceName ?? "Haus", description: "", template: (data.template ?? "custom") as SpaceTemplate,
        color: tmpl.gradient, founderId: data.founderId ?? "",
        members: initialMembers, posts: [], channels: [], rooms: [], customRoles: [], tags: [],
        createdAt: new Date().toISOString(), visibility: "private",
        // 1258d: Kurzcode-Beitritt — FSK auf 18 (safe default) bis Sync den
        // tatsächlichen Wert nachreicht.
        fsk: 18,
        // Aufgabe 1170a: Wie beim QR-Beitritt — Features kommen via Sync.
        features: { ...ALL_FEATURES_ON },
      };
      const updated = [...spaces, newSpace];
      setSpaces(updated); saveSpaces(updated);
      setSelectedSpace(newSpace); setView("detail"); setActiveTab("overview"); setInviteJoined(true);
      return true;
    } catch { return false; }
  }, [spaces, identity, t, openJoinDialog, joinGate]);

  // 328d: Gemeinsame Beitritts-Hilfe — erst Registry-Kurzcode, dann Base64-
  // Payload. Genutzt vom Code-Eingabefeld, vom Kamera-Scanner UND von einer
  // Einladung, die von außen reinkommt (Web-Link / allgemeiner QR-Scanner),
  // damit der Beitritt überall identisch (und identisch kindgeschützt) läuft.
  const joinFromCode = useCallback(async (rawCode: string): Promise<boolean> => {
    // 599i: gestempelten Haus-Code (`AG1s:…`) abtragen — der Rumpf ist der Kurzcode
    // (neu) oder ein base64-Payload (alt). Bestands-/getippte Codes sind bar.
    const stamped = parseAregoCode(rawCode.trim());
    const code = stamped?.type === "space" ? stamped.body : rawCode;
    if (!code.trim()) return false;
    // Harte Mauer (441i): ein unbestätigtes Konto tritt keinem Haus bei. Meldung
    // setzen und als „erledigt" (true) zurückgeben, damit der Aufrufer nicht die
    // generische „Code ungültig"-Meldung drüberschreibt.
    if (isAccountUnverified()) {
      setInviteScanError(t('verifyWall.socialBlockedHint'));
      return true;
    }
    // 1129a: Ohne Verwalter kommt ein Konto unter FSK 12 nirgends rein — dann
    // gar nicht erst den Code einlösen und den Gründer behelligen. Wie oben als
    // „erledigt" (true) zurück, damit der Aufrufer nicht die generische „Code
    // ungültig"-Meldung drüberschreibt.
    if (joinGate === 'blocked') {
      setInviteScanError(t(spaceJoinBlockedKey()));
      return true;
    }
    const redeemed = await redeemInviteCode(code);
    if (redeemed) return true;
    return processInvitePayload(code);
  }, [redeemInviteCode, processInvitePayload, t, joinGate]);

  const handleScanInvite = async () => {
    if (!scanInput.trim()) return;
    setInviteTypedError("");
    // Die Kamera-Meldung gehört nicht zum Tippen — sonst stünde die Absage des
    // vorigen Scans noch über dem Bild, während der getippte Code läuft.
    setInviteScanError("");
    if (!(await joinFromCode(scanInput))) {
      setInviteTypedError(t('spaces.inviteCodeInvalid'));
    }
  };

  // 328d: Von außen gereichte Einladung (Web-Link `?invite=` oder allgemeiner
  // QR-Scanner) einmalig einlösen. Bei Erfolg wechselt joinFromCode selbst die
  // Ansicht (Detail/Liste + Toast); bei Misserfolg eine kurze Meldung.
  useEffect(() => {
    if (!initialInvite) return;
    let cancelled = false;
    (async () => {
      const ok = await joinFromCode(initialInvite);
      if (!cancelled && !ok) setInviteLinkError(t('spaces.inviteCodeInvalid'));
      if (!cancelled) onInviteConsumed?.();
    })();
    return () => { cancelled = true; };
  }, [initialInvite]);

  // 1349g: Kamera-Leben und Erkennung kommen aus dem gemeinsamen Scanner. Diese
  // Stelle erwartet eine HAUS-Einladung und darf sie darum sofort einlösen — der
  // Zusammenhang ist bekannt (Haus → Beitreten), Nachfragen wäre Umstand ohne
  // Gewinn. Alles andere wird jetzt BENANNT statt als „Code ungültig" abgetan:
  // ein gescannter Kontakt-Code war nie ungültig, er gehörte nur woanders hin.
  const {
    scanning: inviteScanning, cameraError: inviteCameraError, other: inviteScannedOther,
    start: startInviteScanner, stop: stopInviteScanner, restart: rescanInvite,
  } = useCodeScanner({
    regionId: 'invite-scan-region',
    expect: 'space-invite',
    // Über joinFromCode, damit die harte Mauer (441i) und das Verwalter-Tor
    // (1129a) auch beim Kamera-Scan greifen.
    onMatch: (r) => {
      if (r.type !== 'space-invite') return;
      void (async () => {
        if (!(await joinFromCode(r.raw))) setInviteScanError(t('spaces.inviteCodeInvalid'));
      })();
    },
    noCameraText: t('spaces.scanNoCamera'),
  });

  // Scanner starten/stoppen wenn View wechselt
  useEffect(() => {
    if (view === "scanInvite") {
      setScanInput("");
      setInviteScanError("");
      setInviteJoined(false);
      startInviteScanner();
    }
    return () => { if (view === "scanInvite") stopInviteScanner(); };
  }, [view]);

  // Aufgabe 1173a: Heartbeat des Gründers + Auto-Succession-Tick.
  // — Heartbeat: für jeden Space, in dem ich Gründer bin, setze founderLastSeen
  //   auf jetzt und broadcaste via Sync (updateSpace inkrementiert versionMeta).
  // — Auto-Succession: für jeden Space, wo ich NICHT Gründer bin, prüfe ob der
  //   Gründer-Heartbeat über `inactivitySuccessionDays` alt ist. Wenn ja,
  //   übernimmt der erste verbleibende Admin in `heirOrder`. Wer nicht mehr
  //   Admin ist, fällt komplett raus. 203d: Ein vorrangiger Erbe, der zwar noch
  //   Admin, aber selbst verschwunden ist, wird gestaffelt übersprungen — Erbe
  //   an Position N darf erst N * SUCCESSION_HEIR_STAGGER_DAYS nach Ablauf der
  //   Gründer-Frist übernehmen, deterministisch an die Position gekoppelt.
  // Läuft beim Mount + alle 5 Minuten. Beim Auto-Übernehmen wird ein Toast
  // angezeigt; die Browser-Notification feuert auf der Empfänger-Seite im
  // space_sync-Handler von use-inbox-listener.ts (1173a).
  useEffect(() => {
    if (!identity) return;
    const myId = identity.deviceId;
    // 203b/BEFUND A: Beim App-Start ist der lokale `founderLastSeen` evtl. veraltet,
    // weil die frische Synchronisierung (WS/Inbox) erst NACH dem Mount eintrifft.
    // Würde die Auto-Übernahme schon beim Mount-Tick greifen, könnte ein lange
    // offline gewesener Erbe den noch aktiven Gründer fälschlich absetzen (die
    // Übernahme zählt versionMeta hoch und gewinnt per LWW). Darum erst eine
    // Sync-Runde abwarten: bis zu dieser Schwelle nach Mount wird der Heartbeat
    // für eigene Spaces weiter gepflegt, aber keine fremde Übernahme ausgelöst.
    const SUCCESSION_STARTUP_GRACE_MS = 2 * 60 * 1000;
    const mountedAt = Date.now();
    const tick = () => {
      const HEARTBEAT_REFRESH_MS = 6 * 60 * 60 * 1000; // Heartbeat-Refresh nur, wenn >6h alt — vermeidet Sync-Spam.
      const now = Date.now();
      const current = (() => { try { return JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]") as Space[]; } catch { return []; } })();
      let mutated = false;
      const next: Space[] = current.map(space => {
        if (space.founderId === myId) {
          const lastTs = space.founderLastSeen ? new Date(space.founderLastSeen).getTime() : 0;
          // 863: In der Startup-Schonfrist den Heartbeat NICHT auffrischen. Kam ein
          // Gründer nach langer Inaktivität zurück (ein Erbe hat inzwischen legitim
          // übernommen), würde er sich sonst sofort wieder „aktiv" stempeln und den
          // eingehenden Nachfolge-Sync per Re-Derivation (`resolveIncomingFounderId`,
          // gegen den lokalen `founderLastSeen`) ablehnen → gespaltenes Haus. Solange
          // sein alter Stempel steht, erkennt die Re-Derivation ihn noch als „zu
          // lange weg" und der Zurückgekehrte übernimmt den neuen Gründer. Spiegelt
          // die Erben-Schonfrist unten (203b). Nur eine Verzögerung der ersten
          // Auffrischung um <=2 min — der Heartbeat läuft ohnehin im 6h-Takt.
          if (now - mountedAt >= SUCCESSION_STARTUP_GRACE_MS && now - lastTs >= HEARTBEAT_REFRESH_MS) {
            mutated = true;
            return { ...space, founderLastSeen: new Date(now).toISOString() };
          }
          return space;
        }
        // Auto-Succession-Prüfung — erst nach der Start-Schonfrist (203b/BEFUND A),
        // damit die frische Synchronisierung vor einer möglichen Übernahme da ist.
        if (now - mountedAt < SUCCESSION_STARTUP_GRACE_MS) return space;
        // Steht das Haus auf „auflösen", gibt es keine Nachfolge — auch nicht
        // hier auf den Geräten. Sonst wäre die Wahl des Gründers wirkungslos:
        // das Haus würde weitergegeben, statt mit ihm zu verschwinden.
        if (normalizeFounderGoneAction(space.founderGoneAction) === "dissolve") return space;
        const days = space.inactivitySuccessionDays ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS;
        const heirOrder = space.heirOrder ?? [];
        if (!space.founderLastSeen) return space;
        const ageMs = now - new Date(space.founderLastSeen).getTime();
        const DAY_MS = 24 * 60 * 60 * 1000;
        if (ageMs < days * DAY_MS) return space;
        // 203d: Gestaffeltes Nachrücken. Nur Admin-Erben kommen in Frage; ihre
        // Reihenfolge ist die in heirOrder. Position 0 darf sofort übernehmen,
        // sobald die Gründer-Frist gerissen ist; Position N wartet zusätzlich
        // N * SUCCESSION_HEIR_STAGGER_DAYS. So wird ein verschwundener (aber noch
        // als Admin eingetragener) vorrangiger Erbe nach seiner Staffel-Frist
        // automatisch übersprungen, ohne dass er ein eigenes Lebenszeichen
        // funken muss. Die Frist ist deterministisch an die Position gekoppelt
        // (bei allen Clients identisch berechnet) → nie zwei gleichzeitige
        // Übernahmen, kein gespaltenes Haus. Übernimmt ein vorrangiger Erbe,
        // setzt das founderLastSeen frisch und alle nachrangigen sehen wieder
        // einen aktiven Gründer.
        // Erbenliste und Staffel kommen aus der gemeinsamen Ableitung in
        // `space-heirs.ts` — dieselbe, die die Empfänger-Prüfung beim Sync
        // benutzt (`isLegitimateSuccessionA`) und die Erben-Übergabe. Hier
        // NICHTS nachbauen: liefen die Stellen auseinander, verwürfen die
        // Empfänger eine legitime Übernahme und das Haus zerfiele in zwei Stände.
        const myIndex = heirStaggerIndex({
          members: space.members, heirOrder, founderId: space.founderId, candidateId: myId,
          mode: normalizeHeirMode(space.heirEligibility),
        });
        if (!isHeirDueAt({
          staggerIndex: myIndex, founderSilentMs: ageMs,
          inactivityDays: days, staggerDays: SUCCESSION_HEIR_STAGGER_DAYS,
        })) return space;
        // Ich übernehme.
        const oldFounderId = space.founderId;
        mutated = true;
        // 873i: folgt Master + Kategorie „Haus & Räume" + pro-Haus-Modus.
        const succD = spaceEventAllowed(space.id, 'important')
          ? decideNotif('spaces', { chatId: space.id })
          : null;
        // Der In-App-Hinweis hängt an `enabled` (Master + Kategorie), NICHT an der
        // Ruhezeit: „ich bin jetzt Gründer dieses Hauses" ist eine Rollen-Änderung,
        // die man nicht verpassen darf — eine Ruhezeit soll sie nicht verschlucken.
        // Wer Haus-Benachrichtigungen ganz abschaltet, bekommt aber auch das nicht.
        if (succD?.enabled) {
          // Ereignis von woanders (der alte Gründer ist weg, die Nachfolge hat
          // gegriffen) — das darf ein Toast sein. Aber nur, wenn er an seine
          // Stelle führt (0.1.20): Antippen öffnet das Haus, um das es geht.
          showAppToast({
            text: t('spaces.successionAutoTakeover', { name: space.name }),
            type: 'info',
            onClick: () => { setSelectedSpace(space); setActiveTab('overview'); setView('detail'); },
          });
        }
        try {
          if (succD?.show) {
            postAppNotification(space.name || 'Aregoland', {
              body: i18n.t('spaces.successionAutoTakeover', { name: space.name }) as string,
              tag: `space-succession-${space.id}`,
              silent: !succD.sound,
            }, targetForSpace(space.id));
          }
        } catch { /* ignore */ }
        return {
          ...space,
          founderId: myId,
          founderLastSeen: new Date(now).toISOString(),
          // `updatedAt` = LWW-Anker des Roster-Merges — beide Rollen-Wechsel stempeln.
          members: applyFounderHandover(space.members ?? [], {
            newFounderId: myId, oldFounderId, stamp: new Date(now).toISOString(),
          }),
        };
      });
      // Server-Anker nachziehen: Der Server führt den Gründer in eigenen Zeilen
      // (Verzeichnis-Eintrag + Abo-Zeile) und erfährt von einem Wechsel auf den
      // Geräten sonst nie. Läuft für JEDES Haus, in dem ich Gründer bin — nicht
      // nur für eine gerade erfolgte Übernahme: der Server gibt den Anker erst
      // frei, wenn der alte Gründer die Stille-Schwelle gerissen hat, und ein
      // vor dieser Änderung übernommenes Haus hätte sonst nie eine Gelegenheit.
      // `maybeClaimFounderAnchor` klopft höchstens einmal am Tag an und hört
      // nach dem ersten Erfolg ganz auf (bei passendem Anker also genau einmal).
      // Der try/catch ist Absicht: `getSigningKey` wirft bei einer unvollständigen
      // Identität. Das darf den Takt NICHT abbrechen — sonst risse ein Anker-
      // Nachzug den Gründer-Heartbeat und die Nachfolge gleich mit.
      try {
        const anchorAuth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
        for (const sp of next) {
          if (sp.founderId !== myId) continue;
          maybeClaimFounderAnchor(sp.id, myId, anchorAuth).catch(() => {});
          // Die Einstellung „was passiert, wenn ich weg bin" muss der Server
          // kennen — er entscheidet danach im Moment der Konto-Löschung. Der
          // Abgleich läuft hier mit, damit auch ein fehlgeschlagener Aufruf aus
          // der Oberfläche nachgeholt wird; gespiegelt wird nur bei Abweichung.
          maybeMirrorFounderGoneAction(
            sp.id, myId, normalizeFounderGoneAction(sp.founderGoneAction), anchorAuth,
          ).catch(() => {});
        }
      } catch { /* ohne Signier-Schlüssel kein Anker-Nachzug — der Takt läuft weiter */ }
      if (!mutated) return;
      saveSpaces(next);
      setSpaces(next);
      // Sync-Broadcast für jeden mutierten Space anstoßen.
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== current[i]) {
          const sp = next[i];
          const newMeta = SpaceVersionStore.increment(sp.id, myId, sp.members.find(m => memberHasDevice(m, myId))?.role ?? "guest");
          if (metaWsRef.current?.readyState === WebSocket.OPEN) {
            try { metaWsRef.current.send(JSON.stringify({ type: "space-version-probe", spaceId: sp.id, ...newMeta, responderId: myId })); } catch { /* ignore */ }
          }
          for (const m of sp.members) {
            if (m.deviceId !== myId) {
              void sendSpaceSyncTo(m.deviceId, sp);
            }
          }
        }
      }
    };
    tick();
    const handle = setInterval(tick, 5 * 60 * 1000);
    return () => clearInterval(handle);
  }, [identity, t]);

  // 863: Bestands-Migration (nur Gründer). Für jedes ELEVIERTE Mitglied (nicht
  // guest, nicht der Gründer) OHNE gültigen Rollen-Grant einen touch-frei
  // signieren und lokal anheften — sonst würde ein neues/re-syncendes Gerät die
  // vor 863 vergebenen Rollen mangels Nachweis grandfathern bzw. auf guest kappen.
  // Touch-frei (`allowTouch:false`): passiert NUR, wenn schon ein Konto-Zertifikat
  // existiert (kein Überraschungs-Fingerabdruck beim bloßen Öffnen) — sonst holt
  // der erste interaktive Rollen-Wechsel den Beglaubigungs-Touch nach. Idempotent
  // (Mitglieder mit Grant fallen raus → der spaces-Effekt läuft nicht endlos). Die
  // Grants reisen mit dem nächsten Sync/Sync-Request zu den Mitgliedern.
  const backfillRoleGrants = async (spaceId: string) => {
    if (!identity) return;
    const sp = loadSpaces().find(s => s.id === spaceId);
    if (!sp || sp.founderId !== identity.deviceId) return;
    const missing = (sp.members ?? []).filter(m =>
      m.deviceId !== sp.founderId && !m.roleGrant &&
      memberRoleList(m).some(r => r !== "guest" && r !== "founder"),
    );
    if (missing.length === 0) return;
    const grants = new Map<string, NonNullable<Awaited<ReturnType<typeof createRoleGrant>>>>();
    for (const m of missing) {
      const grant = await createRoleGrant({ spaceId: sp.id, targetDeviceId: m.deviceId, roles: memberRoleList(m), allowTouch: false });
      if (grant) grants.set(m.deviceId, grant);
    }
    if (grants.size === 0) return; // kein Zertifikat → beim ersten interaktiven Wechsel
    // Frisch re-lesen (der Stand kann sich seit dem Signieren geändert haben) und
    // nur die fehlenden Grants anheften — ohne Versions-Bump/Sync-Churn.
    const after = loadSpaces();
    const idx = after.findIndex(s => s.id === spaceId);
    if (idx < 0 || after[idx].founderId !== identity.deviceId) return;
    after[idx] = { ...after[idx], members: after[idx].members.map(m =>
      (grants.has(m.deviceId) && !m.roleGrant) ? { ...m, roleGrant: grants.get(m.deviceId) } : m) };
    saveSpaces(after);
    setSpaces(after);
  };

  // 863f: Rollen-VOLLMACHTEN pflegen (nur Gründer) — die unsichtbare Mechanik
  // hinter dem bestehenden Recht „Rollen verwalten" (Aras 863e, Weg b). Kein
  // neuer Knopf: wer das Recht trägt, bekommt automatisch eine Vollmacht; wer es
  // verliert, bekommt automatisch einen Widerruf; laufende werden vor Ablauf
  // erneuert. Touch-frei (`allowTouch:false`) — passiert also nur, wenn schon ein
  // Konto-Zertifikat da ist; sonst holt der erste interaktive Rollen-Wechsel den
  // Beglaubigungs-Touch nach und der nächste Lauf zieht die Vollmachten nach.
  // Idempotent: `planDelegationChanges` liefert nach getaner Arbeit leere Listen,
  // der spaces-Effekt läuft also nicht endlos.
  //
  // Wiederhol-Bremse: der spaces-Effekt feuert bei JEDER Haus-Änderung (Sync,
  // Chat, lokale Edits), das Prüfen der Vollmachten kostet aber Krypto (je
  // Vollmacht die volle Konto-Schlüssel-Kette). Solange sich weder die Vollmacht-
  // Liste noch der Kreis der Berechtigten geändert hat, ist das Ergebnis
  // zwangsläufig dasselbe — dann wird der Lauf übersprungen. Die Bremse
  // entscheidet NICHTS inhaltlich (sie überspringt nur identische Eingaben), ein
  // manipulierter Sync kann über sie also nichts erschleichen; er ändert die
  // Signatur und löst damit gerade einen frischen, voll geprüften Lauf aus. Die
  // Zeit-Komponente (Ablauf/Erneuerung) deckt der Tages-Anteil ab.
  const maintainRoleDelegations = async (spaceId: string) => {
    if (!identity) return;
    const sp = loadSpaces().find(s => s.id === spaceId);
    if (!sp || sp.founderId !== identity.deviceId) return;
    const entitledSig = entitledRoleManagers({ members: sp.members, customRoles: sp.customRoles, founderId: sp.founderId }).join(',');
    const delSig = (sp.roleDelegations ?? [])
      .map(d => `${d.delegate_device_id}:${d.issued_at}`).sort().join(',');
    // 898: Der Verwalter-Kreis (Raum-Rechte) gehört mit in die Bremse — sonst
    // bliebe ein frisch ernannter/entfallener Verwalter bis zum Tageswechsel
    // ohne bzw. mit zu weiter Vollmacht.
    const manageSig = [...((loadDelegationPolicy(sp.id)?.issuedDeviceIds) ?? [])].sort().join(',');
    const runSig = `${Math.floor(Date.now() / 86_400_000)}|${entitledSig}|${delSig}|${manageSig}`;
    if (delegationRunSigRef.current.get(spaceId) === runSig) return;
    // Nur GÜLTIGE (gegen mich als Gründer signierte) Vollmachten als Ist-Stand —
    // sonst könnte ein manipulierter Sync die Planung mit Fantasie-Einträgen
    // steuern (z.B. einen Widerruf vortäuschen, den ich nie ausgestellt habe).
    const current = await mergeRoleDelegations(sp.id, sp.founderId, sp.roleDelegations, []);
    // „Darf Rollen vergeben" — gehärtete Fassung (`entitledRoleManagers`): sie
    // ignoriert Custom-Rollen, die einen EINGEBAUTEN Rollen-Namen überschreiben.
    // Ohne das genügte eine per Sync eingeschleuste Rolle namens `guest` mit
    // `manageRoles: true`, damit dieses Gründer-Gerät jedem beliebigen Gast
    // automatisch eine echte Vollmacht signiert. Der Gründer selbst braucht keine.
    const entitled = entitledRoleManagers({ members: sp.members, customRoles: sp.customRoles, founderId: sp.founderId });
    // 898: Zweiter Kreis — „darf Raum-Wolke-Rechte vergeben". Das sind genau die
    // CAP_MANAGE-Verwalter, denen ich als Gründer das Speicher-Geheimnis gegeben
    // habe; Quelle ist meine eigene Verwalter-Notiz (der Server führt keine
    // Rechte-Liste). Läuft die Notiz ab, ohne erneuert zu werden (= entziehen),
    // fällt der Kreis leer und der Planer widerruft die Vollmacht.
    const managePolicy = loadDelegationPolicy(sp.id);
    const memberIds = new Set(sp.members.map(m => m.deviceId));
    const roomRightsIds = (managePolicy && managePolicy.expiresAt > Date.now())
      ? managePolicy.issuedDeviceIds.filter(id => id && id !== sp.founderId && memberIds.has(id))
      : [];
    const plan = planDelegationChanges({
      delegations: current, entitledDeviceIds: entitled,
      roomRightsDeviceIds: roomRightsIds, now: Date.now(),
    });
    // Nichts zu tun → DIESEN Eingabe-Stand merken und künftig überspringen. Die
    // Bremse wird bewusst NUR hier gesetzt (nicht schon oben): scheitert der Lauf
    // am fehlenden Konto-Zertifikat, bleibt sie ungesetzt, damit der nächste Lauf
    // es sofort erneut versucht (statt bis zum Tageswechsel zu warten).
    if (plan.issue.length === 0 && plan.revoke.length === 0) {
      delegationRunSigRef.current.set(spaceId, runSig);
      return;
    }
    const fresh: RoleDelegation[] = [];
    for (const id of plan.issue) {
      // 898: `capabilities[id]` ist die VEREINIGUNG beider Kreise — pro
      // Bevollmächtigtem zählt nur die neueste Vollmacht, beide Befugnisse
      // müssen also gemeinsam drinstehen.
      const d = await createRoleDelegation({
        spaceId: sp.id, delegateDeviceId: id,
        capabilities: plan.capabilities[id], allowTouch: false,
      });
      if (d) fresh.push(d);
    }
    for (const id of plan.revoke) {
      // Widerruf = neuere Vollmacht mit LEEREN Capabilities (gewinnt per
      // `issued_at`-LWW). Vor dem Widerruf vergebene Rollen bleiben stehen.
      const d = await createRoleDelegation({ spaceId: sp.id, delegateDeviceId: id, capabilities: [], allowTouch: false });
      if (d) fresh.push(d);
    }
    if (fresh.length === 0) return; // kein Zertifikat → später erneut
    // Frisch re-lesen und mergen (der Stand kann sich seit dem Signieren geändert
    // haben). Kein Versions-Bump: die Vollmachten reisen mit dem nächsten Sync mit.
    const after = loadSpaces();
    const idx = after.findIndex(s => s.id === spaceId);
    if (idx < 0 || after[idx].founderId !== identity.deviceId) return;
    const merged = await mergeRoleDelegations(spaceId, after[idx].founderId, after[idx].roleDelegations, fresh);
    // Nur schreiben, wenn sich inhaltlich etwas ändert. Ohne diesen Vergleich
    // liefe der spaces-Effekt endlos: käme eine gerade selbst signierte Vollmacht
    // nicht durch die eigene Verifikation (z.B. Gerät ohne selbst-zertifizierende
    // ID oder veraltetes Konto-Zertifikat), bliebe der Plan dauerhaft offen,
    // während `saveSpaces`/`setSpaces` jedes Mal eine neue Array-Referenz und
    // damit den nächsten Lauf auslösten (Sign+Verify-Dauerschleife).
    const sig = (ds: RoleDelegation[] | undefined) =>
      (ds ?? []).map(d => `${d.delegate_device_id}:${d.issued_at}`).sort().join(',');
    if (sig(merged) === sig(after[idx].roleDelegations)) {
      delegationRunSigRef.current.set(spaceId, runSig);
      return;
    }
    after[idx] = { ...after[idx], roleDelegations: merged };
    saveSpaces(after);
    setSpaces(after);
  };

  // 925: BESTANDS-NACHBEGLAUBIGUNG der Rechte-Matrix (nur Gründer-Gerät). Eine
  // Matrix aus der Zeit vor 925 trägt keinen Nachweis — sie bleibt lokal gültig,
  // würde aber von keinem aktualisierten Gerät mehr angenommen. Der Gründer
  // unterschreibt sie darum still nach; danach propagiert sie wieder normal.
  // Greift ebenso, wenn eine Änderung ohne Nachweis gespeichert wurde (z.B. weil
  // beim Bearbeiten noch kein Konto-Zertifikat da war) oder wenn der Gründer
  // gewechselt hat (der alte Nachweis trägt den alten `founder_id`).
  //
  // Bewusst nur der Gründer-Pfad — wie die Nachbeglaubigung der Raum-Rechte
  // (898): ein Bevollmächtigter unterschreibt die Matrix nur, wenn er sie selbst
  // bearbeitet, nicht ungefragt einen vorgefundenen Stand. Touch-frei
  // (`allowTouch:false`): passiert nur, wenn schon ein Konto-Zertifikat da ist;
  // sonst holt die erste bewusste Rollen-Bearbeitung den Beglaubigungs-Touch
  // nach. Idempotent (`roleMatrixIsCurrent` ist danach true) — der spaces-Effekt
  // läuft also nicht endlos.
  const maintainRoleMatrix = async (spaceId: string) => {
    if (!identity) return;
    const sp = loadSpaces().find(s => s.id === spaceId);
    if (!sp || sp.founderId !== identity.deviceId) return;
    if (roleMatrixIsCurrent(sp)) return;
    const grant = await signSpaceRoleMatrix(sp, { allowTouch: false });
    if (!grant) return;   // kein Zertifikat → beim nächsten Lauf erneut
    // Frisch re-lesen (der Stand kann sich seit dem Signieren geändert haben) und
    // nur anheften, wenn der Nachweis noch zur gespeicherten Matrix passt — ohne
    // Versions-Bump/Sync-Churn; er reist mit dem nächsten Sync mit.
    const after = loadSpaces();
    const idx = after.findIndex(s => s.id === spaceId);
    if (idx < 0 || after[idx].founderId !== identity.deviceId) return;
    if (!roleMatrixIsCurrent({ ...after[idx], roleMatrix: grant })) return;
    after[idx] = { ...after[idx], roleMatrix: grant };
    saveSpaces(after);
    setSpaces(after);
  };

  // 1107: BEGLAUBIGUNG DER HAUS-KENNUNG (nur Gründer-Gerät). Die AL-H-ID kommt
  // aus der Anker-Antwort und lag bis dahin nur hier — kein Mitglied konnte das
  // Haus benennen, wenn es das Haus bei uns melden wollte. Der Gründer
  // unterschreibt sie darum still, und der Nachweis reist im nächsten ohnehin
  // fahrenden Sync mit (`buildSyncPayload`).
  //
  // Läuft bei JEDER Haus-Änderung und deckt damit alle drei Fälle ohne
  // Zusatz-Aufruf ab: Bestands-Haus (Kennung kam gerade vom Anker), frisch
  // gewechselter Gründer (der alte Nachweis trägt den alten `founder_id`) und
  // ZWANGSTAUSCH (2.1.19) — die Anker-Antwort schreibt die neue Kennung auf das
  // Haus, damit passt der alte Nachweis nicht mehr und wird ersetzt. Der neue
  // trägt einen echt jüngeren `issued_at` (`previousIssuedAt`, monoton), sticht
  // also beim Empfänger den alten und lässt sich von ihm nicht zurückholen.
  //
  // Touch-frei (`allowTouch:false`) wie die Matrix-Nachbeglaubigung: das
  // passiert im Hintergrund, ein Fingerabdruck-Dialog ohne Anlass wäre dort
  // falsch. Fehlt das Konto-Zertifikat, bleibt es bei „keine Kennung sichtbar" —
  // der fail-closed-Fall, kein Fehler — und der nächste Lauf versucht es erneut.
  // Idempotent (`spaceAlIdGrantIsCurrent` ist danach true), der spaces-Effekt
  // läuft also nicht endlos. Kein Versions-Bump: der Nachweis ist eine Randnotiz
  // am Haus, kein Haus-Ereignis — beim Empfänger läuft er am Versions-Gate
  // vorbei (`use-inbox-listener`, wie die Rollen-Vollmachten).
  const maintainSpaceAlIdGrant = async (spaceId: string) => {
    if (!identity) return;
    const sp = loadSpaces().find(s => s.id === spaceId);
    if (!sp || sp.founderId !== identity.deviceId) return;
    // Ohne Kennung gibt es nichts zu beglaubigen — der Anker holt sie beim
    // nächsten Mount nach.
    if (!sp.alId) return;
    if (spaceAlIdGrantIsCurrent(sp)) return;
    const grant = await createSpaceAlIdGrant({
      spaceId: sp.id,
      alId: sp.alId,
      founderId: identity.deviceId,
      previousIssuedAt: sp.alIdGrant?.issued_at,
      allowTouch: false,
    });
    if (!grant) return;   // kein Zertifikat → beim nächsten Lauf erneut
    // Frisch re-lesen (der Stand kann sich seit dem Signieren geändert haben)
    // und nur anheften, wenn der Nachweis noch zur gespeicherten Kennung passt.
    const after = loadSpaces();
    const idx = after.findIndex(s => s.id === spaceId);
    if (idx < 0 || after[idx].founderId !== identity.deviceId) return;
    if (!spaceAlIdGrantIsCurrent({ ...after[idx], alIdGrant: grant })) return;
    if ((after[idx].alIdGrant?.issued_at ?? 0) >= grant.issued_at) return;
    after[idx] = { ...after[idx], alIdGrant: grant };
    saveSpaces(after);
    setSpaces(after);
  };

  // 1151: Den Stufen-Nachweis des Hauses auf Stand halten — das Gegenstück zum
  // Kennungs-Nachweis darüber, gleicher Ablauf und gleiche Gründe.
  //
  // Läuft bei JEDER Haus-Änderung und deckt damit alle Fälle ohne Zusatz-Aufruf
  // ab: Bestands-Haus (noch nie beglaubigt), frische Hand-Freigabe oder ihr
  // Entzug (der Anker/`fetchFskStatus`/das Verzeichnis schreiben die neue Menge
  // aufs Haus, danach passt der alte Nachweis nicht mehr) und Gründer-Wechsel
  // (der alte Nachweis trägt den alten `founder_id`). Der neue trägt einen echt
  // jüngeren `issued_at` (monoton), sticht also beim Empfänger den alten.
  //
  // Auch ein Haus mit dem Standard 18 wird beglaubigt: sonst hinge die Stufe
  // beim Empfänger für immer am Bestandsschutz und ein frisch beigetretenes
  // Gerät bekäme nie eine gedeckte Aussage.
  //
  // Touch-frei (`allowTouch:false`) wie die Kennungs-Beglaubigung: Hintergrund-
  // Arbeit, ein Fingerabdruck-Dialog ohne Anlass wäre dort falsch. Fehlt das
  // Konto-Zertifikat, bleibt es beim lokalen Stand der Mitglieder (fail-closed,
  // kein Fehler) und der nächste Lauf versucht es erneut. Idempotent
  // (`spaceFskGrantIsCurrent` ist danach true), der spaces-Effekt läuft also
  // nicht endlos. Kein Versions-Bump: der Nachweis ist eine Randnotiz am Haus,
  // kein Haus-Ereignis — beim Empfänger läuft er am Versions-Gate vorbei.
  const maintainSpaceFskGrant = async (spaceId: string) => {
    if (!identity) return;
    const sp = loadSpaces().find(s => s.id === spaceId);
    if (!sp || sp.founderId !== identity.deviceId) return;
    if (spaceFskGrantIsCurrent(sp)) return;
    const grant = await createSpaceFskGrant({
      spaceId: sp.id,
      // `grantableFskLevels` statt `spaceFskLevels`: dieselbe Ableitung, aber
      // ein unbrauchbarer lokaler Rest fällt auf 18 statt auf die leere Menge —
      // die unterschreibt niemand, und das Haus bliebe für immer ohne Nachweis.
      levels: grantableFskLevels(sp),
      founderId: identity.deviceId,
      previousIssuedAt: sp.fskGrant?.issued_at,
      allowTouch: false,
    });
    if (!grant) return;   // kein Zertifikat → beim nächsten Lauf erneut
    // Frisch re-lesen (der Stand kann sich seit dem Signieren geändert haben)
    // und nur anheften, wenn der Nachweis noch zur gespeicherten Stufe passt.
    const after = loadSpaces();
    const idx = after.findIndex(s => s.id === spaceId);
    if (idx < 0 || after[idx].founderId !== identity.deviceId) return;
    if (!spaceFskGrantIsCurrent({ ...after[idx], fskGrant: grant })) return;
    if ((after[idx].fskGrant?.issued_at ?? 0) >= grant.issued_at) return;
    after[idx] = { ...after[idx], fskGrant: grant };
    saveSpaces(after);
    setSpaces(after);
  };

  // 814: Haus-Bilder auf den Ref-Stand bringen. (a) Nachladen: liegt im
  // Ref-Store ein neuerer Stand als lokal geladen (frischer Sync, gescheiterter
  // früherer Versuch), holt ensureSpaceImagesLoaded die Bytes aus dem
  // Objekt-Speicher — still bei „keine Brücke online", der nächste Lauf
  // versucht erneut. (b) Bestands-Migration (nur Gründer): lokales Bild-Icon/
  // Emojis ohne Ref einmalig hochladen — migrateLocalImagesToRefs kapselt den
  // in-flight-Guard gegen parallele Doppel-Uploads (dieser Effekt feuert bei
  // jeder spaces-Änderung). Die Ref reist mit dem nächsten Sync zu den Mitgliedern.
  useEffect(() => {
    const myId = identity?.deviceId;
    if (!myId) return;
    for (const sp of spaces) {
      void ensureSpaceImagesLoaded(sp.id, myId);
      if (sp.founderId === myId) {
        void migrateLocalImagesToRefs(sp.id, myId);
        void backfillRoleGrants(sp.id);
        void maintainRoleDelegations(sp.id);
        void maintainRoleMatrix(sp.id);
        void maintainSpaceAlIdGrant(sp.id);
        void maintainSpaceFskGrant(sp.id);
      }
    }
  }, [spaces, identity]);

  // Aufgabe 1170b: Klick auf Vorlagen-Kachel → klappt die Aktions-Buttons aus
  // (statt direkt in die Create-Form). Custom-Vorlage springt direkt in die
  // Häkchen-Sicht, da dort sinnvollerweise immer angepasst wird.
  const handleSelectTemplate = (templateId: SpaceTemplate) => {
    if (templateId === "custom") {
      startCustomize(templateId);
      return;
    }
    setExpandedTemplate(prev => (prev === templateId ? null : templateId));
  };

  // „Sofort erstellen": Default-Features der Vorlage übernehmen, direkt in die
  // Create-Form. Schnellpfad ohne Häkchen-Sicht.
  const startCreateNow = (templateId: SpaceTemplate) => {
    const tmpl = getTemplate(templateId);
    setSelectedTemplate(templateId);
    setSelectedFeatures({ ...tmpl.defaultFeatures });
    setName("");
    setDescription("");
    // 227c: Reste aus einem abgebrochenen Erstell-Vorgang mit zurücksetzen,
    // sonst tauchen Tags/Symbol/Banner der vorigen Vorlage im Form wieder auf.
    setSelectedTags(new Set());
    setSpaceIcon(null);
    setSpaceBanner(null);
    setView("create");
  };

  // „Anpassen": Default-Features als Startwert in die Häkchen-Sicht, Gründer
  // kann ein-/ausschalten, dann weiter in die Create-Form.
  const startCustomize = (templateId: SpaceTemplate) => {
    const tmpl = getTemplate(templateId);
    setSelectedTemplate(templateId);
    setSelectedFeatures({ ...tmpl.defaultFeatures });
    setName("");
    setDescription("");
    // 227c: siehe startCreateNow — Reste aus einem abgebrochenen Versuch leeren.
    setSelectedTags(new Set());
    setSpaceIcon(null);
    setSpaceBanner(null);
    setView("features");
  };

  // Toggle in der Häkchen-Sicht. Pflicht-Features (chats, members) tauchen im
  // UI gar nicht auf — wenn doch jemand sie über die Konsole umlegt, lassen
  // wir die kein Effekt-Logik in handleCreateSpace.
  // 1266: `fsk` ist Pflicht-Feature (Schutz-Schalter). Im UI nicht togglebar,
  // der Toggle-Handler weist es ab — Ausschalten läuft ausschließlich über den
  // Schutz-Antrags-Pfad (Card 6.49 in `6 Haus.md`). Doppel-Sicherung neben dem
  // Feature-Group-Filter.
  const PROTECTED_FEATURES: Readonly<Set<keyof SpaceFeatures>> = new Set(["fsk"]);
  const toggleFeature = (key: keyof SpaceFeatures) => {
    if (PROTECTED_FEATURES.has(key)) return;
    setSelectedFeatures(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleTag = (tag: string) => {
    setSelectedTags(prev => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag); else next.add(tag);
      return next;
    });
  };

  // Filtered spaces for list view
  const filteredSpaces = useMemo(() => {
    let result = [...spaces];
    const myLevel = userFsk?.level ?? 0;
    const myId = identity?.deviceId;

    // 441j: Mitgliedschaft schlägt den Inhalts-FSK-Filter. Ein Verwalter kann ein
    // Kind in ein höher eingestuftes Haus aufnehmen (z.B. FSK-18-Familienhaus); als
    // Mitglied sieht das Kind genau dieses Haus trotz Stufen-Lücke. Founder ist immer
    // Mitglied, deckt den früheren Founder-Sonderfall (Selbst-Lock-Out) mit ab.
    // Nicht-Mitglieder (öffentliche Räume in der Such-Discovery unten, offenes
    // Discover-Listing) bleiben streng nach eigener Stufe gefiltert — keine Anhebung.
    const isMember = (s: Space) => !!(myId && s.members.some(m => memberHasDevice(m, myId)));
    // 1140: „steht meine Stufe in der Menge" statt „ist sie hoch genug". Für
    // jede heute mögliche (nach oben geschlossene) Menge dasselbe Ergebnis.
    const passesFsk = (s: Space) => isMember(s) || fskLevelAllowed(spaceFskLevels(s), myLevel);

    result = result.filter(passesFsk);

    // When searching, also include public spaces from localStorage (simulated discovery).
    // Public-Discovery-Pfad: eigene Räume sind sowieso schon in `spaces`, daher gilt hier
    // ausschließlich der FSK-Filter.
    if (searchQuery.trim()) {
      try {
        const allStored: Space[] = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
        const myIds = new Set(spaces.map(s => s.id));
        const publicExtras = allStored.filter(s => !myIds.has(s.id) && (s.visibility ?? "private") === "public" && passesFsk(s));
        result = [...result, ...publicExtras];
      } catch { /* ignore */ }
    }

    if (filterTag) {
      result = result.filter(s => (s.tags ?? []).includes(filterTag));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(s =>
        s.name.toLowerCase().includes(q) ||
        (s.tags ?? []).some(tag => tag.toLowerCase().includes(q))
      );
    }

    // Sort
    const rest = [...result];
    switch (sortMode) {
      case "name":
        rest.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "tags":
        rest.sort((a, b) => ((a.tags ?? [])[0] ?? "zzz").localeCompare((b.tags ?? [])[0] ?? "zzz"));
        break;
      case "joined": {
        // 196c: nach dem eigenen Beitritt sortieren (joinedAt des eigenen
        // Mitglieds-Datensatzes), nicht nach dem Raum-Erstelldatum. Fallback auf
        // createdAt, wenn kein eigener Datensatz vorliegt (z.B. öffentlich
        // entdeckte Räume, in denen man noch kein Mitglied ist).
        const ownJoinedAt = (s: Space) => {
          const me = myId ? s.members.find(m => memberHasDevice(m, myId)) : undefined;
          return new Date(me?.joinedAt ?? s.createdAt).getTime();
        };
        rest.sort((a, b) => ownJoinedAt(b) - ownJoinedAt(a));
        break;
      }
      case "activity":
      default:
        // Keep current order (most recently active first = default localStorage order)
        break;
    }
    return rest;
  }, [spaces, searchQuery, filterTag, sortMode, userFsk, identity]);

  const handleCreateSpace = async () => {
    if (!name.trim() || !selectedTemplate || !identity) return;
    const tmpl = getTemplate(selectedTemplate);
    // Die Kennung trägt ihren Gründer in sich (`space-id.ts`). Vorher stand hier
    // `space-${Date.now().toString(36)}` — ein blanker Zeitstempel, im Voraus
    // ausrechenbar, und damit war jede noch unbenutzte Kennung im Voraus
    // besetzbar (1267: 20 in 64 ms, keine abgelehnt).
    //
    // Der Aufruf ist der Grund, warum diese Funktion `async` ist: der Marker
    // kommt aus `crypto.subtle`, und das gibt es nur mit Versprechen. Was danach
    // folgt, ist unverändert — es läuft nur einen Tick später.
    const spaceId = await createSpaceId(identity.deviceId);
    const globalChannel = createGlobalChannel(spaceId);
    // 1168 Sub c: 7-Tage-Trial bei Erstellung. Server kriegt den Init-Aufruf
    // unten — bei Offline fällt der Client auf den lokal initialen Trial-Stand
    // zurück, der spätere Sync setzt das Server-Original drüber.
    const initialPay = makeInitialSpacePayState();
    const space: Space = {
      id: spaceId,
      name: name.trim(),
      description: description.trim(),
      template: selectedTemplate,
      color: spaceBanner?.type === "color" ? spaceBanner.value : tmpl.gradient,
      founderId: identity.deviceId,
      members: [{
        deviceId: identity.deviceId,
        displayName: identity.displayName,
        role: "founder",
        joinedAt: new Date().toISOString(),
      }],
      posts: [],
      channels: [globalChannel],
      rooms: [],
      customRoles: [],
      tags: Array.from(selectedTags),
      createdAt: new Date().toISOString(),
      visibility: "private",
      // 1258d: jeder neue Raum entsteht als FSK 18 (Festwert). Senkung läuft
      // ausschließlich über den Antrags-/Reviewer-Pfad in den Settings (6.49).
      fsk: 18,
      paidUntil: initialPay.paidUntil,
      autoRenew: initialPay.autoRenew,
      payStatus: initialPay.payStatus,
      // Aufgabe 1170b: features kommen aus dem selectedFeatures-State —
      // entweder direkt vom Vorlagen-Default (Schnellpfad „Sofort erstellen")
      // oder vom Gründer in der Häkchen-Sicht angepasst.
      features: { ...selectedFeatures },
      // Aufgabe 1173a: Erbfolge-Initialwerte. founderLastSeen = jetzt (frischer
      // Heartbeat), heirOrder leer (Gründer pflegt das in Settings, sobald er
      // Admins ernannt hat), Default-Schwelle 90 Tage.
      founderLastSeen: new Date().toISOString(),
      heirOrder: [],
      inactivitySuccessionDays: DEFAULT_INACTIVITY_SUCCESSION_DAYS,
      // Ein neues Haus wird weitergegeben und lässt notfalls jeden Verwalter
      // übernehmen — so überlebt es den Gründer. Beides kann er umstellen.
      founderGoneAction: DEFAULT_FOUNDER_GONE_ACTION,
      heirEligibility: DEFAULT_HEIR_MODE,
    };
    const updated = [...spaces, space];
    setSpaces(updated);
    saveSpaces(updated);
    // Server-Registrierung des Raum-Abos (legt space_subscriptions-Zeile an) —
    // zugleich der GRÜNDER-ANKER: erst er hält auf dem Server fest, wem dieses
    // Haus gehört.
    //
    // Hier stand `initSpaceSubscription(...).catch(() => {})`. Damit war jeder
    // Fehlschlag geschluckt: das Haus stand fertig auf dem Schirm, während es
    // auf dem Server keinem oder jemand anderem gehörte, und der Gründer erfuhr
    // es nie (**P16**, **P14** — Befund aus 1273). Über `syncSpaceAnchor` legt
    // der Fehlschlag jetzt einen Hinweis ab, der am Haus stehen bleibt und
    // weiter versucht wird; der Erfolgsfall räumt ihn weg.
    syncSpaceAnchor(spaceId, space.name);
    // Save appearance
    const app: SpaceAppearance = {};
    if (spaceIcon) app.icon = spaceIcon;
    if (spaceBanner) app.banner = spaceBanner;
    // 194b: Speicher-Fehler (z.B. localStorage voll) nicht schlucken.
    if ((app.icon || app.banner) && !saveAppearance(spaceId, app)) {
      setAppearanceError(t('spaces.iconQuotaFull'));
    }
    // 814: Bild-Icon verschlüsselt in den Objekt-Speicher — im Sync reist nur
    // die Ref; die Mitglieder laden die Bytes einmal nach. Lokal ist das Icon
    // schon da (saveAppearance oben), der Upload läuft im Hintergrund.
    if (app.icon?.type === "image") {
      uploadSpaceIcon(spaceId, app.icon.value, identity.deviceId).catch(() => {
        setAppearanceError(t('spaces.iconUploadFailed'));
      });
    }
    setSelectedSpace(space);
    setView("detail");
    setActiveTab("overview");
    setSpaceIcon(null); setSpaceBanner(null); setSelectedTags(new Set());
    setSelectedFeatures({ ...ALL_FEATURES_OFF });
    setExpandedTemplate(null);
    // Kein Erfolgs-Toast: die Ansicht steht danach IM neuen Haus, und der
    // Erbfolge-Hinweis liegt sichtbar obendrauf.

    // Aufgabe 1173a: Hinweis-Banner mit Erbfolge-Empfehlung. Default-immer-anzeigen
    // (Spec). Wird via „Verstanden"-Knopf geschlossen.
    setSuccessionHint({ spaceId: space.id, spaceName: space.name });
  };

  // Persistiert eine Space-Änderung lokal OHNE Gossip (kein Versions-Inkrement,
  // kein Probe-Broadcast). Für den Empfang von Remote-Sync-Daten, deren Version
  // separat über SpaceVersionStore.set gesetzt wird — sonst löst jeder Sync-
  // Empfang einen irreführenden Probe mit Phantom-Zwischenversion aus.
  const persistSpace = (updated: Space) => {
    // 1097: In einem toten Haus wird nichts mehr geändert. Der Riegel steht am
    // EINEN Schreib-Weg, durch den jede Haus-Änderung läuft (Beiträge, Kanäle,
    // Räume, Rollen, Einstellungen, Mitglieder) — statt an hundert Handlern.
    // Was schon da ist, bleibt lesbar stehen; es kommt nur nichts mehr dazu.
    if (isSpaceDead(updated.id)) return;
    const list = spaces.map(s => s.id === updated.id ? updated : s);
    setSpaces(list);
    saveSpaces(list);
    setSelectedSpace(updated);
  };

  const updateSpace = (updated: Space) => {
    persistSpace(updated);
    // Gossip: Version inkrementieren + Probe broadcasten
    if (identity) {
      const myRole = updated.members.find(m => memberHasDevice(m, identity.deviceId))?.role ?? "guest";
      const newMeta = SpaceVersionStore.increment(updated.id, identity.deviceId, myRole);
      if (metaWsRef.current?.readyState === WebSocket.OPEN) {
        metaWsRef.current.send(JSON.stringify({ type: "space-version-probe", spaceId: updated.id, ...newMeta, responderId: identity.deviceId }));
      }
    }
  };

  // 863: Rollen-Nachweis für ein Mitglied signieren und an dessen Roster-Eintrag
  // heften. Zwei berechtigte Unterzeichner (863f, Aras-Entscheidung Weg b):
  //   • der GRÜNDER selbst, oder
  //   • ein BEVOLLMÄCHTIGTER — jemand, dem der Gründer eine Rollen-Vollmacht
  //     ausgestellt hat (`space.roleDelegations`, automatisch hinter dem Recht
  //     „Rollen verwalten"). Die Vollmacht reist selbst-tragend am Grant mit.
  // Habe ich weder das eine noch das andere, entsteht kein gültiger Nachweis und
  // die Änderung propagiert nicht (Empfänger grandfathern die alte Rolle) — genau
  // das bisherige Verhalten. `allowTouch`, weil es eine bewusste Aktion ist
  // (einmaliger Beglaubigungs-Touch auf Fingerabdruck-Konten). Liefert die (evtl.
  // mit Grant angereicherte) Mitglieder-Liste — schlägt das Signieren fehl, unverändert.
  const attachRoleGrant = async (space: Space, members: SpaceMember[], deviceId: string): Promise<SpaceMember[]> => {
    if (!identity) return members;
    const target = members.find(m => m.deviceId === deviceId);
    if (!target) return members;
    const isFounder = identity.deviceId === space.founderId;
    // Vollmacht-Pfad: meine eigene, gegen den Gründer geprüfte und JETZT wirksame
    // Vollmacht heraussuchen (nicht widerrufen, nicht abgelaufen).
    let delegation: RoleDelegation | null = null;
    if (!isFounder) {
      const valid = await mergeRoleDelegations(space.id, space.founderId, space.roleDelegations, []);
      if (!delegationAllowsAt(valid, identity.deviceId, Date.now())) return members;
      delegation = valid.find(d => d.delegate_device_id === identity.deviceId) ?? null;
      if (!delegation) return members;
    }
    const grant = await createRoleGrant({
      spaceId: space.id, targetDeviceId: deviceId, roles: memberRoleList(target),
      allowTouch: true, ...(delegation ? { delegation } : {}),
    });
    if (!grant) return members;
    return members.map(m => m.deviceId === deviceId ? { ...m, roleGrant: grant } : m);
  };

  // Die Gründer-Rolle hängt am `founderId`-Anker und wechselt ausschließlich
  // über die Übergabe (863) — weder heraus noch hinein über das Zuweisen-Feld.
  // Das Feld im Mitglieder-Tab blendet den Gründer ohnehin aus; der
  // Organigramm-Weg bietet aber JEDES Mitglied an, und ohne diese Sperre nähme
  // eine Zuweisung dem Gründer seine Rolle, während `founderId` weiter auf ihn
  // zeigt — ein Haus mit einem Gründer, der keiner mehr ist.
  const roleAssignBlocked = (space: Space, member: SpaceMember, newRole: SpaceRole) =>
    newRole === "founder" || member.deviceId === space.founderId || memberHasRole(member, "founder");

  // 1004c: „Rolle zuweisen" heißt ERSETZEN — führt die Zuweisung aus, nachdem
  // `handleChangeRole` sie freigegeben (und bei Bedarf rückgefragt) hat. Die
  // Gründer-Sperre steht hier NOCH einmal: zwischen Rückfrage und Bestätigung
  // kann ein Sync den Roster verändert haben, und dies ist die schreibende
  // Stelle.
  const applyRoleChange = async (deviceId: string, newRole: SpaceRole) => {
    if (!selectedSpace || !identity) return;
    const member = selectedSpace.members.find(m => memberHasDevice(m, deviceId));
    if (!member) return;
    if (roleAssignBlocked(selectedSpace, member, newRole)) return;

    // 197b: Anzeige-Label für die Rolle. Built-in-Rollen (ROLE_ORDER) bekommen
    // das übersetzte Label, Custom-Rollen führen ihren eigenen Namen (= newRole).
    const roleLabel = (ROLE_ORDER as string[]).includes(newRole) ? t(`spaces.role_${newRole}`) : newRole;

    // 1004: Die Rollen-LISTE schreiben (`setMemberRole`), nicht nur die
    // abgeleitete `role`. `roles` ist die Wahrheit: `normalizeMemberRoles`
    // rechnet `role` bei JEDEM `loadSpaces` daraus neu aus — eine Zuweisung, die
    // nur `role` setzt, ist nach dem nächsten Laden wieder weg. Und schwerer:
    // der signierte Rollen-Nachweis unten (863, `attachRoleGrant` →
    // `memberRoleList`) läse dann die ALTE Rolle, die Änderung erreichte also
    // kein anderes Gerät.
    // `updatedAt` = LWW-Anker des Roster-Merges: ohne frischen Stempel verlöre
    // der Rollenwechsel gegen jeden Peer-Stand mit jüngerem Eintrag desselben
    // Mitglieds.
    const updatedMembers = selectedSpace.members.map(m => m.deviceId === deviceId ? { ...setMemberRole(m, newRole), updatedAt: new Date().toISOString() } : m);

    // Automatischer Neuigkeiten-Post
    const rolePost: SpacePost = {
      id: `post-${Date.now().toString(36)}`,
      authorId: identity.deviceId,
      authorName: identity.displayName,
      authorRole: (selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId))?.role ?? "guest") as SpaceRole,
      title: t('spaces.roleChangedTitle'),
      text: t('spaces.roleChangedText', { name: member.displayName, role: roleLabel }),
      badge: "announcement" as const,
      pinned: false,
      upvotes: [],
      comments: [],
      createdAt: new Date().toISOString(),
    };

    // 863: Gründer-signierten Rollen-Nachweis anheften (falls ich der Gründer bin).
    const membersWithGrant = await attachRoleGrant(selectedSpace, updatedMembers, deviceId);
    const updated = {
      ...selectedSpace,
      members: membersWithGrant,
      posts: [...(selectedSpace.posts ?? []), rolePost],
    };
    updateSpace(updated);

    // 182j: Verliert das Mitglied durch den Rollenwechsel die Lese-Berechtigung
    // eines Kanals, rotiert das Hauptgerät dessen Sender-Key und verteilt ihn nur
    // an die jetzt noch Berechtigten neu — sonst entschlüsselt es mit dem alten
    // Schlüssel weiter. Aufwertungen (mehr Rechte) lösen nichts aus.
    // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
    // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
    if (identity) {
      rotateSenderKeysForRevokedReaders({
        myDeviceId: identity.deviceId,
        spaceId: updated.id,
        before: { channels: selectedSpace.channels, members: selectedSpace.members },
        after: { channels: updated.channels, members: updated.members },
      }).catch(err => console.warn("[sender-keys] rotate after role change failed", err));
    }

    // Toast an betroffenes Mitglied senden (via space_sync)
    if (deviceId !== identity.deviceId) {
      void sendSpaceSyncTo(deviceId, updated);
    }
  };

  // Einstieg für JEDEN Weg, der eine Rolle zuweist: das Auswahl-Feld im
  // Mitglieder-Tab, der Organigramm-Picker und das Rolle-auf-Mitglied-Ziehen.
  //
  // 1004c: „Rolle zuweisen" ERSETZT die Rollen-Liste — was gewählt wurde, ist
  // danach die Rolle des Mitglieds. Das ist auch der Sicherheits-Teil: wer einen
  // Admin auf Gast setzt, will ihm die Rechte nehmen; bliebe eine Zweit-Rolle
  // stehen, wäre es eine Herabstufung, die nicht herabstuft. Trägt das Mitglied
  // mehr als eine Rolle, fragt der Dialog vorher nach, welche wegfallen — der
  // Normalfall (genau eine Rolle) läuft ohne Rückfrage durch.
  const handleChangeRole = async (deviceId: string, newRole: SpaceRole) => {
    if (!selectedSpace || !identity) return;
    const member = selectedSpace.members.find(m => memberHasDevice(m, deviceId));
    if (!member) return;

    if (roleAssignBlocked(selectedSpace, member, newRole)) {
      // Die Absage gehört an das Mitglied, dessen Rolle nicht wechseln kann —
      // im Organigramm zusätzlich an die Palette, von der gezogen wurde.
      setMemberActionError({ deviceId, text: t('spaces.founderRoleLocked') });
      setOrganigramError(t('spaces.founderRoleLocked'));
      return;
    }

    // Der Grund von eben ist weg — die Absage geht mit ihm.
    setMemberActionError(null);
    setOrganigramError(null);

    // 197b: Leerlauf-Schutz — trägt das Mitglied schon GENAU diese eine Rolle,
    // gibt es keinen Post, keine Versions-Erhöhung und keinen Sync.
    const dropped = rolesDroppedBySet(member, newRole);
    if (dropped.length === 0 && memberHasRole(member, newRole)) return;

    // Gefragt wird nur, wenn wirklich etwas verlorengeht, das woanders vergeben
    // wurde: mehr als eine Rolle. Ein einfacher Wechsel (Admin → Gast) ist genau
    // das, was das Feld verspricht — der läuft ohne Rückfrage durch.
    if (assignNeedsConfirm(member, newRole)) {
      setPendingRoleAssign({ spaceId: selectedSpace.id, deviceId, newRole, name: memberDisplayName(member), dropped });
      return;
    }
    await applyRoleChange(deviceId, newRole);
  };

  // 187k (Weg 2): eine ZUSÄTZLICHE Rolle an ein Mitglied hängen, ohne die
  // übrigen Rollen zu ersetzen (multi-role). Spiegelt handleChangeRole bei
  // Persistenz + Sync, nutzt aber addMemberRole statt role-Ersatz. Eine Rolle
  // hinzufügen ist immer eine Aufwertung (mehr Zugriff) → keine Sender-Key-
  // Rotation nötig (vgl. handleChangeRole: nur Rechte-Entzug rotiert).
  const handleAddMemberToRole = async (deviceId: string, roleId: SpaceRole | string) => {
    if (!selectedSpace || !identity) return;
    const member = selectedSpace.members.find(m => memberHasDevice(m, deviceId));
    if (!member || memberHasRole(member, roleId)) return;
    // `updatedAt` = LWW-Anker des Roster-Merges (wie handleChangeRole).
    const updatedMembers = selectedSpace.members.map(m => m.deviceId === deviceId ? { ...addMemberRole(m, roleId), updatedAt: new Date().toISOString() } : m);
    // 863: Gründer-signierten Rollen-Nachweis anheften (falls ich der Gründer bin).
    const membersWithGrant = await attachRoleGrant(selectedSpace, updatedMembers, deviceId);
    const updated = { ...selectedSpace, members: membersWithGrant };
    updateSpace(updated);
    // Direkten Sync an das betroffene Mitglied schicken (sofortiger Stand);
    // alle anderen ziehen über die Gossip-Probe aus updateSpace nach.
    if (deviceId !== identity.deviceId) {
      void sendSpaceSyncTo(deviceId, updated);
    }
  };

  // 187k (Weg 2): eine Rolle von einem Mitglied nehmen (multi-role). Die übrigen
  // Rollen bleiben; verliert es die letzte Rolle, fällt es auf `guest` zurück
  // (removeMemberRole, fällt nie unter guest). Ein Rollen-Entzug kann Lese-
  // Berechtigungen entziehen → wie handleChangeRole die Sender-Keys der
  // betroffenen Kanäle rotieren.
  const handleRemoveMemberFromRole = async (deviceId: string, roleId: SpaceRole | string) => {
    if (!selectedSpace || !identity) return;
    const member = selectedSpace.members.find(m => memberHasDevice(m, deviceId));
    if (!member || !memberHasRole(member, roleId)) return;
    // `updatedAt` = LWW-Anker des Roster-Merges (wie handleChangeRole).
    const updatedMembers = selectedSpace.members.map(m => m.deviceId === deviceId ? { ...removeMemberRole(m, roleId), updatedAt: new Date().toISOString() } : m);
    // 863: Gründer-signierten Rollen-Nachweis anheften (falls ich der Gründer bin).
    const membersWithGrant = await attachRoleGrant(selectedSpace, updatedMembers, deviceId);
    const updated = { ...selectedSpace, members: membersWithGrant };
    updateSpace(updated);
    // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
    // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
    if (identity) {
      rotateSenderKeysForRevokedReaders({
        myDeviceId: identity.deviceId,
        spaceId: updated.id,
        before: { channels: selectedSpace.channels, members: selectedSpace.members },
        after: { channels: updated.channels, members: updated.members },
      }).catch(err => console.warn("[sender-keys] rotate after role remove failed", err));
    }
    if (deviceId !== identity.deviceId) {
      void sendSpaceSyncTo(deviceId, updated);
    }
  };

  // Aufgabe 1196d: Drag-and-Drop-Handler für den Organigramm-Edit-Mode.
  // `addMemberToRoom` schreibt die Privacy-Maske eines Raums fort (memberIds);
  // Rolle → Mitglied geht über das bestehende `handleChangeRole`, damit der
  // automatische „Rolle geändert"-Post + Sync genauso wie im Mitglieder-Tab läuft.
  const addMemberToRoom = useCallback((memberId: string, roomId: string) => {
    if (!selectedSpace) return;
    const room = (selectedSpace.rooms ?? []).find(r => r.id === roomId);
    if (!room) return;
    if (room.memberIds.includes(memberId)) {
      setOrganigramError(t('spaces.organigram.editMode.alreadyMember'));
      return;
    }
    const updatedRoom: Room = { ...room, memberIds: [...room.memberIds, memberId] };
    const updated: Space = {
      ...selectedSpace,
      rooms: (selectedSpace.rooms ?? []).map(r => r.id === roomId ? updatedRoom : r),
    };
    updateSpace(updated);
    // Kein Erfolgs-Toast: das Mitglied steht ab jetzt im Raum.
    setOrganigramError(null);
    // 187l: dem freigeschalteten Mitglied direkt syncen, damit es sofort die
    // „Du siehst jetzt den Raum X"-Benachrichtigung bekommt (Empfänger-Erkennung
    // in use-inbox-listener). Die Rollen-Pfade syncen schon direkt; hier fehlte es.
    if (memberId !== identity?.deviceId) {
      void sendSpaceSyncTo(memberId, updated);
    }
  }, [selectedSpace, t, identity]);

  const handleOrgDragStart = useCallback((event: DragMoveInfo) => {
    const id = event.active.id;
    if (id.startsWith('palette-role:')) {
      const roleName = id.slice('palette-role:'.length);
      setOrganigramActiveDragType('role');
      setOrganigramActiveDragLabel(roleName);
    } else if (id.startsWith('palette-member:')) {
      const memberId = id.slice('palette-member:'.length);
      const member = selectedSpace?.members.find(m => memberHasDevice(m, memberId));
      setOrganigramActiveDragType('member');
      setOrganigramActiveDragLabel(member ? memberDisplayName(member) : memberId);
    }
  }, [selectedSpace]);

  const handleOrgDragEnd = useCallback((event: DragMoveInfo) => {
    setOrganigramActiveDragType(null);
    setOrganigramActiveDragLabel("");
    const { active, over } = event;
    if (!over) return;
    const activeId = active.id;
    const overId = over.id;
    if (activeId.startsWith('palette-member:') && overId.startsWith('room:')) {
      const memberId = activeId.slice('palette-member:'.length);
      const roomId = overId.slice('room:'.length);
      addMemberToRoom(memberId, roomId);
      return;
    }
    if (activeId.startsWith('palette-role:') && overId.startsWith('member:')) {
      const roleName = activeId.slice('palette-role:'.length);
      const memberId = overId.slice('member:'.length).split('@')[0];
      handleChangeRole(memberId, roleName as SpaceRole);
      return;
    }
  }, [addMemberToRoom, handleChangeRole]);

  // 1171b: Verfügbare Empfänger-Rollen für das Melden-Sheet. Built-in
  // („founder", „admin") + alle Custom-Rollen, die im Raum existieren.
  const getTargetRoles = (space: Space): { id: string; label: string }[] => {
    const builtin: { id: string; label: string }[] = [
      { id: "founder", label: t("spaces.role_founder") },
      { id: "admin", label: t("spaces.role_admin") },
    ];
    const custom = (space.customRoles ?? []).map(cr => ({ id: cr.name, label: cr.name }));
    return [...builtin, ...custom];
  };

  // 1171b: Wer ist Empfänger einer Rolle? 187i: Rollen-Mitgliedschaft prüft jetzt
  // die ganze Rollen-Liste (multi-role) — `memberHasRole` aus spaces-domain.

  const openReportMessage = (msg: SpaceChatMessage, channelId: string) => {
    const preview = (msg.text ?? msg.fileName ?? "").slice(0, 200);
    setReportSent(false);
    setReportSheet({ type: "message", targetId: msg.id, channelId, preview });
    setReportTargetRole("founder");
    setReportAnonymous(false);
    setReportNote("");
  };

  const openReportMember = (deviceId: string) => {
    setReportSent(false);
    setReportSheet({ type: "member", targetId: deviceId });
    setReportTargetRole("founder");
    setReportAnonymous(false);
    setReportNote("");
  };

  const submitReport = () => {
    if (!selectedSpace || !identity || !reportSheet) return;
    const report: SpaceReport = {
      id: `rep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      spaceId: selectedSpace.id,
      type: reportSheet.type,
      targetId: reportSheet.targetId,
      channelId: reportSheet.channelId,
      // 238b: Bei anonymer Meldung die echte Aregoland-ID NICHT mitspeichern/
      // -senden. Sonst reist sie im SpaceReport zum Empfänger und liegt dort
      // (über Entwicklerwerkzeuge auslesbar) im localStorage — die UI blendet
      // nur den Namen aus. undefined fällt bei JSON.stringify automatisch raus.
      reporterId: reportAnonymous ? undefined : identity.deviceId,
      reporterAnonymous: reportAnonymous,
      targetRoleId: reportTargetRole,
      note: reportNote.trim() || undefined,
      createdAt: new Date().toISOString(),
      preview: reportSheet.preview,
    };
    const updated = {
      ...selectedSpace,
      reports: [...(selectedSpace.reports ?? []), report],
    };
    updateSpace(updated);
    // Sync an alle Mitglieder mit der Empfänger-Rolle. Mitglieder, die einen
    // anderen Raum-Stand haben, ziehen über die Gossip-Probe nach — wir pushen
    // hier nur einen direkten Hinweis, damit der Empfänger sofort eine Notif
    // sieht (siehe space_sync-Handler in App.tsx).
    // 238b: Payload pro Empfänger bauen — buildSyncPayload filtert die
    // Meldungen auf die Ziel-Rolle des jeweiligen Empfängers, damit kein
    // Mitglied fremde Meldungen erhält.
    const recipients = selectedSpace.members.filter(m => memberHasRole(m, reportTargetRole) && m.deviceId !== identity.deviceId);
    for (const r of recipients) {
      void sendSpaceSyncTo(r.deviceId, updated);
    }
    // 873i: Eine Meldung soll die zuständigen Moderatoren auch bei geschlossener
    // App erreichen — vorher erfuhren sie es nur, wenn sie gerade online waren.
    wakeSpaceMembers(identity, updated, { important: recipients.map(r => r.deviceId) });
    setReportSent(true);
  };

  const handleMarkReportSeen = (reportId: string) => {
    markReportSeen(reportId);
    setReportSeenBump(b => b + 1);
  };

  const handleOpenReportTarget = (report: SpaceReport) => {
    if (!selectedSpace) return;
    if (report.type === "message" && report.channelId) {
      const houseChannel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
      if (houseChannel) {
        setActiveTab("chats");
        setOpenRoom(null);
        setSpaceChatHighlightId(report.targetId);
        // handleOpenChannel ist später im File definiert; hier reicht der
        // pending-Open-Mechanismus aus dem deepLink-Pfad.
        setPendingChannelOpenId(houseChannel.id);
        return;
      }
      // 238c: Raum-Kanal-Nachrichten. Der gemeldete Kanal liegt nicht auf
      // Haus-Ebene, sondern in einem Raum (space.rooms[].channels). Den Raum
      // öffnen, damit der pending-Open-Mechanismus den Kanal-Chat anzeigt und
      // die Zurück-Navigation im Raum-Kontext bleibt.
      const room = (selectedSpace.rooms ?? []).find(r => (r.channels ?? []).some(c => c.id === report.channelId));
      if (room) {
        setActiveTab("chats");
        setRoomSubTab("chats");
        setOpenRoom(room);
        setSpaceChatHighlightId(report.targetId);
        setPendingChannelOpenId(report.channelId);
      }
    } else if (report.type === "member") {
      // Sprung in den Mitglieder-Tab. Eigenes Mitglieds-Detail-Aufklappen
      // bleibt dem Nutzer überlassen (EntityManagerRow rendert die Liste).
      setActiveTab("members");
    }
  };

  // 1176: Soft-Block-Flow ab Meldungen-Tab. Step 1 — Bagatell-Hinweis öffnen.
  // Soll Moderatoren vor Überreaktion bei Bagatellen schützen.
  const handleOpenSoftBlockBagatelle = (report: SpaceReport) => {
    setSoftBlockBagatelle({ report });
  };

  // Step 2 — Bagatell-Banner bestätigt → Sheet öffnen. Lädt die Stufen-
  // Empfehlung (Counter über 30d/90d) und setzt Defaults entsprechend.
  const handleProceedToSoftBlockSheet = async (report: SpaceReport) => {
    setSoftBlockBagatelle(null);
    if (!identity) return;
    const softBlockAuth = { callerId: identity.deviceId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    if (report.type === "member") {
      // Member-Report: Ziel ist der gemeldete deviceId.
      const targetUser = report.targetId;
      setSoftBlockSheet({ report });
      setSoftBlockScope('space-post');
      setSoftBlockReason("");
      const { suggestion } = await listSoftBlocks(targetUser, softBlockAuth);
      setSoftBlockSuggestion(suggestion);
      setSoftBlockDays(suggestion.days);
      return;
    }
    // Nachrichten-Report: gemeldet ist die Nachricht, gesperrt wird der
    // Verfasser. Verfasser = senderId der Nachricht.
    if (!selectedSpace) return;
    const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
    if (!channel) return;
    const messages = loadSpaceChatMessages(channel.id);
    const targetMsg = messages.find(m => m.id === report.targetId);
    if (!targetMsg) {
      setModerationError({ reportId: report.id, text: t('spaces.softBlockMessageMissing') });
      return;
    }
    const targetUser = targetMsg.authorId;
    setModerationError(null);
    setSoftBlockSheet({ report });
    setSoftBlockScope('space-post');
    setSoftBlockReason("");
    const { suggestion } = await listSoftBlocks(targetUser, softBlockAuth);
    setSoftBlockSuggestion(suggestion);
    setSoftBlockDays(suggestion.days);
  };

  // Step 3 — Submit. Schreibt den Block server-seitig und merkt ihn lokal
  // pro Report (für den „bearbeitet"-Status im Meldungen-Tab).
  const handleSubmitSoftBlock = async () => {
    if (!softBlockSheet || !selectedSpace || !identity) return;
    setSoftBlockError(null);
    const report = softBlockSheet.report;

    let targetUser: string | null = null;
    if (report.type === "member") {
      targetUser = report.targetId;
    } else if (report.type === "message" && report.channelId) {
      const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
      if (channel) {
        const messages = loadSpaceChatMessages(channel.id);
        const targetMsg = messages.find(m => m.id === report.targetId);
        if (targetMsg) targetUser = targetMsg.authorId;
      }
    }
    if (!targetUser) {
      setSoftBlockError(t('spaces.softBlockMessageMissing'));
      return;
    }

    const block = await setSoftBlock({
      device_id: targetUser,
      scope: softBlockScope,
      scope_target: selectedSpace.id,
      reason: softBlockReason.trim(),
      duration_days: Math.max(1, Math.min(90, softBlockDays | 0)),
      set_by: identity.deviceId,
    }, { callerId: identity.deviceId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    if (!block) {
      setSoftBlockError(t('spaces.softBlockFailed'));
      return;
    }
    setSoftBlocksByReport(prev => ({ ...prev, [report.id]: block }));
    setSpaceSoftBlocks(prev => {
      const list = prev[selectedSpace.id] ?? [];
      return { ...prev, [selectedSpace.id]: [block, ...list] };
    });
    // Kein Erfolgs-Toast: die Meldung trägt ab jetzt sichtbar den Sperr-Block
    // („Gesperrt bis …" samt Aufheben-Knopf) — das ist die Rückmeldung.
    setSoftBlockSheet(null);
    setSoftBlockSuggestion(null);
  };

  // Widerruf eines gesetzten Blocks aus dem Meldungen-Tab.
  const handleRevokeSoftBlock = async (report: SpaceReport, block: SoftBlock) => {
    if (!identity) return;
    const ok = await revokeSoftBlock(block.id, identity.deviceId, { callerId: identity.deviceId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    if (!ok) {
      setModerationError({ reportId: report.id, text: t('spaces.softBlockRevokeFailed') });
      return;
    }
    setSoftBlocksByReport(prev => {
      const next = { ...prev };
      delete next[report.id];
      return next;
    });
    if (selectedSpace) {
      setSpaceSoftBlocks(prev => ({
        ...prev,
        [selectedSpace.id]: (prev[selectedSpace.id] ?? []).filter(b => b.id !== block.id),
      }));
    }
    // Kein Erfolgs-Toast: der Sperr-Block verschwindet aus der Meldung.
    setModerationError(null);
  };

  // 1208: Permanent-Bann — Step 1: Bagatell-Hinweis öffnen.
  const handleOpenPermanentBanBagatelle = (report: SpaceReport) => {
    setPermanentBanBagatelle({ report });
  };

  // Step 2: Bagatell-Banner bestätigt → Target-User ermitteln und Sheet öffnen.
  const handleProceedToPermanentBanSheet = (report: SpaceReport) => {
    setPermanentBanBagatelle(null);
    let targetUser: string | null = null;
    if (report.type === "member") {
      targetUser = report.targetId;
    } else if (report.type === "message" && report.channelId && selectedSpace) {
      const channel = (selectedSpace.channels ?? []).find(c => c.id === report.channelId);
      if (channel) {
        const messages = loadSpaceChatMessages(channel.id);
        const targetMsg = messages.find(m => m.id === report.targetId);
        if (targetMsg) targetUser = targetMsg.authorId;
      }
    }
    if (!targetUser) {
      setModerationError({ reportId: report.id, text: t('spaces.permanentBanMessageMissing') });
      return;
    }
    setModerationError(null);
    setPermanentBanError(null);
    setPermanentBanReason("");
    setPermanentBanSheet({ report, targetId: targetUser });
  };

  // Step 3: Submit. Schreibt den Bann server-seitig (mit EUDI-Hash-Spiegelung)
  // und merkt ihn lokal pro Report für den „bearbeitet"-Status im Tab.
  const handleSubmitPermanentBan = async () => {
    if (!permanentBanSheet || !selectedSpace || !identity) return;
    setPermanentBanError(null);
    const { report, targetId } = permanentBanSheet;
    const ban = await setSpaceBan({
      space_id: selectedSpace.id,
      device_id: targetId,
      reason: permanentBanReason.trim(),
      set_by: identity.deviceId,
    }, { callerId: identity.deviceId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    if (!ban) {
      setPermanentBanError(t('spaces.permanentBanFailed'));
      return;
    }
    setPermanentBansByReport(prev => ({ ...prev, [report.id]: ban }));
    setSpacePermanentBans(prev => {
      const list = prev[selectedSpace.id] ?? [];
      return { ...prev, [selectedSpace.id]: [ban, ...list.filter(b => b.id !== ban.id)] };
    });
    // Kein Erfolgs-Toast: die Meldung trägt ab jetzt den Bann-Block.
    setPermanentBanSheet(null);
  };

  const handleRevokePermanentBan = async (report: SpaceReport, ban: SpaceBan) => {
    if (!identity) return;
    const ok = await revokeSpaceBan(ban.id, identity.deviceId, { callerId: identity.deviceId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
    if (!ok) {
      setModerationError({ reportId: report.id, text: t('spaces.permanentBanRevokeFailed') });
      return;
    }
    setPermanentBansByReport(prev => {
      const next = { ...prev };
      delete next[report.id];
      return next;
    });
    if (selectedSpace) {
      setSpacePermanentBans(prev => ({
        ...prev,
        [selectedSpace.id]: (prev[selectedSpace.id] ?? []).filter(b => b.id !== ban.id),
      }));
    }
    // Kein Erfolgs-Toast: der Bann-Block verschwindet aus der Meldung.
    setModerationError(null);
  };

  /**
   * Card 6.99: Den Rauswurf unterschreiben und verteilen. Der Betroffene räumt
   * daraufhin sein Haus selbst — die Mitteilung befiehlt das nicht, sie stellt
   * nur die Tatsache fest (Aras 1131q: kein Fern-Löschbefehl).
   *
   * Best-effort und BEWUSST ohne Abbruch: scheitert das Unterschreiben (kein
   * Konto-Schlüssel, Touch abgebrochen), bleibt es beim alten Verhalten — der
   * Betroffene ist raus, räumt aber nicht auf. Anders als beim Haus-Tod wäre
   * „dann eben gar nicht entfernen" hier der schlechtere Ausgang.
   *
   * NACHEINANDER, nicht parallel: `allowTouch` legt das Konto-Zertifikat beim
   * ERSTEN Aufruf an (auf einem Fingerabdruck-Konto mit einem Touch), die
   * weiteren nehmen es fertig vom Stapel. Liefen die Unterschriften parallel,
   * verlangte das Sammel-Aufräumen einen Fingerabdruck pro Person.
   */
  const signAndSendRemoval = async (
    space: Space,
    removedDeviceIds: readonly string[],
    membersAfter: readonly SpaceMember[],
  ) => {
    if (!identity?.deviceId || !space.founderId) return;
    const myMember = space.members.find(m => memberHasDevice(m, identity.deviceId));
    const myGrant = myMember?.roleGrant ?? null;
    for (const deviceId of removedDeviceIds) {
      if (!deviceId || deviceId === space.founderId) continue;
      try {
        const removal = await createSpaceRemoval({
          spaceId: space.id,
          removedDeviceId: deviceId,
          founderId: space.founderId,
          myGrant,
          allowTouch: true,
        });
        if (!removal) continue;
        // 1221: Die Geräte des Betroffenen aus dem Stand VOR dem Entfernen —
        // danach ist seine Zeile weg und niemand fände sie mehr.
        const removedRow = space.members.find(m => m.deviceId === deviceId);
        await broadcastSpaceRemoval({
          removal,
          members: membersAfter,
          myDeviceId: identity.deviceId,
          removedDevices: removedRow ? memberDeviceIds(removedRow) : undefined,
        });
      } catch (err) {
        console.warn("[space-removal] Rauswurf-Mitteilung fehlgeschlagen", err);
      }
    }
  };

  const handleRemoveMember = (deviceId: string) => {
    if (!selectedSpace) return;
    const updated = {
      ...selectedSpace,
      members: selectedSpace.members.filter(m => m.deviceId !== deviceId),
      // Entfernungs-Tombstone: macht die Entfernung im Sync explizit. Ohne ihn
      // wäre sie nur als Abwesenheit codiert und ununterscheidbar von „Sender
      // kennt den Beitritt nicht" — der Union-Merge (`mergeSpaceRoster`) würde
      // den Entfernten auf den anderen Geräten behalten, und ein Peer-Stand,
      // der den Kick noch nicht kennt, könnte ihn hier wiederbeleben.
      removedMembers: addRemovedMember(selectedSpace.removedMembers, deviceId, new Date().toISOString()),
    };
    updateSpace(updated);
    // Card 6.99: … und die unterschriebene Mitteilung hinterher, damit das Gerät
    // des Entfernten die Haus-Daten wegräumen kann.
    void signAndSendRemoval(selectedSpace, [deviceId], updated.members);
    // 1175c: nach Austritt eines Mitglieds rotieren bestehende Mitglieder ihren
    // eigenen Sender-Key und verteilen ihn neu — das ausgetretene Mitglied
    // kann ab jetzt keine neuen Nachrichten mehr entschlüsseln (Forward Secrecy
    // gegenüber dem ausgetretenen Teilnehmer).
    // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
    // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
    if (identity) {
      reconcileSpaceSenderKeys({
        myDeviceId: identity.deviceId,
        spaceId: updated.id,
        channels: updated.channels,
        members: updated.members,
        rotate: true,
      }).catch(err => console.warn("[sender-keys] rotate after remove failed", err));
      // 586be: In MLS-Räumen (>= Schwelle) reicht der Sender-Key-Rotate nicht —
      // dort verschlüsselt MLS, nicht Sender Keys. Damit das ausgetretene Gerät
      // ab sofort keine neuen Raum-Nachrichten mehr entschlüsseln kann (Forward
      // Secrecy), muss ein MLS-Remove-Commit raus. reconcileMlsMembershipForSpace
      // gleicht den Soll (aktuelle Mitglieder) gegen die Tree-Leaves ab und
      // entfernt das ausgetretene Leaf via Remove-Commit (Epoch-Rotation). Der
      // Aufruf self-gated: für Sender-Key-Räume ein No-Op (not_mls). Der
      // 3-Min-Tick + Spaces-Effekt sind der Sicherungs-Nachzug.
      if (getActiveEncryptionMode(updated) === 'mls') {
        reconcileMlsMembershipForSpace({ space: updated, identity }).catch(err =>
          console.warn("[mls/586be] remove-reconcile after member removal failed", err),
        );
      }
    }
  };

  // 903: „Zuletzt hier" — das Lebenszeichen in Alltagsdeutsch. Grob gerundet
  // (heute/gestern/Tage/Monate/Jahre): der Stempel wird nur alle 6h
  // aufgefrischt, eine Uhrzeit wäre gelogene Genauigkeit. Ohne Stempel steht
  // „unbekannt", NICHT „nie" — das Mitglied kann vor der Einführung aktiv
  // gewesen sein. Die drei Abstands-Texte laufen über `count` (i18n-Mehrzahl),
  // sonst stünde bei einem Monat „vor 1 Monaten".
  const formatLastSeen = (member: { lastSeen?: string }) => {
    const days = daysSinceLastSeen(member);
    if (days === null) return t('spaces.lastSeenUnknown');
    if (days === 0) return t('spaces.lastSeenToday');
    if (days === 1) return t('spaces.lastSeenYesterday');
    if (days < 31) return t('spaces.lastSeenDays', { count: days });
    if (days < 365) return t('spaces.lastSeenMonths', { count: Math.floor(days / 30) });
    return t('spaces.lastSeenYears', { count: Math.floor(days / 365) });
  };

  // 903: Inaktive in EINEM Zug aufräumen — pro Person Gast oder Entfernen.
  // Bewusst NICHT `handleChangeRole`/`handleRemoveMember` je Person in einer
  // Schleife: das wären N Versions-Sprünge, N Probe-Broadcasts, N Neuigkeiten-
  // Posts und N Sender-Key-Rotationen für einen einzigen Vorgang. Hier: eine
  // Rechnung, ein `updateSpace`, eine Rotation, ein Abgleich.
  // `visibleIds` sind die Personen, die im Blatt gerade WIRKLICH standen — eine
  // Entscheidung zu jemandem, der durch einen Zeitraum-Wechsel aus der Liste
  // gefallen ist, darf nicht unsichtbar mitlaufen.
  const handleCleanupInactive = async (visibleIds: string[]) => {
    if (!selectedSpace || !identity) return;
    const visible = new Set(visibleIds);
    const decisions: Record<string, CleanupAction> = {};
    for (const [id, action] of Object.entries(cleanupDecisions)) {
      if (action !== 'keep' && visible.has(id)) decisions[id] = action;
    }
    if (Object.keys(decisions).length === 0) return;
    setCleanupBusy(true);
    try {
      const result = applyMemberCleanup({
        members: selectedSpace.members,
        removedMembers: selectedSpace.removedMembers,
        decisions,
        founderId: selectedSpace.founderId,
        heirOrder: selectedSpace.heirOrder,
        selfDeviceId: identity.deviceId,
      });
      if (result.guestIds.length === 0 && result.removedIds.length === 0) return;

      // 863: Für jede Herabstufung einen frischen, signierten Rollen-Nachweis —
      // ohne ihn verwerfen die anderen Geräte die Änderung und grandfathern die
      // alte Rolle. Der Fingerabdruck (falls das Konto-Zertifikat noch fehlt)
      // wird höchstens EINMAL verlangt: `ensureAccountKeyCert` legt es beim
      // ersten Aufruf an, die weiteren nehmen es fertig vom Stapel.
      let members = result.members;
      for (const id of result.guestIds) {
        members = await attachRoleGrant(selectedSpace, members, id);
      }

      const updated: Space = { ...selectedSpace, members, removedMembers: result.removedMembers };
      updateSpace(updated);

      // Card 6.99: Jeder Entfernte bekommt seine unterschriebene Mitteilung —
      // auch aus dem Sammel-Aufräumen heraus. Sonst räumte nur auf, wer einzeln
      // entfernt wurde.
      if (result.removedIds.length > 0) {
        void signAndSendRemoval(selectedSpace, result.removedIds, updated.members);
      }

      // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
      // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
      if (identity) {
        if (result.removedIds.length > 0) {
          // Austritt: alle verbliebenen Mitglieder bekommen frische Sender-Keys,
          // damit die Entfernten nichts Neues mehr mitlesen (Forward Secrecy).
          // Deckt die Herabstufungen mit ab — der Abgleich geht gegen den
          // FERTIGEN Mitglieder-/Kanal-Stand, nicht gegen einzelne Personen.
          reconcileSpaceSenderKeys({
            myDeviceId: identity.deviceId,
            spaceId: updated.id,
            channels: updated.channels,
            members: updated.members,
            rotate: true,
          }).catch(err => console.warn("[sender-keys] rotate after cleanup failed", err));
          if (getActiveEncryptionMode(updated) === 'mls') {
            reconcileMlsMembershipForSpace({ space: updated, identity }).catch(err =>
              console.warn("[mls] remove-reconcile after cleanup failed", err),
            );
          }
        } else {
          // Nur Herabstufungen: rotiert gezielt die Kanäle, deren Lese-Kreis sich
          // durch die neuen Rollen verkleinert hat.
          rotateSenderKeysForRevokedReaders({
            myDeviceId: identity.deviceId,
            spaceId: updated.id,
            before: { channels: selectedSpace.channels, members: selectedSpace.members },
            after: { channels: updated.channels, members: updated.members },
          }).catch(err => console.warn("[sender-keys] rotate after downgrade failed", err));
        }
      }

      // Herabgestufte direkt anfunken, damit sie ihre neue Rolle sofort sehen.
      // Entfernte bekommen nichts: `buildSyncPayload` filtert sie ohnehin aus
      // dem Roster: ihre Entfernung reist als Tombstone zu den Verbliebenen.
      for (const id of result.guestIds) {
        if (id !== identity.deviceId) void sendSpaceSyncTo(id, updated);
      }

      setCleanupDecisions({});
      setCleanupResult(t('spaces.cleanupDone', { guests: result.guestIds.length, removed: result.removedIds.length }));
    } finally {
      setCleanupBusy(false);
    }
  };

  const registerInviteToRegistry = async (space: Space, role: SpaceRole, ttlMs: number) => {
    if (!identity) return;
    setInviteCodeLoading(true);
    setInviteShortCode("");
    setInviteCodeError(null);
    try {
      const expiresAt = ttlMs >= 365 * 24 * 60 * 60 * 1000 ? null : new Date(Date.now() + ttlMs).toISOString();
      // 366u (Grundsatz „Server nur Ciphertext"): Haus-Name + Gründer-Name lagen
      // früher im Klartext in der invite_registry des Servers. Jetzt erzeugt der
      // Client den Code selbst, leitet daraus einen Schlüssel ab und sealt die
      // Namen (`enc:sc1:`, short-code-crypto). Der Server speichert nur Ciphertext;
      // die Klartext-Felder reisen leer mit. Der Einlöser tippt/scannt den Code
      // und entsiegelt damit. (Identisches Muster wie der 6-Zeichen-Kurzcode 366x.)
      const sealedContent = JSON.stringify({ spaceName: space.name, founderName: identity.displayName });
      // 1137: Eigentümer-Nachweis. EINMAL signieren, bevor die Kollisions-Schleife
      // losläuft — der Code steht bewusst nicht im Signier-String, sonst
      // verlangte jeder der bis zu 5 Versuche bei einem Touch-Konto einen eigenen
      // Fingerabdruck (dieses Panel holt sich seinen Code beim Öffnen von selbst).
      const auth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
      const timestamp = Date.now();
      // 1173: Das Signieren hat einen EIGENEN catch. Steckte es weiter im großen
      // try, wäre ein abgebrochener Fingerabdruck von einem toten Netz nicht mehr
      // zu unterscheiden — und der Nutzer läse „Server nicht erreichbar", obwohl
      // nur seine Bestätigung fehlt (P14: der Grund muss stimmen).
      let signature: string;
      try {
        signature = await signData(auth.signingKey, inviteCreateCanonical(space.id, identity.deviceId, timestamp));
      } catch {
        setInviteCodeError("sign");
        setInviteCodeLoading(false);
        return;
      }
      // 1133i: Kinder-Haus → Vor-Ort-QR statt Kurzcode. Weiß dieses Gerät die
      // Stufen-Menge noch nicht, fängt es beim Kurzcode an und stellt um, sobald
      // der Server `qr_only` sagt — entschieden wird dort, nicht hier.
      let qrOnly = spaceNeedsQrInvite(space);
      // Bis zu 5 Versuche bei (sehr seltener) Code-Kollision (Server antwortet 409).
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = qrOnly ? generateQrInviteToken() : generateInviteCode();
        const sealed = await encryptStringWithCode(code, sealedContent);
        const res = await postInviteCode({
          spaceId: space.id,
          role,
          founderId: identity.deviceId,
          expiresAt,
          // 1133i: Beim Vor-Ort-QR ist die Einmal-Verwendung Pflicht — der Server
          // erzwingt sie ohnehin, hier steht sie, damit die Anfrage die Wahrheit sagt.
          singleUse: qrOnly,
          code,
          sealed,
          // Aufgabe 415: Beitritts-Anforderung am Kurzcode mitführen, damit der
          // Einlöser sie VOR dem Beitritt sieht (Default 'displayName').
          joinIdentity: space.joinIdentityRequirement ?? 'displayName',
        }, auth, { signature, timestamp });
        if (res.status === 409) { setInviteCodeError("retry"); continue; } // Kollision → neuer Code
        // 1133i: Der Server kennt die Stufe des Hauses sicher, dieses Gerät nur
        // vielleicht. Sagt er `qr_only`, war die Vermutung oben zu lasch —
        // einmal umstellen und denselben Weg mit dem langen Token gehen.
        if (!res.ok && res.error === 'qr_only' && !qrOnly) { qrOnly = true; continue; }
        if (res.ok) {
          const finalCode = res.code ?? code;
          setInviteShortCode(finalCode);
          // QR enthält nur den Kurzcode
          setInviteEncoded(finalCode);
          setInviteQrOnly(qrOnly);
          setInviteCodeError(null);
        } else {
          // 1173: `status: 0` heißt, die Anfrage kam gar nicht erst an — nur DAS
          // ist „Server nicht erreichbar". Jede andere Antwort hat der Server
          // selbst geschickt: er ist erreichbar und sagt Nein (401 Signatur,
          // 403 FSK-Riegel, 400 fehlende Angaben).
          setInviteCodeError(res.status === 0 ? "offline" : "denied");
        }
        break;
      }
    } catch {
      // 1173: Hierher kommt nur noch, was NEBEN dem Signieren und dem Aufruf
      // schiefgeht (Sealen des Namens-Blobs, Code-Erzeugung). Das ist kein
      // Netz-Problem, also wird auch keines behauptet.
      setInviteCodeError("retry");
    }
    setInviteCodeLoading(false);
  };

  const handleOpenInvite = () => {
    if (!selectedSpace) return;
    setSettingsInviteOpen(true);
    setSettingsOpen({}); // Single-Open: andere offene Sektion schließt sich
    setActiveTab("settings");
    registerInviteToRegistry(selectedSpace, inviteRole, getInviteTtlMs());
  };

  const regenerateInvite = (role?: SpaceRole, ttlId?: string) => {
    if (!selectedSpace) return;
    const r = role ?? inviteRole;
    const oldId = ttlId ?? inviteTtlId;
    let finalTtlId = oldId;
    if (isHighRole(r) && (oldId === "unlimited")) finalTtlId = "30d";
    if (ttlId !== finalTtlId) setInviteTtlId(finalTtlId);
    const ms = finalTtlId === "custom"
      ? (customTtlUnit === "hours"
          ? parseInt(customTtlValue || "1") * 60 * 60 * 1000
          : parseInt(customTtlValue || "1") * 24 * 60 * 60 * 1000)
      : INVITE_TTLS.find(t => t.id === finalTtlId)?.ms ?? 24 * 60 * 60 * 1000;
    registerInviteToRegistry(selectedSpace, r, ms);
  };

  const handleCreatePost = () => {
    if (!selectedSpace || !identity || !postTitle.trim()) return;
    if (postBadge === "event" && !postEventDate) return;
    const myRole = selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId))?.role ?? "guest";
    const post: SpacePost = {
      id: `post-${Date.now().toString(36)}`,
      authorId: identity.deviceId,
      authorName: identity.displayName,
      authorRole: myRole,
      title: postTitle.trim(),
      text: postText.trim(),
      badge: postBadge,
      pinned: postPinned,
      public: postPublic,
      upvotes: [],
      comments: [],
      createdAt: new Date().toISOString(),
      ...(postBadge === "event" ? {
        eventDate: postEventDate,
        eventTime: postEventTime,
        eventLocation: postEventLocation.trim() || undefined,
        rsvp: {},
      } : {}),
    };
    const updated = { ...selectedSpace, posts: [post, ...(selectedSpace.posts ?? [])] };
    updateSpace(updated);
    // Push notification for events — 873i: folgt jetzt Master + Kategorie
    // „Haus & Räume" + pro-Haus-Modus (vorher nur die Browser-Erlaubnis).
    if (postBadge === "event" && spaceEventAllowed(selectedSpace.id, 'important')) {
      const postD = decideNotif('spaces', { chatId: selectedSpace.id });
      if (postD.show) {
        postAppNotification(selectedSpace.name, {
          body: `${t('spaces.newEvent')}: ${postTitle.trim()}`,
          icon: "/favicon.ico",
          tag: `aregoland-event-${post.id}`,
          silent: !postD.sound,
        }, targetForSpace(selectedSpace.id));
      }
    }
    // 873i: News/Ankündigung/Termin gezielt an die Mitglieder wecken — das ist
    // das Wichtige aus einem Haus (selten, darum kein Sturm). Nur an die, die den
    // Beitrag sehen dürfen. Der Deckel hält das Server-Limit ein; der Rest erfährt
    // es beim nächsten Öffnen des Hauses.
    wakeSpaceMembers(identity, updated, { important: postWakeTargets(updated, post) });
    // Aufgabe 1082: Calendar-Snapshot an alle Subscriber dieses öffentlichen Raums pushen.
    if (postBadge === "event" && updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
    clearPostTitleDraft(); clearPostTextDraft(); setPostBadge("news"); setPostPinned(false); setPostPublic(false);
    setPostEventDate(""); setPostEventTime(""); setPostEventLocation("");
    setShowCreatePost(false);
  };

  // Aufgabe 1082: schiebt aktuellen Event-Snapshot eines öffentlichen Raums
  // an den Server. Wird nach Post-Create/Edit/Delete von Event-Posts aufgerufen.
  const maybeBroadcastSpaceCalendar = useCallback((space: Space) => {
    if (space.visibility !== "public") return;
    // Aufgabe 155b: nur der Gründer darf den Feed signiert ersetzen.
    if (!identity || space.founderId !== identity.deviceId) return;
    const events = (space.posts ?? [])
      .filter(p => p.badge === "event" && p.eventDate)
      .map(p => ({
        post_id: p.id,
        title: p.title,
        event_date: p.eventDate!,
        event_time: p.eventTime ?? null,
        event_location: p.eventLocation ?? null,
        description: p.text ?? null,
        // Aufgabe 1178b: public-Flag zum Server tunneln (steuert Sichtbarkeit
        // unter aregoland.eu/<slug>).
        public: !!p.public,
      }));
    broadcastSpaceCalendar(space.id, events, identity).catch(() => {});
  }, [identity]);

  // 213g: Reagieren-Recht (Liken/Kommentieren/Zusagen). Default (kein
  // `restrictReactions`) = jeder mit Identität, der den Beitrag sieht, darf
  // reagieren — heutiges Verhalten, auch Gäste im Vorraum. Schaltet der Gründer
  // die Beschränkung ein, dürfen nur Founder/Admin und Mitglieder mit einer
  // Rolle, die `reactNews` trägt. Wird sowohl für die UI-Sichtbarkeit der
  // Reaktions-Knöpfe als auch als Guard in den Handlern genutzt — Räume sind
  // P2P-Sync, daher muss die Prüfung auch ausserhalb der UI greifen (gleiches
  // Muster wie `canManageSpaceEvent`).
  const canReactInSpace = (): boolean => {
    if (!selectedSpace || !identity) return false;
    if (!selectedSpace.restrictReactions) return true;
    const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId));
    return memberGrantsPerm(myMember, selectedSpace.customRoles, "reactNews");
  };

  const handleUpvote = (postId: string) => {
    if (!selectedSpace || !identity) return;
    if (!canReactInSpace()) return;
    // 552h: Like-/Upvote-Zähler sind für nicht freigeschaltete Kind-Konten gesperrt
    // — auch der Aktions-Pfad (nicht nur die UI), da Räume P2P-synchronisiert sind.
    if (areChildRoomLikesBlocked()) return;
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => {
        if (p.id !== postId) return p;
        const has = p.upvotes.includes(identity.deviceId);
        return { ...p, upvotes: has ? p.upvotes.filter(id => id !== identity.deviceId) : [...p.upvotes, identity.deviceId] };
      }),
    };
    updateSpace(updated);
  };

  const handleAddComment = (postId: string) => {
    if (!selectedSpace || !identity) return;
    if (!canReactInSpace()) return;
    const text = (commentText[postId] ?? "").trim();
    if (!text) return;
    const comment: SpaceComment = {
      id: `cmt-${Date.now().toString(36)}`,
      authorId: identity.deviceId,
      authorName: identity.displayName,
      text,
      createdAt: new Date().toISOString(),
    };
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => p.id === postId ? { ...p, comments: [...p.comments, comment] } : p),
    };
    updateSpace(updated);
    setCommentText(prev => ({ ...prev, [postId]: "" }));
  };

  const handleTogglePin = (postId: string) => {
    if (!selectedSpace) return;
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => p.id === postId ? { ...p, pinned: !p.pinned } : p),
    };
    updateSpace(updated);
  };

  const handleRsvp = (postId: string, response: "yes" | "no" | "maybe") => {
    if (!selectedSpace || !identity) return;
    if (!canReactInSpace()) return;
    const updated = {
      ...selectedSpace,
      posts: (selectedSpace.posts ?? []).map(p => {
        if (p.id !== postId) return p;
        const rsvp = { ...(p.rsvp ?? {}), [identity.deviceId]: response };
        return { ...p, rsvp };
      }),
    };
    updateSpace(updated);
  };

  const handleDeletePost = (postId: string) => {
    if (!selectedSpace) return;
    const removed = selectedSpace.posts.find(p => p.id === postId);
    const updated = { ...selectedSpace, posts: selectedSpace.posts.filter(p => p.id !== postId) };
    updateSpace(updated);
    // Aufgabe 1082: Event-Post aus öffentlichem Raum entfernt → Subscriber-Snapshot aktualisieren.
    if (removed?.badge === "event" && updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
  };

  // 229b: Berechtigung für Termine-Bearbeiten/Löschen. Erlaubt für
  // founder/admin, Custom-Rollen mit createEvents-Recht und den Ersteller des
  // Termins. Wird sowohl für die UI-Sichtbarkeit (Edit-Formular + Papierkorb)
  // als auch als Guard in den Handlern genutzt — Räume sind P2P-Sync, daher
  // muss die Prüfung auch ausserhalb der UI greifen.
  const canManageSpaceEvent = (post: { authorId: string }): boolean => {
    if (!selectedSpace || !identity) return false;
    const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId));
    // 187j: createEvents zählt aus JEDER Rolle des Mitglieds (multi-role).
    return memberGrantsPerm(myMember, selectedSpace.customRoles, "createEvents") || post.authorId === identity.deviceId;
  };

  const handleDeleteSpaceEvent = (postId: string) => {
    if (!selectedSpace) return;
    const target = selectedSpace.posts.find(p => p.id === postId && p.badge === "event");
    if (!target || !canManageSpaceEvent(target)) return;
    handleDeletePost(postId);
  };

  // 1159b — Termine-Tab im Raum (Manager-Pattern). Schreibt in dieselbe
  // SpacePost-Liste wie der News-Tab, damit die 5.8-Layer-Mechanik
  // (Raum-Termine als Kalender-Layer) unverändert greift.
  const handleAddSpaceEvent = (input: { title: string; description: string; eventDate: string; eventTime: string; eventLocation: string; public?: boolean }, myRole: SpaceRole) => {
    if (!selectedSpace || !identity) return;
    if (!input.title.trim() || !input.eventDate) return;
    const post: SpacePost = {
      id: `post-${Date.now().toString(36)}`,
      authorId: identity.deviceId,
      authorName: identity.displayName,
      authorRole: myRole,
      title: input.title.trim(),
      text: input.description.trim(),
      badge: "event",
      pinned: false,
      public: input.public ?? false,
      upvotes: [],
      comments: [],
      createdAt: new Date().toISOString(),
      eventDate: input.eventDate,
      eventTime: input.eventTime,
      eventLocation: input.eventLocation.trim() || undefined,
      rsvp: {},
    };
    const updated = { ...selectedSpace, posts: [post, ...(selectedSpace.posts ?? [])] };
    updateSpace(updated);
    // 873i: gleiche Behandlung wie der Termin aus dem News-Tab — Master +
    // Kategorie „Haus & Räume" + pro-Haus-Modus, und die Mitglieder gezielt wecken.
    if (spaceEventAllowed(selectedSpace.id, 'important')) {
      const evD = decideNotif('spaces', { chatId: selectedSpace.id });
      if (evD.show) {
        postAppNotification(selectedSpace.name, {
          body: `${t('spaces.newEvent')}: ${post.title}`,
          icon: "/favicon.ico",
          tag: `aregoland-event-${post.id}`,
          silent: !evD.sound,
        }, targetForSpace(selectedSpace.id));
      }
    }
    wakeSpaceMembers(identity, updated, { important: postWakeTargets(updated, post) });
    if (updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
  };

  const handleUpdateSpaceEvent = (postId: string, input: { title: string; description: string; eventDate: string; eventTime: string; eventLocation: string; public?: boolean }) => {
    if (!selectedSpace) return;
    if (!input.title.trim() || !input.eventDate) return;
    // 229b: Berechtigung durchsetzen — nur founder/admin/createEvents oder Ersteller.
    const target = selectedSpace.posts.find(p => p.id === postId && p.badge === "event");
    if (!target || !canManageSpaceEvent(target)) return;
    const updated = {
      ...selectedSpace,
      posts: selectedSpace.posts.map(p => p.id === postId && p.badge === "event"
        ? {
            ...p,
            title: input.title.trim(),
            text: input.description.trim(),
            eventDate: input.eventDate,
            eventTime: input.eventTime,
            eventLocation: input.eventLocation.trim() || undefined,
            ...(input.public !== undefined ? { public: input.public } : {}),
          }
        : p),
    };
    updateSpace(updated);
    if (updated.visibility === "public") {
      maybeBroadcastSpaceCalendar(updated);
    }
  };

  /**
   * 1097: Der Gründer schließt sein Haus — es stirbt bei ALLEN.
   *
   * Reihenfolge und ihr Grund:
   *  1. Unterschreiben. Scheitert das, wird NICHT gelöscht (Toast) — genau wie
   *     bei der manuellen Gründer-Übergabe. Ein Tod, der nur auf diesem Gerät
   *     gilt, ist der Zustand, den dieses Deckblatt abschafft.
   *  2. Lokal ins Toten-Buch. Ab dieser Zeile greifen alle Sperren; das Haus
   *     sendet und empfängt nichts mehr.
   *  3. Verteilen (mit der Mitgliederliste von VOR dem Aufräumen — danach ist
   *     sie weg). Best-effort: wer offline ist, erfährt es über ein anderes
   *     Mitglied oder über die Antwort auf sein nächstes Paket.
   *  4. Verzeichnis-Eintrag abmelden (wie bisher) und lokal aufräumen.
   */
  const handleDeleteSpace = async (id: string) => {
    const space = spaces.find(s => s.id === id);
    // Nur der Gründer schließt. Die Oberfläche zeigt den Knopf ohnehin nur ihm;
    // der Riegel steht hier trotzdem, weil das Schließen unwiderruflich ist.
    if (!space || !identity || space.founderId !== identity.deviceId) return;
    setDeleteError(null);
    const death = await createSpaceDeath({ spaceId: id, allowTouch: true });
    if (!death) { setDeleteError(t('spaces.deleteSignFailed')); return; }
    recordSpaceDeath(death);
    void broadcastSpaceDeath({ death, members: space.members, myDeviceId: identity.deviceId });
    // 1153: Der Server soll das geschlossene Haus wirklich abbauen — Anker-Zeile,
    // AL-H-ID und alles übrige Haus-Gebundene. Bis dahin ging von hier nur der
    // VERZEICHNIS-Abgang raus, und der auch nur bei einem öffentlichen Haus; alles
    // andere blieb liegen, bis irgendwann das Konto des Gründers starb. Beim
    // Menschen räumt „Konto zurücksetzen" sofort — dasselbe schuldet ein Haus
    // seinem Gründer (Aras 1099b).
    //
    // Der Abbau schließt den Verzeichnis-Eintrag mit ein; `unregisterPublicSpace`
    // bleibt nur der Rückfall, falls der Aufruf nicht ankommt (kein Netz, älterer
    // Server) — dann geht wenigstens der öffentliche Eintrag. Beides
    // fire-and-forget: lokal ist das Haus ohnehin gleich zu, und der Gründer soll
    // nicht auf das Netz warten.
    const ownerAuth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    void purgeSpaceOnServer(id, identity.deviceId, ownerAuth).then((ok) => {
      if (!ok && space.visibility === "public") {
        unregisterPublicSpace(id, identity.deviceId, ownerAuth).catch(() => {});
      }
    }).catch(() => {});
    purgeSpaceLocally(id);
  };

  /**
   * 1097 / Card 6.98: Den lokalen Bestand eines Hauses wegräumen — ohne jede
   * Wirkung nach außen. Drei Verwender: der Gründer nach dem Schließen, ein
   * MITGLIED, das ein totes Haus aus seiner Liste nimmt, und der Rausgeworfene
   * (dort ruft der Empfangs-Pfad das Modul direkt, ohne Oberfläche).
   *
   * Das Räumen selbst liegt in `space-purge.ts` — eine Liste aller rund vierzig
   * Haus-Töpfe an EINER Stelle (S12). Hier bleibt nur, was zur Oberfläche gehört:
   * zurück in die Liste.
   */
  const purgeSpaceLocally = (id: string) => {
    void purgeSpaceData(id).catch(err => console.warn("[space-purge] Räumen fehlgeschlagen", err));
    // Die Lösch-Treppe zurück auf Stufe 0 — sonst stünde beim nächsten Haus,
    // dessen Einstellungen man öffnet, sofort die letzte Warnung da.
    setDeleteStep(0);
    setDeleteError(null);
    setView("list");
    setSelectedSpace(null);
  };

  // ── WebSocket für Space-Chat (mit Gossip Protocol) ──

  const connectToChannel = useCallback((channel: SpaceChannel) => {
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
    // 1097: In einem toten Haus wird nicht mehr geredet. Wir betreten den
    // Chat-Raum gar nicht erst — damit kann weder etwas hinaus (der Sende-Weg
    // braucht die offene Verbindung) noch etwas herein. Der Verlauf bleibt
    // lesbar, er liegt lokal.
    if (isSpaceDead(channel.spaceId)) return;
    // 870: Der Stück-Verkehr gehört zur Verbindung — alte Übertragungen enden
    // mit ihr. Was schon abgelegt ist, bleibt liegen und wird beim nächsten
    // Anlauf fortgesetzt.
    fileTransportRef.current?.dispose();
    fileTransportRef.current = null;

    // SeenSet initialisieren / hydrieren
    if (!seenSetsRef.current[channel.id]) {
      seenSetsRef.current[channel.id] = new SeenSet();
    }
    const seenSet = seenSetsRef.current[channel.id];
    const existingMsgs = loadSpaceChatMessages(channel.id);
    seenSet.hydrate(existingMsgs.map(m => m.id));

    // 831: Bremse gegen wiederholte Digest-Anfragen. Lebt an DIESER WS-Verbindung
    // (frisch je connectToChannel) — ein Reconnect setzt sie bewusst zurueck.
    const backfillThrottle = new BackfillThrottle();
    // 861: Bremse fuer den EMPFANG von Backfill-Frames — serialisiert die
    // Verarbeitung ueber alle Frames dieser Verbindung und deckelt die
    // Warteschlange (Details in gossip.ts). Ebenfalls per Verbindung.
    const backfillReceiveLimiter = new BackfillReceiveLimiter();
    // 883: Bremse fuer die Gossip-WEITERLEITUNG — deckelt, wie oft dieser Client
    // ueberhaupt als Verstaerker dient (Details in gossip.ts). Auch sie lebt an
    // DIESER Verbindung; ein Reconnect setzt sie bewusst zurueck.
    const gossipForwardGate = new GossipForwardGate();

    const roomId = `space-chat:${channel.spaceId}:${channel.id}`;
    const ws = new WebSocket(signalingWsUrl());

    // 870: Der Weg für große Dateien. Die Nachricht trägt nur den Abdruck, die
    // Bytes laufen gestückelt durch denselben WS-Raum — versiegelt wie jede
    // Kanal-Nachricht, der Relay sieht Chiffrat. Keine Größen-Grenze: weder
    // Absender noch Empfänger fassen die Datei je am Stück an.
    const fileTransport = new SpaceFileTransport({
      channelId: channel.id,
      myDeviceId: identity?.deviceId ?? "",
      send: (frame) => {
        if (ws.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(frame));
        return true;
      },
      bufferedAmount: () => ws.bufferedAmount,
      seal: {
        channelId: channel.id,
        mlsSpaceId: selectedSpace && getActiveEncryptionMode(selectedSpace) === 'mls'
          ? selectedSpace.id
          : undefined,
      },
      onProgress: (msgId, done, total) => {
        setFileProgress(prev => ({ ...prev, [msgId]: { done, total } }));
      },
      onComplete: (msgId) => {
        setFileProgress(prev => { const next = { ...prev }; delete next[msgId]; return next; });
      },
      onFailed: (msgId) => {
        setFileProgress(prev => { const next = { ...prev }; delete next[msgId]; return next; });
      },
      // 870r: Passt gar nicht hierher. Kein Fehler im Ablauf — eine Tatsache,
      // die die Blase sagt, statt einen Knopf anzubieten, der nie zum Ziel führt.
      onTooBig: (msgId, blocker) => {
        setFileProgress(prev => { const next = { ...prev }; delete next[msgId]; return next; });
        setFileTooBig(prev => ({ ...prev, [msgId]: blocker }));
      },
    });
    fileTransportRef.current = fileTransport;

    // 664: `retry` = zweiter Anlauf aus dem Warte-Puffer, nachdem der
    // Sender-Key des Absenders eingetroffen ist — der SeenSet-Eintrag aus dem
    // Erst-Empfang darf den Anlauf dann nicht abwuergen.
    // 883: `onAdmitted` = die Gossip-Weiterleitung. Sie laeuft NUR aus diesem
    // Trichter heraus und erst, wenn die Zugangs-Pruefung die Nachricht
    // angenommen hat (Details am Aufruf unten). Backfill- und Retry-Pfad
    // uebergeben nichts und leiten damit — wie bisher — gar nicht weiter.
    const processIncomingMsg = async (
      incoming: SpaceChatMessage,
      opts?: { retry?: boolean; onAdmitted?: (admitted: SpaceChatMessage) => void },
    ) => {
      // Eingangstür zuerst — vor dem SeenSet, denn der greift schon auf `.id`
      // zu: der Backfill reicht durch, was im `messages`-Array steht, und das
      // muss nicht einmal ein Objekt sein. Hier ist der einzige Trichter, durch
      // den alle vier Empfangswege gehen (direkt, Gossip, Backfill, Warte-
      // Puffer-Retry) und hinter dem Warte-Puffer und Verlauf liegen.
      // Begründung im Detail bei `acceptIncomingWire` (space-chats.ts).
      //
      // `channel.id` ist dabei die Kanal-Bindung: dieser Trichter hängt an DIESER
      // WS-Verbindung, `channel` ist also der Kanal, aus dessen Raum der Frame
      // kam — die einzige vertrauenswürdige Quelle dafür, wohin die Nachricht
      // gehört. Was `msg.channelId` behauptet, ist Absender-Wort und wird nur
      // noch dagegen geprüft, nie mehr als Ziel genommen. Bewusst NICHT das
      // `channelId`-Feld eines Frames (z.B. `space-chat-backfill`): das ist
      // derselbe ungeprüfte Absender-Wert, nur eine Ebene höher.
      const msg = acceptIncomingWire(incoming, channel.id);
      if (!msg) {
        // Kein Wert von draußen ins Log — ein 5-MB-`channelId` wäre selbst die
        // nächste Bombe; der Raum-Kanal genügt zum Wiederfinden.
        console.warn("[space-chat] dropping message — malformed, oversized or from another channel", { channelId: channel.id });
        return;
      }
      if (!opts?.retry && seenSet.has(msg.id)) return;
      // 829: Zugangs-Pruefung VOR dem Entschluesseln UND vor dem Warte-Puffer.
      // Sie braucht nur authorId + lokale Mitglieder-Liste + writeRoles des
      // Kanals — nichts aus dem Ciphertext. Wer kein schreibberechtigtes
      // Mitglied ist, parkt gar nicht erst: der Warte-Puffer (missing_key, unten)
      // liegt HINTER diesem Gate, ein erfundener Absender oder Nur-Lese-Gast
      // faellt raus, bevor irgendetwas in den Speicher geht. Die Key-Bindung
      // (Public-Key hasht zur authorId) ist ebenfalls vorziehbar und wird
      // mitgenommen; die VOLLE Signatur nicht (ihr contentHash deckt den noch
      // verschluesselten Klartext) — dafuer sorgt das Byte-Budget des Puffers.
      // authorId ist ueber das Entschluesseln invariant (kein Feld von
      // `EncryptedPayload`), die Pruefung auf `msg` gilt also auch fuer `workMsg`.
      {
        const admitMember = selectedSpace?.members.find(m => memberHasDevice(m, msg.authorId));
        const admitRoles = admitMember ? memberRoleList(admitMember) : [];
        const admission = await admitToPendingDecrypt(msg, admitRoles, channel);
        if (admission !== "admit") {
          console.warn("[space-chat] rejecting message before buffering — not a member, no channel write access or key mismatch", {
            msgId: msg.id, channelId: msg.channelId, authorId: msg.authorId, admission,
          });
          // `key-mismatch` ist kryptografisch DAUERHAFT ungueltig (der Public-Key
          // hasht nicht zur authorId) — als gesehen markieren, das spart die
          // wiederholte Pruefung bei Gossip-Re-Floods. `not-writer` kann dagegen
          // VORUEBERGEHEND sein: die Mitglieder-Liste dieser ws-Closure ist evtl.
          // stale (sie stammt vom Kanal-Oeffnen; `connectToChannel` reconnectet
          // nicht bei Mitglieder-Aenderung), ein gerade beigetretenes Schreib-
          // Mitglied fehlt dann noch. Diese id NICHT als gesehen markieren, damit
          // ein Re-Flood/Backfill nach dem naechsten Member-Sync (frische Closure
          // beim Kanal-Reopen) sie erneut anliefern und dann akzeptieren kann.
          // Geparkt wird sie so oder so nicht — das Deckblatt-Ziel (kein Fluten
          // durch Nicht-Berechtigte) bleibt erfuellt; ein erfundener Absender
          // kostet nur einen billigen Re-Check (kein Krypto, kein Speicher).
          //
          // 1262: `not-member` wird aus DEMSELBEN Grund nicht als gesehen
          // vermerkt — nur ist der Grund hier das Gegenteil von stale. Die
          // Mitglieds-Frage liest LIVE (`judgeChannelSender`), ihr Nein gilt also
          // fuer JETZT; wird derselbe Mensch spaeter wieder aufgenommen, muss ein
          // erneuter Anlauf durchkommen duerfen. Ein Merker haette dieses „nein
          // von damals" fuer immer festgehalten.
          if (admission === "key-mismatch") seenSet.add(msg.id);
          return;
        }
      }
      // 883: HIER — und keinen Schritt frueher — darf weitergeleitet werden. Der
      // Forward stand vorher direkt im WS-Handler und lief SYNCHRON, waehrend
      // `processIncomingMsg` noch fire-and-forget in der Warteschlange hing: die
      // Weiterleitung geschah also, BEVOR die Zugangs-Pruefung den Absender
      // ablehnen konnte. Ein Nur-Lese-Peer mit Relay-Zugang konnte damit jeden
      // Schreiber-Client als Mesh-Verstaerker missbrauchen (der Relay faechert
      // an alle Raum-Peers, jeder Peer wiederholt bis MAX_HOP_COUNT →
      // O(Peers^Hops) aus EINEM Frame), obwohl gleich danach `not-writer`
      // dagegen entschied. Jetzt traegt die Weiterleitung dieselbe Berechtigung
      // wie das Verarbeiten. Was das Gate nicht abdeckt (ein Nur-Lese-Peer kann
      // eine fremde, echt signierte Nachricht mit frischer `id` zurueckwerfen —
      // die `id` ist nicht signatur-gedeckt), deckelt die Mengen-Bremse im
      // `forwardGossip` selbst; fuer den VERLAUF steht der Replay-Riegel gleich
      // darunter.
      opts?.onAdmitted?.(msg);
      // 936: Replay-Riegel. Genau der Fall, den das Gate oben durchlaesst: eine
      // FREMDE, echt signierte Nachricht mit frischer `id`. Sie kommt bis hier
      // sauber durch — der SeenSet ist blind (die id ist neu), der Autor IST
      // schreibberechtigt (es ist ja seine Nachricht), und die Signatur bleibt
      // gueltig, weil sie die `id` nicht deckt. Erst der Blick in den Verlauf
      // sieht es, und zwar ueber die Signatur-Bytes — die einzige Kennung, die
      // ein Weiterleiter kopieren, aber nicht neu erzeugen kann.
      //
      // HIER, vor dem Entschluesseln: `sig` ist ein Wire-Feld, der Riegel
      // braucht keinen Klartext. So kostet ein Replay-Sturm nur einen
      // Verlaufs-Vergleich statt AES-GCM + ECDSA je Frame. Und er faellt VOR
      // allem, was unten am Speichern haengt: sonst setzte ein Replay die
      // Kanal-Vorschau (`lastMessage`) neu und schoebe die Nachricht ueber den
      // Sicherheitsnetz-Append noch einmal ins Fenster.
      //
      // Legitime Nachlieferung bleibt unberuehrt: der Riegel greift nur, wenn
      // die Nachricht WIRKLICH schon im Verlauf steht. Ein Backfill, der sie
      // erstmals bringt, laeuft normal durch.
      if (isSpaceChatMessageStored(channel.id, msg)) {
        console.warn("[space-chat] dropping replayed message — already in history", {
          msgId: msg.id, channelId: msg.channelId, authorId: msg.authorId,
        });
        // Als gesehen merken wie in den anderen End-Zweigen: dieselbe id kostet
        // dann nicht noch einmal einen Verlaufs-Vergleich. Der Riegel selbst
        // haengt NICHT daran — er liest den Verlauf, ueberlebt also den
        // App-Neustart und die Verdraengung im gedeckelten SeenSet.
        seenSet.add(msg.id);
        // Liegt dieselbe id noch im Warte-Puffer (fruehes missing_key), raeumen:
        // ein spaeterer Retry-Lauf liefe sonst wieder bis hierher.
        removePendingDecrypt(channel.id, [msg.id]);
        return;
      }
      // 1175c: Falls die Nachricht E2E-verschluesselt ist, zuerst mit dem
      // empfangenen Sender-Key des Absenders entschluesseln. Sub a (ECDSA)
      // verifiziert hinterher gegen den Klartext-`contentHash`.
      let workMsg = msg;
      if (msg.mls && selectedSpace) {
        try {
          const registrationId = await getMlsRegistrationId();
          const { msg: decoded, result } = await decryptSpaceChatMessageMls({ msg, spaceId: selectedSpace.id, registrationId });
          if (result === 'decrypted') {
            workMsg = decoded;
          } else if (result === 'missing_state') {
            // 1253: nicht mehr verwerfen — parken wie beim fehlenden Sender-Key
            // (664). Dieses Gerät ist noch kein Leaf der Gruppe; sobald das
            // Welcome da ist, läuft der Warte-Puffer an
            // (`retryPendingDecrypt`, MLS_GROUPS_CHANGED_EVENT / Kanal-Öffnen)
            // und die Nachricht wird ganz normal verarbeitet. Verworfen hieß
            // hier: dauerhaft weg, und der Mensch erfuhr nichts davon — der
            // Wartehinweis über der Liste sagt es jetzt (P14).
            console.warn('[space-chat] buffering mls message — no local group state yet', { msgId: msg.id });
            if (addPendingDecrypt(channel.id, msg)) {
              seenSet.add(msg.id); // verhindert Gossip-Re-Flood; der Puffer haelt sie
            }
            return;
          } else if (result === 'failed') {
            console.warn('[space-chat] dropping mls message — decrypt failed', { msgId: msg.id });
            seenSet.add(msg.id);
            return;
          }
        } catch (err) {
          console.warn('[space-chat] mls decrypt error', err);
          seenSet.add(msg.id);
          return;
        }
      } else if (msg.enc) {
        const { msg: decoded, result } = await decryptSpaceChatMessage(msg);
        if (result === "missing_key") {
          // 664: nicht mehr endgueltig verwerfen — Wire-Form lokal puffern und
          // erneut anlaufen, sobald der Key-Share des Absenders eintrifft
          // (retryPendingDecrypt via subscribeSenderKeysChanged/Channel-Open).
          console.warn("[space-chat] buffering encrypted message — no sender key yet", {
            msgId: msg.id, channelId: msg.channelId, authorId: msg.authorId,
          });
          // 827: nur als gesehen markieren, wenn der Puffer die Nachricht
          // wirklich haelt. Haelt er sie NICHT (voller Speicher — den Toast
          // zeigt addPendingDecrypt selbst), bleibt die id draussen: ein
          // spaeterer Gossip-Re-Flood oder Backfill darf sie erneut anliefern,
          // dann klappt das Puffern vielleicht wieder. Keine Flut-Gefahr — die
          // Weiterleitung begrenzt der Hop-Count, nicht dieser Eintrag.
          if (addPendingDecrypt(channel.id, msg)) {
            seenSet.add(msg.id); // verhindert Gossip-Re-Flood; der Puffer haelt die Nachricht
          }
          return;
        }
        if (result === "failed") {
          console.warn("[space-chat] dropping encrypted message — decrypt failed", {
            msgId: msg.id, channelId: msg.channelId, authorId: msg.authorId,
          });
          seenSet.add(msg.id);
          return;
        }
        workMsg = decoded;
      }
      // Zweite Größen-Prüfung, jetzt am Klartext: die an der Eingangstür konnte
      // nur die Hülle messen — was im Ciphertext steckt, sieht sie nicht. Ein
      // 5-MB-`text` braucht zwar den Sender-Key des Autors (also ein echtes
      // Mitglied mit Schreibrecht, keinen beliebigen Weiterleiter), landet aber
      // genauso im Verlauf: `externalizeMedia` lagert nur `fileData` aus.
      if (!fitsStoredBudget(workMsg)) {
        console.warn("[space-chat] dropping oversized message content", {
          msgId: workMsg.id, channelId: workMsg.channelId, authorId: workMsg.authorId,
        });
        seenSet.add(workMsg.id);
        return;
      }
      // 1175a: Signatur prüfen — ungültige Nachrichten werden verworfen, nur
      // Bestands- und WebAuthn-Nachrichten ohne `sig` kommen als `unsigned`
      // durch (Backward-Compat).
      const verdict = await verifySpaceChatMessage(workMsg);
      if (verdict === "invalid") {
        console.warn("[space-chat] dropping message with invalid signature", {
          msgId: workMsg.id,
          channelId: workMsg.channelId,
          authorId: workMsg.authorId,
        });
        seenSet.add(workMsg.id); // verhindert wiederholtes Verifizieren bei Gossip-Re-Floods
        return;
      }
      // 182c/187j: Schreibrecht beim Empfang erzwingen — die Signatur belegt nur
      // WER geschrieben hat, nicht ob diese Rolle im `writeRoles` des Kanals
      // steht. 829: diese Prüfung ist jetzt VORGEZOGEN (oben, vor dem Puffer) —
      // `admitToPendingDecrypt` prüft dasselbe Schreibrecht (authorId ist über
      // das Entschlüsseln invariant), damit ein Nicht-Schreibberechtigter nicht
      // einmal parken kann. Hier ist darum nichts mehr zu tun.
      seenSet.add(workMsg.id);
      // 664: falls dieselbe Nachricht (frueher missing_key) noch im Warte-
      // Puffer liegt, jetzt aber ueber den Normalpfad ankam (z.B. Backfill
      // nach App-Neustart, seenSet frisch hydriert): Puffer-Eintrag raeumen,
      // sonst schiebt der naechste Retry-Lauf sie ein zweites Mal in den
      // Verlauf.
      removePendingDecrypt(channel.id, [workMsg.id]);
      // 827: quota-sicher — am vollen Speicher kuerzt save selbst und warnt
      // den Nutzer per Toast; hier ist nichts weiter zu tun.
      saveSpaceChatMessage(channel.id, workMsg);
      // 870: Trägt die Nachricht eine gestückelt reisende Datei, sind ihre Bytes
      // noch nicht hier — sie werden jetzt angefordert. Bis zu einer Größe, die
      // ein Gerät ungefragt annehmen darf, geschieht das von selbst (eine Datei
      // ist einfach da, wie bisher); darüber wartet sie auf „Datei laden".
      // Das ist eine Frage des Wollens, keine Zustell-Grenze — angefordert wird
      // sie in JEDER Größe.
      if (shouldAutoRequest(channel.id, workMsg)) void fileTransport.request(workMsg);
      // saveSpaceChatMessage feuert space-chats-changed → die Subscription laedt
      // den Verlauf (inkl. dieser Nachricht) bereits in den State. Der Append
      // hier ist nur das Sicherheitsnetz fuer den Fall, dass das Speichern
      // scheiterte (Quota) — sonst stuende die Nachricht doppelt im Verlauf.
      setChatMessages(prev => prev.some(m => m.id === workMsg.id) ? prev : [...prev, workMsg]);
      if (selectedSpace) {
        const updated = {
          ...selectedSpace,
          channels: selectedSpace.channels.map(ch =>
            ch.id === channel.id ? { ...ch, lastMessage: workMsg.text, lastMessageTime: workMsg.timestamp } : ch
          ),
        };
        updateSpace(updated);
      }
    };

    // 664: Warte-Puffer erneut anlaufen — fuer jede gepufferte Nachricht,
    // deren Sender-Key inzwischen da ist. Laeuft beim Channel-Oeffnen (Key kam
    // an, waehrend der Channel zu war) und bei jedem Sender-Key-Eingang
    // (retryPendingDecryptRef + senderKeysVersion-Effekt). Laeufe koennen sich
    // ueberlappen (mehrere Key-Shares kurz nacheinander) — verarbeitet wird
    // eine Nachricht nur, wenn DIESER Lauf sie aus dem Puffer entfernt hat
    // (removePendingDecrypt liefert die Zahl entfernter Eintraege als
    // Claim-Token), sonst landet sie doppelt im Verlauf.
    // Der Key-Lookup hier nimmt `channel.id`, das Entschluesseln unten
    // `msg.channelId` — dass beide denselben Kanal meinen, garantiert die
    // Kanal-Bindung der Eingangstuer (nur passende Nachrichten parken
    // ueberhaupt). Ein Bestands-Eintrag aus der Zeit davor, der einen fremden
    // Kanal traegt, faellt beim erneuten Anlauf an der Tuer heraus — und ist mit
    // dem `removePendingDecrypt` gleich darunter auch aus dem Puffer weg
    // (in DIESEN Kanal war er nie zustellbar).
    const retryPendingDecrypt = async () => {
      // 1253: Im Puffer liegen jetzt zwei Sorten. Eine Sender-Key-Nachricht
      // wartet auf den Key ihres AUTORS, eine MLS-Nachricht auf den eigenen
      // Gruppen-Stand — der gilt für alle auf einmal. Darum wird er höchstens
      // einmal je Lauf ermittelt (IndexedDB-Zugriff) und dann wiederverwendet.
      let mlsReady: boolean | null = null;
      const mlsGroupReady = async (): Promise<boolean> => {
        if (mlsReady === null) {
          try {
            const mlsSpaceId = selectedSpace && getActiveEncryptionMode(selectedSpace) === 'mls'
              ? selectedSpace.id
              : null;
            mlsReady = mlsSpaceId
              ? await hasGroupForSpace(mlsSpaceId, await getMlsRegistrationId())
              : false;
          } catch {
            mlsReady = false;
          }
        }
        return mlsReady;
      };
      for (const buffered of loadPendingDecrypt(channel.id)) {
        const ready = buffered.mls
          ? await mlsGroupReady()
          : !!loadReceivedSenderKey(buffered.authorId, channel.id) ||
            // Eigene Nachrichten aus dem Backfill (Verlaufs-Wiederherstellung)
            // sind mit dem EIGENEN Sender-Key versiegelt.
            (buffered.authorId === identity?.deviceId && !!loadOwnSenderKey(channel.id));
        if (!ready) continue;
        if (removePendingDecrypt(channel.id, [buffered.id]) === 0) continue;
        await processIncomingMsg(buffered, { retry: true });
      }
    };
    retryPendingDecryptRef.current = retryPendingDecrypt;

    // 883: Die Gossip-Weiterleitung an EINER Stelle. Zwei Bedingungen, die
    // frueher beide fehlten: sie laeuft nur aus `onAdmitted` (also nach
    // bestandener Zugangs-Pruefung), und der `GossipForwardGate` deckelt die
    // MENGE unabhaengig von jedem angreifer-gesetzten Feld (gepruefter
    // Hop-Wert, Gedaechtnis auf der Signatur statt der frei setzbaren `id`,
    // Token-Eimer je Verbindung — Begruendung in gossip.ts). Faellt eine
    // Weiterleitung aus, geht nichts verloren: den Original-Frame hat der Relay
    // ohnehin an jeden Raum-Peer geliefert, Gossip ist reine Redundanz.
    const forwardGossip = (msg: SpaceChatMessage, incomingHop: unknown, originPeerId?: string) => {
      if (ws.readyState !== WebSocket.OPEN || !identity) return;
      const hopCount = gossipForwardGate.nextForwardHop(msg, incomingHop, Date.now());
      if (hopCount === null) return;
      ws.send(JSON.stringify({
        type: "space-chat-gossip",
        msg,
        hopCount,
        ...(originPeerId ? { originPeerId } : {}),
      }));
    };

    // 664: Backfill fail-closed verschluesseln — gespeicherte Nachrichten
    // liegen lokal als Klartext, duerfen den Relay aber nur als Ciphertext
    // passieren. Die Arbeit selbst steht in `space-chats.ts` (dort greift der
    // Smoke-Test sie), hier wird nur zusammengetragen, was am Bildschirm haengt:
    // eigene Geraete-Id und ob der Raum auf MLS gelockt ist.
    const backfillWireFor = (m: SpaceChatMessage) => buildBackfillWire({
      msg: m,
      channelId: channel.id,
      ownDeviceId: identity?.deviceId,
      mlsSpaceId: selectedSpace && getActiveEncryptionMode(selectedSpace) === 'mls'
        ? selectedSpace.id
        : undefined,
    });

    // 1273 Schritt A: Diese Leitung meldete sich NIE an — sie ging auf und trat
    // sofort dem Raum bei. Der Server hängt aber beide Riegel dieses Raums hinter
    // die Sitzung (Haus-Bann 1208, Kanal-Erlaubnisliste 182k); ohne Sitzung lief
    // die Verbindung an beiden vorbei, konnte live mitlesen und selbst senden.
    // Jetzt dieselbe Bauart wie der Haus-Anruf (202g): erst `auth` mit
    // Eigentums-Nachweis, dann `join` — und zwar erst nach `auth_ok`.
    const channelAuth = attachSpaceSocketAuth(ws, identity, () => {
      ws.send(JSON.stringify({ type: "join", roomId }));
      void retryPendingDecrypt();
      // Offline Catch-up: Digest senden
      if (identity) {
        const digest = buildDigest(channel.id, existingMsgs, identity.deviceId);
        // 869: Beim Neuverbinden hat der Nutzer gewählt, wie weit zurück Verlauf
        // zurückkommen soll. Der Kanal-Verlauf kommt NICHT über den Geräte-
        // Abgleich, sondern per Digest von den Mitgliedern — die Grenze muss
        // hier also selbst gezogen werden: der Digest behauptet frühestens den
        // gewählten Zeitpunkt als „habe ich schon", und die Gegenseite schickt
        // nur Jüngeres. Der spätere der beiden Zeitpunkte gewinnt, damit die
        // Grenze niemals Verlauf verdeckt, den dieses Gerät ohnehin schon hat.
        const floor = restoreHistoryFloor();
        if (floor && (!digest.lastMessageTimestamp || floor > digest.lastMessageTimestamp)) {
          digest.lastMessageTimestamp = floor;
        }
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "space-chat-digest", ...digest }));
          }
        }, 300);
      }
      // 870: Angefangene große Dateien fortsetzen. Ohne das bliebe eine
      // Übertragung, die beim Schließen der App lief, für immer stehen — die
      // abgelegten Teile liegen ja noch da, es fragt nur niemand mehr nach.
      // Der Transport arbeitet sie NACHEINANDER ab (die Gegenseite liefert
      // ohnehin nur eine auf einmal aus).
      // `shouldAutoRequest` deckt beide Gründe ab: klein genug für ungefragt —
      // ODER der Nutzer hat sie schon einmal angetippt. Der zweite ist genau
      // dieser Fall: eine große Datei, an der er dran war, läuft weiter, ohne
      // dass er ein zweites Mal gefragt wird.
      for (const m of loadSpaceChatMessages(channel.id)) {
        if (shouldAutoRequest(channel.id, m)) void fileTransport.request(m);
      }
    });

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        // 1273 Schritt A: `auth_ok`/`auth_error` gehören der Anmeldung; sie löst
        // den Beitritt aus bzw. legt die Leitung still.
        if (channelAuth(data)) return;
        if (data.type === "joined" || data.type === "peer_joined" || data.type === "peer_left") return;

        // 1197: Die Zeit-Sperre steht jetzt AN IHREM ORT — statt des Schreibfelds
        // im Kanal, mit Frist und dem Grund des Hauses, und sie bleibt stehen,
        // solange sie läuft (P14). Diese Nachricht kommt darum nur noch im Rennen
        // vor (gesperrt, während der Kanal offen ist); sie frischt den Hinweis
        // auf, statt kurz aufzublitzen.
        // Den Dauer-Bann sagt der Server seit 1197 gar nicht mehr an — wer
        // dauerhaft ausgesperrt ist, sieht das Haus nicht mehr, statt es
        // gesperrt zu sehen.
        if (data.type === "soft_block_blocked") {
          void refreshMySoftBlocks();
          return;
        }

        // ── Direkte Nachricht ──
        if (data.type === "space-chat-msg" && data.msg) {
          // Schon hier durch die Eingangstür, nicht erst in processIncomingMsg:
          // ein missgebildeter, übergroßer oder fremd-kanaliger Frame kostet so
          // keine eingeplante Arbeit. Weitergereicht wird ohnehin nur die
          // geprüfte Form — `processIncomingMsg` schickt sein eigenes `msg` in
          // den Forward, nie das rohe `data.msg`.
          const msg = acceptIncomingWire(data.msg, channel.id);
          if (!msg) return;
          // 883: Die Weiterleitung hängt jetzt an der Zugangs-Prüfung (Callback
          // statt Aufruf direkt hier) — ein direkter Frame ist Hop 0, weiter
          // geht er als Hop 1. `originPeerId` ist bei uns entstandene Info.
          processIncomingMsg(msg, {
            onAdmitted: (admitted) => forwardGossip(admitted, 0, identity?.deviceId),
          });
          return;
        }

        // ── Gossip-Nachricht ──
        if (data.type === "space-chat-gossip" && data.msg) {
          // Kanal-Bindung wie beim direkten Frame: ein Fremd-Kanal-Eintrag darf
          // gar nicht erst in die Weiterleitung geraten — sonst faechert dieser
          // Client ihn noch an alle Raum-Peers, die ihn ebenfalls verwerfen.
          const msg = acceptIncomingWire(data.msg, channel.id);
          if (!msg) return;
          if (seenSet.has(msg.id)) return; // Bereits gesehen
          // 883: den Hop-Wert und den durchgereichten `originPeerId` HIER aus
          // dem Frame lösen — beide sind von draußen gesetzt: den Hop prüft der
          // Gate (nur ganze Zahl >= 0 unter MAX_HOP_COUNT), den originPeerId
          // kappt `sanitizeOriginPeerId` auf Geräte-ID-Länge, damit die
          // Weiterleitung nicht beliebige fremde Daten an alle Raum-Peers
          // spiegelt. Fehlt hopCount ganz (Alt-Client), gilt Hop 0 wie bisher.
          const incomingHop = data.hopCount ?? 0;
          const originPeerId = sanitizeOriginPeerId(data.originPeerId);
          processIncomingMsg(msg, {
            onAdmitted: (admitted) => forwardGossip(admitted, incomingHop, originPeerId),
          });
          return;
        }

        // ── Digest von anderem Peer → Backfill senden ──
        // 831: Bremse gegen Wiederhol-Last. Der randomBackfillDelay unten streut
        // nur gegen Server-Sync-Stuerme, nicht gegen den Burst EINES Peers; und
        // `requesterId` ist ungeprueft (der Relay reicht Digest-Frames roh an
        // alle Raum-Peers durch). `backfillThrottle` deckelt beides: Sperrzeit je
        // requesterId + globaler In-Flight-Deckel (Details in gossip.ts).
        if (data.type === "space-chat-digest" && data.requesterId && identity && data.requesterId !== identity.deviceId) {
          const requesterId = String(data.requesterId);
          if (!backfillThrottle.tryAcquire(requesterId, Date.now())) return;
          const delay = randomBackfillDelay();
          setTimeout(() => {
            void (async () => {
              try {
                if (ws.readyState !== WebSocket.OPEN) return;
                const myMsgs = loadSpaceChatMessages(channel.id);
                const missing = computeBackfill(myMsgs, data.lastMessageTimestamp);
                if (missing.length === 0) return;
                // 664: Der lokale Verlauf liegt als Klartext — vor dem Versand
                // ueber den Relay jede Nachricht neu versiegeln (fail-closed:
                // ohne Key des Autors wird sie ausgelassen, nie Klartext).
                //
                // EIN FRAME PRO NACHRICHT, nicht alle in einem. Frueher gingen
                // alle 50 (`BACKFILL_MAX`) zusammen raus — das war nur deshalb
                // harmlos, weil der Backfill die Medien-Bytes verlor und ein
                // Frame ~50 KB blieb. Jetzt reisen sie wieder mit: gemessen
                // ~5,3 MiB fuer ein 3-MB-Foto, also sprengen schon ~19 Fotos die
                // 100-MiB-Frame-Decke des Relays (ws-`maxPayload`, Default). Der
                // Relay wirft dann den GANZEN Frame weg und schliesst die
                // Verbindung — auch die Textnachrichten darin kaemen nicht an,
                // und der Absender verlaere seine Chat-Verbindung. Einzeln bleibt
                // jeder Frame unter der Decke, aus demselben Grund wie im
                // Live-Sendepfad: eine EINZELNE Nachricht ist durch die
                // 50-MB-Warnschwelle beim Anhaengen gedeckelt (~89 MB versiegelt).
                // Nebenbei haelt der Sender nie mehr als eine versiegelte
                // Nachricht im Speicher statt aller 50. Der Empfaenger merkt
                // nichts: er verarbeitet `messages` je Frame, das Feld bleibt eine
                // Liste (auch fuer Alt-Clients).
                for (const m of missing) {
                  const w = await backfillWireFor(m);
                  if (!w) continue;
                  if (ws.readyState !== WebSocket.OPEN) return;
                  ws.send(JSON.stringify({ type: "space-chat-backfill", channelId: channel.id, messages: [w], targetId: requesterId }));
                }
              } finally {
                // Slot IMMER freigeben — auch bei fruehem return (WS zu, nichts
                // fehlend) oder Fehler im Bau. Sonst leckt der In-Flight-Deckel.
                backfillThrottle.release();
              }
            })();
          }, delay);
          return;
        }

        // ── Backfill empfangen ──
        // 861: `data.messages` ist voll angreifer-kontrolliert und der Relay
        // reicht den Frame roh an alle Raum-Peers durch (kein Rate-Limit, kein
        // pruefbarer Absender im Frame). Drei Grenzen statt der frueheren rohen
        // fire-and-forget-Schleife:
        //   - Laengen-Grenze: auf BACKFILL_MAX kappen. Kein legitimer Sender
        //     schickt je mehr (computeBackfill deckelt darauf, der Sendepfad
        //     verschickt sogar EINE Nachricht pro Frame) — ein groesseres Array
        //     ist Missbrauch.
        //   - Serialisiert + Warteschlangen-Deckel via BackfillReceiveLimiter:
        //     statt N nebenlaeufiger Decrypts (Main-Thread-Flut aus EINEM Frame)
        //     genau EINE Nachricht nach der anderen ueber ALLE Frames dieser
        //     Verbindung; ueber dem Deckel wird der Batch verworfen (kein
        //     unbegrenzter Speicher-Puffer). Details in gossip.ts.
        // ── 870: Stück-Verkehr für große Dateien ──
        // Beide Frames gehen durch eine eigene Eingangstür (`acceptFileWant`/
        // `acceptFileChunk`, space-chat-files.ts) — Kanal-Bindung, Feld-Prüfung
        // und Größen-Decke wie bei `acceptIncomingWire`. Der Relay streut die
        // Frames an alle im Raum; wen es nichts angeht, verwirft sie dort.
        if (data.type === FILE_WANT_TYPE) {
          const want = acceptFileWant(data, channel.id);
          if (want) void fileTransport.handleWant(want);
          return;
        }
        if (data.type === FILE_CHUNK_TYPE) {
          const chunk = acceptFileChunk(data, channel.id, identity?.deviceId ?? "");
          if (chunk) void fileTransport.handleChunk(chunk);
          return;
        }

        if (data.type === "space-chat-backfill" && Array.isArray(data.messages) && identity && data.targetId === identity.deviceId) {
          const batch = (data.messages as SpaceChatMessage[]).slice(0, BACKFILL_MAX);
          // sizeOf misst nur die versiegelten Bytes (der Puffer-Kostenteil), in
          // O(1) ueber `.length` ohne Kopie — enc.ct bzw. mls.msg dominieren.
          const enqueued = backfillReceiveLimiter.enqueue(
            batch,
            (m) => (m?.enc?.ct?.length ?? 0) + (m?.mls?.msg?.length ?? 0),
            (m) => processIncomingMsg(m),
          );
          if (!enqueued) {
            console.warn("[space-chat] dropping backfill batch — receive queue saturated", { channelId: channel.id });
          }
          return;
        }
      } catch { /* ignore */ }
    };

    ws.onerror = () => ws.close();
    wsRef.current = ws;

    // 1175c: Sender-Key reconcilen, sobald der Channel offen ist — eigenes
    // Hauptgerät erzeugt den Key falls noch keiner existiert, und verteilt ihn
    // an alle anderen Raum-Mitglieder über die 1:1-libsignal-Session. Wenn ich
    // kein Hauptgerät bin, ist der Aufruf ein No-Op (Client-Geräte verteilen
    // nicht selbst). Deckt Beitritt-Fall ab (idempotenter Share an alle
    // aktuellen Mitglieder; doppelte Shares ueberschreiben die alten Eintraege).
    // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
    // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
    if (identity && selectedSpace) {
      reconcileSpaceSenderKeys({
        myDeviceId: identity.deviceId,
        spaceId: selectedSpace.id,
        channels: [channel],
        members: selectedSpace.members,
      }).catch(err => console.warn("[sender-keys] reconcile on channel open failed", err));
    }
  }, [selectedSpace, identity]);

  // 1175c: Wenn dieses Geraet auf Hauptgeraet gewechselt wird (oder neu als
  // Hauptgeraet markiert wird), rotieren wir die Sender-Keys aller offenen
  // Raum-Channels und verteilen sie neu — alte Empfaenger bekommen den neuen
  // Key, der alte Key wird unbrauchbar fuer kuenftige Nachrichten.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handler = () => {
      // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
      // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
      if (!identity) return;
      for (const space of spaces) {
        reconcileSpaceSenderKeys({
          myDeviceId: identity.deviceId,
          spaceId: space.id,
          channels: space.channels,
          members: space.members,
          rotate: true,
        }).catch(err => console.warn("[sender-keys] rotate after main-device-change failed", err));
      }
    };
    window.addEventListener("aregoland-main-device-changed", handler);
    return () => window.removeEventListener("aregoland-main-device-changed", handler);
  }, [identity, spaces]);

  // 182k (Weg C, Teil 1): Der Gründer veröffentlicht pro beschränktem Kanal die
  // Lese-Allowlist an den Server (`/space-channel-acl`). Der Server gated damit
  // WS-Join + Sender-Key-Relay — keine Rolle → keine Daten. Läuft nur auf dem
  // Gründer-Hauptgerät (Single-Writer wie der MLS-Switch). Republiziert nur,
  // wenn sich die berechnete Allowlist tatsächlich geändert hat (Rollen-Wechsel,
  // Kanal-Rechte-Edit, Mitglied rein/raus); die Version ist ein monoton
  // steigender Zeitstempel, ältere verwirft der Server.
  //
  // Ein GESCHEITERTER Push darf nicht als publiziert verbucht bleiben: vorher
  // stand der Stand nach dem ERSTEN Versuch fest im Ref und wurde bis zur
  // nächsten inhaltlichen Änderung nie wiederholt — ein abgewiesener Push
  // (z.B. Body über der Server-Grenze) ließ das Server-Gate still fail-open
  // stehen, ohne dass es je wieder ein Gerät versucht hätte (Befund 816).
  // Jetzt: ein Fehlschlag wird in `failedAclRef` gemerkt und frühestens nach
  // 60 s wiederholt. Der Ref-Eintrag bleibt dabei absichtlich STEHEN — er
  // dedupelt die Effekt-Läufe des spaces-Churns (der Effekt feuert pro
  // Nachricht/Interaktion); erst der Timer-Tick gibt gescheiterte Einträge
  // wieder frei. Inhaltliche Änderungen publizieren weiter sofort (anderes
  // sig). Touch-Konten (Passkey/Keystore) bekommen KEINE Auto-Wiederholung:
  // jede Signatur kostet dort einen echten Finger-/Gesichts-Touch — Prinzip
  // aus der Kontakt-Outbox (requiresTouchToSign); dort versucht es erst die
  // nächste inhaltliche Änderung bzw. der nächste App-Start neu.
  const publishedAclRef = useRef<Map<string, string>>(new Map());
  const failedAclRef = useRef<Map<string, string>>(new Map());
  const [aclRetryTick, setAclRetryTick] = useState(0);
  const aclRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (aclRetryTimerRef.current != null) clearTimeout(aclRetryTimerRef.current);
  }, []);
  useEffect(() => {
    if (!identity?.isMainDevice) return;
    const auth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    for (const space of spaces) {
      if (space.founderId !== identity.deviceId) continue;
      // 202g: zusätzlich zur Kanal-ACL die haus-weite Call-Beitritts-Allowlist
      // (alle Mitglieder) mitpublizieren — der Server gated den space-call-Join
      // dagegen. Eine einzige signierte Publikation (der Server ersetzt atomar
      // alle Zeilen des Raums), darum muss die Call-Zeile hier mit rein.
      const acls = [
        ...computeRestrictedChannelAcls(space.members, space.channels),
        computeCallAcl(space.members),
        // 202k: Moderatoren-Allowlist (rollengebundene Call-Moderation) — gleiche
        // signierte Publikation; der Server gated Mute/Kick dagegen.
        computeCallModeratorAcl(space.members, space.customRoles ?? []),
      ];
      const sig = JSON.stringify(acls);
      if (publishedAclRef.current.get(space.id) === sig) continue;
      // Sofort eintragen (In-Flight-Dedupe: der Effekt läuft bei jeder
      // spaces-Änderung — ohne Eintrag ginge derselbe Stand mehrfach raus) …
      publishedAclRef.current.set(space.id, sig);
      // publishSpaceChannelAcl wirft nie (false = abgelehnt ODER Netz-Fehler;
      // das Warn-Log bei aktiver Server-Ablehnung macht die Funktion selbst).
      publishSpaceChannelAcl(space.id, identity.deviceId, acls, Date.now(), auth).then(ok => {
        if (ok) { failedAclRef.current.delete(space.id); return; }
        // Fehlschlag: Eintrag im Ref BEHALTEN (dedupelt den spaces-Churn),
        // nur als gescheitert vormerken — außer inzwischen ist ein neuerer
        // Stand in Arbeit, dann entscheidet dessen eigener Ausgang.
        if (publishedAclRef.current.get(space.id) !== sig) return;
        // Touch-Konten: keine heimliche Auto-Wiederholung (jeder Versuch =
        // ein Biometrie-Prompt); Eintrag bleibt stehen, der nächste Versuch
        // kommt mit der nächsten inhaltlichen Änderung oder dem App-Start.
        if (requiresTouchToSign(identity)) return;
        failedAclRef.current.set(space.id, sig);
        if (aclRetryTimerRef.current == null) {
          aclRetryTimerRef.current = setTimeout(() => {
            aclRetryTimerRef.current = null;
            // Gescheiterte Einträge freigeben (nur wenn nicht längst ein
            // neuerer Stand drinsteht) — der Tick-Lauf versucht sie neu.
            for (const [id, failedSig] of failedAclRef.current) {
              if (publishedAclRef.current.get(id) === failedSig) publishedAclRef.current.delete(id);
            }
            failedAclRef.current.clear();
            setAclRetryTick(t => t + 1);
          }, 60_000);
        }
      });
    }
  }, [identity, spaces, aclRetryTick]);

  // 1216: Automatischer Switch auf MLS, sobald der Raum die konfigurierte
  // Schwelle erreicht (Foundation 1215 hat die Decision; Voll-Impl 1216
  // löst den Bootstrap aus). Läuft nur auf dem Gründer-Hauptgerät — andere
  // Geräte/Mitglieder kommen über Welcome bzw. Commit nach.
  //
  // 381e: Re-Entrancy-Schutz. Der Effekt hängt an `[identity, spaces]` und
  // feuert bei JEDER spaces-Änderung erneut. Ohne Sperre liefen für denselben
  // Raum zwei `runMlsBootstrapForSpace` parallel, BEVOR der erste fertig ist
  // und `encryptionProtocol` auf 'mls' kippt — die `hasGroupForSpace`-Prüfung
  // sitzt async INNEN, also passierten beide den false-Zweig. Der zweite Lauf
  // fand dann den gelernten KeyPackage-Pool des Mitglieds schon vom ersten
  // konsumiert (leer → fetchKeyPackageForUser null → adds=[] → bootstrap_only)
  // und sein bootstrapGroup konnte den Group-State des ersten auf Founder-only
  // zurücksetzen — das Mitglied bekam nie ein Welcome. Ein Set in-flight-er
  // spaceIds verhindert das. Eintrag fällt im finally wieder weg; der Effekt
  // re-rendert dann mit gesetztem 'mls' und überspringt den Raum.
  const mlsBootstrapInFlightRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!identity?.isMainDevice) return;
    for (const space of spaces) {
      if (space.founderId !== identity.deviceId) continue;
      if (space.encryptionProtocol === 'mls') continue;
      if (mlsBootstrapInFlightRef.current.has(space.id)) continue;
      mlsBootstrapInFlightRef.current.add(space.id);
      runMlsBootstrapForSpace({ space, identity }).then(result => {
        if (!result.triggered) return;
        // 381e: enc-Flip IM funktionalen Updater persistieren (Muster wie bei
        // den Pay-Sync-Effekten oben). Vorher las `saveSpaces(spaces.map(...))`
        // den `spaces`-Wert aus der Effekt-Closure — ein parallel laufender
        // spaces-Write (frischer Stand) überschrieb das mls-Flag wieder, enc
        // wurde nie 'mls', und der 3-Min-reconcile-Tick (verlangt enc==='mls')
        // lief nie an, sodass das Mitglied auch später nicht nachgezogen wurde.
        setSpaces(prev => {
          const next = prev.map(s => s.id === space.id ? { ...s, encryptionProtocol: 'mls' as const } : s);
          saveSpaces(next);
          return next;
        });
      }).catch(err => {
        console.warn('[mls/1216] runMlsBootstrapForSpace fehlgeschlagen', err);
      }).finally(() => {
        mlsBootstrapInFlightRef.current.delete(space.id);
      });
    }
  }, [identity, spaces]);

  // 340c: Spät hinzukommende Geräte eines Mitglieds nachträglich in die
  // bestehende MLS-Gruppe aufnehmen. Verbindet ein Mitglied ein Zweitgerät
  // (addThisDeviceToEudi), bleibt `space.members` unverändert (gleiches Konto,
  // ein Mitglieds-Eintrag) — der Gründer erfährt davon nur über die
  // Konto→Geräte-Auflösung. Darum periodisch (und bei jeder Spaces-Änderung)
  // für die eigenen, schon auf MLS laufenden Räume abgleichen. Läuft nur auf
  // dem Gründer-Hauptgerät (Single-Writer wie der Switch); der Abgleich selbst
  // ist ein No-Op, wenn keine Geräte fehlen.
  useEffect(() => {
    if (!identity?.isMainDevice) return;
    let cancelled = false;
    const reconcile = () => {
      for (const space of spaces) {
        if (space.founderId !== identity.deviceId) continue;
        if (space.encryptionProtocol !== 'mls') continue;
        reconcileMlsMembershipForSpace({ space, identity }).then(result => {
          if (cancelled || !result.triggered) return;
          console.info('[mls/340c] Geräte nachgezogen', space.id, result.addedDevices);
        }).catch(err => {
          console.warn('[mls/340c] reconcileMlsMembershipForSpace fehlgeschlagen', err);
        });
      }
    };
    reconcile();
    const handle = window.setInterval(reconcile, 3 * 60 * 1000);
    return () => { cancelled = true; clearInterval(handle); };
  }, [identity, spaces]);

  // ── Space-Meta WebSocket (Version-Sync, unabhängig vom Chat-Channel) ──

  const connectSpaceMeta = useCallback((spaceId: string) => {
    if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }
    // 1097: Ein totes Haus gleicht sich mit niemandem mehr ab — weder Versionen
    // noch Stände. Der Meta-Raum wird gar nicht erst betreten.
    if (isSpaceDead(spaceId)) return;

    const roomId = `space-meta:${spaceId}`;
    const ws = new WebSocket(signalingWsUrl());

    // 1273 Schritt A: gleiche Umstellung wie an der Kanal-Leitung — erst
    // anmelden, dann beitreten. Diese Leitung trägt zusätzlich Rahmen, die ihren
    // eigenen Absender NENNEN (`space-version-probe`/-`sync-request`); der Server
    // lässt sie seit 1273 nur durch, wenn der genannte Name der nachgewiesenen
    // Sitzung gehört. Ohne Anmeldung käme also nicht einmal die Versions-Probe an.
    const metaAuth = attachSpaceSocketAuth(ws, identity, () => {
      ws.send(JSON.stringify({ type: "join", roomId }));
      // Version-Probe senden
      if (identity) {
        const meta = SpaceVersionStore.get(spaceId);
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "space-version-probe", spaceId, ...meta, responderId: identity.deviceId }));
          }
        }, 200);
      }
    });

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (metaAuth(data)) return;
        if (data.type === "joined" || data.type === "peer_joined" || data.type === "peer_left") return;

        // 1176: Soft-Block — gilt auch für Meta-Sync. Stille Aktion auf Meta-
        // Ebene (Update der Mitgliederliste) ist meist Nicht-Schreib-Aktion;
        // der Toast oben am Chat-Pfad reicht für die Hauptkanal-Aktion.
        if (data.type === "soft_block_blocked") {
          void refreshMySoftBlocks();
          return;
        }

        // ── Version-Probe von anderem Peer ──
        if (data.type === "space-version-probe" && data.spaceId === spaceId && identity && data.responderId !== identity.deviceId) {
          const myMeta = SpaceVersionStore.get(spaceId);
          const incomingMeta: SpaceVersionMeta = { version: data.version ?? 0, lastChangedBy: data.lastChangedBy ?? "", lastChangedRole: data.lastChangedRole ?? "guest", lastChangedAt: data.lastChangedAt ?? "" };
          // Wenn ich eine neuere Version habe → meinen Probe als Antwort senden
          if (myMeta.version > incomingMeta.version && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "space-version-probe", spaceId, ...myMeta, responderId: identity.deviceId }));
          }
          // Wenn der andere eine neuere Version hat → Sync anfordern
          if (SpaceVersionStore.shouldAccept(spaceId, incomingMeta)) {
            ws.send(JSON.stringify({ type: "space-version-sync-request", spaceId, requesterId: identity.deviceId, myVersion: myMeta.version }));
          }
          return;
        }

        // ── Sync-Request von anderem Peer → Daten versiegelt senden ──
        // Die Antwort ging hier früher als Klartext-JSON über /ws-signal raus
        // (kompletter Hausstand: Mitglieder-Klarnamen, Post-Texte, Struktur) —
        // der Server und jeder im Meta-Raum konnten mitlesen. Jetzt läuft sie
        // über den versiegelten Inbox-Pfad `sendSpaceSync` (pro Empfänger über
        // die 1:1-libsignal-Session verschlüsselt, fail-closed ohne Session) —
        // der Empfänger ist per requesterId bekannt, sein Inbox-Listener merged
        // mit derselben Logik (use-inbox-listener, `space_sync_enc` → `space_sync`).
        // buildSyncPayload setzt versionMeta selbst und filtert pro Empfänger.
        //
        // 1274 — DIESER KOMMENTAR HAT HIER JAHRELANG DAS GEGENTEIL BEGRÜNDET.
        // Er sagte, `buildSyncPayload` filtere pro Empfänger, ein fremder
        // `requesterId` bekomme deshalb nichts — und weil das dastand, hat
        // niemand nachgesehen. Wahr war es nur für die Listen, die einen Filter
        // hatten (Roster, Beiträge, Kanäle, Räume, Meldungen). Alles daneben fuhr
        // ungefiltert mit: der Stundenplan samt Klarnamen der Lehrkraft, die
        // Kind-Konfigs mit OGS-Zeiten und Bus-Ankunft, Ferien, die ganze
        // Erbfolge, Rechte-Matrix und Zahlungslage. Wer die Haus-Kennung erriet
        // oder noch kannte, bekam das hier zugestellt — versiegelt an ihn selbst,
        // also lesbar.
        //
        // Was jetzt gilt: `buildSyncPayload` entscheidet an EINER Stelle, ob der
        // Empfänger Mitglied ist (auch als Geschwister-Gerät), und dampft die
        // Antwort sonst auf die Gast-Positivliste ein (`guestSyncPayload`). Der
        // `requesterId` entscheidet hier also nur noch, WAS gebaut wird, nicht
        // mehr, WIEVIEL hinausgeht. Wer ein Feld vermisst: es steht in der
        // Positivliste in spaces-domain.ts, samt Begründung, was drin ist und
        // was nicht.
        //
        // Seit 1273 reicht der Server einen Rahmen mit `requesterId` nur noch
        // durch, wenn der Name der nachgewiesenen Sitzung gehört — der Anfrager
        // ist hier also kein frei erfundener Name mehr. Das ersetzt den Filter
        // NICHT und darf ihn auch nie ersetzen: nachgewiesen heißt, dass jemand
        // wirklich der ist, der er zu sein behauptet, nicht dass er zum Haus
        // gehört. Wer die beiden Fragen zusammenziehen will, baut genau den
        // Denkfehler wieder ein, der oben steht.
        if (data.type === "space-version-sync-request" && data.spaceId === spaceId && identity && typeof data.requesterId === "string" && data.requesterId !== identity.deviceId) {
          const sp = spaces.find(s => s.id === spaceId);
          if (sp) {
            void sendSpaceSyncTo(data.requesterId, sp);
          }
          return;
        }

        // ── Sync-Daten: kein Klartext-Empfang mehr ──
        // 681: Die Sync-Antwort kommt nicht mehr über diesen Meta-WS an,
        // sondern versiegelt über den Inbox-Pfad (use-inbox-listener,
        // `space_sync_enc` → `space_sync`, dort auch Merge/LWW). Ein noch
        // eingehendes Klartext-`space-version-sync` (Alt-Client) wird ignoriert.
      } catch { /* ignore */ }
    };

    ws.onerror = () => ws.close();
    metaWsRef.current = ws;
  }, [spaces, identity]);

  // Cleanup WebSocket on unmount
  useEffect(() => {
    return () => {
      if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
      if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }
    };
  }, []);

  // 1097: Die Todesnachricht kann eintreffen, WÄHREND das Haus offen ist und ein
  // Chat-Raum oder ein Anruf läuft. Die Sperren verhindern dann nur, dass etwas
  // Neues beginnt — die schon offenen Verbindungen müssen aktiv fallen, sonst
  // liefe das Gespräch im geschlossenen Haus einfach weiter. Der Sonderfall ist
  // klein, aber genau der, den Aras beschrieben hat („nicht einfach weiter
  // machen lassen").
  useEffect(() => {
    const onDied = (ev: Event) => {
      const spaceId = (ev as CustomEvent<{ spaceId?: string }>).detail?.spaceId;
      if (!spaceId || selectedSpace?.id !== spaceId) return;
      if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
      if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }
      spaceCallManagerRef.current?.leave();
      setOpenChannel(null);
    };
    window.addEventListener(SPACE_DIED_EVENT, onDied);
    return () => window.removeEventListener(SPACE_DIED_EVENT, onDied);
  }, [selectedSpace?.id]);

  // Space-Meta WebSocket verbinden wenn ein Space geöffnet wird
  useEffect(() => {
    if (view === "detail" && selectedSpace) {
      connectSpaceMeta(selectedSpace.id);
    }
    return () => {
      if (metaWsRef.current) { metaWsRef.current.close(); metaWsRef.current = null; }
    };
  }, [view, selectedSpace?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Aufgabe 1170c: Wenn der Founder/Admin live ein Feature ausschaltet (oder die
  // Änderung via Sync von einem anderen Gerät reinkommt), und der Nutzer hat
  // genau den ausgeschalteten Tab gerade offen, fallen wir zurück auf die
  // Übersicht. So sieht das Mitglied nach dem Sync-Tick die Kachel-Liste
  // statt eines verwaisten Tab-Inhalts.
  useEffect(() => {
    if (!selectedSpace) return;
    const features = selectedSpace.features ?? ALL_FEATURES_ON;
    const tabFeature: Partial<Record<typeof activeTab, keyof SpaceFeatures>> = {
      news: "news",
      tasks: "tasks",
      events: "events",
      timetable: "timetable",
      status: "absence",
      myRooms: "rooms",
      organigram: "rooms",
    };
    const required = tabFeature[activeTab];
    if (required && !features[required]) {
      setActiveTab("overview");
    }
  }, [selectedSpace?.features, activeTab]);

  // Auto-scroll: beim Öffnen eines Kanals sofort unten an der neuesten Nachricht
  // stehen (instant, kein sichtbares Durchscrollen) — danach sanft nachziehen.
  const initialChatScrollChannelRef = useRef<string | null>(null);
  useEffect(() => {
    const channelId = openChannel?.id ?? null;
    const isInitial = initialChatScrollChannelRef.current !== channelId;
    initialChatScrollChannelRef.current = channelId;
    chatEndRef.current?.scrollIntoView({ behavior: isInitial ? "auto" : "smooth" });
  }, [chatMessages, openChannel?.id]);

  // Beschreibung ins Feld holen, wenn ein anderes Haus geöffnet wird.
  useEffect(() => {
    setSettingsDescription(selectedSpace?.description ?? "");
  }, [selectedSpace?.id]);

  // Aufgabe 1172a: Custom-Emojis für den aktuell geöffneten Raum laden und
  // bei externen Änderungen (Sync von anderem Gerät, Upload in anderem Tab)
  // neu einlesen.
  useEffect(() => {
    if (!selectedSpace) { setCustomEmojis([]); return; }
    const refresh = () => setCustomEmojis(loadCustomEmojis(selectedSpace.id));
    refresh();
    const unsub = subscribeCustomEmojisChanged(refresh);
    return () => unsub();
  }, [selectedSpace?.id]);

  // 1160b: External space-chat-writes (z.B. Mini-Chat unter einer Container-
  // Bubble) feuern `aregoland:space-chats-changed`. Wir reloaden den offenen
  // Channel-Verlauf, damit beide Sichten synchron bleiben.
  useEffect(() => {
    if (!openChannel) return;
    return subscribeSpaceChatsChanged((channelId) => {
      if (channelId && channelId !== openChannel.id) return;
      setChatMessages(loadSpaceChatMessages(openChannel.id));
    });
  }, [openChannel?.id]);

  // 1160b: Deep-Link aus Mini-Chat/Hauptchat-Pille — sobald die Highlight-ID
  // gesetzt ist und der passende Channel geöffnet ist, scroll und blink.
  useEffect(() => {
    if (!spaceChatHighlightId || !openChannel) return;
    if (!chatMessages.some(m => m.id === spaceChatHighlightId)) return;
    const id = spaceChatHighlightId;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-space-chat-msg="${globalThis.CSS.escape(id)}"]`,
      );
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const timeout = setTimeout(() => setSpaceChatHighlightId(null), 1800);
    return () => clearTimeout(timeout);
  }, [spaceChatHighlightId, openChannel?.id, chatMessages]);

  // 1160b: Wenn ein channel-DeepLink den `pendingChannelOpenId` gesetzt hat,
  // warten wir auf einen Render mit gesetztem `selectedSpace` und öffnen dann
  // den Channel über den regulären Pfad (inkl. WS-Connect via
  // `connectToChannel`). Wir consumen die Pending-ID einmalig.
  useEffect(() => {
    if (!pendingChannelOpenId || !selectedSpace) return;
    // 238c: Kanal sowohl auf Haus-Ebene als auch in den Räumen suchen, damit
    // der Sprung-Link aus der Meldungs-Inbox auch Raum-Kanal-Nachrichten öffnet.
    let channel = selectedSpace.channels.find(ch => ch.id === pendingChannelOpenId) ?? null;
    if (!channel) {
      for (const room of selectedSpace.rooms ?? []) {
        const roomChannel = (room.channels ?? []).find(ch => ch.id === pendingChannelOpenId);
        if (roomChannel) { channel = roomChannel; break; }
      }
    }
    if (!channel) {
      setPendingChannelOpenId(null);
      return;
    }
    handleOpenChannel(channel);
    setPendingChannelOpenId(null);
    // handleOpenChannel ist eine stabile Closure auf jedem Render —
    // wir lassen sie absichtlich aus der Dep-Liste, damit der Effekt nicht
    // bei jedem Render erneut feuert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingChannelOpenId, selectedSpace?.id]);

  // Support #91: den Ort im Haus mitschreiben (welches Haus, welcher Reiter,
  // welcher Kanal). App.tsx kennt nur „Bildschirm = Häuser"; dieser Teil liegt
  // allein hier. Auf der Häuser-Liste (`view !== "detail"`) wird der Ort
  // gelöscht — sonst führte die Rückkehr in ein Haus, das der Nutzer längst
  // verlassen hat.
  useEffect(() => {
    if (view !== "detail" || !selectedSpace) {
      rememberSpacePlace(null);
      return;
    }
    rememberSpacePlace({
      spaceId: selectedSpace.id,
      tab: activeTab,
      ...(openChannel ? { channelId: openChannel.id } : {}),
    });
  }, [view, selectedSpace?.id, activeTab, openChannel?.id]);

  const handleOpenChannel = (channel: SpaceChannel) => {
    // 1097: Der Kanal eines toten Hauses geht gar nicht mehr auf — auch nicht
    // über einen Deep-Link, der an der gesperrten Kanal-Liste vorbeiführt.
    if (isSpaceDead(channel.spaceId)) return;
    setOpenChannel(channel);
    const opened = loadSpaceChatMessages(channel.id);
    setChatMessages(opened);
    // Kein Leeren des Eingabefelds mehr (Support #91): `useDraft` sichert den
    // angefangenen Text beim alten Kanal und holt den des neuen zurück.
    connectToChannel(channel);
    // 873u: Kanal als gelesen markieren — bis zur neuesten bekannten Nachricht
    // (nicht „jetzt"): so bleibt eine Nachricht, die während des Lesens per
    // Nachzug hereinkommt, korrekt als neu erkennbar.
    markChannelRead(channel.id, opened[opened.length - 1]?.timestamp ?? channel.lastMessageTime);
    // Reset unread
    if (selectedSpace) {
      const updated = {
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === channel.id ? { ...ch, unreadCount: 0 } : ch
        ),
      };
      updateSpace(updated);
    }
  };

  const handleCloseChannel = () => {
    // 873u: Beim Verlassen bis zur letzten gesehenen Nachricht als gelesen markieren
    // — was danach kommt, ist wieder neu.
    if (openChannel) {
      markChannelRead(openChannel.id, chatMessages[chatMessages.length - 1]?.timestamp);
    }
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
    // 870: Laufende Stück-Übertragungen enden mit dem Kanal. Die abgelegten
    // Teile bleiben liegen — beim nächsten Öffnen geht es dort weiter.
    fileTransportRef.current?.dispose();
    fileTransportRef.current = null;
    setFileProgress({});
    setFileTooBig({});
    retryPendingDecryptRef.current = null; // 664: Anlauf nur bei offenem Channel
    setOpenChannel(null);
    setChatMessages([]);
    // Angefangener Text bleibt beim Kanal liegen (Support #91) — `useDraft`
    // schreibt ihn beim Schlüssel-Wechsel dorthin zurück.
    setShowChannelRoles(false);
    setSendError(null);
  };

  const handleSendMessage = () => {
    if (!chatInput.trim() || !openChannel || !identity || !wsRef.current) return;
    const mentions = selectedSpace ? extractMentions(chatInput, selectedSpace.members) : [];
    const msg: SpaceChatMessage = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      channelId: openChannel.id,
      authorId: identity.deviceId,
      authorName: identity.displayName,
      text: chatInput.trim(),
      timestamp: new Date().toISOString(),
      type: "text",
      ...(mentions.length > 0 ? { mentions } : {}),
    };
    sendSpaceChatMsg(msg);
    // Abgeschickt → Entwurf direkt abschließen (nicht über den State-Setzer):
    // der Weg wirkt auch dann, wenn die Ansicht im selben Zug wechselt.
    clearChatInputDraft();
    setShowMentions(false);
  };

  const sendSpaceChatMsg = async (msg: SpaceChatMessage) => {
    // 1097: Zweiter Riegel neben dem nie geöffneten Chat-Raum — ein toter Raum
    // schickt nichts, auch nicht aus einem noch offenen Fenster heraus.
    if (selectedSpace && isSpaceDead(selectedSpace.id)) return;
    // 1175a: vor dem Senden signieren — WebAuthn-Identitäten und Identitäten
    // ohne Public-Key passieren die Helper-Funktion unverändert (legacy-Pfad).
    let signed = msg;
    if (identity?.publicKeyJwk) {
      try {
        signed = await signSpaceChatMessage(msg, getSigningKey(identity), identity.publicKeyJwk);
      } catch (err) {
        console.warn("[space-chat] sign failed, sending unsigned", err);
      }
    }
    // 1175c/1216/664: Wire-Form bestimmen, BEVOR lokal gespeichert oder
    // gesendet wird. BEIDE Pfade sind fail-closed — es geht nie Klartext ueber
    // den Relay (eiserne Regel). MLS (204d): ohne lokalen Group-State oder bei
    // Encrypt-Fehler wird das Senden blockiert und sichtbar gewarnt.
    // Sender-Keys (664): der fruehere Klartext-Modus bis „Channel ready" und
    // der stille Klartext-Rueckfall bei Encrypt-Fehlern sind raus — der eigene
    // Sender-Key wird beim ersten Senden erzeugt (Hauptgeraet) und die
    // Nachricht immer verschluesselt; Empfaenger ohne unseren Key puffern sie,
    // bis der Key-Share ankommt (Warte-Puffer, space-chats.ts).
    let wire = signed;
    if (selectedSpace && getActiveEncryptionMode(selectedSpace) === 'mls') {
      // 1216: Raum ist auf MLS gelockt — Application-Message statt Sender-Key.
      try {
        const registrationId = await getMlsRegistrationId();
        wire = await encryptSpaceChatMessageMls({ msg: signed, spaceId: selectedSpace.id, registrationId });
      } catch (err) {
        // 204d: fail-closed — kein Klartext-Versand in einem MLS-Raum.
        console.warn("[space-chat] mls encrypt failed, blocking plaintext send", err);
        setSendError(t('spaces.mlsEncryptBlocked'));
        return;
      }
    } else {
      try {
        // Ohne eigenen Key sofort einen erzeugen (nur Hauptgeraet — auf
        // anderen Geraeten liefert das null und encrypt wirft fail-closed;
        // dort ist Schreiben mangels Mitglieds-Rolle ohnehin gesperrt).
        getOrCreateOwnSenderKey(signed.channelId);
        wire = await encryptSpaceChatMessage(signed);
      } catch (err) {
        // 664: fail-closed — kein Klartext-Versand, sichtbar warnen. Bewusst
        // ohne identity-Bedingung: es gibt KEINEN Zweig, in dem `wire` als
        // Klartext (signed) zum ws.send durchfaellt.
        console.warn("[space-chat] sender-key encrypt failed, blocking plaintext send", err);
        setSendError(t('spaces.encryptBlocked'));
        return;
      }
    }
    setSendError(null);
    // Gossip: zum SeenSet hinzufügen bevor gesendet wird
    const seenSet = seenSetsRef.current[signed.channelId];
    if (seenSet) seenSet.add(signed.id);
    // Lokale Kopie immer Klartext speichern — UI rendert direkt, ohne
    // Entschluesselung. 827: quota-sicher — am vollen Speicher kuerzt save
    // selbst und warnt den Nutzer per Toast.
    saveSpaceChatMessage(signed.channelId, signed);
    // Dedup-Guard wie im Empfangspfad: das changed-Event aus save hat die
    // Nachricht bereits per Verlauf-Reload in den State gebracht.
    setChatMessages(prev => prev.some(m => m.id === signed.id) ? prev : [...prev, signed]);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "space-chat-msg", msg: wire }));
    }
    // 873i/880: Wecken bei geschlossener App — inhaltsfrei, in EINEM Aufruf,
    // damit der Deckel für beide Klassen zusammen gilt.
    //  • @Erwähnte sind persönlich angesprochen → `important` (weckt jeden, der
    //    das Haus nicht auf „Stumm" hat).
    //  • Die normale Nachricht → `chat`, weckt also nur Mitglieder, die dieses
    //    Haus ausdrücklich auf „Alle" gestellt haben (Aras 873o: Standard ist
    //    „Nur Erwähnungen", kein Weck-Sturm bei großen Häusern).
    // Wer nichts veröffentlicht hat, zählt als Standard und wird vom Chat nicht
    // geweckt — die Kenntnislücke stellt niemanden ungefragt lauter.
    //
    // NUR an Mitglieder, die diesen Kanal auch LESEN dürfen (`canSeeChannel`,
    // gleiche Regel wie `postWakeTargets` bei einem rollen-beschränkten Beitrag):
    // ein Gast, der den Kanal nicht sieht, bekäme sonst „Neues aus dem Haus" für
    // etwas, das er nach dem Öffnen nirgends findet — und erführe nebenbei, dass
    // in einem für ihn gesperrten Kanal gerade geschrieben wird.
    if (selectedSpace && openChannel) {
      const readers = (selectedSpace.members ?? [])
        .filter(m => canSeeChannel(memberRoleList(m), openChannel))
        .map(m => m.deviceId);
      wakeSpaceMembers(identity, selectedSpace, {
        important: Array.isArray(signed.mentions) ? signed.mentions.filter(id => readers.includes(id)) : [],
        chat: readers,
      });
    }
    if (selectedSpace && openChannel) {
      const preview = signed.type === "image" ? "[Bild]" : signed.type === "audio" ? "[Sprachnachricht]" : signed.type === "file" ? `[${signed.fileName}]` : signed.text;
      updateSpace({
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === openChannel.id ? { ...ch, lastMessage: preview, lastMessageTime: signed.timestamp } : ch
        ),
      });
    }
  };

  const handleSendFile = async (file: File, type: "image" | "file") => {
    if (!openChannel || !identity) return;
    const msgId = `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setUploadProgress({ msgId, percent: 0, fileName: file.name });

    // 870: GROSSE Datei — die Bytes bleiben, wo sie sind. Die Nachricht trägt
    // nur Kopfdaten und den Finger-Abdruck; die Bytes holen sich die Mitglieder
    // gestückelt nach (`space-chat-files.ts`). Keine Größen-Grenze mehr: die
    // Datei wird nie am Stück gelesen, weder hier noch drüben.
    if (file.size >= CHUNKED_MIN_BYTES) {
      try {
        const fileHash = await fileFingerprint(file);
        setUploadProgress({ msgId, percent: 100, fileName: file.name });
        await sendSpaceChatMsg({
          id: msgId,
          channelId: openChannel.id,
          authorId: identity.deviceId,
          authorName: identity.displayName,
          text: "",
          timestamp: new Date().toISOString(),
          type,
          fileName: file.name,
          fileMime: file.type,
          fileHash,
          fileSize: file.size,
          // Rein lokal: `saveSpaceChatMessage` legt die Bytes über
          // `externalizeMedia` im Medien-Speicher ab. Über die Leitung geht das
          // Feld nie (steht in keiner der beiden Wire-Listen).
          fileBlob: file,
        });
      } catch (err) {
        console.warn("[space-chat] large file send failed", err);
        setSendError(t('spaces.encryptBlocked'));
      } finally {
        setUploadProgress(null);
      }
      return;
    }

    // 201b: Datei geht denselben Weg wie eine Sprachnachricht (startRecording) —
    // EIN `space-chat-msg`-Paket mit `fileData` als dataURL über
    // `sendSpaceChatMsg`. Damit (a) erreicht die Datei alle Mitglieder über
    // processIncomingMsg + Gossip/Backfill und (b) werden Dateiinhalt, fileName
    // und fileMime im Sender-Key-/MLS-Ciphertext gekapselt — der Server sieht
    // nur Chiffrat. Der alte chunked-Pfad (space-chat-chunk) hatte nie einen
    // Empfangs-Reassembler und schickte die Inhalte zudem im Klartext.
    // 870: Dieser Weg gilt nur noch für KLEINE Dateien (< CHUNKED_MIN_BYTES) —
    // da ist eine DataURL schnell und unproblematisch. Alles Größere geht oben
    // gestückelt raus und kennt keine Grenze mehr.
    const reader = new FileReader();
    reader.onprogress = (e) => {
      if (e.lengthComputable) {
        setUploadProgress({ msgId, percent: Math.round((e.loaded / e.total) * 100), fileName: file.name });
      }
    };
    reader.onerror = () => setUploadProgress(null);
    reader.onload = async () => {
      const msg: SpaceChatMessage = {
        id: msgId,
        channelId: openChannel.id,
        authorId: identity.deviceId,
        authorName: identity.displayName,
        text: "",
        timestamp: new Date().toISOString(),
        type,
        fileData: reader.result as string,
        fileName: file.name,
        fileMime: file.type,
      };
      setUploadProgress({ msgId, percent: 100, fileName: file.name });
      try {
        // sendSpaceChatMsg signiert, verschlüsselt (Sender-Key/MLS), speichert
        // lokal und aktualisiert die Channel-Vorschau ([Bild]/[Dateiname]).
        await sendSpaceChatMsg(msg);
      } finally {
        setUploadProgress(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    // 870: Das ist eine RÜCKFRAGE, keine Grenze — jede Größe geht durch. Sie
    // bleibt, weil eine mehrere Gigabyte große Datei den Kanal eine Weile
    // beschäftigt und man das versehentlich anstößt; „Trotzdem senden" schickt
    // sie. Die frühere Grenze steckte nicht hier, sondern im Weg dahinter (eine
    // Datei am Stück in einer Nachricht) — der ist jetzt gestückelt.
    if (file.size > 50 * 1024 * 1024) {
      setShowLargeFileWarning(file);
      return;
    }
    const isImage = file.type.startsWith("image/");
    handleSendFile(file, isImage ? "image" : "file");
  };

  const confirmLargeFile = () => {
    if (!showLargeFileWarning) return;
    const file = showLargeFileWarning;
    setShowLargeFileWarning(null);
    const isImage = file.type.startsWith("image/");
    handleSendFile(file, isImage ? "image" : "file");
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm" });
      audioChunksRef.current = [];
      mr.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => {
          if (!openChannel || !identity) return;
          const msg: SpaceChatMessage = {
            id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            channelId: openChannel.id,
            authorId: identity.deviceId,
            authorName: identity.displayName,
            text: "",
            timestamp: new Date().toISOString(),
            type: "audio",
            fileData: reader.result as string,
            fileMime: "audio/webm",
          };
          sendSpaceChatMsg(msg);
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setIsRecording(true);
    } catch { /* mic not available */ }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const toggleAudioPlayback = (msgId: string, dataUrl: string) => {
    if (playingAudio === msgId) {
      audioRefs.current[msgId]?.pause();
      setPlayingAudio(null);
      return;
    }
    if (playingAudio && audioRefs.current[playingAudio]) {
      audioRefs.current[playingAudio].pause();
    }
    if (!audioRefs.current[msgId]) {
      const audio = new Audio(dataUrl);
      audio.onended = () => setPlayingAudio(null);
      audioRefs.current[msgId] = audio;
    }
    audioRefs.current[msgId].play();
    setPlayingAudio(msgId);
  };

  const handleChatInputChange = (value: string) => {
    setChatInput(value);
    // Detect @mention trigger
    const lastAt = value.lastIndexOf("@");
    if (lastAt >= 0 && (lastAt === 0 || value[lastAt - 1] === " ")) {
      const after = value.slice(lastAt + 1);
      if (!after.includes(" ")) {
        setShowMentions(true);
        setMentionFilter(after.toLowerCase());
        return;
      }
    }
    setShowMentions(false);
  };

  const insertMention = (member: { deviceId: string; displayName: string }) => {
    const lastAt = chatInput.lastIndexOf("@");
    const before = chatInput.slice(0, lastAt);
    setChatInput(`${before}@${member.displayName} `);
    setShowMentions(false);
  };

  // Extract mentions from text. A name is only counted when "@name" sits at a
  // token boundary: the "@" must start the text or follow whitespace, and the
  // name must not be immediately followed by another name character (letter,
  // digit, "_" or "-"). This avoids prefix matches like "Anna" inside
  // "@Anna-Lena" or hits in the middle of a word.
  const extractMentions = (text: string, members: { deviceId: string; displayName: string }[]): string[] => {
    return members.filter(m => {
      const escaped = m.displayName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|\\s)@${escaped}(?![\\p{L}\\p{N}_-])`, "u");
      return re.test(text);
    }).map(m => m.deviceId);
  };

  // 1173b: Prüft, ob die eigene Rolle Lese-Zugriff auf den künftigen Kanal
  // hätte. `channelPublic === true` öffnet den Kanal für alle Rollen
  // (Vorraum-Sicht), also brauchts dann keinen Self-Access-Check.
  const wouldHaveOwnAccess = (): boolean => {
    if (channelPublic) return true;
    const myMember = selectedSpace?.members.find(m => memberHasDevice(m, identity?.deviceId));
    if (!myMember) return false;
    // 187j: Zugriff über IRGENDEINE eigene Rolle (multi-role).
    return memberRoleList(myMember).some(r => channelReadRoles.has(r as string));
  };

  // 224b: Setzt das Kanal-Formular auf den Default zurück (nur Gast).
  // Muss überall laufen, wo das Formular geöffnet oder geschlossen wird —
  // sonst bleiben Rollen/Vorraum vom vorher bearbeiteten Kanal stehen.
  const resetChannelForm = () => {
    setChannelName("");
    setChannelWriteRoles(new Set(["guest"]));
    setChannelReadRoles(new Set(["guest"]));
    setChannelPublic(false);
    setEditingChannelId(null);
  };

  const persistCreateChannel = () => {
    if (!channelName.trim() || !selectedSpace) return;
    if (editingChannelId) {
      const updated = {
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === editingChannelId ? {
            ...ch,
            name: channelName.trim(),
            // 1173b: Kein Auto-Insert von founder/admin mehr.
            readRoles: Array.from(channelReadRoles),
            writeRoles: Array.from(channelWriteRoles),
            public: channelPublic,
          } : ch
        ),
      };
      updateSpace(updated);
      // 182j: Wurde readRoles enger gesetzt und verliert dadurch ein Mitglied den
      // Lese-Zugriff, rotiert das Hauptgerät den Sender-Key dieses Kanals.
      // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
      // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
      if (identity) {
        rotateSenderKeysForRevokedReaders({
          myDeviceId: identity.deviceId,
          spaceId: updated.id,
          before: { channels: selectedSpace.channels, members: selectedSpace.members },
          after: { channels: updated.channels, members: updated.members },
        }).catch(err => console.warn("[sender-keys] rotate after channel edit failed", err));
      }
    } else {
      const channel: SpaceChannel = {
        id: `ch-${Date.now().toString(36)}`,
        spaceId: selectedSpace.id,
        name: channelName.trim(),
        isGlobal: false,
        // 1173b: Kein Auto-Insert von founder/admin mehr.
        readRoles: Array.from(channelReadRoles),
        writeRoles: Array.from(channelWriteRoles),
        public: channelPublic,
        createdAt: new Date().toISOString(),
        unreadCount: 0,
      };
      updateSpace({ ...selectedSpace, channels: [...(selectedSpace.channels ?? []), channel] });
    }
    resetChannelForm();
    setShowCreateChannel(false);
    setPendingCreateChannel(null);
  };

  const handleCreateChannel = () => {
    if (!channelName.trim() || !selectedSpace) return;
    // 1173b: Wenn der Ersteller sich selbst keinen Lese-Zugriff gibt,
    // erst Confirmation-Dialog zeigen — Privacy-by-Design heißt der
    // Gründer kann sich aus eigenen Kanälen aussperren, aber nicht
    // versehentlich.
    if (!wouldHaveOwnAccess()) {
      setPendingCreateChannel(editingChannelId ? "edit" : "create");
      return;
    }
    persistCreateChannel();
  };

  // 1173b: „Mir Zugriff geben" im Confirmation-Dialog — fügt die eigene
  // Rolle in readRoles + writeRoles ein und erstellt dann den Kanal.
  const handleGrantSelfAccessAndCreate = () => {
    const myRole = selectedSpace?.members.find(m => memberHasDevice(m, identity?.deviceId))?.role;
    if (myRole) {
      setChannelReadRoles(prev => new Set([...prev, myRole as string]));
      setChannelWriteRoles(prev => new Set([...prev, myRole as string]));
    }
    setPendingCreateChannel(null);
    // Persist mit den frisch erweiterten Mengen — setState ist async,
    // also direkt mit lokalen Arrays speichern statt auf Re-Render warten.
    if (!channelName.trim() || !selectedSpace) return;
    const nextRead = myRole ? Array.from(new Set([...channelReadRoles, myRole as string])) : Array.from(channelReadRoles);
    const nextWrite = myRole ? Array.from(new Set([...channelWriteRoles, myRole as string])) : Array.from(channelWriteRoles);
    if (editingChannelId) {
      const updated = {
        ...selectedSpace,
        channels: selectedSpace.channels.map(ch =>
          ch.id === editingChannelId ? {
            ...ch,
            name: channelName.trim(),
            readRoles: nextRead,
            writeRoles: nextWrite,
            public: channelPublic,
          } : ch
        ),
      };
      updateSpace(updated);
    } else {
      const channel: SpaceChannel = {
        id: `ch-${Date.now().toString(36)}`,
        spaceId: selectedSpace.id,
        name: channelName.trim(),
        isGlobal: false,
        readRoles: nextRead,
        writeRoles: nextWrite,
        public: channelPublic,
        createdAt: new Date().toISOString(),
        unreadCount: 0,
      };
      updateSpace({ ...selectedSpace, channels: [...(selectedSpace.channels ?? []), channel] });
    }
    resetChannelForm();
    setShowCreateChannel(false);
  };

  const startEditChannel = (ch: SpaceChannel) => {
    setChannelName(ch.name);
    // 1173b: Kein Filter mehr — founder/admin sind keine Auto-Rollen,
    // sondern normale Picker-Optionen. Alte Kanäle behalten ihre Werte 1:1.
    setChannelReadRoles(new Set(ch.readRoles));
    setChannelWriteRoles(new Set(ch.writeRoles));
    setChannelPublic(ch.public ?? false);
    setEditingChannelId(ch.id);
    setShowCreateChannel(true);
  };

  const startEditRole = (cr: CustomRole) => {
    setNewRoleName(cr.name);
    setNewRoleColor(toPaletteTone(cr.color));
    // Defaults für Bestands-Rollen, die die neuen Permission-Flags noch nicht persistiert haben.
    const defaults = { manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, moderateCalls: false, manageRoles: false };
    setNewRolePerms({ ...defaults, ...cr.permissions, visibleSettingsSections: [...(cr.permissions.visibleSettingsSections ?? [])] });
    setEditingRoleId(cr.id);
    setShowCreateRole(true);
  };

  // 181d: Rollennamen prüfen. Eine Custom-Rolle darf nicht wie eine der
  // festen Rollen (founder/admin/guest) heißen — sonst greift an vielen
  // Stellen myRole==="admin" als Vollzugriff. Und zwei Custom-Rollen mit
  // gleichem Namen machen die namensbasierte Rechte-Zuordnung
  // (member.role = cr.name) mehrdeutig. Liefert einen i18n-Fehlertext
  // oder null, wenn der Name ok ist (leerer Name = null, Button ist eh aus).
  // 1103p: Formfehler der Antrags-E-Mail, direkt am Feld (Muster wie
  // `roleNameError` darunter). Solange nichts getippt ist: kein Fehler —
  // dass das Feld ausgefüllt sein MUSS, sagt schon der gesperrte Knopf.
  const fskAntragEmailError = (() => {
    const trimmed = fskAntragEmail.trim();
    if (!trimmed) return null;
    return isEmailShaped(trimmed) ? null : t('spaces.protectionEmailInvalid');
  })();

  const roleNameError = (() => {
    const trimmed = newRoleName.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    const reserved = [
      "founder", "admin", "guest",
      t('spaces.role_founder'), t('spaces.role_admin'), t('spaces.role_guest'),
    ].map(s => s.toLowerCase());
    if (reserved.includes(lower)) return t('spaces.roleNameReserved');
    const dup = (selectedSpace?.customRoles ?? []).some(
      r => r.id !== editingRoleId && r.name.trim().toLowerCase() === lower
    );
    if (dup) return t('spaces.roleNameDuplicate');
    return null;
  })();

  const handleTransferFounder = async (toDeviceId: string) => {
    if (!selectedSpace || !identity) return;
    // 863: Eine manuelle Übergabe muss vom ABGEBENDEN Gründer signiert sein —
    // sonst verwerfen die Empfänger den founderId-Wechsel (er ist ja keine
    // Nachfolge). Nur der aktuelle Gründer kann sie ausstellen; scheitert die
    // Signatur (kein Konto-Zertifikat / Touch abgebrochen), wird NICHT übergeben,
    // sonst stünde der Wechsel nur lokal und die anderen Geräte lehnten ihn ab
    // (gespaltenes Haus).
    if (identity.deviceId !== selectedSpace.founderId) return;
    setTransferError(null);
    const transfer = await createFounderTransfer({ spaceId: selectedSpace.id, newFounderId: toDeviceId, allowTouch: true });
    // Die Wahl bleibt stehen: wer die Unterschrift abgebrochen hat, will sie
    // gleich noch einmal geben — und nicht erst wieder das Mitglied heraussuchen.
    if (!transfer) { setTransferError(t('spaces.founderTransferFailed')); return; }
    const updated = {
      ...selectedSpace,
      founderId: toDeviceId,
      founderTransfer: transfer,
      // 203b/BEFUND C: Heartbeat-Stempel auf jetzt frischen — wie Erstell- und
      // Auto-Übernahme-Pfad. Sonst erbt der neue Gründer einen evtl. alten
      // founderLastSeen und heilt sich erst beim nächsten 6h-Heartbeat.
      founderLastSeen: new Date().toISOString(),
      // `updatedAt` = LWW-Anker des Roster-Merges — beide Rollen-Wechsel stempeln.
      members: applyFounderHandover(selectedSpace.members, {
        newFounderId: toDeviceId, oldFounderId: identity.deviceId, stamp: new Date().toISOString(),
      }),
    };
    updateSpace(updated);
    // Server-Anker mit übergeben: Verzeichnis-Eintrag und Abo-Zeile führen den
    // Gründer server-seitig. Ohne diesen Aufruf behielte der ABGEBENDE die
    // Gründer-Rechte auf dem Server, und der neue könnte den Verzeichnis-
    // Eintrag nicht mehr pflegen. Ich bin hier noch der eingetragene Anker,
    // also darf ich ihn weitergeben.
    // Gekapselt, damit ein fehlender Signier-Schlüssel nicht die Sender-Key-
    // Rotation darunter verschluckt — die Übergabe selbst steht schon.
    try {
      giveFounderAnchor(selectedSpace.id, identity.deviceId, toDeviceId, {
        signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk,
      }).catch(() => {});
    } catch { /* ohne Signier-Schlüssel bleibt der Anker stehen; der Takt des Nachfolgers holt ihn nach */ }
    // 182j: Die Gründer-Übergabe stuft den alten Gründer auf admin herab — verliert
    // er dadurch Lese-Zugriff auf founder-only-Kanäle, rotieren deren Sender-Keys.
    // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
    // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
    if (identity) {
      rotateSenderKeysForRevokedReaders({
        myDeviceId: identity.deviceId,
        spaceId: updated.id,
        before: { channels: selectedSpace.channels, members: selectedSpace.members },
        after: { channels: updated.channels, members: updated.members },
      }).catch(err => console.warn("[sender-keys] rotate after founder transfer failed", err));
    }
    setTransferToMember(null);
  };

  const handleDeleteChannel = (channelId: string) => {
    if (!selectedSpace) return;
    const updated = {
      ...selectedSpace,
      channels: selectedSpace.channels.filter(ch => ch.id !== channelId),
    };
    updateSpace(updated);
    if (openChannel?.id === channelId) handleCloseChannel();
  };

  // ── Unterräume ──

  // 1173b: Raum-Default-Channel hat per default `readRoles = []` — niemand
  // sieht ihn. `persistCreateRoom` persistet entweder mit leeren Rollen
  // (Creator sperrt sich aus) oder mit der Creator-Rolle in readRoles/writeRoles
  // (Self-Access-Pfad), je nach `grantSelfAccess`.
  const persistCreateRoom = (grantSelfAccess: boolean = false) => {
    if (!roomName.trim() || !selectedSpace) return;
    const myRole = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role;
    const newRoomId = `sub-${Date.now().toString(36)}`;
    const grantRoles = grantSelfAccess && myRole ? [myRole as string] : [];
    const generalChannel: SpaceChannel = {
      id: `ch-sub-${newRoomId}`,
      spaceId: selectedSpace.id,
      name: "Allgemein",
      isGlobal: false,
      readRoles: grantRoles,
      writeRoles: grantRoles,
      createdAt: new Date().toISOString(),
      unreadCount: 0,
    };
    // Aufgabe 1195b: parentRoomId nur übernehmen, wenn er auf einen Raum im
    // selben Space zeigt und keinen Zyklus erzeugt. Falls Validierung schief
    // geht, fällt der neue Raum still auf die Wurzel zurück — kein Crash.
    const parentValid = pendingParentRoomId
      && !validateRoomParent(selectedSpace.rooms ?? [], selectedSpace.id, null, pendingParentRoomId);
    const room: Room = {
      id: newRoomId,
      spaceId: selectedSpace.id,
      name: roomName.trim(),
      creatorId: identity?.deviceId,
      memberIds: Array.from(roomMemberIds),
      channels: [generalChannel],
      createdAt: new Date().toISOString(),
      ...(parentValid ? { parentRoomId: pendingParentRoomId! } : {}),
      // Aufgabe 1196b: Default-Sichtbarkeit für Organigramm. b5 liefert den
      // Picker in den Raum-Settings, neue Räume starten bei 'house_members'.
      orgVisibility: DEFAULT_ORG_VISIBILITY,
    };
    const updated = {
      ...selectedSpace,
      rooms: [...(selectedSpace.rooms ?? []), room],
    };
    updateSpace(updated);
    setRoomName("");
    setRoomMemberIds(new Set());
    setShowCreateRoom(false);
    setPendingParentRoomId(null);
  };

  // 180e: Raum-Löschen ist kaskadierend und nicht umkehrbar — deshalb nie mit
  // einem Tipp. Der Knopf öffnet eine Sicherheitsabfrage (requestDeleteRoom);
  // hängen Unter-Räume dran, kommt eine bewusst deutliche Doppel-Bestätigung
  // (stage 2). performDeleteRoom führt die eigentliche Kaskade aus.
  const requestDeleteRoom = (roomId: string) => {
    setDeleteRoomId(roomId);
    setDeleteRoomStage(1);
    deleteRoomStageRef.current = 1;
  };
  const performDeleteRoom = (roomId: string) => {
    if (!selectedSpace) return;
    // Aufgabe 1195b: Cascade-Delete — alle Nachfahren (Räume mit
    // parentRoomId-Pfad zu diesem Raum) müssen mit weg, sonst bleiben
    // verwaiste Räume mit toter parentRoomId-Referenz hängen.
    const rooms = selectedSpace.rooms ?? [];
    const descendants = getRoomDescendants(rooms, roomId).map(r => r.id);
    const toRemove = new Set<string>([roomId, ...descendants]);
    const updated = {
      ...selectedSpace,
      rooms: rooms.filter(sr => !toRemove.has(sr.id)),
    };
    updateSpace(updated);
    if (openRoom && toRemove.has(openRoom.id)) setOpenRoom(null);
    setDeleteRoomId(null);
    setDeleteRoomStage(1);
    deleteRoomStageRef.current = 1;
  };

  const renderHeader = (title: string, backAction: () => void, action?: { label: string; onClick: () => void }) => (
    <AppHeader
      title={title}
      onBack={backAction}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
      actions={action ? [{ id: "create", label: action.label, icon: Plus, onClick: action.onClick }] : undefined}
    />
  );

  /**
   * Aufgabe 415: BEITRITTS-BESTÄTIGUNG — der Anfragende sieht, welche Angabe das
   * Haus verlangt, und willigt durch den Beitritt bewusst ein.
   *
   * 1198: Steht hier als Helfer und **gehört in JEDEN Ansichts-Zweig**, nicht nur
   * in einen. `pendingJoin` wird aus mehreren Ansichten gesetzt — aus „Häuser
   * entdecken" (Knopf „Beitreten"), aus „Einladung annehmen" (Kurzcode/Kamera)
   * und aus der Liste heraus, wenn eine Einladung von außen hereinkommt
   * (`?invite=`/allgemeiner QR-Scanner). Jeder `view === …`-Zweig kehrt eigen
   * zurück; lag der Dialog nur in einem davon, setzte der Knopf zwar den Zustand,
   * aber nichts erschien — der Knopf war stumm tot. Wer einen neuen Zweig anlegt,
   * nimmt `{renderJoinConfirm()}` mit.
   */
  const renderJoinConfirm = () => {
    if (!pendingJoin) return null;
    const req = pendingJoin.requirement;
    const fullNameMissing = req === 'fullName' && !joinFullNameInput.trim();
    const close = () => { if (!joinSubmitting) { setPendingJoin(null); setJoinFullNameInput(""); setJoinError(null); } };
    return (
      <AdaptiveSheet open onClose={close} size="md" className="space-y-4">
        <DialogTitle className="flex items-center gap-2 text-sm font-bold text-fg">
          <UserPlus size={18} aria-hidden="true" />
          {t('spaces.joinConfirmTitle', { name: pendingJoin.spaceName })}
        </DialogTitle>

        {req === 'none' && (
          <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.joinReqNone')}</p>
        )}

        {req === 'displayName' && (
          <div className="space-y-2">
            <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.joinReqDisplayName')}</p>
            <div className="bg-surface border border-line rounded-xl px-3 py-2">
              <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-0.5">{t('spaces.joinReqDisplayNameLabel')}</p>
              {/* 961: Ein Konto ohne gesetzten Namen hat hier einen LEEREN
                  Anzeigenamen (früher stand die Geräte-Kennung drin). Ein
                  leeres Feld unter der Beschriftung „Dein Anzeigename" sieht
                  kaputt aus — darum dieselbe Kaskade wie überall sonst:
                  echter Name → lesbare AL-ID → „Unbekannt". */}
              <p className="text-sm text-fg font-medium">{ownDisplayName()}</p>
            </div>
          </div>
        )}

        {req === 'fullName' && (
          <div className="space-y-2">
            <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.joinReqFullName')}</p>
            <TextField
              id="join-full-name"
              value={joinFullNameInput}
              onChange={setJoinFullNameInput}
              label={t('spaces.joinFullNameLabel')}
              hint={t('spaces.joinReqFullNameHint')}
              placeholder={t('spaces.joinFullNamePlaceholder')}
              maxLength={100}
              autoComplete="name"
              size="sm"
            />
          </div>
        )}

        <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.joinConsentNote')}</p>

        <div className="flex gap-2">
          <Button variant="ghost" size="md" className="flex-1" onClick={close} disabled={joinSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            className="flex-1"
            onClick={submitPendingJoin}
            disabled={joinSubmitting || fullNameMissing}
            aria-describedby={joinError ? "join-absage" : undefined}
          >
            {t('spaces.joinConfirmButton')}
          </Button>
        </div>
        {joinError && <InlineError id="join-absage">{joinError}</InlineError>}
      </AdaptiveSheet>
    );
  };

  // 196b: Ziehen nur im Modus "Aktivität" ohne Suche/Tag-Filter erlaubt. Bei aktiver
  // Sortierung/Filterung/Suche weicht die gezeigte Liste (filteredSpaces) von der
  // gespeicherten Reihenfolge ab — Ziehen würde dann eine verdrehte Ordnung speichern.
  const canReorder = sortMode === "activity" && !searchQuery.trim() && !filterTag;

  // newOrder ist die neu sortierte SICHTBARE Liste (filteredSpaces). FSK-versteckte
  // Räume sind nicht enthalten und werden hier wieder angehängt, damit setSpaces sie
  // nicht aus dem Zustand wirft.
  const handleReorder = (newOrder: Space[]) => {
    isDragging.current = true;
    setSpaces(prev => {
      const visibleIds = new Set(newOrder.map(s => s.id));
      const hidden = prev.filter(s => !visibleIds.has(s.id));
      const merged = [...newOrder, ...hidden];
      saveOrder(merged);
      return merged;
    });
    setTimeout(() => { isDragging.current = false; }, 200);
  };

  // 196b: Karten-Inhalt einer Raum-Kachel — geteilt zwischen Zieh-Modus
  // (SortableTile) und statischer Liste (plain div).
  const renderSpaceCard = (space: Space) => {
    // EIN Griff in den Erscheinungsbild-Speicher pro Kachel, nicht zwei. Dort
    // liegen auch die Bild-Icons als dataURL — jeder Griff parst den ganzen
    // Topf, und die Liste rendert ihn einmal pro Haus.
    const app = loadAppearance(space.id);
    // Schriftfarbe, die das Haus für seine Farb-Fläche gewählt hat (0.1.42).
    // `undefined` = nichts gewählt, dann bleibt die Kachel bei den Text-Rollen
    // wie bisher. Gefahr/Warnung unten bleiben in JEDEM Fall unangetastet.
    // 1172h: Ohne eigene Wahl steht die Aufschrift WEISS, nicht auf den
    // Text-Rollen. Die Kachel ist eine voll-deckende Palette-Flaeche
    // (`-solid`, fester Mittelton L 0.53) — und fuer die sagt 0.1.2 seit jeher
    // „weisse Aufschrift", gemessen 4,62:1 bis 5,71:1 auf allen acht Toenen.
    // Der frueher hier stehende Rueckfall auf `text-fg`/`text-fg-muted` mass
    // in Hell 3,40:1 fuer den Namen und 1,40:1 fuer die Beschreibung, in
    // Dunkel 2,13:1 fuer die Beschreibung — die zweite Zeile war praktisch
    // unsichtbar, und zwar bei JEDEM Haus, das die Einstellung nie angefasst
    // hat, also bei fast allen (R5). Gefunden vom Ansichts-Modus des
    // UI-Standard-Pruefers, Faelle `haus/liste` und `haus/reiter-*`.
    const inkClass = spaceTextClass(app?.textColor) ?? "text-white";
    const inkMutedClass = spaceTextMutedClass(app?.textColor) ?? "text-white";
    return (
      <div
        /* Voll-deckender Palette-Ton statt roher Verlaufs-Klassen (0.1.42).
           `space.color` trägt seit der Farb-Auswahl einen Ton-Namen; als
           `bg-gradient-to-br blue` gab es diese Klasse gar nicht und die
           Kachel blieb farblos. `toPaletteTone` verträgt beides — Ton-Name
           bleibt stehen, ein Bestands-Verlauf wird auf seinen Ton abgebildet. */
        className={`group relative overflow-hidden rounded-2xl border border-line text-start ${PALETTE_SOLID_CLASS[toPaletteTone(space.color)]}`}
      >
        {/* Card content — clickable, horizontal layout */}
        <button
          onClick={() => { if (isDragging.current) return; setSelectedSpace(space); setActiveTab("overview"); setView("detail"); }}
          className="w-full text-start min-w-0 flex items-center gap-3 p-3"
        >
          {/* Icon */}
          {(() => {
            if (app?.icon?.type === "image") return <img src={app.icon.value} className="shrink-0 w-14 h-14 rounded-xl object-cover" />;
            if (app?.icon?.type === "emoji") return <div className={`shrink-0 w-14 h-14 rounded-xl ${MEDIA_SURFACE} backdrop-blur-sm flex items-center justify-center text-2xl`}>{app.icon.value}</div>;
            return <div className={`shrink-0 w-14 h-14 rounded-xl ${MEDIA_SURFACE} backdrop-blur-sm flex items-center justify-center text-xl font-bold`}>{(space.name[0] ?? "").toUpperCase()}</div>;
          })()}
          {/* Text-Block */}
          <div className="flex-1 min-w-0 flex flex-col justify-center">
            <h3 className={`text-base font-bold truncate flex items-center gap-1.5 ${inkClass}`}>
              {space.name}
              {(() => {
                // 1097: Ein geschlossenes Haus ist in der Liste sofort als
                // solches zu erkennen — sonst tippt man es an und wundert sich,
                // warum nichts mehr geht. Der Tod steht vor dem Abo-Stand.
                if (isSpaceDead(space.id)) {
                  return <Lock size={12} className={`shrink-0 ${inkMutedClass}`} aria-hidden="true" />;
                }
                // Der Anker ging nicht durch. Steht VOR dem Abo-Stand: wem das
                // Haus auf dem Server gehört, ist die grundlegendere Frage als
                // ob es bezahlt ist — und ohne Anker gibt es gar nichts zu
                // bezahlen. Ohne diese Zeile sähe ein besetztes Haus in der
                // Liste heil aus, und genau das war der Befund („der
                // Bestohlene merkt nichts", 1273).
                if (space.founderId === identity?.deviceId && anchorFailures.some(f => f.spaceId === space.id)) {
                  return <CloudOff size={12} className="text-danger shrink-0" aria-hidden="true" />;
                }
                const ps = effectiveSpacePayStatus(ensureSpacePayState(space));
                if (ps === "suspended" || ps === "deleted_pending") {
                  return <Lock size={12} className="text-danger shrink-0"  aria-hidden="true" />;
                }
                if (ps === "grace") {
                  return <Euro size={12} className="text-warning shrink-0"  aria-hidden="true" />;
                }
                return null;
              })()}
            </h3>
            {space.description && <p className={`text-xs mt-0.5 line-clamp-1 ${inkMutedClass}`}>{space.description}</p>}
            {(() => {
              if (isSpaceDead(space.id)) {
                return <p className={`text-[10px] mt-0.5 ${inkMutedClass}`}>{t('spaces.deadListLabel')}</p>;
              }
              // Gleiche Rangfolge wie beim Zeichen oben. Zwei Texte, weil die
              // beiden Lagen verschieden schwer sind: „gehört jemand anderem"
              // ist endgültig und braucht uns, „nicht auf dem Server" geht von
              // selbst vorbei (**P14**).
              // Gleiche Gründer-Schranke wie beim Zeichen: ein Eintrag kann
              // stehen bleiben, nachdem das Haus den Gründer gewechselt hat
              // (der Wiederhol-Takt fasst fremde Häuser nicht an, räumt ihn
              // dort also nie weg). Dem Nachfolger wäre er eine Auskunft über
              // ein Haus, das nicht mehr seins ist (**P9**).
              const anchorFail = space.founderId === identity?.deviceId
                ? anchorFailures.find(f => f.spaceId === space.id)
                : undefined;
              if (anchorFail) {
                return <p className="text-[10px] text-danger mt-0.5">{anchorFail.reason === 'fremd' ? t('spaces.anchorListForeign') : t('spaces.anchorListPending')}</p>;
              }
              const ps = effectiveSpacePayStatus(ensureSpacePayState(space));
              if (ps === "suspended" || ps === "deleted_pending") {
                return <p className="text-[10px] text-danger mt-0.5">{t('spaces.roomSubListSuspended')}</p>;
              }
              if (ps === "grace") {
                return <p className="text-[10px] text-warning mt-0.5">{t('spaces.roomSubListGrace')}</p>;
              }
              return null;
            })()}
            {(() => {
              const unread = (space.channels ?? []).reduce((s, ch) => s + (ch.unreadCount ?? 0), 0);
              // 873u: Steht keine echte Zahl zur Verfügung (Kanal nie offen gehabt →
              // die Nachrichten liegen noch nicht auf dem Gerät), zeigt der mit-
              // gesyncte Kanal-Stand wenigstens, DASS es Neues gibt: ein Punkt statt
              // einer erfundenen Zahl.
              const unseen = countUnseenChannels(collectSpaceChannels(space));
              if (unread > 0) {
                return (
                  <div className="flex items-center mt-1">
                    <span className="ms-auto">
                      <Badge form="count" tone="accent" count={unread} max={9} ariaLabel={t('spaces.unreadCountAria', { count: unread })} />
                    </span>
                  </div>
                );
              }
              return unseen > 0 ? (
                <div className="flex items-center mt-1">
                  <span
                    className="ms-auto w-2.5 h-2.5 rounded-full bg-accent"
                    role="img"
                    aria-label={t('spaces.unseenDotLabel')}
                  />
                </div>
              ) : null;
            })()}
          </div>
        </button>
      </div>
    );
  };

  // ── LIST VIEW ──
  if (view === "list") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={t('spaces.title')}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          actions={[
            {
              id: "create",
              label: t('spaces.newSpace'),
              icon: Plus,
              onClick: () => setView("newMenu"),
            },
            /* 1154: Die Haus-Suche steht hier selbst im Menü, nicht nur eine
               Ebene tiefer hinter „Neues Haus". Vorher war der einzige Eintrag
               mit einer Lupe die Filter-Leiste darunter — und die gibt es erst,
               wenn schon ein Haus da ist. Wer noch in keinem Haus ist (also
               genau der, der suchen will) sah damit gar nichts zum Suchen und
               las das als Alters-Sperre. Gestuft ist die Suche NICHT (Katalog
               `Agenten/FSK-Stufen.md`, „Haus-Suche"): gefiltert wird allein ihr
               Ergebnis, am Server, nach der eigenen Stufe. `searchHidden` bleibt
               davor — das ist der Verwalter-Schalter für ein Kind unter 12 und
               das Konto, das ohnehin nirgends beitreten kann, beides aus 1129b. */
            ...(!searchHidden
              ? [
                  {
                    id: "discover",
                    label: t('spaces.discoverLabel'),
                    icon: Search,
                    onClick: () => { setDiscoverFrom("list"); setView("discover"); },
                  },
                ]
              : []),
            ...(spaces.length > 0
              ? [
                  {
                    id: "search",
                    // 1154: „Haus suchen…" hieß bis hier die Leiste, die NUR die
                    // eigenen Häuser filtert — derselbe Wortlaut wie die echte
                    // Suche, und sichtbar nur mit Haus. Genau daran ist der
                    // Unterschied zwischen zwei Konten als Alters-Sperre gelesen
                    // worden. Name und Symbol sagen jetzt, was sie tut.
                    label: t('spaces.filterMine'),
                    icon: Filter,
                    active: searchOpen,
                    onClick: () => { setSearchOpen(!searchOpen); if (!searchOpen) setTimeout(() => searchInputRef.current?.focus(), 100); },
                  },
                  {
                    id: "sort",
                    label: t('spaces.sortMenu'),
                    icon: ArrowUpDown,
                    submenu: ([
                      { id: "activity" as const, label: t('spaces.sortModeActivity') },
                      { id: "name" as const, label: t('spaces.sortModeName') },
                      { id: "tags" as const, label: t('spaces.sortModeTags') },
                      { id: "joined" as const, label: t('spaces.sortModeJoined') },
                    ]).map(opt => ({
                      id: `sort-${opt.id}`,
                      label: opt.label,
                      active: sortMode === opt.id,
                      onClick: () => setSortMode(opt.id),
                    })),
                  },
                ]
              : []),
          ]}
        />

        {/* Expandable search bar */}
        <AnimatePresence>
          {searchOpen && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-line">
              {/* Lupe und Leeren-Kreuz bringt die Such-Form selbst mit (0.1.37).
                  Das Kreuz daneben schliesst die Leiste — es steht nur, solange
                  nichts getippt ist; sonst leert erst das Kreuz IM Feld. */}
              <div className="px-4 py-2.5 flex items-center gap-1">
                <TextField
                  form="search"
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={setSearchQuery}
                  ariaLabel={t('spaces.filterMine')}
                  placeholder={t('spaces.filterMine')}
                  size="sm"
                  className="flex-1"
                />
                {!searchQuery && (
                  <button onClick={() => { setSearchOpen(false); setSearchQuery(""); }} aria-label={t('common.close')} className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg">
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {/* 1445: Die Raum-Warteschlangen halten, was ein gerade abwesendes
              Mitglied noch bekommen soll. Nimmt der Speicher sie nicht an, sah
              der Absender bisher ein Ja und beim anderen kam nie etwas an —
              und `list…PendingRooms()` sah den Raum gar nicht mehr. Der Zustand
              steht über der ganzen Liste und nicht am einzelnen Haus, weil der
              Speicher nicht haus-abhaengig ist; ein Schluessel-ANFANG deckt
              alle Raeume auf einmal ab.
              ANHAENGE sind der Sonderfall (11.20): ihre Bytes liegen in der
              IndexedDB und werden weiter angenommen, waehrend der
              Schluessel-Speicher schon voll ist (1445b: 1 MB ging problemlos
              durch). Verloren geht der EINTRAG, der auf sie zeigt — ein
              verwaister Anhang belegt dann Platz, ohne jemandem zu nuetzen.
              Genau darum steht er mit in der Liste. */}
          <StorageFailureNotice
            keys={ROOM_QUEUE_STORAGE_KEYS}
            title={t('spaces.storageFullTitle')}
            fullBody={t('spaces.storageFullBody')}
            className="mb-3"
          />

          {/* Eine Einladung von außen, die nicht trägt. Sie hat keinen Knopf, unter
              den sie gehört — also steht sie hier, wo der Mensch nach dem Öffnen
              des Links landet, und bleibt stehen, bis er sie wegtippt (0.1.56,
              Abgrenzung „Zustand statt Handlung"). */}
          {inviteLinkError && (
            <NoticeBox tone="danger" className="mb-3" icon={<AlertCircle size={16} aria-hidden="true" />}>
              <div className="flex items-start gap-2">
                <p role="alert" className="flex-1 min-w-0">{inviteLinkError}</p>
                <button
                  onClick={() => setInviteLinkError("")}
                  aria-label={t('common.close')}
                  className="shrink-0 min-w-[44px] min-h-[44px] -my-2 flex items-center justify-center text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger rounded-lg"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </NoticeBox>
          )}

          {/* Die Bibliothek (Card 6.96) — der Weg zu den eigenen gebundenen
              Inhalten. Sie steht nur da, wenn es etwas zu sehen gibt: ein leeres
              Regal ist kein Hinweis, sondern Lärm (**P13**). Nicht bei offener
              Suche — dort geht es um Häuser, nicht um Inhalte. */}
          {!searchOpen && libraryCount > 0 && (
            <div className="mb-3">
              <EntityCard
                icon={<Library size={22} aria-hidden="true" />}
                tone="indigo"
                title={t('spaceLibrary.title')}
                subtitle={t('spaceLibrary.entrySubtitle', { count: libraryCount })}
                onClick={() => setView("library")}
                ariaLabel={t('spaceLibrary.entryAria')}
              />
            </div>
          )}

          {/* Tag-Filter Chips — nur bei offener Suche */}
          {searchOpen && spaces.length > 0 && (() => {
            const allTags = Array.from(new Set(spaces.flatMap(s => s.tags ?? [])));
            if (allTags.length === 0) return null;
            return (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {filterTag && (
                  <button onClick={() => setFilterTag(null)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-surface text-fg-muted hover:bg-surface-2 transition-colors">
                    {t('spaces.filterAll')}
                  </button>
                )}
                {allTags.map(tag => (
                  <button key={tag} onClick={() => setFilterTag(filterTag === tag ? null : tag)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                      filterTag === tag ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-surface text-fg-muted hover:bg-surface-2"
                    }`}>
                    {tag}
                  </button>
                ))}
              </div>
            );
          })()}

          {/* 555e: Krisen-Suchanfrage → Notfall-Hilfe statt Treffer. */}
          {isCrisisQuery(searchQuery) && (
            <div className="pb-2"><CrisisHelpCard /></div>
          )}

          {/* 1135: Seit der festverdrahtete Aregoland-Eintrag weg ist, kann die
              Liste wirklich leer sein — vorher stand dort immer mindestens ein
              Haus. Ein leerer Bestand braucht darum eine eigene Antwort:
              „Kein Haus gefunden" ist die Antwort auf eine Suche und stünde
              sonst auch vor einem Nutzer, der noch gar nicht gesucht hat. */}
          {!isCrisisQuery(searchQuery) && filteredSpaces.length === 0 && (
            spaces.length === 0 && !searchQuery.trim() && !filterTag ? (
              <div className="text-center py-12">
                <div className="w-14 h-14 rounded-full bg-surface flex items-center justify-center mx-auto mb-3">
                  <Home size={24} className="text-fg-muted" aria-hidden="true" />
                </div>
                <h3 className="text-sm font-bold mb-1">{t('spaces.emptyHeading')}</h3>
                <p className="text-xs text-fg-muted leading-relaxed max-w-xs mx-auto">{t('spaces.emptyDesc')}</p>
              </div>
            ) : (
              <div className="text-center py-12 text-fg-muted">
                <Search size={32} className="mx-auto mb-3 opacity-50"  aria-hidden="true" />
                <p className="text-sm">{t('spaces.noSearchResults')}</p>
              </div>
            )
          )}

          {/* 196b: Ziehen nur wenn canReorder — sonst statische Liste, damit eine
              gefilterte/sortierte/durchsuchte Ansicht keine verdrehte Reihenfolge speichert.
              values ist immer an die gezeigte Liste (filteredSpaces) gebunden. */}
          {!isCrisisQuery(searchQuery) && filteredSpaces.length > 0 && canReorder && (
            <SortableList
              items={filteredSpaces.map((space) => space.id)}
              activation={tileActivation}
              touchActivation={tileTouchActivation}
              onReorder={(from, to) => handleReorder(moveItem(filteredSpaces, from, to))}
            >
              <div className="space-y-3">
                {filteredSpaces.map((space) => (
                  <SortableTile key={space.id} id={space.id} label={space.name}>
                    {renderSpaceCard(space)}
                  </SortableTile>
                ))}
              </div>
            </SortableList>
          )}
          {!isCrisisQuery(searchQuery) && filteredSpaces.length > 0 && !canReorder && (
            <div className="space-y-3">
              {filteredSpaces.map((space) => (
                <div key={space.id} className="list-none">
                  {renderSpaceCard(space)}
                </div>
              ))}
            </div>
          )}
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── NEW SPACE MENU (3 Optionen) ──
  if (view === "newMenu") {
    // 1258d: Erstellen ist an User-FSK 18 gebunden.
    // 1130a: Die 18 steht nicht mehr als eigene Zahl hier, sondern im Katalog
    // (`space:create`) — und seit 1130a auch am Server (`POST
    // /spaces/:id/subscription`, `POST /invite`). Das hier ist nur noch das
    // Ausblenden; den Riegel trägt der Server (Katalog-Regel 2).
    // `userFsk` steht bewusst im Ausdruck: `hasFskFor` liest den
    // localStorage-Spiegel, und das ist für React kein Zustand — ohne den
    // Zustands-Wert bliebe eine frisch freigeschaltete Stufe bis zum nächsten
    // Start unsichtbar (der Effekt oben zieht ihn am FSK_UPDATED_EVENT nach).
    // `verified` bleibt daneben stehen: das ist keine zweite Stufe, sondern die
    // Frage, ob die Stufe überhaupt vom Server verbürgt ist (`/whoami` setzt
    // sie auf `serverFsk > 0`) — ein alter localStorage-Stand mit einer Zahl
    // ohne Deckung kommt so gar nicht erst bis zum Server-Riegel.
    const canCreateSpace = !!userFsk?.verified && hasFskFor('space:create');
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('spaces.newSpace'), () => setView("list"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-3 max-w-lg mx-auto">
            {/* Space erstellen — 1057m: Wer die Stufe nicht hat, sieht den
                Eintrag GAR NICHT. Vorher stand er abgeblendet da, mit „Erstellen
                ist ab FSK 18 verfügbar" als Untertitel und einem gelben Kasten
                darunter („Solange du nicht verifiziert bist, ist das Erstellen
                gesperrt"). Der gesperrte Knopf UND zweimal die Alters-Begründung —
                genau das schließt Katalog-Regel 1 aus. */}
            {canCreateSpace && (
            <button
              onClick={() => setView("templates")}
              className="w-full flex items-center gap-4 p-5 bg-surface border border-line rounded-2xl transition-all text-start hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent"
            >
              <div className="w-12 h-12 rounded-xl bg-icon-blue-solid text-white flex items-center justify-center shrink-0">
                <Plus size={22} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm">{t('spaces.createSpace')}</div>
                <div className="text-xs text-fg-muted mt-0.5">{t('spaces.createSpaceMenuHint')}</div>
              </div>
              <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
            </button>
            )}

            {/* Häuser entdecken — 1129b: weg, wenn der Verwalter die Haus-Suche
                für sein Kind abgeschaltet hat, und weg für ein Konto, das
                ohnehin nirgends beitreten kann. Ausblenden heißt gar nicht
                rendern (Katalog-Regel 1): kein gesperrter Knopf, kein Hinweis.
                WAS gefunden wird, ändert der Schalter nicht — das macht allein
                der Stufenfilter am Server (Aras: „Inhalt bleibt wie überall
                gleich"). */}
            {!searchHidden && (
            <button
              onClick={() => { setDiscoverFrom("newMenu"); setView("discover"); }}
              className="w-full flex items-center gap-4 p-5 bg-surface hover:bg-surface border border-line rounded-2xl transition-all text-start"
            >
              <div className="w-12 h-12 rounded-xl bg-icon-violet-solid text-white flex items-center justify-center shrink-0">
                <Search size={22} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm">{t('spaces.discoverLabel')}</div>
                <div className="text-xs text-fg-muted mt-0.5">Häuser durchsuchen, die in der Suche stehen, und beitreten</div>
              </div>
              <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
            </button>
            )}

            {/* Einladung annehmen — bleibt auch für ein Kind unter 12 stehen:
                aus dem Beitreten wird dort eine Bitte an seinen Verwalter
                (1129a), der Weg führt also zu etwas. */}
            <button
              onClick={() => setView("scanInvite")}
              className="w-full flex items-center gap-4 p-5 bg-surface hover:bg-surface border border-line rounded-2xl transition-all text-start"
            >
              <div className="w-12 h-12 rounded-xl bg-icon-amber-solid text-white flex items-center justify-center shrink-0">
                <QrCode size={22} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm">Einladung annehmen</div>
                <div className="text-xs text-fg-muted mt-0.5">QR-Code scannen oder Einladungscode eingeben</div>
              </div>
              <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
            </button>
          </div>
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── DISCOVER — Häuser, die in der Suche stehen ──
  if (view === "discover") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('spaces.discoverLabel'), () => setView(discoverFrom))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">

            {/* Suchfeld */}
            <TextField
              form="search"
              value={discoverSearch}
              onChange={setDiscoverSearch}
              ariaLabel={t('spaces.searchPlaceholder')}
              placeholder={t('spaces.searchPlaceholder')}
              size="sm"
            />

            {/* Filter-Leiste */}
            <div className="flex gap-2 flex-wrap">
              {/* Sprache. Die Namen der Sprachen kommen NICHT aus den
                  Sprachdateien: „Deutsch" heißt in jeder Oberfläche „Deutsch"
                  — ein Endonym wird nicht übersetzt, sonst suchte man in der
                  litauischen App nach „Vokiečių" und im Haus stünde „de".
                  Quelle ist die app-weite Liste (`lib/languages.ts`), nicht
                  eine zweite von Hand gepflegte: die Sprache eines Hauses ist
                  die App-Sprache seines Gründers und kann jede der 27 sein.
                  Eine kürzere Liste hier hieße, dass ein maltesisches Haus über
                  den Filter nie zu finden ist. */}
              <SelectField
                value={discoverLang}
                onChange={setDiscoverLang}
                ariaLabel={t('spaces.discoverLangAria')}
                size="sm"
                className="w-auto"
                options={[
                  { value: "", label: t('spaces.discoverLangAll') },
                  ...LANGUAGES.map(l => ({ value: l.code, label: l.name })),
                ]}
              />

              {/* Sortierung */}
              <SelectField<typeof discoverSort>
                value={discoverSort}
                onChange={setDiscoverSort}
                ariaLabel={t('spaces.sortMenu')}
                size="sm"
                className="w-auto"
                options={[
                  { value: "name", label: t('spaces.discoverSortName') },
                  { value: "mitglieder", label: t('spaces.discoverSortMembers') },
                  { value: "neueste", label: t('spaces.discoverSortNewest') },
                  { value: "aktivitaet", label: t('spaces.discoverSortActivity') },
                ]}
              />

              {/* Tag-Filter */}
              <SelectField
                value={discoverTag ?? ""}
                onChange={v => setDiscoverTag(v || null)}
                ariaLabel={t('spaces.discoverTagAria')}
                size="sm"
                className="w-auto"
                options={[
                  { value: "", label: t('spaces.discoverTagAll') },
                  ...discoverTags.map(tag => ({ value: tag, label: tag })),
                ]}
              />

              {/* Aufgabe 193d: Alters-Filter (FSK). Auswahl reicht nur bis zur
                  eigenen Konto-Stufe — höhere Stufen werden nie angeboten und nie
                  angezeigt. Standard = volle eigene Stufe (alles Erlaubte). */}
              <SelectField<FskLevel>
                value={discoverFsk}
                onChange={v => { discoverFskChosen.current = true; setDiscoverFsk(v); }}
                ariaLabel={t('spaces.discoverFskFilterAria')}
                size="sm"
                className="w-auto"
                options={([0, 6, 12, 16, 18] as FskLevel[])
                  .filter(l => l <= accountFsk)
                  // Die Stufe ist ein Platzhalter IM Schlüssel, kein
                  // angehängtes Stück: „bis FSK 12" stellt nicht jede Sprache
                  // in dieser Reihenfolge zusammen, und eine Zeichenkette, die
                  // hier zusammengeklebt wird, kann keine Übersetzung mehr
                  // umstellen.
                  .map(l => ({ value: l, label: t('spaces.discoverFskUpTo', { level: l }) }))}
              />
            </div>

            {/* Ergebnisse */}
            {/* 555e: Krisen-Suchanfrage → Notfall-Hilfe statt Treffer. */}
            {isCrisisQuery(discoverSearch) ? (
              <CrisisHelpCard />
            ) : discoverLoading ? (
              <div className="text-center py-12 text-fg-muted text-sm">{t('spaces.discoverLoading')}</div>
            ) : discoverSpaces.length === 0 ? (
              <div className="text-center py-12">
                <Globe size={32} className="mx-auto text-fg-muted mb-3"  aria-hidden="true" />
                <p className="text-sm text-fg-muted">{t('spaces.noSearchResults')}</p>
                <p className="text-xs text-fg-muted mt-1">{t('spaces.discoverEmptyHint')}</p>
              </div>
            ) : (
              <div className="space-y-2">
                {discoverSpaces.map(ps => {
                  const alreadyJoined = spaces.some(s => s.id === ps.space_id);
                  // 1220: Die eigene Anfrage-Marke und ihr Stand. `joinRequestSent`
                  // ist „gerade eben in dieser Sitzung gestellt" und schlägt darum
                  // eine ältere, geschlossene Marke. `requestClosed` heißt: der
                  // Server führt die Anfrage nicht mehr als offen — dann steht
                  // statt des Abzeichens der Grund da, und der Beitreten-Knopf ist
                  // wieder erreichbar (**P14**).
                  const ownRequest = pendingRequests.find(r => r.space_id === ps.space_id);
                  // 1515: Die eigene Bitte an die Verwalter hat drei Zustände statt
                  // zwei. `waitingGuardian` ist nur noch die Zeit, in der sie
                  // wirklich unterwegs sein kann; danach (`wishUnanswered`) steht
                  // der Grund an der Kachel und der Beitreten-Knopf ist wieder da.
                  const wishState = spaceJoinWishState(joinWishes, ps.space_id);
                  const waitingGuardian = wishState === 'waiting';
                  const wishUnanswered = wishState === 'unanswered';
                  const requestOpen = joinRequestSent.has(ps.space_id) || (!!ownRequest && !ownRequest.closed_at);
                  // Der 1220-Grund tritt hinter die Bitte zurück, solange die
                  // etwas zu sagen hat: „du kannst erneut anfragen" liefe ins
                  // Leere, wenn statt des Knopfes das Abzeichen dasteht, und bei
                  // einer überfälligen Bitte ist SIE die jüngere Geschichte. Ist
                  // sie zurückgezogen, steht er wieder ganz normal da — bis 1515
                  // sperrte ihn jede Bitte für immer aus.
                  const requestClosed = !alreadyJoined && !requestOpen && wishState === 'none' && !!ownRequest?.closed_at;
                  // 1207: umbrechende Reihe statt starrer Spalten. Die Knopf-
                  // Spalte rechts ist `shrink-0` und `Button` bringt
                  // `whitespace-nowrap` mit — auf einem Handy-Schirm nahm ihr
                  // längster Text („Kalender-Abo beenden") der Inhalts-Spalte so
                  // viel Breite weg, dass der Haus-Name abgeschnitten war und
                  // FSK-Menge und Mitgliederzahl mehrzeilig umbrachen. Mit der
                  // Untergrenze an der Inhalts-Spalte rutschen die Knöpfe in eine
                  // eigene Zeile, sobald es eng wird; auf einem breiten Schirm
                  // stehen sie weiter daneben. Eine Reihe, die umbricht, ist
                  // lesbar — eine gequetschte nicht (`0 App Modul.md` 0.3).
                  return (
                    <div key={ps.space_id}
                      className="flex flex-wrap items-center gap-3 p-4 bg-surface border border-line rounded-2xl"
                    >
                      <div className="w-10 h-10 rounded-xl bg-icon-violet-solid flex items-center justify-center shrink-0">
                        <span className="text-sm font-bold text-fg">{ps.name[0]?.toUpperCase()}</span>
                      </div>
                      <div className="flex-1 min-w-[10rem]">
                        {/* 1207: Der Name ist das, wonach in einer Suche gesucht
                            wird — die AL-H-ID darunter unterscheidet zwar
                            eindeutig, sagt aber nichts. Darum bricht er auf eine
                            zweite Zeile um, statt in einer abgeschnitten zu
                            werden. Bei zwei Zeilen ist Schluss: sonst schöbe ein
                            langer Name die Nachbar-Treffer auseinander. */}
                        <div className="font-bold text-sm line-clamp-2 break-words">{ps.name}</div>
                        {ps.beschreibung && <div className="text-[11px] text-fg-muted truncate">{ps.beschreibung}</div>}
                        {/* 1207: Die Merkmale brechen als GANZE um (`flex-wrap`,
                            je `whitespace-nowrap`) — vorher brach der Text in
                            ihnen um, und „FSK 0, 6, 12, 16, 18" stand dreizeilig
                            untereinander. Die Schlagworte bleiben umbrechbar:
                            ein einzelnes langes Wort liefe sonst aus der Karte. */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                          {/* Aufgabe 193d: Pflicht-Altersfreigabe sichtbar machen.
                              1140: als MENGE — „ab X Jahren" stimmt nur, solange
                              jede Menge nach oben geschlossen ist; ein per Hand
                              freigegebenes Kinder-Haus hat eine Lücke, und dann
                              wäre die Beschriftung schlicht falsch. */}
                          {(() => {
                            const psLevels = normalizeFskLevels(ps.fsk_levels) ?? normalizeFskLevels(ps.fsk ?? 18) ?? [18];
                            return (
                              <span
                                className="text-[10px] font-bold text-warning px-1.5 py-0.5 bg-warning-soft rounded whitespace-nowrap"
                                aria-label={t('spaces.discoverFskAria', { levels: psLevels.join(', ') })}
                              >
                                FSK {psLevels.join(', ')}
                              </span>
                            );
                          })()}
                          <span className="text-[10px] text-fg-muted whitespace-nowrap">{t('spaces.discoverMembers', { count: ps.mitgliederzahl })}</span>
                          {ps.tags.length > 0 && (
                            <span className="text-[10px] text-fg-muted">• {ps.tags.slice(0, 2).join(", ")}</span>
                          )}
                        </div>
                        {/* Aufgabe 359: öffentliche, einzigartige AL-H-ID des Hauses.
                            1100e: In der Trefferliste steht eine Zeile je Haus — hier
                            wird gekürzt statt umgebrochen, sonst schöbe eine lange
                            AL-H-ID die Zeilen der Nachbarn auseinander. Der volle Wert
                            bleibt im `aria-label`. */}
                        {ps.al_id && (
                          <div className="mt-0.5 min-w-0">
                            <span className="block truncate text-[10px] font-mono text-fg-muted" aria-label={t('spaces.discoverAlIdAria', { id: ps.al_id })}>{ps.al_id}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0 ms-auto">
                        {alreadyJoined ? (
                          <Badge tone="accent">{t('spaces.discoverJoined')}</Badge>
                        ) : requestOpen ? (
                          <Badge tone="warning">{t('spaces.discoverRequested')}</Badge>
                        ) : waitingGuardian ? (
                          // 1129a: Die Bitte liegt beim Verwalter. Beim Haus ist noch
                          // nichts angekommen — „Angefragt" wäre hier gelogen.
                          //
                          // 1515: Daneben der Weg zurück. Ohne ihn stand hier ein
                          // Abzeichen ANSTELLE des Knopfes, und wer nie eine Antwort
                          // bekam, kam an diesem Haus nicht mehr vorbei (**P14**).
                          <>
                            <Badge tone="warning">{t('spaces.joinWaitingGuardian')}</Badge>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="text-[10px] font-bold"
                              aria-label={t('spaces.joinWishWithdrawAria', { name: ps.name })}
                              onClick={() => withdrawJoinWish(ps.space_id)}
                            >
                              {t('spaces.joinWishWithdraw')}
                            </Button>
                          </>
                        ) : (
                          // 1198: Baustein statt Eigenbau (**P3**). Der frühere
                          // Eigenbau-Knopf maß 28 px hoch — unter den 44 px, die
                          // ein Tipp-Ziel braucht (**R5**); `Button` bringt sie
                          // in jeder Größe mit.
                          <Button
                            variant="soft"
                            tone="accent"
                            size="sm"
                            className="text-xs font-bold"
                            // 1220 (**R5**): Steht der Grund unten, gehört er auch
                            // vorgelesen — sonst hört ein Screenreader nur wieder
                            // „Beitreten" und erfährt nie, dass hier schon einmal
                            // eine Anfrage lief.
                            aria-describedby={
                              wishUnanswered ? `join-wish-${ps.space_id}`
                                : requestClosed ? `join-closed-${ps.space_id}`
                                : undefined
                            }
                            onClick={() => {
                              // 1198 (**P14**): Ohne Identität führt der Knopf
                              // nirgendwohin — dann steht wenigstens da, warum.
                              // Vorher kehrte er stumm zurück.
                              if (!identity) {
                                setDiscoverError({ spaceId: ps.space_id, text: t('spaces.joinNoIdentity') });
                                return;
                              }
                              // Aufgabe 415: erst die Anforderung des Hauses zeigen,
                              // dann (im Dialog) bewusst beitreten.
                              openJoinDialog({
                                spaceId: ps.space_id,
                                spaceName: ps.name,
                                founderId: ps.gruender_id,
                                requirement: ps.join_identity,
                              });
                            }}
                          >
                            {t('spaces.discoverJoin')}
                          </Button>
                        )}
                        {/* Aufgabe 1082: Kalender abonnieren — funktioniert auch ohne Beitritt.
                            Aufgabe 154k/154q: Ab FSK 12 abonniert das Kind selbst (FSK-Treppe).
                            Unter FSK 12 (FSK 0/6) darf es NICHT direkt abonnieren — der Knopf
                            wird stattdessen zur Anfrage an die Verwalter; erst nach signierter
                            Freigabe landet das Abo beim Kind (Aras-Entscheidung 154q, ersetzt den
                            harten Block aus 154o). Ein bereits freigegebenes Abo kann das Kind
                            wieder beenden. */}
                        {subscribedSpaceIds.has(ps.space_id) ? (
                          <Button
                            variant="soft"
                            tone="accent"
                            size="sm"
                            onClick={async () => {
                              await unsubscribeFromSpaceCalendar(ps.space_id);
                            }}
                            className="text-[10px] font-bold"
                          >
                            <Calendar size={10}  aria-hidden="true" /> {t('calendar.unsubscribeCalendar')}
                          </Button>
                        ) : isChildCalendarSubscribeRequiresApproval() ? (
                          <Button
                            variant="soft"
                            tone="accent"
                            size="sm"
                            disabled={calendarRequested.has(ps.space_id)}
                            onClick={() => {
                              requestChildCalendarSubscription({ id: ps.space_id, name: ps.name });
                              setCalendarRequested(prev => new Set([...prev, ps.space_id]));
                            }}
                            className="text-[10px] font-bold"
                          >
                            <Calendar size={10}  aria-hidden="true" />
                            {calendarRequested.has(ps.space_id) ? t('calendar.subscribeRequested') : t('calendar.requestCalendar')}
                          </Button>
                        ) : (
                          <Button
                            variant="soft"
                            tone="accent"
                            size="sm"
                            onClick={async () => {
                              setDiscoverError(null);
                              const sub = await subscribeToSpaceCalendar({ id: ps.space_id, name: ps.name, color: "purple" });
                              if (!sub) setDiscoverError({ spaceId: ps.space_id, text: t('calendar.subscribeFailed') });
                            }}
                            className="text-[10px] font-bold"
                          >
                            <Calendar size={10}  aria-hidden="true" /> {t('calendar.subscribeCalendar')}
                          </Button>
                        )}
                      </div>
                      {/* 1220 (**P14**): Der Grund steht dort, wo es nicht ging —
                          an der Kachel, an der eben noch „Angefragt" stand — und
                          er bleibt stehen, bis er behoben ist (die Marke trägt ihn
                          über einen Neustart). Kein Toast: der wäre weg, bevor
                          jemand ihn liest (Aras, 1138b). Eigene volle Zeile
                          (`w-full` in der umbrechenden Reihe, 1207) statt in die
                          schmale Knopf-Spalte gequetscht. */}
                      {requestClosed && (
                        <NoticeBox
                          tone="warning"
                          icon={<AlertTriangle size={14} aria-hidden="true" />}
                          className="w-full"
                        >
                          <span id={`join-closed-${ps.space_id}`}>{t('spaces.joinRequestClosed')}</span>
                        </NoticeBox>
                      )}
                      {/* 1515 (**P14**): Die Bitte an die Verwalter ist die Frist
                          über, und zurückgekommen ist nichts. Der Grund steht
                          dort, wo gewartet wurde, und bleibt stehen, bis er
                          behoben ist — kein Toast (Aras, 1138b). Der
                          Beitreten-Knopf oben ist dann wieder erreichbar: noch
                          einmal fragen setzt die Uhr neu. */}
                      {wishUnanswered && (
                        <NoticeBox
                          tone="warning"
                          icon={<AlertTriangle size={14} aria-hidden="true" />}
                          className="w-full"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span id={`join-wish-${ps.space_id}`} className="flex-1 min-w-[10rem]">
                              {t('spaces.joinWishUnanswered')}
                            </span>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="text-[10px] font-bold shrink-0"
                              aria-label={t('spaces.joinWishWithdrawAria', { name: ps.name })}
                              onClick={() => withdrawJoinWish(ps.space_id)}
                            >
                              {t('spaces.joinWishWithdraw')}
                            </Button>
                          </div>
                        </NoticeBox>
                      )}
                      {discoverError?.spaceId === ps.space_id && (
                        <InlineError id={`discover-absage-${ps.space_id}`} className="w-full">{discoverError.text}</InlineError>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── SCAN INVITE — Einladung annehmen (Kamera + Code-Eingabe) ──
  if (view === "scanInvite") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader("Einladung annehmen", () => { stopInviteScanner(); setView("newMenu"); })}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">

            {/* Kamera-Scanner */}
            {/* bg-black bleibt: das ist die Fläche, auf der das Kamerabild
                läuft — Inhalt, keine Theme-Fläche (0.1.27). */}
            <div className="relative rounded-2xl overflow-hidden bg-black border border-line">
              <div
                id="invite-scan-region"
                ref={inviteScanContainerRef}
                className="w-full aspect-square max-h-72"
              />
              {!inviteScanning && !inviteScanError && !inviteCameraError && !inviteScannedOther && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/80">
                  <Camera size={32} className="text-fg-muted mb-2"  aria-hidden="true" />
                  <p className="text-xs text-fg-muted">{t('spaces.scanCameraStarting')}</p>
                </div>
              )}
              {(inviteScanError || inviteCameraError) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/90 gap-3">
                  <p className="text-sm text-danger text-center px-4" role="alert">{inviteScanError || inviteCameraError}</p>
                  {/* 1252: Hier stand ein hand-gebautes `<button>` mit eigenen
                      Klassen — samt `py-2` bei `text-xs`, also rund 32 px hoch
                      statt der 44 aus R5. Der Baustein (0.1.7) bringt die
                      Untergrenze selbst mit, darum löst der Umbau auf ihn beide
                      Punkte auf einmal. `secondary`, nicht `primary`: die eine
                      volle Aktion dieser Seite ist der Bestätigen-Knopf am
                      getippten Code, und ein zweiter voller Ton daneben nähme
                      ihm den Rang.
                      Die Beschriftung kommt aus `common.retry` statt aus einem
                      neuen Haus-Schlüssel: dasselbe Wort, und es liegt bereits
                      in allen 27 Sprachen — ein eigener Schlüssel stünde bis
                      zum Sprachen-Loop überall auf Deutsch. */}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => { setInviteScanError(""); rescanInvite(); }}
                  >
                    <RotateCcw size={14}  aria-hidden="true" />
                    {t('common.retry')}
                  </Button>
                </div>
              )}
            </div>

            {/* 1349g: Ein erkannter Code, der hier nicht hingehört. Vorher stand
                darauf „Dieser Einladungscode ist ungültig" — was nicht stimmte:
                ein Kontakt- oder Geräte-Code ist gültig, nur eben woanders
                zuhause. Jetzt wird er benannt statt beschuldigt. */}
            {inviteScannedOther && (
              <ScannedElsewhereNotice result={inviteScannedOther} onRetry={rescanInvite} />
            )}

            {/* Trennlinie */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-px bg-surface-2" />
              <span className="text-xs text-fg-muted">oder Code eingeben</span>
              <div className="flex-1 h-px bg-surface-2" />
            </div>

            {/* Code-Eingabe */}
            <div className="flex gap-2">
              <TextField
                value={scanInput}
                onChange={v => { setScanInput(v); setInviteScanError(""); setInviteTypedError(""); }}
                ariaLabel={t('spaces.scanInputAria')}
                placeholder="Einladungscode einfügen…"
                size="sm"
                className="flex-1"
              />
              <Button
                size="icon"
                onClick={handleScanInvite}
                disabled={!scanInput.trim()}
                aria-label={t('common.confirm')}
                aria-describedby={inviteTypedError ? "invite-code-absage" : undefined}
              >
                <Check size={18}  aria-hidden="true" />
              </Button>
            </div>
            {inviteTypedError && <InlineError id="invite-code-absage">{inviteTypedError}</InlineError>}
          </div>
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── TEMPLATE SELECTION ──
  // Die Bibliothek (Card 6.96): das Regal der eigenen gebundenen Inhalte, über
  // alle Häuser hinweg. Eigene Ansicht statt eines Reiters am einzelnen Haus —
  // sie gehört dem KONTO, nicht einem Haus.
  if (view === "library") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('spaceLibrary.title'), () => setView("list"))}
        <SpaceLibraryView />
        {renderJoinConfirm()}
      </div>
    );
  }

  if (view === "templates") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('spaces.chooseTemplate'), () => { setExpandedTemplate(null); setView("newMenu"); })}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-3">
            {[...TEMPLATES].sort((a, b) => a.id === "custom" ? -1 : b.id === "custom" ? 1 : 0).map((tmpl) => {
              const isExpanded = expandedTemplate === tmpl.id;
              const isCustom = tmpl.id === "custom";
              const tile = (
                <div className={`w-12 h-12 rounded-xl ${PALETTE_SOLID_CLASS[toPaletteTone(tmpl.gradient)]} shrink-0`} />
              );
              // „Leeres Haus" klappt nicht auf, es führt direkt weiter — darum
              // dort eine schlichte Zeile, sonst der Aufklapp-Bereich (0.1.36
              // Variante card: Icon-Kachel im leading-Slot, Titel + Unterzeile).
              if (isCustom) {
                return (
                  <div key={tmpl.id} className="bg-surface border border-line rounded-2xl overflow-hidden">
                    <button
                      onClick={() => handleSelectTemplate(tmpl.id)}
                      className="w-full min-h-[44px] flex items-center gap-4 p-4 hover:bg-surface-2 transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {tile}
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-sm">{t('spaces.templateAction_empty')}</div>
                        <div className="text-xs text-fg-muted mt-0.5">{t(`spaces.tmplDesc_${tmpl.id}`)}</div>
                      </div>
                      <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                    </button>
                  </div>
                );
              }
              return (
                <CollapsibleSection
                  key={tmpl.id}
                  variant="card"
                  title={t(`spaces.tmpl_${tmpl.id}`)}
                  subtitle={t(`spaces.tmplDesc_${tmpl.id}`)}
                  leading={tile}
                  isOpen={isExpanded}
                  onToggle={() => handleSelectTemplate(tmpl.id)}
                >
                  <div className="p-3 grid grid-cols-2 gap-2">
                    <Button
                      size="sm"
                      onClick={() => startCreateNow(tmpl.id)}
                      className="text-xs font-bold"
                    >
                      {t('spaces.templateAction_createNow')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => startCustomize(tmpl.id)}
                      className="bg-surface-2 hover:bg-surface-2 text-xs font-bold"
                    >
                      {t('spaces.templateAction_customize')}
                    </Button>
                  </div>
                </CollapsibleSection>
              );
            })}
          </div>
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── FEATURES (Häkchen-Sicht, 1170b) ──
  if (view === "features" && selectedTemplate) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('spaces.featuresStep_title'), () => setView("templates"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto pb-24">
            <p className="text-xs text-fg-muted px-1">{t('spaces.featuresStep_subtitle')}</p>
            {/* 1266: Pflicht-Features-Hinweis. FSK-Schutz und Anzeigename-Schutz
                sind in jedem Haus aktiv und über den Antrags-Pfad lockerbar. */}
            <div className="bg-warning-soft border border-warning/30 rounded-2xl p-3 flex items-start gap-2">
              <Shield size={14} className="text-warning shrink-0 mt-0.5"  aria-hidden="true" />
              <p className="text-xs text-warning leading-relaxed">{t('spaces.featuresStep_protectionHint')}</p>
            </div>
            {FEATURE_GROUPS.map(group => (
              <div key={group.titleKey} className="space-y-2">
                <div className="text-[11px] uppercase tracking-wider text-fg-muted px-1 font-bold">{t(group.titleKey)}</div>
                <div className="bg-surface border border-line rounded-2xl divide-y divide-line">
                  {group.keys.map(key => {
                    const on = selectedFeatures[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        role="switch"
                        aria-checked={!!on}
                        onClick={() => toggleFeature(key)}
                        className="w-full flex items-center gap-3 p-3.5 hover:bg-surface transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-bold flex items-center gap-2 flex-wrap">
                            {t(`spaces.feature_${key}_label`)}
                            {FEATURE_NOT_IMPLEMENTED.has(key) && (
                              <Badge tone="warning">{t('spaces.feature_notImplementedBadge')}</Badge>
                            )}
                          </div>
                          <div className="text-xs text-fg-muted mt-0.5">{t(`spaces.feature_${key}_desc`)}</div>
                        </div>
                        <ToggleTrack checked={!!on} />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="p-4 border-t border-line bg-background">
          <Button onClick={() => setView("create")} block className="py-4 font-bold shadow-lg shadow-accent/20">
            {t('spaces.featuresStep_continue')} <ChevronRight className="rtl-mirror" size={18}  aria-hidden="true" />
          </Button>
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── CREATE FORM ──
  if (view === "create" && selectedTemplate) {
    const tmpl = getTemplate(selectedTemplate);
    // Banner-Fläche = voll-deckender Palette-Ton (0.1.42). Ein gespeicherter
    // Verlauf aus der Zeit davor wird auf seinen Ton abgebildet.
    const bannerClass = PALETTE_SOLID_CLASS[toPaletteTone(spaceBanner?.type === "color" ? spaceBanner.value : tmpl.gradient)];
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {renderHeader(t('spaces.createSpace'), () => setView("templates"))}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-5">

            {/* Banner Farbe + Icon */}
            <div>
              <label className="text-xs font-medium text-fg-muted px-1 mb-1.5 block">{t('spaces.banner')}</label>
              <div className={`relative w-full h-24 rounded-2xl overflow-hidden border border-line ${bannerClass}`}>
                <MediaScrim side="bottom" />
                {/* Centered Icon */}
                <div className="absolute inset-0 flex items-center justify-center">
                  <button onClick={() => setShowIconPicker(!showIconPicker)}
                    aria-label="Symbol wählen"
                    className={`w-16 h-16 rounded-xl ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} backdrop-blur-sm flex items-center justify-center transition-all overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}>
                    {spaceIcon?.type === "image" ? <img src={spaceIcon.value} className="w-full h-full object-cover" /> :
                     spaceIcon?.type === "emoji" ? <span className="text-2xl">{spaceIcon.value}</span> :
                     name.trim() ? <span className="text-xl font-bold">{name.trim()[0].toUpperCase()}</span> :
                     <Edit2 size={18} aria-hidden="true" />}
                  </button>
                </div>
                {/* Banner color picker toggle */}
                <button onClick={() => setShowBannerPicker(!showBannerPicker)}
                  aria-label="Banner bearbeiten"
                  className={`absolute top-2 end-2 p-1.5 ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} backdrop-blur-sm rounded-lg transition-colors z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}>
                  <Edit2 size={14} aria-hidden="true" />
                </button>
              </div>
              <input type="file" ref={iconFileRef} className="hidden" accept="image/*" onChange={async e => {
                const file = e.target.files?.[0]; if (!file) return; e.target.value = "";
                // 194b: Bild auf max. 256 px verkleinern, bevor es als Base64 gespeichert wird.
                setAppearanceError(null);
                const dataUrl = await resizeIconImage(file);
                if (!dataUrl) { setAppearanceError(t('spaces.iconProcessFailed')); return; }
                setSpaceIcon({ type: "image", value: dataUrl }); setShowIconPicker(false);
              }} />
              {/* Icon Picker */}
              <AnimatePresence>
                {showIconPicker && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    {/* Symbol-Auswahl (0.1.47) — dieselbe Bauform wie die
                        Farb-Reihe darunter (0.1.42). Das Raster ist der
                        Baustein, der Knopf „eigenes Bild" darunter gehört der
                        Seite. Die Auswahl schließt das Feld NICHT: die
                        Pfeiltasten wählen beim Wandern mit, ein Schließen beim
                        Wechsel machte die Tastatur-Bedienung unbrauchbar. */}
                    <div className="mt-2 bg-surface border border-line rounded-xl p-3 space-y-2">
                      <IconPicker
                        options={emojiIconOptions}
                        value={spaceIcon?.type === "emoji" ? spaceIcon.value : ""}
                        onChange={em => setSpaceIcon({ type: "emoji", value: em })}
                        ariaLabel={t('spaces.iconAria')}
                      />
                      <button onClick={() => iconFileRef.current?.click()} className="w-full py-2 text-xs text-fg-muted hover:text-fg bg-surface rounded-lg transition-colors">
                        {t('spaces.uploadIcon')}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              {/* Banner Color Picker */}
              <AnimatePresence>
                {showBannerPicker && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    {/* Die neun harten Verläufe sind durch die acht Palette-Töne
                        ersetzt (0.1.42): sie sind in beiden Themes gemessen und
                        wandern mit dem Erscheinungsbild mit. Die alten Verlaufs-
                        Werte bleiben lesbar — `toPaletteTone` bildet sie ab. */}
                    {/* Die Wahl schließt das Feld NICHT (0.1.42): die Pfeiltasten
                        wählen beim Wandern mit, ein Zuklappen beim Wechsel machte
                        die Tastatur-Bedienung beim ersten Tastendruck unbrauchbar.
                        Geschlossen wird über denselben Knopf, der geöffnet hat —
                        wie bei der Symbol-Reihe darüber. */}
                    <div className="mt-2 bg-surface border border-line rounded-xl p-3">
                      <ColorPicker
                        value={toPaletteTone(spaceBanner?.value)}
                        onChange={tone => setSpaceBanner({ type: "color", value: tone })}
                        ariaLabel={t('spaces.bannerColorAria')}
                      />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              {appearanceError && (
                <p role="alert" className="mt-2 text-xs text-danger">{appearanceError}</p>
              )}
            </div>

            {/* Name + Beschreibung — sichtbare Beschriftung mit echter
                label-Verbindung statt Platzhalter als Beschriftung (0.1.37). */}
            <div className="space-y-3">
              <TextField
                value={name}
                onChange={setName}
                label={t('spaces.spaceName')}
                placeholder={t('spaces.spaceNamePlaceholder')}
                autoFocus
              />
              <TextField
                form="multiline"
                value={description}
                onChange={setDescription}
                label={t('spaces.descriptionLabel')}
                placeholder={t('spaces.descPlaceholder')}
                rows={2}
                size="sm"
              />
            </div>

            {/* Template info + 1170b: Schnell-Link zurück in die Häkchen-Sicht. */}
            <div className="flex items-center justify-between gap-2 text-xs text-fg-muted px-1">
              <span>{t(`spaces.tmpl_${selectedTemplate}`)}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setView("features")}
                className="text-xs font-medium"
              >
                {t('spaces.featuresStep_title')}
              </Button>
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-fg-muted px-1 flex items-center gap-1.5">
                <Tag size={12}  aria-hidden="true" /> {t('spaces.tags')}
              </label>
              <div className="flex flex-wrap gap-1.5 items-center">
                {Array.from(selectedTags).map(tag => (
                  <span key={tag} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-accent-soft text-accent ring-1 ring-accent/50">
                    {tag}
                    {/* Sagt WELCHES Schlagwort weg soll — die Kreuze stehen
                        nebeneinander, ein blosses „Entfernen" waere fuer die
                        Sprachausgabe mehrfach derselbe Name. */}
                    <button
                      onClick={() => toggleTag(tag)}
                      aria-label={t('spaces.tagRemove', { tag })}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-2 shrink-0 hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                    ><X size={12} aria-hidden="true" /></button>
                  </span>
                ))}
                <Button variant="secondary" size="sm" onClick={() => setShowTagPicker(true)} className="text-xs">
                  <Plus size={12} aria-hidden="true" /> {t('spaces.tagAdd')}
                </Button>
              </div>
              <AnimatePresence>
                {showTagPicker && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                    <div className="bg-surface border border-line rounded-xl p-3 space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {SPACE_TAGS.map(tag => (
                          <button key={tag} onClick={() => toggleTag(tag)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                              selectedTags.has(tag) ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-surface-2 text-fg-muted hover:bg-surface-2"
                            }`}>
                            {tag}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <TextField
                          value={customTagInput}
                          onChange={setCustomTagInput}
                          ariaLabel={t('spaces.customTag')}
                          onKeyDown={e => {
                            if (e.key === "Enter" && customTagInput.trim()) {
                              toggleTag(customTagInput.trim());
                              setCustomTagInput("");
                            }
                          }}
                          placeholder={t('spaces.customTag')}
                          size="sm"
                          className="flex-1"
                        />
                        <button onClick={() => { if (customTagInput.trim()) { toggleTag(customTagInput.trim()); setCustomTagInput(""); } }}
                          disabled={!customTagInput.trim()}
                          aria-label="Hinzufügen"
                          className="p-1.5 bg-surface-2 hover:bg-surface-2 text-fg-muted rounded-lg transition-colors disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                          <Plus size={14} aria-hidden="true" />
                        </button>
                      </div>
                      <Button variant="ghost" size="sm" block onClick={() => setShowTagPicker(false)} className="mt-1 text-xs font-normal">
                        {t('common.close') || "Schließen"}
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Privacy Info */}
            <div className="bg-accent-soft border border-accent/30 rounded-xl p-4 flex gap-3">
              <Info size={20} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-accent leading-relaxed">{t('spaces.createSpaceInfo')}</div>
            </div>

            {/* 1258d: FSK-18-Hinweis. Festwert beim Erstellen, Senkung nur per Antrag. */}
            <div className="bg-accent-soft border border-accent/30 rounded-xl p-4 flex gap-3" role="note">
              <Shield size={20} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm text-accent leading-relaxed">
                {t('spaces.createSpaceFskHint')}
              </div>
            </div>

            {/* Preis-Hinweis zum Raum-Abo — stillgelegt, siehe
                PAY_ENFORCEMENT_ENABLED. Solange das Flag aus ist, sagt die App
                nichts darüber, was ein Haus kostet (Grundsatz P8). */}
            {PAY_ENFORCEMENT_ENABLED && (
              <div className="bg-warning-soft border border-warning/30 rounded-xl p-4 flex gap-3">
                <Sparkles size={20} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div className="text-sm text-warning leading-relaxed">
                  {t('spaces.createSpacePremiumHint')}
                </div>
              </div>
            )}

            {/* Create Button */}
            <Button onClick={handleCreateSpace} disabled={!name.trim()} block className="py-4 font-bold shadow-lg shadow-accent/20">
              <Plus size={20}  aria-hidden="true" /> {t('spaces.createSpace')}
            </Button>
          </div>
        </div>
        {renderJoinConfirm()}
      </div>
    );
  }

  // ── DETAIL VIEW ──
  if (view === "detail" && selectedSpace) {
    // 1168 Sub c: Mitglieder-Sperre — bei suspended/deleted_pending nicht-Gründer
    // sehen statt des Tab-Inhalts nur das Sperr-Overlay.
    const spacePayState = ensureSpacePayState(selectedSpace);
    const spacePayStatusEff = effectiveSpacePayStatus(spacePayState);
    const myDetailRole = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role ?? "guest";
    const spacePayMemberBlocked = myDetailRole !== "founder"
      && (spacePayStatusEff === "suspended" || spacePayStatusEff === "deleted_pending");
    // 1097: Der Gründer hat dieses Haus geschlossen — es ist tot. Kein Tab-Inhalt
    // mehr, für NIEMANDEN (auch nicht für einen Erben oder Admin): kein Chat,
    // kein Anruf, keine Beiträge, keine Mitglieder-Verwaltung. Stehen bleibt nur
    // die Todes-Anzeige mit dem Knopf, das Haus aus der eigenen Liste zu nehmen.
    const spaceDead = isSpaceDead(selectedSpace.id);
    const spaceContentBlocked = spacePayMemberBlocked || spaceDead;
    return (
      <>
      {/* Aufgabe 1173a: Hinweis-Banner direkt nach Raum-Erstellung mit Erbfolge-Empfehlung. */}
      {successionHint && successionHint.spaceId === selectedSpace.id && (
        <AdaptiveSheet
          open
          onClose={() => setSuccessionHint(null)}
          layer="stacked"
          size="md"
          className="space-y-3"
        >
          <DialogTitle className="flex items-center gap-2 text-warning text-sm font-bold">
            <Crown size={18} aria-hidden="true" />
            {t('spaces.successionHintTitle')}
          </DialogTitle>
          <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.successionHintBody', { name: successionHint.spaceName })}</p>
          <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.successionHintAdvice')}</p>
          <Button variant="warn" block onClick={() => setSuccessionHint(null)}>
            {t('spaces.successionHintAck')}
          </Button>
        </AdaptiveSheet>
      )}
      {/* 187k (Weg 2): „Mitglieder dieser Rolle" — öffnet zu einer Rolle die
          Mitglieder-Liste mit Hinzufügen/Entfernen. Trigger nur aus der (gegateten)
          Settings-Sektion „Rollen & Rechte". */}
      {manageRoleTarget && selectedSpace && (() => {
        const roleId = manageRoleTarget;
        const isAdmin = roleId === "admin";
        const customRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === roleId);
        const roleLabel = isAdmin ? t('spaces.role_admin') : (customRole?.name ?? roleId);
        const roleTone = roleBadgeTone(roleId, selectedSpace.customRoles);
        const withRole = selectedSpace.members.filter(m => memberHasRole(m, roleId));
        const withoutRole = selectedSpace.members.filter(m =>
          !memberHasRole(m, roleId) && !(isAdmin && memberHasRole(m, "founder"))
        );
        return (
          <AdaptiveSheet open onClose={() => setManageRoleTarget(null)} layer="stacked" size="md" className="space-y-4">
            <DialogTitle className="flex items-center gap-2 text-sm font-bold">
              <span className={`w-3 h-3 rounded-full shrink-0 ${roleDotClass(roleTone)}`} aria-hidden="true" />
              {t('spaces.manageRoleMembersTitle', { role: roleLabel })}
            </DialogTitle>
            <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.manageRoleMembersHint')}</p>

            {/* Mitglieder mit dieser Rolle — entfernen */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-fg-muted">{t('spaces.roleMembersCurrent', { count: withRole.length })}</p>
              {withRole.length === 0 ? (
                <p className="text-[11px] text-fg-muted">{t('spaces.roleMembersNone')}</p>
              ) : (
                <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                  {withRole.map(m => {
                    const name = memberDisplayName(m);
                    return (
                      <li key={m.deviceId} className="flex items-center gap-2 bg-surface rounded-lg p-2">
                        <div className="w-8 h-8 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">
                          {(name[0] ?? "?").toUpperCase()}
                        </div>
                        <span className="text-sm flex-1 truncate">{name}</span>
                        <Button
                          variant="danger"
                          size="sm"
                          className="text-xs shrink-0"
                          onClick={() => handleRemoveMemberFromRole(m.deviceId, roleId)}
                          aria-label={t('spaces.removeFromRoleAria', { name, role: roleLabel })}
                        >
                          <X size={13} aria-hidden="true" />
                          {t('spaces.removeFromRole')}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Mitglieder ohne diese Rolle — hinzufügen */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-fg-muted">{t('spaces.roleMembersAdd')}</p>
              {withoutRole.length === 0 ? (
                <p className="text-[11px] text-fg-muted">{t('spaces.roleMembersAllAssigned')}</p>
              ) : (
                <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                  {withoutRole.map(m => {
                    const name = memberDisplayName(m);
                    return (
                      <li key={m.deviceId} className="flex items-center gap-2 bg-surface rounded-lg p-2">
                        <div className="w-8 h-8 rounded-full bg-surface-2 text-fg flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">
                          {(name[0] ?? "?").toUpperCase()}
                        </div>
                        <span className="text-sm flex-1 truncate">{name}</span>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="text-xs shrink-0"
                          onClick={() => handleAddMemberToRole(m.deviceId, roleId)}
                          aria-label={t('spaces.addToRoleAria', { name, role: roleLabel })}
                        >
                          <UserPlus size={13} aria-hidden="true" />
                          {t('spaces.addToRole')}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </AdaptiveSheet>
        );
      })()}
      {/* 903: Inaktive aufräumen. Der Zeitraum filtert nur die ANSICHT — es gibt
          keine Frist, die von selbst zuschlägt. Gründer und Erbfolge stehen gar
          nicht erst in der Liste (`collectCleanupCandidates`), und `applyMemberCleanup`
          prüft das beim Übernehmen noch einmal. */}
      {cleanupOpen && selectedSpace && identity && (() => {
        const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId));
        const canManage = myMember?.role === "founder" || myMember?.role === "admin";
        const canRemove = memberGrantsPerm(myMember, selectedSpace.customRoles, "removeMembers");
        const { inactive, unknown, protectedCount } = collectCleanupCandidates({
          members: selectedSpace.members,
          thresholdDays: cleanupThreshold,
          founderId: selectedSpace.founderId,
          heirOrder: selectedSpace.heirOrder,
          selfDeviceId: identity.deviceId,
        });
        const visibleIds = [...inactive, ...unknown].map(m => m.deviceId);
        const chosenCount = visibleIds.filter(id => (cleanupDecisions[id] ?? "keep") !== "keep").length;
        // Angeboten wird nur, was der Handelnde auch einzeln dürfte.
        const actionOptions: { value: CleanupAction; label: string }[] = [
          { value: "keep", label: t('spaces.cleanupKeep') },
          ...(canManage ? [{ value: "guest" as CleanupAction, label: t('spaces.cleanupToGuest') }] : []),
          ...(canRemove ? [{ value: "remove" as CleanupAction, label: t('spaces.cleanupRemove') }] : []),
        ];

        const renderCleanupRow = (m: SpaceMember) => {
          const name = memberDisplayName(m);
          return (
            <li key={m.deviceId} className="rounded-xl border border-line bg-surface p-2.5 space-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-full bg-surface-2 text-fg flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">
                  {(name[0] ?? "?").toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm truncate">{name}</div>
                  <div className="text-[11px] text-fg-muted truncate">
                    {t('spaces.lastSeen')}: {formatLastSeen(m)}
                  </div>
                </div>
              </div>
              <ChoicePills<CleanupAction>
                ariaLabel={t('spaces.cleanupActionAria', { name })}
                value={cleanupDecisions[m.deviceId] ?? "keep"}
                onChange={(next) => setCleanupDecisions(prev => ({ ...prev, [m.deviceId]: next }))}
                options={actionOptions}
              />
            </li>
          );
        };

        return (
          <AdaptiveSheet open onClose={() => setCleanupOpen(false)} layer="stacked" size="md" className="space-y-4">
            <DialogTitle className="text-sm font-bold">{t('spaces.cleanupTitle')}</DialogTitle>
            <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.cleanupHint')}</p>

            <ChoicePills<string>
              ariaLabel={t('spaces.cleanupPeriodAria')}
              value={String(cleanupThreshold)}
              onChange={(next) => setCleanupThreshold(Number(next) as CleanupThresholdDays)}
              options={CLEANUP_THRESHOLD_DAYS.map(d => ({ value: String(d), label: t(`spaces.cleanupPeriod_${d}`) }))}
            />

            {inactive.length === 0 ? (
              <p className="text-[11px] text-fg-muted">{t('spaces.cleanupNone')}</p>
            ) : (
              <ul className="space-y-2 max-h-64 overflow-y-auto">{inactive.map(renderCleanupRow)}</ul>
            )}

            {/* „Kein Lebenszeichen" ist NICHT „inaktiv" — eigener Abschnitt mit
                eigener Erklärung, damit ein Gründer am Tag der Einführung nicht
                sein halbes Haus für verwaist hält. */}
            {unknown.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-fg-muted">{t('spaces.cleanupUnknownSection')}</p>
                <NoticeBox tone="info">{t('spaces.cleanupUnknownHint')}</NoticeBox>
                <ul className="space-y-2 max-h-64 overflow-y-auto">{unknown.map(renderCleanupRow)}</ul>
              </div>
            )}

            {protectedCount > 0 && (
              <p className="text-[11px] text-fg-muted">{t('spaces.cleanupProtected', { count: protectedCount })}</p>
            )}

            {cleanupResult ? (
              <>
                <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                  <p role="status">{cleanupResult}</p>
                </NoticeBox>
                <Button block onClick={() => { setCleanupResult(null); setCleanupOpen(false); }}>
                  {t('common.close')}
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                block
                disabled={chosenCount === 0 || cleanupBusy}
                onClick={() => { handleCleanupInactive(visibleIds); }}
              >
                {chosenCount === 0 ? t('spaces.cleanupApplyNone') : t('spaces.cleanupApply', { count: chosenCount })}
              </Button>
            )}
          </AdaptiveSheet>
        );
      })()}

      {/* 526b: Picker „Mitglied zuweisen" — Tastatur-Alternative zum Member→Raum-Drag im Organigramm. */}
      {orgAddMemberRoomId && selectedSpace && (() => {
        const room = (selectedSpace.rooms ?? []).find(r => r.id === orgAddMemberRoomId);
        if (!room) return null;
        const candidates = selectedSpace.members.filter(m => !room.memberIds.includes(m.deviceId));
        return (
          <AdaptiveSheet open onClose={() => setOrgAddMemberRoomId(null)} layer="stacked" size="md" className="space-y-4">
            <DialogTitle className="text-sm font-bold">{t('spaces.organigram.editMode.assignMemberTitle', { room: room.name })}</DialogTitle>
            <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.organigram.editMode.assignMemberHint')}</p>
            {candidates.length === 0 ? (
              <p className="text-[11px] text-fg-muted">{t('spaces.organigram.editMode.assignMemberAllIn')}</p>
            ) : (
              <ul className="space-y-1.5 max-h-72 overflow-y-auto">
                {candidates.map(m => {
                  const name = memberDisplayName(m);
                  return (
                    <li key={m.deviceId}>
                      <button
                        type="button"
                        onClick={() => { addMemberToRoom(m.deviceId, room.id); setOrgAddMemberRoomId(null); }}
                        className="w-full flex items-center gap-2 bg-surface hover:bg-surface rounded-lg p-2 text-start min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                        aria-label={t('spaces.organigram.editMode.assignMemberAria', { name, room: room.name })}
                      >
                        <div className="w-8 h-8 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-xs font-bold shrink-0" aria-hidden="true">{(name[0] ?? '?').toUpperCase()}</div>
                        <span className="text-sm flex-1 truncate">{name}</span>
                        <UserPlus size={15} className="text-fg-muted shrink-0" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </AdaptiveSheet>
        );
      })()}
      {/* 526b: Picker „Rolle ändern" — Tastatur-Alternative zum Rolle→Mitglied-Drag im Organigramm. */}
      {orgChangeRoleMember && selectedSpace && (() => {
        const member = selectedSpace.members.find(m => m.deviceId === orgChangeRoleMember.deviceId);
        if (!member) return null;
        const name = orgChangeRoleMember.name;
        // Wie die Rollen-Palette: „founder" bleibt draußen (eigener Hand-Over), Rest auswählbar.
        const roleNames: string[] = ["admin", "guest", ...((selectedSpace.customRoles ?? []).map(cr => cr.name))];
        return (
          <AdaptiveSheet open onClose={() => setOrgChangeRoleMember(null)} layer="stacked" size="md" className="space-y-4">
            <DialogTitle className="text-sm font-bold">{t('spaces.organigram.editMode.changeRoleTitle', { name })}</DialogTitle>
            <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.organigram.editMode.changeRoleHint')}</p>
            <ul className="space-y-1.5 max-h-72 overflow-y-auto">
              {roleNames.map(r => {
                const colors = ROLE_COLORS[r as SpaceRole];
                const customRole = (selectedSpace.customRoles ?? []).find(cr => cr.name === r);
                const isCurrent = member.role === r;
                const label = t(`spaces.role_${r}`, r);
                return (
                  <li key={r}>
                    <button
                      type="button"
                      onClick={() => { if (!isCurrent) handleChangeRole(member.deviceId, r as SpaceRole); setOrgChangeRoleMember(null); }}
                      aria-current={isCurrent ? 'true' : undefined}
                      className={`w-full flex items-center gap-2 rounded-lg p-2 text-start min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent transition-colors ${isCurrent ? 'bg-accent-soft ring-1 ring-accent/50' : 'bg-surface hover:bg-surface'}`}
                      aria-label={t('spaces.organigram.editMode.changeRoleAria', { name, role: label })}
                    >
                      <Badge tone={roleBadgeTone(String(r), selectedSpace.customRoles)} className="shrink-0" ariaLabel="">
                        {label}
                      </Badge>
                      <span className="flex-1" />
                      {isCurrent && <span className="text-[10px] text-accent shrink-0">{t('spaces.organigram.editMode.currentRoleBadge')}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </AdaptiveSheet>
        );
      })()}
      {spaceCallState !== "idle" && identity && (
        <SpaceCallOverlay
          callState={spaceCallState}
          mediaType={spaceCallMediaType}
          spaceName={selectedSpace.name}
          participants={spaceCallParticipants}
          localStream={spaceCallLocalStream}
          localScreenStream={spaceCallLocalScreenStream}
          isScreenSharing={spaceCallIsScreenSharing}
          reconnecting={spaceCallReconnecting}
          moderatorIds={spaceCallModeratorIds}
          myDeviceId={identity.deviceId}
          getDisplayName={getSpaceCallDisplayName}
          onLeave={handleLeaveSpaceCall}
          onToggleMic={() => spaceCallManagerRef.current?.toggleMic() ?? false}
          onToggleCamera={() => spaceCallManagerRef.current?.toggleCamera() ?? false}
          onSwitchCamera={() => { spaceCallManagerRef.current?.switchCamera(); }}
          onToggleScreenShare={() => {
            const mgr = spaceCallManagerRef.current;
            if (!mgr) return;
            if (mgr.isScreenSharing()) mgr.stopScreenShare();
            else void mgr.startScreenShare();
          }}
          onMuteRemote={(id) => spaceCallManagerRef.current?.muteRemote(id)}
          onKick={(id) => spaceCallManagerRef.current?.kick(id)}
          onAddParticipant={() => setShowAddParticipant(true)}
        />
      )}
      {/* Kontakt-Picker für Teilnehmer hinzufügen (Space-Call) */}
      <AddParticipantSheet
        open={showAddParticipant}
        onClose={() => setShowAddParticipant(false)}
        excludeIds={[
          ...(identity ? [identity.deviceId] : []),
          ...spaceCallParticipants.map(p => p.deviceId),
          ...(selectedSpace?.members.map(m => m.deviceId) ?? []),
        ]}
        onSelect={(contact) => {
          if (!selectedSpace) return;
          // `updatedAt` = LWW-Anker des Roster-Merges; alter Tombstone wird
          // abgeräumt (Re-Join überstimmt die frühere Entfernung).
          const joinStamp = new Date().toISOString();
          const updated: Space = {
            ...selectedSpace,
            members: [
              ...selectedSpace.members,
              { deviceId: contact.deviceId, displayName: contact.displayName, role: "guest" as SpaceRole, joinedAt: joinStamp, updatedAt: joinStamp },
            ],
            removedMembers: clearRemovedMember(selectedSpace.removedMembers, contact.deviceId),
          };
          updateSpace(updated);
          // Kein Erfolgs-Toast: der Mensch steht ab jetzt in der Mitglieder-Liste
          // des Hauses.
          void sendSpaceSyncTo(contact.deviceId, updated);
        }}
      />
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        {/* Aufgabe 1304/1307/1360: Haus-Detail-Header über AppHeader — gleiche
            Linie wie Haus-Liste, Menschen, Settings. Pfeil-zurück links,
            Haus-Name als Titel, Suche-Lupe + Plus + Mein-Konto-Avatar rechts.
            1360: Haus-Name zurück in den Header — der Gradient allein reichte
            nicht, oben war nicht ablesbar in welchem Haus man steckt. Tab-
            Kontext bleibt für Screenreader in `srTitle`-Anteil-Logik unten —
            wird vom sichtbaren `title` überschrieben (h1 rendert nur eines),
            daher kombinieren wir den Haus-Name als sichtbaren Titel und
            verlassen uns auf die sichtbare Tab-Leiste für den Tab-Kontext. */}
        {(() => {
          // 819: Offener Kanal — der Kopf IST der Kanal-Kopf (Chat-Kopf-Schablone,
          // 0.1.1 Ausnahme 4), kein selbstgebauter zweiter Kopf mehr. EIN Kopf:
          // Zurück führt in die Kanal-Liste, Kanal-Name in der Mitte, Haus-Anruf-
          // Knöpfe sichtbar wie im Menschen-Chat, alles Übrige im Drei-Punkte-Menü.
          if (openChannel) {
            // Reaktiv über `senderKeysVersion` (wie im Nachrichten-Bereich unten):
            // Schloss/MLS im Titel spiegeln den Sender-Key-Stand.
            void senderKeysVersion;
            const channelHasOtherMembers = !!identity
              && selectedSpace.members.some(m => !memberHasDevice(m, identity.deviceId));
            const channelE2eReady = !!identity && isChannelEncryptedReady(
              openChannel.id,
              identity.deviceId,
              selectedSpace.members.map(m => m.deviceId),
            );
            const channelMls = getActiveEncryptionMode(selectedSpace) === 'mls';
            const mlsLabel = t('spaces.channelMls', { defaultValue: 'Raum nutzt MLS-Verschlüsselung für sehr große Gruppen' });
            return (
              <AppHeader
                onBack={handleCloseChannel}
                // Wie der Menschen-Chat: Standard-Hintergrund (kein Haus-Verlauf).
                // Der Verlauf würde das blaue E2E-Schloss (`text-accent`) auf dem
                // blau-violetten Gradienten fast unsichtbar machen (WCAG-Kontrast).
                leadingContent={
                  // Kanal-Name IST der Titel → eigenes <h1> (leadingContent ersetzt
                  // den Titel-Bereich). Platz-Kette gegen Überlauf: der `truncate`-
                  // Knoten muss der Text selbst sein, nicht der Flex-Container.
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Hash size={18} className="text-fg-muted shrink-0" aria-hidden="true" />
                    <h1 className="flex flex-1 min-w-0 items-center gap-1.5 text-lg font-bold text-fg">
                      <span className="truncate min-w-0">{openChannel.name}</span>
                      {channelHasOtherMembers && (channelE2eReady ? (
                        <span title={t('spaces.channelEncrypted')} className="shrink-0">
                          <Lock size={14} className="text-accent" aria-label={t('spaces.channelEncrypted')} />
                        </span>
                      ) : (
                        <span title={t('spaces.channelKeysPending')} className="shrink-0">
                          <Unlock size={14} className="text-warning" aria-label={t('spaces.channelKeysPending')} />
                        </span>
                      ))}
                      {channelMls && (
                        <span
                          title={mlsLabel}
                          aria-label={mlsLabel}
                          className="shrink-0 px-1.5 py-0.5 rounded-md bg-icon-indigo-soft text-icon-indigo text-[9px] font-bold uppercase tracking-wider ring-1 ring-icon-indigo/50"
                        >
                          MLS
                        </span>
                      )}
                    </h1>
                  </div>
                }
                /* 1097: Kein Anruf-Knopf in einem toten Haus.
                   1197: Und keiner, solange meine Anruf-Sperre läuft — WARUM
                   nicht, steht als stehender Hinweis im Haus (P14: der Grund
                   steht dort, wo es nicht ging, nicht erst nach einem
                   gescheiterten Versuch). */
                callActions={callsAllowed && !spaceDead && !myCallBlock && spaceCallState === "idle"
                  ? {
                      onAudio: () => handleJoinSpaceCall("audio"),
                      onVideo: () => handleJoinSpaceCall("video"),
                    }
                  : undefined}
                actions={[
                  // Laufenden Anruf verlassen — nur bei aktivem Call.
                  ...(spaceCallState === "active"
                    ? [{
                        id: "leaveCall",
                        label: t("spaceCall.leaveCallAria", { count: spaceCallParticipants.length + 1 }),
                        icon: Phone,
                        onClick: handleLeaveSpaceCall,
                      }]
                    : []),
                  {
                    // Rollen-Übersicht (Schild) klappt das Transparenz-Panel auf/zu.
                    id: "roleInfo",
                    label: t("spaces.channelRoleInfo"),
                    icon: Shield,
                    active: showChannelRoles,
                    onClick: () => setShowChannelRoles(v => !v),
                  },
                ]}
                onOpenProfile={onOpenProfile}
                onOpenQRCode={onOpenQRCode}
                onOpenSettings={onOpenSettings}
                onOpenHelp={onOpenHelp}
              />
            );
          }
          const canCreateRoom = myDetailRole === "founder" || myDetailRole === "admin";
          const onBackDetail = () => activeTab === "overview" ? setView("list") : setActiveTab("overview");
          return (
            <AppHeader
              title={selectedSpace.name}
              onBack={onBackDetail}
              onOpenProfile={onOpenProfile}
              onOpenQRCode={onOpenQRCode}
              onOpenSettings={onOpenSettings}
              onOpenHelp={onOpenHelp}
              backgroundClass={PALETTE_SOLID_CLASS[toPaletteTone(selectedSpace.color)]}
              /* Wer die Fläche wählt, wählt auch die Aufschrift darauf (0.1.42).
                 OHNE Wahl steht sie weiß — der Kopf sitzt auf derselben
                 voll-deckenden Palette-Fläche wie die Kachel, und für die gilt
                 0.1.2: weiße Aufschrift. Der frühere Rückfall auf die
                 Theme-Rollen maß in Hell 3,40:1 (1172h). */
              inkClass={spaceTextClass(loadSpaceTextColor(selectedSpace.id)) ?? "text-white"}
              actions={[
                // 1293: Laufenden Space-Call verlassen — nur in overview bei aktivem Call.
                ...(activeTab === "overview" && spaceCallState === "active"
                  ? [{
                      id: "leaveCall",
                      label: t("spaceCall.activeParticipants", { count: spaceCallParticipants.length + 1 }),
                      icon: Phone,
                      onClick: handleLeaveSpaceCall,
                    }]
                  : []),
                // 1097: In einem toten Haus entsteht kein Raum mehr.
                ...(activeTab === "overview" && !spaceDead
                  ? [{
                      id: "createRoom",
                      label: t('spaces.createRoomInHouse'),
                      icon: Plus,
                      onClick: () => {
                        if (!canCreateRoom) return;
                        setRoomName("");
                        setRoomMemberIds(new Set());
                        setPendingParentRoomId(null);
                        setShowCreateRoom(true);
                      },
                      disabled: !canCreateRoom,
                      disabledLabel: t('spaces.createRoomNoPermission'),
                    }]
                  : []),
                {
                  // 1304: Lupe — springt zurück zur Haus-Liste mit aktiver Suche.
                  id: "search",
                  label: t('spaces.searchHouseList'),
                  icon: Search,
                  onClick: () => {
                    setView("list");
                    setSearchOpen(true);
                    setTimeout(() => searchInputRef.current?.focus(), 100);
                  },
                },
              ]}
            />
          );
        })()}

        {/* Tab Content */}
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          {/* Standard-Spalte (0.1.50) — ohne Deckel lief das Haus-Detail am
              breiten Fenster über die volle Fensterbreite, während die
              Nachbarseite bei 512 px endete. */}
          <div className="space-y-4 max-w-lg mx-auto">

            {/* 1171a: Vorraum-Banner für Gäste */}
            {(() => {
              const myRoleForBanner = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role;
              if (myRoleForBanner !== "guest") return null;
              return (
                <div className="bg-surface border border-line rounded-xl px-3 py-2 flex items-start gap-2.5">
                  <UserPlus size={14} className="text-fg-muted shrink-0 mt-0.5"  aria-hidden="true" />
                  <p className="text-[11px] text-fg-muted leading-snug">{t('spaces.guestBanner')}</p>
                </div>
              );
            })()}

            {/* Aufgabe 1209: Erben-Übergabe-Banner. Sichtbar in allen Tabs des
                Detail-Views, solange founderDeletion gesetzt ist. Zwei Varianten:
                — Ich bin der aktuelle Heir (laut buildEffectiveHeirOrder +
                  currentHeirIndex) → Bestätigen/Ablehnen-Buttons + Resttage.
                — Sonst → reiner Info-Banner mit Restzeit der 60-Tage-Frist. */}
            {selectedSpace.founderDeletion && identity && (() => {
              const fd = selectedSpace.founderDeletion!;
              const myId = identity.deviceId;
              const heirMode = normalizeHeirMode(selectedSpace.heirEligibility);
              const amHeir = isCurrentHeir(
                myId,
                selectedSpace.members,
                selectedSpace.heirOrder,
                fd.oldFounderId,
                fd.currentHeirIndex,
                heirMode,
              );
              const nowMs = Date.now();
              const graceMs = new Date(fd.graceEndsAt).getTime();
              const windowMs = new Date(fd.currentHeirWindowEndsAt).getTime();
              const daysToGrace = Math.max(0, Math.ceil((graceMs - nowMs) / (24 * 60 * 60 * 1000)));
              const daysToWindow = Math.max(0, Math.ceil((windowMs - nowMs) / (24 * 60 * 60 * 1000)));
              const effectiveHeirs = buildEffectiveHeirOrder(selectedSpace.members, selectedSpace.heirOrder, fd.oldFounderId, heirMode);
              const noHeirsAtAll = effectiveHeirs.length === 0;
              const handleAccept = async () => {
                if (!confirm(t('spaces.heirAcceptConfirm', { name: selectedSpace.name }))) return;
                setHeirError(null);
                const ok = await acceptHeir(selectedSpace.id, myId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                if (!ok) {
                  setHeirError(t('spaces.heirAcceptFailed'));
                  return;
                }
                const updated: Space = {
                  ...selectedSpace,
                  founderId: myId,
                  founderLastSeen: new Date().toISOString(),
                  // `updatedAt` = LWW-Anker des Roster-Merges — beide Rollen-Wechsel stempeln.
                  members: applyFounderHandover(selectedSpace.members, {
                    newFounderId: myId, oldFounderId: fd.oldFounderId, stamp: new Date().toISOString(),
                  }),
                  founderDeletion: undefined,
                };
                delete updated.founderDeletion;
                updateSpace(updated);
                for (const m of updated.members) {
                  if (m.deviceId !== myId) {
                    void sendSpaceSyncTo(m.deviceId, updated);
                  }
                }
                // Kein Erfolgs-Toast: das Banner verschwindet, und das Haus steht
                // ab jetzt mit dir als Gründer da — das ist die Rückmeldung.
              };
              const handleDecline = async () => {
                if (!confirm(t('spaces.heirDeclineConfirm', { name: selectedSpace.name }))) return;
                setHeirError(null);
                const result = await declineHeir(selectedSpace.id, myId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                if (!result.ok) {
                  setHeirError(t('spaces.heirDeclineFailed'));
                  return;
                }
                // Kein Erfolgs-Toast: das Banner ist danach weg bzw. nennt den
                // nächsten Erben — der geänderte Stand sagt es.
              };
              if (amHeir) {
                return (
                  <div className="bg-warning-soft border border-warning/30 rounded-xl p-4 space-y-3">
                    <div className="flex gap-3 items-start">
                      <Crown size={20} className="text-warning shrink-0 mt-0.5"  aria-hidden="true" />
                      <div className="flex-1 text-sm">
                        <p className="font-semibold text-warning">{t('spaces.heirBannerTitle')}</p>
                        <p className="text-xs text-warning mt-0.5 leading-relaxed">
                          {t('spaces.heirBannerHeirDesc', { name: selectedSpace.name, days: daysToWindow })}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="warn"
                        onClick={handleAccept}
                        className="flex-1"
                        aria-describedby={heirError ? "erbe-absage" : undefined}
                      >
                        {t('spaces.heirAcceptButton')}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={handleDecline}
                        className="flex-1"
                        aria-describedby={heirError ? "erbe-absage" : undefined}
                      >
                        {t('spaces.heirDeclineButton')}
                      </Button>
                    </div>
                    {heirError && <InlineError id="erbe-absage">{heirError}</InlineError>}
                  </div>
                );
              }
              return (
                <div className="bg-surface border border-line rounded-xl p-3 flex gap-3 items-start">
                  <Crown size={16} className="text-warning shrink-0 mt-0.5"  aria-hidden="true" />
                  <div className="flex-1 text-xs text-fg-muted leading-relaxed">
                    <p className="font-medium text-fg-muted">{t('spaces.heirBannerObserverTitle')}</p>
                    <p className="mt-0.5">
                      {noHeirsAtAll
                        ? t('spaces.heirBannerNoCandidates', { days: daysToGrace })
                        : t('spaces.heirBannerObserverDesc', { days: daysToGrace })}
                    </p>
                  </div>
                </div>
              );
            })()}

            {(() => {
              // 1168 Sub c: Raum-Abo Banner / Overlay
              const payState = ensureSpacePayState(selectedSpace);
              const payStatusEff = effectiveSpacePayStatus(payState);
              const myRole = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role ?? "guest";
              const isFounder = myRole === "founder";
              if (payStatusEff === "grace") {
                const days = spaceGraceDaysRemaining(payState);
                return (
                  <div className="bg-warning-soft border border-warning/30 rounded-xl p-3 flex gap-3 items-start">
                    <Euro size={18} className="text-warning shrink-0 mt-0.5"  aria-hidden="true" />
                    <div className="flex-1 text-sm">
                      <p className="font-medium text-warning">{t('spaces.roomSubBannerGraceTitle')}</p>
                      <p className="text-xs text-warning mt-0.5">{t('spaces.roomSubBannerGraceDesc', { days })}</p>
                    </div>
                    {isFounder && (
                      <Button
                        variant="warn"
                        size="sm"
                        onClick={() => setActiveTab("settings" as typeof activeTab)}
                        className="shrink-0 text-xs"
                      >
                        {t('spaces.roomSubBannerOpenSettings')}
                      </Button>
                    )}
                  </div>
                );
              }
              if (payStatusEff === "suspended" || payStatusEff === "deleted_pending") {
                const days = spaceDeleteDaysRemaining(payState);
                // Gründer-Sicht: prominenter Hinweis + Direkt-CTA in Settings.
                if (isFounder) {
                  return (
                    <div className="bg-danger-soft border border-danger/30 rounded-xl p-4 space-y-3">
                      <div className="flex gap-3 items-start">
                        <Lock size={20} className="text-danger shrink-0 mt-0.5"  aria-hidden="true" />
                        <div className="flex-1 text-sm">
                          <p className="font-semibold text-danger">{t('spaces.roomSubBannerSuspendedTitle')}</p>
                          <p className="text-xs text-danger mt-0.5">{t('spaces.roomSubBannerSuspendedFounder', { days })}</p>
                        </div>
                      </div>
                      <Button
                        variant="warn"
                        onClick={() => setActiveTab("settings" as typeof activeTab)}
                        block
                        className="text-sm"
                      >
                        <Euro size={16} aria-hidden="true" />
                        {t('spaces.roomSubTopUpNow', { price: PAY_TOP_UP_PRICE })}
                      </Button>
                    </div>
                  );
                }
                // Mitglieder-Sicht: Sperr-Overlay statt Tab-Inhalt.
                return null;
              }
              return null;
            })()}

            {/* Der Gründer-Anker ging nicht durch — das Haus steht lokal, aber
                auf dem Server gehört es keinem oder jemand anderem. Der Hinweis
                steht hier, weil der Gründer nach dem Anlegen GENAU hier landet
                (`setView("detail")` am Ende von `createSpace`) und weil der
                Grund dort stehen muss, wo es nicht ging (**P14**).

                Nur für den GRÜNDER: nur sein Gerät geht den Anker überhaupt, und
                nur er kann etwas daran ändern. Einem Mitglied etwas über den
                Server-Stand eines fremden Hauses zu erzählen, wäre eine Auskunft
                über einen anderen Menschen (**P9**).

                Nicht bei einem toten Haus: dort ist der Anker gegenstandslos,
                und die Todes-Anzeige weiter unten ist die einzige Auskunft, die
                dann noch etwas erklärt (gleiche Rangfolge wie beim
                Abo-Overlay, 1097). */}
            {!spaceDead && selectedSpace.founderId === identity?.deviceId && (
              <SpaceAnchorFailureNotice
                spaceId={selectedSpace.id}
                onRetry={() => { retryAnchor(selectedSpace); }}
                retrying={anchorRetrying.has(selectedSpace.id)}
                className="mb-2"
              />
            )}

            {/* 1197: Meine laufende Anruf-Sperre — sichtbar, weil ich Mitglied
                BLEIBE. Das Haus steht, ich lese mit, nur diese eine Aktion ist
                für eine Frist zu. Dann greift der erste Ausgang von P14: der
                Grund steht da, und er bleibt stehen, solange die Sperre läuft.
                Der Text ist der des Gründers (P11) — wir bewerten niemanden. */}
            {spaceCallError && (
              <InlineError className="mb-2">{spaceCallError}</InlineError>
            )}

            {myCallBlock && !spaceDead && (
              <NoticeBox tone="warning" icon={<Lock size={14} aria-hidden="true" />}>
                <span className="font-semibold">
                  {t('spaces.callBlockedUntil', { date: formatBlockExpiry(myCallBlock.expires_at) })}
                </span>
                {myCallBlock.reason && (
                  <div className="text-fg-muted mt-1">{t('spaces.blockReason')}: {myCallBlock.reason}</div>
                )}
              </NoticeBox>
            )}

            {/* 1097: Das Haus ist geschlossen. Steht VOR dem Abo-Overlay — der
                Tod ist der endgültigere Zustand und die einzige Auskunft, die
                hier noch etwas erklärt. Der Knopf nimmt das Haus aus der eigenen
                Liste; bis dahin bleibt alles lesbar (P11). */}
            {spaceDead && (
              <div className="bg-surface border border-line rounded-2xl p-6 text-center space-y-3">
                <Lock size={40} className="mx-auto text-fg-muted" aria-hidden="true" />
                <p className="text-base font-semibold text-fg">{t('spaces.deadTitle')}</p>
                <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.deadDesc')}</p>
                <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.deadKeepHint')}</p>
                <Button
                  variant="soft"
                  tone="danger"
                  block
                  onClick={() => purgeSpaceLocally(selectedSpace.id)}
                >
                  <Trash2 size={18} aria-hidden="true" />
                  {t('spaces.deadRemoveLocal')}
                </Button>
              </div>
            )}

            {(() => {
              // 1168 Sub c: Wenn der Raum gesperrt ist UND ich kein Gründer
              // bin, ersetze den Tab-Inhalt durch ein Sperr-Overlay. Settings
              // selbst soll der Mitglied trotzdem öffnen können — sonst gibt
              // es kein Zurück; das ist via Back-Button im Header geregelt.
              // 1097: Ist das Haus tot, steht die Todes-Anzeige schon darüber —
              // ein zweites Overlay über den Abo-Stand eines geschlossenen
              // Hauses erklärt nichts mehr.
              if (spaceDead) return null;
              const payState = ensureSpacePayState(selectedSpace);
              const payStatusEff = effectiveSpacePayStatus(payState);
              const myRole = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role ?? "guest";
              const isFounder = myRole === "founder";
              if (!isFounder && (payStatusEff === "suspended" || payStatusEff === "deleted_pending")) {
                const days = spaceDeleteDaysRemaining(payState);
                return (
                  <div className="bg-surface border border-line rounded-2xl p-6 text-center space-y-3">
                    <Lock size={40} className="mx-auto text-danger"  aria-hidden="true" />
                    <p className="text-base font-semibold text-danger">{t('spaces.roomSubOverlayTitle')}</p>
                    <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.roomSubOverlayDesc', { days })}</p>
                    <p className="text-xs text-fg-muted">{t('spaces.roomSubOverlayHint')}</p>
                  </div>
                );
              }
              return null;
            })()}

            {activeTab === "overview" && !spaceContentBlocked && (() => {
              // Kachel-Grid Daten — 195b: pro Raum frisch laden (enthält immer
              // alle Default-Kacheln, auch die hier weggefilterten).
              const allTiles = loadTileOrder(selectedSpace.id);

              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
              const myRole = myMember?.role ?? "guest";
              const myRoles = memberRoleList(myMember ?? { role: "guest" });
              const isFounderOrAdmin = myRole === "founder" || myRole === "admin";
              // 187j: Rechte zählen aus JEDER Rolle des Mitglieds (multi-role),
              // nicht nur der Primär-Rolle.
              // 181b: inviteMembers/manageChats schalten ihre Sektion in den
              // Einstellungen frei (siehe canSeeSection), also muss die
              // Einstellungen-Kachel auch für diese Rechte erreichbar sein.
              const canSeeAnySettings = memberGrantsPerm(myMember, selectedSpace.customRoles, "viewSettings")
                || memberGrantsPerm(myMember, selectedSpace.customRoles, "inviteMembers")
                || memberGrantsPerm(myMember, selectedSpace.customRoles, "manageChats");
              const canViewAbsence = memberGrantsPerm(myMember, selectedSpace.customRoles, "viewAbsenceDetails");
              // Aufgabe 1170c: Feature-Flags blenden die zugehörigen Kacheln aus.
              // `chats`/`members`/`settings`/`world` sind Pflicht-Funktionen
              // und kennen keinen Feature-Toggle.
              const spaceFeatures = selectedSpace.features ?? ALL_FEATURES_ON;
              // 1171b: Reports-Tab — sichtbar wenn das aktuelle Mitglied
              // Empfänger mindestens einer offenen Meldung ist (über Rolle).
              // 187j: Meldung trifft mich, wenn IRGENDEINE meiner Rollen das Ziel ist.
              const myReportInbox = (selectedSpace.reports ?? []).filter(r => r.targetRoleId !== undefined && memberHasRole(myMember ?? { role: "guest" }, r.targetRoleId));
              const canReportAbsence = memberGrantsPerm(myMember, selectedSpace.customRoles, "reportAbsence");
              const canManageBookings = memberGrantsPerm(myMember, selectedSpace.customRoles, "manageBookingSlots");
              const tiles = allTiles.filter(tk => {
                if (tk === "settings" && !canSeeAnySettings) return false;
                if (tk === "myRooms" && (selectedSpace.rooms ?? []).filter(sr => !!identity?.deviceId && (sr.creatorId === identity.deviceId || sr.moderatorId === identity.deviceId)).length === 0) return false;
                if (tk === "status" && !canViewAbsence) return false;
                if (tk === "news" && !spaceFeatures.news) return false;
                if (tk === "tasks" && !spaceFeatures.tasks) return false;
                if (tk === "events" && !spaceFeatures.events) return false;
                if (tk === "timetable" && !spaceFeatures.timetable) return false;
                if (tk === "status" && !spaceFeatures.absence) return false;
                if (tk === "myRooms" && !spaceFeatures.rooms) return false;
                if (tk === "organigram" && !spaceFeatures.rooms) return false;
                // Reports-Tab: nur wenn ich Empfänger mindestens einer Meldung bin.
                if (tk === "reports" && myReportInbox.length === 0) return false;
                // Aufgabe 1293: Abwesenheit/Buchungen werden als Tiles statt Aktionsbuttons gerendert —
                // gleiche Permission- und Feature-Gates wie die ehemaligen Buttons.
                if (tk === "reportAbsence" && (!canReportAbsence || !spaceFeatures.absence)) return false;
                // Aufgabe 190c: Buchungs-/Elternsprechtag-System ist konzeptionell
                // eigenständig und hat kein eigenes Feature-Flag — Gate nur über die
                // manageBookingSlots-Berechtigung (siehe Doku 6.12). Die Member-
                // Buchungsliste ist ebenfalls events-unabhängig; vorher koppelte nur
                // diese Kachel an `events` und erzeugte damit eine Inkonsistenz.
                if (tk === "createBookingSlots" && !canManageBookings) return false;
                return true;
              });

              // Aktivitäts-Infos berechnen
              // 6.62: Übersicht-Zähler nutzen dieselbe gast-gefilterte Basis wie
              // die Tab-Inhalte (canSeeContent/canSeeChannel). Sonst verraten sie
              // einem Gast Existenz/Aktivität nicht-öffentlicher Inhalte (Doku
              // 6 Haus.md:294). Tasks werden weiter unten separat gefiltert.
              const visiblePosts = (selectedSpace.posts ?? []).filter(p => canSeeContent(myRoles, p));
              const visibleChannels = (selectedSpace.channels ?? []).filter(ch => canSeeChannel(myRoles, ch));
              const newsCount = visiblePosts.length;
              const lastNewsTime = [...visiblePosts].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]?.createdAt;
              const chatUnread = visibleChannels.reduce((sum, ch) => sum + (ch.unreadCount ?? 0), 0);
              const lastChatTime = visibleChannels.filter(ch => ch.lastMessageTime).sort((a, b) => new Date(b.lastMessageTime!).getTime() - new Date(a.lastMessageTime!).getTime())[0]?.lastMessageTime;

              const timeAgo = (iso: string | undefined) => {
                if (!iso) return "";
                const diff = Date.now() - new Date(iso).getTime();
                if (diff < 60_000) return "Gerade eben";
                if (diff < 3_600_000) return `Vor ${Math.floor(diff / 60_000)} Min`;
                if (diff < 86_400_000) return `Vor ${Math.floor(diff / 3_600_000)} Std`;
                return `Vor ${Math.floor(diff / 86_400_000)} T`;
              };

              const myModeratorRooms = (selectedSpace.rooms ?? []).filter(sr => !!identity?.deviceId && (sr.creatorId === identity.deviceId || sr.moderatorId === identity.deviceId));
              const todayStr = new Date().toISOString().slice(0, 10);
              const activeAbsenceCount = getActiveAbsences(selectedSpace.id, todayStr).length;
              const TILE_CONFIG: Record<TileId, { icon: typeof Newspaper; color: string; tile: string; label: string; desc: string; activity?: string; onClick?: () => void }> = {
                news: {
                  icon: Newspaper, color: "text-warning", tile: "bg-icon-amber-solid",
                  label: t('spaces.tab_news'), desc: "Beiträge, Ankündigungen, Events",
                  activity: newsCount > 0 ? `${timeAgo(lastNewsTime)}${newsCount > 0 ? ` · ${newsCount} Beiträge` : ""}` : undefined,
                },
                chats: {
                  icon: MessageCircle, color: "text-accent", tile: "bg-icon-blue-solid",
                  label: t('spaces.tab_chats'), desc: `${visibleChannels.length} Kanäle`,
                  activity: lastChatTime ? `${timeAgo(lastChatTime)}${chatUnread > 0 ? ` · ${chatUnread} neu` : ""}` : undefined,
                },
                tasks: (() => {
                  // 6.62: Gäste sehen nur öffentliche Aufgaben (gespiegelt aus
                  // RoomTaskManagerSection.sortedTasks), sonst verrät der Zähler
                  // die echte Gesamt-/Offen-Zahl inkl. nicht-öffentlicher Tasks.
                  const rawTasks = loadRoomTasks(selectedSpace.id);
                  const allTasks = myRole === "guest" ? rawTasks.filter(rt => rt.public === true) : rawTasks;
                  const openTasks = allTasks.filter(rt => rt.status === "open" || rt.status === "in_progress").length;
                  return {
                    icon: ListChecks, color: "text-icon-teal", tile: "bg-icon-teal-solid",
                    label: t('spaces.tab_tasks'), desc: t('spaces.roomTasks.tileDesc'),
                    activity: allTasks.length > 0
                      ? t('spaces.roomTasks.tileActivity', { open: openTasks, total: allTasks.length })
                      : undefined,
                  };
                })(),
                events: (() => {
                  // 6.62: dieselbe gast-gefilterte Basis wie der Events-Tab (canSeeContent).
                  const eventPosts = visiblePosts.filter(p => p.badge === "event" && p.eventDate);
                  const today = new Date().toISOString().slice(0, 10);
                  const upcomingEvents = eventPosts.filter(p => (p.eventDate ?? "") >= today).length;
                  return {
                    icon: Calendar, color: "text-icon-violet", tile: "bg-icon-violet-solid",
                    label: t('spaces.tab_events'), desc: t('spaces.events.tileDesc'),
                    activity: eventPosts.length > 0
                      ? t('spaces.events.tileActivity', { upcoming: upcomingEvents, total: eventPosts.length })
                      : undefined,
                  };
                })(),
                myRooms: {
                  icon: LayoutGrid, color: "text-warning", tile: "bg-icon-amber-solid",
                  label: t('spaces.tab_myRooms'), desc: `${myModeratorRooms.length} ${t('spaces.myRoomsCount')}`,
                },
                members: {
                  icon: Users, color: "text-accent", tile: "bg-icon-green-solid",
                  label: t('spaces.tab_members'), desc: `${selectedSpace.members.length} Mitglieder`,
                },
                settings: {
                  icon: Settings, color: "text-fg-muted", tile: "bg-surface-2 !text-fg",
                  label: t('spaces.tab_settings'), desc: isFounderOrAdmin ? "Verwalten" : "Ansehen",
                },
                world: {
                  icon: Globe, color: "text-icon-cyan", tile: "bg-icon-cyan-solid",
                  label: t('spaces.tab_world'), desc: "Öffentlicher Feed",
                  activity: "Bald verfügbar",
                },
                status: {
                  icon: ClipboardList, color: "text-icon-pink", tile: "bg-icon-pink-solid",
                  label: t('spaces.absenceStatusBoard'), desc: t('spaces.statusBoardDesc'),
                  activity: activeAbsenceCount > 0 ? t('spaces.absenceAbsentCount', { count: activeAbsenceCount }) : undefined,
                },
                timetable: (() => {
                  const todayWd = new Date().getDay();
                  const todayEntries = getEntriesBySpace(selectedSpace.id).filter(e => e.weekday === todayWd);
                  const cancelledToday = todayEntries.filter(e => e.status === "cancelled" || e.status === "substitution").length;
                  return {
                    icon: Calendar, color: cancelledToday > 0 ? "text-danger" : "text-icon-indigo",
                    tile: cancelledToday > 0 ? "bg-icon-amber-solid" : "bg-icon-indigo-solid",
                    label: t('spaces.timetableTitle'), desc: t('spaces.timetableDesc'),
                    activity: cancelledToday > 0
                      ? t('spaces.timetableCancellationCount', { count: cancelledToday })
                      : todayEntries.length > 0 ? t('spaces.timetableLessonCount', { count: todayEntries.length }) : undefined,
                  };
                })(),
                reports: (() => {
                  const openInbox = myReportInbox.filter(r => !isReportSeen(r.id)).length;
                  return {
                    icon: Flag, color: "text-warning", tile: "bg-icon-amber-solid",
                    label: t('spaces.reportsTab'), desc: t('spaces.reportsTabDesc'),
                    activity: openInbox > 0 ? t('spaces.reportsOpenCount', { count: openInbox }) : undefined,
                  };
                })(),
                organigram: (() => {
                  // Aufgabe 1196c: Tile zeigt die Anzahl der für mich sichtbaren
                  // Räume (inkl. Sub-Räume) — gefiltert über denselben buildOrgTree,
                  // den auch der Tab rendert. So sieht der Nutzer schon auf der
                  // Übersicht, ob die Struktur für ihn überhaupt etwas anzeigt.
                  const visibleTree = buildOrgTree(selectedSpace.rooms ?? [], {
                    viewerDeviceId: identity?.deviceId ?? '',
                    spaceMembers: selectedSpace.members,
                    founderId: selectedSpace.founderId,
                  });
                  const countNodes = (nodes: OrgTreeNode<Room>[]): number =>
                    nodes.reduce((sum, n) => sum + 1 + countNodes(n.children), 0);
                  const visibleCount = countNodes(visibleTree);
                  return {
                    icon: Network, color: "text-icon-indigo", tile: "bg-icon-indigo-solid",
                    label: t('spaces.tab_organigram'), desc: t('spaces.organigram.tileDesc'),
                    activity: visibleCount > 0
                      ? t('spaces.organigram.tileActivityRooms', { count: visibleCount })
                      : undefined,
                  };
                })(),
                // Aufgabe 1293: Aktions-Tiles statt eigener Karten-Sektion — einheitliches Tile-Pattern.
                // `onClick` überschreibt den Standard `setActiveTab(tileId)` und öffnet stattdessen das Modal.
                reportAbsence: (() => {
                  const myAbsenceCount = identity
                    ? getActiveAbsences(selectedSpace.id, todayStr).filter(a => a.memberId === identity.deviceId).length
                    : 0;
                  return {
                    icon: Phone, color: "text-warning", tile: "bg-icon-amber-solid",
                    label: t("spaces.reportAbsence"), desc: t("spaces.reportAbsenceDesc"),
                    activity: myAbsenceCount > 0 ? t("spaces.absenceAbsentCount", { count: myAbsenceCount }) : undefined,
                    onClick: openAbsenceModal,
                  };
                })(),
                createBookingSlots: (() => {
                  const tmplCount = spaceBookingTemplates.length;
                  return {
                    icon: Calendar, color: "text-accent", tile: "bg-icon-blue-solid",
                    label: t("spaces.bookingCreateSlots"), desc: t("spaces.bookingCreateSlotsDesc"),
                    activity: tmplCount > 0 ? t("spaces.bookingTemplateCount", { count: tmplCount }) : undefined,
                    onClick: openBookingWizard,
                  };
                })(),
              };
              // Re-Render-Trigger nach „als gesehen markieren" referenzieren.
              void reportSeenBump;

              // 1107: Die Kennung des Hauses — für JEDES Mitglied, nicht mehr nur
              // für den Gründer. Sie stand im Gründer-Block der Sichtbarkeits-
              // Einstellungen, und dorthin kommt ein Mitglied gar nicht (die
              // Einstellungs-Kachel fällt ohne `viewSettings` weg). Wer sie nicht
              // ablesen kann, kann sein Haus nicht benennen, wenn er es bei uns
              // meldet — und genau dafür gibt es sie. Sie steht darum hier: in der
              // Haus-Info, dem Ersten, was beim Öffnen des Hauses aufgeht.
              // Fail-closed über `spaceAlIdForDisplay`: ohne beglaubigten Nachweis
              // (Card 6.90) steht dort nichts.
              const houseAlId = spaceAlIdForDisplay(selectedSpace, identity?.deviceId);

              return (
                <>
                  {/* Space-Info */}
                  <div className="bg-surface rounded-xl border border-line p-4 mb-2">
                    {selectedSpace.description && <p className="text-sm text-fg-muted mb-2">{selectedSpace.description}</p>}
                    <div className="flex items-center gap-3 text-xs text-fg-muted">
                      <span className="flex items-center gap-1"><Users size={12}  aria-hidden="true" /> {selectedSpace.members.length} {t('spaces.members')}</span>
                      <span className="flex items-center gap-1"><MessageCircle size={12}  aria-hidden="true" /> {visibleChannels.length} Kanäle</span>
                      {(selectedSpace.tags ?? []).length > 0 && <span className="flex items-center gap-1"><Tag size={12}  aria-hidden="true" /> {selectedSpace.tags!.slice(0, 2).join(", ")}</span>}
                    </div>
                    {houseAlId && (
                      <div className="mt-3 pt-3 border-t border-line">
                        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">AL-ID des Hauses</p>
                        {/* 1100e: `break-all` — mit `AL-H-` sind bis zu 37 Zeichen
                            möglich, und eine AL-ID bricht nirgends von selbst um.
                            Feste Schrittweite ohne Kasten, wie jede kurze Kennung
                            im Fließtext (Abgrenzung in 0.1.46 Ablesefeld). */}
                        <p className="text-sm font-mono text-fg break-all" aria-label={`AL-ID dieses Hauses: ${houseAlId}`}>{houseAlId}</p>
                        {/* Nicht „so wird dein Haus gefunden" — gefunden wird über
                            die Suche (6.15). Die Kennung ist zum ERKENNEN da und
                            zum BENENNEN, wenn jemand das Haus bei uns meldet
                            (2.1.13); ohne sie kann er es nicht benennen. */}
                        <p className="text-[10px] text-fg-muted mt-1">Einzigartig und fest. Daran wird dieses Haus erkannt — und damit benennst du es, wenn du es bei uns meldest.</p>
                      </div>
                    )}
                  </div>

                  {/* ── Buchbare Termine (Member-View) ── */}
                  {spaceBookingTemplates.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold text-fg-muted uppercase tracking-wider">{t("spaces.bookingAvailableTitle")}</h4>
                      {spaceBookingTemplates.map(tmpl => {
                        const freeCount = tmpl.slots.filter(s => s.status === "free").length;
                        const myBookings = identity ? tmpl.slots.filter(s => s.bookedBy === identity.deviceId).length : 0;
                        const maxPerMember = tmpl.maxBookingsPerMember ?? 1;
                        const quotaReached = myBookings >= maxPerMember;
                        // Moderator-Sicht: eigene Vorlage zeigt die Anfragen-Inbox.
                        const isModerator = !!identity && tmpl.createdBy === identity.deviceId;
                        const tmplRequests = isModerator ? (myTemplateRequests[tmpl.id] ?? []) : [];
                        const pendingReqCount = tmplRequests.filter(r => r.status === "pending").length;
                        return (
                          <div key={tmpl.id} className="bg-surface rounded-xl border border-line p-3">
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-sm font-semibold text-fg truncate">{tmpl.title}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="text-[10px] text-fg-muted">{tmpl.date}</span>
                                {isModerator && (
                                  <>
                                    <button
                                      onClick={() => openEditTemplate(tmpl)}
                                      aria-label={t("spaces.bookingEditTemplate")}
                                      className="flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      <Edit2 size={14} aria-hidden="true" />
                                    </button>
                                    <button
                                      onClick={() => setDeleteTemplateId(tmpl.id)}
                                      aria-label={t("spaces.bookingDeleteTemplate")}
                                      className="flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg text-fg-muted hover:text-danger hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      <Trash2 size={14} aria-hidden="true" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-3 text-xs text-fg-muted mb-2">
                              <span className="flex items-center gap-1"><Clock size={10}  aria-hidden="true" /> {tmpl.startTime} – {tmpl.endTime}</span>
                              <span className="flex items-center gap-1"><Calendar size={10}  aria-hidden="true" /> {t("spaces.bookingFreeSlots", { count: freeCount })}</span>
                              {myBookings > 0 && (
                                <span className={`flex items-center gap-1 ${quotaReached ? "text-warning" : "text-accent"}`}>
                                  <Check size={10}  aria-hidden="true" /> {maxPerMember > 1 ? t("spaces.bookingMyBookingsQuota", { count: myBookings, max: maxPerMember }) : t("spaces.bookingMyBookings", { count: myBookings })}
                                </span>
                              )}
                            </div>
                            <div className="flex gap-2">
                              {freeCount > 0 && !quotaReached && (
                                <Button size="sm" onClick={() => openSlotPicker(tmpl)} className="flex-1 text-xs">
                                  {t("spaces.bookingBookSlot")}
                                </Button>
                              )}
                              {tmpl.slotFlex === "flexible" && !quotaReached && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openBookingRequestForm(tmpl.id)}
                                  className="flex-1 bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs"
                                >
                                  {t("spaces.bookingRequestSlot")}
                                </Button>
                              )}
                              {freeCount === 0 && tmpl.slotFlex === "fixed" && !quotaReached && (
                                <div className="flex-1 py-2 text-xs text-center text-fg-muted italic">{t("spaces.bookingAllBooked")}</div>
                              )}
                              {quotaReached && (
                                <div className="flex-1 py-2 text-xs text-center text-warning italic">{t("spaces.bookingMaxReached")}</div>
                              )}
                            </div>
                            {/* Moderator: Anfragen-Inbox (Aufgabe 190d) */}
                            {isModerator && tmplRequests.length > 0 && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openRequestInbox(tmpl.id)}
                                className="mt-2 w-full bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs flex items-center justify-center gap-2"
                              >
                                <Inbox size={14} aria-hidden="true" />
                                <span>{t("spaces.bookingRequestsButton")}</span>
                                {pendingReqCount > 0 && (
                                  <Badge form="count" tone="warning" count={pendingReqCount} ariaLabel={t('spaces.bookingRequestsPendingAria', { count: pendingReqCount })} className="ms-1" />
                                )}
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Kachel-Grid — Ziehen & Ablegen (Eigenbau, ui/DragDrop) */}
                  <SortableList
                    items={tiles}
                    activation={tileActivation}
                    touchActivation={tileTouchActivation}
                    onReorder={(from, to) => {
                      const newFilteredOrder = moveItem(tiles, from, to);
                      // 195b: nur die sichtbaren Kacheln wurden umsortiert. Die
                      // neue Reihenfolge zurück in die volle (ungefilterte) Liste
                      // mischen — weggefilterte Kacheln behalten ihre Slots, sonst
                      // gingen sie beim Speichern verloren.
                      const visible = new Set(tiles);
                      let vi = 0;
                      const newOrder = allTiles.map(tk => visible.has(tk) ? newFilteredOrder[vi++] : tk);
                      saveTileOrder(selectedSpace.id, newOrder);
                      setTileGridVersion(v => v + 1);
                    }}
                  >
                    <div className="space-y-2">
                      {tiles.map(tileId => {
                        const cfg = TILE_CONFIG[tileId];
                        const Icon = cfg.icon;
                        return (
                          <SortableTile key={tileId} id={tileId} label={cfg.label}>
                            <button
                              onClick={() => cfg.onClick ? cfg.onClick() : setActiveTab(tileId as Exclude<TileId, "reportAbsence" | "createBookingSlots">)}
                              className="w-full relative bg-surface hover:bg-surface border border-line rounded-2xl p-4 text-start transition-all group flex items-center gap-4"
                            >
                              <div className={`w-12 h-12 rounded-xl ${cfg.tile} text-white flex items-center justify-center shrink-0`}>
                                <Icon size={22} aria-hidden="true" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-bold text-fg group-hover:text-accent transition-colors">{cfg.label}</div>
                                <div className="text-[11px] text-fg-muted mt-0.5 leading-snug">{cfg.desc}</div>
                                {cfg.activity && (
                                  <div className="text-[10px] text-fg-muted mt-1 flex items-center gap-1">
                                    <Clock size={10} className="shrink-0"  aria-hidden="true" />
                                    <span className="truncate">{cfg.activity}</span>
                                  </div>
                                )}
                              </div>
                              {tileId === "chats" && chatUnread > 0 && (
                                <div className="w-6 h-6 rounded-full bg-accent text-accent-fg text-[10px] font-bold flex items-center justify-center shrink-0">
                                  {chatUnread > 9 ? "9+" : chatUnread}
                                </div>
                              )}
                              <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
                            </button>
                          </SortableTile>
                        );
                      })}
                    </div>
                  </SortableList>
                </>
              );
            })()}

            {/* ── NEWS TAB ── */}
            {activeTab === "news" && !spaceContentBlocked && (() => {
              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
              const myRoles = memberRoleList(myMember ?? { role: "guest" });
              // 187j: postNews aus JEDER Rolle (multi-role).
              const canPost = memberGrantsPerm(myMember, selectedSpace.customRoles, "postNews");
              // 213g: Reagieren-Recht (Liken/Kommentieren/Zusagen). Default =
              // jeder, der den Beitrag sieht, darf reagieren; mit aktivem
              // `restrictReactions` nur Founder/Admin + Rollen mit `reactNews`.
              // Steuert die Sichtbarkeit der Reaktions-Knöpfe; der Guard in den
              // Handlern (canReactInSpace) sichert den P2P-Sync-Pfad zusätzlich ab.
              const canReact = !!identity && (!selectedSpace.restrictReactions || memberGrantsPerm(myMember, selectedSpace.customRoles, "reactNews"));
              // 1171a: Vorraum-Filter — Gäste sehen nur Posts mit `public: true`.
              const allPosts = (selectedSpace.posts ?? []).filter(p => canSeeContent(myRoles, p));
              // 213e (Variante B): Der Typ-Filter wirkt auch auf angepinnte Beiträge.
              // Anpinnen ist eine Sortier-Eigenschaft (oben), keine Sichtbarkeits-Garantie
              // gegen einen aktiven Filter. Bei aktivem Filter werden Pins eines anderen Typs
              // ausgeblendet; ohne Filter erscheinen alle Pins oben.
              const matchesFilter = (p: typeof allPosts[number]) => newsFilter === "all" || p.badge === newsFilter;
              const pinned = allPosts.filter(p => p.pinned && matchesFilter(p));
              const filtered = allPosts.filter(p => !p.pinned && matchesFilter(p));
              const sortedPosts = [...pinned, ...filtered];

              // NOTE: The colored bg/text pairs here and in the other semantic indicators of
              // this screen (RSVP yes=green, timetable normal=green / substitution=orange /
              // cancelled=red, post badges announcement=red/news=blue/event=purple) are
              // intentionally NOT routed through moduleColor()/MODULE_COLORS. They encode
              // status/type semantics (confirmed, substituted, post kind) and only coincide
              // with some module tones by accident. Coupling them to module identity would tie
              // a status meaning to the module palette, so a palette change would silently flip
              // an unrelated status color. See task 317g — this is a deliberate exclusion, not
              // a missed migration, so audits should not re-flag it as module-color drift.
              // Die Klassen-Paare sind durch den Ton des Schildchens (0.1.39)
              // ersetzt — dieselben Rollen, nur ohne zweite Klassen-Liste.
              const BADGE_STYLES: Record<string, { tone: BadgeTone; label: string }> = {
                announcement: { tone: "danger", label: t('spaces.badgeAnnouncement') },
                news: { tone: "accent", label: t('spaces.badgeNews') },
                event: { tone: "violet", label: t('spaces.badgeEvent') },
              };

              return (
                <>
                  {/* Filter chips */}
                  {/* Auswahl-FELD statt Pillen: die vier Beschriftungen brauchen
                      46/103/81/64 px — gleich breit verteilt bekaeme jede nur
                      ~83 px und „Ankündigung" wuerde abgeschnitten (0.1.15,
                      gemessen). Die Beschriftung wird dafuer nicht gekuerzt. */}
                  <SelectField
                    value={newsFilter}
                    onChange={setNewsFilter}
                    options={(["all", "announcement", "news", "event"] as const).map(f => ({
                      value: f,
                      label: f === "all" ? t('spaces.filterAll') : BADGE_STYLES[f]?.label ?? f,
                    }))}
                    ariaLabel={t('spaces.newsFilterAria')}
                    size="sm"
                    className="mb-1"
                  />

                  {/* Create post button */}
                  {canPost && !showCreatePost && (
                    <AddEntryButton label={t('spaces.createPost')} onClick={() => setShowCreatePost(true)} />
                  )}

                  {/* Create post form */}
                  <AnimatePresence>
                    {showCreatePost && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                        <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-sm font-bold">{t('spaces.createPost')}</h4>
                            <button onClick={() => setShowCreatePost(false)} aria-label={t('common.close')} className="p-1 text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"><X size={18} aria-hidden="true" /></button>
                          </div>
                          <TextField
                            value={postTitle}
                            onChange={setPostTitle}
                            ariaLabel={t('spaces.postTitlePlaceholder')}
                            placeholder={t('spaces.postTitlePlaceholder')}
                            size="sm"
                          />
                          <TextField
                            form="multiline"
                            value={postText}
                            onChange={setPostText}
                            ariaLabel={t('spaces.postTextPlaceholder')}
                            placeholder={t('spaces.postTextPlaceholder')}
                            rows={3}
                            size="sm"
                          />
                          <div className="flex items-center gap-2">
                            {/* Drei feste, kurze Beitragsarten — einzeilige
                                Auswahl-Pillen. Die Art-Farben fallen weg:
                                „ausgewaehlt" hat app-weit EINE Farbe (0.1.15),
                                am fertigen Beitrag bleibt das Schildchen bunt.
                                `aria-pressed` war hier ohnehin falsch — es ist
                                eine Wahl, kein Umschalter. */}
                            <ChoicePills
                              options={(["announcement", "news", "event"] as const).map(b => ({
                                value: b,
                                label: BADGE_STYLES[b].label,
                              }))}
                              value={postBadge}
                              onChange={setPostBadge}
                              ariaLabel={t('spaces.postBadgeAria')}
                              className="flex-1 min-w-0"
                            />
                            <Button onClick={() => setPostPinned(!postPinned)}
                              aria-label="Anpinnen"
                              aria-pressed={postPinned}
                              variant={postPinned ? "soft" : "ghost"}
                              tone="accent"
                              size="icon"
                              className="ms-auto">
                              <Pin size={16} aria-hidden="true" />
                            </Button>
                          </div>
                          {/* Event-specific fields */}
                          {postBadge === "event" && (
                            <div className="space-y-2 bg-icon-violet-soft border border-icon-violet/30 rounded-xl p-3">
                              <div className="flex gap-2">
                                <TextField
                                  form="date"
                                  value={postEventDate}
                                  onChange={setPostEventDate}
                                  label={t('spaces.eventDate')}
                                  size="sm"
                                  className="flex-1"
                                />
                                <TextField
                                  form="time"
                                  value={postEventTime}
                                  onChange={setPostEventTime}
                                  label={t('spaces.eventTime')}
                                  size="sm"
                                  className="flex-1"
                                />
                              </div>
                              <TextField
                                value={postEventLocation}
                                onChange={setPostEventLocation}
                                label={t('spaces.eventLocation')}
                                placeholder={t('spaces.eventLocationPlaceholder')}
                                size="sm"
                              />
                            </div>
                          )}
                          {/* 1171a: Vorraum-Sicht — auch Gäste sehen den Beitrag */}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={postPublic}
                            onClick={() => setPostPublic(p => !p)}
                            className={`w-full min-h-[44px] flex items-center justify-between p-2.5 rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${postPublic ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-background text-fg-muted hover:bg-surface"}`}
                          >
                            <span className="text-xs font-medium">{t('spaces.publicToggle')}</span>
                            <ToggleTrack checked={postPublic} />
                          </button>
                          <Button onClick={handleCreatePost} disabled={!postTitle.trim() || (postBadge === "event" && !postEventDate)} block>
                            {t('spaces.publishPost')}
                          </Button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Posts list */}
                  {sortedPosts.length === 0 && (
                    <div className="text-center py-10 text-fg-muted">
                      <Newspaper size={32} className="mx-auto mb-2 opacity-50"  aria-hidden="true" />
                      <p className="text-sm">{t('spaces.noPosts')}</p>
                    </div>
                  )}

                  {sortedPosts.map(post => {
                    const badge = BADGE_STYLES[post.badge];
                    const isExpanded = expandedComments.has(post.id);
                    const hasUpvoted = identity ? post.upvotes.includes(identity.deviceId) : false;
                    // 1221: „meiner" und „ich bin Gründer" gelten für die PERSON,
                    // nicht für das eine Gerät — sonst könnte ich meinen eigenen
                    // Beitrag vom Zweitgerät aus nicht mehr verwalten.
                    const canManagePost = identity && (
                      isSameSpacePerson(selectedSpace.members, post.authorId, identity.deviceId)
                      || isSameSpacePerson(selectedSpace.members, selectedSpace.founderId, identity.deviceId)
                    );
                    return (
                      <div key={post.id} className={`bg-surface border rounded-xl overflow-hidden ${post.pinned ? "border-warning/30" : "border-line"}`}>
                        {/* Post header */}
                        <div className="p-4 pb-2">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <div className="w-8 h-8 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-xs font-bold">
                                {((() => { const m = selectedSpace.members.find(mm => memberHasDevice(mm, post.authorId)); return m ? memberDisplayName(m) : post.authorName; })()[0] ?? "?").toUpperCase()}
                              </div>
                              <div>
                                <div className="text-sm font-medium">{(() => { const m = selectedSpace.members.find(mm => memberHasDevice(mm, post.authorId)); return m ? memberDisplayName(m) : post.authorName; })()}</div>
                                <div className="text-xs text-fg-muted">{t(`spaces.role_${post.authorRole}`)} · {new Date(post.createdAt).toLocaleDateString()}</div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Badge tone={badge.tone}>{badge.label}</Badge>
                              {post.pinned && <Pin size={12} className="text-warning"  aria-hidden="true" />}
                            </div>
                          </div>
                          <h4 className="font-bold text-sm mb-1">{post.title}</h4>
                          {post.text && <p className="text-sm text-fg-muted leading-relaxed">{post.text}</p>}
                          {/* Event details */}
                          {post.badge === "event" && post.eventDate && (
                            <div className="mt-2 bg-icon-violet-soft border border-icon-violet/30 rounded-lg p-3 space-y-2">
                              <div className="flex items-center gap-4 text-sm">
                                <span className="flex items-center gap-1.5 text-icon-violet"><Calendar size={14}  aria-hidden="true" /> {new Date(post.eventDate + "T00:00").toLocaleDateString()}{post.eventTime ? ` · ${post.eventTime}` : ""}</span>
                                {post.eventLocation && <span className="flex items-center gap-1.5 text-fg-muted"><Home size={14}  aria-hidden="true" /> {post.eventLocation}</span>}
                              </div>
                              {/* Zusage — Auswahl-Pillen (0.1.15). Die drei
                                  Antworten trugen vorher je eine eigene
                                  Bedeutungs-Farbe (Ja accent, Nein danger,
                                  Vielleicht warning); „ausgewählt" hat app-weit
                                  EINE Farbe (0.1.7). Gesperrt wird über das
                                  `disabled` des Bausteins, nicht über einen im
                                  `onClick` verschluckten Tipp. */}
                              {(() => {
                                const myRsvp = post.rsvp?.[identity?.deviceId ?? ""];
                                const answers = Object.values(post.rsvp ?? {});
                                // Der Stand ist das ERGEBNIS und gehört nicht auf
                                // die Pille (0.1.15) — er steht als Text darunter,
                                // und nur die Antworten, die es wirklich gibt.
                                const tally = ([
                                  ["yes", "spaces.rsvpCountYes"],
                                  ["no", "spaces.rsvpCountNo"],
                                  ["maybe", "spaces.rsvpCountMaybe"],
                                ] as const)
                                  .map(([r, key]) => ({ count: answers.filter(v => v === r).length, key }))
                                  .filter(x => x.count > 0)
                                  .map(x => t(x.key, { count: x.count }));
                                return (
                                  <>
                                    <ChoicePills<"yes" | "no" | "maybe" | "">
                                      options={(["yes", "no", "maybe"] as const).map(r => ({
                                        value: r,
                                        label: t(`spaces.rsvp_${r}`),
                                      }))}
                                      value={myRsvp ?? ""}
                                      onChange={(r) => { if (r) handleRsvp(post.id, r); }}
                                      ariaLabel={t('spaces.rsvpLabel')}
                                      disabled={!canReact}
                                    />
                                    <p className="text-[11px] text-fg-muted">
                                      {tally.length > 0 ? tally.join(" · ") : t('spaces.rsvpCountNone')}
                                    </p>
                                  </>
                                );
                              })()}
                            </div>
                          )}
                        </div>
                        {/* Actions */}
                        <div className="px-4 py-2 border-t border-line flex items-center gap-4">
                          {/* 552h: Like-/Upvote-Knopf + -Zähler sind eine Engagement-
                              Metrik — für nicht freigeschaltete Kind-Konten komplett
                              ausgeblendet (EU-Leitlinie 6.3.1.9), nicht nur deaktiviert.
                              Der Verwalter schaltet sie über die Verwalter-Einstellungen
                              frei. Kommentare/Zusagen bleiben unberührt. */}
                          {!childLikesBlocked && (
                          <Button onClick={() => handleUpvote(post.id)} disabled={!canReact} aria-label="Gefällt mir" aria-pressed={hasUpvoted} variant={hasUpvoted ? "soft" : "ghost"} tone="accent" size="sm" className="text-xs font-medium">
                            <ThumbsUp size={14} aria-hidden="true" /> {post.upvotes.length || ""}
                          </Button>
                          )}
                          <Button onClick={() => setExpandedComments(prev => { const n = new Set(prev); if (n.has(post.id)) n.delete(post.id); else n.add(post.id); return n; })}
                            aria-label="Kommentare"
                            variant="ghost"
                            size="sm"
                            className="text-xs font-medium">
                            <MessageSquare size={14} aria-hidden="true" /> {post.comments.length || ""}
                          </Button>
                          {canManagePost && (
                            <>
                              <Button onClick={() => handleTogglePin(post.id)} aria-label={post.pinned ? "Lösen" : "Anpinnen"} aria-pressed={post.pinned} variant={post.pinned ? "soft" : "ghost"} tone="accent" size="icon"><Pin size={14} aria-hidden="true" /></Button>
                              <button onClick={() => handleDeletePost(post.id)} aria-label={t('common.delete')} className="text-xs text-fg-muted hover:text-danger ms-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"><Trash2 size={14} aria-hidden="true" /></button>
                            </>
                          )}
                        </div>
                        {/* Comments */}
                        <AnimatePresence>
                          {isExpanded && (
                            <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden">
                              <div className="px-4 pb-3 space-y-2 border-t border-line pt-2">
                                {post.comments.map(c => (
                                  <div key={c.id} className="flex gap-2">
                                    <div className="w-6 h-6 rounded-full bg-surface-2 flex items-center justify-center text-[10px] font-bold text-fg-muted shrink-0 mt-0.5">{(c.authorName[0] ?? "").toUpperCase()}</div>
                                    <div>
                                      <span className="text-xs font-medium text-fg-muted">{c.authorName}</span>
                                      <p className="text-xs text-fg-muted">{c.text}</p>
                                    </div>
                                  </div>
                                ))}
                                {/* 213g: Kommentar-Eingabe nur, wer reagieren darf. Die
                                    Kommentar-Liste oben bleibt für alle lesbar. */}
                                {canReact ? (
                                  <div className="flex gap-2 mt-1">
                                    <TextField
                                      value={commentText[post.id] ?? ""}
                                      onChange={v => setCommentText(prev => ({ ...prev, [post.id]: v }))}
                                      ariaLabel={t('spaces.commentPlaceholder')}
                                      placeholder={t('spaces.commentPlaceholder')}
                                      onKeyDown={e => { if (e.key === "Enter") handleAddComment(post.id); }}
                                      size="sm"
                                      className="flex-1"
                                    />
                                    <Button variant="ghost" size="icon" onClick={() => handleAddComment(post.id)} className="text-accent hover:bg-accent-soft" aria-label={t('spaces.commentSend')}><Send size={14} aria-hidden="true" /></Button>
                                  </div>
                                ) : post.comments.length === 0 ? (
                                  <p className="text-[11px] text-fg-muted mt-1">{t('spaces.reactRestricted')}</p>
                                ) : null}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </>
              );
            })()}

            {activeTab === "chats" && !spaceContentBlocked && (() => {
              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
              const myRole = myMember?.role ?? "guest";
              const myRoles = memberRoleList(myMember ?? { role: "guest" });
              const canManage = myRole === "founder" || myRole === "admin";
              // 1173b: Privacy-by-Design — Kanal-Filter ohne Founder/Admin-Bypass.
              // Wer keine Rolle in `readRoles` hat, sieht den Kanal nicht (auch
              // nicht der Gründer). Globale + `public`-Kanäle bleiben für alle.
              // 187j: ganze Rollen-Liste (multi-role).
              const channels = (selectedSpace.channels ?? []).filter(ch => canSeeChannel(myRoles, ch));

              // ── Open Channel View (Gruppen-Chat) ──
              if (openChannel) {
                // 187j: Schreibrecht aus JEDER Rolle (multi-role) — spiegelt canWriteChannel.
                const canWrite = canWriteChannel(myRoles, openChannel);
                // 1175c/819: Sender-Keys-Status fuer den Schluessel-Hinweis
                // (NoticeBox unten). Das Schloss selbst sitzt jetzt im Kanal-Kopf
                // (AppHeader). Reaktiv ueber `senderKeysVersion`.
                const e2eReady = !!identity && isChannelEncryptedReady(
                  openChannel.id,
                  identity.deviceId,
                  selectedSpace.members.map(m => m.deviceId),
                );
                // Ist ausser mir ueberhaupt jemand hier? Nur dann sagt der
                // Schluessel-Hinweis unten etwas Wahres: ohne Empfaenger gibt es
                // keinen Austausch, auf den zu warten waere. Dieselbe „andere als
                // ich"-Rechnung wie in `isChannelEncryptedReady`.
                const hasOtherMembers = !!identity
                  && selectedSpace.members.some(m => !memberHasDevice(m, identity.deviceId));
                void senderKeysVersion; // re-evaluiert bei Sender-Key-Aenderungen
                return (
                  <div className="flex flex-col -m-4 h-[calc(100vh-12rem)]">

                    {/* Channel Role Transparency Panel */}
                    <AnimatePresence>
                      {showChannelRoles && selectedSpace && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden border-b border-line shrink-0"
                        >
                          <div className="px-4 py-3 bg-surface space-y-2">
                            <div className="flex items-center gap-2 text-xs font-bold text-fg-muted">
                              <Eye size={12}  aria-hidden="true" />
                              <span>{t('spaces.channelRoleTransparencyTitle')}</span>
                            </div>
                            {/* Read Roles */}
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium text-fg-muted uppercase tracking-wider">{t('spaces.readAccess')}</span>
                              <div className="flex flex-wrap gap-1">
                                {openChannel.readRoles.map(r => {
                                  return (
                                    <Badge key={String(r)} tone={roleBadgeTone(String(r), selectedSpace.customRoles)}>
                                      {String(r)}
                                    </Badge>
                                  );
                                })}
                                {openChannel.readRoles.length === 0 && (
                                  <span className="text-[10px] text-fg-muted italic">{t('spaces.noRolesAssigned')}</span>
                                )}
                              </div>
                            </div>
                            {/* Write Roles */}
                            <div className="space-y-1">
                              <span className="text-[10px] font-medium text-fg-muted uppercase tracking-wider">{t('spaces.writeAccess')}</span>
                              <div className="flex flex-wrap gap-1">
                                {openChannel.writeRoles.map(r => {
                                  return (
                                    <Badge key={String(r)} tone={roleBadgeTone(String(r), selectedSpace.customRoles)}>
                                      {String(r)}
                                    </Badge>
                                  );
                                })}
                                {openChannel.writeRoles.length === 0 && (
                                  <span className="text-[10px] text-fg-muted italic">{t('spaces.noRolesAssigned')}</span>
                                )}
                              </div>
                            </div>
                            {/* Excluded members count */}
                            {(openChannel.excludedMemberIds?.length ?? 0) > 0 && (
                              <div className="text-[10px] text-fg-muted flex items-center gap-1.5 pt-1 border-t border-line">
                                <EyeOff size={10}  aria-hidden="true" />
                                <span>{t('spaces.excludedMembersCount', { count: openChannel.excludedMemberIds!.length })}</span>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {/* Schlüssel-Austausch läuft noch — Hinweis über der
                        Nachrichtenliste statt im Kopf, wo er den schmalen
                        Mittelteil auf dem Handy auf bis zu neun Zeilen trieb.
                        Geht mit `e2eReady` von selbst weg.

                        `hasOtherMembers` ist nicht dasselbe wie `!e2eReady`: der
                        Text spricht von Mitgliedern, die erst mitlesen können,
                        wenn der Austausch fertig ist. Im 1-Mitglied-Haus gibt es
                        die nicht und `isChannelEncryptedReady` kippt nie auf
                        ready (dort ist der Kanal bewusst Plaintext) — der Hinweis
                        stünde also dauerhaft und dauerhaft falsch. Beim Beitritt
                        von einem Nicht-Hauptgerät stimmt er dagegen und darf
                        bleiben: dort gibt es andere, die wirklich nicht mitlesen.
                        Das Schloss im Kopf hängt weiter allein an `e2eReady`. */}
                    {!e2eReady && hasOtherMembers && (
                      <div className="px-4 pt-3 shrink-0">
                        <NoticeBox tone="warning" icon={<Unlock size={14} />}>
                          {t('spaces.channelKeysPendingWarning')}
                        </NoticeBox>
                      </div>
                    )}

                    {/* 1253: Dieses Gerät ist (noch) kein Leaf der MLS-Gruppe —
                        es kann hier nicht mitlesen. Vorher fiel das lautlos aus
                        (die Nachricht wurde verworfen und geloggt); jetzt steht
                        der Grund dort, wo es nicht geht, und bleibt stehen, bis
                        er weg ist (P14). Geht mit dem Welcome von selbst weg. */}
                    {mlsLeafPending && (
                      <div className="px-4 pt-3 shrink-0">
                        <NoticeBox tone="warning" icon={<Unlock size={14} aria-hidden="true" />}>
                          <p role="status">{t('spaces.mlsLeafPendingWarning')}</p>
                        </NoticeBox>
                      </div>
                    )}

                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
                      {/* Voller Speicher — gilt für DIESEN Kanal und bleibt
                          sichtbar, statt als Einblendung vorbeizuziehen
                          (`0 App Modul.md` 0.1.56, „Zustand statt Handlung"). */}
                      {channelStorageTrouble === 'unsaved' ? (
                        <InlineError>{t('chat.storageFullUnsaved')}</InlineError>
                      ) : channelStorageTrouble === 'trimmed' ? (
                        <NoticeBox tone="warning" icon={<Clock size={14} aria-hidden="true" />}>
                          <p role="status">{t('chat.storageFullTrimmed')}</p>
                        </NoticeBox>
                      ) : null}
                      {chatMessages.length === 0 && (
                        <div className="text-center py-10 text-fg-muted">
                          <MessageCircle size={28} className="mx-auto mb-2 opacity-50"  aria-hidden="true" />
                          <p className="text-xs">{t('spaces.noMessagesYet')}</p>
                        </div>
                      )}
                      {chatMessages.map(msg => {
                        const isMe = msg.authorId === identity?.deviceId;
                        const msgType = msg.type ?? "text";
                        // Render @mentions as bold blue + 1172a Custom-Emoji
                        // Shortcodes `:logo:` → Inline-Bild aus customEmojis.
                        // Unbekannte Shortcodes bleiben als Roh-Text stehen.
                        const renderText = (text: string) => {
                          if (!text) return null;
                          const out: React.ReactNode[] = [];
                          const mentionParts = text.split(/(@\S+)/g);
                          mentionParts.forEach((part, mIdx) => {
                            if (part.startsWith("@")) {
                              out.push(<span key={`m${mIdx}`} className="font-bold text-accent">{part}</span>);
                              return;
                            }
                            let lastIdx = 0;
                            const re = new RegExp(EMOJI_RENDER_PATTERN.source, "g");
                            let match: RegExpExecArray | null;
                            while ((match = re.exec(part)) !== null) {
                              const sc = match[1];
                              const emoji = customEmojis.find(e => e.shortcode === sc);
                              if (!emoji) continue;
                              if (match.index > lastIdx) {
                                out.push(<span key={`t${mIdx}-${lastIdx}`}>{part.slice(lastIdx, match.index)}</span>);
                              }
                              out.push(
                                <img
                                  key={`e${mIdx}-${match.index}`}
                                  src={emoji.imageData}
                                  alt={`:${sc}:`}
                                  title={`:${sc}:`}
                                  className="inline-block h-5 w-5 align-text-bottom object-contain"
                                />
                              );
                              lastIdx = match.index + match[0].length;
                            }
                            if (lastIdx < part.length) {
                              out.push(<span key={`t${mIdx}-end`}>{part.slice(lastIdx)}</span>);
                            }
                          });
                          return out;
                        };
                        const isHighlighted = spaceChatHighlightId === msg.id;

                        // 1160b: Container-Diskussions-Pille — Nachrichten aus
                        // einem Mini-Chat (relatedTaskId gesetzt) erscheinen im
                        // Raum-Chat-Verlauf nicht als reguläre Bubble, sondern
                        // als zentrierte Pille. Klick springt in den Alltag-Tab
                        // und hebt den Kommentar dort hervor (gleiches Muster
                        // wie die 1:1-Hauptchat-Pille aus 1155d).
                        if (msg.relatedTaskId) {
                          const authorMember = selectedSpace.members.find(mm => memberHasDevice(mm, msg.authorId));
                          const authorLabel = isMe
                            ? t('day.miniChatYou')
                            : authorMember
                              ? memberDisplayName(authorMember)
                              : msg.authorName;
                          const verb = t('day.taskDiscussionVerb', { title: msg.relatedTaskTitle ?? t('day.miniChatFallbackTitle') });
                          const preview = msg.text.length > 80 ? msg.text.slice(0, 80) + '…' : msg.text;
                          const clickable = !!onOpenTaskDiscussion;
                          return (
                            <div
                              key={msg.id}
                              data-space-chat-msg={msg.id}
                              className={`flex justify-center transition-all ${isHighlighted ? 'ring-2 ring-warning rounded-2xl' : ''}`}
                            >
                              <button
                                type="button"
                                disabled={!clickable}
                                onClick={() => onOpenTaskDiscussion?.(msg.relatedTaskId!, msg.id)}
                                className={`max-w-[85%] flex items-start gap-2 px-3 py-2 rounded-xl border text-start transition-colors ${
                                  isMe
                                    ? 'bg-accent-soft border-accent/30 hover:bg-accent-soft'
                                    : 'bg-surface border-line hover:bg-surface'
                                } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                              >
                                <span className="text-base shrink-0 mt-0.5" aria-hidden="true">📋</span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-[12px] text-fg-muted">
                                    <span className="font-semibold">{authorLabel}</span>
                                    <span className="mx-1 text-fg-muted">·</span>
                                    <span>{verb}</span>
                                  </span>
                                  <span className="block text-[13px] text-fg mt-0.5 line-clamp-2">
                                    {preview}
                                  </span>
                                  <span className="block text-[10px] text-fg-muted mt-0.5">
                                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                </span>
                              </button>
                            </div>
                          );
                        }

                        const canReportMsg = !isMe && openChannel != null;
                        const openReportForMsg = () => {
                          if (!canReportMsg || !openChannel) return;
                          openReportMessage(msg, openChannel.id);
                        };
                        return (
                          <div
                            key={msg.id}
                            data-space-chat-msg={msg.id}
                            onContextMenu={canReportMsg ? (e) => { e.preventDefault(); openReportForMsg(); } : undefined}
                            className={`group flex ${isMe ? "justify-end" : "justify-start"} transition-all ${isHighlighted ? 'ring-2 ring-warning rounded-2xl' : ''}`}
                          >
                            <div className={`max-w-[75%] ${isMe ? "order-2" : ""} relative`}>
                              {!isMe && (
                                <span className="text-[10px] text-fg-muted font-medium ms-1 mb-0.5 block">{(() => { const m = selectedSpace.members.find(mm => memberHasDevice(mm, msg.authorId)); return m ? memberDisplayName(m) : msg.authorName; })()}</span>
                              )}
                              {canReportMsg && (
                                <button
                                  type="button"
                                  onClick={openReportForMsg}
                                  aria-label={t('spaces.reportMessage')}
                                  title={t('spaces.reportMessage')}
                                  className="absolute -top-1 -end-1 z-10 w-6 h-6 rounded-full bg-background/80 border border-line text-fg-muted hover:text-danger hover:border-danger/30 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex items-center justify-center"
                                >
                                  <Flag size={11} aria-hidden="true" />
                                </button>
                              )}
                              <div className={`rounded-2xl overflow-hidden ${
                                isMe ? "bg-accent text-accent-fg rounded-ee-md" : "bg-surface text-fg-muted rounded-es-md"
                              }`}>
                                {/* Text */}
                                {msgType === "text" && (
                                  <div className="px-3 py-2 text-sm leading-relaxed">{renderText(msg.text)}</div>
                                )}
                                {/* Image */}
                                {msgType === "image" && hasMedia(msg) && (
                                  <SpaceImageBubble msg={msg}>
                                    {msg.text && <div className="px-3 py-1.5 text-sm">{renderText(msg.text)}</div>}
                                  </SpaceImageBubble>
                                )}
                                {/* Audio */}
                                {msgType === "audio" && hasMedia(msg) && (
                                  <SpaceAudioBubble
                                    msg={msg}
                                    isMe={isMe}
                                    playing={playingAudio === msg.id}
                                    onToggle={(url) => toggleAudioPlayback(msg.id, url)}
                                  />
                                )}
                                {/* File */}
                                {msgType === "file" && hasMedia(msg) && (
                                  <SpaceFileBubble msg={msg} />
                                )}
                                {/* 870: Große Datei, deren Bytes noch unterwegs
                                    sind. Gilt für Bild wie Datei — bis die
                                    Stücke da sind, gibt es nur die Kopfdaten. */}
                                {isChunkedFileMessage(msg) && !hasMedia(msg) && (
                                  <SpacePendingFileBubble
                                    msg={msg}
                                    channelId={openChannel?.id ?? ""}
                                    progress={fileProgress[msg.id]}
                                    tooBig={fileTooBig[msg.id]}
                                    onLoad={() => {
                                      // Das Ja überlebt den App-Neustart —
                                      // sonst wird beim nächsten Öffnen wieder
                                      // gefragt, als wäre nie etwas geladen.
                                      if (openChannel) rememberFileConsent(openChannel.id, msg.id);
                                      void fileTransportRef.current?.request(msg);
                                    }}
                                  />
                                )}
                              </div>
                              <span className={`text-[10px] text-fg-muted mt-0.5 flex items-center gap-1 ${isMe ? "justify-end me-1" : "ms-1"}`}>
                                <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                                {isUnsignedMessage(msg) && (
                                  <span
                                    title={t('spaces.unsignedMessageHint')}
                                    aria-label={t('spaces.unsignedMessage')}
                                    className="inline-flex items-center gap-0.5 text-fg-muted"
                                  >
                                    <ShieldOff size={10}  aria-hidden="true" />
                                    <span className="italic">{t('spaces.unsignedMessage')}</span>
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Input */}
                    {/* 1197: Die Zeit-Sperre steht an ihrem ORT — statt des
                        Schreibfelds, mit Frist und dem Grund, den das Haus
                        eingetippt hat. Er soll es sehen, ohne erst scheitern zu
                        müssen, und es bleibt stehen, solange die Sperre läuft
                        (P14). Der Grund ist die Entscheidung des Gründers, die er
                        erklärt (P11) — keine Aussage von uns über einen Menschen.
                        Sie steht VOR der Schreibrecht-Prüfung: eine Sperre wiegt
                        schwerer als „hier darf deine Rolle ohnehin nicht". */}
                    {myPostBlock ? (
                      <div className="px-4 py-3 border-t border-line shrink-0">
                        <NoticeBox tone="warning" icon={<Lock size={14} aria-hidden="true" />}>
                          <span className="font-semibold">
                            {t('spaces.postBlockedUntil', { date: formatBlockExpiry(myPostBlock.expires_at) })}
                          </span>
                          {myPostBlock.reason && (
                            <div className="text-fg-muted mt-1">
                              {t('spaces.blockReason')}: {myPostBlock.reason}
                            </div>
                          )}
                        </NoticeBox>
                      </div>
                    ) : canWrite ? (
                      <div className="border-t border-line shrink-0">
                        {/* @Mentions popup */}
                        {showMentions && selectedSpace && (
                          <div className="px-4 py-2 border-b border-line max-h-32 overflow-y-auto">
                            {selectedSpace.members
                              .filter(m => m.displayName.toLowerCase().includes(mentionFilter))
                              .slice(0, 6)
                              .map(m => (
                                <button key={m.deviceId} onClick={() => insertMention(m)}
                                  className="w-full flex items-center gap-2 p-1.5 rounded-lg hover:bg-surface transition-colors text-start">
                                  <div className="w-6 h-6 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                                    {(m.displayName[0] ?? "").toUpperCase()}
                                  </div>
                                  <span className="text-xs font-medium text-fg-muted">{m.displayName}</span>
                                  <span className={`text-[9px] ms-auto ${ROLE_COLORS[m.role]?.text ?? "text-fg-muted"}`}>{t(`spaces.role_${m.role}`)}</span>
                                </button>
                              ))}
                            {selectedSpace.members.filter(m => m.displayName.toLowerCase().includes(mentionFilter)).length === 0 && (
                              <p className="text-[10px] text-fg-muted text-center py-1">{t('spaces.noMentionResults')}</p>
                            )}
                          </div>
                        )}
                        {/* Large file warning */}
                        {showLargeFileWarning && (
                          <div className="px-4 py-3 bg-warning-soft border-b border-warning/30 space-y-2">
                            <p className="text-xs text-warning">{t('spaces.largeFileWarning', { name: showLargeFileWarning.name, size: (showLargeFileWarning.size / (1024 * 1024)).toFixed(0) })}</p>
                            <div className="flex gap-2">
                              <Button variant="soft" tone="warning" size="sm" onClick={confirmLargeFile} className="flex-1 text-xs">{t('spaces.sendAnyway')}</Button>
                              <Button variant="secondary" size="sm" onClick={() => setShowLargeFileWarning(null)} className="flex-1 text-xs">{t('common.cancel')}</Button>
                            </div>
                          </div>
                        )}
                        {/* Upload progress */}
                        {uploadProgress && (
                          <div className="px-4 py-2 border-b border-line">
                            <div className="flex items-center gap-2 mb-1">
                              <Paperclip size={12} className="text-accent shrink-0"  aria-hidden="true" />
                              <span className="text-[11px] text-fg-muted truncate flex-1">{uploadProgress.fileName}</span>
                            </div>
                            {/* Der Balken kommt aus 0.1.41 und rendert den Stand
                                selbst in Worten — vorher stand die Prozentzahl
                                als eigenes Wort daneben und der Balken meldete
                                einer Sprachausgabe gar nichts. */}
                            <ProgressBar
                              value={uploadProgress.percent}
                              label={`${uploadProgress.percent} %`}
                              ariaLabel={t('spaces.uploadProgressAria', { name: uploadProgress.fileName })}
                            />
                          </div>
                        )}
                        {/* Recording indicator */}
                        {isRecording && (
                          <div className="px-4 py-2 flex items-center gap-2 bg-danger-soft border-b border-danger/30">
                            <div className="w-2 h-2 rounded-full bg-danger animate-pulse" />
                            <span className="text-xs text-danger font-medium flex-1">{t('spaces.recording')}</span>
                            <Button variant="soft" tone="danger" size="icon" onClick={stopRecording} aria-label={t('chat.stopRecording')}>
                              <Square size={14} aria-hidden="true" />
                            </Button>
                          </div>
                        )}
                        {/* Aufgabe 1172a: Emoji-Picker oberhalb der Eingabe.
                            „Raum-Emojis"-Sektion mit Klick → Shortcode in
                            Eingabefeld. Leerer Zustand zeigt Hinweis-Text. */}
                        {showEmojiPicker && (
                          <div className="px-4 py-2 border-b border-line max-h-40 overflow-y-auto">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">{t('spaces.customEmoji_pickerHeader')}</span>
                              <Button variant="ghost" size="icon" onClick={() => setShowEmojiPicker(false)} aria-label={t('common.close')}>
                                <X size={12} aria-hidden="true" />
                              </Button>
                            </div>
                            {customEmojis.length === 0 ? (
                              <p className="text-[10px] text-fg-muted text-center py-2">{t('spaces.customEmoji_pickerEmpty')}</p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {customEmojis.map(em => (
                                  <button
                                    key={em.id}
                                    type="button"
                                    onClick={() => {
                                      const insert = `:${em.shortcode}:`;
                                      const sep = chatInput && !chatInput.endsWith(" ") ? " " : "";
                                      setChatInput(chatInput + sep + insert + " ");
                                      setShowEmojiPicker(false);
                                    }}
                                    title={`:${em.shortcode}:`}
                                    className="w-9 h-9 rounded-lg bg-surface hover:bg-surface-2 flex items-center justify-center transition-colors p-1"
                                  >
                                    <img src={em.imageData} alt={em.shortcode} className="w-full h-full object-contain" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        {/* 204d: Fail-closed-Warnung — Senden in MLS-Raum ohne
                            Verschluesselung blockiert. role="alert" + aria-live
                            kuendigt die Warnung dem Screenreader an. */}
                        {sendError && (
                          <div
                            role="alert"
                            aria-live="assertive"
                            className="mx-4 mb-2 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger"
                          >
                            <ShieldAlert size={18} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
                            <span>{sendError}</span>
                          </div>
                        )}
                        {/* Input bar */}
                        {!isRecording && (
                          <div className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <input type="file" ref={fileInputRef} onChange={handleFileSelect} className="hidden" />
                              <Button variant="ghost" size="icon" onClick={() => fileInputRef.current?.click()} aria-label="Datei anhängen">
                                <Paperclip size={18} aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                onClick={() => setShowEmojiPicker(p => !p)}
                                variant={showEmojiPicker ? "soft" : "ghost"}
                                tone="accent"
                                size="icon"
                                aria-label={t('spaces.customEmoji_pickerHeader')}
                              >
                                <Smile size={18} aria-hidden="true" />
                              </Button>
                              <TextField
                                value={chatInput}
                                onChange={handleChatInputChange}
                                ariaLabel={t('spaces.chatInputPlaceholder')}
                                onKeyDown={e => { if (e.key === "Enter" && !showMentions) handleSendMessage(); if (e.key === "Escape") { setShowMentions(false); setShowEmojiPicker(false); } }}
                                placeholder={t('spaces.chatInputPlaceholder')}
                                size="sm"
                                className="flex-1"
                              />
                              {chatInput.trim() ? (
                                <Button size="icon" onClick={handleSendMessage} aria-label={t('spaces.chatSend')}>
                                  <Send size={18} aria-hidden="true" />
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onPointerDown={startRecording}
                                  onPointerUp={stopRecording}
                                  onPointerLeave={() => { if (isRecording) stopRecording(); }}
                                  aria-label="Sprachnachricht aufnehmen"
                                >
                                  <Mic size={18} aria-hidden="true" />
                                </Button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      /* An der Stelle des Schreibfelds steht, WARUM hier nichts
                         zu schreiben ist. Im globalen Kanal ist die Rollen-Regel
                         der Grund — sie ersetzt den allgemeinen Sperr-Text, statt
                         eine zweite Zeile zu kosten. */
                      <div className="px-4 py-3 border-t border-line shrink-0">
                        <div className="flex items-center gap-2 text-fg-muted text-xs justify-center">
                          <Lock size={14}  aria-hidden="true" />
                          <span>{openChannel.isGlobal ? t('spaces.globalChatHint') : t('spaces.readOnlyChat')}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              // ── Open Room View ──
              if (openRoom) {
                // 1173b: `isRoomCreator` steuert nur noch UI-Aktionen
                // (Self-Exclude, Re-Include). Der frühere Sicht-Bypass
                // („Creator sieht alle Raum-Kanäle automatisch") ist raus —
                // jetzt strikt über `canSeeChannel` (readRoles + isGlobal/public).
                const isRoomCreator = !!identity?.deviceId && (openRoom.creatorId === identity.deviceId || openRoom.moderatorId === identity.deviceId);
                const myDeviceId = identity?.deviceId ?? '';
                const roomChannels = (openRoom.channels ?? []).filter(ch => {
                  if (ch.excludedMemberIds?.includes(myDeviceId)) return false;
                  return canSeeChannel(myRoles, ch);
                });
                // 1195c: Drill-down — direkte Kind-Räume des aktuellen Raums.
                // 1195d: Privacy-Maske wird über alle Eltern-Räume geschnitten
                // (canAccessRoom). Creator/Moderator des Raums sehen ihren
                // Raum immer, unabhängig von der Maske.
                const allRooms = selectedSpace.rooms ?? [];
                const visibleChildRooms = getRoomChildren(allRooms, openRoom.id).filter(sr =>
                  // 187j: selectedSpace.members durchreichen → auch Rollen-Sicht (visibleRoles) zählt.
                  canAccessRoom(allRooms, sr, myDeviceId, selectedSpace.members)
                );
                // 1195c: Breadcrumb-Pfad vom Haus zum aktuellen Raum. `getRoomAncestors`
                // liefert direkter-Elter-zuerst, also umdrehen für Haus-zuerst-Anzeige.
                const ancestors = getRoomAncestors(allRooms, openRoom.id).slice().reverse();
                return (
                  <div className="space-y-3 -mt-1">
                    {/* 1195c: Breadcrumb-Navigation */}
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-fg-muted px-1">
                      <button onClick={() => setOpenRoom(null)} className="hover:text-icon-violet transition-colors font-medium">
                        {selectedSpace.name}
                      </button>
                      {ancestors.map(a => {
                        // 6.68: Brotkrumen-Vorfahren nur klickbar, wenn der
                        // Nutzer den Raum auch sehen darf. Creator/Moderator
                        // eines Sub-Raums, die aus einem Eltern-Raum
                        // ausgeschlossen sind, dürfen über die Brotkrumen nicht
                        // in diesen Eltern-Raum springen — sonst Sicht-Lücke
                        // gegen die geschnittene Privacy-Maske (Doku 6.68).
                        const canOpen = canAccessRoom(allRooms, a, myDeviceId, selectedSpace.members);
                        return (
                          <span key={a.id} className="flex items-center gap-1.5">
                            <ChevronRight size={11} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
                            {canOpen ? (
                              <button onClick={() => setOpenRoom(a)} className="hover:text-icon-violet transition-colors">{a.name}</button>
                            ) : (
                              <span className="text-fg-muted">{a.name}</span>
                            )}
                          </span>
                        );
                      })}
                      <ChevronRight size={11} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
                      <span className="text-fg-muted font-medium">{openRoom.name}</span>
                    </div>
                    <div className="flex items-center gap-3 mb-2">
                      <button onClick={() => {
                        // 1195c: Zurück eine Ebene — falls Eltern-Raum existiert,
                        // dorthin springen; sonst zurück zur Wurzel.
                        // 6.68: nächsten ZUGÄNGLICHEN Vorfahren wählen
                        // (getRoomAncestors liefert direkter-Elter-zuerst), damit
                        // der Rück-Knopf keinen Raum öffnet, aus dessen Maske der
                        // Nutzer ausgeschlossen ist; sonst zur Wurzel.
                        const parent = getRoomAncestors(allRooms, openRoom.id)
                          .find(a => canAccessRoom(allRooms, a, myDeviceId, selectedSpace.members)) ?? null;
                        setOpenRoom(parent);
                      }} aria-label={t('common.back')} className="p-1.5 text-fg-muted hover:text-fg rounded-full hover:bg-fg/10 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                        <ArrowLeft className="rtl-mirror" size={18} aria-hidden="true" />
                      </button>
                      <Layers size={16} className="text-icon-violet" aria-hidden="true" />
                      <h3 className="text-sm font-bold">{openRoom.name}</h3>
                      <span className="text-xs text-fg-muted ms-auto">{getRoomEffectiveMembers(allRooms, openRoom.id, selectedSpace.members).length} {t('spaces.members')}</span>
                    </div>
                    {/* 1222d: Sub-Tab-Umschalter „Chats" / „Dateien" — die
                       Haus-Wolke lebt parallel zu den Kanälen, beides im
                       Kontext des geöffneten Raums. */}
                    <Tabs
                      value={roomSubTab}
                      onChange={setRoomSubTab}
                      ariaLabel={t('spaces.roomSubTabAria')}
                      options={[
                        { value: "chats" as const, label: t('spaces.roomSubTabChats') },
                        { value: "files" as const, label: t('spaces.roomSubTabFiles') },
                        { value: "downloads" as const, label: t('spaces.roomSubTabDownloads') },
                      ]}
                      className="mb-1 -mt-1"
                    />
                    {/* 6.94: Download-Bereich des Raums. Wer was darf, holt der
                       Tab selbst aus den vorhandenen Raum-Rechten — hier steht
                       bewusst KEINE zweite Rechte-Ableitung daneben. */}
                    {roomSubTab === "downloads" && identity && (
                      <SpaceDownloadsTab
                        spaceId={selectedSpace.id}
                        roomId={openRoom.id}
                        actorDeviceId={identity.deviceId}
                        spaceMembers={(selectedSpace.members ?? []).map((m) => ({
                          deviceId: m.deviceId,
                          displayName: m.displayName,
                          role: m.role,
                        }))}
                      />
                    )}
                    {roomSubTab === "files" && identity && (() => {
                      // 1222d: Haus-Wolke. Berechtigungen aus der Rollen-Matrix
                      // (Card 6.3). Phase-1-Mapping:
                      //   * founder/admin → lesen + schreiben + alle löschen
                      //   * andere Rollen (member, custom)  → lesen + schreiben
                      //     (eigene Datei löschen via canDeleteEntry)
                      //   * guest → nur lesen
                      const cloudCanRead = myRole !== "guest";
                      const cloudCanWrite = myRole !== "guest";
                      const cloudCanDelete = myRole === "founder" || myRole === "admin";
                      return (
                        <SpaceCloudTab
                          spaceId={selectedSpace.id}
                          spaceName={selectedSpace.name}
                          actorDeviceId={identity.deviceId}
                          signingKey={getSigningKey(identity)}
                          canRead={cloudCanRead}
                          canWrite={cloudCanWrite}
                          canDelete={cloudCanDelete}
                          isFounder={myRole === "founder"}
                          spaceMembers={(selectedSpace.members ?? []).map((m) => ({
                            deviceId: m.deviceId,
                            displayName: m.displayName,
                            role: m.role,
                          }))}
                        />
                      );
                    })()}
                    {roomSubTab === "chats" && roomChannels.length === 0 && !canManage && (
                      <div className="text-center py-8 text-fg-muted">
                        <Lock size={24} className="mx-auto mb-2 opacity-50"  aria-hidden="true" />
                        <p className="text-xs">{t('spaces.noSubroomAccess')}</p>
                      </div>
                    )}
                    {roomSubTab === "chats" && roomChannels.map(ch => (
                      <div key={ch.id} className="flex items-center gap-2">
                        <button
                          onClick={() => handleOpenChannel(ch)}
                          className="flex-1 flex items-center gap-3 p-3 bg-surface rounded-xl border border-line hover:border-line transition-all text-start"
                        >
                          <Hash size={16} className="text-fg-muted shrink-0"  aria-hidden="true" />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium truncate">{ch.name}</div>
                            {ch.lastMessage ? (
                              <div className="text-xs text-fg-muted truncate mt-0.5">{ch.lastMessage}</div>
                            ) : (
                              <div className="flex flex-wrap gap-1 mt-0.5">
                                {ch.readRoles.filter(r => r !== "founder" && r !== "admin").map(r => {
                                  const canWrite = ch.writeRoles.includes(r);
                                  return (
                                    <Badge key={String(r)} tone={roleBadgeTone(String(r), selectedSpace?.customRoles)}>
                                      {String(r)} · {canWrite ? t('spaces.writeShort') : t('spaces.readShort')}
                                    </Badge>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </button>
                        {isRoomCreator && (
                          <button
                            onClick={() => {
                              const excluded = ch.excludedMemberIds ?? [];
                              const isExcluded = excluded.includes(myDeviceId);
                              const updatedChannels = (openRoom.channels ?? []).map(c =>
                                c.id !== ch.id ? c : { ...c, excludedMemberIds: isExcluded ? excluded.filter(id => id !== myDeviceId) : [...excluded, myDeviceId] }
                              );
                              const updatedRooms = (selectedSpace.rooms ?? []).map(sr =>
                                sr.id !== openRoom.id ? sr : { ...sr, channels: updatedChannels }
                              );
                              const updated = { ...selectedSpace, rooms: updatedRooms };
                              updateSpace(updated);
                              setOpenRoom({ ...openRoom, channels: updatedChannels });
                            }} className="p-2 text-fg-muted hover:text-warning rounded-lg hover:bg-warning-soft transition-all shrink-0"
                            title={t('spaces.selfExcludeChannel')}
                          >
                            <EyeOff size={14} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                    {/* Excluded channels — anyone self-excluded can re-include.
                       184b: NICHT auf `isRoomCreator` gestützt — sonst sperrt
                       sich ein per moderatorId zugewiesener Moderator, der die
                       Rolle wieder verliert, dauerhaft selbst aus. Re-Include
                       gilt sobald die eigene deviceId in irgendeinem
                       `excludedMemberIds` des Raums steht. */}
                    {roomSubTab === "chats" && (() => {
                      const excludedChannels = (openRoom.channels ?? []).filter(ch => ch.excludedMemberIds?.includes(myDeviceId));
                      return excludedChannels.length > 0 && (
                        <div className="mt-3 space-y-2">
                          <h4 className="text-[10px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5 px-1">
                            <EyeOff size={10} aria-hidden="true" /> {t('spaces.excludedChannels')}
                          </h4>
                          {excludedChannels.map(ch => (
                            <div key={ch.id} className="flex items-center gap-2">
                              <div className="flex-1 flex items-center gap-3 p-3 bg-surface rounded-xl border border-line opacity-50 text-start">
                                <Hash size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
                                <div className="text-sm font-medium truncate text-fg-muted">{ch.name}</div>
                              </div>
                              <button
                                onClick={() => {
                                  const updatedChannels = (openRoom.channels ?? []).map(c =>
                                    c.id !== ch.id ? c : { ...c, excludedMemberIds: (c.excludedMemberIds ?? []).filter(id => id !== myDeviceId) }
                                  );
                                  const updatedRooms = (selectedSpace.rooms ?? []).map(sr =>
                                    sr.id !== openRoom.id ? sr : { ...sr, channels: updatedChannels }
                                  );
                                  const updated = { ...selectedSpace, rooms: updatedRooms };
                                  updateSpace(updated);
                                  setOpenRoom({ ...openRoom, channels: updatedChannels });
                                }}
                                className="p-2 text-fg-muted hover:text-accent rounded-lg hover:bg-accent-soft transition-all shrink-0"
                                title={t('spaces.reIncludeChannel')}
                              >
                                <Eye size={14} aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                    {/* 1195c: Verschachtelte Kind-Räume + Add-Button */}
                    {visibleChildRooms.length > 0 && (
                      <div className="mt-4 space-y-2">
                        <h4 className="text-[10px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5 px-1">
                          <Layers size={10}  aria-hidden="true" /> {t('spaces.subrooms')}
                        </h4>
                        {visibleChildRooms.map(sr => (
                          <button
                            key={sr.id}
                            onClick={() => setOpenRoom(sr)}
                            className="w-full flex items-center gap-3 p-3 bg-surface rounded-xl border border-icon-violet/30 hover:border-icon-violet/30 transition-all text-start"
                          >
                            <div className="w-10 h-10 rounded-xl bg-icon-violet-soft text-icon-violet flex items-center justify-center shrink-0">
                              <Layers size={18}  aria-hidden="true" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <span className="text-sm font-medium truncate block">{sr.name}</span>
                              <span className="text-xs text-fg-muted">{getRoomEffectiveMembers(allRooms, sr.id, selectedSpace.members).length} {t('spaces.members')}</span>
                            </div>
                            <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                    {canManage && (
                      <AddEntryButton
                        className="mt-2"
                        label={t('spaces.createRoomInParent', { parent: openRoom.name })}
                        onClick={() => {
                          setRoomName("");
                          setRoomMemberIds(new Set());
                          setPendingParentRoomId(openRoom.id);
                          setShowCreateRoom(true);
                        }}
                      />
                    )}
                    {/* 1196e: Sichtbarkeits-Picker für das Organigramm.
                       Sichtbar für Raum-Manager (creator/moderator) oder Haus-Founder/Admin.
                       Schreibt Room.orgVisibility — der Tree-Filter aus 1196b/1196c
                       (buildOrgTree) übernimmt die Auswertung live. */}
                    {(canManage || isRoomCreator) && (() => {
                      // 1210: Legacy-Wert 'all' defensiv auf 'house_members' mappen, damit der Picker auch bei Alt-Räumen einen gültigen Selected-State zeigt.
                      const currentVisibility: OrgVisibility = effectiveOrgVisibility(openRoom.orgVisibility);
                      const options: { id: OrgVisibility; icon: React.ReactNode }[] = [
                        { id: 'house_members', icon: <Home size={14}  aria-hidden="true" /> },
                        { id: 'room_members', icon: <Users size={14}  aria-hidden="true" /> },
                        { id: 'none', icon: <EyeOff size={14}  aria-hidden="true" /> },
                      ];
                      const persistVisibility = (next: OrgVisibility) => {
                        if (next === currentVisibility) return;
                        const updatedRoom = { ...openRoom, orgVisibility: next };
                        const updatedRooms = (selectedSpace.rooms ?? []).map(sr =>
                          sr.id !== openRoom.id ? sr : updatedRoom
                        );
                        const updated = { ...selectedSpace, rooms: updatedRooms };
                        updateSpace(updated);
                        setOpenRoom(updatedRoom);
                      };
                      return (
                        <div className="mt-4 p-3 rounded-2xl border border-line bg-background space-y-2.5">
                          <div className="flex items-center gap-2">
                            <Network size={14} className="text-icon-indigo shrink-0"  aria-hidden="true" />
                            <span className="text-xs font-bold text-fg-muted">{t('spaces.organigram.settingsTitle')}</span>
                          </div>
                          <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.organigram.settingsHint')}</p>
                          <div className="space-y-1.5">
                            {options.map(opt => {
                              const selected = currentVisibility === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  onClick={() => persistVisibility(opt.id)}
                                  className={`w-full flex items-start gap-2.5 p-2.5 rounded-xl border transition-all text-start ${
                                    selected
                                      ? 'border-accent/30 bg-accent-soft text-accent'
                                      : 'border-line bg-surface text-fg-muted hover:border-line'
                                  }`}
                                  title={t(`spaces.organigram.visibilityDesc_${opt.id}`)}
                                >
                                  <span className={`mt-0.5 shrink-0 ${selected ? 'text-accent' : 'text-fg-muted'}`} aria-hidden="true">{opt.icon}</span>
                                  <span className="flex-1 min-w-0">
                                    <span className="block text-xs font-semibold">{t(`spaces.organigram.visibility_${opt.id}`)}</span>
                                    <span className={`block text-[10px] mt-0.5 leading-snug ${selected ? 'text-accent' : 'text-fg-muted'}`}>{t(`spaces.organigram.visibilityDesc_${opt.id}`)}</span>
                                  </span>
                                  {selected && <Check size={14} className="text-accent shrink-0 mt-0.5"  aria-hidden="true" />}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                    {canManage && (
                      <Button variant="soft" tone="danger" size="sm" block onClick={() => requestDeleteRoom(openRoom.id)} className="text-xs mt-2">
                        <Trash2 size={14}  aria-hidden="true" /> {t('spaces.deleteSubroom')}
                      </Button>
                    )}
                  </div>
                );
              }

              // ── Channel List View ──
              return (
                <>
                  {/* Channel list */}
                  {channels.length === 0 && (
                    <div className="text-center py-12 text-fg-muted">
                      <Hash size={32} className="mx-auto mb-2 opacity-50"  aria-hidden="true" />
                      <p className="text-sm">{t('spaces.noChatsYet')}</p>
                    </div>
                  )}

                  {channels.map(ch => (
                    <button
                      key={ch.id}
                      onClick={() => handleOpenChannel(ch)}
                      className="w-full flex items-center gap-3 p-3 bg-surface rounded-xl border border-line hover:border-line transition-all text-start"
                    >
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${ch.isGlobal ? "bg-warning-soft text-warning" : "bg-accent-soft text-accent"}`}>
                        {ch.isGlobal ? <Megaphone size={18} /> : <Hash size={18}  aria-hidden="true" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium truncate">{ch.name}</span>
                          {ch.isGlobal && <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-warning-soft text-warning font-bold shrink-0">GLOBAL</span>}
                        </div>
                        {ch.lastMessage ? (
                          <div className="text-xs text-fg-muted truncate mt-0.5">{ch.lastMessage}</div>
                        ) : (
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {ch.readRoles.filter(r => r !== "founder" && r !== "admin").map(r => {
                              const canWrite = ch.writeRoles.includes(r);
                              return (
                                <Badge key={String(r)} tone={roleBadgeTone(String(r), selectedSpace?.customRoles)}>
                                  {String(r)} · {canWrite ? t('spaces.writeShort') : t('spaces.readShort')}
                                </Badge>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      {ch.lastMessageTime && (
                        <span className="text-[10px] text-fg-muted shrink-0">
                          {new Date(ch.lastMessageTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      )}
                      {ch.unreadCount > 0 ? (
                        <span className="w-5 h-5 rounded-full bg-accent text-accent-fg text-[10px] font-bold flex items-center justify-center shrink-0">
                          {ch.unreadCount > 9 ? "9+" : ch.unreadCount}
                        </span>
                      ) : channelHasUnseen(ch) ? (
                        /* 873u: Neues da, Anzahl (noch) unbekannt → Punkt statt Zahl. */
                        <span
                          className="w-2.5 h-2.5 rounded-full bg-accent shrink-0"
                          role="img"
                          aria-label={t('spaces.unseenDotLabel')}
                        />
                      ) : null}
                    </button>
                  ))}

                  {/* Unterräume — 1195c: nur Wurzel-Räume (parentRoomId == null);
                     verschachtelte Räume sind über Drill-down im openRoom-View
                     erreichbar. „+ Raum"-Button ist der einzige Wurzel-Eintritt
                     zur zentralen CreateRoomSheet. */}
                  {(() => {
                    const myDeviceId = identity?.deviceId ?? '';
                    const allRooms = selectedSpace.rooms ?? [];
                    // 1195d: Privacy-Maske + Creator/Moderator-Bypass über
                    // canAccessRoom. Auf der Wurzel-Ebene gibt es keine
                    // Eltern-Maske, deshalb ist die Schnittmenge identisch
                    // mit `memberIds` selbst — der Helper hält den Aufrufer
                    // aber konsistent mit der Drill-down-Sicht.
                    const visibleRootRooms = getRoomChildren(allRooms, null).filter(sr =>
                      // 187j: selectedSpace.members → auch Rollen-Sicht (visibleRoles) zählt.
                      canAccessRoom(allRooms, sr, myDeviceId, selectedSpace.members)
                    );
                    const showSection = visibleRootRooms.length > 0 || canManage;
                    return showSection && (
                      <div className="mt-4 space-y-2">
                        <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5 px-1">
                          <Layers size={12}  aria-hidden="true" /> {t('spaces.subrooms')}
                        </h3>
                        {visibleRootRooms.map(sr => (
                          <button
                            key={sr.id}
                            onClick={() => setOpenRoom(sr)}
                            className="w-full flex items-center gap-3 p-3 bg-surface rounded-xl border border-icon-violet/30 hover:border-icon-violet/30 transition-all text-start"
                          >
                            <div className="w-10 h-10 rounded-xl bg-icon-violet-soft text-icon-violet flex items-center justify-center shrink-0">
                              <Layers size={18}  aria-hidden="true" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <span className="text-sm font-medium truncate block">{sr.name}</span>
                              <span className="text-xs text-fg-muted">{getRoomEffectiveMembers(allRooms, sr.id, selectedSpace.members).length} {t('spaces.members')}</span>
                            </div>
                            <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
                          </button>
                        ))}
                        {canManage && (
                          <AddEntryButton
                            label={t('spaces.createRoomInHouse')}
                            onClick={() => {
                              setRoomName("");
                              setRoomMemberIds(new Set());
                              setPendingParentRoomId(null);
                              setShowCreateRoom(true);
                            }}
                          />
                        )}
                      </div>
                    );
                  })()}
                </>
              );
            })()}

            {/* ── TASKS TAB (1158b) ── */}
            {activeTab === "tasks" && !spaceContentBlocked && (() => {
              if (!identity) return null;
              const canCreate = createAllowed(selectedSpace.id, identity.deviceId);
              // Aufgabe 1177: `members` trägt jetzt auch die Rolle, damit der
              // Vorlagen-Editor (1177) Default-Assignee-Rolle anzeigen und
              // beim Anwenden Mitglieder per Rolle vorauswählen kann.
              const taskMembers = selectedSpace.members.map(m => ({
                deviceId: m.deviceId,
                displayName: memberDisplayName(m),
                role: m.role,
              }));
              const customRoleNames = (selectedSpace.customRoles ?? []).map(cr => cr.name);
              // 1171a: Vorraum-Sicht — Gäste sehen nur public Tasks.
              const myRoleForTasks = selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId))?.role ?? "guest";
              return (
                <RoomTaskManagerSection
                  spaceId={selectedSpace.id}
                  myDeviceId={identity.deviceId}
                  members={taskMembers}
                  customRoleNames={customRoleNames}
                  canCreate={canCreate}
                  viewerRole={myRoleForTasks}
                />
              );
            })()}

            {/* ── EVENTS TAB (1159b) ── */}
            {activeTab === "events" && !spaceContentBlocked && (() => {
              if (!identity) return null;
              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity.deviceId));
              const myRole = myMember?.role ?? "guest";
              const myRoles = memberRoleList(myMember ?? { role: "guest" });
              // 187j: createEvents aus JEDER Rolle (multi-role).
              const canCreateEvents = memberGrantsPerm(myMember, selectedSpace.customRoles, "createEvents");
              // 1171a: Vorraum-Filter — Gäste sehen nur `public: true` Events.
              const eventPosts = (selectedSpace.posts ?? []).filter(p =>
                p.badge === "event" && p.eventDate && canSeeContent(myRoles, p)
              );
              return (
                <SpaceEventManagerSection
                  events={eventPosts}
                  canCreate={canCreateEvents}
                  canManageEvent={canManageSpaceEvent}
                  onAddEvent={(input) => handleAddSpaceEvent(input, myRole)}
                  onUpdateEvent={handleUpdateSpaceEvent}
                  onDeleteEvent={handleDeleteSpaceEvent}
                />
              );
            })()}

            {activeTab === "members" && !spaceContentBlocked && (() => {
              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
              const myRole = myMember?.role;
              const canManage = myRole === "founder" || myRole === "admin";
              // 181b: removeMembers-Recht wird echt durchgesetzt — Custom-Rolle
              // mit diesem Recht darf entfernen, neben Founder/Admin.
              // 187j: removeMembers aus JEDER Rolle (multi-role).
              const canRemoveMembers = memberGrantsPerm(myMember, selectedSpace.customRoles, "removeMembers");

              // Mitglieder mit joinedAt Fallback + aufgelöstem Anzeigenamen.
              // Support #89: Der Name wird EINMAL pro Mitglied aufgelöst, nicht im
              // Sortier-Vergleich — `memberDisplayName` schlägt bei namenlosen
              // Mitgliedern in Kontakten/Profilen/Chats nach, und ein Vergleicher
              // ruft es sonst O(n log n)-mal auf.
              const membersWithDate = selectedSpace.members.map(m => ({
                ...m,
                joinedAt: m.joinedAt ?? selectedSpace.createdAt,
                resolvedName: memberDisplayName(m),
              }));

              // Sortierung — alphabetisch oder nach Beitritts-Reihenfolge (1159a)
              const sortedMembers = [...membersWithDate].sort((a, b) => {
                const cmp = memberSort === "name"
                  ? a.resolvedName.localeCompare(b.resolvedName)
                  : new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
                return memberSortAsc ? cmp : -cmp;
              });

              // 1171a: Pending-Sektion oben — Gäste warten auf Rollen-Zuweisung,
              // sortiert nach joinedAt absteigend (neueste zuerst).
              const pendingMembers = [...membersWithDate]
                .filter(m => m.role === "guest")
                .sort((a, b) => new Date(b.joinedAt).getTime() - new Date(a.joinedAt).getTime());
              const regularMembers = sortedMembers.filter(m => m.role !== "guest");

              const formatJoinDate = (iso: string) => {
                const d = new Date(iso);
                return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
              };

              const allCustomRoles = selectedSpace.customRoles ?? [];
              // kidMarkBump bewusst referenziert, damit der Re-Render nach Toggle greift
              void kidMarkBump;

              const defaultChannel = selectedSpace.channels.find(c => c.isGlobal) ?? selectedSpace.channels[0];

              const renderMember = (member: typeof membersWithDate[0]) => {
                const isMe = member.deviceId === identity?.deviceId;
                const name = member.resolvedName;
                const isKidMarked = !isMe && isProtectedChildInRoom(selectedSpace.id, member.deviceId, member.is_child);
                const guardianEntry = isKidMarked ? getVerwalterForKindInRoom(selectedSpace.id, member.deviceId) : null;
                const guardianMember = guardianEntry
                  ? selectedSpace.members.find(m => m.deviceId === guardianEntry.parentId)
                  : null;
                const guardianName = guardianMember
                  ? memberDisplayName(guardianMember)
                  : (guardianEntry?.parentName ?? null);
                const canRemove = canRemoveMembers && !isMe && member.role !== "founder";

                const preview = (
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-sm font-bold shrink-0">
                      {(name[0] ?? "?").toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      {/* Support #89 wollte hier eine zweite Zeile mit der
                          BESCHRIFTETEN Kennung, damit zwei namenlose Mitglieder
                          unterscheidbar bleiben. Sie trug die Geräte-ID — und die
                          steht seit 1101a nirgends mehr in der Oberfläche. Was an
                          ihre Stelle tritt, ist die AL-ID, und die steht hier
                          schon oben: `memberNameInfo` nimmt sie als letzte lesbare
                          Stufe vor dem Platzhalter, genau wie im Kanal-Chat und in
                          jeder anderen Liste. Eine zweite Zeile hätte darum nichts
                          mehr zu zeigen — sie ist ersatzlos weg statt tot
                          stehenzubleiben. Bleibt der Platzhalter (Bestands-
                          Mitglied ohne Namen, das sein Haus seit dem Umbau nicht
                          geöffnet und darum noch keine AL-ID in den Roster gestellt
                          hat), gibt es nichts Anzeigbares — die Geräte-ID ist auch
                          dann keine Option. */}
                      <div className="text-sm font-medium truncate">{name}{isMe && <span className="text-[10px] text-fg-muted ms-1">({t('spaces.you')})</span>}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isKidMarked && (
                        <span className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-icon-pink-soft text-icon-pink" title={t('spaces.kidProtect.badgeHint')}>
                          <Shield size={10}  aria-hidden="true" /> {t('spaces.kidProtect.badge')}
                        </span>
                      )}
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${ROLE_COLORS[member.role]?.bg ?? "bg-surface-2"} ${ROLE_COLORS[member.role]?.text ?? "text-fg-muted"}`}>
                        {t(`spaces.role_${member.role}`, member.role)}
                      </span>
                    </div>
                  </div>
                );

                const expanded = (
                  <>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-fg-muted">{t('spaces.joinedAt')}</span>
                      <span className="text-fg-muted">{formatJoinDate(member.joinedAt)}</span>
                    </div>

                    {/* 903: Lebenszeichen. Steht bei jedem Mitglied, nicht nur
                        beim Gründer — die Mitglieder-Liste selbst sieht ohnehin
                        nur, wer im Haus ist. */}
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-fg-muted">{t('spaces.lastSeen')}</span>
                      <span className="text-fg-muted">{formatLastSeen(member)}</span>
                    </div>

                    {canManage && !isMe && member.role !== "founder" && (
                      <div className="space-y-1.5">
                        <p className="text-xs text-fg-muted font-medium" id={`assign-role-${member.deviceId}`}>{t('spaces.assignRole')}</p>
                        {/* Auswahl-FELD, keine Pillen: eingebaute UND eigene Rollen
                            stehen hier zusammen, und die eigenen wachsen mit dem
                            Haus — die Breite ist damit nie garantiert (0.1.15).
                            Der Farbpunkt ist Zierrat, tragend ist der Name. */}
                        <SelectField
                          value={member.role}
                          onChange={next => handleChangeRole(member.deviceId, next as SpaceRole)}
                          options={[
                            ...ROLE_ORDER.filter(r => r !== "founder").map(r => ({
                              value: r as string,
                              label: t(`spaces.role_${r}`),
                              icon: <span className={`w-3 h-3 rounded-full shrink-0 ${roleDotClass(roleBadgeTone(r, selectedSpace.customRoles))}`} aria-hidden="true" />,
                            })),
                            ...allCustomRoles.map(cr => ({
                              value: cr.name,
                              label: cr.name,
                              icon: <span className={`w-3 h-3 rounded-full shrink-0 ${roleDotClass(roleBadgeTone(cr.name, selectedSpace.customRoles))}`} aria-hidden="true" />,
                            })),
                          ]}
                          ariaLabelledBy={`assign-role-${member.deviceId}`}
                          size="sm"
                        />
                      </div>
                    )}

                    {canManage && !isMe && (() => {
                      // 220b: Server-Flag (4.11) kann der Eltern-Toggle nicht
                      // entfernen — der schreibt nur localStorage. Bei
                      // member.is_child === true Toggle deaktiviert + AN zeigen
                      // und Hinweis einblenden, statt eine wirkungslose
                      // Erfolgs-Meldung zu erzeugen.
                      const isServerChild = member.is_child === true;
                      return (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Shield size={12} className="text-icon-pink shrink-0"  aria-hidden="true" />
                              <span className="text-xs text-fg-muted truncate">{t('spaces.markAsKid')}</span>
                            </div>
                            <Toggle
                              checked={isKidMarked}
                              tone="pink"
                              disabled={isServerChild}
                              aria-label={t('spaces.markAsKid')}
                              onChange={() => {
                                if (!identity) return;
                                if (isKidMarked) {
                                  // Kein Toast: der Schalter kippt sichtbar um.
                                  unregisterKindInRoom(selectedSpace.id, member.deviceId);
                                } else {
                                  registerKindInRoom(selectedSpace.id, {
                                    childId: member.deviceId,
                                    parentId: identity.deviceId,
                                    parentName: identity.displayName,
                                    childName: name,
                                    registeredAt: Date.now(),
                                  });
                                }
                                setKidMarkBump(b => b + 1);
                              }}
                            />
                          </div>
                          {isServerChild && (
                            <p className="text-[10px] text-fg-muted leading-relaxed">
                              {t('spaces.kidServerLocked', { name })}
                            </p>
                          )}
                        </>
                      );
                    })()}

                    {/* 1172c: Eltern-Sicht — Bilanz pro Kind in der Mitglieder-Ansicht. */}
                    {canManage && isKidMarked && (() => {
                      const balance = getRewardBalance(selectedSpace.id, member.deviceId);
                      if (!balance) return null;
                      return (
                        <div className="bg-warning-soft border border-warning/30 rounded-lg p-2.5">
                          <div className="flex items-center gap-1.5 mb-2">
                            <span aria-hidden="true">⭐</span>
                            <span className="text-[11px] font-semibold text-warning">{t('spaces.rewards.parentTitle', { name })}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 text-center">
                            <div className="bg-background rounded px-1 py-1">
                              <div className="text-sm font-bold text-warning" aria-hidden="true">⭐ {balance.stars}</div>
                              <div className="text-[9px] text-fg-muted uppercase">{t('spaces.rewards.stars')}</div>
                            </div>
                            <div className="bg-background rounded px-1 py-1">
                              <div className="text-sm font-bold text-warning">{balance.points}</div>
                              <div className="text-[9px] text-fg-muted uppercase">{t('spaces.rewards.points')}</div>
                            </div>
                            <div className="bg-background rounded px-1 py-1">
                              <div className="text-sm font-bold text-warning" aria-hidden="true">🔥 {balance.streak}</div>
                              <div className="text-[9px] text-fg-muted uppercase">{t('spaces.rewards.streak')}</div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {!canManage && isKidMarked && (
                      <div className="space-y-2 bg-icon-pink-soft border border-icon-pink/30 rounded-lg p-3">
                        <p className="text-xs text-icon-pink leading-relaxed">
                          {t('spaces.kidProtect.body', { name })}
                        </p>
                        {defaultChannel && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setActiveTab("chats");
                              handleOpenChannel(defaultChannel);
                            }}
                            block
                            className="text-xs font-bold"
                          >
                            <MessageCircle size={12}  aria-hidden="true" />
                            {t('spaces.kidProtect.openChannel', { channel: defaultChannel.name })}
                          </Button>
                        )}
                        {guardianName && (
                          <div className="text-center text-[10px] text-icon-pink px-2 py-1">
                            {t('spaces.kidProtect.guardianHint', { name: guardianName })}
                          </div>
                        )}
                        {!guardianName && (
                          <div className="text-center text-[10px] text-fg-muted px-2 py-1">
                            {t('spaces.kidProtect.guardianUnknown')}
                          </div>
                        )}
                      </div>
                    )}

                    {!isMe && !isKidMarked && (() => {
                      const contacts = loadContacts();
                      const isContact = contacts.some(c => c.deviceId === member.deviceId);
                      return isContact ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            removeContact(member.deviceId);
                            // Kein Toast: der Knopf wird zu „Einfügen" — dafür muss
                            // die Zeile aber neu gezeichnet werden, sonst bliebe die
                            // eigene Handlung ohne jede Antwort.
                            setMemberActionError(null);
                            setKidMarkBump(b => b + 1);
                          }}
                          block
                          variant="soft"
                          tone="danger"
                          className="text-xs"
                        >
                          <Trash2 size={12}  aria-hidden="true" />
                          {t('spaces.removeContact')}
                        </Button>
                      ) : (
                        /* 343b „Einfügen": ein Mitglied, mit dem man nicht verbunden
                           ist, direkt als Kontakt anfragen (Kontakt-Anfrage-System
                           343a). Der Empfänger entscheidet Ja/Nein/Blockieren. */
                        <>
                        <Button
                          size="sm"
                          disabled={contactRequested.has(member.deviceId)}
                          onClick={async () => {
                            if (!identity) return;
                            setMemberActionError(null);
                            const result = await sendContactRequest(identity, member.deviceId);
                            // 454cz: neutrale Bestätigung der eigenen Aktion — ein
                            // requests_disabled (Gegenseite nimmt keine Anfragen) sieht
                            // aus wie ein normaler Versand, kein Leak (Stealth 454az/454bd).
                            const sent = result.ok || result.reason === 'requests_disabled';
                            if (sent) {
                              // Der Knopf selbst sagt es ab jetzt („Anfrage
                              // gesendet") und bleibt so — vorher trug ein Toast
                              // die Bestätigung sechs Sekunden lang, und danach
                              // stand da wieder „Einfügen", als wäre nichts
                              // geschehen.
                              setContactRequested(prev => new Set([...prev, member.deviceId]));
                            } else {
                              setMemberActionError({ deviceId: member.deviceId, text: t('spaces.insertContactFailed', { name }) });
                            }
                          }}
                          block
                          aria-describedby={memberActionError?.deviceId === member.deviceId ? `mitglied-absage-${member.deviceId}` : undefined}
                          className="bg-accent-soft hover:bg-accent-soft text-accent border border-accent/30 text-xs font-medium"
                        >
                          {contactRequested.has(member.deviceId)
                            ? <Check size={12} aria-hidden="true" />
                            : <UserPlus size={12} aria-hidden="true" />}
                          {contactRequested.has(member.deviceId)
                            ? t('contactRequest.sentToast')
                            : t('spaces.insertContact')}
                        </Button>
                        {memberActionError?.deviceId === member.deviceId && (
                          <InlineError id={`mitglied-absage-${member.deviceId}`}>{memberActionError.text}</InlineError>
                        )}
                        </>
                      );
                    })()}

                    {/* 1171b: Mitglied melden — gleiche Mechanik wie Nachricht melden. */}
                    {!isMe && (
                      <Button variant="soft" tone="warning" size="sm" block onClick={() => openReportMember(member.deviceId)} className="text-xs">
                        <Flag size={12}  aria-hidden="true" />
                        {t('spaces.reportMember')}
                      </Button>
                    )}
                  </>
                );

                return (
                  <EntityManagerRow
                    key={member.deviceId}
                    entryId={`haus-mitglied:${selectedSpace.id}:${member.deviceId}`}
                    preview={preview}
                    expandedContent={expanded}
                    onDelete={canRemove ? () => handleRemoveMember(member.deviceId) : undefined}
                  />
                );
              };

              // Anfragen für diesen Space filtern
              const spaceJoinRequests = joinRequests.filter(r => r.space_id === selectedSpace.id);
              // 1220 (Schritt K): Seit die Antwort beim Haus liegen bleibt, bis der
              // Antragsteller sie abholt, stehen hier zwei Sorten Einträge. Die
              // Zahl oben zählt weiter NUR die offenen — sie ist das Signal „hier
              // wartet eine Entscheidung auf dich". Eine schon beantwortete Zeile
              // mitzuzählen machte daraus eine Aufforderung zu Arbeit, die längst
              // getan ist; genau das wollte Aras nicht („oft muss es nicht sein").
              const openJoinRequests = spaceJoinRequests.filter(r => r.status !== 'answered');

              return (
                <div>
                  {/* Beitrittsanfragen — nur Gründer/Admin */}
                  {canManage && spaceJoinRequests.length > 0 && (
                    <div className="space-y-2 mb-3">
                      <h3 className="text-xs font-bold text-warning uppercase tracking-wider px-1 flex items-center gap-1.5">
                        <UserPlus size={12}  aria-hidden="true" /> Beitrittsanfragen ({openJoinRequests.length})
                      </h3>
                      {spaceJoinRequests.map(req => {
                        // Support #89: Auch die Anfrage kann namenlos hereinkommen
                        // (`user_name` leer oder selbst nur die Geräte-ID, weil
                        // `identity.displayName` bei namenloser Konto-Erstellung darauf
                        // zurückfällt). Statt der rohen ID im Namens-Feld dieselbe
                        // Kaskade wie überall: eigener Name → Kontakte/Profil/Chat →
                        // AL-ID → Platzhalter. Die ID steht ohnehin beschriftet darunter.
                        const reqOwnName = req.user_name?.trim();
                        const reqNameIsOwn = !!reqOwnName && !isDeviceId(reqOwnName);
                        const reqName = reqNameIsOwn ? reqOwnName : resolveSenderDisplayName(req.user_id);
                        // 1220 (Schritt K): Entschieden, aber noch nicht abgeholt.
                        // Der Eintrag verschwand früher im Moment des Antwortens —
                        // der Gründer erfuhr nie, ob seine Zusage je angekommen ist.
                        // Jetzt bleibt er stehen, bis das Gerät des Antragstellers
                        // die Antwort abgeholt hat, und verschwindet dann von selbst.
                        //
                        // Reine Auskunft, keine Aufforderung (Aras: „Solange das da
                        // steht, versucht Gründer den Nutzer zu informieren, oft muss
                        // es nicht sein"): kein Erinnern-Knopf, kein Nachfassen, und
                        // vor allem NICHT das Warn-Amber der offenen Anfrage — die
                        // Farbe ruft nach Handlung, und hier ist nichts mehr zu tun.
                        const reqAnswered = req.status === 'answered';
                        return (
                        <div
                          key={req.id}
                          className={reqAnswered
                            ? "bg-surface-2 border border-line rounded-xl p-3"
                            : "bg-warning-soft border border-warning/30 rounded-xl p-3"}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold ${reqAnswered ? "bg-icon-amber-soft text-icon-amber" : "bg-icon-amber-solid text-white"}`}>
                                {(reqName[0] ?? "?").toUpperCase()}
                              </div>
                              <div>
                                <div className="text-sm font-medium flex items-center gap-1.5">
                                  {reqName}
                                  {/* Aufgabe 415: voller Name als solcher kennzeichnen. „selbst
                                      angegeben" ist heute der einzige Prüfgrad; ein späteres
                                      EUDI-„geprüft" dockt über req.name_verification an.
                                      Support #89: nur wenn oben WIRKLICH der von der Anfrage
                                      mitgebrachte Name steht — auf einen lokal aufgelösten Namen
                                      oder den Platzhalter passt „selbst angegeben" nicht. */}
                                  {req.name_kind === 'fullName' && reqNameIsOwn && (
                                    <span className="text-[9px] font-bold text-accent px-1.5 py-0.5 bg-accent-soft rounded uppercase tracking-wide">
                                      {req.name_verification === 'eudi' ? t('spaces.joinNameBadgeVerified') : t('spaces.joinNameBadgeSelf')}
                                    </span>
                                  )}
                                </div>
                                {/* 1101a: Kennung = AL-ID des Anfragenden (kommt
                                    im verschlüsselten Blob der Anfrage mit), nie
                                    die Geräte-ID. Fehlt sie, entfällt die Zeile. */}
                                {req.al_id && (
                                  <div className="text-[11px] text-fg-muted font-mono">{t('spaces.memberIdLabel')}: {req.al_id}</div>
                                )}
                              </div>
                            </div>
                            {/* 1220 (Schritt K): Ist entschieden, stehen hier keine
                                Knöpfe mehr — es gibt nichts zu entscheiden. Statt
                                ihrer die ruhige Auskunft, was aus der Antwort
                                geworden ist. `Badge` im neutralen Ton (0.1er
                                Baustein, kein Eigenbau), damit nichts nach
                                Handlung ruft. */}
                            {reqAnswered ? (
                              <Badge tone="neutral">
                                {req.response_action === 'reject'
                                  ? t('spaces.joinReqAnsweredRejected')
                                  : t('spaces.joinReqAnsweredApproved')}
                              </Badge>
                            ) : (
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="icon"
                                onClick={async () => {
                                  if (!identity) return;
                                  const ok = await respondJoinRequest({
                                    user_id: req.user_id,
                                    space_id: req.space_id,
                                    gruender_id: identity.deviceId,
                                    action: 'approve',
                                    space_name: selectedSpace.name,
                                    space_template: selectedSpace.template,
                                    space_description: selectedSpace.description || undefined,
                                    gruender_name: identity.displayName,
                                  }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                                  if (ok) {
                                    // Mitglied hinzufügen. `updatedAt` = LWW-Anker
                                    // des Roster-Merges; ein evtl. alter Entfernungs-
                                    // Tombstone wird abgeräumt (Re-Join überstimmt).
                                    const joinStamp = new Date().toISOString();
                                    const newMember = {
                                      deviceId: req.user_id,
                                      // Support #89: NIE die Geräte-ID als Name in den
                                      // Roster schreiben — sie reiste von hier per Sync
                                      // an alle Mitglieder weiter und stand dort dauerhaft
                                      // im Namens-Feld. Bringt die Anfrage keinen echten
                                      // Namen mit, bleibt das Feld leer; die Anzeige löst
                                      // ihn dann lokal auf (memberNameInfo) und ein später
                                      // ankommendes Profil füllt ihn nach.
                                      displayName: reqNameIsOwn ? reqOwnName : "",
                                      role: "guest" as SpaceRole,
                                      joinedAt: joinStamp,
                                      updatedAt: joinStamp,
                                      // 1101a: Die Kennung, die der Anfragende in
                                      // seinem verschlüsselten Blob mitgeschickt
                                      // hat, direkt in den Roster — so trägt das
                                      // neue Mitglied seine AL-ID ab dem ersten
                                      // Sync, ohne dass jemand den Server fragen
                                      // muss. Es stellt sie beim ersten Öffnen des
                                      // Hauses ohnehin selbst richtig
                                      // (`publishSpaceAlId`); das hier spart die
                                      // Lücke bis dahin.
                                      ...(req.al_id ? { alId: req.al_id, alIdAt: joinStamp } : {}),
                                    };
                                    const updatedSpace = {
                                      ...selectedSpace,
                                      members: [...selectedSpace.members, newMember],
                                      removedMembers: clearRemovedMember(selectedSpace.removedMembers, req.user_id),
                                    };
                                    updateSpace(updatedSpace);
                                    // 1246: Ist der Aufgenommene schon ein Kontakt,
                                    // dessen AL-ID hier noch fehlt, trägt sie sich
                                    // aus seinem Beitritts-Blob nach. Das ist der
                                    // einzige Weg, auf dem eine Roster-Kennung
                                    // entsteht, ohne dass ein Roster ankommt — ohne
                                    // diese Zeile fände sie erst der Start-Durchlauf.
                                    adoptRosterAlIdsIntoContacts([newMember]);
                                    // 1220 (Schritt K): nicht mehr aus der Liste
                                    // werfen — der Eintrag bleibt stehen und sagt,
                                    // dass die Zusage noch nicht abgeholt ist. Der
                                    // Server hält die Zeile ohnehin bis zur
                                    // Quittung; ein lokales Entfernen wäre nur bis
                                    // zum nächsten Laden wahr.
                                    setJoinRequests(prev => prev.map(r =>
                                      r.id === req.id ? { ...r, status: 'answered', response_action: 'approve' as const } : r));
                                    // Vollständigen Space-Sync an neues Mitglied senden
                                    void sendSpaceSyncTo(req.user_id, updatedSpace);
                                    // 873i: Das neue Mitglied wecken („du bist drin")
                                    // und die übrigen Moderatoren („neues Mitglied") —
                                    // vorher erfuhr das beides niemand bei geschlossener App.
                                    // memberGrantsPerm deckt Gründer + Admin von sich
                                    // aus ab und zusätzlich eigene Rollen mit dem
                                    // Mitglieder-Recht — `isHighRole` allein wäre nur
                                    // „admin" und würde den Gründer übergehen.
                                    wakeSpaceMembers(identity, updatedSpace, {
                                      important: [
                                        req.user_id,
                                        ...updatedSpace.members
                                          .filter(m => m.deviceId !== req.user_id
                                            && memberGrantsPerm(m, updatedSpace.customRoles, 'inviteMembers'))
                                          .map(m => m.deviceId),
                                      ],
                                    });
                                    // 418n: geltende raum-weite Ordner-Schlüssel an den Neuen
                                    // nachreichen (Klein-Raum-Pendant zum MLS-Welcome) — sonst
                                    // bleiben bereits abgelegte verschlüsselte Dateien/Namen für
                                    // ihn unlesbar, bis der Gründer erneut freigibt.
                                    redistributeFolderKeysToMember({
                                      spaceId: req.space_id,
                                      newMemberDeviceId: req.user_id,
                                      founderDeviceId: identity.deviceId,
                                    }).catch(() => {});
                                  }
                                }}
                                aria-label={t('common.accept')}
                              >
                                <Check size={14} aria-hidden="true" />
                              </Button>
                              <Button
                                size="icon"
                                onClick={async () => {
                                  if (!identity) return;
                                  const ok = await respondJoinRequest({
                                    user_id: req.user_id,
                                    space_id: req.space_id,
                                    gruender_id: identity.deviceId,
                                    action: 'reject',
                                    space_name: selectedSpace.name,
                                  }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                                  if (ok) {
                                    // 1220 (Schritt K): wie beim Zustimmen — der
                                    // Eintrag bleibt, bis die Ablehnung abgeholt ist.
                                    setJoinRequests(prev => prev.map(r =>
                                      r.id === req.id ? { ...r, status: 'answered', response_action: 'reject' as const } : r));
                                  }
                                }}
                                variant="soft"
                                tone="danger"
                                aria-label={t('common.reject')}
                              >
                                <X size={14} aria-hidden="true" />
                              </Button>
                            </div>
                            )}
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Sortier-Leiste — Name oder Beitrittsdatum. Auswahl-Pillen (0.1.15)
                      statt der von Hand gebauten Reihe: die trug den Aktiv-Zustand in
                      eigenen Klassen nach, hatte keine Auswahl-Rollen für die
                      Sprachausgabe und war mit `py-1.5` unter dem Tap-Ziel von 44 px.

                      Feld und Richtung sind jetzt getrennt. Vorher war die aktive
                      Pille doppelt belegt: nochmal tippen drehte die Reihenfolge um —
                      das kann eine Auswahl-Pille nicht und soll sie auch nicht können
                      (sie wählt einen Wert, sie schaltet nichts um). Die Richtung ist
                      darum ein eigener benannter Knopf; seine Beschriftung wechselt
                      und sagt, was ein Druck bewirkt (Muster wie der Augen-Schalter
                      am Passwort-Feld, 0.1.37) — der gedrehte Pfeil allein trüge die
                      Bedeutung sonst nur farbig/räumlich. */}
                  <div className="flex items-center gap-2 mb-3 mt-1">
                    <ChoicePills<"name" | "date">
                      ariaLabel={t('spaces.sortMenu')}
                      value={memberSort}
                      onChange={(s) => { setMemberSort(s); setMemberSortAsc(true); }}
                      options={[
                        { value: "name", label: t('spaces.sortByName') },
                        { value: "date", label: t('spaces.sortByDate') },
                      ]}
                      className="flex-1 min-w-0"
                    />
                    <Button
                      variant="secondary"
                      size="icon"
                      onClick={() => setMemberSortAsc(p => !p)}
                      aria-label={memberSortAsc ? t('spaces.sortDescending') : t('spaces.sortAscending')}
                      className="shrink-0"
                    >
                      <ChevronDown
                        size={16}
                        className={`transition-transform ${memberSortAsc ? "rotate-180" : ""}`}
                        aria-hidden="true"
                      />
                    </Button>
                  </div>

                  {/* 1171a: Pending-Sektion — Gäste warten auf Rollen-Zuweisung */}
                  {pendingMembers.length > 0 && (
                    <div className="mb-3 rounded-2xl border border-warning/30 bg-warning-soft px-3 py-1">
                      <CollapsibleSection
                        variant="inline"
                        title={`${t('spaces.pendingMembersSection')} (${pendingMembers.length})`}
                        leading={<UserPlus size={12} className="text-warning" aria-hidden="true" />}
                        titleClassName="text-xs font-bold text-warning uppercase tracking-wider truncate"
                        isOpen={pendingMembersOpen}
                        onToggle={() => setPendingMembersOpen(o => !o)}
                      >
                        <div className="pb-2 space-y-2">
                          {pendingMembers.map(renderMember)}
                        </div>
                      </CollapsibleSection>
                    </div>
                  )}

                  {/* Mitgliederliste — EntityManagerRow pro Mitglied (1159a) */}
                  <div className="space-y-2">
                    {regularMembers.map(renderMember)}
                  </div>

                  {/* 903: Inaktive aufräumen. Nur wer entfernen ODER Rollen
                      ändern darf — das Blatt gibt kein Recht, das die
                      Einzel-Werkzeuge daneben nicht auch geben. */}
                  {(canRemoveMembers || canManage) && (
                    <Button
                      variant="secondary"
                      block
                      className="mt-3 text-sm"
                      onClick={() => { setCleanupDecisions({}); setCleanupResult(null); setCleanupOpen(true); }}
                    >
                      <UserMinus size={14} aria-hidden="true" />
                      {t('spaces.cleanupInactive')}
                    </Button>
                  )}

                  {/* + Mitglied einladen — nur für Gründer/Admin */}
                  {canManage && (
                    <AddEntryButton
                      className="mt-3"
                      label={t('spaces.inviteMember')}
                      onClick={handleOpenInvite}
                    />
                  )}
                </div>
              );
            })()}

            {activeTab === "myRooms" && !spaceContentBlocked && (
              <MyRoomsTab
                selectedSpace={selectedSpace}
                myDeviceId={identity?.deviceId ?? ''}
                setActiveTab={setActiveTab}
                setOpenRoom={setOpenRoom}
              />
            )}

            {/* ── 1196c + 1196d: ORGANIGRAMM TAB — rekursive Tree-View + Drag-and-Drop ── */}
            {activeTab === "organigram" && !spaceContentBlocked && (() => {
              const orgRooms = selectedSpace.rooms ?? [];
              const viewerDeviceId = identity?.deviceId ?? '';
              const myRoleHere = selectedSpace.members.find(m => memberHasDevice(m, viewerDeviceId))?.role ?? "guest";
              const canEditOrg = myRoleHere === "founder" || myRoleHere === "admin";
              const tree = buildOrgTree(orgRooms, {
                viewerDeviceId,
                spaceMembers: selectedSpace.members,
                founderId: selectedSpace.founderId,
              });

              const toggleNode = (roomId: string) => {
                setOrganigramCollapsed(prev => {
                  const next = new Set(prev);
                  if (next.has(roomId)) next.delete(roomId);
                  else next.add(roomId);
                  return next;
                });
              };

              const visibilityBadgeClass = (v: OrgVisibility): string => {
                switch (v) {
                  case 'house_members': return 'bg-accent-soft text-accent';
                  case 'room_members': return 'bg-warning-soft text-warning';
                  case 'none': return 'bg-icon-pink-soft text-icon-pink';
                }
              };

              // 1196d: Im Edit-Mode sind Räume Drop-Ziele für Mitglieder, Mitglieder-Chips
              // sind Drop-Ziele für Rollen. `disabled` greift, wenn entweder Edit-Mode aus
              // ist oder der aktuell gezogene Typ nicht zum Drop-Ziel passt.
              const editActive = canEditOrg && organigramEditMode;
              const roomDropDisabled = !editActive || organigramActiveDragType !== 'member';
              const memberDropDisabled = !editActive || organigramActiveDragType !== 'role';

              // Pro Raum-Knoten: rekursive Card mit Indent nach `depth`.
              // Klick auf den Header klappt Kinder + Details auf/zu (gemeinsamer Schalter).
              // Mitglieder-Liste + Rollen werden nur gerendert, wenn der Viewer
              // den Raum betreten darf (`node.showMembers` aus buildOrgTree).
              const renderNode = (node: OrgTreeNode<Room>): React.ReactNode => {
                const isCollapsed = organigramCollapsed.has(node.room.id);
                const hasChildren = node.children.length > 0;
                const indentPx = Math.min(node.depth, 6) * 16;
                const effectiveMembers = node.showMembers
                  ? getRoomEffectiveMembers(orgRooms, node.room.id, selectedSpace.members)
                  : [];
                const memberCount = effectiveMembers.length;
                const distinctRoles = Array.from(new Set(effectiveMembers.map(m => m.role)));

                return (
                  <div key={node.room.id} className="space-y-1">
                    <div style={{ marginInlineStart: indentPx }}>
                      <OrgDroppable
                        id={`room:${node.room.id}`}
                        disabled={roomDropDisabled}
                        className="bg-surface rounded-lg border border-line hover:border-icon-indigo/30"
                        activeClassName="ring-2 ring-accent border-accent/30 bg-accent-soft"
                      >
                        <button
                          onClick={() => toggleNode(node.room.id)}
                          className="w-full flex items-center gap-2 px-3 py-2 text-start"
                          aria-expanded={!isCollapsed}
                        >
                          <span className="w-4 shrink-0 text-fg-muted">
                            {hasChildren ? (isCollapsed ? <ChevronRight className="rtl-mirror" size={14}  aria-hidden="true" /> : <ChevronDown size={14}  aria-hidden="true" />) : <span className="block w-3.5" />}
                          </span>
                          <div className="w-7 h-7 rounded-md bg-icon-indigo-solid text-white flex items-center justify-center shrink-0">
                            <Layers size={14} className="text-fg"  aria-hidden="true" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold truncate">{node.room.name}</div>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${visibilityBadgeClass(node.visibility)}`}>
                                {t(`spaces.organigram.visibility_${node.visibility}`)}
                              </span>
                              {node.showMembers && (
                                <span className="flex items-center gap-1 text-[11px] text-fg-muted">
                                  <Users size={11}  aria-hidden="true" /> {t('spaces.organigram.memberCount', { count: memberCount })}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                        {!isCollapsed && (
                          <div className="border-t border-line px-3 py-2 space-y-2">
                            {/* 526b: Tastatur-Alternative zum „Mitglied auf Raum ziehen". */}
                            {editActive && (
                              <AddEntryButton
                                size="sm"
                                icon={UserPlus}
                                label={t('spaces.organigram.editMode.assignMemberButton')}
                                ariaLabel={t('spaces.organigram.editMode.assignMemberAriaRoom', { room: node.room.name })}
                                onClick={() => setOrgAddMemberRoomId(node.room.id)}
                              />
                            )}
                            {!node.showMembers && (
                              <p className="text-[11px] text-fg-muted italic">{t('spaces.organigram.membersHidden')}</p>
                            )}
                            {node.showMembers && memberCount > 0 && (
                              <>
                                <div>
                                  <p className="text-[10px] font-semibold text-fg-muted uppercase tracking-wider mb-1">{t('spaces.organigram.membersHeading')}</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {effectiveMembers.map(m => {
                                      const isMe = m.deviceId === viewerDeviceId;
                                      const name = memberDisplayName(m);
                                      const memberChip = (
                                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-background text-[11px] text-fg-muted border border-line">
                                          <span className="w-4 h-4 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-[9px] font-bold">
                                            {(name[0] ?? '?').toUpperCase()}
                                          </span>
                                          <span className="truncate max-w-[120px]">{name}{isMe && <span className="text-fg-muted ms-1">({t('spaces.you')})</span>}</span>
                                        </span>
                                      );
                                      return (
                                        <div key={m.deviceId} className="inline-flex items-center gap-1">
                                          <OrgDroppable
                                            id={`member:${m.deviceId}@${node.room.id}`}
                                            disabled={memberDropDisabled}
                                            className="rounded-md"
                                            activeClassName="ring-2 ring-warning"
                                          >
                                            {memberChip}
                                          </OrgDroppable>
                                          {/* 526b: Tastatur-Alternative zum „Rolle auf Mitglied ziehen". */}
                                          {editActive && (
                                            <button
                                              type="button"
                                              onClick={() => setOrgChangeRoleMember({ deviceId: m.deviceId, name })}
                                              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-md text-fg-muted hover:text-accent hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent transition-colors"
                                              aria-label={t('spaces.organigram.editMode.changeRoleAriaButton', { name })}
                                            >
                                              <Edit2 size={14} aria-hidden="true" />
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                                {distinctRoles.length > 0 && (
                                  <div>
                                    <p className="text-[10px] font-semibold text-fg-muted uppercase tracking-wider mb-1">{t('spaces.organigram.rolesHeading')}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {distinctRoles.map(r => {
                                        return (
                                          <Badge key={r} tone={roleBadgeTone(r, selectedSpace.customRoles)}>
                                            {t(`spaces.role_${r}`, r)}
                                          </Badge>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </OrgDroppable>
                    </div>
                    {!isCollapsed && hasChildren && (
                      <div className="space-y-1">
                        {node.children.map(renderNode)}
                      </div>
                    )}
                  </div>
                );
              };

              const treeBody = tree.length === 0 ? (
                <div className="text-center py-12 text-fg-muted">
                  <Network size={32} className="mx-auto mb-2 opacity-50"  aria-hidden="true" />
                  <p className="text-sm">{t('spaces.organigram.empty')}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Wurzel-Knoten = Haus selbst. Sub-Knoten sind die für mich sichtbaren Top-Level-Räume. */}
                  <div className="bg-surface rounded-xl border border-icon-indigo/30 px-3 py-3 flex items-center gap-3">
                    {/* Voll-deckende Palette-Kachel (0.1.42) statt roher Verlaufs-Klassen;
                        die Aufschrift darauf ist weiß, das ist die dokumentierte Paarung
                        (0.1.2) — `text-fg` wäre im Hell-Theme dunkel auf sattem Ton.
                        Hat das Haus eine eigene Schriftfarbe gewählt, gilt seine. */}
                    <div className={`w-10 h-10 rounded-xl ${PALETTE_SOLID_CLASS[toPaletteTone(selectedSpace.color)]} flex items-center justify-center shrink-0`}>
                      <Home size={18} className={spaceTextClass(loadSpaceTextColor(selectedSpace.id)) ?? "text-white"}  aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[10px] font-semibold text-fg-muted uppercase tracking-wider">{t('spaces.organigram.houseRoot')}</div>
                      <div className="text-sm font-bold truncate">{selectedSpace.name}</div>
                      <div className="flex items-center gap-1 text-[11px] text-fg-muted mt-0.5">
                        <Users size={11}  aria-hidden="true" /> {t('spaces.organigram.memberCount', { count: selectedSpace.members.length })}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1">
                    {tree.map(renderNode)}
                  </div>
                </div>
              );

              // 1196d: Edit-Mode-Toggle (Stift) + Rollen-/Mitglieder-Palette für Gründer/Admin.
              // Reguläre Mitglieder sehen den Toggle nicht und die Zieh-Fläche greift einfach nichts.
              const editToggle = canEditOrg ? (
                <div className="flex items-center justify-end mb-2">
                  {/* Ein Umschalter, kein Auswahl-Feld: `aria-pressed` sagt der
                      Sprachausgabe, ob der Bearbeiten-Modus gerade an ist —
                      die Beschriftung wechselt ohnehin mit. */}
                  <Button
                    variant={organigramEditMode ? 'soft' : 'secondary'}
                    size="sm"
                    aria-pressed={organigramEditMode}
                    onClick={() => setOrganigramEditMode(prev => !prev)}
                    className="text-xs"
                  >
                    {organigramEditMode ? <Check size={12} aria-hidden="true" /> : <Edit2 size={12} aria-hidden="true" />}
                    <span>{t(organigramEditMode ? 'spaces.organigram.editMode.disable' : 'spaces.organigram.editMode.enable')}</span>
                  </Button>
                </div>
              ) : null;

              const palettes = editActive ? (() => {
                // Rollen: Built-in (admin, guest) + Custom-Rollen. „founder" bleibt draußen —
                // Founder-Rolle wird über expliziten Hand-Over geändert, nicht per Drag.
                const draggableRoleNames: string[] = [
                  "admin",
                  "guest",
                  ...((selectedSpace.customRoles ?? []).map(cr => cr.name)),
                ];
                return (
                  <div className="mb-3 p-3 rounded-lg bg-icon-indigo-soft border border-icon-indigo/30 space-y-3">
                    <p className="text-[11px] text-icon-indigo leading-snug">{t('spaces.organigram.editMode.hint')}</p>
                    {organigramError && <InlineError>{organigramError}</InlineError>}
                    <div>
                      <p className="text-[10px] font-semibold text-fg-muted uppercase tracking-wider mb-1.5">{t('spaces.organigram.editMode.rolesPaletteHeading')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {draggableRoleNames.map(r => {
                          return (
                            <OrgDraggable key={r} id={`palette-role:${r}`}>
                              <Badge tone={roleBadgeTone(r, selectedSpace.customRoles)} className="select-none">
                                {t(`spaces.role_${r}`, r)}
                              </Badge>
                            </OrgDraggable>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold text-fg-muted uppercase tracking-wider mb-1.5">{t('spaces.organigram.editMode.membersPaletteHeading')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedSpace.members.map(m => {
                          const name = memberDisplayName(m);
                          return (
                            <OrgDraggable key={m.deviceId} id={`palette-member:${m.deviceId}`}>
                              <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-background text-[11px] text-fg-muted border border-line select-none">
                                <span className="w-4 h-4 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-[9px] font-bold">
                                  {(name[0] ?? '?').toUpperCase()}
                                </span>
                                <span className="truncate max-w-[100px]">{name}</span>
                              </span>
                            </OrgDraggable>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })() : null;

              return (
                <div>
                  {editToggle}
                  <DragArea
                    activation={organigramActivation}
                    touchActivation={organigramTouchActivation}
                    collision="center"
                    onDragStart={handleOrgDragStart}
                    onDragEnd={handleOrgDragEnd}
                    onDragCancel={() => { setOrganigramActiveDragType(null); setOrganigramActiveDragLabel(""); }}
                  >
                    {palettes}
                    {treeBody}
                    <DragPreview>
                      {organigramActiveDragType && (
                        <span className="inline-block text-[11px] font-bold px-2 py-1 rounded-md bg-icon-indigo-solid text-white shadow-lg">
                          {organigramActiveDragLabel}
                        </span>
                      )}
                    </DragPreview>
                  </DragArea>
                </div>
              );
            })()}

            {/* 1097: In einem toten Haus gibt es nichts mehr einzustellen —
                weder Rollen noch Kanäle noch Erbfolge. Der einzige Knopf, der
                noch Sinn ergibt (aus meiner Liste nehmen), steht in der
                Todes-Anzeige oben. */}
            {activeTab === "settings" && !spaceDead && (() => {
              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
              const myRole = myMember?.role ?? "guest";
              // 187j: alle Custom-Rollen des Mitglieds (multi-role).
              const myRoles = memberRoleList(myMember ?? { role: "guest" });
              const myCustomRoleObjs = (selectedSpace.customRoles ?? []).filter(cr => myRoles.includes(cr.name));
              const canManageSettings = memberGrantsPerm(myMember, selectedSpace.customRoles, "viewSettings");
              // 225e: Schreibrecht auf die Rollen-Verwaltung — eigenes, vom Gründer
              // bewusst vergebenes Recht. Founder/Admin haben es immer (Bypass).
              // Ohne dieses Recht ist die „Rollen & Rechte"-Sektion höchstens lesbar.
              const canManageRoles = memberGrantsPerm(myMember, selectedSpace.customRoles, "manageRoles");
              // For custom roles: check if a specific section is visible
              const canSeeSection = (sectionId: string) => {
                if (myRole === "founder" || myRole === "admin") return true;
                // 181b: dedizierte Rechte schalten ihre Sektion frei, auch ohne
                // viewSettings — macht inviteMembers/manageChats echt wirksam.
                // 187j: jede Rolle des Mitglieds zählt; sichtbare Sektionen werden
                // über alle viewSettings-Rollen vereinigt.
                if (sectionId === "invite" && myCustomRoleObjs.some(cr => cr.permissions.inviteMembers)) return true;
                if (sectionId === "chats" && myCustomRoleObjs.some(cr => cr.permissions.manageChats)) return true;
                // 225e: manageRoles schaltet die Rollen-Sektion frei (analog 181b),
                // sonst wäre das Schreibrecht ohne zusätzliche Sicht-Freigabe wirkungslos.
                if (sectionId === "roles" && myCustomRoleObjs.some(cr => cr.permissions.manageRoles)) return true;
                const visibleSections = new Set<string>();
                for (const cr of myCustomRoleObjs) {
                  if (cr.permissions.viewSettings) for (const s of (cr.permissions.visibleSettingsSections ?? [])) visibleSections.add(s);
                }
                return visibleSections.has(sectionId);
              };

              // Auto-Save Wrapper für Einstellungen
              const saveSettings = (updated: Space) => {
                updateSpace(updated);
              };

              // 925: Auto-Save für Änderungen an der RECHTE-MATRIX (Rolle anlegen,
              // umbenennen, Rechte ändern, löschen). Der Nachweis muss MIT der
              // Änderung reisen — ohne ihn behalten alle anderen Geräte ihre alte
              // Matrix. `allowTouch`, weil es eine bewusste Bedien-Aktion ist
              // (einmaliger Beglaubigungs-Touch auf Fingerabdruck-Konten).
              // Scheitert das Unterschreiben (kein Konto-Zertifikat, keine
              // Berechtigung), wird trotzdem lokal gespeichert — wie beim
              // Rollen-Grant (863): die Änderung gilt hier, propagiert aber erst,
              // wenn das Gründer-Gerät sie nachbeglaubigt (`maintainRoleMatrix`).
              const saveRoleSettings = (updated: Space) => {
                void signSpaceRoleMatrix(updated, { allowTouch: true })
                  .then(grant => saveSettings(grant ? { ...updated, roleMatrix: grant } : updated))
                  .catch(() => saveSettings(updated));
              };

              // SettingsSection (stabil definiert ausserhalb) mit settingsOpen + toggleSection

              return (
                <div className="space-y-4">

                  {/* ━━ Gruppe 1: Allgemein ━━
                      221b Befund 2: Gruppe nur rendern, wenn mindestens eine
                      Sektion (appearance/displayname/tags) sichtbar ist —
                      sonst leere beschriftete Box für eingeschränkte Rollen. */}
                  {(canSeeSection("appearance") || canSeeSection("visibility") || canSeeSection("tags")) && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupGeneral')}</p>
                    <div className="rounded-2xl overflow-hidden border border-line divide-y divide-line">
                  <SettingsSection id="appearance" icon={<Edit2 size={16} aria-hidden="true" />} title={t('spaces.appearance')} visible={canSeeSection("appearance")} isOpen={settingsOpen["appearance"] ?? false} onToggle={() => toggleSection("appearance")}>
                    {(() => {
                      const app = loadAppearance(selectedSpace.id);
                      return (
                        <>
                          <div className="flex gap-3">
                            <div className="shrink-0 space-y-1.5">
                              <label className="text-[10px] text-fg-muted px-0.5">{t('spaces.icon')}</label>
                              <button onClick={() => setShowIconPicker(!showIconPicker)}
                                aria-label="Symbol wählen"
                                className="w-16 h-16 rounded-xl border-2 border-line hover:border-line flex items-center justify-center transition-all overflow-hidden bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                                {app.icon?.type === "image" ? <img src={app.icon.value} className="w-full h-full object-cover" /> :
                                 app.icon?.type === "emoji" ? <span className="text-2xl">{app.icon.value}</span> :
                                 <span className="text-xl font-bold text-fg">{(selectedSpace.name[0] ?? "").toUpperCase()}</span>}
                              </button>
                            </div>
                            <div className="flex-1 space-y-1.5">
                              <label className="text-[10px] text-fg-muted px-0.5">{t('spaces.banner')}</label>
                              <button onClick={() => setShowBannerPicker(!showBannerPicker)}
                                aria-label="Banner bearbeiten"
                                /* Vorschau der Banner-Farbe — voll-deckender Palette-Ton (0.1.42).
                                   Als roher Verlauf zeigte ausgerechnet diese Fläche nichts an,
                                   sobald die Farbe einmal gewählt war: dann steht ein Ton-Name im
                                   Feld, und `bg-gradient-to-br blue` gibt es als Klasse nicht. */
                                className={`w-full h-16 rounded-xl border-2 border-line hover:border-line overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${PALETTE_SOLID_CLASS[toPaletteTone(selectedSpace.color)]}`}>
                                <div className="w-full h-full flex items-center justify-center text-fg-muted hover:text-fg transition-colors">
                                  <Edit2 size={16} aria-hidden="true" />
                                </div>
                              </button>
                            </div>
                          </div>
                          <input type="file" ref={iconFileRef} className="hidden" accept="image/*" onChange={async e => {
                            const file = e.target.files?.[0]; if (!file) return; e.target.value = "";
                            // 194b: Bild verkleinern, Verarbeitungs- und Speicher-Fehler dem Nutzer zeigen.
                            setAppearanceError(null);
                            const dataUrl = await resizeIconImage(file);
                            if (!dataUrl) { setAppearanceError(t('spaces.iconProcessFailed')); return; }
                            if (!saveAppearance(selectedSpace.id, { ...app, icon: { type: "image", value: dataUrl } })) {
                              setAppearanceError(t('spaces.iconQuotaFull')); return;
                            }
                            // 814: Bytes verschlüsselt in den Objekt-Speicher, DANN den
                            // Sync anstoßen — so trägt er die frische Ref. Lokal ist das
                            // Icon schon sichtbar (saveAppearance oben). Scheitert der
                            // Upload, bleibt der Sync-Stand unverändert (Meldung; der
                            // Gründer-Nachzügler-Lauf beim nächsten Öffnen versucht neu).
                            setShowIconPicker(false);
                            try {
                              await uploadSpaceIcon(selectedSpace.id, dataUrl, identity?.deviceId ?? '');
                              saveSettings({ ...selectedSpace });
                            } catch {
                              setAppearanceError(t('spaces.iconUploadFailed'));
                            }
                          }} />
                          <AnimatePresence>
                            {showIconPicker && (
                              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                                <div className="bg-surface border border-line rounded-xl p-3 space-y-2">
                                  {/* Symbol-Auswahl (0.1.47), wie beim Anlegen —
                                      das Feld bleibt nach der Wahl offen, sonst
                                      bräche die Pfeiltasten-Bedienung ab. */}
                                  <IconPicker
                                    options={emojiIconOptions}
                                    value={app.icon?.type === "emoji" ? app.icon.value : ""}
                                    onChange={em => {
                                      saveAppearance(selectedSpace.id, { ...app, icon: { type: "emoji", value: em } });
                                      // 814: Wechsel auf Emoji-Icon — das Bild im Objekt-
                                      // Speicher wird nicht mehr referenziert, Ref + Bytes
                                      // best-effort wegräumen.
                                      dropSpaceIconRef(selectedSpace.id, identity?.deviceId ?? '');
                                      saveSettings({ ...selectedSpace });
                                    }}
                                    ariaLabel={t('spaces.iconAria')}
                                  />
                                  <button onClick={() => iconFileRef.current?.click()} className="w-full py-2 text-xs text-fg-muted hover:text-fg bg-surface rounded-lg transition-colors">
                                    {t('spaces.uploadIcon')}
                                  </button>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                          <AnimatePresence>
                            {showBannerPicker && (
                              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                                {/* Bleibt nach der Wahl offen, wie beim Anlegen und
                                    wie die Symbol-Reihe darüber (0.1.42). */}
                                <div className="bg-surface border border-line rounded-xl p-3">
                                  <ColorPicker
                                    value={toPaletteTone(selectedSpace.color)}
                                    onChange={tone => {
                                      saveAppearance(selectedSpace.id, { ...app, banner: { type: "color", value: tone } });
                                      saveSettings({ ...selectedSpace, color: tone });
                                    }}
                                    ariaLabel={t('spaces.bannerColorAria')}
                                  />
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                          {/* Schriftfarbe auf der Haus-Farbe (0.1.42). Sitzt bei
                              der Banner-Farbe, weil beides zusammen EINE Wahl ist:
                              wer die Fläche setzt, setzt auch die Aufschrift. Wir
                              bessern nichts nach — das Haus entscheidet selbst.
                              „Standard" ist ein eigener Zustand und nicht „hell":
                              die fünf Flächen tragen ohne Wahl nicht dasselbe (Kachel
                              und Kopf die Text-Rolle, die kleinen Kacheln Weiß), ein
                              Vorgabewert würde also Bestand umfärben. */}
                          <div className="space-y-1.5 pt-1">
                            {/* Kein `<label>`: die Auswahl-Reihe ist eine
                                `radiogroup` und trägt ihren Namen selbst
                                (`ariaLabel`) — ein Label ohne zugehöriges
                                Bedienelement wäre für die Sprachausgabe nur
                                loser Text. */}
                            <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.textColor')}</p>
                            <ChoicePills<SpaceTextColor | "default">
                              options={[
                                { value: "default", label: t('spaces.textColorDefault') },
                                { value: "light", label: t('spaces.textColorLight') },
                                { value: "dark", label: t('spaces.textColorDark') },
                              ]}
                              value={app.textColor ?? "default"}
                              onChange={choice => {
                                const { textColor: _drop, ...rest } = app;
                                saveAppearance(
                                  selectedSpace.id,
                                  choice === "default" ? rest : { ...rest, textColor: choice },
                                );
                                // Version-Bump, damit die Wahl zu den anderen
                                // Mitgliedern reist — wie bei der Banner-Farbe.
                                saveSettings({ ...selectedSpace });
                              }}
                              ariaLabel={t('spaces.textColorAria')}
                            />
                            <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.textColorHint')}</p>
                          </div>
                          {/* Haus-Look (0 App Modul.md 0.1.54, 6.86): Hintergrund
                              + Akzentfarbe für die App der MITGLIEDER, solange sie
                              im Haus sind. Genau diese zwei Hebel — Schrift,
                              Rundung, Dichte und Hell/Dunkel bleiben beim Nutzer.
                              Ein Schalter davor statt „Standard" in jeder Reihe:
                              ein Haus hat einen Look oder keinen, und beim
                              Hintergrund stünde „Standard" sonst neben „Neutral"
                              und meinte etwas anderes. Der Gründer sieht die
                              Wirkung sofort — er sitzt beim Einstellen selbst im
                              Haus. */}
                          <div className="space-y-1.5 pt-1">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-fg">{t('spaces.look')}</p>
                                <p className="text-[10px] text-fg-muted">{t('spaces.lookDesc')}</p>
                              </div>
                              <Toggle
                                checked={!!app.look}
                                onChange={next => {
                                  const { look: _drop, ...rest } = app;
                                  saveAppearance(
                                    selectedSpace.id,
                                    next
                                      // Beim Einschalten steht der Akzent auf der
                                      // Haus-Farbe — eine Wahl, die das Haus schon
                                      // getroffen hat — und der Hintergrund neutral.
                                      ? { ...rest, look: { accent: toPaletteTone(selectedSpace.color), background: "neutral" } }
                                      : rest,
                                  );
                                  saveSettings({ ...selectedSpace });
                                }}
                                aria-label={t('spaces.look')}
                              />
                            </div>
                            {app.look && (() => {
                              const look = app.look;
                              return (
                              <div className="space-y-2 pt-1">
                                {/* Kein `<label>` an der Farb-Reihe: sie ist eine
                                    `radiogroup` und trägt ihren Namen selbst. */}
                                <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.lookAccent')}</p>
                                <ColorPicker
                                  value={look.accent}
                                  onChange={tone => {
                                    saveAppearance(selectedSpace.id, { ...app, look: { ...look, accent: tone } });
                                    saveSettings({ ...selectedSpace });
                                  }}
                                  ariaLabel={t('spaces.lookAccentAria')}
                                />
                                <label htmlFor="space-look-bg" className="block text-[10px] text-fg-muted px-0.5">{t('spaces.lookBackground')}</label>
                                <SelectField<TintChoice>
                                  id="space-look-bg"
                                  value={look.background}
                                  options={TINT_CHOICES.map(tint => ({ value: tint, label: t(`settings.${TINT_KEY[tint]}`) }))}
                                  onChange={tint => {
                                    saveAppearance(selectedSpace.id, { ...app, look: { ...look, background: tint } });
                                    saveSettings({ ...selectedSpace });
                                  }}
                                  size="sm"
                                />
                                <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.lookHint')}</p>
                              </div>
                              );
                            })()}
                          </div>
                          {appearanceError && (
                            <p role="alert" className="text-xs text-danger">{appearanceError}</p>
                          )}
                          {/* Beschreibung */}
                          <TextField
                            form="multiline"
                            value={settingsDescription}
                            onChange={setSettingsDescription}
                            onBlur={() => {
                              const val = settingsDescription.trim();
                              if (val !== selectedSpace.description) saveSettings({ ...selectedSpace, description: val });
                            }}
                            label={t('spaces.descriptionLabel')}
                            placeholder={t('spaces.descPlaceholder')}
                            rows={3}
                            size="sm"
                          />
                        </>
                      );
                    })()}
                  </SettingsSection>

                  {/* ── Tags ── */}
                  <SettingsSection id="tags" icon={<Tag size={16} aria-hidden="true" />} title={t('spaces.tags')} visible={canSeeSection("tags")} isOpen={settingsOpen["tags"] ?? false} onToggle={() => toggleSection("tags")}>
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5 items-center">
                        {(selectedSpace.tags ?? []).map(tag => (
                          <span key={tag} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-accent-soft text-accent ring-1 ring-accent/50">
                            {tag}
                            <button onClick={() => saveSettings({ ...selectedSpace, tags: (selectedSpace.tags ?? []).filter(t => t !== tag) })}
                              className="hover:text-fg transition-colors"><X size={11}  aria-hidden="true" /></button>
                          </span>
                        ))}
                        <Button onClick={() => setShowSettingsTagPicker(p => !p)}
                          variant="secondary"
                          size="sm"
                          aria-expanded={showSettingsTagPicker}
                          className="text-[11px] font-medium">
                          <Plus size={11}  aria-hidden="true" /> Tag
                        </Button>
                      </div>
                      <AnimatePresence>
                        {showSettingsTagPicker && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                            <div className="bg-surface border border-line rounded-xl p-3 space-y-2">
                              <div className="flex flex-wrap gap-1.5">
                                {SPACE_TAGS.map(tag => {
                                  const active = (selectedSpace.tags ?? []).includes(tag);
                                  return (
                                    <button key={tag}
                                      onClick={() => {
                                        const current = selectedSpace.tags ?? [];
                                        const next = active ? current.filter(t => t !== tag) : [...current, tag];
                                        saveSettings({ ...selectedSpace, tags: next });
                                      }}
                                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                                        active ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-surface-2 text-fg-muted hover:bg-surface-2"
                                      }`}>
                                      {tag}
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="flex items-center gap-2">
                                <TextField
                                  value={settingsCustomTag}
                                  onChange={setSettingsCustomTag}
                                  ariaLabel={t('spaces.customTag')}
                                  onKeyDown={e => {
                                    if (e.key === "Enter" && settingsCustomTag.trim()) {
                                      const current = selectedSpace.tags ?? [];
                                      if (!current.includes(settingsCustomTag.trim())) saveSettings({ ...selectedSpace, tags: [...current, settingsCustomTag.trim()] });
                                      setSettingsCustomTag("");
                                    }
                                  }}
                                  placeholder={t('spaces.customTag')}
                                  size="sm"
                                  className="flex-1"
                                />
                                <button onClick={() => {
                                    if (settingsCustomTag.trim()) {
                                      const current = selectedSpace.tags ?? [];
                                      if (!current.includes(settingsCustomTag.trim())) saveSettings({ ...selectedSpace, tags: [...current, settingsCustomTag.trim()] });
                                      setSettingsCustomTag("");
                                    }
                                  }}
                                  disabled={!settingsCustomTag.trim()}
                                  className="p-1.5 bg-surface-2 hover:bg-surface-2 text-fg-muted rounded-lg transition-colors disabled:opacity-30">
                                  <Plus size={14}  aria-hidden="true" />
                                </button>
                              </div>
                              <Button variant="ghost" size="sm" block onClick={() => setShowSettingsTagPicker(false)} className="mt-1 text-xs font-normal">
                                {t('common.close') || "Schließen"}
                              </Button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </SettingsSection>
                    </div>
                  </div>
                  )}

                  {/* ━━ Gruppe 1.25: Custom Emojis (1172a) ━━
                      Pro Raum eigene Emojis (Vereinslogo, Klassenmaskottchen).
                      Sichtbar wie Banner/Icon-Upload — Founder/Admin oder
                      Custom-Rolle mit „emoji" in visibleSettingsSections. */}
                  {canSeeSection("emoji") && (
                    <div>
                      <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupCustomEmoji')}</p>
                      <div className="rounded-2xl overflow-hidden border border-line">
                        <SettingsSection
                          id="emoji"
                          icon={<Smile size={16} aria-hidden="true" />}
                          title={t('spaces.customEmoji_title')}
                          visible={true}
                          isOpen={settingsOpen["emoji"] ?? false}
                          onToggle={() => toggleSection("emoji")}
                        >
                          <p className="text-[11px] text-fg-muted leading-relaxed px-0.5">
                            {t('spaces.customEmoji_subtitle')}
                          </p>
                          <input
                            type="file"
                            ref={emojiFileRef}
                            accept={EMOJI_ACCEPT}
                            className="hidden"
                            onChange={async e => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              setNewEmojiUploadError(null);
                              if (file.size > EMOJI_MAX_BYTES) {
                                setNewEmojiUploadError(t('spaces.customEmoji_errorTooLarge'));
                                return;
                              }
                              const resized = await resizeEmojiImage(file);
                              if (!resized) {
                                setNewEmojiUploadError(t('spaces.customEmoji_errorFormat'));
                                return;
                              }
                              setNewEmojiPreview(resized);
                            }}
                          />
                          {/* Vorhandene Emojis */}
                          {customEmojis.length > 0 && (
                            <div className="grid grid-cols-3 gap-2">
                              {customEmojis.map(em => (
                                <div key={em.id} className="bg-surface border border-line rounded-xl p-2 flex flex-col items-center gap-1">
                                  <img src={em.imageData} alt={em.shortcode} className="w-12 h-12 object-contain" />
                                  <span className="text-[10px] text-fg-muted font-mono truncate w-full text-center">:{em.shortcode}:</span>
                                  <Button
                                    variant="soft"
                                    tone="danger"
                                    size="icon"
                                    onClick={() => setDeleteEmojiId(em.id)}
                                    aria-label={t('spaces.customEmoji_delete')}
                                  >
                                    <Trash2 size={12} aria-hidden="true" />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          )}
                          {customEmojis.length === 0 && !newEmojiPreview && (
                            <p className="text-[11px] text-fg-muted text-center py-2">{t('spaces.customEmoji_empty')}</p>
                          )}
                          {/* Upload-Formular */}
                          {newEmojiPreview ? (
                            <div className="bg-surface border border-accent/30 rounded-xl p-3 space-y-2">
                              <div className="flex items-center gap-3">
                                <img src={newEmojiPreview.dataUrl} alt="preview" className="w-12 h-12 object-contain rounded-lg bg-background" />
                                {/* Die Doppelpunkte sassen früher als Zierde IM Feld;
                                    das Eingabefeld (0.1.37) gibt seine Fläche nicht
                                    her. Sie stehen jetzt in der Hilfszeile, die
                                    zeigt, wie das Kürzel im Chat aussieht. */}
                                <TextField
                                  value={newEmojiShortcode}
                                  onChange={v => setNewEmojiShortcode(v.toLowerCase())}
                                  label={t('spaces.customEmoji_shortcodeLabel')}
                                  hint={`:${newEmojiShortcode || "logo"}:`}
                                  placeholder="logo"
                                  autoFocus
                                  maxLength={32}
                                  size="sm"
                                  className="flex-1"
                                />
                              </div>
                              {newEmojiUploadError && <InlineError>{newEmojiUploadError}</InlineError>}
                              <div className="flex gap-2">
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    const sc = newEmojiShortcode.trim();
                                    if (!EMOJI_SHORTCODE_PATTERN.test(sc)) {
                                      setNewEmojiUploadError(t('spaces.customEmoji_errorShortcode'));
                                      return;
                                    }
                                    if (customEmojis.some(e => e.shortcode === sc)) {
                                      setNewEmojiUploadError(t('spaces.customEmoji_errorDuplicate'));
                                      return;
                                    }
                                    const emoji: SpaceCustomEmoji = {
                                      id: `em-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                                      spaceId: selectedSpace.id,
                                      shortcode: sc,
                                      imageData: newEmojiPreview.dataUrl,
                                      mime: newEmojiPreview.mime,
                                      createdAt: new Date().toISOString(),
                                      createdBy: identity?.deviceId,
                                    };
                                    const ok = addCustomEmoji(emoji);
                                    if (!ok) {
                                      setNewEmojiUploadError(t('spaces.customEmoji_errorDuplicate'));
                                      return;
                                    }
                                    setNewEmojiShortcode("");
                                    setNewEmojiPreview(null);
                                    setNewEmojiUploadError(null);
                                    // 814: Emoji-Bilder reisen als EIN verschlüsseltes Bündel im
                                    // Objekt-Speicher — nach jeder Änderung neu hochladen, DANN die
                                    // Version bumpen, damit der Sync die frische Bündel-Ref trägt.
                                    // Lokal ist das Emoji sofort da (addCustomEmoji oben).
                                    setEmojiSyncError(null);
                                    uploadEmojiBundle(selectedSpace.id, loadCustomEmojis(selectedSpace.id), identity?.deviceId ?? '')
                                      .then(() => updateSpace(selectedSpace))
                                      .catch(() => setEmojiSyncError(t('spaces.customEmoji_uploadFailed')));
                                    // Kein Erfolgs-Toast: das Emoji steht ab jetzt
                                    // in der Liste darüber.
                                  }}
                                  disabled={!newEmojiShortcode.trim()}
                                  className="flex-1 text-xs"
                                >
                                  {t('spaces.customEmoji_save')}
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => { setNewEmojiPreview(null); setNewEmojiShortcode(""); setNewEmojiUploadError(null); }}
                                  className="text-fg-muted text-xs"
                                >
                                  {t('common.cancel')}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <AddEntryButton
                                size="sm"
                                label={t('spaces.customEmoji_addBtn')}
                                onClick={() => emojiFileRef.current?.click()}
                              />
                              {newEmojiUploadError && <InlineError>{newEmojiUploadError}</InlineError>}
                            </>
                          )}
                          {emojiSyncError && <InlineError>{emojiSyncError}</InlineError>}
                          <p className="text-[10px] text-fg-muted px-0.5 leading-relaxed">
                            {t('spaces.customEmoji_hint')}
                          </p>
                        </SettingsSection>
                      </div>
                    </div>
                  )}

                  {/* Lösch-Bestätigung als Inline-Bereich (oben sichtbar) */}
                  {deleteEmojiId && canSeeSection("emoji") && (() => {
                    const target = customEmojis.find(e => e.id === deleteEmojiId);
                    if (!target) return null;
                    return (
                      <div className="bg-danger-soft border border-danger/30 rounded-2xl p-3 space-y-2">
                        <div className="flex items-center gap-3">
                          <img src={target.imageData} alt={target.shortcode} className="w-10 h-10 object-contain" />
                          <div className="flex-1 text-xs">
                            <p className="font-semibold text-danger">{t('spaces.customEmoji_confirmTitle')}</p>
                            <p className="text-danger">:{target.shortcode}:</p>
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => {
                              deleteCustomEmoji(selectedSpace.id, target.id);
                              setDeleteEmojiId(null);
                              // 814: Bündel im Objekt-Speicher nachziehen — letzte
                              // Löschung räumt die Ref ganz weg, sonst neues Bündel
                              // hochladen und erst dann den Sync bumpen.
                              const remaining = loadCustomEmojis(selectedSpace.id);
                              if (remaining.length === 0) {
                                dropEmojiBundleRef(selectedSpace.id, identity?.deviceId ?? '');
                                updateSpace(selectedSpace);
                              } else {
                                uploadEmojiBundle(selectedSpace.id, remaining, identity?.deviceId ?? '')
                                  .then(() => updateSpace(selectedSpace))
                                  .catch(() => setEmojiSyncError(t('spaces.customEmoji_uploadFailed')));
                              }
                              // Kein Erfolgs-Toast: das Emoji ist aus der Liste weg.
                            }}
                            className="flex-1 text-xs"
                          >
                            {t('spaces.customEmoji_confirmDelete')}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setDeleteEmojiId(null)}
                            className="text-fg-muted text-xs"
                          >
                            {t('common.cancel')}
                          </Button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ━━ Gruppe 1.5: Raum erstellen — Features + Chats + Rollen (1305) ━━
                      Sammel-Ort für alles, was ein Haus/Raum bei der Erstellung
                      mitbringt: Features-Häkchen, Kanäle, Rollen & Rechte.
                      Position: direkt nach „Allgemein", weil das Häkchen-Set die
                      Wirkung aller anderen Sektionen mitprägt (Tabs ein/aus). */}
                  {(() => {
                    const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
                    const canToggleFeatures = !!(myMember && canToggleFeature(selectedSpace, myMember));
                    const showChats = canSeeSection("chats");
                    const showRoles = canSeeSection("roles");
                    if (!canToggleFeatures && !showChats && !showRoles) return null;
                    const features = selectedSpace.features ?? ALL_FEATURES_ON;
                    const handleToggle = (key: keyof SpaceFeatures) => {
                      const next = !features[key];
                      if (!next && featureHasContent(selectedSpace, key)) {
                        if (!window.confirm(t('spaces.featuresSection_confirmBody'))) return;
                      }
                      saveSettings({ ...selectedSpace, features: { ...features, [key]: next } });
                    };
                    return (
                      <div>
                        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupFeatures')}</p>
                        <div className="rounded-2xl overflow-hidden border border-line divide-y divide-line">
                          <div>
                          <SettingsSection
                            id="features"
                            icon={<Sparkles size={16} aria-hidden="true" />}
                            title={t('spaces.featuresSection_title')}
                            visible={canToggleFeatures}
                            isOpen={settingsOpen["features"] ?? false}
                            onToggle={() => toggleSection("features")}
                          >
                            <p className="text-[11px] text-fg-muted leading-relaxed px-0.5">
                              {t('spaces.featuresSection_subtitle')}
                            </p>
                            {FEATURE_GROUPS.map(group => (
                              <div key={group.titleKey} className="space-y-1.5">
                                <div className="text-[10px] uppercase tracking-wider text-fg-muted px-0.5 font-bold">{t(group.titleKey)}</div>
                                <div className="bg-background border border-line rounded-xl divide-y divide-line">
                                  {group.keys.map(key => {
                                    const on = features[key];
                                    return (
                                      <button
                                        key={key}
                                        type="button"
                                        role="switch"
                                        aria-checked={on}
                                        onClick={() => handleToggle(key)}
                                        className="w-full min-h-[44px] flex items-center gap-3 p-3 hover:bg-surface transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xl"
                                      >
                                        <div className="flex-1 min-w-0">
                                          <div className="text-xs font-bold flex items-center gap-2 flex-wrap">
                                            {t(`spaces.feature_${key}_label`)}
                                            {FEATURE_NOT_IMPLEMENTED.has(key) && (
                                              <Badge tone="warning">{t('spaces.feature_notImplementedBadge')}</Badge>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-fg-muted mt-0.5 leading-snug">{t(`spaces.feature_${key}_desc`)}</div>
                                        </div>
                                        <ToggleTrack checked={on} />
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </SettingsSection>
                          </div>

                  {/* ── Chats verwalten ── */}
                  <div>
                  <SettingsSection id="chats" icon={<MessageCircle size={16} aria-hidden="true" />} title={t('spaces.manageChats')} visible={canSeeSection("chats")} isOpen={settingsOpen["chats"] ?? false} onToggle={() => toggleSection("chats")}>
                    {/* Create Channel button */}
                      {!showCreateChannel && (
                        <AddEntryButton
                          size="sm"
                          label={t('spaces.createChat')}
                          onClick={() => { resetChannelForm(); setShowCreateChannel(true); }}
                        />
                      )}

                      {/* Create Channel form */}
                      <AnimatePresence>
                        {showCreateChannel && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                            <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-3">
                              <div className="flex items-center justify-between">
                                <h4 className="text-sm font-bold">{editingChannelId ? t('spaces.editChat') : t('spaces.createChat')}</h4>
                                <button onClick={() => { setShowCreateChannel(false); resetChannelForm(); }} aria-label={t('common.close')} className="p-1 text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"><X size={18} aria-hidden="true" /></button>
                              </div>
                              <TextField
                                value={channelName}
                                onChange={setChannelName}
                                ariaLabel={t('spaces.chatNamePlaceholder')}
                                placeholder={t('spaces.chatNamePlaceholder')}
                                autoFocus
                                size="sm"
                              />
                              {(() => {
                                // 1173b: founder/admin sind jetzt normale Picker-Optionen
                                // (kein Auto-Insert mehr). Wer Sicht-Zugriff will, muss seine
                                // Rolle hier explizit auswählen — Privacy by Design.
                                const allRoles: { id: string; label: string; color: string }[] = [
                                  { id: "founder", label: t('spaces.role_founder'), color: ROLE_COLORS.founder.text },
                                  { id: "admin", label: t('spaces.role_admin'), color: ROLE_COLORS.admin.text },
                                  { id: "guest", label: t('spaces.role_guest'), color: ROLE_COLORS.guest.text },
                                  ...(selectedSpace.customRoles ?? []).map(cr => ({ id: cr.name, label: cr.name, color: cr.color })),
                                ];
                                const hasAnyRead = channelReadRoles.size > 0;
                                return (
                                  <>
                                    {/* Lesezugriff oben */}
                                    <div className="space-y-1.5">
                                      <label className="text-xs font-medium text-fg-muted">{t('spaces.readAccess')}</label>
                                      <div className="flex flex-wrap gap-1.5">
                                        {allRoles.map(r => (
                                          <button key={r.id}
                                            onClick={() => {
                                              setChannelReadRoles(prev => {
                                                const n = new Set(prev);
                                                if (n.has(r.id)) {
                                                  n.delete(r.id);
                                                  // Aus Schreibzugriff entfernen wenn Lesen entfernt
                                                  setChannelWriteRoles(wp => { const w = new Set(wp); w.delete(r.id); return w; });
                                                } else { n.add(r.id); }
                                                return n;
                                              });
                                            }}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${channelReadRoles.has(r.id) ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-surface text-fg-muted"}`}>
                                            {r.label}
                                          </button>
                                        ))}
                                      </div>
                                      <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.channelSelfAccessHint')}</p>
                                      <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.guestHint')}</p>
                                    </div>
                                    {/* Schreibzugriff — nur wenn mindestens eine Rolle Lesen hat */}
                                    {hasAnyRead && (
                                      <div className="space-y-1.5">
                                        <label className="text-xs font-medium text-fg-muted">{t('spaces.writeAccess')}</label>
                                        <div className="flex flex-wrap gap-1.5">
                                          {allRoles.filter(r => channelReadRoles.has(r.id)).map(r => (
                                            <button key={r.id}
                                              onClick={() => setChannelWriteRoles(prev => { const n = new Set(prev); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; })}
                                              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${channelWriteRoles.has(r.id) ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-surface text-fg-muted"}`}>
                                              {r.label}
                                            </button>
                                          ))}
                                        </div>
                                        <p className="text-[10px] text-fg-muted px-0.5">{t('spaces.writeRequiresRead')}</p>
                                      </div>
                                    )}
                                    {/* 1171a: Vorraum-Sicht für Gäste */}
                                    <div className="flex items-center justify-between p-2.5 bg-background rounded-lg">
                                      <div className="min-w-0">
                                        <div className="text-xs text-fg-muted">{t('spaces.publicToggle')}</div>
                                        <div className="text-[10px] text-fg-muted">{t('spaces.publicToggleHint')}</div>
                                      </div>
                                      <Toggle checked={channelPublic} onChange={setChannelPublic} aria-label={t('spaces.publicToggle')} />
                                    </div>
                                  </>
                                );
                              })()}
                              <Button onClick={handleCreateChannel} disabled={!channelName.trim()} block>
                                {t('spaces.createChat')}
                              </Button>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* Existing channels list for management */}
                      {(selectedSpace.channels ?? []).filter(ch => !ch.isGlobal).length > 0 && (
                        <div className="space-y-1.5">
                          {(selectedSpace.channels ?? []).filter(ch => !ch.isGlobal).map(ch => (
                            <div key={ch.id} className="bg-surface rounded-xl border border-line p-2.5">
                              <div className="flex items-center gap-2">
                                <Hash size={14} className="text-accent shrink-0" aria-hidden="true" />
                                <span className="text-xs font-medium flex-1">{ch.name}</span>
                                <button onClick={() => startEditChannel(ch)} aria-label={t('common.edit')} className="p-1 text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">
                                  <Edit2 size={13} aria-hidden="true" />
                                </button>
                                <button onClick={() => handleDeleteChannel(ch.id)} aria-label={t('common.delete')} className="p-1 text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {/* 224b: founder/admin nicht mehr filtern — sonst zeigt ein
                                    nur auf Gründer/Admin beschränkter Kanal gar keine Badges.
                                    Rollen-Label + Lesen/Schreiben lokalisiert (Code=englisch, UI=i18n). */}
                                {ch.readRoles.map(r => {
                                  const canWrite = ch.writeRoles.includes(r);
                                  const label = r === "founder" ? t('spaces.role_founder')
                                    : r === "admin" ? t('spaces.role_admin')
                                    : r === "guest" ? t('spaces.role_guest')
                                    : (selectedSpace.customRoles ?? []).find(cr => cr.name === r)?.name ?? String(r);
                                  return (
                                    <span key={String(r)} className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${canWrite ? "bg-accent-soft text-accent" : "bg-accent-soft text-accent"}`}>
                                      {label} · {canWrite ? t('spaces.channelBadge_write') : t('spaces.channelBadge_read')}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                  </SettingsSection>
                  </div>

                  {/* ── Rollen & Rechte ── */}
                  <div>
                  <SettingsSection id="roles" icon={<Shield size={16} aria-hidden="true" />} title={t('spaces.rolesAndPermissions')} visible={canSeeSection("roles")} isOpen={settingsOpen["roles"] ?? false} onToggle={() => toggleSection("roles")}>
                    {/* 225e: Ohne Schreibrecht manageRoles ist die Sektion nur lesbar. */}
                    {!canManageRoles && (
                      <p className="text-[11px] text-fg-muted leading-relaxed px-1 pb-1">{t('spaces.rolesReadOnlyHint')}</p>
                    )}
                    {/* ── Gründer (fest) ── */}
                      <div className="bg-surface rounded-xl border border-line p-3 opacity-60 cursor-not-allowed">
                        <div className="flex items-center gap-2 mb-1">
                          <Crown size={14} className="text-warning"  aria-hidden="true" />
                          <span className="text-sm font-medium text-warning">{t('spaces.role_founder')}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-warning-soft text-warning font-bold ms-auto">{t('spaces.fullAccess')}</span>
                        </div>
                        <p className="text-[10px] text-fg-muted leading-relaxed">{t('spaces.founderHint')}</p>
                      </div>

                      {/* ── Admin (Rechte fest, Mitglieder verwaltbar — 187k Weg 2) ── */}
                      <div className="bg-surface rounded-xl border border-line p-3">
                        <div className="opacity-60">
                          <div className="flex items-center gap-2 mb-1">
                            <Shield size={14} className="text-danger"  aria-hidden="true" />
                            <span className="text-sm font-medium text-danger">{t('spaces.role_admin')}</span>
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-danger-soft text-danger font-bold ms-auto">{t('spaces.fullAccess')}</span>
                          </div>
                          <p className="text-[10px] text-fg-muted leading-relaxed">{t('spaces.adminHint')}</p>
                        </div>
                        {/* 225e: Mitglieder-Verwaltung nur mit Schreibrecht manageRoles. */}
                        {canManageRoles && (
                        <Button
                          variant="secondary"
                          size="sm"
                          block
                          className="mt-2.5 text-xs"
                          onClick={() => setManageRoleTarget("admin")}
                        >
                          <Users size={13} aria-hidden="true" />
                          {t('spaces.manageRoleMembers', { count: selectedSpace.members.filter(m => memberHasRole(m, "admin")).length })}
                        </Button>
                        )}
                      </div>

                      <p className="text-[10px] text-fg-muted px-1">{t('spaces.fullAccessHint')}</p>

                      {/* 213g: Master-Schalter — Reagieren (Liken/Kommentieren/Zusagen)
                          auf Rollen mit dem reactNews-Recht beschränken. Aus (Default) =
                          jeder, der den Beitrag sieht, darf reagieren. */}
                      <div className="bg-surface rounded-xl border border-line p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-fg-muted">{t('spaces.restrictReactions')}</span>
                            <p className="text-[10px] text-fg-muted leading-relaxed mt-0.5">{t('spaces.restrictReactionsHint')}</p>
                          </div>
                          <Toggle
                            checked={!!selectedSpace.restrictReactions}
                            onChange={next => saveSettings({ ...selectedSpace, restrictReactions: next })}
                            aria-label={t('spaces.restrictReactions')}
                            disabled={!canManageRoles}
                          />
                        </div>
                      </div>

                      {/* ── Benutzerdefinierte Rollen ── */}
                      {(selectedSpace.customRoles ?? []).map(cr => {
                        return (
                          <div key={cr.id} className="bg-surface rounded-xl border border-line p-3">
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center gap-2">
                                <div className={`w-3 h-3 rounded-full ${roleDotClass(roleBadgeTone(cr.name, selectedSpace.customRoles))}`} aria-hidden="true" />
                                <span className="text-sm font-medium">{cr.name}</span>
                              </div>
                              {/* 225e: Bearbeiten/Löschen nur mit Schreibrecht manageRoles. */}
                              {canManageRoles && (
                              <div className="flex items-center gap-1">
                                <button onClick={() => startEditRole(cr)} aria-label={t('common.edit')} className="p-1 text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">
                                  <Edit2 size={13} aria-hidden="true" />
                                </button>
                                <button onClick={() => {
                                  // Rolle löschen: betroffene Mitglieder auf "guest"
                                  // zurücksetzen UND den Namen aus allen Kanal-
                                  // Rollen-Listen (Haus + Räume) entfernen (181c),
                                  // sonst bleiben tote Rollen-Namen als Leichen stehen.
                                  const cleaned = removeRoleFromSpace(selectedSpace, cr.name);
                                  const updated = {
                                    ...cleaned,
                                    customRoles: (cleaned.customRoles ?? []).filter(r => r.id !== cr.id),
                                  };
                                  // 925: Matrix-Änderung → mit Nachweis speichern.
                                  saveRoleSettings(updated);
                                  // 182j: Rolle-Löschen stuft betroffene Mitglieder auf
                                  // guest zurück und streicht den Rollen-Namen aus den
                                  // Kanal-readRoles — beides entzieht Lese-Zugriff, also
                                  // Sender-Keys der betroffenen Kanäle rotieren.
                                  // 1221: kein Hauptgeraet-Tor mehr — jedes Geraet ist Key-Originator fuer die
                                  // Kanaele, die es lesen darf (sonst kann ein Zweitgeraet nicht mitreden).
                                  if (identity) {
                                    rotateSenderKeysForRevokedReaders({
                                      myDeviceId: identity.deviceId,
                                      spaceId: updated.id,
                                      before: { channels: selectedSpace.channels, members: selectedSpace.members },
                                      after: { channels: updated.channels, members: updated.members },
                                    }).catch(err => console.warn("[sender-keys] rotate after role delete failed", err));
                                  }
                                }} aria-label={t('common.delete')} className="p-1 text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded">
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>
                              </div>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {(["inviteMembers", "removeMembers", "manageChats", "postNews", "createEvents", "reactNews", "viewSettings", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "manageBookingSlots", "moderateCalls", "manageRoles"] as const).map(key => (
                                <span key={key} className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${cr.permissions[key] ? "bg-accent-soft text-accent" : "bg-surface text-fg-muted"}`}>
                                  {t(`spaces.perm_${key}`)}
                                </span>
                              ))}
                            </div>
                            {cr.permissions.viewSettings && (cr.permissions.visibleSettingsSections ?? []).length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {(cr.permissions.visibleSettingsSections ?? []).map(sec => (
                                  <span key={sec} className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-accent-soft text-accent">
                                    {t(`spaces.section_${sec}`)}
                                  </span>
                                ))}
                              </div>
                            )}
                            {/* 187k (Weg 2): Mitglieder dieser Rolle öffnen → hinzufügen/entfernen.
                                225e: nur mit Schreibrecht manageRoles. */}
                            {canManageRoles && (
                            <Button
                              variant="secondary"
                              size="sm"
                              block
                              className="mt-2.5 text-xs"
                              onClick={() => setManageRoleTarget(cr.name)}
                            >
                              <Users size={13} aria-hidden="true" />
                              {t('spaces.manageRoleMembers', { count: selectedSpace.members.filter(m => memberHasRole(m, cr.name)).length })}
                            </Button>
                            )}
                          </div>
                        );
                      })}

                      {/* Rolle erstellen / bearbeiten — 225e: nur mit Schreibrecht manageRoles. */}
                      {canManageRoles && (!showCreateRole ? (
                        <AddEntryButton
                          size="sm"
                          label={t('spaces.createRole')}
                          onClick={() => setShowCreateRole(true)}
                        />
                      ) : (
                        <div className="bg-surface border border-accent/30 rounded-xl p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-sm font-bold">{editingRoleId ? t('spaces.editRole') : t('spaces.createRole')}</h4>
                            <button onClick={() => { setShowCreateRole(false); setEditingRoleId(null); setNewRoleName(""); setNewRoleColor("blue"); }} aria-label={t('common.close')} className="p-1 text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"><X size={18} aria-hidden="true" /></button>
                          </div>
                          <div className="flex items-center gap-2">
                            {/* Fehlerzeile gehört jetzt dem Feld (0.1.37): Gefahr-Rolle
                                plus Warn-Symbol, `aria-invalid` und `aria-describedby`
                                setzt der Baustein selbst. */}
                            <TextField
                              value={newRoleName}
                              onChange={setNewRoleName}
                              ariaLabel={t('spaces.roleNamePlaceholder')}
                              placeholder={t('spaces.roleNamePlaceholder')}
                              error={roleNameError || undefined}
                              autoFocus
                              size="sm"
                              className="flex-1"
                            />
                          </div>
                          <ColorPicker
                            value={newRoleColor}
                            onChange={setNewRoleColor}
                            ariaLabel={t('spaces.roleColorAria')}
                          />
                          {/* Berechtigungen */}
                          <div className="space-y-1">
                            {(["inviteMembers", "removeMembers", "manageChats", "postNews", "createEvents", "reactNews", "viewSettings", "manageSchedule", "reportAbsence", "viewAbsenceDetails", "manageBookingSlots", "moderateCalls", "manageRoles"] as const).map(perm => (
                              <button key={perm} type="button" role="switch" aria-checked={newRolePerms[perm]}
                                onClick={() => {
                                  setNewRolePerms(prev => {
                                    const next = { ...prev, [perm]: !prev[perm] };
                                    if (perm === "viewSettings" && !next.viewSettings) next.visibleSettingsSections = [];
                                    return next;
                                  });
                                }}
                                className="w-full min-h-[44px] flex items-center justify-between p-2.5 rounded-lg transition-colors hover:bg-surface bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                                <span className="text-xs text-fg-muted">{t(`spaces.perm_${perm}`)}</span>
                                <ToggleTrack checked={newRolePerms[perm]} />
                              </button>
                            ))}
                          </div>
                          {/* Einstellungen-Sektionen Dropdown (nur wenn viewSettings aktiv) */}
                          {newRolePerms.viewSettings && (
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-fg-muted">{t('spaces.settingsSections')}</label>
                              <p className="text-[10px] text-fg-muted">{t('spaces.settingsSectionsHint')}</p>
                              <div className="space-y-1">
                                {(["appearance", "tags", "emoji", "visibility", "invite", "chats", "roles"] as const).map(sec => {
                                  const active = (newRolePerms.visibleSettingsSections ?? []).includes(sec);
                                  return (
                                    <button key={sec}
                                      onClick={() => {
                                        setNewRolePerms(prev => {
                                          const sections = [...(prev.visibleSettingsSections ?? [])];
                                          if (active) {
                                            return { ...prev, visibleSettingsSections: sections.filter(s => s !== sec) };
                                          } else {
                                            return { ...prev, visibleSettingsSections: [...sections, sec] };
                                          }
                                        });
                                      }}
                                      className="w-full flex items-center justify-between p-2 rounded-lg transition-colors hover:bg-surface bg-background">
                                      <span className="text-[11px] text-fg-muted">{t(`spaces.section_${sec}`)}</span>
                                      <div className={`w-4 h-4 rounded flex items-center justify-center transition-colors ${active ? "bg-accent" : "bg-surface-2"}`}>
                                        {active && <Check size={10} className="text-fg"  aria-hidden="true" />}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          <Button
                            onClick={() => {
                              if (!newRoleName.trim() || roleNameError || !selectedSpace) return;
                              const perms = { ...newRolePerms, visibleSettingsSections: [...(newRolePerms.visibleSettingsSections ?? [])] };
                              if (!perms.viewSettings) perms.visibleSettingsSections = [];
                              if (editingRoleId) {
                                const trimmedName = newRoleName.trim();
                                const oldRole = (selectedSpace.customRoles ?? []).find(r => r.id === editingRoleId);
                                // 181c: Custom-Rollen binden über den Namen
                                // (member.role, channel.read/writeRoles,
                                // room.channels[]). Bei Umbenennung alle diese
                                // Referenzen mitziehen, sonst verwaisen die
                                // Mitglieder still und verlieren ihre Rechte.
                                const remapped = oldRole && oldRole.name !== trimmedName
                                  ? renameRoleInSpace(selectedSpace, oldRole.name, trimmedName)
                                  : selectedSpace;
                                // 925: Matrix-Änderung → mit Nachweis speichern.
                                saveRoleSettings({
                                  ...remapped,
                                  customRoles: (remapped.customRoles ?? []).map(r =>
                                    r.id === editingRoleId ? { ...r, name: trimmedName, color: newRoleColor, permissions: perms } : r
                                  ),
                                });
                              } else {
                                const role: CustomRole = {
                                  id: `role-${Date.now().toString(36)}`,
                                  name: newRoleName.trim(),
                                  color: newRoleColor,
                                  permissions: perms,
                                };
                                // 925: Matrix-Änderung → mit Nachweis speichern.
                                saveRoleSettings({ ...selectedSpace, customRoles: [...(selectedSpace.customRoles ?? []), role] });
                              }
                              setNewRoleName(""); setNewRoleColor("blue");
                              setNewRolePerms({ inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false, reactNews: false, viewSettings: false, visibleSettingsSections: [], manageSchedule: false, reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, moderateCalls: false, manageRoles: false });
                              setShowCreateRole(false);
                              setEditingRoleId(null);
                            }}
                            disabled={!newRoleName.trim() || !!roleNameError}
                            block
                          >
                            {editingRoleId ? t('spaces.editRole') : t('spaces.createRole')}
                          </Button>
                        </div>
                      ))}

                      {/* ── Gast (fest, nur lesen) ── */}
                      <div className="bg-surface rounded-xl border border-line p-3 opacity-60 cursor-not-allowed">
                        <div className="flex items-center gap-2 mb-1">
                          <div className="w-3 h-3 rounded-full bg-surface-2" />
                          <span className="text-sm font-medium text-fg-muted">{t('spaces.role_guest')}</span>
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-surface-2 text-fg-muted ms-auto">{t('spaces.guestReadOnly')}</span>
                        </div>
                        <p className="text-[10px] text-fg-muted leading-relaxed">{t('spaces.guestRoleHint')}</p>
                      </div>
                  </SettingsSection>
                  </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ━━ Gruppe 2: Zugang & Sichtbarkeit ━━
                      221b Befund 2: nur rendern, wenn visibility- oder
                      invite-Sektion sichtbar ist (caldav hängt an visibility). */}
                  {(canSeeSection("visibility") || canSeeSection("invite")) && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupAccess')}</p>
                    <div className="rounded-2xl overflow-hidden border border-line divide-y divide-line">
                  <SettingsSection id="visibility" icon={<Eye size={16} aria-hidden="true" />} title="Sichtbarkeit" visible={canSeeSection("visibility")} isOpen={settingsOpen["visibility"] ?? false} onToggle={() => toggleSection("visibility")}>
                      {/* 1178b: Einbahnstraße — sobald eine öffentliche URL aktiv ist,
                          lässt sich das Haus nicht mehr aus der Suche nehmen.
                          Was server-readable war, lässt sich nicht mehr „ungeheimen".

                          1104a: „öffentliche URL" bleibt hier stehen, obwohl das Haus
                          selbst nicht mehr „öffentlich" heißt — öffentlich ist die
                          Adresse, nicht das Haus, und der Abschnitt weiter unten
                          (`spaces.publicUrlTitle`) trägt genau diesen Namen. Ein
                          zweiter Name für dieselbe Sache wäre für den Nutzer
                          schlechter als das Wort. */}
                      {(() => {
                        const urlActive = urlRequest?.status === 'approved';
                        if (!urlActive) return null;
                        return (
                          <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 mb-3">
                            {/* 1421m: Vorher stand hier „Wenn du das nicht mehr
                                willst, lösche das Haus" — ein „geht nicht" ohne
                                auflösbaren Grund (P14), und für eine Firma, die
                                zumacht oder sich umbenennt, keine Antwort.
                                Jetzt steht die FOLGE da, und der Schalter ist
                                wieder wählbar. */}
                            <p className="text-[11px] text-accent leading-relaxed">
                              Dieses Haus hat eine Webseite unter{' '}
                              <span className="font-mono">aregoland.eu/{urlRequest?.slug_wish}</span>.
                              Nimmst du es aus der Suche, geht die Seite mit offline — die Adresse
                              bleibt danach ein halbes Jahr für dich reserviert.
                            </p>
                          </div>
                        );
                      })()}
                      <div className="flex gap-2">
                        {/*
                          1104a (Aras): Der Schalter heißt nach seiner WIRKUNG — in
                          der Suche zu finden oder nicht. „Öffentlich"/„privat" sagt
                          der App-Text nicht mehr: „privat" klang nach mehr Schutz,
                          als der Schalter leistet (Gründer-Anker und AL-H-ID kennt
                          der Server bei JEDEM Haus, auch bei einem ungelisteten).
                          Intern bleibt es `visibility: "public" | "private"`, samt
                          `space:publish` — die Technik behält ihren Namen.

                          1057d: Die findbare Stellung gibt es erst ab FSK 16 (Katalog
                          `Agenten/FSK-Stufen.md`) — darunter steht die Möglichkeit
                          gar nicht da, kein grauer Knopf und kein „ab 16". Der
                          Server entscheidet es ohnehin selbst (`space:publish`),
                          das hier ist nur der Spiegel.

                          Die nicht-findbare Stellung bleibt IMMER wählbar, auf jeder
                          Stufe: das ist der sichere Weg, und ein Haus, das aus der
                          Zeit davor in der Suche steht, muss zurückgenommen werden
                          können — sonst säße sein Gründer in einem Zustand fest, den
                          er nicht mehr verlassen darf. Gleiche Linie wie beim
                          Unbekannten-Schalter: nur der unsichere Weg trägt eine
                          Stufe.
                        */}
                        {([
                          ...(hasFskFor('space:publish')
                            ? [{ id: "public" as const, label: "In der Suche zu finden", icon: <Search size={14}  aria-hidden="true" />, desc: "Jeder kann es finden und beitreten" }]
                            : []),
                          { id: "private" as const, label: "Nicht zu finden", icon: <EyeOff size={14}  aria-hidden="true" />, desc: "Beitritt nur per Einladung" },
                        ]).map(opt => {
                          const urlActive = urlRequest?.status === 'approved';
                          // 1421m: NICHT mehr gesperrt. Aufhören muss so einfach
                          // sein wie anfangen; ein gesperrter Knopf mit „lösche
                          // das Haus" daneben war der falsche Weg (P14). Der
                          // Schalter fragt jetzt nach und nimmt die Seite mit —
                          // sie ruht danach, die Adresse bleibt ein halbes Jahr
                          // reserviert, ein Druck holt sie zurück.
                          const nimmtSeiteMit = urlActive && opt.id === 'private';
                          const disabled = false;
                          return (
                          <button key={opt.id}
                            disabled={disabled}
                            // Der Zustand hing allein an der Farbe — ein Screenreader
                            // konnte nicht sagen, welche Stellung gilt (R5). Gleiche
                            // Auszeichnung wie die Beitritts-Anforderung darunter.
                            aria-pressed={(selectedSpace.visibility ?? "private") === opt.id}
                            onClick={async () => {
                              if (disabled) return;
                              if (nimmtSeiteMit) {
                                // Die Folge ausdrücklich bestätigen lassen: sie
                                // trifft etwas, das im offenen Internet steht.
                                const weiter = window.confirm(
                                  'Damit geht auch deine Webseite offline.\n\n'
                                  + `aregoland.eu/${urlRequest?.slug_wish ?? ''} bleibt danach ein halbes Jahr `
                                  + 'für dich reserviert. Ein Druck holt sie mit allem Inhalt zurück.',
                                );
                                if (!weiter) return;
                                // Erst die Seite schlafen legen, DANN die
                                // Sichtbarkeit umstellen. Andersherum stünde das
                                // Haus kurz als „nicht zu finden" da, während
                                // seine Seite noch im Netz ist (P16 — im Zweifel
                                // bleibt der sichere Zustand stehen).
                                const a = await renewSite(selectedSpace.id, true);
                                if (!a.ok) { window.alert(a.grund); return; }
                                setSiteReloadTick((tick) => tick + 1);
                              }
                              const updated = { ...selectedSpace, visibility: opt.id };
                              saveSettings(updated);
                              if (opt.id === "public" && identity) {
                                const { al_id, fskLevels: registeredLevels } = await registerPublicSpace({
                                  space_id: selectedSpace.id,
                                  name: selectedSpace.name,
                                  beschreibung: selectedSpace.description,
                                  sprache: localStorage.getItem('aregoland_language') ?? 'de',
                                  tags: selectedSpace.tags ?? [],
                                  mitgliederzahl: selectedSpace.members.length,
                                  gruender_id: identity.deviceId,
                                  fsk: selectedSpace.fsk,
                                  // Aufgabe 415: Beitritts-Anforderung gleich mit ins Listing.
                                  join_identity: selectedSpace.joinIdentityRequirement ?? 'displayName',
                                }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                                // Aufgabe 359: vergebene AL-H-ID lokal am Haus festhalten
                                // (server-autoritativ, kein Gossip/Toast nötig → persistSpace).
                                // 1140: die Stufen-Menge im selben Zug — auch sie kommt
                                // server-autoritativ zurück.
                                if (al_id || registeredLevels) {
                                  persistSpace({
                                    ...updated,
                                    ...(al_id ? { alId: al_id } : {}),
                                    ...(registeredLevels ? { fskLevels: registeredLevels, fsk: fskLevelsFloor(registeredLevels) } : {}),
                                  });
                                }
                              } else if (opt.id === "private" && identity) {
                                await unregisterPublicSpace(selectedSpace.id, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                              }
                            }}
                            className={`flex-1 flex flex-col items-center gap-1.5 p-3 rounded-xl border transition-all disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                              (selectedSpace.visibility ?? "private") === opt.id
                                ? "border-accent/50 bg-accent-soft text-accent"
                                : "border-line bg-surface text-fg-muted hover:border-line"
                            }`}>
                            {opt.icon}
                            {/* `text-center`: die Beschriftungen sind seit 1104a
                                mehrzeilig — ohne das stünden die Folgezeilen im
                                mittig gesetzten Knopf linksbündig. */}
                            <span className="text-xs font-bold text-center">{opt.label}</span>
                            <span className="text-[10px] opacity-70 text-center">{opt.desc}</span>
                          </button>
                          );
                        })}
                      </div>

                      {/* 1107: Der Block mit der Haus-Kennung stand hier (359, in
                          den Sichtbarkeits-Einstellungen). Er ist in die Haus-Info
                          der Übersicht gewandert — hierher kommt nur, wer die
                          Einstellungen sehen darf, und die Kennung braucht JEDES
                          Mitglied, um sein Haus benennen zu können. Zweimal
                          dasselbe stehen zu lassen wäre nur Lärm (P13). */}

                      {/* Hinweis: welche Daten gemeldet werden */}
                      {(selectedSpace.visibility ?? "private") === "public" && (
                        <div className="space-y-2">
                          <div className="bg-accent-soft border border-accent/30 rounded-xl p-3">
                            <p className="text-[10px] font-bold text-accent uppercase tracking-wider mb-1">Gemeldete Daten</p>
                            <p className="text-[11px] text-accent leading-relaxed">
                              Name, Beschreibung, Sprache, Tags, Mitgliederzahl und Gründer-ID werden an den Server gemeldet. Keine Chat-Inhalte oder Mitgliederlisten.
                            </p>
                          </div>
                          <div className="bg-warning-soft border border-warning/30 rounded-xl p-3">
                            <p className="text-[10px] font-bold text-warning uppercase tracking-wider mb-1">Inaktivität</p>
                            <p className="text-[11px] text-warning leading-relaxed">
                              Nach 30 Tagen ohne Aktivität wird das Haus automatisch aus der Suche genommen. Ein stiller Heartbeat wird alle 3 Tage gesendet.
                            </p>
                          </div>
                        </div>
                      )}
                  </SettingsSection>

                  {/* ── Aufgabe 415: Beitritts-Anforderung — was der Gründer von
                       Anfragenden sehen will (none/displayName/fullName). ── */}
                  <SettingsSection id="joinIdentity" icon={<UserPlus size={16} aria-hidden="true" />} title={t('spaces.joinIdentityTitle')} visible={canSeeSection("joinIdentity")} isOpen={settingsOpen["joinIdentity"] ?? false} onToggle={() => toggleSection("joinIdentity")}>
                    <p className="text-[11px] text-fg-muted leading-relaxed mb-3">{t('spaces.joinIdentityDesc')}</p>
                    <div className="space-y-2">
                      {([
                        { id: "none" as const, label: t('spaces.joinIdentityNoneLabel'), desc: t('spaces.joinIdentityNoneDesc') },
                        { id: "displayName" as const, label: t('spaces.joinIdentityDisplayNameLabel'), desc: t('spaces.joinIdentityDisplayNameDesc') },
                        { id: "fullName" as const, label: t('spaces.joinIdentityFullNameLabel'), desc: t('spaces.joinIdentityFullNameDesc') },
                      ]).map(opt => {
                        const current = selectedSpace.joinIdentityRequirement ?? 'displayName';
                        const selected = current === opt.id;
                        return (
                          <button
                            key={opt.id}
                            onClick={async () => {
                              const updated = { ...selectedSpace, joinIdentityRequirement: opt.id };
                              saveSettings(updated);
                              // Öffentliches Haus: geänderte Anforderung sofort ins
                              // Listing melden, damit Anfragende sie sehen (analog FSK).
                              if ((selectedSpace.visibility ?? "private") === "public" && identity) {
                                await registerPublicSpace({
                                  space_id: selectedSpace.id,
                                  name: selectedSpace.name,
                                  beschreibung: selectedSpace.description,
                                  sprache: localStorage.getItem('aregoland_language') ?? 'de',
                                  tags: selectedSpace.tags ?? [],
                                  mitgliederzahl: selectedSpace.members.length,
                                  gruender_id: identity.deviceId,
                                  fsk: selectedSpace.fsk,
                                  join_identity: opt.id,
                                }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk }).catch(() => {});
                              }
                            }}
                            aria-pressed={selected}
                            className={`w-full text-left flex items-start gap-3 p-3 rounded-xl border transition-all min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                              selected
                                ? "border-accent/50 bg-accent-soft"
                                : "border-line bg-surface hover:border-line"
                            }`}
                          >
                            <span className={`mt-0.5 w-4 h-4 rounded-full border-2 shrink-0 ${selected ? "border-accent bg-accent" : "border-line"}`} aria-hidden="true" />
                            <span>
                              <span className={`block text-sm font-bold ${selected ? "text-accent" : "text-fg-muted"}`}>{opt.label}</span>
                              <span className="block text-[11px] text-fg-muted leading-relaxed mt-0.5">{opt.desc}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {(selectedSpace.joinIdentityRequirement ?? 'displayName') === 'fullName' && (
                      <div className="bg-warning-soft border border-warning/30 rounded-xl p-3 mt-3">
                        <p className="text-[11px] text-warning leading-relaxed">{t('spaces.joinIdentityFullNameNote')}</p>
                      </div>
                    )}
                  </SettingsSection>

                  {/* ── Öffentliche URL — Antrag-Flow (Aufgabe 1178a) ── */}
                  <SettingsSection
                    id="publicUrl"
                    icon={<Globe size={16} aria-hidden="true" />}
                    title={t('spaces.publicUrlTitle')}
                    visible={myRole === "founder"}
                    isOpen={settingsOpen["publicUrl"] ?? false}
                    onToggle={() => toggleSection("publicUrl")}
                  >
                    {(() => {
                      const isPublic = (selectedSpace.visibility ?? "private") === "public";
                      const status = urlRequest?.status ?? (urlRequest ? "pending" : null);
                      const issueNumber = urlRequest?.forgejo_issue_number ?? null;
                      const slug = urlRequest?.slug_wish ?? null;
                      return (
                        <div className="space-y-4">
                          {/* Status-Anzeige */}
                          {urlRequestLoading && !urlRequest && (
                            <div className="flex items-center gap-2 bg-background rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-surface-2 animate-pulse" />
                              <p className="text-sm text-fg-muted">{t('spaces.publicUrlStatusLoading')}</p>
                            </div>
                          )}
                          {!urlRequestLoading && !urlRequest && (
                            <div className="flex items-center gap-3 bg-background rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-surface-2" />
                              <div>
                                <p className="text-sm font-medium">{t('spaces.publicUrlStatusNone')}</p>
                                <p className="text-[10px] text-fg-muted">{t('spaces.publicUrlStatusNoneHint')}</p>
                              </div>
                            </div>
                          )}
                          {urlRequest && status === "pending" && (
                            <div className="flex items-center gap-3 bg-warning-soft border border-warning/30 rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-warning" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-warning">{t('spaces.publicUrlStatusPending', { number: issueNumber ?? '–' })}</p>
                                <p className="text-[10px] text-warning truncate">{t('spaces.publicUrlStatusPendingHint', { slug: slug ?? '' })}</p>
                              </div>
                              {urlRequest.html_url && (
                                <button
                                  onClick={() => window.open(urlRequest.html_url!, '_blank')}
                                  className="shrink-0 text-[10px] font-medium text-warning hover:text-warning underline"
                                >
                                  {t('spaces.publicUrlOpenIssue')}
                                </button>
                              )}
                            </div>
                          )}
                          {/* 1018p: Ein wartender Antrag läuft seit 1018d nach sechs Monaten
                              ohne Bewegung ab — samt der Impressum-Angaben (Name, Anschrift,
                              Kontakt), die darin stehen. Danach liefert der Server für diesen
                              Raum wieder `request: null`, und dieser ganze Block fällt zurück
                              auf „noch keine Adresse beantragt".

                              NICHT OFFENSICHTLICH, warum der Hinweis VORHER kommt und nicht
                              hinterher: Nach dem Ablauf ist die Zeile weg — es gibt nichts
                              mehr, woraus sich ein „dein Antrag ist abgelaufen" ableiten
                              ließe. Ein Grabstein dafür wäre eine neue Datenart mit eigener
                              Frist, also genau das, was dieses Deckblatt abbaut. Deshalb
                              sagen wir es, solange der Antrag noch läuft: dann weiß der
                              Nutzer beim leeren Formular, was passiert ist, statt zu rätseln.

                              Ton `info` wie beim ruhenden Support-Faden (1018l) — es geht
                              nichts kaputt und nichts verloren, der Weg hinaus (neu stellen)
                              steht im Text. */}
                          {urlRequest && status === "pending" && (
                            <NoticeBox tone="info">{t('spaces.publicUrlPendingExpiryHint')}</NoticeBox>
                          )}
                          {urlRequest && status === "approved" && slug && (
                            <div className="space-y-2">
                              <div className="flex items-center gap-3 bg-accent-soft border border-accent/30 rounded-xl p-3">
                                <div className="w-3 h-3 rounded-full bg-accent" />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium text-accent">{t('spaces.publicUrlStatusActive')}</p>
                                  <p className="text-[10px] text-accent font-mono truncate">aregoland.eu/{slug}</p>
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(`https://aregoland.eu/${slug}`);
                                    setPublicUrlCopied(true);
                                    setTimeout(() => setPublicUrlCopied(false), 2000);
                                  }}
                                  className="flex-1 text-xs"
                                >
                                  {publicUrlCopied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                                  {publicUrlCopied ? t('common.copied') : t('spaces.publicUrlCopyUrl')}
                                </Button>
                                <Button
                                  size="sm"
                                  onClick={() => window.open(`https://aregoland.eu/${slug}`, '_blank')}
                                  className="flex-1 text-xs"
                                >
                                  <Globe size={12}  aria-hidden="true" />
                                  {t('spaces.publicUrlOpenWeb')}
                                </Button>
                              </div>
                            </div>
                          )}
                          {/* 1178b: Antrag abgelehnt — Status + Grund, neuer Antrag möglich */}
                          {urlRequest && status === "rejected" && (
                            <div className="flex items-start gap-3 bg-danger-soft border border-danger/30 rounded-xl p-3">
                              <div className="w-3 h-3 rounded-full bg-danger mt-1 shrink-0" />
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-danger">
                                  {t('spaces.publicUrlStatusRejected', { defaultValue: 'Antrag abgelehnt' })}
                                </p>
                                {urlRequest.rejection_reason ? (
                                  <p className="text-[11px] text-danger leading-relaxed mt-0.5">{urlRequest.rejection_reason}</p>
                                ) : (
                                  <p className="text-[10px] text-danger leading-relaxed mt-0.5">
                                    {t('spaces.publicUrlStatusRejectedHint', { defaultValue: 'Du kannst einen neuen Antrag stellen.' })}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Erklärung */}
                          <div className="bg-accent-soft border border-accent/30 rounded-xl p-3">
                            <p className="text-xs text-accent leading-relaxed">{t('spaces.publicUrlExplanation')}</p>
                          </div>

                          {/* ── Den Auftritt EINSCHALTEN (1545q) ────────────────────
                              Aras: „das jedem haus zuweisen automatisch, wenn er einen
                              Online auftritt haben will." Das Haus bekommt damit seine
                              AL-H-ID-Adresse — ohne Antrag und ohne Handgriff von uns.
                              Der Antrag darunter bleibt für den WUNSCHNAMEN; dort ist
                              sehr wohl etwas zu prüfen (**S17**).

                              Steht nur da, solange das Haus noch keine Adresse hat —
                              danach übernimmt der Webseite-Abschnitt. */}
                          {siteAdressen.length === 0 && (
                            <div className="space-y-2">
                              <Button
                                disabled={siteAnschalten}
                                onClick={async () => {
                                  setSiteAnschalten(true);
                                  setSiteAnschaltFehler(null);
                                  const a = await activateSite(selectedSpace.id);
                                  setSiteAnschalten(false);
                                  // 0.1.56: Die Absage steht unter dem Knopf und trägt
                                  // ihren Grund (**P14**). Gelingt es, sagt der geänderte
                                  // Zustand es — kein Erfolgs-Toast.
                                  if (!a.ok) { setSiteAnschaltFehler(a.grund); return; }
                                  setSiteReloadTick((n) => n + 1);
                                }}
                                block
                              >
                                <Globe size={14} aria-hidden="true" />
                                {siteAnschalten ? "Wird eingeschaltet …" : "Webauftritt einschalten"}
                              </Button>
                              <p className="text-[11px] text-fg-muted leading-snug">
                                Dein Haus bekommt sofort eine feste Adresse unter aregoland.eu —
                                ohne Antrag. Einen Wunschnamen kannst du dir danach zusätzlich holen.
                              </p>
                              {siteAnschaltFehler && <InlineError>{siteAnschaltFehler}</InlineError>}
                            </div>
                          )}

                          {/* Antrag-Button-Bereich (kein laufender Antrag ODER vorheriger
                              wurde abgelehnt — 1178b: Reject macht den Slug wieder frei,
                              also darf der Gründer einen neuen Antrag stellen). */}
                          {(!urlRequest || status === "rejected") && (
                            <>
                              {!isPublic && (
                                <div className="bg-warning-soft border border-warning/30 rounded-xl p-3 space-y-2">
                                  <p className="text-xs text-warning leading-relaxed">{t('spaces.publicUrlNotPublicHint')}</p>
                                  <button
                                    onClick={() => toggleSection("visibility")}
                                    className="text-[11px] font-medium text-warning hover:text-warning underline"
                                  >
                                    {t('spaces.publicUrlGoToVisibility')}
                                  </button>
                                </div>
                              )}
                              <Button
                                disabled={!isPublic}
                                onClick={() => {
                                  setUrlSlug("");
                                  setUrlSlugStatus("idle");
                                  setUrlName("");
                                  setUrlStreet("");
                                  setUrlPlz("");
                                  setUrlCity("");
                                  setUrlCountry("Deutschland");
                                  setUrlContact("");
                                  setUrlNotes("");
                                  setUrlDisclaimer(false);
                                  setUrlSheetOpen(true);
                                }}
                                block
                              >
                                <Send size={14}  aria-hidden="true" />
                                {t('spaces.publicUrlRequestButton')}
                              </Button>
                            </>
                          )}
                        </div>
                      );
                    })()}
                  </SettingsSection>

                  {/* ── Webseite — die Bausteine (Aufgabe 1421k, Entwurf A) ──
                      Steht nur da, wenn die Adresse wirklich freigeschaltet ist:
                      ohne Adresse gibt es keine Seite, und ein Abschnitt zum
                      Einstellen von etwas, das es nicht gibt, wäre ein leeres
                      Versprechen. Der Antrag darüber ist der Weg dorthin. */}
                  {/* 1545q: Sichtbar auch OHNE Adress-Antrag — ein Haus mit der
                      automatischen AL-H-ID-Adresse hat eine Seite, aber nie einen
                      Antrag gestellt. Vorher hing die ganze Sektion am Antrag, und
                      damit war sie fuer genau diese Haeuser unerreichbar. */}
                  <SettingsSection
                    id="website"
                    icon={<Globe size={16} aria-hidden="true" />}
                    title="Webseite"
                    visible={myRole === "founder" && (siteAdressen.length > 0
                      || (urlRequest?.status === "approved" && !!urlRequest?.slug_wish))}
                    isOpen={settingsOpen["website"] ?? false}
                    onToggle={() => toggleSection("website")}
                  >
                    <WebsiteSection
                      spaceId={selectedSpace.id}
                      slug={urlRequest?.slug_wish ?? ""}
                      adressen={siteAdressen}
                      bausteine={siteBlocks}
                      impressumSchnappschuss={siteImpressum}
                      laeuftBis={urlRequest?.laeuft_bis ?? null}
                      ruht={!!urlRequest?.ruht_seit || siteLaufzeit.ruht}
                      onGeaendert={() => setSiteReloadTick((n) => n + 1)}
                    />
                  </SettingsSection>

                  {/* ── Externer Kalender-Feed (Aufgabe 1161) ── */}
                  <SettingsSection
                    id="caldav"
                    icon={<Rss size={16} aria-hidden="true" />}
                    title={t('spaces.caldavFeedTitle')}
                    visible={canSeeSection("visibility") && (selectedSpace.visibility ?? "private") === "public"}
                    isOpen={settingsOpen["caldav"] ?? false}
                    /* 1182: Das Aufklappen schaltet NICHTS ein. Den Zustand holt
                       der Lese-Effekt weiter oben vom Server; er hängt an genau
                       diesem `settingsOpen["caldav"]`. */
                    onToggle={() => toggleSection("caldav")}
                  >
                    <p className="text-[11px] text-fg-muted leading-relaxed">
                      {t('spaces.caldavFeedDesc')}
                    </p>

                    {/* 1182: Der Zustand steht immer da — auch „wird geladen" und
                        „wissen wir gerade nicht". aria-live, damit die
                        Sprachausgabe den Wechsel mitbekommt (R5). */}
                    <div role="status" aria-live="polite">
                      {caldavState === 'loading' && (
                        <NoticeBox tone="info">{t('spaces.caldavFeedStateLoading')}</NoticeBox>
                      )}
                      {caldavState === 'on' && (
                        <NoticeBox tone="accent" icon={<Rss size={14} />}>
                          {t('spaces.caldavFeedStateOn')}
                        </NoticeBox>
                      )}
                      {caldavState === 'off' && (
                        <NoticeBox tone="info">{t('spaces.caldavFeedStateOff')}</NoticeBox>
                      )}
                      {caldavState === 'unknown' && (
                        <NoticeBox tone="warning">{t('spaces.caldavFeedStateUnknown')}</NoticeBox>
                      )}
                    </div>

                    {/* Konnten wir nicht nachsehen: kein „Aktivieren"-Knopf (der
                        legt einen Feed an, den es vielleicht schon gibt), sondern
                        der Weg zurück zur Wahrheit (P14). */}
                    {caldavState === 'unknown' && (
                      <Button
                        variant="soft"
                        tone="accent"
                        size="sm"
                        block
                        onClick={() => setCaldavReloadTick(n => n + 1)}
                        className="text-[12px]"
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        {t('spaces.caldavFeedStateRetry')}
                      </Button>
                    )}

                    {caldavState === 'off' && (
                      <button
                        disabled={caldavLoading || !identity}
                        onClick={async () => {
                          if (!identity) return;
                          setCaldavError(null);
                          setCaldavLoading(true);
                          const token = await enableCaldavToken(selectedSpace.id, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk }, false);
                          setCaldavLoading(false);
                          if (token) {
                            // Kein Erfolgs-Toast: der Abschnitt zeigt ab jetzt die
                            // Adresse samt Kopier-Knopf — deutlicher geht es nicht.
                            setCaldavToken(token);
                            setCaldavState('on');
                          } else {
                            // 1182: Fehlgeschlagen heißt NICHT „ist aus" — die
                            // Anfrage kann den Server erreicht und die Antwort
                            // verloren haben. Also frisch nachlesen statt raten.
                            setCaldavReloadTick(n => n + 1);
                            setCaldavError(t('spaces.caldavFeedError'));
                          }
                        }}
                        aria-describedby={caldavError ? "caldav-absage" : undefined}
                        className="w-full py-2.5 rounded-xl bg-accent-soft border border-accent/30 text-accent text-sm font-semibold hover:bg-accent-soft transition-colors disabled:opacity-50"
                      >
                        {caldavLoading ? '…' : t('spaces.caldavFeedEnable')}
                      </button>
                    )}
                    {caldavState === 'off' && caldavError && (
                      <InlineError id="caldav-absage">{caldavError}</InlineError>
                    )}
                    {caldavState === 'on' && caldavToken && (
                      <div className="space-y-2">
                        <div className="bg-surface border border-line rounded-xl p-3">
                          <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{t('spaces.caldavFeedUrlLabel')}</p>
                          <p className="text-[11px] font-mono text-accent break-all leading-snug select-all">
                            {buildCaldavFeedUrl(selectedSpace.id, caldavToken)}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            variant="soft"
                            tone="accent"
                            size="sm"
                            onClick={async () => {
                              const url = buildCaldavFeedUrl(selectedSpace.id, caldavToken);
                              try {
                                setCaldavError(null);
                                await navigator.clipboard.writeText(url);
                                // Kein Erfolgs-Toast: der Knopf selbst sagt
                                // „Kopiert!" — am Ort, sofort, ohne Einblendung.
                                setCaldavCopied(true);
                                setTimeout(() => setCaldavCopied(false), 2000);
                              } catch {
                                setCaldavError(t('spaces.caldavFeedCopyError'));
                              }
                            }}
                            className="flex-1 text-[12px]"
                          >
                            {caldavCopied ? <Check size={14}  aria-hidden="true" /> : <Copy size={14}  aria-hidden="true" />}
                            {caldavCopied ? t('spaces.caldavFeedCopiedShort') : t('spaces.caldavFeedCopyBtn')}
                          </Button>
                          <Button
                            disabled={caldavLoading || !identity}
                            onClick={async () => {
                              if (!identity) return;
                              if (!window.confirm(t('spaces.caldavFeedRegenerateConfirm'))) return;
                              setCaldavError(null);
                              setCaldavLoading(true);
                              const token = await enableCaldavToken(selectedSpace.id, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk }, true);
                              setCaldavLoading(false);
                              if (token) {
                                setCaldavToken(token);
                                setCaldavState('on');
                                setCaldavRegenerated(true);
                                setTimeout(() => setCaldavRegenerated(false), 2000);
                              } else {
                                setCaldavReloadTick(n => n + 1);
                                setCaldavError(t('spaces.caldavFeedError'));
                              }
                            }}
                            variant="soft"
                            tone="warning"
                            size="sm"
                            className="flex-1 text-[12px]"
                          >
                            {caldavRegenerated ? <Check size={14} aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}
                            {caldavRegenerated ? t('spaces.caldavFeedRegenerated') : t('spaces.caldavFeedRegenerate')}
                          </Button>
                        </div>
                        <Button
                          disabled={caldavLoading || !identity}
                          onClick={async () => {
                            if (!identity) return;
                            if (!window.confirm(t('spaces.caldavFeedDisableConfirm'))) return;
                            setCaldavError(null);
                            setCaldavLoading(true);
                            const ok = await disableCaldavToken(selectedSpace.id, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                            setCaldavLoading(false);
                            if (ok) {
                              // Kein Erfolgs-Toast: die Adresse verschwindet, und
                              // der Abschnitt steht wieder auf „aus".
                              setCaldavToken(null);
                              setCaldavState('off');
                            } else {
                              // Abschalten fehlgeschlagen: erst recht nicht „aus"
                              // anzeigen. Neu nachlesen, damit der Gründer sieht,
                              // ob der Zugang noch offen ist.
                              setCaldavReloadTick(n => n + 1);
                              setCaldavError(t('spaces.caldavFeedError'));
                            }
                          }}
                          aria-describedby={caldavError ? "caldav-absage-on" : undefined}
                          variant="soft"
                          tone="danger"
                          size="sm"
                          block
                          className="text-[12px]"
                        >
                          {t('spaces.caldavFeedDisable')}
                        </Button>
                        {caldavError && <InlineError id="caldav-absage-on">{caldavError}</InlineError>}
                      </div>
                    )}
                    <div className="bg-accent-soft border border-accent/30 rounded-xl p-3">
                      <p className="text-[10px] font-bold text-accent uppercase tracking-wider mb-1">{t('spaces.caldavFeedHowToTitle')}</p>
                      <p className="text-[11px] text-accent leading-relaxed whitespace-pre-line">
                        {t('spaces.caldavFeedHowToBody')}
                      </p>
                    </div>
                  </SettingsSection>

                  {/* ── QR-Code ── */}
                  <SettingsSection
                    id="invite"
                    icon={<QrCode size={16} aria-hidden="true" />}
                    title="QR-Code"
                    visible={canSeeSection("invite")}
                    isOpen={settingsInviteOpen}
                    onToggle={() => {
                      if (!settingsInviteOpen) handleOpenInvite();
                      else setSettingsInviteOpen(false);
                    }}
                  >
                            <div className="space-y-3">
                              {/* Rolle + Gültigkeit */}
                              <div className="flex gap-3">
                                <div className="flex-1 space-y-1.5">
                                  <label htmlFor="space-invite-role" className="text-[10px] font-medium text-fg-muted px-1 block">{t('spaces.inviteAs')}</label>
                                  <SelectField<SpaceRole>
                                    id="space-invite-role"
                                    value={inviteRole}
                                    onChange={r => { setInviteRole(r); regenerateInvite(r); }}
                                    size="sm"
                                    options={INVITABLE_ROLES.map(({ role }) => ({
                                      value: role,
                                      label: t(`spaces.role_${role}`),
                                    }))}
                                  />
                                </div>
                                {/* 1133i: Beim Vor-Ort-QR gibt es keine Laufzeit zu wählen — der
                                    Server deckelt sie auf zwei Minuten. Ein Auswahlfeld, das
                                    nichts bewirkt, wäre eine Behauptung ins Leere. */}
                                {!inviteQrOnly && (
                                <div className="flex-1 space-y-1.5">
                                  <label htmlFor="space-invite-ttl" className="text-[10px] font-medium text-fg-muted px-1 block">{t('spaces.inviteTtl')}</label>
                                  <SelectField
                                    id="space-invite-ttl"
                                    value={inviteTtlId}
                                    onChange={id => {
                                      if (id === "unlimited" && isHighRole(inviteRole)) return;
                                      setInviteTtlId(id);
                                      if (id !== "custom") regenerateInvite(undefined, id);
                                    }}
                                    size="sm"
                                    options={INVITE_TTLS.map(ttl => {
                                      const disabled = ttl.id === "unlimited" && isHighRole(inviteRole);
                                      return {
                                        value: ttl.id,
                                        disabled,
                                        label: `${t(`spaces.ttl_${ttl.id}`)}${disabled ? ` (${t('spaces.ttlMaxForRole')})` : ""}`,
                                      };
                                    })}
                                  />
                                </div>
                                )}
                              </div>

                              {/* Custom TTL */}
                              {inviteTtlId === "custom" && !inviteQrOnly && (
                                <div className="flex items-center gap-2">
                                  <NumberField
                                    ariaLabel={t('spaces.customTtlAria')}
                                    min={1}
                                    max={customTtlUnit === "hours" ? 720 : 365}
                                    value={customTtlValue.trim() === "" ? null : Number(customTtlValue)}
                                    onChange={n => setCustomTtlValue(n === null ? "" : String(n))}
                                    onBlur={() => regenerateInvite(undefined, "custom")}
                                    className="w-24"
                                  />
                                  <SelectField<"hours" | "days">
                                    value={customTtlUnit}
                                    onChange={u => { setCustomTtlUnit(u); setTimeout(() => regenerateInvite(undefined, "custom"), 0); }}
                                    ariaLabel={t('spaces.inviteTtl')}
                                    size="sm"
                                    className="w-auto"
                                    options={[
                                      { value: "hours", label: t('spaces.ttlHours') },
                                      { value: "days", label: t('spaces.ttlDays') },
                                    ]}
                                  />
                                </div>
                              )}

                              {isHighRole(inviteRole) && (
                                <p className="text-[10px] text-warning px-1">{t('spaces.ttlMaxForRole')}</p>
                              )}

                              {/* QR-Code — einheitliche Schablone (599i): QrCodeTile,
                                  Wert mit Typ-Kennzeichen AG1s gestempelt, damit der
                                  eine universelle Scanner die Haus-Einladung erkennt.
                                  inviteEncoded selbst bleibt bar (Teilen-Link/Kurzcode). */}
                              {inviteEncoded && (
                                <div className="flex flex-col items-center">
                                  <QrCodeTile value={stampAregoCode("space", inviteEncoded)} ariaLabel={t('spaces.qrInviteAria')} maxWidthClass="max-w-[220px]" />
                                  <div className="mt-2 flex items-center gap-1.5 text-xs text-fg-muted">
                                    <Clock size={12}  aria-hidden="true" />
                                    {/* 1133i: Beim Vor-Ort-QR deckelt der Server die Laufzeit
                                        auf zwei Minuten und erzwingt den einen Scan — die im
                                        Panel gewählte Frist gilt dort nicht und darf hier auch
                                        nicht behauptet werden. */}
                                    <span>{inviteQrOnly ? t('spaces.inviteQrOnlyValid') : t('spaces.inviteValidFor', { time: getInviteTtlLabel() })}</span>
                                  </div>
                                </div>
                              )}

                              {/* 1133i: Haus unter FSK 16 — statt des Kurzcodes die Erklärung,
                                  warum es hier nichts zum Abtippen und nichts zum Teilen gibt,
                                  und der Weg zu einem frischen QR. Kein Timer, der von selbst
                                  nachlädt: das Signieren kostet bei einem Touch-Konto jedes Mal
                                  einen Fingerabdruck (siehe registerInviteToRegistry). */}
                              {inviteQrOnly ? (
                                <div className="bg-surface border border-line rounded-2xl p-3">
                                  <div className="flex items-center gap-1.5 mb-2">
                                    <Hash size={13} className="text-accent"  aria-hidden="true" />
                                    <span className="text-xs font-semibold text-fg">{t('spaces.inviteQrOnlyTitle')}</span>
                                  </div>
                                  <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.inviteQrOnlyHint')}</p>
                                  {/* 1173: Derselbe Fehl-Pfad wie beim Kurzcode — hier stand
                                      bisher gar nichts, der QR blieb einfach aus. Der Knopf
                                      darunter ist der Weg zurück, der Grund gehört daneben. */}
                                  {inviteCodeError && !inviteCodeLoading && (
                                    <p className="text-[11px] text-warning leading-relaxed mt-2" role="status" aria-live="polite">
                                      {t(inviteCodeError === "sign" ? 'spaces.inviteErrSign'
                                        : inviteCodeError === "denied" ? 'spaces.inviteErrDenied'
                                        : inviteCodeError === "retry" ? 'spaces.inviteErrRetry'
                                        : 'spaces.inviteErrOffline')}
                                    </p>
                                  )}
                                  {inviteCodeLoading ? (
                                    <div className="flex justify-center py-2">
                                      <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                                    </div>
                                  ) : (
                                    <Button
                                      onClick={() => regenerateInvite()}
                                      variant="soft"
                                      className="w-full mt-2.5 font-bold"
                                    >
                                      <RotateCcw size={14}  aria-hidden="true" />
                                      {t('spaces.inviteQrOnlyRenew')}
                                    </Button>
                                  )}
                                </div>
                              ) : (
                              <div className="bg-surface border border-line rounded-2xl p-3">
                                <div className="flex items-center justify-between mb-2">
                                  <div className="flex items-center gap-1.5">
                                    <Hash size={13} className="text-accent"  aria-hidden="true" />
                                    <span className="text-xs font-semibold text-fg">{t('spaces.inviteShortCodeTitle')}</span>
                                    {/* 1173: Hier stand fest verdrahtet „— 1h gültig, einmalig".
                                        Beide Hälften waren falsch: die Frist wählt der Nutzer
                                        selbst (sie steht als `inviteValidFor` über dem QR), und
                                        `singleUse` ist in diesem Zweig immer `false` — der Server
                                        löscht den Code beim Nachschlagen nur, wenn `single_use`
                                        gesetzt ist, und das ist er nur beim Vor-Ort-QR. Ein Code,
                                        den man für einmalig hält, wird sorgloser weitergereicht
                                        als einer, von dem man weiß, dass er offen bleibt. */}
                                    <span className="text-[10px] text-fg-muted">{t('spaces.inviteShortCodeMultiUse')}</span>
                                  </div>
                                </div>
                                {inviteCodeLoading ? (
                                  <div className="flex justify-center py-2">
                                    <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
                                  </div>
                                ) : inviteShortCode ? (
                                  <div className="flex items-center justify-between bg-background rounded-xl px-4 py-2.5">
                                    <span className="text-xl font-mono font-bold tracking-[0.3em] text-accent">{inviteShortCode}</span>
                                    <button
                                      onClick={async () => {
                                        await navigator.clipboard.writeText(inviteShortCode);
                                        setInviteCodeCopied(true);
                                        setTimeout(() => setInviteCodeCopied(false), 2000);
                                      }}
                                      className="p-1.5 text-fg-muted hover:text-fg hover:bg-surface-2 rounded-lg transition-all"
                                    >
                                      {inviteCodeCopied ? <Check size={14} className="text-accent"  aria-hidden="true" /> : <Copy size={14}  aria-hidden="true" />}
                                    </button>
                                  </div>
                                ) : inviteCodeError ? (
                                  /* 1173: Der Grund steht dort, wo es nicht ging, und sagt, wer
                                     ihn auflösen kann (P14). Vorher stand hier für JEDEN Fehler
                                     „Server nicht erreichbar" — seit 1137 signiert diese Funktion
                                     vorher, und ein abgebrochener Fingerabdruck landete in
                                     derselben Zeile. Ohne Grund kein Text: solange nichts
                                     versucht wurde, wird auch nichts behauptet. */
                                  <div className="space-y-2">
                                    {/* R5: Der Grund taucht erst nach dem Fehlschlag auf — ohne
                                        Live-Bereich bliebe er beim Vorlesen unbemerkt, und der
                                        Schirm zeigte einfach nichts an. */}
                                    <p className="text-[11px] text-warning text-center leading-relaxed" role="status" aria-live="polite">
                                      {t(inviteCodeError === "sign" ? 'spaces.inviteErrSign'
                                        : inviteCodeError === "denied" ? 'spaces.inviteErrDenied'
                                        : inviteCodeError === "retry" ? 'spaces.inviteErrRetry'
                                        : 'spaces.inviteErrOffline')}
                                    </p>
                                    <Button onClick={() => regenerateInvite()} variant="soft" className="w-full font-bold">
                                      <RotateCcw size={14}  aria-hidden="true" />
                                      {t('spaces.inviteRetry')}
                                    </Button>
                                  </div>
                                ) : null}
                              </div>
                              )}

                              {/* Teilen + Deaktivieren */}
                              <div className="flex gap-2">
                                {/* 1133i: Beim Vor-Ort-QR gibt es kein Teilen. Ein Link oder ein
                                    kopierter Token ist genau die Weiterreichung, die hier nicht
                                    sein darf — der QR wird in Person gezeigt, sonst gar nicht. */}
                                {!inviteQrOnly && (
                                <Button
                                  onClick={async () => {
                                    if (navigator.share) {
                                      try {
                                        await navigator.share({ title: selectedSpace.name, text: t('spaces.inviteShareText', { name: selectedSpace.name }), url: `https://aregoland.de/?invite=${encodeURIComponent(inviteEncoded)}` });
                                      } catch { /* cancelled */ }
                                    } else {
                                      await navigator.clipboard.writeText(inviteEncoded);
                                    }
                                  }}
                                  className="flex-1 font-bold"
                                >
                                  <Share2 size={16}  aria-hidden="true" />
                                  {t('common.share')}
                                </Button>
                                )}
                                <Button
                                  onClick={() => { setInviteEncoded(""); setInviteShortCode(""); setInviteCodeError(null); setSettingsInviteOpen(false); }}
                                  variant="soft"
                                  tone="danger"
                                  className={inviteQrOnly ? "flex-1 font-bold" : undefined}
                                  aria-label={t('common.cancel')}
                                >
                                  {/* 1133i: Ohne den Teilen-Knopf daneben steht dieser hier
                                      allein in der Reihe — dann trägt er seinen Namen sichtbar
                                      statt nur als Vorlese-Beschriftung. */}
                                  <X size={14}  aria-hidden="true" />
                                  {inviteQrOnly && t('common.cancel')}
                                </Button>
                              </div>
                            </div>
                  </SettingsSection>
                    </div>
                  </div>
                  )}

                  {/* ━━ Gruppe 3: FSK ━━ */}
                  {myRole === "founder" && (
                    <div>
                      <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupFsk')}</p>
                      <div className="rounded-2xl overflow-hidden border border-line divide-y divide-line">
                        <SettingsSection id="spaceFsk" icon={<Shield size={16} aria-hidden="true" />} title={t('spaces.protectionRequestTitle')} visible={myRole === "founder"} isOpen={settingsOpen["spaceFsk"] ?? false} onToggle={() => toggleSection("spaceFsk")}>
                          <div className="space-y-4">
                            {/* 1266: Aktueller Status aller Schutz-Schalter — kompakte Übersicht */}
                            <div className="bg-background rounded-xl p-3 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-fg-muted">FSK-Stufe</span>
                                {/* 1140: Die Stufe ist eine Menge — sie steht auch
                                    als Menge da. Ohne Freigabe unverändert „FSK 18";
                                    mit Freigabe liest der Gründer hier das Ergebnis
                                    seines Antrags, statt nur auf die E-Mail
                                    angewiesen zu sein. */}
                                <span className="font-medium text-fg">FSK {spaceFskLevels(selectedSpace).join(', ')}</span>
                              </div>
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-fg-muted">FSK-Modul</span>
                                <span className="font-medium text-fg">{(selectedSpace.features?.fsk ?? true) ? '✓ an' : '✕ aus'}</span>
                              </div>
                            </div>

                            {/* 1134a: Freigabe ist mit dem Gründer-Wechsel erloschen.
                                Steht ÜBER der Erklärung und dem Formular — es ist die
                                Antwort auf „warum ist mein Haus plötzlich FSK 18". */}
                            {fskApprovalRevoked && (
                              <NoticeBox tone="warning">{t('spaces.fskApprovalRevoked')}</NoticeBox>
                            )}

                            {/* Erklaerung */}
                            <div className="bg-warning-soft border border-warning/30 rounded-xl p-3">
                              <p className="text-xs text-warning leading-relaxed">{t('spaces.protectionExplanation')}</p>
                            </div>

                            {/* Antrag-Formular */}
                            {!fskAntragSent && (
                              <div className="space-y-3">
                                <p className="text-xs font-medium text-fg-muted uppercase tracking-wider">{t('spaces.protectionApplicationTitle')}</p>

                                {/* Schalter-Picker */}
                                <div className="space-y-1">
                                  <label htmlFor="spaceProtectionField" className="text-[11px] text-fg-muted">{t('spaces.protectionFieldLabel')}</label>
                                  {/* Auswahl-FELD statt Pillen-Reihe (0.1.32): die
                                      beiden Beschriftungen („FSK-Modul ausschalten")
                                      reissen auf 375 px die einzeilige Pillen-Reihe.
                                      Die früheren Knöpfe massen mit `py-2` ausserdem
                                      nur 30 px statt des 44er-Tap-Ziels. */}
                                  <SelectField
                                    id="spaceProtectionField"
                                    value={protectionField}
                                    onChange={setProtectionField}
                                    options={[
                                      { value: "fsk" as ProtectionField, label: t('spaces.protectionFieldFsk') },
                                      { value: "featureFsk" as ProtectionField, label: t('spaces.protectionFieldFeatureFsk') },
                                    ]}
                                    size="sm"
                                  />
                                </div>

                                {/* Zielwert je nach Schalter */}
                                <div className="space-y-1">
                                  <label className="text-[11px] text-fg-muted">
                                    {protectionField === "fsk" ? t('spaces.protectionTargetFskLabel') : t('spaces.protectionTargetLabel')}
                                  </label>
                                  {protectionField === "fsk" && (
                                    /* 1156: Mehrfachauswahl (0.1.38) statt der Auswahl-Pillen
                                       — die Stufen sind einzeln ankreuzbar, und der
                                       Sammel-Schalter ist der Weg „alle auf einmal".
                                       Angeboten wird nur, was die Gründungs-Stufe des
                                       Hauses hergibt; was darüber liegt, erscheint gar
                                       nicht (Katalog-Regel 1: kein ausgegrauter Knopf,
                                       kein Hinweis auf Verborgenes). Kennt dieses Gerät
                                       die Obergrenze noch nicht (der Anker hat noch nicht
                                       geantwortet), steht dort, was das Haus schon hat —
                                       ein Rückfall auf „alle fünf" böte in diesem Fenster
                                       einem Kind FSK 18 an (S10). */
                                    <>
                                      <MultiSelect<FskLevel>
                                        options={fskAntragAngebot.map(level => ({
                                          value: level,
                                          label: `FSK ${level}`,
                                        }))}
                                        value={fskAntragGewaehlt}
                                        onChange={setFskAntragStufen}
                                        ariaLabel={t('spaces.protectionTargetFskLabel')}
                                        form="pills"
                                        selectAll
                                        // Kein `count` als Name: der löst im i18n die
                                        // Mehrzahl-Nachschlage aus (`…_one`/`…_other`),
                                        // und dieser Satz hat keine Mehrzahl-Formen.
                                        summary={t('spaces.protectionTargetFskSummary', {
                                          selected: fskAntragGewaehlt.length,
                                          total: fskAntragAngebot.length,
                                        })}
                                      />
                                      <p className="text-[11px] text-fg-muted">{t('spaces.protectionTargetFskHint')}</p>
                                    </>
                                  )}
                                  {protectionField === "featureFsk" && (
                                    <div className="bg-surface rounded-xl px-3 py-2 text-xs text-fg-muted">{t('spaces.protectionTargetFeatureOff')}</div>
                                  )}
                                </div>

                                {/* Institutions-Felder */}
                                <TextField
                                  value={fskAntragInstitution}
                                  onChange={setFskAntragInstitution}
                                  label={t('spaces.fskInstitution')}
                                  placeholder={t('spaces.fskInstitutionPlaceholder')}
                                  size="sm"
                                />
                                <TextField
                                  value={fskAntragWebsite}
                                  onChange={setFskAntragWebsite}
                                  label={t('spaces.fskWebsite')}
                                  placeholder="https://..."
                                  inputMode="url"
                                  autoComplete="url"
                                  size="sm"
                                />
                                <TextField
                                  value={fskAntragEmail}
                                  onChange={setFskAntragEmail}
                                  label={t('spaces.fskEmail')}
                                  placeholder="kontakt@institution.de"
                                  inputMode="email"
                                  autoComplete="email"
                                  size="sm"
                                  // 1103p: Formfehler direkt AM Feld sagen, nicht erst als
                                  // Absage nach dem Absenden — sonst muss der Gründer raten,
                                  // welches der Felder gemeint ist. Erst ab dem ersten
                                  // Tippen, damit das leere Formular nicht sofort rot ist.
                                  error={fskAntragEmailError ?? undefined}
                                />
                                <TextField
                                  form="multiline"
                                  value={protectionJustification}
                                  onChange={setProtectionJustification}
                                  label={t('spaces.protectionJustification')}
                                  placeholder={t('spaces.protectionJustificationPlaceholder')}
                                  rows={3}
                                  size="sm"
                                />

                                <Button
                                  disabled={!fskAntragInstitution.trim() || !fskAntragEmail.trim() || !!fskAntragEmailError || !protectionJustification.trim() || fskAntragSubmitting || (protectionField === "fsk" && fskAntragGewaehlt.length === 0)}
                                  block
                                  // Wer später zum Knopf zurückkehrt, hört sonst nur
                                  // „Antrag senden" und nicht, warum es beim letzten
                                  // Mal nicht ging — die Ansage ist einmalig, die
                                  // Zeile bleibt (0.1.56).
                                  aria-describedby={fskAntragError ? "fsk-antrag-absage" : undefined}
                                  onClick={async () => {
                                    // 1266: Generisches Issue-Schema. `field` ist der Schutz-Schalter,
                                    // `target_value` der Wunsch-Wert (FSK-Stufe / "off").
                                    //
                                    // 1103a: Das Issue legt der SERVER an (`/space-protection-request`),
                                    // nicht mehr der Browser. Vorher rief die App die Forgejo-API direkt
                                    // mit `window.__AREGO_FORGEJO_TOKEN` — eine Variable, die nirgends
                                    // gesetzt wird. Der Aufruf schlug immer fehl, der Rückfall öffnete
                                    // nur ein vorausgefülltes Formular-Fenster (in der eigenen App ohne
                                    // Wirkung), und „Antrag gesendet" wurde trotzdem gemeldet. Es ist
                                    // nie ein Antrag angekommen. Jetzt entscheidet die Server-Antwort,
                                    // ob der Erfolgs-Zustand gesetzt wird.
                                    if (fskAntragSubmitting) return;
                                    // 1206: Ohne eigene Identität gibt es keine
                                    // Unterschrift — und ohne Konto auch kein Haus,
                                    // dessen Gründer man wäre. Der Knopf steht dann
                                    // gar nicht da; die Abfrage ist nur der Riegel
                                    // davor, damit unten nichts Ungesichertes rausgeht.
                                    if (!identity) return;
                                    // Die alte Absage geht, BEVOR es erneut losläuft
                                    // — sonst stünde beim zweiten Versuch noch der
                                    // Grund des ersten da (0.1.56).
                                    setFskAntragError(null);
                                    setFskAntragSubmitting(true);
                                    try {
                                      const result = await submitSpaceProtectionRequest({
                                        space_id: selectedSpace.id,
                                        // 1206: Der Antrag ist jetzt gründer-signiert, und
                                        // unterschreiben können wir nur mit der EIGENEN
                                        // Identität — darum steht hier `identity.deviceId`
                                        // statt der lokal gemerkten `founderId`. Für einen
                                        // Gründer ist das dieselbe ID (die Sektion ist
                                        // gründer-only); laufen die beiden auseinander,
                                        // sagt der Server das ehrlich, statt eine fremde
                                        // Kennung unbewiesen durchzuwinken.
                                        gruender_id: identity.deviceId,
                                        field: protectionField,
                                        // 1156: Die Menge geht KANONISCH raus — aufsteigend,
                                        // doppelfrei, mit Komma verbunden („0,6,12"). Der
                                        // Server nimmt nur diese Schreibweise an: sein
                                        // Zielwert landet in der Betreffzeile des Issues,
                                        // dort darf nichts Unvorhergesehenes stehen.
                                        target_value: protectionField === "fsk" ? fskAntragGewaehlt.join(",") : "off",
                                        institution: fskAntragInstitution.trim(),
                                        email: fskAntragEmail.trim(),
                                        justification: protectionJustification.trim(),
                                        space_name: selectedSpace.name,
                                        website: fskAntragWebsite.trim(),
                                        al_id: loadAlId() ?? undefined,
                                        version: window.__APP_VERSION ?? '',
                                        platform: /Mobi|Android/i.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
                                      }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                                      if (result.ok) {
                                        setFskAntragSent(true);
                                        // Kein Erfolgs-Toast (0.1.20): das Formular
                                        // weicht der Bestätigungs-Box „Antrag
                                        // gesendet" — der geänderte Zustand IST die
                                        // Rückmeldung, und er bleibt stehen.
                                      } else {
                                        // 1103p: Jede Absage nennt den Grund. Vorher fielen alle
                                        // Fälle außer der Bremse in EINEN Satz („konnte nicht
                                        // gesendet werden"), und der Gründer musste raten, was
                                        // er ändern soll — Aras hat daraufhin die E-Mail
                                        // geändert, ohne zu wissen, ob sie überhaupt schuld war.
                                        // Getrennt wird auch: liegt es an einer Eingabe (dann
                                        // sagen wir welche) oder an uns (dann sagen wir das).
                                        const feldNamen: Record<string, string> = {
                                          institution: t('spaces.fskInstitution'),
                                          email: t('spaces.fskEmail'),
                                          justification: t('spaces.protectionJustification'),
                                        };
                                        const genannt = (result.fields ?? [])
                                          .map(f => feldNamen[f])
                                          .filter(Boolean)
                                          .join(', ');
                                        const meldung =
                                          result.error === 'rate_limited' ? t('spaces.protectionRequestRateLimited') :
                                          result.error === 'invalid_email' ? t('spaces.protectionEmailInvalid') :
                                          result.error === 'missing_fields' && genannt ? t('spaces.protectionRequestMissing', { fields: genannt }) :
                                          result.error === 'network_error' ? t('spaces.protectionRequestNoConnection') :
                                          result.error === 'invalid_field' || result.error === 'invalid_target'
                                            ? t('spaces.protectionRequestInvalidTarget') :
                                          // 1206: Der Gründer-Nachweis hat nicht getragen. Für
                                          // einen echten Gründer bleibt genau ein Grund übrig:
                                          // der Server kennt sein Haus noch nicht (die
                                          // Anker-Zeile entsteht beim Öffnen des Hauses mit
                                          // Internet). Das ist behebbar, also sagen wir wie —
                                          // ein „geht nicht" ohne Grund ist keine Antwort (P14).
                                          result.error === 'not_space_founder'
                                          || result.error === 'signature_required'
                                          || result.error === 'invalid_signature'
                                          || result.error === 'timestamp_skew'
                                            ? t('spaces.protectionRequestNotFounder')
                                            // Rest sind Server-/Forgejo-Störungen: nicht seine
                                            // Schuld, also auch nicht nach einer Änderung an den
                                            // Feldern verlangen. Der Code steht dabei, damit ein
                                            // Screenshot uns weiterhilft.
                                            : t('spaces.protectionRequestServerProblem', { code: result.error });
                                        setFskAntragError(meldung);
                                      }
                                    } finally {
                                      setFskAntragSubmitting(false);
                                    }
                                  }}
                                >
                                  <Send size={14}  aria-hidden="true" />
                                  {t('spaces.fskSendApplication')}
                                </Button>
                                {fskAntragError && (
                                  <InlineError id="fsk-antrag-absage">{fskAntragError}</InlineError>
                                )}
                              </div>
                            )}

                            {fskAntragSent && (
                              <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 flex gap-2">
                                <Check size={16} className="text-accent shrink-0 mt-0.5"  aria-hidden="true" />
                                <p className="text-xs text-accent">{t('spaces.fskApplicationSent')}</p>
                              </div>
                            )}

                            {/* 366ad: Kein Selbst-Freischalten mehr (Code/Token raus).
                                Nach geprüftem Antrag setzt die Kommandozentrale die
                                Altersfreigabe zentral — der Gründer muss nichts eingeben. */}
                            <div className="space-y-2 pt-2 border-t border-line">
                              <p className="text-[11px] text-fg-muted">{t('spaces.fskManualHint')}</p>
                            </div>
                          </div>
                        </SettingsSection>
                      </div>
                    </div>
                  )}

                  {/* ━━ Gruppe 4: Verwaltung ━━
                      221b Befund 2: nodes + storage sind beide founder/admin —
                      Gruppe nur für diese Rollen rendern. */}
                  {(myRole === "founder" || myRole === "admin") && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupManagement')}</p>
                    <div className="rounded-2xl overflow-hidden border border-line divide-y divide-line">
                  {/* Mitglieder-Verwaltung lebt seit 1159a im Mitglieder-Tab (Manager-Pattern). */}

                  {/* ── Knoten (1217c, Card 6.73 Sub c) ── */}
                  <div>
                  <SettingsSection
                    id="nodes"
                    icon={<Network size={16} aria-hidden="true" />}
                    title={t('spaces.nodesTitle')}
                    visible={myRole === "founder" || myRole === "admin"}
                    isOpen={settingsOpen["nodes"] ?? false}
                    onToggle={() => toggleSection("nodes")}
                  >
                    {(() => {
                      const filter = nodesFilter.trim().toLowerCase();
                      const filtered = filter.length === 0
                        ? spaceNodes
                        : spaceNodes.filter(n =>
                            n.label.toLowerCase().includes(filter) ||
                            n.id.toLowerCase().includes(filter)
                          );
                      const roomNameById = new Map((selectedSpace.rooms ?? []).map(r => [r.id, r.name]));
                      return (
                        <div className="bg-surface rounded-xl border border-line p-4 space-y-3">
                          <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.nodesDesc')}</p>

                          <div className="flex gap-2">
                            <TextField
                              form="search"
                              value={nodesFilter}
                              onChange={setNodesFilter}
                              placeholder={t('spaces.nodesSearchPlaceholder')}
                              ariaLabel={t('spaces.nodesSearchAria')}
                              size="sm"
                              className="flex-1"
                            />
                            <Button
                              onClick={() => {
                                setAddNodeToken("");
                                setAddNodeLabel("");
                                setAddNodeScopeMode("all");
                                setAddNodeRoomIds(new Set());
                                setAddNodeError(null);
                                setShowAddNodeDialog(true);
                              }}
                              aria-label={t('spaces.nodesAddAria')}
                            >
                              <Plus size={16} aria-hidden="true" />
                              <span className="hidden sm:inline">{t('spaces.nodesAdd')}</span>
                            </Button>
                          </div>

                          {nodesLoading && spaceNodes.length === 0 ? (
                            <p className="text-xs text-fg-muted italic">{t('spaces.nodesLoading')}</p>
                          ) : filtered.length === 0 ? (
                            <p className="text-xs text-fg-muted italic">
                              {nodesFilter.trim() ? t('spaces.nodesNoMatch') : t('spaces.nodesEmpty')}
                            </p>
                          ) : (
                            <ul className="space-y-2" role="list">
                              {filtered.map(node => {
                                const online = isNodeOnline(node);
                                const scope = node.scoped_rooms.length === 0
                                  ? t('spaces.nodesScopeAll')
                                  : node.scoped_rooms
                                      .map(rid => roomNameById.get(rid) ?? rid)
                                      .join(", ");
                                const labelText = node.label || t('spaces.nodesUnnamed');
                                return (
                                  <li
                                    key={node.id}
                                    className="bg-background rounded-xl border border-line p-3 flex items-start gap-3"
                                  >
                                    <span
                                      role="img"
                                      aria-label={online ? t('spaces.nodesStatusOnline') : t('spaces.nodesStatusOffline')}
                                      className={`mt-1.5 block w-2.5 h-2.5 rounded-full shrink-0 ${online ? 'bg-accent' : 'bg-surface-2'}`}
                                    />
                                    <div className="flex-1 min-w-0 space-y-0.5">
                                      <p className="text-sm font-medium text-fg truncate">{labelText}</p>
                                      <p className="text-[10px] text-fg-muted truncate font-mono">{node.id}</p>
                                      <p className="text-[11px] text-fg-muted truncate">
                                        <span className="text-fg-muted">{t('spaces.nodesScopeLabel')}:</span> {scope}
                                      </p>
                                    </div>
                                    <Button
                                      type="button"
                                      onClick={() => setRevokeNodeId(node.id)}
                                      aria-label={t('spaces.nodesRevokeAria', { label: labelText })}
                                      variant="soft"
                                      tone="danger"
                                      size="icon"
                                      className="shrink-0"
                                    >
                                      <Trash2 size={16} aria-hidden="true" />
                                    </Button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}

                          <p className="text-[10px] text-fg-muted leading-relaxed">{t('spaces.nodesPairingHint')}</p>
                        </div>
                      );
                    })()}
                  </SettingsSection>
                  </div>

                  {/* 536p: Die alte „Speicher-Anbieter"-Section (1217e/1227e,
                      nur-Anzeige über GET /space-storage-provider) ist raus —
                      der Endpunkt und die server-gehaltenen Speicher-Zugangs-
                      daten sind entfernt. Den Anhang-Speicher legt der Verwalter
                      jetzt über SpaceAttachmentStorageSection fest (536k,
                      HausSettingsTab); der Per-Ordner-Speicher der Haus-Wolke
                      lebt im „Dateien"-Tab. */}
                    </div>
                  </div>
                  )}

                  {/* ━━ Gruppe 4.5: Raum-Abo — nur Gründer ━━
                      Stillgelegt: der ganze Abschnitt (Status, Verlängern-
                      Regler, Einzahlen, Gutschein) hängt an
                      PAY_ENFORCEMENT_ENABLED und ist aus. Solange das so ist,
                      steht hier nichts über Preise (Grundsatz P8). */}
                  {PAY_ENFORCEMENT_ENABLED && myRole === "founder" && (() => {
                    const payState = ensureSpacePayState(selectedSpace);
                    const status = effectiveSpacePayStatus(payState);
                    const graceDays = spaceGraceDaysRemaining(payState);
                    const deleteDays = spaceDeleteDaysRemaining(payState);
                    return (
                      <div>
                        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupRoomSub')}</p>
                        <div className="rounded-2xl overflow-hidden border border-line">
                          <SettingsSection id="roomsub" icon={<Euro size={16} aria-hidden="true" />} title={t('spaces.roomSubTitle')} visible={true} isOpen={settingsOpen["roomsub"] ?? false} onToggle={() => toggleSection("roomsub")}>
                            <div className="space-y-3">
                              {/* Status-Block */}
                              <div className="bg-surface rounded-xl border border-line p-3 space-y-2">
                                {status === "trial" && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-accent" />
                                    <div>
                                      <p className="text-sm font-medium text-accent">{t('spaces.roomSubStatusTrial')}</p>
                                      <p className="text-xs text-fg-muted">
                                        {payState.paidUntil
                                          ? t('spaces.roomSubTrialRemaining', { days: daysUntilIso(payState.paidUntil), date: formatPayDateDE(payState.paidUntil) })
                                          : t('spaces.roomSubTrialActive')}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                {status === "active" && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-accent" />
                                    <div>
                                      <p className="text-sm font-medium text-accent">{t('spaces.roomSubStatusActive')}</p>
                                      <p className="text-xs text-fg-muted">
                                        {payState.paidUntil
                                          ? t('spaces.roomSubPaidUntil', { date: formatPayDateDE(payState.paidUntil) })
                                          : t('spaces.roomSubStatusActive')}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                {status === "grace" && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-warning" />
                                    <div>
                                      <p className="text-sm font-medium text-warning">{t('spaces.roomSubStatusGrace')}</p>
                                      <p className="text-xs text-warning">{t('spaces.roomSubGraceWarn', { days: graceDays })}</p>
                                    </div>
                                  </div>
                                )}
                                {(status === "suspended" || status === "deleted_pending") && (
                                  <div className="flex items-center gap-3">
                                    <div className="w-2.5 h-2.5 rounded-full bg-danger" />
                                    <div>
                                      <p className="text-sm font-medium text-danger">{t('spaces.roomSubStatusSuspended')}</p>
                                      <p className="text-xs text-danger">{t('spaces.roomSubSuspendedWarn', { days: deleteDays })}</p>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Auto-Renew-Regler */}
                              <div className="flex items-center justify-between bg-surface rounded-xl border border-line p-3">
                                <div>
                                  <p className="text-sm font-medium">{t('spaces.roomSubAutoRenew')}</p>
                                  <p className="text-[10px] text-fg-muted">{t('spaces.roomSubAutoRenewDesc')}</p>
                                </div>
                                <Toggle
                                  checked={!!payState.autoRenew}
                                  tone="amber"
                                  aria-label={t('spaces.roomSubAutoRenew')}
                                  onChange={async () => {
                                    const next = !payState.autoRenew;
                                    const updated = { ...selectedSpace, autoRenew: next };
                                    updateSpace(updated);
                                    if (identity) {
                                      const state = await setSpaceAutoRenew(selectedSpace.id, identity.deviceId, next, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                                      if (state) {
                                        updateSpace({
                                          ...updated,
                                          paidUntil: state.paid_until,
                                          autoRenew: state.auto_renew,
                                          payStatus: state.pay_status as SpacePayStatus,
                                        });
                                      }
                                    }
                                  }}
                                />
                              </div>

                              {/* Top-Up-Button */}
                              <Button
                                variant="warn"
                                block
                                onClick={async () => {
                                  if (!identity) return;
                                  setTopUpError(null);
                                  const local = applyTopUpToSpacePayState(payState);
                                  const optimistic = {
                                    ...selectedSpace,
                                    paidUntil: local.paidUntil,
                                    autoRenew: local.autoRenew,
                                    payStatus: local.payStatus,
                                  };
                                  updateSpace(optimistic);
                                  const state = await paySpaceSubscription(selectedSpace.id, identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                                  if (state) {
                                    updateSpace({
                                      ...optimistic,
                                      paidUntil: state.paid_until,
                                      autoRenew: state.auto_renew,
                                      payStatus: state.pay_status as SpacePayStatus,
                                    });
                                    // Kein Erfolgs-Toast: die Karte darüber zeigt
                                    // das neue Datum „bezahlt bis …".
                                  } else {
                                    setTopUpError(t('spaces.roomSubTopUpFailed'));
                                  }
                                }}
                                aria-describedby={topUpError ? "aufladen-absage" : undefined}
                                className="text-sm"
                              >
                                <Euro size={16} aria-hidden="true" />
                                {t('spaces.roomSubTopUpNow', { price: PAY_TOP_UP_PRICE })}
                              </Button>
                              {topUpError && <InlineError id="aufladen-absage">{topUpError}</InlineError>}

                              {/* Voucher-Stub (9.3) — 341a: Variante B. Sichtbar,
                                  aber als "Bald verfügbar" deaktiviert (Eingabe
                                  und Knopf inaktiv), bis die Einlöse-Funktion
                                  gebaut ist. Kein toter Knopf mehr. */}
                              <div className="bg-surface rounded-xl border border-line p-3 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">{t('spaces.roomSubVoucher')}</p>
                                  <span className="px-2 py-0.5 rounded-full bg-surface border border-line text-[10px] font-medium text-fg-muted">{t('spaces.comingSoon')}</span>
                                </div>
                                <p className="text-[10px] text-fg-muted">{t('spaces.roomSubVoucherDesc')}</p>
                                <div className="flex gap-2">
                                  <TextField
                                    value={roomVoucherCode}
                                    onChange={v => setRoomVoucherCode(v.toUpperCase())}
                                    ariaLabel={t('spaces.roomSubVoucher')}
                                    placeholder={t('spaces.roomSubVoucherPlaceholder')}
                                    disabled
                                    size="sm"
                                    className="flex-1"
                                  />
                                  <Button
                                    variant="warn"
                                    size="sm"
                                    disabled
                                    aria-label={t('spaces.roomSubRedeemSoon')}
                                    title={t('spaces.roomSubRedeemSoon')}
                                    className="text-xs"
                                  >
                                    {t('spaces.roomSubRedeem')}
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </SettingsSection>
                        </div>
                      </div>
                    );
                  })()}

                  {/* ━━ Gruppe 5: Sicherheit ━━
                      221b Befund 2: heirs/transfer/löschen sind alle Gründer-only
                      (Löschen seit 221b Befund 1) — Gruppe nur für Gründer. */}
                  {myRole === "founder" && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest px-2 mb-2">{t('spaces.settingsGroupSecurity')}</p>
                    <div className="rounded-2xl overflow-hidden border border-line divide-y divide-line">
                  {/* Aufgabe 1173a: Erbfolge-Section (nur Gründer). Pflegt
                      sortierte Admin-Liste + Inaktivitäts-Tage. */}
                  <div>
                  <SettingsSection id="heirs" icon={<Users size={16} aria-hidden="true" />} title={t('spaces.heirsTitle')} visible={myRole === "founder"} isOpen={settingsOpen["heirs"] ?? false} onToggle={() => toggleSection("heirs")}>
                    {(() => {
                      const adminIds = selectedSpace.members
                        .filter(m => m.role === "admin")
                        .map(m => m.deviceId);
                      const adminSet = new Set(adminIds);
                      const currentOrder = (selectedSpace.heirOrder ?? []).filter(id => adminSet.has(id));
                      const missing = adminIds.filter(id => !currentOrder.includes(id));
                      const effective = [...currentOrder, ...missing];
                      const days = selectedSpace.inactivitySuccessionDays ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS;
                      const updateHeirOrder = (next: string[]) => {
                        updateSpace({ ...selectedSpace, heirOrder: next });
                      };
                      const moveUp = (idx: number) => {
                        if (idx === 0) return;
                        const next = [...effective];
                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                        updateHeirOrder(next);
                      };
                      const moveDown = (idx: number) => {
                        if (idx >= effective.length - 1) return;
                        const next = [...effective];
                        [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                        updateHeirOrder(next);
                      };
                      const setDays = (val: number) => {
                        const clamped = Math.max(1, Math.min(3650, Math.round(val)));
                        updateSpace({ ...selectedSpace, inactivitySuccessionDays: clamped });
                      };
                      const goneAction = normalizeFounderGoneAction(selectedSpace.founderGoneAction);
                      const heirMode = normalizeHeirMode(selectedSpace.heirEligibility);
                      const setGoneAction = (next: FounderGoneAction) => {
                        if (next === goneAction) return;
                        updateSpace({ ...selectedSpace, founderGoneAction: next });
                        // Der Server entscheidet danach im Moment der Konto-Löschung und
                        // kennt die Haus-Daten nicht — die Wahl muss zu ihm. Klappt der
                        // Aufruf gerade nicht (offline), holt der Nachfolge-Takt ihn nach.
                        if (!identity) return;
                        try {
                          maybeMirrorFounderGoneAction(selectedSpace.id, identity.deviceId, next, {
                            signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk,
                          }).catch(() => {});
                        } catch { /* ohne Signier-Schlüssel bleibt die lokale Wahl stehen */ }
                      };
                      const setHeirMode = (next: HeirMode) => {
                        if (next === heirMode) return;
                        updateSpace({ ...selectedSpace, heirEligibility: next });
                      };
                      return (
                        <div className="bg-surface rounded-xl border border-warning/30 p-4 space-y-3">
                          <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.heirsDesc')}</p>

                          <div className="space-y-2">
                            <p className="text-xs font-semibold text-fg">{t('spaces.founderGoneTitle')}</p>
                            <RadioCardGroup<FounderGoneAction>
                              ariaLabel={t('spaces.founderGoneTitle')}
                              value={goneAction}
                              onChange={setGoneAction}
                              options={[
                                {
                                  value: "transfer",
                                  label: t('spaces.founderGoneTransfer'),
                                  description: t('spaces.founderGoneTransferDesc', { grace: HEIR_GRACE_DAYS, window: HEIR_WINDOW_DAYS }),
                                },
                                {
                                  value: "dissolve",
                                  label: t('spaces.founderGoneDissolve'),
                                  description: t('spaces.founderGoneDissolveDesc'),
                                },
                              ]}
                            />
                            {goneAction === "dissolve" && (
                              <NoticeBox tone="warning">{t('spaces.founderGoneDissolveWarn')}</NoticeBox>
                            )}
                          </div>

                          <div className="pt-2 border-t border-line space-y-2">
                            <p className="text-xs font-semibold text-fg">{t('spaces.heirEligibilityTitle')}</p>
                            <RadioCardGroup<HeirMode>
                              ariaLabel={t('spaces.heirEligibilityTitle')}
                              value={heirMode}
                              onChange={setHeirMode}
                              options={[
                                {
                                  value: "listThenAdmins",
                                  label: t('spaces.heirEligibilityListThenAdmins'),
                                  description: t('spaces.heirEligibilityListThenAdminsDesc'),
                                },
                                {
                                  value: "listOnly",
                                  label: t('spaces.heirEligibilityListOnly'),
                                  description: t('spaces.heirEligibilityListOnlyDesc'),
                                },
                              ]}
                            />
                            {/* Die leere Liste ist eine Falle in beide Richtungen — der
                                Hinweis hängt darum am Zustand und steht direkt an der
                                Wahl, nicht als Dauer-Text daneben. */}
                            {goneAction === "transfer" && effective.length === 0 && (
                              <NoticeBox tone={heirMode === "listOnly" ? "warning" : "info"}>
                                {heirMode === "listOnly"
                                  ? t('spaces.heirEligibilityEmptyWarn')
                                  : t('spaces.heirEligibilityEmptyInfo')}
                              </NoticeBox>
                            )}
                            {goneAction === "dissolve" && (
                              <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.heirEligibilityMoot')}</p>
                            )}
                          </div>

                          <div className="pt-2 border-t border-line space-y-2">
                          <p className="text-xs font-semibold text-fg">{t('spaces.heirsOrderTitle')}</p>
                          {effective.length === 0 ? (
                            <p className="text-xs text-fg-muted italic">{t('spaces.heirsEmpty')}</p>
                          ) : (
                            <ol className="space-y-2">
                              {effective.map((aid, idx) => {
                                const m = selectedSpace.members.find(mm => memberHasDevice(mm, aid));
                                const name = m ? memberDisplayName(m) : aid;
                                return (
                                  <li key={aid} className="flex items-center gap-2 bg-background border border-line rounded-xl px-3 py-2">
                                    <span className="text-xs font-bold text-warning w-5 text-center">{idx + 1}</span>
                                    <span className="flex-1 text-sm text-fg truncate">{name}</span>
                                    <button
                                      onClick={() => moveUp(idx)}
                                      disabled={idx === 0}
                                      aria-label={t('spaces.heirsMoveUp')}
                                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-surface text-fg-muted hover:bg-surface-2 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                    >
                                      <ChevronUp size={14} aria-hidden="true" />
                                    </button>
                                    <button
                                      onClick={() => moveDown(idx)}
                                      disabled={idx >= effective.length - 1}
                                      aria-label={t('spaces.heirsMoveDown')}
                                      className="w-7 h-7 flex items-center justify-center rounded-lg bg-surface text-fg-muted hover:bg-surface-2 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                    >
                                      <ChevronDown size={14} aria-hidden="true" />
                                    </button>
                                  </li>
                                );
                              })}
                            </ol>
                          )}
                          </div>
                          <div className="pt-2 border-t border-line space-y-2">
                            <label htmlFor="space-heirs-days" className="block text-xs text-fg-muted">{t('spaces.heirsDaysLabel')}</label>
                            <NumberField
                              id="space-heirs-days"
                              ariaLabel={t('spaces.heirsDaysLabel')}
                              min={1}
                              max={3650}
                              value={days}
                              onChange={n => setDays(n ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS)}
                            />
                            <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.heirsDaysHint', { days })}</p>
                          </div>
                        </div>
                      );
                    })()}
                  </SettingsSection>
                  </div>

                  <div>
                  <SettingsSection id="transfer" icon={<Crown size={16} aria-hidden="true" />} title={t('spaces.transferFounder')} visible={myRole === "founder"} isOpen={settingsOpen["transfer"] ?? false} onToggle={() => toggleSection("transfer")}>
                    <div className="bg-surface rounded-xl border border-warning/30 p-4 space-y-3">
                        <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.transferFounderDesc')}</p>
                        <SelectField
                          value={transferToMember ?? ""}
                          onChange={v => setTransferToMember(v || null)}
                          ariaLabel={t('spaces.selectMember')}
                          options={[
                            { value: "", label: t('spaces.selectMember') },
                            ...selectedSpace.members
                              .filter(m => m.role === "admin")
                              .map(m => ({ value: m.deviceId, label: m.displayName })),
                          ]}
                        />
                        {transferToMember && (
                          <>
                          <Button
                            variant="warn"
                            block
                            onClick={() => { if (confirm(t('spaces.transferFounderConfirm'))) handleTransferFounder(transferToMember); }}
                            aria-describedby={transferError ? "uebergabe-absage" : undefined}
                          >
                            {t('spaces.transferFounderButton')}
                          </Button>
                          {transferError && <InlineError id="uebergabe-absage">{transferError}</InlineError>}
                          </>
                        )}
                      </div>
                  </SettingsSection>
                  </div>

                  {/* ── Space löschen — mehrstufig — nur Gründer (221b Befund 1) ──
                      Analog zu heirs/transfer hinter myRole === "founder". Ein
                      Nicht-Gründer würde sonst lokal löschen + Space-ID in die
                      Blockliste (aregoland_deleted_spaces) schreiben — irreführend
                      und inkonsistent mit den Geschwister-Sektionen. */}
                  {myRole === "founder" && (
                  <div className="p-3">
                    {deleteStep === 0 && (
                      <Button
                        variant="soft"
                        tone="danger"
                        block
                        onClick={() => setDeleteStep(1)}
                      >
                        <Trash2 size={18}  aria-hidden="true" />
                        {t('spaces.deleteSpace')}
                      </Button>
                    )}

                    {/* Schritt 1: Bestätigung */}
                    {deleteStep === 1 && (
                      <div className="bg-danger-soft border border-danger/30 rounded-xl p-4 space-y-3">
                        <p className="text-sm font-bold text-danger">{t('spaces.deleteConfirmTitle')}</p>
                        <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.deleteConfirmDesc')}</p>
                        <div className="flex gap-2">
                          <Button variant="danger" size="sm" onClick={() => setDeleteStep(2)} className="flex-1 text-xs font-medium">{t('spaces.deleteYes')}</Button>
                          <Button variant="secondary" size="sm" onClick={() => setDeleteStep(0)} className="flex-1 text-fg-muted text-xs font-medium">{t('common.cancel')}</Button>
                        </div>
                      </div>
                    )}

                    {/* Schritt 2: Übertragen? */}
                    {deleteStep === 2 && (
                      <div className="bg-warning-soft border border-warning/30 rounded-xl p-4 space-y-3">
                        <p className="text-sm font-bold text-warning">{t('spaces.deleteTransferTitle')}</p>
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => {
                            setDeleteStep(0);
                            // Scroll to transfer section
                            if (myRole === "founder") {
                              setTransferToMember(null);
                            }
                          }} variant="warn" className="flex-1 text-xs font-medium">{t('spaces.deleteTransferYes')}</Button>
                          <Button variant="secondary" size="sm" onClick={() => setDeleteStep(3)} className="flex-1 text-fg-muted text-xs font-medium">{t('spaces.deleteTransferNo')}</Button>
                        </div>
                      </div>
                    )}

                    {/* Schritt 3: Endgültig */}
                    {deleteStep === 3 && (
                      <div className="bg-danger-soft border border-danger/30 rounded-xl p-4 space-y-3">
                        <p className="text-sm font-bold text-danger">{t('spaces.deleteFinalTitle')}</p>
                        <div className="flex gap-2">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => { void handleDeleteSpace(selectedSpace.id); }}
                            className="flex-1 text-xs font-medium"
                            aria-describedby={deleteError ? "schliessen-absage" : undefined}
                          >{t('spaces.deleteFinalConfirm')}</Button>
                          <Button variant="secondary" size="sm" onClick={() => { setDeleteStep(0); setDeleteError(null); }} className="flex-1 text-fg-muted text-xs font-medium">{t('common.cancel')}</Button>
                        </div>
                        {deleteError && <InlineError id="schliessen-absage">{deleteError}</InlineError>}
                      </div>
                    )}
                  </div>
                  )}
                    </div>
                  </div>
                  )}
                </div>
              );
            })()}

            {/* ── STATUS TAB ── */}
            {activeTab === "status" && !spaceContentBlocked && (
              <StatusTab
                selectedSpace={selectedSpace}
                identity={identity}
                statusFilter={statusFilter}
                setStatusFilter={setStatusFilter}
                statusSort={statusSort}
                setStatusSort={setStatusSort}
              />
            )}

            {/* ── TIMETABLE TAB ── */}
            {activeTab === "timetable" && !spaceContentBlocked && (() => {
              const myMember = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId));
              // 187j: manageSchedule aus JEDER Rolle (multi-role).
              const canManage = memberGrantsPerm(myMember, selectedSpace.customRoles, "manageSchedule");
              const isChild = isChildAccount();

              const WEEKDAYS = [
                { key: 1, short: t('spaces.timetableMon') },
                { key: 2, short: t('spaces.timetableTue') },
                { key: 3, short: t('spaces.timetableWed') },
                { key: 4, short: t('spaces.timetableThu') },
                { key: 5, short: t('spaces.timetableFri') },
              ];

              const allSpaceEntries = getEntriesBySpace(selectedSpace.id);
              const entries = allSpaceEntries
                .filter(e => e.weekday === timetableDay)
                .sort((a, b) => a.startTime.localeCompare(b.startTime));
              const todayWeekday = new Date().getDay();
              const todayCancellations = allSpaceEntries.filter(e =>
                e.weekday === todayWeekday && (e.status === "cancelled" || e.status === "substitution")
              );
              void cancellationCount; // trigger re-render on status changes

              const statusColor = (s: TimetableEntryStatus) => {
                switch (s) {
                  case "normal": return "border-accent/30 bg-accent-soft";
                  case "cancelled": return "border-danger/30 bg-danger-soft";
                  case "substitution": return "border-warning/30 bg-warning-soft";
                }
              };
              const statusLabel = (s: TimetableEntryStatus) => {
                switch (s) {
                  case "normal": return t('spaces.timetableStatusNormal');
                  case "cancelled": return t('spaces.timetableStatusCancelled');
                  case "substitution": return t('spaces.timetableStatusSubstitution');
                }
              };
              const statusBadgeColor = (s: TimetableEntryStatus) => {
                switch (s) {
                  case "normal": return "bg-accent-soft text-accent";
                  case "cancelled": return "bg-danger-soft text-danger";
                  case "substitution": return "bg-warning-soft text-warning";
                }
              };

              const openForm = (entry?: TimetableEntry) => {
                if (entry) {
                  setEditingEntry(entry);
                  setTtSubject(entry.subject);
                  setTtTeacher(entry.teacherName);
                  setTtRoom(entry.room);
                  setTtStart(entry.startTime);
                  setTtEnd(entry.endTime);
                  setTtStatus(entry.status);
                  setTtSubTeacher(entry.substituteTeacherName ?? "");
                  setTtSubRoom(entry.substituteRoom ?? "");
                  setTtNote(entry.statusNote ?? "");
                } else {
                  setEditingEntry(null);
                  setTtSubject("");
                  setTtTeacher("");
                  setTtRoom("");
                  setTtStart("08:00");
                  setTtEnd("08:45");
                  setTtStatus("normal");
                  setTtSubTeacher("");
                  setTtSubRoom("");
                  setTtNote("");
                }
                setShowTimetableForm(true);
              };

              const handleSave = () => {
                if (!ttSubject.trim() || !identity) return;
                if (editingEntry) {
                  const statusChanged = editingEntry.status !== ttStatus;
                  updateTimetableEntry(editingEntry.id, {
                    subject: ttSubject.trim(),
                    teacherName: ttTeacher.trim(),
                    room: ttRoom.trim(),
                    startTime: ttStart,
                    endTime: ttEnd,
                    status: ttStatus,
                    substituteTeacherName: ttStatus === "substitution" ? ttSubTeacher.trim() || undefined : undefined,
                    substituteRoom: ttStatus === "substitution" ? ttSubRoom.trim() || undefined : undefined,
                    statusNote: ttNote.trim() || undefined,
                  });
                  // Aufgabe 214b (Befund 3): KEINE Selbst-Benachrichtigung mehr
                  // auf dem Lehrkraft-Gerät — vorher benachrichtigte sich die
                  // eintragende Person selbst, während die Mitglieder nichts
                  // bekamen. Die Mitglieder werden jetzt auf IHREM Gerät beim
                  // Empfang des Vollsyncs benachrichtigt (replaceTimetableForSpace).
                  // Der Counter triggert nur das lokale Banner-Re-render.
                  if (statusChanged && (ttStatus === "cancelled" || ttStatus === "substitution")) {
                    setCancellationCount(c => c + 1);
                  }
                } else {
                  addTimetableEntry({
                    spaceId: selectedSpace.id,
                    subject: ttSubject.trim(),
                    teacherId: "",
                    teacherName: ttTeacher.trim(),
                    room: ttRoom.trim(),
                    weekday: timetableDay,
                    startTime: ttStart,
                    endTime: ttEnd,
                    status: ttStatus,
                    createdBy: identity.deviceId,
                    ...(ttStatus === "substitution" ? {
                      substituteTeacherId: "",
                      substituteTeacherName: ttSubTeacher.trim(),
                      substituteRoom: ttSubRoom.trim() || undefined,
                    } : {}),
                    ...(ttNote.trim() ? { statusNote: ttNote.trim() } : {}),
                  });
                }
                // Aufgabe 214b: Stundenplan-Änderung an die Mitglieder verteilen.
                // Die Einträge liegen in eigenem Storage (nicht im Space-Objekt),
                // darum hier explizit die Space-Version anstoßen — das löst den
                // Vollsync aus, der die Einträge jetzt mitführt.
                updateSpace(selectedSpace);
                setShowTimetableForm(false);
                setEditingEntry(null);
              };

              const handleDelete = (id: string) => {
                deleteTimetableEntry(id);
                // Aufgabe 214b: Löschung an die Mitglieder verteilen (Vollsync
                // ersetzt komplett, Löschungen propagieren mit).
                updateSpace(selectedSpace);
                setShowTimetableForm(false);
                setEditingEntry(null);
              };

              return (
                <div className="space-y-4">
                  {/* Cancellation alert banner */}
                  {todayCancellations.length > 0 && (
                    <div className="bg-danger-soft border border-danger/30 rounded-xl p-3 flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-danger-soft flex items-center justify-center shrink-0">
                        <X size={16} className="text-danger"  aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-danger">{t('spaces.timetableCancellationAlert')}</div>
                        <div className="text-[11px] text-danger mt-0.5">
                          {todayCancellations.map(e => e.subject).join(", ")}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Header */}
                  <div className="bg-surface rounded-xl border border-line p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-icon-indigo-soft flex items-center justify-center">
                          <Calendar size={20} className="text-icon-indigo"  aria-hidden="true" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-fg">{t('spaces.timetableTitle')}</div>
                          <div className="text-xs text-fg-muted">
                            {entries.length} {t('spaces.timetableLessonCount', { count: entries.length })}
                          </div>
                        </div>
                      </div>
                      {canManage && (
                        <Button
                          size="icon"
                          onClick={() => openForm()}
                          aria-label={t('spaces.timetableAddEntry')}
                        >
                          <Plus size={16} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Weekday selector — EIN Tag aus fünf, also Auswahl-Pillen. */}
                  <ChoicePills
                    options={WEEKDAYS.map(wd => ({ value: String(wd.key), label: wd.short }))}
                    value={String(timetableDay)}
                    onChange={v => setTimetableDay(Number(v))}
                    ariaLabel={t('spaces.timetableWeekdayLabel')}
                  />

                  {/* Entry list */}
                  {entries.length === 0 ? (
                    <div className="flex flex-col items-center py-10 text-center space-y-3">
                      <div className="w-16 h-16 rounded-full bg-surface flex items-center justify-center">
                        <Calendar size={28} className="text-fg-muted"  aria-hidden="true" />
                      </div>
                      <p className="text-sm text-fg-muted">{t('spaces.timetableEmpty')}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {entries.map(entry => (
                        <div
                          key={entry.id}
                          role={canManage ? "button" : undefined}
                          tabIndex={canManage ? 0 : undefined}
                          aria-label={canManage ? t("common.edit") : undefined}
                          onKeyDown={canManage ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openForm(entry); } } : undefined}
                          className={`rounded-xl border p-3 ${statusColor(entry.status)} ${canManage ? "cursor-pointer hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" : ""}`}
                          onClick={canManage ? () => openForm(entry) : undefined}
                        >
                          <div className="flex items-start gap-3">
                            {/* Time column */}
                            <div className="text-center shrink-0 w-14">
                              <div className="text-sm font-bold text-fg">{entry.startTime}</div>
                              <div className="text-[10px] text-fg-muted">{entry.endTime}</div>
                            </div>

                            {/* Content */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className={`text-sm font-semibold ${entry.status === "cancelled" ? "line-through text-danger" : "text-fg"}`}>
                                  {entry.subject}
                                </span>
                                {entry.status !== "normal" && (
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${statusBadgeColor(entry.status)}`}>
                                    {statusLabel(entry.status)}
                                  </span>
                                )}
                              </div>

                              {/* Teacher & Room — hidden for child view */}
                              {!isChild && (
                                <div className="text-xs text-fg-muted mt-0.5">
                                  {entry.teacherName && <span>{entry.teacherName}</span>}
                                  {entry.teacherName && entry.room && <span> · </span>}
                                  {entry.room && <span>{entry.room}</span>}
                                </div>
                              )}

                              {/* Substitution info — hidden for child view */}
                              {!isChild && entry.status === "substitution" && entry.substituteTeacherName && (
                                <div className="text-xs text-warning mt-1">
                                  {t('spaces.timetableSubstituteInfo', {
                                    teacher: entry.substituteTeacherName,
                                    room: entry.substituteRoom ?? entry.room,
                                  })}
                                </div>
                              )}

                              {/* Status note — moderators only */}
                              {canManage && entry.statusNote && (
                                <div className="text-xs text-fg-muted mt-1 italic">
                                  {entry.statusNote}
                                </div>
                              )}
                            </div>

                            {canManage && (
                              <ChevronRight size={14} className="text-fg-muted shrink-0 mt-1 rtl-mirror"  aria-hidden="true" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* School Holidays — Moderator CRUD */}
                  {canManage && (() => {
                    const holidays = getHolidaysBySpace(selectedSpace.id)
                      .sort((a, b) => a.startDate.localeCompare(b.startDate));

                    const openHolidayForm = (h?: import("@/app/types").SchoolHoliday) => {
                      if (h) {
                        setEditingHoliday(h);
                        setHdTitle(h.title);
                        setHdStart(h.startDate);
                        setHdEnd(h.endDate);
                        setHdType(h.type);
                      } else {
                        setEditingHoliday(null);
                        setHdTitle("");
                        setHdStart("");
                        setHdEnd("");
                        setHdType("holiday");
                      }
                      setHdError("");
                      setShowHolidayForm(true);
                    };

                    const handleSaveHoliday = () => {
                      if (!hdTitle.trim() || !hdStart || !hdEnd || !identity) return;
                      if (hdEnd < hdStart) {
                        setHdError(t('spaces.schoolHolidayDateError'));
                        return;
                      }
                      if (editingHoliday) {
                        updateHoliday(editingHoliday.id, {
                          title: hdTitle.trim(),
                          startDate: hdStart,
                          endDate: hdEnd,
                          type: hdType,
                        });
                      } else {
                        addHoliday({
                          spaceId: selectedSpace.id,
                          title: hdTitle.trim(),
                          startDate: hdStart,
                          endDate: hdEnd,
                          type: hdType,
                          createdBy: identity.deviceId,
                        });
                      }
                      // Aufgabe 218c: Ferien liegen in eigenem Storage (nicht im
                      // Space-Objekt) — Space-Version anstoßen, damit der Vollsync
                      // die Ferien an Eltern/Kinder verteilt (wie Stundenplan 214b).
                      updateSpace(selectedSpace);
                      setShowHolidayForm(false);
                    };

                    const hdTypeIcon = (t: "holiday" | "closure" | "teacher_day") => {
                      switch (t) {
                        case "holiday": return "🎄";
                        case "closure": return "🔒";
                        case "teacher_day": return "👩‍🏫";
                      }
                    };

                    return (
                      <>
                        <div className="bg-surface rounded-xl border border-line p-4">
                          <div className="flex items-center justify-between mb-2">
                            <div className="text-xs font-semibold text-fg">{t('spaces.schoolHolidayTitle')}</div>
                            <Button
                              size="icon"
                              onClick={() => openHolidayForm()}
                              aria-label={t('spaces.schoolHolidayAdd')}
                            >
                              <Plus size={16} aria-hidden="true" />
                            </Button>
                          </div>
                          {holidays.length === 0 ? (
                            <div className="text-[11px] text-fg-muted py-2">{t('spaces.schoolHolidayEmpty')}</div>
                          ) : (
                            <div className="space-y-1.5">
                              {holidays.map(h => (
                                <button key={h.id} onClick={() => openHolidayForm(h)}
                                  className="w-full flex items-center gap-2.5 p-2 rounded-lg bg-surface hover:bg-surface-2 border border-line transition-all text-start">
                                  <span className="text-sm">{hdTypeIcon(h.type)}</span>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-[11px] font-medium text-fg truncate">{h.title}</div>
                                    <div className="text-[10px] text-fg-muted">{h.startDate} – {h.endDate}</div>
                                  </div>
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-surface-2 text-fg-muted">{t(`spaces.schoolHolidayType_${h.type}`)}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Holiday Form Modal */}
                        {showHolidayForm && (
                          <AdaptiveSheet open onClose={() => setShowHolidayForm(false)} size="md" className="space-y-4">
                                <div className="flex items-center justify-between">
                                  <DialogTitle className="text-base font-bold text-fg">
                                    {editingHoliday ? t('spaces.schoolHolidayEdit') : t('spaces.schoolHolidayAdd')}
                                  </DialogTitle>
                                  <DialogClose asChild>
                                    <button className="-me-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('common.close')}><X size={18} aria-hidden="true" /></button>
                                  </DialogClose>
                                </div>
                                <div className="space-y-3">
                                  <TextField
                                    value={hdTitle}
                                    onChange={setHdTitle}
                                    label={t('spaces.schoolHolidayName')}
                                    placeholder={t('spaces.schoolHolidayNamePlaceholder')}
                                    size="sm"
                                  />
                                  <div className="grid grid-cols-2 gap-3">
                                    <TextField
                                      form="date"
                                      value={hdStart}
                                      onChange={v => { setHdStart(v); setHdError(""); }}
                                      label={t('spaces.timetableStart')}
                                      size="sm"
                                    />
                                    <TextField
                                      form="date"
                                      value={hdEnd}
                                      onChange={v => { setHdEnd(v); setHdError(""); }}
                                      label={t('spaces.timetableEnd')}
                                      error={hdError || undefined}
                                      size="sm"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-xs text-fg-muted mb-1 block">{t('spaces.schoolHolidayTypeLabel')}</label>
                                    {/* Auswahl-KARTEN, keine Pillen: „Pädagogischer
                                        Tag" sprengt auf Handy-Breite jede einzeilige
                                        Pillen-Reihe (Breiten-Regel in 0.1.15). */}
                                    <RadioCardGroup
                                      options={(["holiday", "closure", "teacher_day"] as const).map(tp => ({
                                        value: tp,
                                        label: t(`spaces.schoolHolidayType_${tp}`),
                                        icon: <span className="text-base leading-none">{hdTypeIcon(tp)}</span>,
                                      }))}
                                      value={hdType}
                                      onChange={setHdType}
                                      ariaLabel={t('spaces.schoolHolidayTypeLabel')}
                                    />
                                  </div>
                                </div>
                                <div className="flex gap-2 pt-1">
                                  {editingHoliday && (
                                    <Button
                                      size="sm"
                                      onClick={() => { deleteHoliday(editingHoliday.id); updateSpace(selectedSpace); setShowHolidayForm(false); }}
                                      variant="soft"
                                      tone="danger"
                                      className="text-xs"
                                      aria-label={t('common.delete')}
                                    >
                                      <Trash2 size={14}  aria-hidden="true" />
                                    </Button>
                                  )}
                                  <Button variant="secondary" size="sm" onClick={() => setShowHolidayForm(false)} className="flex-1 text-fg-muted text-xs font-medium">
                                    {t('common.cancel')}
                                  </Button>
                                  <Button size="sm" onClick={handleSaveHoliday} disabled={!hdTitle.trim() || !hdStart || !hdEnd} className="flex-1 text-xs">
                                    {editingHoliday ? t('common.save') : t('spaces.schoolHolidayAdd')}
                                  </Button>
                                </div>
                          </AdaptiveSheet>
                        )}
                      </>
                    );
                  })()}

                  {/* Child Schedule Config — OGS/Hort/Bus (Parent view) */}
                  {!isChild && !canManage && (() => {
                    const childProfiles: Record<string, { name?: string }> = (() => {
                      try { return JSON.parse(localStorage.getItem("aregoland_child_profiles") ?? "{}"); }
                      catch { return {}; }
                    })();
                    const childIds = Object.keys(childProfiles);
                    if (childIds.length === 0) return null;

                    const openChildConfig = (childId: string) => {
                      const existing = getConfigByChild(childId, selectedSpace.id);
                      setCsChildId(childId);
                      setCsExistingId(existing?.id ?? null);
                      setCsOgsStart(existing?.ogsStart ?? "");
                      setCsOgsEnd(existing?.ogsEnd ?? "");
                      setCsHortStart(existing?.hortStart ?? "");
                      setCsHortEnd(existing?.hortEnd ?? "");
                      setCsBusArr(existing?.busArrival ?? "");
                      setCsBusDep(existing?.busDeparture ?? "");
                      setCsNotes(existing?.notes ?? "");
                      setShowChildScheduleModal(true);
                    };

                    // Aufgabe 219b: Eingabe-Validierung — Hinweis bei halb
                    // gefülltem OGS/Hort-Paar und wenn Beginn nicht vor Ende liegt.
                    const csErrors: string[] = [];
                    const halfFilled = (a: string, b: string) => !!a !== !!b;
                    if (halfFilled(csOgsStart, csOgsEnd)) csErrors.push(t('spaces.childScheduleValOgsPair'));
                    else if (csOgsStart && csOgsEnd && csOgsStart >= csOgsEnd) csErrors.push(t('spaces.childScheduleValOgsOrder'));
                    if (halfFilled(csHortStart, csHortEnd)) csErrors.push(t('spaces.childScheduleValHortPair'));
                    else if (csHortStart && csHortEnd && csHortStart >= csHortEnd) csErrors.push(t('spaces.childScheduleValHortOrder'));
                    if (csBusArr && csBusDep && csBusArr >= csBusDep) csErrors.push(t('spaces.childScheduleValBusOrder'));

                    const handleSaveConfig = () => {
                      if (!identity || !csChildId || csErrors.length > 0) return;
                      const data = {
                        ogsStart: csOgsStart || undefined,
                        ogsEnd: csOgsEnd || undefined,
                        hortStart: csHortStart || undefined,
                        hortEnd: csHortEnd || undefined,
                        busArrival: csBusArr || undefined,
                        busDeparture: csBusDep || undefined,
                        notes: csNotes || undefined,
                        updatedBy: identity.deviceId,
                      };
                      if (csExistingId) {
                        updateScheduleConfig(csExistingId, data);
                      } else {
                        addScheduleConfig({
                          childId: csChildId,
                          spaceId: selectedSpace.id,
                          ...data,
                          updatedBy: identity.deviceId,
                        });
                      }
                      // Aufgabe 218c: Kind-Konfigs liegen in eigenem Storage —
                      // Space-Version anstoßen, damit der Vollsync sie auf andere
                      // Eltern-Geräte verteilt (wie Stundenplan 214b).
                      updateSpace(selectedSpace);
                      setShowChildScheduleModal(false);
                    };

                    return (
                      <>
                        <div className="bg-surface rounded-xl border border-line p-4">
                          <div className="text-xs font-semibold text-fg mb-2">{t('spaces.childScheduleTitle')}</div>
                          <div className="space-y-2">
                            {childIds.map(cid => {
                              // 1187: statt des Kennungs-Anfangs die Auflösung
                              // (verknüpfte Kinder → AL-ID → Platzhalter).
                              // `||` statt `??`, ein leerer Name fällt durch.
                              const name = childProfiles[cid]?.name || resolvePeerLabel(cid);
                              const config = getConfigByChild(cid, selectedSpace.id);
                              const hasConfig = !!config;
                              return (
                                <button
                                  key={cid}
                                  onClick={() => openChildConfig(cid)}
                                  className="w-full flex items-center gap-3 p-2.5 rounded-lg bg-surface hover:bg-surface-2 border border-line transition-all text-start"
                                >
                                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${hasConfig ? "bg-accent-soft" : "bg-surface-2"}`}>
                                    <User size={14} className={hasConfig ? "text-accent" : "text-fg-muted"}  aria-hidden="true" />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-xs font-medium text-fg truncate">{name}</div>
                                    <div className="text-[10px] text-fg-muted">
                                      {hasConfig
                                        ? (() => {
                                            const s = getScheduleSummary(config);
                                            return [s.ogs && "OGS", s.hort && "Hort", s.bus && "Bus"].filter(Boolean).join(" · ") || t('spaces.childScheduleConfigured');
                                          })()
                                        : t('spaces.childScheduleNotConfigured')}
                                    </div>
                                  </div>
                                  <ChevronRight size={14} className="text-fg-muted shrink-0 rtl-mirror"  aria-hidden="true" />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Child Schedule Modal */}
                        {showChildScheduleModal && (
                          <AdaptiveSheet open onClose={() => setShowChildScheduleModal(false)} size="md" className="space-y-4">
                                <div className="flex items-center justify-between">
                                  <DialogTitle className="text-base font-bold text-fg">{t('spaces.childScheduleEditTitle')}</DialogTitle>
                                  <DialogClose asChild>
                                    <button className="-me-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('common.close')}>
                                      <X size={18} aria-hidden="true" />
                                    </button>
                                  </DialogClose>
                                </div>
                                <div className="space-y-3">
                                  <div className="text-xs text-fg-muted font-medium">{t('spaces.childScheduleOgs')}</div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <TextField form="time" value={csOgsStart} onChange={setCsOgsStart} label={t('spaces.timetableStart')} size="sm" />
                                    <TextField form="time" value={csOgsEnd} onChange={setCsOgsEnd} label={t('spaces.timetableEnd')} size="sm" />
                                  </div>
                                  <div className="text-xs text-fg-muted font-medium">{t('spaces.childScheduleHort')}</div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <TextField form="time" value={csHortStart} onChange={setCsHortStart} label={t('spaces.timetableStart')} size="sm" />
                                    <TextField form="time" value={csHortEnd} onChange={setCsHortEnd} label={t('spaces.timetableEnd')} size="sm" />
                                  </div>
                                  <div className="text-xs text-fg-muted font-medium">{t('spaces.childScheduleBus')}</div>
                                  <div className="grid grid-cols-2 gap-3">
                                    <TextField form="time" value={csBusArr} onChange={setCsBusArr} label={t('spaces.childScheduleBusArrival')} size="sm" />
                                    <TextField form="time" value={csBusDep} onChange={setCsBusDep} label={t('spaces.childScheduleBusDeparture')} size="sm" />
                                  </div>
                                  <TextField
                                    value={csNotes}
                                    onChange={setCsNotes}
                                    label={t('spaces.childScheduleNotes')}
                                    placeholder={t('spaces.childScheduleNotesPlaceholder')}
                                    size="sm"
                                  />
                                </div>
                                {csErrors.length > 0 && (
                                  <div role="alert" className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 space-y-1">
                                    {csErrors.map((msg, i) => (
                                      <div key={i} className="flex items-start gap-2 text-[11px] text-warning">
                                        <AlertTriangle size={13} className="mt-px shrink-0" aria-hidden="true" />
                                        <span>{msg}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <div className="flex gap-2 pt-1">
                                  <Button variant="secondary" size="sm" onClick={() => setShowChildScheduleModal(false)} className="flex-1 text-xs">
                                    {t('common.cancel')}
                                  </Button>
                                  <Button size="sm" onClick={handleSaveConfig} disabled={csErrors.length > 0} className="flex-1 text-xs">
                                    {t('common.save')}
                                  </Button>
                                </div>
                          </AdaptiveSheet>
                        )}
                      </>
                    );
                  })()}

                  {/* Day Plan View (Eltern + Kind) */}
                  {!canManage && (() => {
                    const childProfiles: Record<string, { name?: string }> = (() => {
                      try { return JSON.parse(localStorage.getItem("aregoland_child_profiles") ?? "{}"); }
                      catch { return {}; }
                    })();
                    const childIds = Object.keys(childProfiles);
                    const selectedChild = dayPlanChildId ?? (childIds[0] || identity?.deviceId || "");
                    const holiday = getHolidayForDate(selectedSpace.id, dayPlanDate);
                    const dayPlan = selectedChild ? buildDayPlan(selectedChild, dayPlanDate, selectedSpace.id) : [];

                    const typeIcon = (t: DayPlanEntryType) => {
                      switch (t) {
                        case "lesson": return "📚";
                        case "break": return "☕";
                        case "ogs": return "🏫";
                        case "bus": return "🚌";
                        case "hort": return "🎨";
                      }
                    };
                    const typeColor = (t: DayPlanEntryType) => {
                      switch (t) {
                        case "lesson": return "border-icon-blue/30 bg-icon-blue-soft";
                        case "break": return "border-line bg-surface-2";
                        case "ogs": return "border-icon-green/30 bg-icon-green-soft";
                        case "bus": return "border-icon-amber/30 bg-icon-amber-soft";
                        case "hort": return "border-icon-violet/30 bg-icon-violet-soft";
                      }
                    };

                    const shiftDate = (days: number) => {
                      const d = parseDate(dayPlanDate);
                      d.setDate(d.getDate() + days);
                      setDayPlanDate(toDateStr(d));
                    };

                    const dayLabel = (() => {
                      const today = toDateStr(new Date());
                      const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return toDateStr(d); })();
                      if (dayPlanDate === today) return t('spaces.dayPlanToday');
                      if (dayPlanDate === tomorrow) return t('spaces.dayPlanTomorrow');
                      return parseDate(dayPlanDate).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
                    })();

                    // Filter for child view: only lessons and breaks
                    const visiblePlan = isChild
                      ? dayPlan.filter(e => e.type === "lesson" || e.type === "break")
                      : dayPlan;

                    return (
                      <div className="bg-surface rounded-xl border border-line p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="text-xs font-semibold text-fg">{t('spaces.dayPlanTitle')}</div>
                          <div className="flex items-center gap-1">
                            <button onClick={() => shiftDate(-1)} aria-label="Vorheriger Tag" className="w-7 h-7 rounded-lg bg-surface-2 hover:bg-surface-2 flex items-center justify-center text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                              <ArrowLeft className="rtl-mirror" size={12} aria-hidden="true" />
                            </button>
                            <span className="text-[11px] text-fg-muted min-w-[70px] text-center">{dayLabel}</span>
                            <button onClick={() => shiftDate(1)} aria-label="Nächster Tag" className="w-7 h-7 rounded-lg bg-surface-2 hover:bg-surface-2 flex items-center justify-center text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                              <ChevronRight className="rtl-mirror" size={12} aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {/* Child selector (if multiple children) */}
                        {/* Auswahl-FELD: die Menge sind die eigenen Kinder, sie
                            waechst mit den Daten (0.1.15). Die Knopf-Reihe davor
                            mass ausserdem nur 22 px hoch. */}
                        {childIds.length > 1 && (
                          <SelectField
                            value={selectedChild ?? null}
                            onChange={setDayPlanChildId}
                            options={childIds.map(cid => ({
                              value: cid,
                              // 1187: wie oben — kein Kennungs-Anfang als Name.
                              label: childProfiles[cid]?.name || resolvePeerLabel(cid),
                            }))}
                            ariaLabel={t('spaces.childScheduleTitle')}
                            size="sm"
                          />
                        )}

                        {/* Holiday notice */}
                        {holiday ? (
                          <div className="flex flex-col items-center py-6 text-center space-y-2">
                            <div className="text-2xl">🎉</div>
                            <div className="text-sm font-semibold text-fg">{t('spaces.dayPlanNoSchool')}</div>
                            <div className="text-xs text-fg-muted">{holiday.title}</div>
                          </div>
                        ) : visiblePlan.length === 0 ? (
                          <div className="flex flex-col items-center py-6 text-center space-y-2">
                            <div className="text-2xl">📭</div>
                            <div className="text-xs text-fg-muted">{t('spaces.dayPlanEmpty')}</div>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {visiblePlan.map((entry, i) => (
                              <div key={i} className={`rounded-lg border p-2.5 flex items-center gap-3 ${typeColor(entry.type)}`}>
                                <div className="text-base shrink-0">{typeIcon(entry.type)}</div>
                                <div className="text-center shrink-0 w-12">
                                  <div className="text-[11px] font-bold text-fg">{entry.time}</div>
                                  {entry.time !== entry.endTime && (
                                    <div className="text-[9px] text-fg-muted">{entry.endTime}</div>
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className={`text-xs font-medium ${entry.status === "cancelled" ? "line-through text-danger" : "text-fg"}`}>
                                    {entry.label}
                                  </div>
                                  {!isChild && entry.detail && (
                                    <div className={`text-[10px] mt-0.5 ${entry.status === "substitution" ? "text-warning" : "text-fg-muted"}`}>
                                      {entry.detail}
                                    </div>
                                  )}
                                </div>
                                {entry.status && entry.status !== "normal" && (
                                  <div className={`text-[9px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                                    entry.status === "cancelled" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning"
                                  }`}>
                                    {entry.status === "cancelled" ? "✕" : "↻"}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Create/Edit Form Modal */}
                    {showTimetableForm && canManage && (
                      <AdaptiveSheet open onClose={() => setShowTimetableForm(false)} size="md" className="space-y-4">
                          <div className="flex items-center justify-between">
                            <DialogTitle className="text-base font-bold text-fg">
                              {editingEntry ? t('spaces.timetableEditEntry') : t('spaces.timetableAddEntry')}
                            </DialogTitle>
                            <DialogClose asChild>
                              <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                                <X size={20} aria-hidden="true" />
                              </Button>
                            </DialogClose>
                          </div>

                          <div className="space-y-3">
                            <TextField
                              value={ttSubject}
                              onChange={setTtSubject}
                              label={t('spaces.timetableSubject')}
                              placeholder={t('spaces.timetableSubjectPlaceholder')}
                              size="sm"
                            />
                            <div className="grid grid-cols-2 gap-3">
                              <TextField
                                value={ttTeacher}
                                onChange={setTtTeacher}
                                label={t('spaces.timetableTeacher')}
                                placeholder={t('spaces.timetableTeacherPlaceholder')}
                                size="sm"
                              />
                              <TextField
                                value={ttRoom}
                                onChange={setTtRoom}
                                label={t('spaces.timetableRoom')}
                                placeholder={t('spaces.timetableRoomPlaceholder')}
                                size="sm"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              <TextField form="time" value={ttStart} onChange={setTtStart} label={t('spaces.timetableStart')} size="sm" />
                              <TextField form="time" value={ttEnd} onChange={setTtEnd} label={t('spaces.timetableEnd')} size="sm" />
                            </div>

                            {/* Status selector */}
                            <div>
                              <label className="text-xs text-fg-muted mb-1 block">{t('spaces.timetableStatusLabel')}</label>
                              {/* Drei kurze Beschriftungen, eine Wahl — Auswahl-Pillen.
                                  Die frueheren drei Bedeutungs-Farben (accent/danger/
                                  warning) fallen dabei bewusst weg: „ausgewaehlt" hat
                                  app-weit EINE Farbe (0.1.15), und was der Eintrag
                                  bedeutet, sagt sein Wort — nicht die Faerbung. Am
                                  fertigen Eintrag bleibt das Schildchen farbig. */}
                              <ChoicePills
                                options={(["normal", "cancelled", "substitution"] as const).map(s => ({
                                  value: s,
                                  label: statusLabel(s),
                                }))}
                                value={ttStatus}
                                onChange={setTtStatus}
                                ariaLabel={t('spaces.timetableStatusLabel')}
                              />
                            </div>

                            {/* Substitution fields */}
                            {ttStatus === "substitution" && (
                              <div className="grid grid-cols-2 gap-3">
                                <TextField
                                  value={ttSubTeacher}
                                  onChange={setTtSubTeacher}
                                  label={t('spaces.timetableSubTeacher')}
                                  placeholder={t('spaces.timetableSubTeacherPlaceholder')}
                                  size="sm"
                                />
                                <TextField
                                  value={ttSubRoom}
                                  onChange={setTtSubRoom}
                                  label={t('spaces.timetableSubRoom')}
                                  placeholder={t('spaces.timetableRoomPlaceholder')}
                                  size="sm"
                                />
                              </div>
                            )}

                            {/* Status note */}
                            {ttStatus !== "normal" && (
                              <TextField
                                value={ttNote}
                                onChange={setTtNote}
                                label={t('spaces.timetableStatusNote')}
                                placeholder={t('spaces.timetableStatusNotePlaceholder')}
                                size="sm"
                              />
                            )}
                          </div>

                          <div className="flex gap-2 pt-1">
                            {editingEntry && (
                              <Button
                                size="sm"
                                onClick={() => handleDelete(editingEntry.id)}
                                variant="soft"
                                tone="danger"
                                className="text-xs"
                                aria-label={t('common.delete')}
                              >
                                <Trash2 size={14}  aria-hidden="true" />
                              </Button>
                            )}
                            <Button variant="secondary" size="sm" onClick={() => setShowTimetableForm(false)} className="flex-1 text-fg-muted text-xs font-medium">
                              {t('common.cancel')}
                            </Button>
                            <Button
                              size="sm"
                              onClick={handleSave}
                              disabled={!ttSubject.trim()}
                              className="flex-1 text-xs"
                            >
                              {editingEntry ? t('common.save') : t('spaces.timetableAddEntry')}
                            </Button>
                          </div>
                      </AdaptiveSheet>
                    )}
                </div>
              );
            })()}

            {/* ── WORLD TAB ── */}
            {activeTab === "world" && !spaceContentBlocked && <WorldTab />}

            {/* ── 1171b: REPORTS TAB — Meldungen-Inbox für die eigene Rolle ── */}
            {activeTab === "reports" && !spaceContentBlocked && (
              <ReportsTab
                selectedSpace={selectedSpace}
                identity={identity}
                softBlocksByReport={softBlocksByReport}
                permanentBansByReport={permanentBansByReport}
                reportSeenBump={reportSeenBump}
                setActiveTab={setActiveTab}
                handleOpenReportTarget={handleOpenReportTarget}
                handleMarkReportSeen={handleMarkReportSeen}
                handleOpenSoftBlockBagatelle={handleOpenSoftBlockBagatelle}
                handleRevokeSoftBlock={handleRevokeSoftBlock}
                handleOpenPermanentBanBagatelle={handleOpenPermanentBanBagatelle}
                handleRevokePermanentBan={handleRevokePermanentBan}
                moderationError={moderationError}
              />
            )}
          </div>
        </div>
      </div>

      {/* ── ABSENCE REPORT MODAL ── */}
        {showAbsenceModal && (
          <AdaptiveSheet open onClose={() => setShowAbsenceModal(false)} size="md" className="space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg">{t("spaces.reportAbsence")}</DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              {absenceDone && (
                /* Gemeldet. Der Bildschirm dahinter zeigt davon nichts — die
                   Bestätigung bleibt darum hier stehen, bis der Mensch zumacht. */
                <>
                  <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                    <p role="status">{t("spaces.absenceReported")}</p>
                  </NoticeBox>
                  <Button block onClick={() => setShowAbsenceModal(false)}>{t('common.close')}</Button>
                </>
              )}

              {/* Step indicator */}
              {!absenceDone && (
              <div className="flex gap-1">
                {(absenceIsParent ? [0, 1, 2] : [0, 1, 2]).map(s => (
                  <div key={s} className={`h-1 flex-1 rounded-full transition-colors ${absenceStep >= s ? "bg-warning" : "bg-surface-2"}`} />
                ))}
              </div>
              )}

              {/* ── EIGENE AKTIVE MELDUNGEN (zurücknehmen) ── */}
              {!absenceDone && absenceStep === 0 && myAbsenceReports.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceMyReports")}</p>
                  {myAbsenceReports.map(r => (
                    <div key={r.id} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-line bg-surface">
                      <span className="text-xs text-fg-muted min-w-0 truncate">
                        {(r.displayName ?? r.memberId) + " · "}
                        {t(`spaces.absenceType${r.type.charAt(0).toUpperCase() + r.type.slice(1)}`)}
                        {" · "}
                        {r.endDate ? `${r.startDate} – ${r.endDate}` : t("spaces.absenceSince", { date: r.startDate })}
                      </span>
                      <Button
                        variant="secondary"
                        onClick={() => withdrawAbsenceReport(r.id)}
                        aria-label={t("spaces.absenceWithdraw")}
                        className="shrink-0 min-h-[44px] text-xs"
                      >
                        {t("spaces.absenceWithdraw")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {/* ── PARENT FLOW ── */}
              {!absenceDone && absenceIsParent && absenceStep === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceSelectChild")}</p>
                  {/* Auswahl-Karten (0.1.16): eine aus wenigen, jede mit Zeichen
                      und Namen. Die frühere Knopf-Liste tönte den gewählten
                      Eintrag in der Warn-Farbe — „ausgewählt" trägt app-weit EINE
                      Farbe (0.1.7), und eine Warnung ist die Kind-Wahl nicht. */}
                  <RadioCardGroup
                    options={absenceLinkedChildren.map(child => {
                      const childName = child.firstName || child.displayName || child.al_id;
                      return {
                        value: child.child_id,
                        label: childName || t("menschen.unknownLabel"),
                        icon: (
                          <span className="block w-5 text-center text-sm font-bold">
                            {childName?.[0]?.toUpperCase() ?? "?"}
                          </span>
                        ),
                      };
                    })}
                    value={absenceSelectedChild ?? ""}
                    onChange={(childId) => { setAbsenceSelectedChild(childId); setAbsenceStep(1); }}
                    ariaLabel={t("spaces.absenceSelectChild")}
                  />
                </div>
              )}

              {!absenceDone && absenceIsParent && absenceStep === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceSelectType")}</p>
                  {/* Auswahl-Karten (0.1.16). Die früheren Kacheln setzten ihre
                      Aktiv-Farbe aus einem Namen zusammen (`border-${color}-500`);
                      solche zusammengesetzten Klassen entstehen beim Bau gar nicht
                      erst — der gewählte Eintrag blieb also ungefärbt. */}
                  <RadioCardGroup
                    options={[
                      { value: "sick" as const, label: t("spaces.absenceTypeSick"), icon: <Heart size={18} /> },
                      { value: "other" as const, label: t("spaces.absenceTypeOther"), icon: <Info size={18} /> },
                    ]}
                    value={absenceType === "other" ? "other" : "sick"}
                    onChange={(type) => { setAbsenceType(type); setAbsenceStep(2); }}
                    ariaLabel={t("spaces.absenceSelectType")}
                  />
                </div>
              )}

              {!absenceDone && absenceIsParent && absenceStep === 2 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceConfirm")}</p>
                  {absenceType === "other" && (
                    <TextField
                      value={absenceLabel}
                      onChange={setAbsenceLabel}
                      ariaLabel={t('spaces.absenceLabelPlaceholder')}
                      placeholder={t("spaces.absenceLabelPlaceholder")}
                      size="sm"
                    />
                  )}
                  <TextField
                    form="multiline"
                    value={absenceNote}
                    onChange={setAbsenceNote}
                    ariaLabel={t('spaces.absenceNotePlaceholder')}
                    placeholder={t("spaces.absenceNotePlaceholder")}
                    rows={2}
                    size="sm"
                  />
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setAbsenceStep(1)} className="flex-1">{t("common.back")}</Button>
                    <Button
                      variant="warn"
                      onClick={submitAbsenceReport}
                      className="flex-1"
                      aria-describedby={absenceError ? "abwesenheit-absage" : undefined}
                    >{t("spaces.absenceSubmit")}</Button>
                  </div>
                  {absenceError && <InlineError id="abwesenheit-absage">{absenceError}</InlineError>}
                </div>
              )}

              {/* ── EMPLOYEE FLOW ── */}
              {!absenceDone && !absenceIsParent && absenceStep === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceSelectType")}</p>
                  {/* Auswahl-Karten (0.1.16). Die früheren Kacheln färbten den
                      gewählten Eintrag je Art in einer Bedeutungs-Farbe (rot für
                      „krank", blau für Heimarbeit) — „ausgewählt" ist weder
                      Gefahr noch Warnung und trägt app-weit EINE Farbe (0.1.7).
                      Was die Art bedeutet, sagt ihr Wort. */}
                  <RadioCardGroup
                    options={[
                      { value: "sick" as const, label: t("spaces.absenceTypeSick"), icon: <Heart size={18} /> },
                      { value: "homeoffice" as const, label: t("spaces.absenceTypeHomeoffice"), icon: <Home size={18} /> },
                      { value: "vacation" as const, label: t("spaces.absenceTypeVacation"), icon: <Calendar size={18} /> },
                      { value: "other" as const, label: t("spaces.absenceTypeOther"), icon: <Info size={18} /> },
                    ]}
                    value={absenceType}
                    onChange={(type) => { setAbsenceType(type); setAbsenceStep(1); }}
                    ariaLabel={t("spaces.absenceSelectType")}
                  />
                </div>
              )}

              {!absenceDone && !absenceIsParent && absenceStep === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceSelectPeriod")}</p>
                  {/* Auswahl-Pillen (0.1.15): zwei kurze Wörter, eine Wahl. Die
                      frühere Warn-Tönung als „ausgewählt" fällt weg (0.1.7) —
                      ein gewählter Zeitraum ist keine Warnung. Die Knöpfe waren
                      mit `py-2.5` ausserdem unter dem 44er-Tap-Ziel. */}
                  <ChoicePills
                    options={[
                      { value: "today" as const, label: t("spaces.absenceToday") },
                      { value: "range" as const, label: t("spaces.absenceDateRange") },
                    ]}
                    value={absenceRangeMode}
                    onChange={setAbsenceRangeMode}
                    ariaLabel={t("spaces.absenceSelectPeriod")}
                  />
                  {absenceRangeMode === "range" && (
                    <div className="flex gap-2">
                      <TextField
                        form="date"
                        value={absenceStartDate}
                        onChange={setAbsenceStartDate}
                        label={t("spaces.absenceFrom")}
                        size="sm"
                        className="flex-1"
                      />
                      {/* Das frühere `min` am nativen Feld begrenzte nur den
                          System-Auswähler — getippt liess sich die Grenze
                          umgehen. Jetzt eine echte Fehlerzeile am Feld. */}
                      <TextField
                        form="date"
                        value={absenceEndDate}
                        onChange={setAbsenceEndDate}
                        label={t("spaces.absenceTo")}
                        error={absenceEndDate && absenceStartDate && absenceEndDate < absenceStartDate ? t("spaces.absenceEndBeforeStart") : undefined}
                        size="sm"
                        className="flex-1"
                      />
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <Button variant="secondary" onClick={() => setAbsenceStep(0)} className="flex-1">{t("common.back")}</Button>
                    <Button variant="warn" onClick={() => setAbsenceStep(2)} className="flex-1">{t("common.next")}</Button>
                  </div>
                </div>
              )}

              {!absenceDone && !absenceIsParent && absenceStep === 2 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.absenceConfirm")}</p>
                  <div className="bg-surface rounded-xl p-3 space-y-1 text-sm">
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.absenceTypeLabel")}</span><span className="text-fg font-medium">{t(`spaces.absenceType${absenceType.charAt(0).toUpperCase() + absenceType.slice(1)}`)}</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.absencePeriodLabel")}</span><span className="text-fg font-medium">{absenceRangeMode === "today" ? t("spaces.absenceToday") : `${absenceStartDate} – ${absenceEndDate || "?"}`}</span></div>
                  </div>
                  {absenceType === "other" && (
                    <TextField
                      value={absenceLabel}
                      onChange={setAbsenceLabel}
                      ariaLabel={t('spaces.absenceLabelPlaceholder')}
                      placeholder={t("spaces.absenceLabelPlaceholder")}
                      size="sm"
                    />
                  )}
                  <TextField
                    form="multiline"
                    value={absenceNote}
                    onChange={setAbsenceNote}
                    ariaLabel={t('spaces.absenceNotePlaceholder')}
                    placeholder={t("spaces.absenceNotePlaceholder")}
                    rows={2}
                    size="sm"
                  />
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setAbsenceStep(1)} className="flex-1">{t("common.back")}</Button>
                    <Button
                      variant="warn"
                      onClick={submitAbsenceReport}
                      className="flex-1"
                      aria-describedby={absenceError ? "abwesenheit-absage" : undefined}
                    >{t("spaces.absenceSubmit")}</Button>
                  </div>
                  {absenceError && <InlineError id="abwesenheit-absage">{absenceError}</InlineError>}
                </div>
              )}
          </AdaptiveSheet>
        )}

      {/* ── BOOKING TEMPLATE CREATOR MODAL ── */}
        {showBookingWizard && (
          <AdaptiveSheet open onClose={() => setShowBookingWizard(false)} size="md" className="space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg">{t("spaces.bookingCreateSlots")}</DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              {/* Step indicator */}
              <div className="flex gap-1">
                {[0, 1, 2, 3, 4].map(s => (
                  <div key={s} className={`h-1 flex-1 rounded-full transition-colors ${bookingStep >= s ? "bg-accent" : "bg-surface-2"}`} />
                ))}
              </div>

              {/* Step 0: Titel + Datum */}
              {bookingStep === 0 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.bookingStepTitleDate")}</p>
                  <TextField
                    value={bookingTitle}
                    onChange={setBookingTitle}
                    label={t("spaces.bookingTemplateTitle")}
                    placeholder={t("spaces.bookingTitlePlaceholder")}
                    size="sm"
                  />
                  <TextField
                    form="date"
                    value={bookingDate}
                    onChange={setBookingDate}
                    label={t("spaces.bookingDateLabel")}
                    size="sm"
                  />
                  <Button
                    onClick={() => bookingTitle.trim() && setBookingStep(1)}
                    disabled={!bookingTitle.trim()}
                    block
                    className="font-bold"
                  >{t("common.next")}</Button>
                </div>
              )}

              {/* Step 1: Zeitfenster */}
              {bookingStep === 1 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.bookingTimeWindow")}</p>
                  <div className="flex gap-2">
                    <TextField form="time" value={bookingStartTime} onChange={setBookingStartTime} label={t("spaces.bookingStartTime")} size="sm" className="flex-1" />
                    <TextField form="time" value={bookingEndTime} onChange={setBookingEndTime} label={t("spaces.bookingEndTime")} size="sm" className="flex-1" />
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setBookingStep(0)} className="flex-1">{t("common.back")}</Button>
                    <Button onClick={() => setBookingStep(2)} className="flex-1 font-bold">{t("common.next")}</Button>
                  </div>
                </div>
              )}

              {/* Step 2: Slot-Dauer + Pause */}
              {bookingStep === 2 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.bookingSlotDuration")}</p>
                  {/* Fuenf feste, kurze Werte in einer Zeile — Auswahl-Pillen.
                      Das Raster davor mass 40 px hoch. */}
                  <ChoicePills
                    options={[10, 15, 20, 30, 60].map(d => ({ value: String(d), label: `${d} min` }))}
                    value={String(bookingSlotDuration)}
                    onChange={v => setBookingSlotDuration(Number(v))}
                    ariaLabel={t('spaces.bookingSlotDuration')}
                  />
                  <div>
                    <label className="text-[10px] text-fg-muted mb-1 block">{t("spaces.bookingBreakBetween")}</label>
                    {/* Vier feste Werte, kurze Woerter — Auswahl-Pillen. Das
                        Raster davor mass 34 px hoch. */}
                    <ChoicePills
                      options={[0, 5, 10, 15].map(b => ({
                        value: String(b),
                        label: b === 0 ? t("spaces.bookingNoBreak") : `${b} min`,
                      }))}
                      value={String(bookingBreakMin)}
                      onChange={v => setBookingBreakMin(Number(v))}
                      ariaLabel={t("spaces.bookingBreakBetween")}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setBookingStep(1)} className="flex-1">{t("common.back")}</Button>
                    <Button onClick={() => setBookingStep(3)} className="flex-1 font-bold">{t("common.next")}</Button>
                  </div>
                </div>
              )}

              {/* Step 3: Flexibilität + Max pro Mitglied */}
              {bookingStep === 3 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.bookingSlotFlex")}</p>
                  {/* Auswahl-Karten (0.1.16): zwei Möglichkeiten mit Symbol und
                      Erklärzeile. Die früheren Kacheln setzten ihre Aktiv-Farbe
                      aus einem Namen zusammen (`border-${color}-500`) — solche
                      zusammengesetzten Klassen entstehen beim Bau gar nicht erst,
                      der gewählte Eintrag blieb also ungefärbt. */}
                  <RadioCardGroup
                    options={[
                      { value: "fixed" as const, label: t("spaces.bookingFlexFixed"), description: t("spaces.bookingFlexFixedDesc"), icon: <Lock size={18} /> },
                      { value: "flexible" as const, label: t("spaces.bookingFlexFlexible"), description: t("spaces.bookingFlexFlexibleDesc"), icon: <Clock size={18} /> },
                    ]}
                    value={bookingSlotFlex}
                    onChange={setBookingSlotFlex}
                    ariaLabel={t("spaces.bookingSlotFlex")}
                  />
                  <div>
                    <label className="text-[10px] text-fg-muted mb-1 block">{t("spaces.bookingMaxPerMemberLabel")}</label>
                    {/* Auswahl-Pillen (0.1.15): fünf kurze Zahlen, eine Wahl. Die
                        früheren Knöpfe massen mit `py-2` nur 32 px. */}
                    <ChoicePills
                      options={[1, 2, 3, 5, 10].map(n => ({ value: String(n), label: String(n) }))}
                      value={String(bookingMaxPerMember)}
                      onChange={(n) => setBookingMaxPerMember(Number(n))}
                      ariaLabel={t("spaces.bookingMaxPerMemberLabel")}
                    />
                    <p className="text-[10px] text-fg-muted mt-1">{t("spaces.bookingMaxPerMemberDesc")}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setBookingStep(2)} className="flex-1">{t("common.back")}</Button>
                    <Button onClick={() => setBookingStep(4)} className="flex-1 font-bold">{t("common.next")}</Button>
                  </div>
                </div>
              )}

              {/* Step 4: Preview + Bestätigen */}
              {bookingStep === 4 && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-muted">{t("spaces.bookingPreview")}</p>
                  <div className="bg-surface rounded-xl p-3 space-y-1 text-sm">
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingTemplateTitle")}</span><span className="text-fg font-medium">{bookingTitle}</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingDateLabel")}</span><span className="text-fg font-medium">{bookingDate}</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingTimeWindow")}</span><span className="text-fg font-medium">{bookingStartTime} – {bookingEndTime}</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingSlotDuration")}</span><span className="text-fg font-medium">{bookingSlotDuration} min</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingBreakBetween")}</span><span className="text-fg font-medium">{bookingBreakMin} min</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingSlotFlex")}</span><span className="text-fg font-medium">{bookingSlotFlex === "fixed" ? t("spaces.bookingFlexFixed") : t("spaces.bookingFlexFlexible")}</span></div>
                    <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingMaxPerMemberLabel")}</span><span className="text-fg font-medium">{bookingMaxPerMember}</span></div>
                  </div>
                  {/* Generated slot preview */}
                  <div>
                    <p className="text-xs text-fg-muted mb-2">{t("spaces.bookingFreeSlots", { count: bookingPreviewSlots.length })}</p>
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {bookingPreviewSlots.map((slot, i) => (
                        <div key={i} className="flex items-center gap-2 px-3 py-1.5 bg-surface rounded-lg text-sm">
                          <Clock size={12} className="text-accent shrink-0"  aria-hidden="true" />
                          <span className="text-fg">{slot.startTime} – {slot.endTime}</span>
                        </div>
                      ))}
                      {bookingPreviewSlots.length === 0 && (
                        <p className="text-xs text-fg-muted italic">{t("spaces.bookingNoSlotsGenerated")}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setBookingStep(3)} className="flex-1 text-fg-muted">{t("common.back")}</Button>
                    <Button onClick={submitBookingTemplate} disabled={bookingPreviewSlots.length === 0} className="flex-1 font-bold">{t("spaces.bookingConfirmCreate")}</Button>
                  </div>
                </div>
              )}
          </AdaptiveSheet>
        )}

      {/* ── BOOKING SLOT PICKER MODAL (Member) ── */}
        {showSlotPicker && slotPickerTemplate && (
          <AdaptiveSheet open onClose={() => setShowSlotPicker(false)} size="md" className="space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg">{t("spaces.bookingBookSlot")}</DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              {/* Template info */}
              <div className="bg-surface rounded-xl p-3 space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingTemplateTitle")}</span><span className="text-fg font-medium">{slotPickerTemplate.title}</span></div>
                <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingDateLabel")}</span><span className="text-fg font-medium">{slotPickerTemplate.date}</span></div>
                <div className="flex justify-between"><span className="text-fg-muted">{t("spaces.bookingSlotDuration")}</span><span className="text-fg font-medium">{slotPickerTemplate.slotDuration} min</span></div>
              </div>

              {/* Privacy-filtered slot list */}
              <div>
                <p className="text-xs text-fg-muted mb-2">{t("spaces.bookingSelectSlot")}</p>
                <div className="max-h-60 overflow-y-auto space-y-1">
                  {filterSlotsForMember(slotPickerTemplate.slots).map(slot => {
                    const isFree = slot.status === "free";
                    const isSelected = slotPickerConfirm === slot.id;
                    return (
                      <button
                        key={slot.id}
                        disabled={!isFree}
                        onClick={() => setSlotPickerConfirm(isSelected ? null : slot.id)}
                        className={`w-full flex items-center gap-3 min-h-[44px] px-3 py-2.5 rounded-lg text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          isSelected
                            ? "bg-accent-soft border border-accent text-accent"
                            : isFree
                              ? "bg-surface border border-line text-fg hover:bg-surface"
                              : "bg-surface border border-line text-fg-muted cursor-not-allowed"
                        }`}
                      >
                        <Clock size={14} className={isSelected ? "text-accent" : isFree ? "text-fg-muted" : "text-fg-muted"}  aria-hidden="true" />
                        <span className="flex-1 text-start">{slot.startTime} – {slot.endTime}</span>
                        {isFree && <span className="text-[10px] text-accent">{t("spaces.bookingSlotFree")}</span>}
                        {slot.status === "booked" && <span className="text-[10px] text-fg-muted">{t("spaces.bookingBooked")}</span>}
                        {slot.status === "blocked" && <Lock size={12} className="text-fg-muted"  aria-hidden="true" />}
                        {isSelected && <Check size={14} className="text-accent"  aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Confirm / Request buttons */}
              <div className="flex gap-2">
                {slotPickerTemplate.slotFlex === "flexible" && (
                  <Button
                    variant="secondary"
                    onClick={() => { setShowSlotPicker(false); openBookingRequestForm(slotPickerTemplate.id); }}
                    className="flex-1 text-fg-muted"
                  >{t("spaces.bookingRequestSlot")}</Button>
                )}
                <Button
                  onClick={confirmBookSlot}
                  disabled={!slotPickerConfirm}
                  className="flex-1 font-bold"
                  aria-describedby={slotBookError ? "buchen-absage" : undefined}
                >{t("spaces.bookingConfirmBook")}</Button>
              </div>
              {slotBookError && <InlineError id="buchen-absage">{slotBookError}</InlineError>}
          </AdaptiveSheet>
        )}

      {/* ── BOOKING REQUEST FORM MODAL (Member) ── */}
        {showBookingRequest && (
          <AdaptiveSheet open onClose={() => setShowBookingRequest(false)} size="md" className="space-y-4">
              {/* Header */}
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg">{t("spaces.bookingRequestSlot")}</DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              {!bookingRequestDone && (
              <p className="text-sm text-fg-muted">{t("spaces.bookingRequestDesc")}</p>
              )}

              {/* Preferred times */}
              {!bookingRequestDone && (
              <div className="space-y-2">
                <label className="text-[10px] text-fg-muted block">{t("spaces.bookingPreferredTimes")}</label>
                {bookingReqTimes.map((time, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <TextField
                      value={time}
                      onChange={v => {
                        const updated = [...bookingReqTimes];
                        updated[i] = v;
                        setBookingReqTimes(updated);
                      }}
                      ariaLabel={t('spaces.bookingPreferredTimes')}
                      placeholder={t("spaces.bookingTimePlaceholder")}
                      size="sm"
                      className="flex-1"
                    />
                    {bookingReqTimes.length > 1 && (
                      <button onClick={() => setBookingReqTimes(bookingReqTimes.filter((_, j) => j !== i))} aria-label={t("spaces.bookingRemoveTime")} className="flex items-center justify-center min-w-[44px] min-h-[44px] shrink-0 text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"><X size={16} aria-hidden="true" /></button>
                    )}
                  </div>
                ))}
                {bookingReqTimes.length < 3 && (
                  <Button
                    onClick={() => setBookingReqTimes([...bookingReqTimes, ""])}
                    variant="ghost" size="sm" className="text-xs font-medium"
                  ><Plus size={12}  aria-hidden="true" /> {t("spaces.bookingAddTime")}</Button>
                )}
              </div>
              )}

              {/* Message */}
              {!bookingRequestDone && (
              <TextField
                form="multiline"
                value={bookingReqMessage}
                onChange={setBookingReqMessage}
                label={t("spaces.bookingRequestMessage")}
                placeholder={t("spaces.bookingRequestMsgPlaceholder")}
                rows={3}
                size="sm"
              />
              )}

              {/* Submit */}
              {bookingRequestDone ? (
                <>
                  <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                    <p role="status">{t("spaces.bookingRequestSent")}</p>
                  </NoticeBox>
                  <Button block onClick={() => setShowBookingRequest(false)}>{t('common.close')}</Button>
                </>
              ) : (
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setShowBookingRequest(false)} className="flex-1 text-fg-muted">{t("common.cancel")}</Button>
                  <Button onClick={submitBookingRequest} className="flex-1 font-bold">{t("spaces.bookingRequestSubmit")}</Button>
                </div>
              )}
          </AdaptiveSheet>
        )}

      {/* ── MODERATOR-ANFRAGEN-INBOX (Aufgabe 190d, Modul 6.12) ── */}
      {showRequestInbox && (() => {
        const inboxTemplate = spaceBookingTemplates.find(tp => tp.id === inboxTemplateId);
        if (!inboxTemplate) return null;
        const requests = myTemplateRequests[inboxTemplate.id] ?? [];
        const freeSlots = inboxTemplate.slots.filter(s => s.status === "free");
        return (
          <AdaptiveSheet open onClose={() => setShowRequestInbox(false)} size="md" className="space-y-4">
            <div className="flex items-center justify-between">
              <DialogTitle className="text-base font-bold text-fg flex items-center gap-2">
                <Inbox size={18} className="text-accent" aria-hidden="true" />
                {t("spaces.bookingRequestsTitle")}
              </DialogTitle>
              <DialogClose asChild>
                <Button variant="ghost" size="icon" aria-label={t("common.close")} className="text-fg-muted hover:text-fg"><X size={20} aria-hidden="true" /></Button>
              </DialogClose>
            </div>
            <p className="text-xs text-fg-muted">{inboxTemplate.title} · {inboxTemplate.date}</p>

            {requests.length === 0 ? (
              <p className="text-sm text-fg-muted text-center py-8">{t("spaces.bookingRequestsEmpty")}</p>
            ) : (
              <div className="space-y-3 max-h-[60vh] overflow-y-auto">
                {requests.map(req => {
                  const meta = BOOKING_REQUEST_STATUS_META[req.status];
                  // 1101a: Rückfall ist die Namens-Kaskade, nie der Anfang der
                  // Geräte-ID. `memberDisplayName` deckt auch den Fall ab, dass
                  // der Roster-Eintrag selbst nur die ID als „Name" trägt.
                  const requesterMember = selectedSpace?.members.find(m => m.deviceId === req.requestedBy);
                  const requesterName = requesterMember
                    ? memberDisplayName(requesterMember)
                    : resolveMemberName(req.requestedBy, identity?.deviceId ?? "");
                  const isAssigning = assignState?.reqId === req.id;
                  const counterSlot = req.status === "counter" && req.counterSlotId
                    ? inboxTemplate.slots.find(s => s.id === req.counterSlotId)
                    : undefined;
                  return (
                    <div key={req.id} className="bg-surface rounded-xl border border-line p-3 space-y-2">
                      {/* Anfragender + Status */}
                      <div className="flex items-center gap-2">
                        <div className="relative shrink-0">
                          <div className="w-9 h-9 rounded-full bg-icon-blue-solid text-white flex items-center justify-center text-sm font-bold" aria-hidden="true">{requesterName.charAt(0).toUpperCase()}</div>
                          <StatusDot size="sm" tone={meta.tone} ariaLabel={t(meta.labelKey)} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-fg truncate">{requesterName}</p>
                          <span className={`text-[11px] font-medium ${meta.text}`}>{t(meta.labelKey)}</span>
                        </div>
                      </div>

                      {/* Wunschzeiten + Nachricht */}
                      {req.preferredTimes && req.preferredTimes.length > 0 ? (
                        <p className="text-xs text-fg-muted"><span className="text-fg-muted">{t("spaces.bookingPreferredTimes")}:</span> {req.preferredTimes.join(", ")}</p>
                      ) : (
                        <p className="text-xs text-fg-muted italic">{t("spaces.bookingRequestNoTimes")}</p>
                      )}
                      {req.message && <p className="text-xs text-fg-muted bg-background rounded-lg p-2 whitespace-pre-wrap break-words">{req.message}</p>}
                      {counterSlot && (
                        <p className="text-[11px] text-accent">{t("spaces.bookingCounterProposal")}: {counterSlot.startTime} – {counterSlot.endTime}</p>
                      )}

                      {/* Aktionen — nur bei offenen Anfragen */}
                      {req.status === "pending" && !isAssigning && (
                        freeSlots.length > 0 ? (
                          <div className="flex flex-wrap gap-2">
                            <Button size="sm" onClick={() => setAssignState({ reqId: req.id, kind: "accept", slotId: null })} className="flex-1 min-w-[7rem] text-xs flex items-center justify-center gap-1">
                              <Check size={14} aria-hidden="true" /> {t("spaces.bookingRequestAccept")}
                            </Button>
                            <Button variant="secondary" size="sm" onClick={() => setAssignState({ reqId: req.id, kind: "counter", slotId: null })} className="flex-1 min-w-[7rem] bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs flex items-center justify-center gap-1">
                              <Repeat size={14} aria-hidden="true" /> {t("spaces.bookingRequestCounter")}
                            </Button>
                            <Button variant="soft" tone="danger" size="sm" onClick={() => declineRequest(req)} className="flex-1 min-w-[7rem] text-xs flex items-center justify-center gap-1">
                              <X size={14} aria-hidden="true" /> {t("spaces.bookingRequestDecline")}
                            </Button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="flex-1 text-[11px] text-warning italic">{t("spaces.bookingRequestNoFreeSlots")}</p>
                            <Button variant="soft" tone="danger" size="sm" onClick={() => declineRequest(req)} className="text-xs flex items-center justify-center gap-1">
                              <X size={14} aria-hidden="true" /> {t("spaces.bookingRequestDecline")}
                            </Button>
                          </div>
                        )
                      )}

                      {/* Slot-Zuweisung (Annehmen / Gegenvorschlag) */}
                      {isAssigning && assignState && (
                        <div className="space-y-2 border-t border-line pt-2">
                          <p className="text-xs text-fg-muted">{assignState.kind === "accept" ? t("spaces.bookingRequestPickSlot") : t("spaces.bookingRequestPickCounterSlot")}</p>
                          <div className="max-h-40 overflow-y-auto space-y-1">
                            {freeSlots.map(slot => {
                              const sel = assignState.slotId === slot.id;
                              return (
                                <button
                                  key={slot.id}
                                  onClick={() => setAssignState(s => s ? { ...s, slotId: sel ? null : slot.id } : s)}
                                  className={`w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm min-h-[44px] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                    sel
                                      ? "bg-accent-soft border border-accent text-accent"
                                      : "bg-surface border border-line text-fg hover:bg-surface"
                                  }`}
                                >
                                  <Clock size={12} className={sel ? "text-accent" : "text-fg-muted"} aria-hidden="true" />
                                  <span className="flex-1 text-start">{slot.startTime} – {slot.endTime}</span>
                                  {sel && <Check size={14} className="text-accent" aria-hidden="true" />}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex gap-2">
                            <Button variant="secondary" size="sm" onClick={() => setAssignState(null)} className="flex-1 text-fg-muted text-xs">{t("common.cancel")}</Button>
                            <Button
                              size="sm"
                              disabled={!assignState.slotId}
                              onClick={() => {
                                if (!assignState.slotId) return;
                                if (assignState.kind === "accept") acceptRequestWithSlot(req, assignState.slotId);
                                else counterRequestWithSlot(req, assignState.slotId);
                              }}
                              className="flex-1 font-bold text-xs"
                            >{assignState.kind === "accept" ? t("spaces.bookingRequestConfirmAccept") : t("spaces.bookingRequestConfirmCounter")}</Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </AdaptiveSheet>
        );
      })()}

      {/* ── Aufgabe 190e: VORLAGE BEARBEITEN (Moderator, Modul 6.12) ── */}
      {showEditTemplate && (
        <AdaptiveSheet open onClose={() => setShowEditTemplate(false)} size="md" className="space-y-4">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-base font-bold text-fg flex items-center gap-2">
              <Edit2 size={18} className="text-accent" aria-hidden="true" />
              {t("spaces.bookingEditTemplateTitle")}
            </DialogTitle>
            <DialogClose asChild>
              <Button variant="ghost" size="icon" aria-label={t("common.close")} className="text-fg-muted hover:text-fg"><X size={20} aria-hidden="true" /></Button>
            </DialogClose>
          </div>
          <div className="space-y-3">
            <TextField
              id="edit-template-title"
              value={editTemplateTitle}
              onChange={setEditTemplateTitle}
              label={t("spaces.bookingTemplateTitle")}
              placeholder={t("spaces.bookingTitlePlaceholder")}
              size="sm"
            />
            <TextField
              id="edit-template-date"
              form="date"
              value={editTemplateDate}
              onChange={setEditTemplateDate}
              label={t("spaces.bookingDateLabel")}
              size="sm"
            />
            <div>
              <label className="text-[10px] text-fg-muted mb-1 block">{t("spaces.bookingMaxPerMemberLabel")}</label>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 5, 10].map(n => (
                  <button
                    key={n}
                    onClick={() => setEditTemplateMaxPerMember(n)}
                    aria-pressed={editTemplateMaxPerMember === n}
                    className={`min-h-[44px] py-2 text-sm font-medium rounded-xl border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      editTemplateMaxPerMember === n
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-surface text-fg-muted hover:bg-surface-2"
                    }`}
                  >{n}</button>
                ))}
              </div>
              <p className="text-[10px] text-fg-muted mt-1">{t("spaces.bookingMaxPerMemberDesc")}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setShowEditTemplate(false)} className="flex-1 text-fg-muted">{t("common.cancel")}</Button>
              <Button onClick={submitEditTemplate} disabled={!editTemplateTitle.trim()} className="flex-1 font-bold">{t("common.save")}</Button>
            </div>
          </div>
        </AdaptiveSheet>
      )}

      {/* ── 180e: RAUM LÖSCHEN — Sicherheitsabfrage (Modul 6.2) ──
          Stufe 1: einfache Bestätigung. Hängen Unter-Räume dran, nennt sie die
          Anzahl und „Weiter\" führt zu Stufe 2 (Doppel-Bestätigung „Willst du es
          wirklich?\"). Ohne Unter-Räume löscht Stufe 1 direkt. */}
      {(() => {
        if (!selectedSpace || deleteRoomId === null) return null;
        const rooms = selectedSpace.rooms ?? [];
        const subCount = getRoomDescendants(rooms, deleteRoomId).length;
        const roomName = rooms.find(r => r.id === deleteRoomId)?.name ?? "";
        const hasSubs = subCount > 0;
        const close = () => { setDeleteRoomId(null); setDeleteRoomStage(1); deleteRoomStageRef.current = 1; };
        return (
          <>
            {/* Stufe 1 — Bestätigung (mit Unter-Raum-Anzahl, falls vorhanden). */}
            <ConfirmDialog
              open={deleteRoomStage === 1}
              // Beim Wechsel auf Stufe 2 hat onConfirm die Ref schon auf 2 gesetzt
              // (läuft vor dem Auto-Schließen) — dann NICHT schließen.
              onOpenChange={(o) => { if (!o && deleteRoomStageRef.current === 1) close(); }}
              title={t("spaces.deleteRoomConfirmTitle")}
              description={hasSubs
                ? t("spaces.deleteRoomConfirmBodyWithSubs", { name: roomName, count: subCount })
                : t("spaces.deleteRoomConfirmBody", { name: roomName })}
              confirmLabel={hasSubs ? t("spaces.deleteRoomContinue") : t("spaces.deleteRoomConfirm")}
              cancelLabel={t("common.cancel")}
              variant="destructive"
              onConfirm={() => {
                if (hasSubs) { deleteRoomStageRef.current = 2; setDeleteRoomStage(2); }
                else performDeleteRoom(deleteRoomId);
              }}
            />
            {/* Stufe 2 — Doppel-Bestätigung, nur bei Unter-Räumen. */}
            <ConfirmDialog
              open={deleteRoomStage === 2}
              onOpenChange={(o) => { if (!o) close(); }}
              title={t("spaces.deleteRoomDoubleConfirmTitle")}
              description={t("spaces.deleteRoomDoubleConfirmBody", { name: roomName, count: subCount })}
              confirmLabel={t("spaces.deleteRoomConfirmFinal")}
              cancelLabel={t("common.cancel")}
              variant="destructive"
              onConfirm={() => performDeleteRoom(deleteRoomId)}
            />
          </>
        );
      })()}

      {renderJoinConfirm()}

      {/* ── Aufgabe 190e: VORLAGE LÖSCHEN — Bestätigung (Modul 6.12) ── */}
      <ConfirmDialog
        open={deleteTemplateId !== null}
        onOpenChange={(o) => { if (!o) setDeleteTemplateId(null); }}
        title={t("spaces.bookingDeleteConfirmTitle")}
        description={t("spaces.bookingDeleteConfirmBody", { title: spaceBookingTemplates.find(tp => tp.id === deleteTemplateId)?.title ?? "" })}
        confirmLabel={t("spaces.bookingDeleteTemplate")}
        cancelLabel={t("common.cancel")}
        variant="destructive"
        onConfirm={confirmDeleteTemplate}
      />

      {/* ── 1004c: ROLLE ZUWEISEN — Rückfrage, wenn Rollen wegfallen (Modul 6.46) ──
          „Rolle zuweisen" ersetzt die ganze Rollen-Liste. Hat das Mitglied nur
          eine Rolle (der Normalfall, auch jeder Gast aus dem Wartezimmer), wird
          ohne Dialog gespeichert — er erscheint nur, wenn wirklich etwas
          wegfällt, und nennt dann genau was. `layer="stacked"`, weil die
          Zuweisung auch aus dem Organigramm-Blatt heraus kommen kann: dessen
          Ausblende-Nachlauf läge sonst über dem Dialog. */}
      <ConfirmDialog
        open={pendingRoleAssign !== null}
        onOpenChange={(o) => { if (!o) setPendingRoleAssign(null); }}
        layer="stacked"
        title={t("spaces.assignRoleReplaceTitle")}
        description={pendingRoleAssign ? t("spaces.assignRoleReplaceBody", {
          name: pendingRoleAssign.name,
          role: t(`spaces.role_${pendingRoleAssign.newRole}`, pendingRoleAssign.newRole),
          dropped: pendingRoleAssign.dropped.map(r => t(`spaces.role_${r}`, r as string)).join(", "),
        }) : null}
        confirmLabel={t("spaces.assignRoleReplaceConfirm")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => {
          const pending = pendingRoleAssign;
          setPendingRoleAssign(null);
          // Bestätigt wird, was gefragt wurde: steht inzwischen ein anderes Haus
          // offen, gehört die Zuweisung nicht dorthin.
          if (pending && pending.spaceId === selectedSpace?.id) void applyRoleChange(pending.deviceId, pending.newRole);
        }}
      />

      {/* ── 1171b: REPORT BOTTOM-SHEET (Nachricht oder Mitglied melden) ── */}
        {reportSheet && selectedSpace && (() => {
          const targetRoles = getTargetRoles(selectedSpace);
          const isMessage = reportSheet.type === "message";
          return (
            <AdaptiveSheet open onClose={() => { setReportSheet(null); setReportSent(false); }} size="md" className="space-y-4">
                <div className="flex items-center justify-between">
                  <DialogTitle className="text-lg font-bold text-fg flex items-center gap-2">
                    <Flag size={18} className="text-warning"  aria-hidden="true" />
                    {isMessage ? t('spaces.reportMessage') : t('spaces.reportMember')}
                  </DialogTitle>
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                      <X size={20} aria-hidden="true" />
                    </Button>
                  </DialogClose>
                </div>

                {reportSent ? (
                  /* Die Meldung ist raus. Der Melder sieht sonst nichts davon —
                     also steht die Bestätigung hier und bleibt, bis er zumacht. */
                  <>
                    <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                      <p role="status">{t('spaces.reportSentToast')}</p>
                    </NoticeBox>
                    <Button block onClick={() => { setReportSheet(null); setReportSent(false); }}>
                      {t('common.close')}
                    </Button>
                  </>
                ) : (
                <>
                {isMessage && reportSheet.preview && (
                  <div className="bg-surface border border-line rounded-xl px-3 py-2">
                    <div className="text-[10px] text-fg-muted uppercase tracking-wider mb-0.5">{t('spaces.reportPreviewLabel')}</div>
                    <div className="text-xs text-fg-muted line-clamp-3">{reportSheet.preview}</div>
                  </div>
                )}

                <div>
                  <label className="text-[10px] text-fg-muted mb-1.5 block uppercase tracking-wider">{t('spaces.reportTargetRole')}</label>
                  {/* Auswahl-FELD, keine Pillen: die Menge waechst mit den eigenen
                      Rollen des Hauses, damit ist die Breite nie garantiert
                      (0.1.15). Der Farbpunkt ist Zierrat — was die Rolle ist,
                      sagt ihr Name. */}
                  <SelectField
                    value={reportTargetRole}
                    onChange={setReportTargetRole}
                    options={targetRoles.map(r => ({
                      value: r.id,
                      label: r.label,
                      icon: (
                        <span
                          className={`w-3 h-3 rounded-full shrink-0 ${roleDotClass(roleBadgeTone(r.id, selectedSpace.customRoles))}`}
                          aria-hidden="true"
                        />
                      ),
                    }))}
                    ariaLabel={t('spaces.reportTargetRole')}
                    size="sm"
                  />
                  <p className="text-[10px] text-fg-muted mt-1.5">{t('spaces.reportTargetRoleHint')}</p>
                </div>

                <div className="flex items-center justify-between gap-3 bg-surface border border-line rounded-xl px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-fg">{t('spaces.reportAnonymous')}</div>
                    <div className="text-[10px] text-fg-muted leading-snug">
                      {reportAnonymous ? t('spaces.reportAnonymousOnDesc') : t('spaces.reportAnonymousOffDesc')}
                    </div>
                  </div>
                  <Toggle
                    checked={reportAnonymous}
                    onChange={(next) => setReportAnonymous(next)}
                    aria-label={t('spaces.reportAnonymous')}
                  />
                </div>

                <div>
                  <TextField
                    form="multiline"
                    value={reportNote}
                    onChange={setReportNote}
                    label={t('spaces.reportNote')}
                    placeholder={t('spaces.reportNotePlaceholder')}
                    rows={3}
                    maxLength={500}
                    size="sm"
                  />
                </div>

                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setReportSheet(null)} className="flex-1">{t('common.cancel')}</Button>
                  <Button variant="warn" onClick={submitReport} className="flex-1">{t('spaces.reportSend')}</Button>
                </div>
                </>
                )}
            </AdaptiveSheet>
          );
        })()}

      {/* ── 1176: BAGATELL-HINWEIS vor dem Soft-Block-Setzen ── */}
        {softBlockBagatelle && (
          <AdaptiveSheet open onClose={() => setSoftBlockBagatelle(null)} layer="stacked" size="md" className="border-warning/30 space-y-4">
              <div className="flex items-center gap-2">
                <AlertTriangle size={20} className="text-warning shrink-0"  aria-hidden="true" />
                <DialogTitle className="text-lg font-bold text-fg">{t('spaces.softBlockBagatelleTitle')}</DialogTitle>
              </div>
              <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.softBlockBagatelleBody')}</p>
              <div className="bg-warning-soft border border-warning/30 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-warning font-bold">{t('spaces.softBlockBagatelleNo')}</div>
                <div className="text-xs text-fg-muted">{t('spaces.softBlockBagatelleNoList')}</div>
              </div>
              <div className="bg-danger-soft border border-danger/30 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-danger font-bold">{t('spaces.softBlockBagatelleYes')}</div>
                <div className="text-xs text-fg-muted">{t('spaces.softBlockBagatelleYesList')}</div>
              </div>
              <div className="flex flex-col gap-2">
                <Button
                  variant="danger"
                  onClick={() => softBlockBagatelle && handleProceedToSoftBlockSheet(softBlockBagatelle.report)}
                  block
                  className="font-bold"
                >{t('spaces.softBlockBagatelleContinue')}</Button>
                <Button variant="secondary" onClick={() => setSoftBlockBagatelle(null)} block className="text-fg-muted">
                  {t('spaces.softBlockBagatelleAbort')}
                </Button>
              </div>
          </AdaptiveSheet>
        )}

      {/* ── 1176: SOFT-BLOCK-SHEET — Scope/Dauer/Begründung ── */}
        {softBlockSheet && (
          <AdaptiveSheet open onClose={() => { setSoftBlockSheet(null); setSoftBlockSuggestion(null); }} layer="stacked" size="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg flex items-center gap-2">
                  <Lock size={18} className="text-danger"  aria-hidden="true" />
                  {t('spaces.softBlockSheetTitle')}
                </DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              {softBlockSuggestion && softBlockSuggestion.stage > 1 && (
                <div className="bg-warning-soft border border-warning/30 rounded-xl px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-warning font-bold mb-1">
                    {t('spaces.softBlockStageLabel', { stage: softBlockSuggestion.stage })}
                  </div>
                  <div className="text-xs text-fg-muted">
                    {softBlockSuggestion.stage === 2
                      ? t('spaces.softBlockStage2Hint', { count: softBlockSuggestion.count30 })
                      : t('spaces.softBlockStage3Hint', { count: softBlockSuggestion.count90 })}
                  </div>
                </div>
              )}

              <div>
                <label className="text-[10px] text-fg-muted mb-1.5 block uppercase tracking-wider">{t('spaces.softBlockScopeLabel')}</label>
                {/* Zwei feste Moeglichkeiten MIT Erklaertext, gestapelt — das ist
                    der Fall der Auswahl-Karten (0.1.16), nicht der Pillen. */}
                <RadioCardGroup
                  options={(['space-post', 'space-call'] as SoftBlockScope[]).map(s => ({
                    value: s,
                    label: t(`spaces.softBlockScope_${s}`),
                    description: t(`spaces.softBlockScope_${s}_desc`),
                  }))}
                  value={softBlockScope}
                  onChange={setSoftBlockScope}
                  ariaLabel={t('spaces.softBlockScopeLabel')}
                />
              </div>

              <div>
                <label className="text-[10px] text-fg-muted mb-1.5 block uppercase tracking-wider">{t('spaces.softBlockDurationLabel')}</label>
                {/* Vier feste, kurze Werte — einzeilige Auswahl-Pillen. NICHT das
                    Dauer-Feld (0.1.18): das ist fuer frei eingebbare Zeitfenster,
                    hier sind es Vorgaben. */}
                <ChoicePills
                  options={[1, 2, 7, 30].map(d => ({ value: String(d), label: t('spaces.softBlockDurationDays', { count: d }) }))}
                  value={String(softBlockDays)}
                  onChange={v => setSoftBlockDays(Number(v))}
                  ariaLabel={t('spaces.softBlockDurationLabel')}
                />
                <p className="text-[10px] text-fg-muted mt-1.5">{t('spaces.softBlockDurationHint')}</p>
              </div>

              <TextField
                form="multiline"
                value={softBlockReason}
                onChange={setSoftBlockReason}
                label={t('spaces.softBlockReasonLabel')}
                placeholder={t('spaces.softBlockReasonPlaceholder')}
                rows={3}
                maxLength={500}
                size="sm"
              />

              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => { setSoftBlockSheet(null); setSoftBlockSuggestion(null); setSoftBlockError(null); }} className="flex-1 text-fg-muted">{t('common.cancel')}</Button>
                <Button
                  variant="danger"
                  onClick={handleSubmitSoftBlock}
                  className="flex-1 font-bold"
                  aria-describedby={softBlockError ? "softblock-absage" : undefined}
                >{t('spaces.softBlockConfirm')}</Button>
              </div>
              {softBlockError && <InlineError id="softblock-absage">{softBlockError}</InlineError>}
          </AdaptiveSheet>
        )}

      {/* ── 1208: PERMANENT-BANN BAGATELL-HINWEIS ── */}
        {permanentBanBagatelle && (
          <AdaptiveSheet open onClose={() => setPermanentBanBagatelle(null)} layer="stacked" size="md" className="border-danger/30 space-y-4">
              <div className="flex items-center gap-2">
                <Ban size={20} className="text-danger shrink-0"  aria-hidden="true" />
                <DialogTitle className="text-lg font-bold text-fg">{t('spaces.permanentBanBagatelleTitle')}</DialogTitle>
              </div>
              <p className="text-sm text-fg-muted leading-relaxed">{t('spaces.permanentBanBagatelleBody')}</p>
              <div className="bg-warning-soft border border-warning/30 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-warning font-bold">{t('spaces.softBlockBagatelleNo')}</div>
                <div className="text-xs text-fg-muted">{t('spaces.softBlockBagatelleNoList')}</div>
              </div>
              <div className="bg-danger-soft border border-danger/30 rounded-lg p-3 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-danger font-bold">{t('spaces.softBlockBagatelleYes')}</div>
                <div className="text-xs text-fg-muted">{t('spaces.softBlockBagatelleYesList')}</div>
              </div>
              <div className="flex flex-col gap-2">
                <Button
                  onClick={() => permanentBanBagatelle && handleProceedToPermanentBanSheet(permanentBanBagatelle.report)}
                  block
                  className="bg-danger hover:bg-danger focus-visible:ring-danger font-bold"
                >{t('spaces.permanentBanBagatelleContinue')}</Button>
                <Button variant="secondary" onClick={() => setPermanentBanBagatelle(null)} block className="text-fg-muted">{t('spaces.softBlockBagatelleAbort')}</Button>
              </div>
          </AdaptiveSheet>
        )}

      {/* ── 1208: PERMANENT-BANN SHEET — nur Begründungs-Eingabe ── */}
        {permanentBanSheet && (
          <AdaptiveSheet open onClose={() => setPermanentBanSheet(null)} layer="stacked" size="md" className="border-danger/30 space-y-4">
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg flex items-center gap-2">
                  <Ban size={18} className="text-danger"  aria-hidden="true" />
                  {t('spaces.permanentBanSheetTitle')}
                </DialogTitle>
                <DialogClose asChild>
                  <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              <div className="bg-danger-soft border border-danger/30 rounded-xl px-3 py-2">
                <div className="text-xs text-fg-muted leading-relaxed">{t('spaces.permanentBanSheetHint')}</div>
              </div>

              <TextField
                form="multiline"
                value={permanentBanReason}
                onChange={setPermanentBanReason}
                label={t('spaces.permanentBanReasonLabel')}
                placeholder={t('spaces.permanentBanReasonPlaceholder')}
                rows={3}
                maxLength={500}
                size="sm"
              />

              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => { setPermanentBanSheet(null); setPermanentBanError(null); }} className="flex-1 text-fg-muted">{t('common.cancel')}</Button>
                <Button
                  onClick={handleSubmitPermanentBan}
                  className="flex-1 bg-danger hover:bg-danger focus-visible:ring-danger font-bold"
                  aria-describedby={permanentBanError ? "permanentban-absage" : undefined}
                >{t('spaces.permanentBanConfirm')}</Button>
              </div>
              {permanentBanError && <InlineError id="permanentban-absage">{permanentBanError}</InlineError>}
          </AdaptiveSheet>
        )}

      {/* ── 1173b: Confirmation-Dialog wenn der Ersteller sich selbst keinen
         Lese-Zugriff auf den neuen/editierten Kanal gibt (Privacy by Design).
         Raum-Erstellung läuft seit 1195c inline im CreateRoomSheet — siehe
         dort die Self-Access-Buttons. ── */}
        {pendingCreateChannel && selectedSpace && (() => {
          const myRole = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role;
          const myRoleIsRealRole = !!myRole; // Auch "founder"/"admin" sind valide Rollen.
          const isEdit = pendingCreateChannel === "edit";
          const bodyKey = isEdit ? "spaces.channelNoSelfAccessBodyEdit" : "spaces.channelNoSelfAccessBody";
          const confirmKey = isEdit ? "spaces.channelSaveAnyway" : "spaces.channelCreateAnyway";
          return (
            <AdaptiveSheet open onClose={() => setPendingCreateChannel(null)} layer="stacked" size="md" className="space-y-4">
                <div className="flex items-center gap-2">
                  <Lock size={18} className="text-warning shrink-0"  aria-hidden="true" />
                  <DialogTitle className="text-lg font-bold text-fg">{t('spaces.channelNoSelfAccessTitle')}</DialogTitle>
                </div>
                <p className="text-sm text-fg-muted leading-relaxed">{t(bodyKey)}</p>
                {!myRoleIsRealRole && (
                  <p className="text-xs text-warning leading-relaxed">{t('spaces.channelNoSelfAccessNoRole')}</p>
                )}
                <div className="flex flex-col gap-2">
                  {myRoleIsRealRole && (
                    <Button onClick={() => handleGrantSelfAccessAndCreate()} block className="font-bold">
                      {t('spaces.channelGrantSelfAccess')}
                    </Button>
                  )}
                  <Button variant="secondary" onClick={() => persistCreateChannel()} block className="bg-surface-2 hover:bg-surface-2">
                    {t(confirmKey)}
                  </Button>
                  <Button variant="secondary" onClick={() => setPendingCreateChannel(null)} block className="text-fg-muted">
                    {t('common.cancel')}
                  </Button>
                </div>
            </AdaptiveSheet>
          );
        })()}

      {/* ── 1178a: URL-Antrag — Bottom-Sheet ── */}
        {urlSheetOpen && selectedSpace && (
          <AdaptiveSheet open onClose={() => setUrlSheetOpen(false)} dismissable={!urlSubmitting} layer="stacked" size="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Globe size={18} className="text-accent shrink-0"  aria-hidden="true" />
                  <DialogTitle className="text-lg font-bold text-fg">{t('spaces.publicUrlSheetTitle')}</DialogTitle>
                </div>
                <DialogClose asChild>
                  {/* Waehrend des Absendens gesperrt — genauso wie Esc und Klick
                      daneben (`dismissable` oben). Sonst liesse sich der laufende
                      Antrag mitten im Senden wegklicken. */}
                  <Button variant="ghost" size="icon" disabled={urlSubmitting} aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                    <X size={20} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>

              <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.publicUrlSheetIntro')}</p>

              {/* Slug-Wunsch */}
              {/* Die Adresse „aregoland.eu/" sass als Zierde IM Feld; das
                  Eingabefeld (0.1.37) gibt seine Fläche nicht her. Sie steht
                  jetzt in der Hilfszeile, die gleich die ganze Adresse zeigt.
                  Der belegt/frei-Stand ist die Fehler- bzw. Hilfszeile des
                  Feldes — vorher vier eigene Zeilen darunter. */}
              <TextField
                value={urlSlug}
                onChange={v => setUrlSlug(v.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                label={t('spaces.publicUrlSlugLabel')}
                placeholder="mein-raum"
                autoFocus
                maxLength={40}
                size="sm"
                error={
                  urlSlugStatus === "taken" ? t('spaces.publicUrlSlugTaken')
                  : urlSlugStatus === "reserved" ? t('spaces.publicUrlSlugReserved')
                  : urlSlugStatus === "invalid_format" ? t('spaces.publicUrlSlugInvalid')
                  : urlSlugStatus === "blocked" ? t('spaces.publicUrlSlugBlocked')
                  : undefined
                }
                hint={
                  urlSlugStatus === "available" ? t('spaces.publicUrlSlugAvailable')
                  : `aregoland.eu/${urlSlug || "mein-raum"} — ${t('spaces.publicUrlSlugHint')}`
                }
              />

              <div className="space-y-3 pt-2 border-t border-line">
                <p className="text-[11px] font-bold text-fg-muted uppercase tracking-wider">{t('spaces.publicUrlImpressumTitle')}</p>

                <TextField
                  value={urlName}
                  onChange={setUrlName}
                  label={t('spaces.publicUrlNameLabel')}
                  placeholder={t('spaces.publicUrlNamePlaceholder')}
                  size="sm"
                />
                <TextField
                  value={urlStreet}
                  onChange={setUrlStreet}
                  label={t('spaces.publicUrlStreetLabel')}
                  placeholder={t('spaces.publicUrlStreetPlaceholder')}
                  autoComplete="street-address"
                  size="sm"
                />
                <div className="grid grid-cols-3 gap-2">
                  <TextField
                    value={urlPlz}
                    onChange={setUrlPlz}
                    label={t('spaces.publicUrlPlzLabel')}
                    placeholder="12345"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    size="sm"
                  />
                  <TextField
                    value={urlCity}
                    onChange={setUrlCity}
                    label={t('spaces.publicUrlCityLabel')}
                    placeholder={t('spaces.publicUrlCityPlaceholder')}
                    autoComplete="address-level2"
                    size="sm"
                    className="col-span-2"
                  />
                </div>
                <TextField
                  value={urlCountry}
                  onChange={setUrlCountry}
                  label={t('spaces.publicUrlCountryLabel')}
                  placeholder="Deutschland"
                  autoComplete="country-name"
                  size="sm"
                />
                <TextField
                  value={urlContact}
                  onChange={setUrlContact}
                  label={t('spaces.publicUrlContactLabel')}
                  hint={t('spaces.publicUrlContactHint')}
                  placeholder={t('spaces.publicUrlContactPlaceholder')}
                  size="sm"
                />
              </div>

              <div className="pt-2 border-t border-line">
                <TextField
                  form="multiline"
                  value={urlNotes}
                  onChange={setUrlNotes}
                  label={t('spaces.publicUrlNotesLabel')}
                  placeholder={t('spaces.publicUrlNotesPlaceholder')}
                  rows={3}
                  size="sm"
                />
              </div>

              {/* An/aus für EINE Sache ist der Schalter (0.1.4), nicht ein rohes
                  Häkchen — der Zeilen-Rahmen hielt vorher kein Tap-Ziel. */}
              <div className="flex items-start gap-3 pt-2 border-t border-line">
                <Toggle
                  checked={urlDisclaimer}
                  onChange={setUrlDisclaimer}
                  aria-label={t('spaces.publicUrlDisclaimer')}
                />
                <span className="text-[11px] text-fg-muted leading-relaxed flex-1">{t('spaces.publicUrlDisclaimer')}</span>
              </div>

              <Button
                disabled={
                  urlSubmitting ||
                  urlSlugStatus !== "available" ||
                  !urlName.trim() ||
                  !urlStreet.trim() ||
                  !urlPlz.trim() ||
                  !urlCity.trim() ||
                  !urlCountry.trim() ||
                  !urlContact.trim() ||
                  !urlDisclaimer
                }
                block
                className="font-bold"
                onClick={async () => {
                  if (!identity || !selectedSpace) return;
                  setUrlError(null);
                  setUrlSubmitting(true);
                  try {
                    const impressumAddress = [
                      urlStreet.trim(),
                      `${urlPlz.trim()} ${urlCity.trim()}`.trim(),
                      urlCountry.trim(),
                    ].filter(Boolean).join('\n');
                    const result = await submitSpaceUrlRequest({
                      space_id: selectedSpace.id,
                      // 1422: Der Antrag ist jetzt gründer-signiert, und
                      // unterschreiben können wir nur mit der EIGENEN Identität
                      // — darum steht hier `identity.deviceId`. Für einen
                      // Gründer ist das dieselbe ID (die Sektion ist
                      // gründer-only); laufen die beiden auseinander, sagt der
                      // Server das ehrlich, statt eine fremde Kennung
                      // unbewiesen durchzuwinken.
                      gruender_id: identity.deviceId,
                      slug_wish: urlSlug.trim().toLowerCase(),
                      impressum_name: urlName.trim(),
                      impressum_address: impressumAddress,
                      impressum_contact: urlContact.trim(),
                      anmerkung: urlNotes.trim(),
                      version: window.__APP_VERSION ?? '',
                      platform: /Mobi|Android/i.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
                    }, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk });
                    if (result.ok) {
                      // Kein Erfolgs-Toast: die Karte trägt danach „Antrag in
                      // Prüfung (Issue #…)" — derselbe Satz, aber er bleibt
                      // stehen, statt nach sechs Sekunden zu verschwinden.
                      const fresh = await fetchSpaceUrlRequest(selectedSpace.id);
                      setUrlRequest(fresh);
                      setUrlSheetOpen(false);
                    } else if (result.reason === 'taken' || result.reason === 'reserved'
                            || result.reason === 'invalid_format' || result.reason === 'blocked') {
                      // Liegt am Wunsch-Namen — die Absage gehört damit AN DAS FELD
                      // (0.1.56), und dort steht sie über `urlSlugStatus` bereits.
                      // Der Toast daneben sagte dasselbe ein zweites Mal und war
                      // weg, bevor der Gründer den neuen Namen getippt hatte.
                      setUrlSlugStatus(result.reason);
                    } else if (result.error === 'rate_limited') {
                      setUrlError(t('spaces.publicUrlRateLimited'));
                    } else if (result.error === 'not_space_founder'
                            || result.error === 'signature_required'
                            || result.error === 'invalid_signature'
                            || result.error === 'timestamp_skew') {
                      // 1422: Der Gründer-Nachweis hat nicht getragen. Für einen
                      // echten Gründer bleibt genau ein Grund übrig: der Server
                      // kennt sein Haus noch nicht (die Anker-Zeile entsteht
                      // beim Öffnen des Hauses mit Internet). Das ist behebbar,
                      // also sagen wir wie — ein „geht nicht" ohne Grund ist
                      // keine Antwort (**P14**). Wortgleich zum Schutz-Antrag
                      // (1206), es ist derselbe Nachweis.
                      setUrlError(t('spaces.publicUrlNotFounder'));
                    } else {
                      // Nicht seine Angaben — also auch keine Aufforderung, sie zu
                      // ändern. Der Kenn-Code steht dabei, damit ein Bildschirmfoto
                      // uns weiterhilft (**P14**).
                      setUrlError(t('spaces.publicUrlSubmitFailedServer', { code: result.error }));
                    }
                  } finally {
                    setUrlSubmitting(false);
                  }
                }}
              >
                <Send size={14}  aria-hidden="true" />
                {urlSubmitting ? t('spaces.publicUrlSubmitting') : t('spaces.publicUrlSubmit')}
              </Button>
              {urlError && <InlineError id="url-antrag-absage">{urlError}</InlineError>}
          </AdaptiveSheet>
        )}

      {/* ── 1195c: Zentrale Raum-Erstellungs-Maske ──
         Eine Sheet für alle Tiefen. `pendingParentRoomId` steuert den
         Kontext: null = Raum direkt unterm Haus, sonst Sub-Raum unter dem
         Eltern-Raum. Self-Access-Hinweis ist inline (kein separater Dialog
         wie früher). Eintrittspunkte: „+ Raum"-Button in der Unterräume-
         Sektion (Wurzel) und im openRoom-Detail (eine Tiefe darunter). */}
        {showCreateRoom && selectedSpace && (() => {
          const rooms = selectedSpace.rooms ?? [];
          const parentRoom = pendingParentRoomId ? findRoomById(rooms, pendingParentRoomId) : null;
          const myRole = selectedSpace.members.find(m => memberHasDevice(m, identity?.deviceId))?.role;
          const myRoleIsRealRole = !!myRole;
          const houseName = selectedSpace.name;
          const sheetTitle = parentRoom
            ? t('spaces.createRoomTitleParent', { parent: parentRoom.name })
            : t('spaces.createRoomTitleHouse', { house: houseName });
          const closeSheet = () => {
            setShowCreateRoom(false);
            setRoomName("");
            setRoomMemberIds(new Set());
            setPendingParentRoomId(null);
          };
          // Pool für Mitglieder-Auswahl: alle Haus-Members außer mir selbst
          // (der Ersteller landet implizit über `creatorId`, nicht über
          // `memberIds`).
          const memberPool = selectedSpace.members.filter(m => !memberHasDevice(m, identity?.deviceId));
          return (
            <AdaptiveSheet open onClose={closeSheet} layer="stacked" size="md" className="space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers size={18} className="text-icon-violet shrink-0"  aria-hidden="true" />
                    <DialogTitle className="text-base font-bold text-fg truncate">{sheetTitle}</DialogTitle>
                  </div>
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon" aria-label={t('common.close')} className="text-fg-muted hover:text-fg">
                      <X size={20} aria-hidden="true" />
                    </Button>
                  </DialogClose>
                </div>

                <TextField
                  value={roomName}
                  onChange={setRoomName}
                  label={t('spaces.createRoomName')}
                  placeholder={t('spaces.createRoomNamePlaceholder')}
                  autoFocus
                  maxLength={60}
                  size="sm"
                />

                <div className="space-y-1">
                  <label className="text-[11px] text-fg-muted">{t('spaces.createRoomMembers')}</label>
                  {memberPool.length === 0 ? (
                    <p className="text-[11px] text-fg-muted py-2">{t('spaces.createRoomNoMembers')}</p>
                  ) : (
                    // Mehrere aus einer festen Menge → Mehrfachauswahl (0.1.38).
                    // Die Zeile klickt ganz, nicht nur das Häkchen, und der Stand
                    // steht als Text darunter. Der Initialen-Kreis war reine
                    // Zierde; Name und Rolle stehen weiter in der Zeile.
                    <div className="max-h-48 overflow-y-auto bg-background border border-line rounded-xl p-2">
                      <MultiSelect
                        form="list"
                        options={memberPool.map(m => ({
                          value: m.deviceId,
                          label: `${memberDisplayName(m)} · ${t(`spaces.role_${m.role}`)}`,
                        }))}
                        value={[...roomMemberIds]}
                        onChange={ids => setRoomMemberIds(new Set(ids))}
                        ariaLabel={t('spaces.createRoomMembers')}
                        summary={t('spaces.createRoomMembersChosen', { count: roomMemberIds.size, total: memberPool.length })}
                      />
                    </div>
                  )}
                </div>

                <div className="bg-warning-soft border border-warning/30 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Lock size={12} className="text-warning shrink-0"  aria-hidden="true" />
                    <span className="text-[11px] font-bold text-warning uppercase tracking-wider">{t('spaces.subroomNoSelfAccessTitle')}</span>
                  </div>
                  <p className="text-[11px] text-fg-muted leading-relaxed">{t('spaces.createRoomSelfAccessHint')}</p>
                  {!myRoleIsRealRole && (
                    <p className="text-[11px] text-warning leading-relaxed">{t('spaces.createRoomNoRoleWarning')}</p>
                  )}
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t border-line">
                  {myRoleIsRealRole && (
                    <Button block disabled={!roomName.trim()} onClick={() => persistCreateRoom(true)}>
                      {t('spaces.createRoomGrantSelfAccess')}
                    </Button>
                  )}
                  <Button variant="secondary" block disabled={!roomName.trim()} onClick={() => persistCreateRoom(false)}>
                    {t('spaces.createRoomCreateAnyway')}
                  </Button>
                  <Button variant="ghost" block onClick={closeSheet}>
                    {t('common.cancel')}
                  </Button>
                </div>
            </AdaptiveSheet>
          );
        })()}

      {/* 1217c: Hinzufügen-Dialog für Haus-Knoten */}
        {selectedSpace && showAddNodeDialog && (
          <AdaptiveSheet open onClose={() => setShowAddNodeDialog(false)} dismissable={!addNodeSubmitting} size="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <DialogTitle className="text-lg font-bold text-fg">{t('spaces.nodesAddTitle')}</DialogTitle>
                <button
                  type="button"
                  onClick={() => { if (!addNodeSubmitting) setShowAddNodeDialog(false); }}
                  aria-label={t('common.cancel')}
                  className="p-2 text-fg-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-accent rounded-lg w-11 h-11 flex items-center justify-center"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>

              <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.nodesAddIntro')}</p>

              <TextField
                id="add-node-token"
                form="multiline"
                value={addNodeToken}
                onChange={v => { setAddNodeToken(v); setAddNodeError(null); }}
                label={t('spaces.nodesTokenLabel')}
                hint={t('spaces.nodesTokenHint')}
                placeholder={t('spaces.nodesTokenPlaceholder')}
                rows={3}
                size="sm"
              />
              <TextField
                id="add-node-label"
                value={addNodeLabel}
                onChange={setAddNodeLabel}
                label={t('spaces.nodesLabelLabel')}
                placeholder={t('spaces.nodesLabelPlaceholder')}
                maxLength={120}
                size="sm"
              />

              {/* Genau EINE Möglichkeit aus wenigen, je mit Erklärzeile → die
                  Auswahl-Karten (0.1.16) statt roher Radio-Knöpfe. */}
              <div className="space-y-1.5">
                <p className="text-xs text-fg-muted">{t('spaces.nodesScopeQuestion')}</p>
                <RadioCardGroup<"all" | "rooms">
                  value={addNodeScopeMode}
                  onChange={setAddNodeScopeMode}
                  ariaLabel={t('spaces.nodesScopeQuestion')}
                  options={[
                    { value: "all", label: t('spaces.nodesScopeAllLabel'), description: t('spaces.nodesScopeAllHint') },
                    { value: "rooms", label: t('spaces.nodesScopeRoomsLabel'), description: t('spaces.nodesScopeRoomsHint') },
                  ]}
                />
              </div>

              {addNodeScopeMode === "rooms" && (
                <div className="space-y-1.5">
                  <p className="text-xs text-fg-muted">{t('spaces.nodesPickRooms')}</p>
                  {(selectedSpace.rooms ?? []).length === 0 ? (
                    <p className="text-xs text-fg-muted italic">{t('spaces.nodesNoRooms')}</p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto bg-surface border border-line rounded-xl p-2">
                      <MultiSelect
                        form="list"
                        options={(selectedSpace.rooms ?? []).map(room => ({ value: room.id, label: room.name }))}
                        value={[...addNodeRoomIds]}
                        onChange={ids => setAddNodeRoomIds(new Set(ids))}
                        ariaLabel={t('spaces.nodesPickRooms')}
                        summary={t('spaces.nodesRoomsChosen', { count: addNodeRoomIds.size, total: (selectedSpace.rooms ?? []).length })}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-line">
                <Button
                  variant="secondary"
                  onClick={() => { if (!addNodeSubmitting) setShowAddNodeDialog(false); }}
                  disabled={addNodeSubmitting}
                  className="flex-1 text-fg-muted"
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  disabled={addNodeSubmitting || !addNodeToken.trim() || !identity || (addNodeScopeMode === "rooms" && addNodeRoomIds.size === 0)}
                  className="flex-1"
                  onClick={async () => {
                    if (!identity) return;
                    setAddNodeSubmitting(true);
                    setAddNodeError(null);
                    const scopedRooms = addNodeScopeMode === "rooms" ? Array.from(addNodeRoomIds) : [];
                    const result = await claimSpaceNode({
                      token: addNodeToken.trim(),
                      space_id: selectedSpace.id,
                      claimed_by: identity.deviceId,
                      signingKey: getSigningKey(identity),
                      scoped_rooms: scopedRooms,
                      label: addNodeLabel.trim() || undefined,
                    });
                    setAddNodeSubmitting(false);
                    if (result.ok) {
                      setShowAddNodeDialog(false);
                      setAddNodeToken("");
                      setAddNodeLabel("");
                      setAddNodeScopeMode("all");
                      setAddNodeRoomIds(new Set());
                      // Kein Erfolgs-Toast: der Knoten steht ab jetzt in der Liste.
                    } else {
                      const messages: Record<string, string> = {
                        token_not_found: t('spaces.nodesErrorTokenNotFound'),
                        token_already_claimed: t('spaces.nodesErrorTokenUsed'),
                        token_expired: t('spaces.nodesErrorTokenExpired'),
                        // 1273 Schritt R: Der Server nimmt einen Knoten nur von
                        // jemandem an, der zum Haus gehört. Ohne diese Zeile
                        // fiele die Absage auf „Bitte erneut versuchen" — ein
                        // „geht nicht" ohne Grund (P14), und Wiederholen hätte
                        // nie geholfen.
                        not_space_insider: t('spaces.nodesErrorNotFounder'),
                        invalid: t('spaces.nodesErrorInvalid'),
                        network: t('spaces.nodesErrorNetwork'),
                      };
                      setAddNodeError(messages[result.error ?? 'invalid'] ?? t('spaces.nodesErrorInvalid'));
                    }
                  }}
                >
                  {addNodeSubmitting ? t('spaces.nodesAdding') : t('spaces.nodesAddConfirm')}
                </Button>
              </div>
              {addNodeError && <InlineError id="knoten-absage">{addNodeError}</InlineError>}
          </AdaptiveSheet>
        )}

      {/* 1217c: Entfernen-Bestätigung für Haus-Knoten */}
        {selectedSpace && revokeNodeId && (() => {
          const node = spaceNodes.find(n => n.id === revokeNodeId);
          const labelText = node?.label || t('spaces.nodesUnnamed');
          return (
            <AdaptiveSheet open onClose={() => { setRevokeNodeId(null); setRevokeNodeError(null); }} dismissable={!revokeNodeBusy} size="md" className="space-y-4">
                <DialogTitle className="text-lg font-bold text-fg">{t('spaces.nodesRevokeTitle')}</DialogTitle>
                <p className="text-sm text-fg-muted">{t('spaces.nodesRevokeBody', { label: labelText })}</p>
                <p className="text-xs text-fg-muted leading-relaxed">{t('spaces.nodesRevokeBodyDetails')}</p>
                <div className="flex gap-2 pt-2 border-t border-line">
                  <Button
                    variant="secondary"
                    disabled={revokeNodeBusy}
                    onClick={() => setRevokeNodeId(null)}
                    className="flex-1 text-fg-muted"
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    disabled={revokeNodeBusy || !identity}
                    onClick={async () => {
                      if (!identity || !revokeNodeId) return;
                      setRevokeNodeBusy(true);
                      const ok = await revokeSpaceNode(revokeNodeId, identity.deviceId, getSigningKey(identity));
                      setRevokeNodeBusy(false);
                      if (ok) {
                        // Kein Erfolgs-Toast: der Knoten ist aus der Liste weg.
                        setRevokeNodeError(null);
                        setRevokeNodeId(null);
                      } else {
                        setRevokeNodeError(t('spaces.nodesErrorNetwork'));
                      }
                    }}
                    className="flex-1"
                    aria-describedby={revokeNodeError ? "knoten-weg-absage" : undefined}
                  >
                    {revokeNodeBusy ? t('spaces.nodesRevoking') : t('spaces.nodesRevokeConfirm')}
                  </Button>
                </div>
                {revokeNodeError && <InlineError id="knoten-weg-absage">{revokeNodeError}</InlineError>}
            </AdaptiveSheet>
          );
        })()}
      </>
    );
  }

  return null;
}
