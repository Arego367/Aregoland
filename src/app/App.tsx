import type { WireReply } from "@/app/lib/reply-quote";
import { loadTimetableEntries } from "@/app/lib/timetable";
import { clockStamp } from "@/app/lib/clock-format";
import { createRingGiveUp } from "@/app/lib/group-ring-give-up";
import { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from "react";
import ColumnFrame from "@/app/components/ColumnFrame";
import { useReplaceConfirm } from "@/app/components/ColumnReplaceConfirm";
import { ScreenStanding } from "@/app/components/ScreenStanding";
import { noteScreenRender } from "@/app/lib/load-times";
import type { TestNavigator } from "@/app/lib/testmode/navigator";
import { GROUP_CREATED_BY_APPROVAL_EVENT } from "@/app/lib/group-create-request";
import { MotionConfig } from "@/app/components/ui/motion";
import { closeOpenLayers } from "@/app/components/ui/overlay";

import { AppErrorBoundary } from "@/app/components/AppErrorBoundary";
import { QuietBoundary } from "@/app/components/QuietBoundary";
import AppToastHost from "@/app/components/AppToast";
import { showAppToast } from "@/app/lib/app-toast";
import { SCREEN_CHUNKS, withChunkRecovery, preloadScreen, holdStallReload, reloadForTestPieces } from "@/app/screen-chunks";
import { ScreenLoadBoundary, lastScreenError } from "@/app/components/ScreenLoadBoundary";
import { CHAT_CALL_PIECE_WAIT_MS, chunkPhase, chunkPhaseText } from "@/app/lib/chunk-phase";
import ListenLatchBanner, { AfterPaint, BackgroundBoundary, markPieceLoadError } from "@/app/components/ListenLatchBanner";
import BannerRow from "@/app/components/BannerRow";
import { armListenLatch, listenLatchReasonKeys } from "@/app/lib/listen-latch";
import { useListenLatchFailure } from "@/app/hooks/use-listen-latch-failure";
import IncomingCallBanner, { type IncomingCallInfo } from "@/app/components/IncomingCallBanner";
import CallAnnouncer from "@/app/components/CallAnnouncer";
// ── Bildschirme werden nachgeladen (Deckblatt 1059) ────────────────────────
// Jeder Hauptbildschirm liegt in einem eigenen Stueck und wird erst geholt,
// wenn er zum ersten Mal gezeigt wird. Was der Nutzer nie oeffnet, laedt er
// nie. Die Lade-Funktionen stehen in screen-chunks.ts — dieselbe Liste holt
// beim Start den Bildschirm vorab, auf dem der Nutzer wirklich landet.
// Die Startseite (DashboardScreen) bleibt bewusst fest im Start-Buendel: sie
// ist der Normalfall des ersten Bildschirms.
const ProfileScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.profile));
// 1966: Empfang, Verbindungen und Geräte-Abgleich liegen im Hintergrund-Stück.
// Der Riegel wird HIER gespannt, beim Laden des Moduls — genau dort, wo das
// Stück nachgeladen wird: die gemeinsame Leitung geht erst auf, wenn es alles
// registriert hat (`listen-latch.ts`). Das Stück selbst wird mit dem ersten
// Rendern geholt, liegt im Vorrat und hängt am Build-Wächter (ein Stück, nie
// statisch am Start).
armListenLatch();
const loadBackgroundPiece = withChunkRecovery(() => import("@/app/components/BackgroundPiece"));
/** Das Stück laden; ein Ladefehler wird markiert, damit `AfterPaint` ihn von einem Render-Fehler trennt. */
const backgroundPiece = () => loadBackgroundPiece().catch(markPieceLoadError);
const BackgroundPiece = lazy(backgroundPiece);
// 3653c: the test mode, only in the test app's bundle (lib/test-app.ts).
const TestModeHost = TEST_APP ? lazy(() => import("@/app/components/testmode/TestModeHost").catch((err) => {
  reloadForTestPieces(err); // 6721: lazy() keeps the rejection — only a fresh page helps
  throw err;
})) : null;
// 1966 (Schritt F): Flächen, die erst auf ein Ereignis oder einen Zustand hin
// erscheinen, liegen im selben Stück — ohne Netz nutzbar, darum im Vorrat, aber
// nicht vor dem ersten Bildschirm. Gerendert über `<AfterPaint>`.
const OnboardingScreen = lazy(() => backgroundPiece().then((m) => ({ default: m.OnboardingScreen })));
const ContactDetailModal = lazy(() => backgroundPiece().then((m) => ({ default: m.ContactDetailModal })));
const CallOverlay = lazy(() => backgroundPiece().then((m) => ({ default: m.CallOverlay })));
const SpaceCallOverlay = lazy(() => backgroundPiece().then((m) => ({ default: m.SpaceCallOverlay })));
const RestoreChoiceDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.RestoreChoiceDialog })));
const RecoveryAskDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.RecoveryAskDialog })));
const ContactLinkDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.ContactLinkDialog })));
const ContactShareDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.ContactShareDialog })));
const ContactRequestDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.ContactRequestDialog })));
const AlIdForcedNoticeDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.AlIdForcedNoticeDialog })));
const ThemeLinkDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.ThemeLinkDialog })));
const PendingShareDialog = lazy(() => backgroundPiece().then((m) => ({ default: m.PendingShareDialog })));
// 3400 (card 0.1.104 ④): a report handed over from a public page in the
// address fragment. Loaded only when the app was opened with one.
const PageReportHandover = lazy(() => import("./components/PageReportHandover"));
const OPENED_WITH_PAGE_REPORT = typeof location !== "undefined" && location.hash.startsWith("#melden=");
const QRCodeScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.qrcode));
const SettingsScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.settings));
import type { GearSettingsSubmenu } from "./components/SettingsScreen";
import type { ContactShareResult } from "./components/ContactShareDialog";
import { requestRefusalText } from "@/app/lib/contact-refusal";
const HelpScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.help));
import DashboardScreen from "@/app/components/DashboardScreen";
import { CARDS_CORE_READY_EVENT, whenCards } from "@/app/lib/core/app-core";
const MoneyScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.money));
const WeatherScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.weather));
const FamilyTab = lazy(withChunkRecovery(SCREEN_CHUNKS.family));
const MenschenScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.menschen));
const GroupProfileScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.groupProfile));
const SpacesScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.spaces));
const DiscoverScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.discover));
const WorldScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.world));
const KreisScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.kreis));
const DiaryScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.diary));
const PasswordsScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.passwords));
const CookingScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.cooking));
// 4409: named, so the call line can say what the stall watch found for it.
const ChatScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.chatConversation, "chatConversation"));
const CloudScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.cloud));
const CalendarScreen = lazy(withChunkRecovery(SCREEN_CHUNKS.calendar));
import { useVersionSync, setSilentRestartBusy } from "@/app/lib/version-sync";
import NativeUpdateBanner from "@/app/components/NativeUpdateBanner";
import DesktopUpdateBanner from "@/app/components/DesktopUpdateBanner";
import UpdateReadyBanner from "@/app/components/UpdateReadyBanner";
import PlaygroundBanner from "@/app/components/PlaygroundBanner";
import { TEST_APP, TEST_HANGUP_EVENT, TEST_INCOMING_CALL_EVENT, offerTestBridge, offeredTestHouseCall } from "@/app/lib/test-app";
import type { TestCalls, TestGroupCall, TestHouseCall, TestWay } from "@/app/lib/testmode/app-bridge";
import DeviceUnlistedBanner from "@/app/components/DeviceUnlistedBanner";
import ProofMissingBanner from "@/app/components/ProofMissingBanner";
import LineElsewhereBanner from "@/app/components/LineElsewhereBanner";
import { lineDownReasonKeys } from "@/app/lib/signaling-line-state";
import GuardianCertBanner from "@/app/components/GuardianCertBanner";
import GuardianSettingTooOldBanner from "@/app/components/GuardianSettingTooOldBanner";
import NativeUpdateRequiredScreen from "@/app/components/NativeUpdateRequiredScreen";
import AccountLockedModal, { isSelfLocked } from "@/app/components/AccountLockedModal";
import LockScreen from "@/app/components/LockScreen";
import SendToChatHost from "@/app/components/SendToChatHost";
import type { SendTarget } from "@/app/lib/send-targets";
import SecurityGateScreen from "@/app/components/SecurityGateScreen";
import LockShield from "@/app/components/LockShield";

import {
  loadIdentity, createIdentity, UserIdentity, getSigningKey, saveAlId, getVerwalter,
  buildWhoamiUrl, quarantineUnreadableIdentity, resumeStagedLink, stagedLinkProblem, type StagedLinkOutcome,
} from "@/app/auth/identity";
import BootProblemScreen, { classifyIdentityCreateError, type BootProblem } from "@/app/components/BootProblemScreen";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { resolveFamilyVerbuende } from "@/app/lib/signal/guardian-targets";
import { verifyStoredAttestations } from "@/app/lib/contact-device-rosters";
import { dropStrangerRosterProfiles } from "@/app/lib/device-roster-share";
import { pruneTombstonedKnownDevices } from "@/app/lib/contact-tombstone-prune";
import { isDeviceId } from "@/app/auth/crypto";
import { wipeLocalAccount, deleteAccountOnServer, isAccountWipeInProgress, noteAccountDeletedPushDuringOwnWipe } from "@/app/auth/account-deletion";
import { isAccountEnded, markAccountEnded, clearAccountEnded, isAccountDeletedAnswer } from "@/app/auth/account-ended";
import AccountEndedScreen from "@/app/components/AccountEndedScreen";
import { setDeviceTrust } from "@/app/auth/device-trust";
import { recordContact } from "@/app/auth/security-lock";
import { loadFsk, initFsk, saveFsk, isOnboardingDone, markOnboardingDone, accountFskRaisedSince, mirrorProvenAge, ACCOUNT_FSK_LEVELS, type AccountFskLevel, type FskStatus } from "@/app/auth/fsk";
import { startChildLinkRequestFlusher } from "@/app/lib/child-link-pending";
import { hasFskFor, isScreenFskBlocked, FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { isTileReachable, isTileShown, subscribeTileGate } from "@/app/lib/tile-gate";
import { OPEN_COOKING_EVENT, OPEN_FOOD_OFFER_EVENT, SHARE_RECIPE_EVENT, type CircleEventPreset, type OpenCookingDetail, type OpenFoodOfferDetail, type ShareRecipeDetail } from "@/app/lib/cooking-nav";
import { deriveRoomId, decodePayload, type ContactSharePayload } from "@/app/auth/share";
import { fanOutText, fanOutFile, fanOutChatSignal, correctGroupMessage, deleteGroupMessage, deleteMessageForBoth } from "@/app/lib/message-fanout";
import {
  loadContacts, saveContact, blockContact, wirePersonQueues,
} from "@/app/auth/contacts";
import { forgetPersonQueues } from "@/app/lib/person-queues";
import { isAppLockActive, setAppLockedNow } from "@/app/auth/app-lock";
import { getContactNote, saveContactNote } from "@/app/lib/contact-notes";
// 1094b: Meldung über einen Zwangstausch der AL-ID (Card 2.1.19).
import { decodeThemeShare, type ThemeConfig } from "@/app/lib/theme";
import {
  getContactRequest, removeContactRequest, markContactRequestDeclined, contactRequestEntryId, type IncomingContactRequest,
} from "@/app/lib/contact-requests";
import { isChildAccount } from "@/app/lib/child-lock";
import { ensureChildAccountAnchor } from "@/app/lib/fsk-actions";
import { ensureEudiHashRegistered, requiresTouchToSign } from "@/app/auth/identity";
import {
  getContactShare, removeContactShare, type IncomingContactShare,
} from "@/app/lib/contact-shares";
import {
  pendingSharesFromPerson, acceptPendingShareResult, declinePendingShare, reconcilePendingShares,
  pendingShareText, getPendingShare, PENDING_SHARE_ADDED_EVENT, PENDING_SHARES_EVENT, type PendingShare,
} from "@/app/lib/share-consent";
import { sendSymPairing, sendContactRequest, learnPairedSignalBundle } from "@/app/lib/contact-pairing";
import { learnIdentityKeyFromPresence, getLearnedIdentityKey } from "@/app/lib/learned-identity-keys";
import i18n from "@/i18n/i18n";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";

import {
  loadGroupMembers, loadGroupMeta, isGroupId, groupWireMeta, refreshOwnFounderProof, type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { type MenschenEntry } from "@/app/lib/menschen";
import { applyTheme, loadTheme } from "@/app/lib/theme";
import { rememberScreen, readSpot, type UiSpot } from "@/app/lib/ui-restore";
import { chatBackStop, chatBackTarget, chatOriginOnOpen, type ChatOrigin } from "@/app/lib/chat-back";
import { installDeviceBack, setDeviceBackFallback } from "@/app/lib/device-back";
import { installBrowserBack, syncBrowserBack } from "@/app/lib/browser-back";
import { isDemoRun } from "@/app/lib/demo-run";
import { houseBackLink, trailAfterMove, trailBack, trailWithout, trailWithSpot, type HousePlace, type SettingsPageSpot, type TrailStop } from "@/app/lib/screen-trail";
import { pruneDrafts } from "@/app/lib/drafts";
import { initBackground } from "@/app/lib/background";
import { runGroupToSpaceRollbackOnce } from "@/app/lib/group-to-space-rollback";
import { adoptStoredRosterAlIdsIntoContacts } from "@/app/lib/space-roster-contact-al-id";
import {
  savePersistedChat, loadPersistedChats, updateChatLastMessage,
  clearChatUnread, getTotalUnread, getGroupUnread,
  CHATS_CHANGED_EVENT,
  loadHistory, saveHistory, type StoredMessage,
  savePendingMessage, savePendingFile,
  removePendingMessages, removePendingFiles, updatePendingMessageText, updateMessagesStatus,
  loadContactStatuses, setContactStatus,
  type ContactStatus,
  chatPeerId, identityChatRowFor,
} from "@/app/lib/chats";
import { ownIdentityForDevice, ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { readIdentityKeys } from "@/app/lib/identities/keys";
import { saveIdentityContact } from "@/app/lib/identities/identity-contacts";
import { kreisDeviceId, kreisIdentity, kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { returnToMainNamespace } from "@/app/lib/identities/one-view";
import { resolveAllKnownRooms } from "@/app/lib/call-targets";
import { markMissedCallsSeen, buildCallChatMessage, appendCallToHistory, saveCallLogEntry } from "@/app/lib/calls";
import { purgeSafeSpaceGroups } from "@/app/lib/safe-space";
import { removeGroupForMe } from "@/app/lib/group-teardown";
import { buildOwnerHandover, defaultSuccessor, groupOwnership } from "@/app/lib/group-ownership";
import { groupInviteStatus, noteGroupInviteResult } from "@/app/lib/group-invite-status";
import {
  migrateGroupsToBoundIds,
  pendingGroupMoveAnnouncements,
  markGroupMoveAnnounced,
  currentGroupId,
  buildGroupMoveProof,
} from "@/app/lib/group-move";
import { computeOwnFamilyRound } from "@/app/lib/family-round";
import { migrateFamilyGroupsToNormalGroups } from "@/app/lib/family-group-migrate";
import { SpaceCallManager, type SpaceCallState, type SpaceCallParticipant, type CallMediaType } from "@/app/lib/space-call-manager";
import type { CameraProblem } from "@/app/lib/camera-problem";
import type { MicLoss } from "@/app/lib/call-mic";
import type { ScreenProblem } from "@/app/lib/screen-problem";
import { generateGroupCallSpaceId, buildGroupCallE2EE, cleanupGroupCallKeys, maxGroupCallMembers } from "@/app/lib/group-call";
import { guestCallGone, guestCallReturn, guestCallStillRuns, guestJoinUnanswered, inviterChat, noteGuestCall, setGuestCallHere, setGuestCallRefusal, startGuestCallReturn, useGuestCallReturn, type GuestCall } from "@/app/lib/guest-call-return";
import { groupCallLiveMessage, groupCallLiveTeller, groupCallLiveSendTo, groupCallLiveTimes, groupCallLiveOf, groupCallLiveFull, setOwnGroupCallSpace } from "@/app/lib/group-call-live";
import { ownDeviceIds } from "@/app/lib/tasks";
import type { GroupCallRingMessage, GroupCallKeyMessage } from "@/app/lib/p2p-manager";
import { getLineProof } from "@/app/auth/ownership-proof";
import { buildDeliveryIndex, deliveryFanOut } from "@/app/lib/delivery-targets";
import { base64StringToBlob } from "@/app/lib/file-chunk-store";
import { deliver, deliveryWakeChannels, openDirectFanout, type DeliveryTarget, type DirectFanout } from "@/app/lib/delivery-pipeline";
import { sendDeliveryWake, type DeliveryWaker } from "@/app/lib/delivery-push";

/**
 * Wer weckt — für die Sorten, die durch die Zustell-Tür gehen (1661). WEN und
 * WOMIT sagt dort die Zeile; hier steht nur, mit welchem Gerät und welchem
 * Schlüssel.
 */
function waker(me: { deviceId: string; publicKeyJwk: JsonWebKey } & Parameters<typeof getSigningKey>[0]): DeliveryWaker {
  return { deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signingKey: getSigningKey(me) };
}

// 1875: Wer einen Menschen entfernt, schickt ihm nichts mehr — auch nicht aus
// den Warteschlangen außerhalb des Topfs. Hier im Modul-Rumpf und nicht in einem
// Effekt: gewired, bevor irgendetwas rendert oder ein Abgleich ankommt. Warum es
// hereingereicht und nicht in `contacts.ts` importiert wird, steht dort.
wirePersonQueues(forgetPersonQueues);
import { purgePersonLocally } from "@/app/lib/person-purge";
import { provenAccountAnchor, provenAccountKey } from "@/app/lib/account-key-cert";
import { notifyCallHandledElsewhere, CALL_HANDLED_ELSEWHERE_EVENT, type CallHandledElsewhereDetail } from "@/app/lib/call-ring-sync";
// 867: Eine hinterlegte Konto-Rettung veraltet still, wenn das Konto-Geheimnis
// rotiert (685). Der Start frischt sie dann auf — aber nur, wenn der Nutzer
// überhaupt einmal hinterlegt hat.
import { ensureWorldSeeded } from "@/app/lib/world-storage";
import { initPhotoBackupManager } from "@/app/lib/photo-backup-manager";
import { initNestCaptureManager } from "@/app/lib/nest/nest-capture-manager";
import { NEST_PAIR_OPEN_EVENT, nestCodeParam } from "@/app/lib/nest/nest-pair-open";
import { flushNativeColdStartCalls, suppressSystemIncomingCallUi, nativeSetWeatherWidgetLocation, nativeNotifyCallScreenVisible, nativeNotifyCallEnded } from "@/app/lib/native/bridge";
import { noteCallRoom } from "@/app/lib/signal/call-room-token";
import { loadOwnSenderKey } from "@/app/lib/sender-keys";
// 956: Akku-Ausnahme — einmal fragen, damit Android die App nicht schlafen legt
// und wartende Nachrichten liegen bleiben.
import { scheduleBatteryExemptionAsk } from "@/app/lib/battery-exemption";
import { logCallDiag, nativeCallIncomingSince, shortId } from "@/app/lib/call-diagnostics";
import { handOverAcceptedCall, ACCEPT_HANDOVER_MS } from "@/app/lib/call-accept-handover";
import {
  isTauri as isAregolandDesktop,
} from "@/app/lib/tauri-bridge";
import { runStartupShellUpdateCheck } from "@/app/lib/desktop-updater";
import {
  ensureProfilesInitialized, listOrphanProfileSnapshots,
} from "@/app/lib/profiles";
import { migratePendingRequestsOnce } from "@/app/lib/menschen-unknown";
import { flushPendingContactRevokes, hasPendingContactRevokes } from "@/app/lib/contact-grants";
import { flushGuardianDeliveries, hasGuardianDeliveries } from "@/app/lib/guardian-delivery-outbox";
import { flushChildSettingsResend, hasChildSettingsResend } from "@/app/lib/child-settings-resend";
import { flushAuditRebind, hasAuditRebindPending } from "@/app/lib/guardian-audit-notify";
import { flushSpaceDeaths, flushSpacePurges } from "@/app/lib/space-death-sync";
import { hasPendingSpaceDeaths, hasPendingSpacePurges } from "@/app/lib/space-death";
import { P2PManager, type P2PStatus, type CallSignal, type ChatClearReach } from "@/app/lib/p2p-manager";
import { sendWakeup, sendCallRejectPush, sendCallAcceptPush, sendCallPush, sendCallCancelPush } from "@/app/lib/signal/push-wakeup";
import { defaultRejectTemplate } from "@/app/lib/reject-templates";

import { buildGroupRecipients, buildGroupContentRecipients, resolveContactRequestName, getPeerIdFromRoomId, resolveSenderDisplayName, resolveShareableSenderName, ownShareableName, ownShareableNameAs, resolvePeerLabel } from "@/app/lib/app-helpers";
import {
  setActiveHouseCall, callPeerName, forgetCallPeerNames, registerCallKeySender,
  registerHouseCallGuestInviter, subscribeHouseCallRoster, setGuestCallRoster, type GuestInvite,
} from "@/app/lib/house-call-guest";
import { sendCallKeyUntilThere } from "@/app/lib/call-key-send";
import { askGuestMayEnter } from "@/app/lib/call-guest-ticket";
import { onNotificationTarget, dropNotificationTap, targetForChat } from "@/app/lib/notification-tap";
import { kreisNewsKeys, KREIS_NEWS_KIDS } from "@/app/lib/kreis-news";
import { CONTACT_REQUEST_ANSWER_EVENT, installContactRequestAnswerBridge, closeContactRequestNotice, replaceContactRequestNoticeAccepted, type ContactRequestAnswerDetail } from "@/app/lib/contact-request-notice";
import { installRequestSettling } from "@/app/lib/contact-request-person";
import { NOTICE_LEAD_MS } from "@/app/lib/notification-target";
import { notificationStartState, resolveTargetChat, messageFallbackScreen } from "@/app/lib/notification-start";
import { peekBootAcceptedCall, clearBootAcceptedCall, CALL_SCREEN_VISIBLE_EVENT, CALL_CANCEL_EVENT } from "@/app/lib/boot-call";
import { sendGroupEventToMembers as fanoutToMembers, groupFanoutServed, dispatchNameGated, type GroupEventPartial } from "@/app/lib/group-fanout";
import { GROUP_CATCH_UP_ASK_EVENT } from "@/app/lib/group-catch-up";
import { ownNameTo } from "@/app/lib/own-name-gate";
import { addGroupEventPending, groupEventKey, removeGroupEventPending } from "@/app/lib/group-event-pending";

import { usePushRouting } from "@/app/hooks/use-push-routing";
import { useAutoLock } from "@/app/hooks/use-auto-lock";
import { useSecurityGate } from "@/app/hooks/use-security-gate";
import { isDeviceLocked, getDeviceLock, DEVICE_LOCK_CHANGED_EVENT } from "@/app/auth/device-lock";
import { useDeviceRevocationWatch } from "@/app/hooks/use-device-revocation-watch";
import { POST_RESET_NOTICE_KEY, POST_RESET_NOTICE_DEVICE_REMOVED } from "@/app/auth/device-revocation";
import { useProfileBroadcast } from "@/app/hooks/use-profile-broadcast";
import { sayFarewell } from "@/app/lib/account-farewell";
import { useDeviceRosterBroadcast } from "@/app/hooks/use-device-roster-broadcast";
import { hasPrivacyConsent, whenPrivacyConsent } from "@/app/lib/privacy-consent";
import { startScreenAtBoot } from "@/app/lib/start-screen";
import { OPEN_SUPPORT_EVENT, SUPPORT_WINDOW_SUBPAGE_EVENT } from "@/app/lib/support-tickets";
import { OPEN_PUBLIC_WISH_EVENT } from "@/app/lib/public-wishes";
import { requestHelpSubpage, OPEN_SUPPORT_DRAFT_EVENT } from "@/app/lib/help-target";

// 666k: So lange bleibt ein natives „Annehmen" (Sperrbildschirm/Benachrichtigung)
// vorgemerkt und wird auf das eintreffende Offer angewandt; solange wiederholt
// die App auch „ich komme"-Meldung + Leitungs-Nudge an den Anrufer. Deckt die
// volle Aufwach-Kette (App-Kaltstart + Reconnect + Signal-Konvergenz) und passt
// zum Warte-Deckel des Anrufers (ringAcceptMaxMs() in call-care.ts).
const NATIVE_ACCEPT_TTL_MS = 120_000;
// 666k: Abstand der wiederholten „ich komme"-Meldungen (Annahme-Push + Nudge),
// solange das Offer noch fehlt. Muss unter dem 30-s-Klingelfenster liegen, damit
// jede Verlängerung den Anrufer rechtzeitig erreicht. Seit dem Anruf-Schnellstart
// (Offer über den call_relay-Notweg, sobald WS + persistierte Signal-Session
// stehen) ist das nur noch das Sicherheitsnetz für den Ausnahmefall, darum von
// 15 s auf 10 s gestrafft — aber NICHT enger: jeder Nudge probt den Socket mit
// der scharfen 2-s-Pong-Frist (CALL_WAKE_PONG_TIMEOUT_MS), und unter Kaltstart-
// CPU-Druck kann die einen GESUNDEN Socket fälschlich killen; ein zu enger Takt
// (5 s) hielte den kill→reconnect-Zyklus am Laufen, statt dem frischen Socket
// Zeit zum Joinen zu geben (genau das 654-Sturm-Muster).
const NATIVE_ACCEPT_RETRY_MS = 10_000;

/**
 * 955: Der Aufbau-Zustand eines an der Benachrichtigung angenommenen Anrufs —
 * alles rein lokal aus dem Raum abgeleitet (wer ruft, wie heißt er, welches
 * Bild). `null`, wenn sich der Anrufer nicht bestimmen lässt.
 *
 * Zwei Aufrufer teilen sich das: der Start-Zustand (die App kommt gerade über
 * ein „Annehmen" hoch — dann ist das ERSTE Bild schon der Anruf) und der
 * reguläre Mithörer, der dasselbe Ereignis gleich darauf noch einmal bekommt.
 * Beide müssen denselben Zustand bauen, sonst zuckt die Anzeige.
 */
/**
 * 1966ae: Warum ein Gruppen-Anruf gerade nicht beginnen kann — `null`, wenn er
 * kann. Gefragt am Start (`startGroupCall`) und am gemeinsamen Beitritt
 * (`beginGroupCall`, auch beim Annehmen). Der Text des Empfangs-Grunds ist der
 * des Hinweises (A22).
 */
function groupCallRefusal(): string | null {
  // 1902r: auch wenn ein anderes Fenster dieses Geräts die Leitung hält —
  // Klingeln und Anruf-Schlüssel reisen über sie (A22: Text des Hinweises).
  const latch = lineDownReasonKeys();
  return latch ? i18n.t(latch.desc) : null;
}

function buildConnectingCall(room: string, callType: 'audio' | 'video'): IncomingCallInfo | null {
  const identity = ownIdentityForRoom(room); // 3301 (H4e)
  const callerId = identity ? getPeerIdFromRoomId(room, identity.deviceId) : null;
  if (!callerId) return null;
  const chatEntry = loadPersistedChats().find((c) => c.id === callerId || c.roomId === room);
  const resolved = resolveSenderDisplayName(callerId);
  return {
    roomId: room,
    chatId: callerId,
    chatName: resolved !== callerId ? resolved : (chatEntry?.name ?? resolved),
    chatAvatar: chatEntry?.avatarUrl ?? '',
    callType,
    soundEnabled: false,
    vibrationEnabled: false,
    connecting: true,
  };
}

/** Start-Zustand: Wurde die App gerade über „Annehmen" gestartet? */
function bootConnectingCall(): IncomingCallInfo | null {
  const boot = peekBootAcceptedCall();
  return boot ? buildConnectingCall(boot.roomId, boot.callType) : null;
}

/**
 * 441h/1056m: the onboarding is due while it was never through AND the account
 * is neither verified nor linked to a guardian. One answer for the start, the
 * FSK refresh and the link parameters (3347m).
 */
function onboardingDue(fsk: FskStatus | null = loadFsk()): boolean {
  return !isOnboardingDone() && !fsk?.verified && !isChildAccount();
}

export default function App() {
  // 955: Kommt die App gerade über eine angetippte Meldung hoch, steht ihr Ziel
  // schon bereit, BEVOR das erste Bild gemalt wird (main-app.tsx holt es vor dem
  // Render ab). Dann startet sie gleich dort statt auf der Startseite — sonst
  // sieht der Nutzer erst die Startseite und erst danach seinen Chat.
  // Bei aktiver App-Sperre bewusst NICHT: Der Hauptbaum wird hinter dem
  // Sperrbildschirm mitgerendert — der Chat würde dort schon aufgehen und beim
  // Nachziehen als gelesen markiert, während der Nutzer noch die PIN tippt
  // (derselbe Grund, aus dem die gemerkte Stelle aufs Entsperren wartet).
  // 2942j: A target behind a tile this account does not get (e.g. a house
  // message while the house tile is gone) is not a start — then the app starts
  // as if nothing had been tapped.
  const [notificationStart] = useState(() => {
    if (isAppLockActive()) return null;
    const start = notificationStartState();
    return start && isTileReachable(start.screen) ? start : null;
  });
  const [currentScreen, setCurrentScreen] = useState<"dashboard" | "profile" | "qrcode" | "settings" | "help" | "family" | "menschen" | "spaces" | "discover" | "world" | "kreis" | "diary" | "passwords" | "cooking" | "chatConversation" | "groupProfile" | "cloud" | "calendar" | "weather" | "money">(notificationStart?.screen ?? "dashboard");
  // 4433g (0.136): the probe „Ladezeiten" counts a screen opening from the
  // render that brings the new screen (right after the tap, a link or a notification).
  noteScreenRender(currentScreen);
  // 6050e: back from profile/QR code/settings/help walks the screen trail like
  // every other screen (screen-trail.ts, kept over a reload in ui-restore.ts);
  // the single `returnTo` it used went stale (settings opened by a notice).
  const [qrCodeMode, setQrCodeMode] = useState<"display" | "scan">("display");
  const [activeChatData, setActiveChatData] = useState<{ id: string; name: string; avatarUrl: string; isGroup: boolean; roomId: string; identityId?: string; peerId?: string } | null>(notificationStart?.chat ?? null);
  /**
   * 1188: Aktuell offene Gruppen-Profil-Ansicht (groupId, Rückkehr-Screen).
   *
   * `from` ist der Schirm, von dem aus geöffnet wurde. 1597: Zurück ging immer
   * nach „menschen" — dort stehen seit 1039e aber gar keine Gruppen mehr
   * (`buildMenschenEntries` überspringt sie). Wer aus dem Kreis kam, landete
   * damit auf einem Schirm ohne seine Gruppe: der Weg zurück war nicht der Weg
   * hin. Ohne Angabe bleibt es beim bisherigen Ziel.
   */
  const [groupProfileData, setGroupProfileData] = useState<{ groupId: string; from?: "kreis" } | null>(null);
  /** 1201: App-Level ContactDetailModal — Avatar-Tap auf Person aus MenschenScreen. */
  const [contactDetail, setContactDetail] = useState<import("@/app/types").Contact | null>(null);
  // 4873aj/m: replacing contact details with unsaved input in the Menschen frame asks first (0.1.120).
  const menschenReplace = useReplaceConfirm();
  /** 343a: Offene Kontakt-Anfrage im Antwort-Dialog (Ja/Nein/Blockieren). */
  const [contactRequestDetail, setContactRequestDetail] = useState<IncomingContactRequest | null>(null);
  /** 343b: Offene Kontakt-Empfehlung im Dialog (Anfragen/Verwerfen). */
  const [contactShareDetail, setContactShareDetail] = useState<IncomingContactShare | null>(null);
  const [pendingShareDetail, setPendingShareDetail] = useState<PendingShare | null>(null);
  /** 328: Über `?qr=` geöffneter Kontakt-Teilen-Link → Hinzufügen-Dialog. */
  const [linkContactPayload, setLinkContactPayload] = useState<ContactSharePayload | null>(null);
  // 405f: über `?theme=` geöffnetes, selbst-enthaltendes Theme (Vorschau-Dialog).
  const [linkTheme, setLinkTheme] = useState<ThemeConfig | null>(null);
  const [identity, setIdentity] = useState<UserIdentity | null>(null);
  // 2942: the identity as of NOW, for callbacks created in an earlier render —
  // the boot `/whoami` holds the first render's `endAccountSession`, whose
  // `identity` was still null, so the farewell was skipped (and the one-shot
  // bolt blocked it for good). Set in render and directly at boot.
  const identityRef = useRef<UserIdentity | null>(null);
  identityRef.current = identity;
  // 2942: why the boot stopped without an identity (unreadable blob, or the
  // creation failed). `null` = nothing wrong. Shown by `BootProblemScreen`.
  const [bootProblem, setBootProblem] = useState<BootProblem | null>(null);
  // 1258 Sub c: App-Sperre (Biometrie/PIN). Beim Cold-Start blockiert, bis
  // entsperrt — wenn keine Sperre aktiv ist, direkt offen.
  const [appLocked, setAppLocked] = useState<boolean>(() => isAppLockActive());
  const [, setFskStatus] = useState(() => loadFsk());
  // Zwei-Türen-Onboarding (441h): blockt die App, bis ein frisches Konto durch
  // eine Tür ist (EUDI oder Verwalter). Beim Boot gesetzt — nicht für bereits
  // verifizierte Konten und nicht für schon gekoppelte Kind-Konten.
  const [showOnboarding, setShowOnboarding] = useState(false);
  // 3412: the boot holds the identity back until the privacy consent; the
  // welcome path shows the consent step meanwhile.
  const [awaitingConsent, setAwaitingConsent] = useState(false);
  // Multi-Profile (1070 Sub c): Profil-Picker beim App-Start wenn mehrere Profile existieren.
  // Sub f (1070): Selbst-Lock — Modal blockiert App bis EUDI bestätigt
  const [accountLocked, setAccountLocked] = useState<boolean>(() => isSelfLocked());
  // 2099d: the server no longer carries this account. Read from the marker so
  // the notice survives a start — including one without network, where the boot
  // `/whoami` learns nothing and the app would otherwise run on an identity the
  // server refuses (**P14**).
  const [accountEnded, setAccountEnded] = useState<boolean>(() => isAccountEnded());
  const [totalUnread, setTotalUnread] = useState(() => getTotalUnread());
  // Forgejo #98: eigener Stand für die Kreis-Kachel — nur die Gruppen-Chats.
  const [groupUnread, setGroupUnread] = useState(() => getGroupUnread());
  const [chatListVersion, setChatListVersion] = useState(0);
  const [contactsVersion, setContactsVersion] = useState(0);
  const [contactStatusMap, setContactStatusMap] = useState<Record<string, ContactStatus>>(() => loadContactStatuses());

  // Deep-Link in einen Space (spaceId + tab)
  const [spaceDeepLink, setSpaceDeepLink] = useState<{
    spaceId: string;
    tab?: string;
    channelId?: string;
    focusMessageId?: string;
    wishId?: string;
    /** 3964: join the house's call once it is open (the test mode's held call). */
    joinCall?: CallMediaType;
    /** 7196: reopen this house page as it was left — no entry from outside. */
    back?: HousePlace;
  } | null>(null);

  // 328d: Haus-Einladung, die von außen reinkommt — per `?invite=`-Web-Link beim
  // App-Start oder aus dem allgemeinen QR-Scanner. Wird an SpacesScreen gereicht,
  // das den Beitritt über seine vorhandene Einlöse-Logik abwickelt.
  const [pendingSpaceInvite, setPendingSpaceInvite] = useState<string | null>(null);

  // 1021s: DeepLink in einen Chat zu einer bestimmten Nachricht (von der Menschen-Suche aus)
  const [chatDeepLinkMessageId, setChatDeepLinkMessageId] = useState<string | null>(null);

  // 1155d: DeepLink aus einer Chat-Diskussions-Pille zur passenden Container-Bubble
  // im Alltag. CalendarScreen reicht das an DayView durch; dort wird die passende
  // Bubble auf-geklappt, gescrollt und der Kommentar hervorgehoben.
  const [alltagDeepLink, setAlltagDeepLink] = useState<{ containerId: string; messageId: string } | null>(null);
  // Tap auf eine Erinnerungs-/Termin-Benachrichtigung: springt auf den Tag und
  // öffnet — wenn die Termin-Kennung lokal auflösbar war — direkt das Detail.
  const [calendarDeepLink, setCalendarDeepLink] = useState<{ date?: string; eventId?: string; circle?: true; edit?: true; birthdayId?: string; blockId?: string } | null>(null);
  // Kreis → Aufgaben-/Listen-Zeile einer Gruppen-Karte: den Eintrag im Alltag
  // aufschlagen. Termine laufen über `calendarDeepLink` (Tag + Detail).
  const [calendarEntryLink, setCalendarEntryLink] = useState<{ kind: "task" | "list"; id: string; date?: string; circle?: true } | { kind: "past" } | null>(null);
  // Tap auf die TEST-Benachrichtigung: zurück in die Benachrichtigungs-
  // Einstellungen, von wo aus der Test gestartet wurde. Zähler statt Wahr/Falsch,
  // damit ein zweiter Tap denselben Sprung erneut auslöst, auch wenn die Seite
  // schon offen war.
  // 5561: a tapped Nest notice — the Wolke opens that Nest's page at its box (`nonce` re-triggers an open Wolke).
  // 6878: the folder of the own cloud a tapped notice leads to.
  const [cloudFolderLink, setCloudFolderLink] = useState<{ folderId: string; nonce: number } | null>(null);
  const [cloudNestDeepLink, setCloudNestDeepLink] = useState<{ nestId: string | null; nonce: number } | null>(null);
  // 5927m: a Nest code typed in „Gerät verbinden“ opens „Nest hinzufügen“ with it.
  const [cloudNestPair, setCloudNestPair] = useState<{ code: string; nonce: number } | null>(null);
  useEffect(() => {
    const handler = (e: Event) => {
      const code = (e as CustomEvent<{ code?: string }>).detail?.code;
      if (typeof code !== "string" || !code) return;
      setCloudNestPair({ code, nonce: Date.now() });
      setCurrentScreen("cloud");
    };
    window.addEventListener(NEST_PAIR_OPEN_EVENT, handler);
    return () => window.removeEventListener(NEST_PAIR_OPEN_EVENT, handler);
  }, []);
  const [settingsDeepLink, setSettingsDeepLink] = useState<{ submenu: "notifications" | "security" | "app" | "cloud" | "cloud-backup" | "kreis-keep" | "discover-categories" | "menschen" | GearSettingsSubmenu; nonce: number } | null>(null);
  // Absage am eingehenden Anruf (Annehmen ging nicht) — sie steht im Banner
  // unter dessen Knöpfen und hält es offen (`0 App Module.md` 0.1.56).
  const [incomingCallError, setIncomingCallError] = useState<string | null>(null);
  // Absage im laufenden/startenden Gruppen-Anruf — sie steht im Anruf-Bild.
  const [groupCallError, setGroupCallError] = useState<string | null>(null);
  const [groupCallCameraProblem, setGroupCallCameraProblem] = useState<CameraProblem | null>(null);
  const [groupCallMicLoss, setGroupCallMicLoss] = useState<MicLoss | null>(null);
  const [groupCallScreenProblem, setGroupCallScreenProblem] = useState<ScreenProblem | null>(null);
  // Was aus dem Annehmen einer Kontakt-Anfrage wurde — steht im Blatt (0.1.56).
  const [contactRequestResult, setContactRequestResult] = useState<string | null>(null);
  // Dasselbe für die angenommene Kontakt-Empfehlung.
  const [contactShareResult, setContactShareResult] = useState<ContactShareResult | null>(null);
  // Kreis → „Verwalten": Einstellungen direkt im Familie-Untermenü öffnen.
  // 11.16: Deep-Link-Vorbelegung fürs FamilyTab (jetzt vom Kreis gerendert).
  const [familyInitialChildId, setFamilyInitialChildId] = useState<string | null>(null);
  const [familyInitialShowAddChild, setFamilyInitialShowAddChild] = useState(false);
  // Kreis → „+ Termin/Aufgabe/Liste": Anlege-Maske im Kalender mit vorbelegten Kreis-Mitgliedern.
  const [circleCreatePreset, setCircleCreatePreset] = useState<{ kind: "event" | "task" | "list"; memberIds: string[]; includeSelf?: boolean; event?: CircleEventPreset; groupId?: string } | null>(null);
  // Kochen's „Zum Essen einladen" (0.1.106): the „Wer bringt was" list waits for
  // the appointment to be saved; `saved` turns true then, and the way back into
  // the group hands it to Kreis. Cancelled = no list.
  const circleBring = useRef<{ groupId: string; title: string; items: string[]; saved: boolean; invitees?: string[] } | null>(null);
  const [kreisBringList, setKreisBringList] = useState<{ groupId: string; title: string; items: string[]; invitees?: string[] } | null>(null);
  // Aus welcher Gruppen-Karte des Kreises das Anlegen kam. Der Alltag ist dabei
  // nur die Durchreise — er hält die Maske. Ist sie zu (angelegt oder
  // abgebrochen), geht es zurück in den Kreis auf genau diese Karte, statt den
  // Nutzer im Alltag stehen zu lassen, wo er nie hinwollte.
  const [circleReturnGroupId, setCircleReturnGroupId] = useState<string | null>(null);
  // Dieselbe Kennung, aber erst gesetzt, wenn die Rückkehr wirklich ansteht —
  // sonst stünde die Karte auch bei einem ganz normalen Gang in den Kreis offen.
  const [kreisInitialOpenGroupId, setKreisInitialOpenGroupId] = useState<string | null>(null);
  // 3523: the screen the open chat came from — its back leads there (chat-back.ts).
  const [chatOrigin, setChatOrigin] = useState<ChatOrigin | null>(null);
  // 0.1.107: Kochen's „In einer Gruppe anbieten" opens the group with the offer sheet.
  const [kreisFoodOffer, setKreisFoodOffer] = useState<OpenFoodOfferDetail | null>(null);
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent<OpenFoodOfferDetail>).detail;
      if (!d?.groupId || !isTileShown("kreis")) return;
      setKreisFoodOffer({ ...d });
      setCurrentScreen("kreis");
    };
    window.addEventListener(OPEN_FOOD_OFFER_EVENT, open);
    return () => window.removeEventListener(OPEN_FOOD_OFFER_EVENT, open);
  }, []);
  // 0.1.106: Kochen's „Zeigen" / „Schicken" / „Einladen" — Kreis carries them out in the group.
  const [kreisRecipeShare, setKreisRecipeShare] = useState<ShareRecipeDetail | null>(null);
  useEffect(() => {
    const share = (e: Event) => {
      const d = (e as CustomEvent<ShareRecipeDetail>).detail;
      if (!d?.groupId || !d.recipeId || !isTileShown("kreis")) return;
      setKreisRecipeShare({ ...d });
      setCurrentScreen("kreis");
    };
    window.addEventListener(SHARE_RECIPE_EVENT, share);
    return () => window.removeEventListener(SHARE_RECIPE_EVENT, share);
  }, []);
  // 3454: a notification tap that meant the children window.
  const [kreisInitialOpenKids, setKreisInitialOpenKids] = useState(false);

  // Eingehender Anruf wenn Chat nicht offen
  // 955: Startet die App gerade, weil der Nutzer „Annehmen" getippt hat, steht
  // der Aufbau-Zustand schon hier — dann ist das erste gemalte Bild das
  // Anruf-Fenster und nicht die Startseite.
  const [incomingCall, setIncomingCall] = useState<IncomingCallInfo | null>(bootConnectingCall);
  const incomingCallRef = useRef<IncomingCallInfo | null>(null);
  useEffect(() => { incomingCallRef.current = incomingCall; }, [incomingCall]);
  const pendingCallOfferRef = useRef<CallSignal | null>(null);
  const pendingCallIceRef = useRef<CallSignal[]>([]);
  // 84b: Native Anruf-Benachrichtigung (Sperrbildschirm). Wenn der Nutzer dort
  // schon Annehmen/Ablehnen tippt, bevor das P2P-Offer da ist, merken wir den
  // Raum vor und wenden die Entscheidung an, sobald das Offer eintrifft.
  // 666k: Wert = Zeitstempel der Annahme. Ein Eintrag verfällt nach
  // NATIVE_ACCEPT_TTL_MS — sonst würde eine alte, nie angewandte Annahme einen
  // SPÄTEREN Anruf desselben Raums ungewollt auto-annehmen.
  const nativeAcceptedRoomsRef = useRef<Map<string, number>>(new Map());
  // 3536x: the room whose call screen the open chat reports as standing
  // (connecting or active), from `CALL_SCREEN_VISIBLE_EVENT` — null when none.
  const chatCallRoomRef = useRef<string | null>(null);
  // 5102c: the room whose group ring this device answered — the group call
  // runs on it until the call manager goes idle. The shell's late second
  // accept of that ring must not pre-arm again (as 3536x for the chat).
  const groupCallAnsweredRoomRef = useRef<string | null>(null);
  const nativeRejectedRoomsRef = useRef<Set<string>>(new Set());
  // 448ab: Räume, die nativ „mit Nachricht ablehnen" (Sperrbildschirm-Knopf)
  // gewählt haben — beim Anwenden wird die Standard-Vorlage als Chat-Nachricht
  // mitgesendet statt nur abgelehnt.
  const nativeRejectWithMsgRoomsRef = useRef<Set<string>>(new Set());
  // 550aa: Schon behandelte native Anruf-Event-IDs (cid). Die native Hülle reicht
  // ein Event mehrfach nach (Live + drain bei WebView-Reload/Auftauen), damit ein
  // im Hintergrund verlorenes „Annehmen" nicht verschwindet. Über die cid verwerfen
  // wir ein bereits behandeltes Event — sonst könnte ein re-zugestelltes (altes)
  // callAccepted/callRejected einen neuen Anruf desselben Raums ungewollt
  // annehmen/ablehnen. Bei einem echten WebView-Reload ist der Satz leer (frischer
  // JS-Kontext) → die Events kommen für die neue Sitzung korrekt durch.
  const seenNativeCallEventsRef = useRef<Set<number>>(new Set());
  /**
   * 955: Die laufende Nachreich-Schleife aus `acceptIncomingCall` (gepuffertes
   * Offer an den Chat weiterreichen, sobald sein Handler steht). Über die Marke
   * bricht das Auflegen im Aufbau-Fenster sie ab — sonst nähme sie den gerade
   * abgebrochenen Anruf danach doch noch an.
   */
  const acceptReplayRef = useRef<{ room: string; cancelled: boolean } | null>(null);
  /**
   * 955: Der Anruf, den der Nutzer ANGENOMMEN hat — bis sein Anruf-Bildschirm
   * steht. Solange füllt das Aufbau-Fenster („Verbindung wird hergestellt …")
   * den Schirm; der Nutzer sieht ab dem Antippen den Anruf und nichts anderes.
   *
   * Ein eigener Zustand, weil `incomingCall` in dieser Zeit MEHRFACH wechselt:
   * erst der Aufbau-Zustand, dann (wenn das Offer eintrifft) der echte Anruf,
   * dann `null` (der Chat übernimmt). Hinge die Anzeige daran, blitzten dazwischen
   * Startseite und klingelnder Banner auf. Gesetzt beim Annehmen (nativ wie im
   * Banner), geräumt vom Anruf-Bildschirm des Chats, vom Auflegen — oder nach
   * der Frist, damit nie ein totes Fenster stehen bleibt.
   */
  const [acceptedCall, setAcceptedCall] = useState<IncomingCallInfo | null>(bootConnectingCall);

  /** Setzt Contact-Status in localStorage + React State gleichzeitig */
  const updateContactStatus = useCallback((deviceId: string, status: ContactStatus) => {
    setContactStatus(deviceId, status);
    setContactStatusMap((prev) => ({ ...prev, [deviceId]: status }));
  }, []);

  // P2P Status Map für UI (roomId → { status, error })
  const [p2pStatuses, setP2PStatuses] = useState<Record<string, { status: P2PStatus; error: string | null }>>({});

  // Handler-Refs: wenn ein ChatScreen offen ist, leitet er eingehende Nachrichten/Status-Updates/Call-Signale hierüber
  const activeChatHandlerRef = useRef<((msg: StoredMessage) => void) | null>(null);
  const activeChatStatusRef = useRef<((msgId: string, newStatus: StoredMessage['status']) => void) | null>(null);
  const activeChatCallRef = useRef<((roomId: string, signal: CallSignal) => void) | null>(null);
  // 506 Multi-Device: Pair-Rooms, über die der laufende Anruf verteilt ist (Fan-out
  // über alle Geräte des Kontakts). Antworten/ICE dieser Rooms gehen an den aktiven
  // Anruf-Handler — auch wenn die Room ≠ die offene Chat-Room ist.
  const activeCallRoomsRef = useRef<Set<string>>(new Set());
  // 3489: the running call is talking (its line stands) — the test mode's hang-up counts from here.
  const callTalkingRef = useRef(false);
  const activeChatEditRef = useRef<((msgId: string, newText: string) => void) | null>(null);
  const activeChatDeleteRef = useRef<((msgId: string) => void) | null>(null);
  const activeChatClearRef = useRef<(() => void) | null>(null);
  // 6330: the open chat's name and picture are a snapshot taken at opening.
  // A contact who withdraws or gives back the name („Niemand" / „Alle
  // Kontakte") rewrites the chat entry and bumps `chatListVersion`; the open
  // chat takes the entry's name and picture again, so its header, call names
  // and column title follow live instead of only after a reload.
  useEffect(() => {
    setActiveChatData((prev) => {
      if (!prev || prev.isGroup) return prev;
      const entry = loadPersistedChats().find((c) => c.id === prev.id);
      if (!entry || (entry.name === prev.name && entry.avatarUrl === prev.avatarUrl)) return prev;
      return { ...prev, name: entry.name, avatarUrl: entry.avatarUrl };
    });
  }, [chatListVersion]);
  const activeChatDataRef = useRef(activeChatData);
  useEffect(() => { activeChatDataRef.current = activeChatData; }, [activeChatData]);
  const currentScreenRef = useRef(currentScreen);
  useEffect(() => { currentScreenRef.current = currentScreen; }, [currentScreen]);

  // 3642by (card 0.134.5): the core's cards module loads right after the first
  // paint — an effect runs after it. Its cards' screens wait for it.
  useEffect(() => {
    void whenCards();
  }, []);

  // 3529: Android device back. The router presses the visible back arrow; a
  // screen without one goes to the start page, and only the start page lets
  // the app leave.
  useEffect(() => {
    installDeviceBack();
    setDeviceBackFallback(() => {
      if (currentScreenRef.current === "dashboard") return false;
      goBackRef.current("dashboard");
      return true;
    });
    // 4114: the browser's back takes the same way (browser-back.ts).
    const stopBrowserBack = isDemoRun() ? () => {} : installBrowserBack(() => currentScreenRef.current !== "dashboard");
    return () => { setDeviceBackFallback(null); stopBrowserBack(); };
  }, []);

  // 4114: the way back between screens (screen-trail.ts). Every screen change
  // lands on the trail; the screen that is left notes what it had open (the
  // circle's group card, the open house) so back can open it again.
  type AppScreen = typeof currentScreen;
  const trailRef = useRef<TrailStop<AppScreen>[]>([]);
  const kreisOpenGroupRef = useRef<string | null>(null);
  const spacesOpenRef = useRef<HousePlace | null>(null);
  const trailScreenRef = useRef<AppScreen | null>(null);
  const goBackRef = useRef<(fallback: AppScreen) => void>(() => {});
  const noteKreisOpenGroup = useCallback((groupId: string | null) => { kreisOpenGroupRef.current = groupId; }, []);
  const noteSpacesOpen = useCallback((open: HousePlace | null) => { spacesOpenRef.current = open; }, []);
  // 6050s: the open settings page — Settings unmounts when left (to Hilfe,
  // Profil, a Wolke page), so back has to open the page again.
  const settingsOpenRef = useRef<SettingsPageSpot | null>(null);
  const noteSettingsOpen = useCallback((open: SettingsPageSpot | null) => { settingsOpenRef.current = open; }, []);
  // 6050j (Aras, Q1434): the app was entered by a notification tap — started
  // by it, or tapped while the start page was up (nothing on the trail). Back
  // out of what it opened goes straight to the start page, not to a list the
  // person never saw (a chat used to go to Menschen or Kreis). Cleared as soon
  // as the start page shows.
  const notificationEntryRef = useRef(notificationStart !== null);
  // 6050as: whether the person has touched the app in this run yet. On a cold
  // start the native tap arrives AFTER the app already showed its start screen
  // (the role's „Startseite" setting, e.g. Menschen) or a restored spot — the
  // trail is not empty then, but the person never saw that screen. A tap that
  // comes before the first touch or key of the run is an entry all the same.
  const touchedRef = useRef(false);
  useEffect(() => {
    const touched = () => { touchedRef.current = true; };
    window.addEventListener("pointerdown", touched, { capture: true, once: true });
    window.addEventListener("keydown", touched, { capture: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", touched, { capture: true });
      window.removeEventListener("keydown", touched, { capture: true });
    };
  }, []);
  const [settingsReopen, setSettingsReopen] = useState<(SettingsPageSpot & { nonce: number }) | null>(null);
  useEffect(() => {
    const left = trailScreenRef.current;
    trailScreenRef.current = currentScreen;
    if (currentScreen === "dashboard") notificationEntryRef.current = false;
    if (left === currentScreen) return;
    let trail = trailRef.current;
    if (left === "kreis") trail = trailWithSpot(trail, left, { groupId: kreisOpenGroupRef.current });
    else if (left === "spaces") trail = trailWithSpot(trail, left, { space: spacesOpenRef.current });
    else if (left === "settings") trail = trailWithSpot(trail, left, { settings: settingsOpenRef.current });
    trailRef.current = trailAfterMove(trail, currentScreen, "dashboard");
    syncBrowserBack();
  }, [currentScreen]);

  // 1703z: Die App schreibt ihren Ort an die Wurzel des Dokuments. Ein
  // Attribut, kein Element — ein zusätzlicher Knoten säße im Layout und wäre
  // damit eine Oberflächen-Änderung; ein Attribut ist keine.
  //
  // WOFÜR: Der Demo-Modus meldet dem Fenster, das ihn eingebettet hat, auf
  // welchem Bildschirm er steht, damit der Designer die Stelle im Quelltext
  // findet statt sie zu suchen. Gemeldet wird NUR in der Demo (`src/demo/
  // demo-stelle.ts`); hier steht bloß der Wert. Lesen kann ihn ohnehin nur
  // dieses Dokument selbst — ein fremder Ursprung kommt an das DOM nicht heran.
  //
  // WARUM NICHT der gemerkte Ort aus `ui-restore`: Der beantwortet eine andere
  // Frage — „wohin darf ich zurückkehren". Er LÖSCHT sich für einen Bildschirm,
  // der kein Rückkehr-Ziel ist (heute `qrcode`, wegen des offenen Suchers), und
  // eine Meldung daraus wäre dort nicht etwa leer, sondern der vorletzte
  // Bildschirm — also falsch. Wer diese Liste morgen erweitert, hat mit unserer
  // Meldung nichts zu tun und würde sie trotzdem still kaputtmachen.
  useEffect(() => {
    document.documentElement.dataset.screen = currentScreen;
  }, [currentScreen]);

  // Support #91: den aktuellen Ort mitschreiben, damit ein Neuaufbau der
  // Oberfläche ihn nicht kostet. Läuft bei jedem Ortswechsel — das sind
  // Nutzer-Aktionen, also selten genug für einen localStorage-Schreibvorgang.
  //
  // Der ALLERERSTE Lauf wird übersprungen, solange eine gemerkte Stelle noch
  // aussteht: `currentScreen` ist dann noch der Startwert „dashboard", und ein
  // Schreibvorgang würde die gemerkte Stelle im Speicher überbügeln, bevor sie
  // angewendet ist. Stirbt der Prozess in genau diesem Fenster — und Android
  // räumt eine frisch aufgebaute WebView durchaus gleich wieder ab —, wäre die
  // Stelle endgültig weg. Sobald sie angewendet ist, schreibt der Effekt
  // wieder ganz normal.
  const spotPendingRef = useRef(false);
  useEffect(() => {
    if (spotPendingRef.current) return;
    rememberScreen({
      screen: currentScreen,
      chat: activeChatData,
      groupId: groupProfileData?.groupId ?? null,
      // 6050e: the way back, so a reload keeps it. The trail effect above has
      // already laid this screen on it (effects run in declaration order).
      trail: trailRef.current,
    });
  }, [currentScreen, activeChatData, groupProfileData]);

  // 2942j: Central guard behind every `setCurrentScreen`. Whatever path put a
  // tile screen up — start screen, remembered spot, notification, a jump from
  // inside the app — or whenever the level/world lever/guardian changes while it
  // is open: a screen whose tile this account does not get goes back to the
  // start page, silently (catalogue rule 1). Exception: a house reached through
  // an invite or a house link keeps its screen for that visit — SpacesScreen
  // itself tells why joining is closed (P14), bouncing would swallow that.
  const [tileGateTick, setTileGateTick] = useState(0);
  useEffect(() => subscribeTileGate(() => setTileGateTick((n) => n + 1)), []);
  const spacesByLinkRef = useRef(false);
  useEffect(() => {
    if (currentScreen !== "spaces") spacesByLinkRef.current = false;
    else if (pendingSpaceInvite !== null || spaceDeepLink !== null) spacesByLinkRef.current = true;
    if (currentScreen === "spaces" && spacesByLinkRef.current) return;
    if (!isTileReachable(currentScreen)) setCurrentScreen("dashboard");
  }, [currentScreen, pendingSpaceInvite, spaceDeepLink, tileGateTick]);
  // 2942ac: The guard above is an effect, so it runs AFTER the render that put
  // the screen up — a path that set the screen without asking first (back via
  // the trail after the level dropped, a jump from the dashboard) would still
  // mount the tile once and fetch its chunk. The render asks the same question
  // first; for that one frame nothing is shown, then the guard sends it home.
  const screenOpen = useMemo(
    () => isTileReachable(currentScreen)
      || (currentScreen === "spaces" && (spacesByLinkRef.current || pendingSpaceInvite !== null || spaceDeepLink !== null)),
    [currentScreen, pendingSpaceInvite, spaceDeepLink, tileGateTick],
  );

  // Support #91: liegengebliebene Entwürfe einmal beim Start wegräumen.
  useEffect(() => { pruneDrafts(); }, []);
  // 448bd: Ref auf openChat, damit der „neue Nachricht"-Toast (use-p2p-handlers,
  // vor openChat instanziiert) beim Antippen direkt in den Chat führen kann.
  const openChatRef = useRef<((chatId: string, data: { id: string; name: string; avatarUrl: string; isGroup: boolean; roomId: string; identityId?: string; peerId?: string }) => void) | null>(null);

  /**
   * Support #91: Ein Deep-Link (Einladungs-Link, angetippte Benachrichtigung)
   * hat den Bildschirm schon bestimmt.
   *
   * Die Start-Effekte laufen in Deklarations-Reihenfolge, und der Identitäts-
   * Effekt weiter unten kommt NACH dem Link-Effekt — ohne diesen Merker
   * überschriebe er dessen Ziel mit Startbildschirm bzw. gemerkter Stelle. Der
   * Link ist immer die stärkere Absicht: der Nutzer hat gerade eben darauf
   * getippt.
   */
  const screenClaimedRef = useRef(notificationStart !== null);

  /**
   * Support #91: die gemerkte Stelle, EINMAL beim ersten Render gelesen.
   *
   * Das muss hier im Render-Körper passieren und nicht erst im Start-Effekt:
   * `currentScreen` startet auf „dashboard", und der Merk-Effekt weiter unten
   * feuert schon beim ersten Render — er hätte die gemerkte Stelle also längst
   * mit „dashboard" überschrieben, bevor der Start-Effekt sie lesen könnte.
   * Der Ref-Wächter macht das StrictMode-fest (doppelter Render liest nicht neu).
   */
  const pendingSpotRef = useRef<UiSpot | null | undefined>(undefined);
  if (pendingSpotRef.current === undefined) {
    pendingSpotRef.current = readSpot();
    // Solange die Stelle aussteht, darf der Merk-Effekt sie nicht überschreiben.
    spotPendingRef.current = pendingSpotRef.current !== null;
  }

  /**
   * Support #91: die gemerkte Stelle wieder aufmachen (`ui-restore.ts`).
   *
   * Läuft aus dem Start-Effekt, also nach dem ersten Render — `openChatRef`
   * steht dann bereits.
   */
  const restoreSpot = (spot: UiSpot) => {
    // 2942j: The spot was remembered at an earlier level. Has the tile gone
    // since (level dropped, world switched off, no house left), the start page
    // takes its place — and an unreachable "back" target is dropped as well.
    if (!isTileReachable(spot.screen)) {
      setCurrentScreen("dashboard");
      return;
    }
    // 6050e: the way back as it stood before the reload; the move below finds
    // the screen on top and adds nothing. Gone tiles are skipped at back time
    // (backReachable).
    trailRef.current = (spot.trail ?? []) as TrailStop<AppScreen>[];
    if (spot.screen === "chatConversation" && spot.chat) {
      // Den Chat gegenprüfen, bevor er aufgemacht wird: er kann seit dem
      // Merken verschwunden sein (Kontakt gelöscht, Gruppe aufgelöst). Ohne die
      // Prüfung baute `openChat` eine Verbindung zu einer Room auf, die es
      // nicht mehr gibt. Gleiche Nachschlage-Zeile wie beim Benachrichtigungs-Ziel.
      const known = loadPersistedChats().some((c) => c.id === spot.chat!.id);
      if (known && openChatRef.current) {
        openChatRef.current(spot.chat.id, spot.chat);
        return;
      }
      // Chat unbekannt (oder der Weg dorthin steht noch nicht): wenigstens die
      // Menschen-Liste, dort ist er einen Tipp entfernt — nie stumm auf der
      // Startseite landen (gleiche Regel wie beim Benachrichtigungs-Ziel).
      setCurrentScreen("menschen");
      return;
    }
    if (spot.screen === "groupProfile" && spot.groupId) {
      setGroupProfileData({ groupId: spot.groupId });
      setCurrentScreen("groupProfile");
      return;
    }
    if (spot.screen === "spaces" && spot.space) {
      // Through the deep link's way: SpacesScreen opens the same house page
      // again, with the way out it had (7196).
      setSpaceDeepLink(houseBackLink(spot.space));
    }
    setCurrentScreen(spot.screen as typeof currentScreen);
  };

  // 440: Stabile Identitäten für die Handler-Registrierung des ChatScreen.
  // Diese Funktionen schreiben nur in einen Ref — als Inline-Pfeilfunktionen wären
  // sie bei JEDEM App-Render neu und liessen die zugehörigen ChatScreen-Effekte
  // (Nachricht/Status/Edit/Delete/Clear/Call) ständig ab- und neu registrieren.
  // Genau in der Lücke zwischen Ab- und Neu-Registrierung ging der eingehende
  // ANSWER eines Anrufs verloren: activeChatCallRef war kurz null, das Signal fiel
  // im App-Fallback durch (der kennt nur offer/ice/hangup) → der Anrufer blieb
  // hängen und brach nach Timeout ab, der Angerufene hing im Klingel-Zustand.
  const registerMessageHandlerCb = useCallback((h: (msg: StoredMessage) => void) => { activeChatHandlerRef.current = h; }, []);
  const unregisterMessageHandlerCb = useCallback(() => { activeChatHandlerRef.current = null; }, []);
  const registerStatusHandlerCb = useCallback((h: (msgId: string, status: StoredMessage['status']) => void) => { activeChatStatusRef.current = h; }, []);
  const unregisterStatusHandlerCb = useCallback(() => { activeChatStatusRef.current = null; }, []);
  const registerEditHandlerCb = useCallback((h: (msgId: string, newText: string) => void) => { activeChatEditRef.current = h; }, []);
  const unregisterEditHandlerCb = useCallback(() => { activeChatEditRef.current = null; }, []);
  const registerDeleteHandlerCb = useCallback((h: (msgId: string) => void) => { activeChatDeleteRef.current = h; }, []);
  const unregisterDeleteHandlerCb = useCallback(() => { activeChatDeleteRef.current = null; }, []);
  const registerClearHandlerCb = useCallback((h: () => void) => { activeChatClearRef.current = h; }, []);
  const unregisterClearHandlerCb = useCallback(() => { activeChatClearRef.current = null; }, []);
  const registerCallSignalHandlerCb = useCallback((h: (roomId: string, signal: CallSignal) => void) => { activeChatCallRef.current = h; }, []);
  const unregisterCallSignalHandlerCb = useCallback(() => { activeChatCallRef.current = null; }, []);
  // 506: Der Orchestrator meldet die Pair-Rooms des laufenden Anrufs.
  const setActiveCallRoomsCb = useCallback((rooms: string[]) => { activeCallRoomsRef.current = new Set(rooms); }, []);
  const setCallTalkingCb = useCallback((talking: boolean) => { callTalkingRef.current = talking; }, []);

  // ── P2P Connection Manager ─────────────────────────────────────────────────
  const managerRef = useRef<P2PManager | null>(null);
  if (!managerRef.current) managerRef.current = new P2PManager();
  const manager = managerRef.current;
  // 3461g: the test mode's scenarios between devices use the same line and identity;
  // 3461bn: and the call paths, read through a ref (they are new each render).
  const testCallsRef = useRef<TestCalls | null>(null);
  // 5021: the group call's paths, read the same way (set below with startGroupCall).
  const testGroupCallRef = useRef<(TestGroupCall & { talking(): boolean }) | null>(null);
  useEffect(() => {
    if (!TEST_APP) return;
    const calls: TestCalls = {
      start: (peerId, type) => testCallsRef.current?.start(peerId, type) ?? false,
      accept: () => testCallsRef.current?.accept(),
      reject: () => testCallsRef.current?.reject(),
      rings: () => incomingCallRef.current?.roomId ?? null,
      // 5021: a test device's hang-up ends its group call too — the partner half's
      // 90-s limit and every scenario's tidy-up mean any call of this device.
      hangup: () => {
        window.dispatchEvent(new CustomEvent(TEST_HANGUP_EVENT));
        if (groupCallStateRef.current !== "idle") void groupCallManagerRef.current?.leave();
      },
      inCall: () => activeCallRoomsRef.current.size > 0 || groupCallStateRef.current !== "idle",
      talking: () => callTalkingRef.current || testGroupCallRef.current?.talking() === true,
      leave: () => testCallsRef.current?.leave(),
      openChat: () => testCallsRef.current?.openChat() ?? null,
    };
    // 3964: the house screen's call — opened there as a link does, joined as its button does.
    const houseCall: TestHouseCall = {
      open: (spaceId, channelId) => {
        setSpaceDeepLink({ spaceId, tab: "overview", joinCall: "audio", ...(channelId ? { channelId } : {}) });
        setCurrentScreen("spaces");
      },
      now: () => {
        const c = offeredTestHouseCall();
        return c ? { spaceId: c.spaceId, state: c.state, error: c.error } : null;
      },
      leave: () => offeredTestHouseCall()?.leave(),
    };
    const groupCall: TestGroupCall = {
      // 5072: `null` is the start's „it runs" — `??` read it as a refusal, so every
      // call that went off was reported busy (and hung up by the scenario's tidy-up).
      start: (ids, type) => {
        const g = testGroupCallRef.current;
        return g ? g.start(ids, type) : i18n.t("groupCall.busy");
      },
      now: () => testGroupCallRef.current?.now() ?? null,
      cutLine: () => testGroupCallRef.current?.cutLine?.(),
      leave: () => testGroupCallRef.current?.leave(),
      media: async (id) => (await testGroupCallRef.current?.media(id)) ?? null,
      camera: async (on) => (await testGroupCallRef.current?.camera(on)) ?? false,
      pictures: async (id) => (await testGroupCallRef.current?.pictures(id)) ?? null,
    };
    const way: TestWay = {
      open: (screen) => setCurrentScreen(screen),
      link: (spaceId, tab) => { setSpaceDeepLink({ spaceId, tab }); setCurrentScreen("spaces"); },
      screen: () => trailScreenRef.current ?? "",
      house: () => spacesOpenRef.current,
    };
    offerTestBridge(identity ? { manager, identity, calls, houseCall, groupCall, way } : null);
  }, [manager, identity]);

  // 63a: Eigenes Profil (Name/Bild/Status) an verbundene Kontakte verteilen,
  // sobald es sich ändert.
  useProfileBroadcast(manager, identity?.deviceId);
  useDeviceRosterBroadcast(manager, identity?.deviceId);

  // ── Verbindungen, Empfang und Geräte-Abgleich ─────────────────────────────
  // Stehen seit 1966 im Hintergrund-Stück (`BackgroundPiece`), das mit dem Start
  // geholt und direkt danach ausgeführt wird. Die gemeinsame Leitung geht erst
  // auf, wenn dort alles registriert ist (`listen-latch.ts`).


  // Theme beim Start anwenden (434e): Hell/Dunkel + die vom Nutzer gewählten
  // Farb-Kanäle (Akzent, Hintergrund-Tönung, Text-Tönung, Icon-Sättigung).
  useEffect(() => {
    applyTheme(loadTheme());
  }, []);

  // App-weites Hintergrundbild (405d): lokal gespeichertes Bild + Lesbarkeits-
  // Schutz beim Start anwenden und nach jeder Änderung in der Theme-Seite neu
  // lesen (ThemeTab feuert `aregoland-background-updated`).
  useEffect(() => {
    initBackground();
    const sync = () => initBackground();
    window.addEventListener("aregoland-background-updated", sync);
    return () => window.removeEventListener("aregoland-background-updated", sync);
  }, []);

  // Animationen-Schalter (405c): CSS deckt die Übergänge/Keyframes ab (Klasse
  // `reduce-motion`), die JS-getriebenen JS-Animationen (ui/motion) brauchen aber
  // ein MotionConfig. Hier den Nutzer-Wert spiegeln und nach jeder Theme-
  // Änderung (saveTheme feuert `aregoland-theme-updated`) neu lesen.
  const [reduceMotion, setReduceMotion] = useState(() => loadTheme().reduceMotion);
  useEffect(() => {
    const sync = () => setReduceMotion(loadTheme().reduceMotion);
    window.addEventListener("aregoland-theme-updated", sync);
    return () => window.removeEventListener("aregoland-theme-updated", sync);
  }, []);

  // Aufgabe 36: FSK ist kontoweit. Stuft ein anderes Gerät hoch, pusht der Server
  // `account_fsk_synced`; der Inbox-Listener schreibt den Wert per saveFsk und
  // feuert `aregoland-fsk-updated`. Hier neu rendern, damit das Feature-Gating
  // ohne Reload aufschließt.
  useEffect(() => {
    const refresh = () => {
      const fsk = loadFsk();
      setFskStatus(fsk);
      // Rück-Sperre (441l): Fällt das Konto zurück auf unbestätigt (der Verwalter
      // hat die Kind-Verknüpfung gelöst, relockAfterGuardianLoss), erscheint das
      // Türen-Onboarding wieder — ohne Reload. 1056m: nur, wenn das Onboarding
      // noch nie durch war. Ein FSK-0-Konto ist jetzt ein gültiger Endzustand;
      // hinge das Zeigen weiter allein an `verified`, stünde die Tür-Auswahl bei
      // jedem gelösten Kind-Konto wieder da, obwohl es längst eingerichtet ist.
      if (fsk && onboardingDue(fsk)) setShowOnboarding(true);
    };
    window.addEventListener('aregoland-fsk-updated', refresh);
    return () => window.removeEventListener('aregoland-fsk-updated', refresh);
  }, []);

  // 2947b: A screen behind an age tile is never shown to an account below its
  // level — whichever way it was reached (remembered spot, return target,
  // notification start, or a downgrade while sitting on it). The tile and the
  // start screen were gated before; this is the screen itself.
  useEffect(() => {
    const check = () => {
      if (isScreenFskBlocked(currentScreen)) setCurrentScreen("dashboard");
    };
    check();
    window.addEventListener(FSK_UPDATED_EVENT, check);
    return () => window.removeEventListener(FSK_UPDATED_EVENT, check);
  }, [currentScreen]);

  // 555e (DSA 552j): Aus jedem Suchfeld kann CrisisHelpCard per
  // `aregoland-open-emergency-help` den Notfall-Tab anfordern. Hier auf den
  // Hilfe-Screen wechseln und dort den Notfall-Tab freischalten (gleiche
  // Mechanik wie AccountLockedModal weiter unten).
  //
  // 2941i: The sub page is remembered (`requestHelpSubpage`) and picked up by
  // HelpScreen when it mounts — it is lazy, a fixed delay could miss it. The
  // event stays for a Hilfe screen that is already open.
  useEffect(() => {
    const open = () => {
      requestHelpSubpage("emergency");
      navigateTo("help");
      window.dispatchEvent(new CustomEvent("aregoland-open-emergency"));
    };
    window.addEventListener("aregoland-open-emergency-help", open);
    // 2729x: the toast of a new support answer opens the support window — the
    // same two-step switch (Hilfe first, then its sub page), so it lives here.
    const openSupport = () => {
      requestHelpSubpage("support");
      navigateTo("help");
      window.dispatchEvent(new CustomEvent(SUPPORT_WINDOW_SUBPAGE_EVENT));
    };
    window.addEventListener(OPEN_SUPPORT_EVENT, openSupport);
    // 3400: „Uns antworten" under a statement of reasons — „Neues Anliegen"
    // with the text in it (help-target.ts keeps sub page and text until Hilfe stands).
    const openDraft = () => {
      navigateTo("help");
      window.dispatchEvent(new CustomEvent(SUPPORT_WINDOW_SUBPAGE_EVENT));
    };
    window.addEventListener(OPEN_SUPPORT_DRAFT_EVENT, openDraft);
    // 7240: the notice of something new in a wish opens it (public-wishes.ts keeps which one).
    const openWish = () => {
      requestHelpSubpage("wishes");
      navigateTo("help");
      window.dispatchEvent(new CustomEvent(SUPPORT_WINDOW_SUBPAGE_EVENT));
    };
    window.addEventListener(OPEN_PUBLIC_WISH_EVENT, openWish);
    return () => {
      window.removeEventListener("aregoland-open-emergency-help", open);
      window.removeEventListener(OPEN_SUPPORT_EVENT, openSupport);
      window.removeEventListener(OPEN_SUPPORT_DRAFT_EVENT, openDraft);
      window.removeEventListener(OPEN_PUBLIC_WISH_EVENT, openWish);
    };
  }, []);

  // Ways into Kochen from Alltag (Essen card, „Woche planen", Vorräte signpost) —
  // `cooking-nav.ts`. The start asks for a view or a recipe; the nonce remounts.
  const [cookingStart, setCookingStart] = useState<(OpenCookingDetail & { nonce: number }) | null>(null);
  useEffect(() => {
    const open = (e: Event) => {
      if (!isTileShown("cooking")) return;
      setCookingStart({ ...((e as CustomEvent<OpenCookingDetail>).detail ?? {}), nonce: Date.now() });
      setCurrentScreen("cooking");
    };
    window.addEventListener(OPEN_COOKING_EVENT, open);
    return () => window.removeEventListener(OPEN_COOKING_EVENT, open);
  }, []);

  // Der Verweis „Aregoland unterstützen" im Entwicklungs-Fenster (Card 9.7)
  // springt in den Geld-Bereich. Die Kachel steht auf jeder Stufe offen
  // (`tile:money` = 0, 2948g); die Prüfung bleibt, damit eine spätere Stufe
  // an der Kachel hier nicht vorbeiführt.
  useEffect(() => {
    const open = () => {
      // 3375cj: the gate also knows the Apple app, which has no Geld tile.
      if (isTileShown("money")) setCurrentScreen("money");
    };
    window.addEventListener("aregoland-open-money", open);
    return () => window.removeEventListener("aregoland-open-money", open);
  }, []);

  // 1353d: Eine noch unbestätigte Bitte um eine Verwalter-Verknüpfung liegt auf
  // DIESEM Gerät (der Server puffert nichts, **S2**). Sie geht raus, sobald der
  // Verwalter erreichbar ist — also beim Start, bei Netz und beim Zurückkommen in
  // den Vordergrund. Läuft von selbst leer, wenn nichts wartet.
  useEffect(() => { startChildLinkRequestFlusher(); }, []);

  // Forgejo #98: EINE Quelle für beide Ungelesen-Zähler (Menschen-Kachel = alle
  // Chats, Kreis-Kachel = nur Gruppen). Die Chat-Liste meldet jede Änderung
  // selbst (chats.ts), statt dass jede Empfangs-/Öffnen-Stelle den Stand von
  // Hand nachschiebt — so kann keine Stelle es vergessen (genau daran fehlte
  // der Gruppen-Zähler an der Kachel ganz).
  useEffect(() => {
    const sync = () => {
      setTotalUnread(getTotalUnread());
      setGroupUnread(getGroupUnread());
    };
    sync();
    window.addEventListener(CHATS_CHANGED_EVENT, sync);
    // 3642x: the Kreis count is card 11's, in the core's cards module — no
    // number until it stands (card 0.134.5), then the real one.
    window.addEventListener(CARDS_CORE_READY_EVENT, sync);
    return () => {
      window.removeEventListener(CHATS_CHANGED_EVENT, sync);
      window.removeEventListener(CARDS_CORE_READY_EVENT, sync);
    };
  }, []);

  // ── Benachrichtigungs-Ziel: Empfangsseite ─────────────────────────────────
  // Tippt der Nutzer eine Meldung an, kommt hier ihr Ziel an — egal ob es aus
  // der nativen Hülle (Intent-Extra), aus dem Service Worker (Tab läuft) oder
  // aus dem Web-Kaltstart (URL) stammt; `initNotificationTargetInbox`
  // (usePushRouting) normalisiert die drei Wege und puffert, bis dieser Handler
  // steht. Das Ziel ist REIN LOKAL aufgelöst und kam nie über Push/Server.
  //
  // Jeder Zweig hat einen Rückfall auf das grobe Ziel: kennt die App den Chat
  // oder den Termin nicht (mehr), landet der Nutzer wenigstens auf der
  // richtigen Liste statt auf dem zuletzt gesehenen Bildschirm.
  useEffect(() => {
    return onNotificationTarget((target) => {
      // Support #91: Der Nutzer hat gerade auf eine Meldung getippt — das ist
      // die stärkste Absicht, die es gibt. Beim Erststart (Identität wird noch
      // angelegt) läuft der Start-Effekt erst NACH diesem Handler und würde
      // sein Ziel sonst mit dem Startbildschirm überschreiben.
      screenClaimedRef.current = true;
      // 6050j/6050as: a tap before the first touch of this run (cold start —
      // whatever start screen or restored spot stands is not the person's way),
      // or with nothing on the trail / on the start page, is an entry: the trail
      // starts fresh, so nothing the person never saw stands below the target.
      const entry = !touchedRef.current || trailRef.current.length === 0 || currentScreenRef.current === "dashboard";
      notificationEntryRef.current = entry;
      if (entry) trailRef.current = [];
      switch (target.screen) {
        case "chat":
        case "messages": {
          // 955: Auch das GROBE Nachrichten-Ziel („irgendeine Nachricht") führt
          // direkt in den Chat, sobald er sich lokal eindeutig bestimmen lässt.
          // 3522cd/7100: the wake's chat tags decide first and alone; an unread
          // chat is taken only for an untagged notice, and only with what came
          // with it (notification-start.ts).
          const chat = resolveTargetChat(target);
          if (chat) {
            openChatRef.current?.(chat.id, chat);
            return;
          }
          // Nicht eindeutig (mehrere ungelesene Chats) oder die Nachricht liegt
          // noch gar nicht lokal (Kaltstart — sie kommt erst über die frisch
          // aufgebaute Leitung): Liste zeigen, wo jeder Chat sein Zeichen trägt.
          // WELCHE Liste sagt der eigene Speicher: Gruppen-Chats stehen seit 11.4
          // nur noch im Kreis, nie unter Menschen — ein Gruppen-Tap lief dort in
          // eine Liste, in der es den gemeldeten Chat gar nicht gibt.
          // Trifft die Nachricht gleich darauf ein, löst sie den vorgemerkten
          // Tap ein und der Chat öffnet sich von selbst (use-p2p-handlers).
          const listScreen = messageFallbackScreen(target) === "kreis" ? "kreis" : "menschen";
          setCurrentScreen(listScreen);
          return;
        }
        case "contacts": {
          // Kontakt-Anfragen leben auf demselben Menschen-Screen.
          setCurrentScreen("menschen");
          // 3328k: a request's notification opens that request, as its toast does.
          const req = target.requestId ? getContactRequest(target.requestId) : null;
          if (req) setContactRequestDetail(req);
          return;
        }
        case "calendar": {
          // 6176 (Regel 201): a lesson's cancel/substitution opens its house's
          // timetable — the house is read locally from the lesson, never sent.
          if (target.lessonId) {
            const lesson = loadTimetableEntries().find((e) => e.id === target.lessonId);
            if (lesson?.spaceId) {
              setSpaceDeepLink({ spaceId: lesson.spaceId, tab: "timetable" });
              setCurrentScreen("spaces");
              return;
            }
          }
          // 6176: a task reminder opens the task itself, as a group row does.
          setCalendarEntryLink(target.taskId ? { kind: "task", id: target.taskId, date: target.date } : null);
          // Datum/Termin nur setzen, wenn wirklich etwas aufgelöst wurde —
          // sonst bleibt es beim blanken Sprung in den Alltag.
          const link = {
            ...(target.date ? { date: target.date } : {}),
            ...(target.eventId ? { eventId: target.eventId } : {}),
            ...(target.birthdayId ? { birthdayId: target.birthdayId } : {}),
            ...(target.blockId ? { blockId: target.blockId } : {}),
          };
          setCalendarDeepLink(Object.keys(link).length > 0 ? link : null);
          setCurrentScreen("calendar");
          return;
        }
        case "family":
          setCurrentScreen("family");
          return;
        case "spaces":
          // Haus/Raum: Mit Kanal in den Kanal, sonst auf die Haus-Übersicht.
          // Ohne Haus-Kennung (grobes Ziel aus dem Weck-Typ) bleibt es bei der
          // Haus-Liste — nie die Startseite.
          if (target.spaceId) {
            setSpaceDeepLink(
              target.channelId
                ? { spaceId: target.spaceId, tab: "chats", channelId: target.channelId }
                : target.wishId
                  ? { spaceId: target.spaceId, tab: "wishes", wishId: target.wishId }
                  : { spaceId: target.spaceId, tab: "overview" },
            );
          }
          setCurrentScreen("spaces");
          return;
        case "kreis": {
          // 3454: the group (or the children window) the news was in. A coarse
          // tap („Neues im Kreis" from a closed app) is resolved here like the
          // coarse message tap above: exactly one place with news means that
          // one. Several, or none yet (cold start — the content comes over the
          // line being built), leave the list, where each place shows its
          // „Neu"; news arriving right after redeems the tap (use-p2p-handlers).
          // 7100: only news that came with the notice — an older place is not the
          // reported one (a notice without its time: since this page's start).
          const news = target.groupId || target.kids
            ? [] : kreisNewsKeys(target.at ? target.at - NOTICE_LEAD_MS : performance.timeOrigin);
          const place = target.groupId ?? (target.kids ? KREIS_NEWS_KIDS : news.length === 1 ? news[0] : null);
          if (place === KREIS_NEWS_KIDS) setKreisInitialOpenKids(true);
          else if (place) setKreisInitialOpenGroupId(currentGroupId(place));
          if (place) dropNotificationTap("kreis-place");
          setCurrentScreen("kreis");
          return;
        }
        case "notifications":
          // Ziel der Test-Benachrichtigung: zurück in die Benachrichtigungs-
          // Einstellungen. Der Zähler stößt den Sprung auch dann an, wenn die
          // Einstellungen schon offen sind.
          setSettingsDeepLink({ submenu: "notifications", nonce: Date.now() });
          setCurrentScreen("settings");
          return;
        case "nest":
          // 5561: „Dein Nest braucht deine Aufmerksamkeit" — that Nest's page,
          // scrolled to its box; without a known Nest the Wolke itself.
          setCloudNestDeepLink({ nestId: target.nestId ?? null, nonce: Date.now() });
          setCurrentScreen("cloud");
          return;
        case "cloud":
          // 6878: the answer to a delete request — the folder that holds the file.
          if (target.folderId) setCloudFolderLink({ folderId: target.folderId, nonce: Date.now() });
          setCurrentScreen("cloud");
          return;
      }
    });
  }, []);

  // 955: Startete die App direkt IM Chat (Meldung angetippt, Chat lokal
  // auflösbar), ist der Melde-Tap damit beantwortet. Ohne dieses Abräumen bliebe
  // er vorgemerkt und die nächste, ganz andere Nachricht risse den Bildschirm
  // dorthin — der Start-Weg läuft nicht über `openChat`, das sonst abräumt.
  useEffect(() => {
    if (notificationStart?.chat) dropNotificationTap("started-in-chat");
    // 955: Die gemerkte Annahme ist in den Anfangszustand übernommen — vergessen,
    // damit ein erneuter Aufbau der App nicht dasselbe Anruf-Fenster nochmal aufzieht.
    clearBootAcceptedCall();
  }, [notificationStart]);

  // 2943 (K LOW 9): `runMenschenMigrationOnce` (1021n) is gone together with
  // its module — it only logged three counts and wrote a marker nothing read.

  // 328: Kontakt-Teilen-Link (`https://app.aregoland.eu/?qr=…`). Wird der Link aus
  // einer anderen App (Mail, Messenger) geöffnet, lesen wir die Kontaktkarte hier
  // einmalig aus und öffnen den Hinzufügen-Dialog. Den Parameter danach aus der
  // URL streichen, damit ein Reload den Dialog nicht erneut auslöst — andere
  // Parameter (z.B. cloud_oauth) bleiben unangetastet.
  //
  // 3312r: A fresh device has no identity yet when this first runs — it is
  // created later, and the person then goes through the onboarding. The effect
  // therefore runs again once the identity stands and the onboarding is done;
  // until then the parameter stays in the address. Every visitor who comes
  // from the public page with an invitation link is such a fresh device.
  useEffect(() => {
    if (!loadIdentity()) return; // Vor dem Onboarding nichts tun — Parameter bleibt erhalten.
    // 3347m: the state starts `false` and is set only after the start effect —
    // a device with an identity whose onboarding is not through would take the
    // link behind the welcome screen. Asked from the stored marker as well.
    if (showOnboarding || onboardingDue()) return;
    const params = new URLSearchParams(window.location.search);
    const qr = params.get("qr");
    // 328d: Haus-Einladungs-Link (`https://app.aregoland.eu/?invite=…`). Wie bei `?qr=`
    // einmalig auslesen, an SpacesScreen geben und den Parameter aus der URL
    // streichen, damit ein Reload den Beitritt nicht erneut anstößt.
    const invite = params.get("invite");
    // 5995p: a Nest's page in the home network (QR code, „In Aregoland öffnen“)
    // links `?nest=<code>` — „Nest hinzufügen“ opens with it and connects at once.
    const nestRaw = params.get("nest");
    if (!qr && !invite && !nestRaw) return;
    const payload = qr ? decodePayload(qr) : null;
    params.delete("qr");
    params.delete("invite");
    params.delete("nest");
    const rest = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
    if (payload) setLinkContactPayload(payload);
    const nestCode = nestCodeParam(nestRaw);
    if (nestCode) {
      setCloudNestPair({ code: nestCode, nonce: Date.now() });
      setCurrentScreen("cloud");
      screenClaimedRef.current = true;
    }
    if (invite) {
      setPendingSpaceInvite(invite);
      setCurrentScreen("spaces");
      // Support #91: dem Start-Effekt sagen, dass der Bildschirm vergeben ist —
      // sonst überschreibt er „Häuser" gleich wieder mit dem Startbildschirm
      // und die Einladung bliebe ungenutzt liegen, weil SpacesScreen dann gar
      // nicht gemountet ist.
      screenClaimedRef.current = true;
    }
  }, [identity?.deviceId, showOnboarding]);

  /**
   * Support #91: die gemerkte Stelle anwenden.
   *
   * Steht bewusst NACH dem Deep-Link-Effekt darüber und läuft in einem eigenen
   * Makrotask, aus zwei Gründen:
   *
   * * **Erst die Sperre, dann die Stelle.** Ist die App gesperrt, wird gewartet,
   *   bis der Nutzer entsperrt hat. Sonst liefe hinter dem Sperrbildschirm
   *   schon `openChat` — und das räumt Ungelesen-Zähler und Verpasst-Marker
   *   eines Chats, den noch niemand gesehen hat.
   * * **Eine angetippte Benachrichtigung gewinnt.** Ihr beim Kaltstart
   *   gepuffertes Ziel wird ebenfalls per Makrotask nachgereicht, und zwar aus
   *   einem früher registrierten Effekt — es kommt also vor diesem hier an und
   *   setzt `screenClaimedRef`. Ohne die Verzögerung würde erst die alte Stelle
   *   aufgemacht (samt Nebenwirkungen) und gleich darauf überschrieben.
   */
  useEffect(() => {
    if (!spotPendingRef.current) return;
    if (appLocked) return;
    const timer = setTimeout(() => {
      if (!spotPendingRef.current) return;
      spotPendingRef.current = false;
      const spot = pendingSpotRef.current;
      // Ein Deep-Link war schneller: er hat den Bildschirm, die Stelle
      // verfällt. Der Merk-Effekt schreibt ab jetzt wieder normal mit.
      if (!spot || screenClaimedRef.current) return;
      restoreSpot(spot);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appLocked]);

  // 405f: Theme-Teilen-Link (`https://app.aregoland.eu/?theme=…`). Selbst-enthaltend
  // (Code steckt im Link, kein Server). Nicht ans Onboarding gebunden — ein Theme
  // ist rein kosmetisch und trägt keine Personendaten. Einmal auslesen, den
  // Vorschau-Dialog öffnen und den Parameter aus der URL streichen.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const theme = params.get("theme");
    if (!theme) return;
    const cfg = decodeThemeShare(theme);
    params.delete("theme");
    const rest = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
    if (cfg) setLinkTheme(cfg);
  }, []);

  // 1311: Wetter-Widget — Standort einmal pushen + Native-Open-Event-Listener.
  // 1052: FCM-Token registrieren (No-Op im Browser).
  const onOpenWeatherCb = useCallback(() => setCurrentScreen("weather"), []);
  usePushRouting({ identity, onOpenWeather: onOpenWeatherCb });

  // 3202ax: Kein Ordner-Dialog beim Start. Der Wolke-Ordner dieses PCs wird erst
  // gefragt, wenn jemand „Eigener PC" als Anbieter hinzufügt (ProviderChainSheet).

  // 493: Aregoland-Desktop — beim Start im Hintergrund nach einem Hüllen-Update
  // suchen (nur wenn der Nutzer „automatisch suchen" anhat, Default an). Findet
  // sich eins: vollautomatisch installieren ODER per DesktopUpdateBanner melden.
  useEffect(() => {
    if (!isAregolandDesktop()) return;
    void runStartupShellUpdateCheck();
  }, []);


  // 1146b: Alt-Anfragen-Welt einmalig in normale PersistedChats migrieren.
  useEffect(() => { migratePendingRequestsOnce(); }, []);

  // 454cx: Hold-und-Pull-Treiber auf dem Verwalter-Gerät. Gehaltene Kontakt-Widerrufe
  // (aregoland_pending_contact_revokes) werden beim Start und danach in WACHSENDEN
  // Abständen erneut zugestellt, bis das Kind quittiert (child_contact_revoked_ack
  // entfernt den Eintrag) — kein Server-Speicher, der Widerruf bleibt liegen, solange
  // nötig. Backoff (30s → ~17min, gedeckelt) verhindert Spam. Hat ein neuer Widerruf
  // den Puffer befüllt, läuft der Treiber beim nächsten Tick ohnehin wieder an; der
  // Sofort-Versuch passiert direkt in notifyContactRevoked.
  // 483h: Derselbe Backoff-Treiber stellt auch die gehaltenen Verwalter→Kind-
  // Zustellungen (guardian-delivery-outbox: Einstellungen/Kontakte/Kalender) erneut
  // zu — ein konsistenter Weck-Ruf-+-Backoff-Pfad für ALLE P2P-Zustellungen ohne
  // Server-Speicher. Der Backoff wächst nur, solange irgendetwas offen ist.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = 30_000;
    const MAX_DELAY = 17 * 60_000;
    const tick = () => {
      if (cancelled) return;
      const hasWork = hasPendingContactRevokes() || hasGuardianDeliveries() || hasChildSettingsResend() || hasPendingSpaceDeaths() || hasPendingSpacePurges() || hasAuditRebindPending();
      if (!hasWork) { delay = 30_000; }
      else {
        void flushPendingContactRevokes();
        void flushGuardianDeliveries();
        // 876p: Nach einem Kind-Geräte-Ersatz den gehaltenen Verwalter-Zustand neu
        // einreihen. Braucht den Schlüssel des NEUEN Geräts — den lernt der
        // Verwalter erst, wenn beide mal gleichzeitig online waren. Der Merker
        // bleibt so lange stehen, dieser Takt versucht es erneut.
        void flushChildSettingsResend();
        // 1213: Und die Todesnachricht eines geschlossenen Hauses. Sie hing
        // vorher an einem einzigen Zuruf im Moment des Löschens — wer da nicht
        // verbunden war, erfuhr es nie (der Server puffert nichts, 379a). Jetzt
        // hält der Sender sie, bis der Empfänger quittiert.
        void flushSpaceDeaths();
        // 2096: And the server teardown of a space this device closed. Sent
        // only once, a close made offline left the space alive at the server
        // for every member the death never reached. Silent signing only: see
        // `flushSpacePurges`.
        void flushSpacePurges();
        // 1375r: Verlaufs-Notizen an ein neu gekoppeltes Kind-Gerät neu binden.
        //
        // NUR wenn das Unterschreiben still geht (`requiresTouchToSign`; seit
        // 3712 auch der Android-Keystore): Bei einem Passkey-Konto ist jedes
        // `signData` ein Fingerabdruck-Dialog, und einer aus dem Nichts — mitten in einem
        // Hintergrund-Takt — ist genau das, wovor Menschen zu Recht gewarnt
        // werden. Dort läuft der Versuch beim Koppeln selbst (`child_linked`)
        // und beim Öffnen des Kindes im Familien-Tab; der Merker bleibt so lange
        // stehen (**P16**: nichts verschwindet still).
        const rebindIdentity = loadIdentity();
        if (rebindIdentity && !requiresTouchToSign(rebindIdentity)) {
          void flushAuditRebind(rebindIdentity, getSigningKey(rebindIdentity));
        }
        delay = Math.min(delay * 2, MAX_DELAY);
      }
      timer = setTimeout(tick, delay);
    };
    // Erster Lauf kurz nach Start, sobald der Inbox-WS stehen kann.
    timer = setTimeout(tick, 5_000);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);

  // 1167a: Rollback der 1160c-Migration — implizite Stub-Räume aus dem Bestand entfernen.
  useEffect(() => { runGroupToSpaceRollbackOnce(); }, []);

  // 1246 (S15): Die Kennungen, die in den schon gespeicherten Haus-Rostern
  // liegen, einmal in die Kontakte nachtragen. Ohne das müsste ein Bestands-Haus
  // erst auf den nächsten Roster warten (Gründer-Heartbeat, 6 h aufwärts) — also
  // genau die Wartezeit, die diese Änderung abschaffen soll. Absichtlich ohne
  // Erledigt-Marker: der Durchlauf füllt nur Lücken, findet danach nichts mehr
  // und erwischt so auch einen später hinzugekommenen Kontakt. Braucht die
  // Identität, weil `loadContacts()` daran den eigenen Eintrag ausblendet.
  useEffect(() => {
    if (!identity?.deviceId) return;
    adoptStoredRosterAlIdsIntoContacts();
  }, [identity?.deviceId]);

  // 755 (Support #84): Bestands-Kind ohne Konto-Anker nachrüsten. Ein per Tür B
  // (Verwalter-QR) verknüpftes Kind bekam früher keinen `eudi_hash` — ohne den
  // scheitert das Gerät-Koppeln. Sobald die Identität steht, einmal nachziehen;
  // selbst-gesichert + idempotent in ensureChildAccountAnchor (kein Kind / Anker
  // schon da → No-op). Details: lib/fsk-actions.
  useEffect(() => {
    if (!identity?.deviceId) return;
    void ensureChildAccountAnchor({ reuseRecent: true });
    // 1989m (Support #88, eine Tuer weiter): DASSELBE fuer JEDES Konto, nicht
    // nur fuer Kinder. `registerEudiHash` meldet den Anker genau einmal
    // best-effort; schlug das fehl, blieb er rein lokal, und nichts holte es je
    // nach — die Zeile darueber tut es nur fuer Kind-Konten, und der
    // Koppel-Weg nur, wenn wirklich gekoppelt wird. Gemessen (1989l, Q9): ein
    // erwachsener Verwalter in diesem Zustand bekommt von `/identity/list`
    // nie eine Antwort, seine Quittung nennt darum nie eine Konto-Groesse, und
    // die Warteschlange seines Kindes wird nie wieder leer. Idempotent und
    // offline ein No-op; fuer ein Kind-Konto mit Anker ist es dieselbe Pruefung,
    // die eine Zeile hoeher schon laeuft.
    // 5600: at start a recent server confirmation stands (no /eudi/recover per start).
    void ensureEudiHashRegistered({ reuseRecent: true });
  }, [identity?.deviceId]);


  // Beim Start: Identität laden oder silent erzeugen, dann Sync starten.
  // Aufgabe 19 — kein Welcome-Screen mehr; Erst-Identität entsteht ohne UI-Schritt.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let existing = loadIdentity();
      // 5766c: an identity made in this very start has no server row yet
      // (guard: tests/consent-before-network.smoke.mjs part 6).
      let createdThisStart = false;
      if (!existing) {
        // 2942: A blob that lies there but does not read is NOT "no identity".
        // Creating one here overwrote the old account; now its raw value is kept
        // aside and the boot stops with a reason.
        if (quarantineUnreadableIdentity()) {
          console.error('Identity present but unreadable — quarantined, no new account created.');
          if (!cancelled) setBootProblem("corrupt");
          return;
        }
        // 2942aj: an account switch wipes first and stages the new identity
        // until `/identity/link` answers. Died in between, this start finds no
        // identity — but the server may already hold the staged one. Ask before
        // creating anything: linked → it becomes this device's identity; not
        // linked or no answer → the person is told and decides, never a silent
        // fresh account over it.
        let staged: StagedLinkOutcome;
        try {
          staged = await resumeStagedLink();
        } catch (err) {
          console.error('Staged link could not be stored:', err);
          if (!cancelled) setBootProblem(classifyIdentityCreateError(err));
          return;
        }
        const stagedProblem = stagedLinkProblem(staged);
        if (stagedProblem) {
          if (!cancelled) setBootProblem(stagedProblem);
          return;
        }
        if (staged === 'adopted') existing = loadIdentity();
        if (!existing) {
          try {
            existing = await createIdentity("");
            createdThisStart = true;
          } catch (err) {
            // 2942: no longer only the console — the person gets the reason and
            // a retry instead of a dashboard with no identity behind it.
            console.error('Silent-Identitäts-Erstellung fehlgeschlagen:', err);
            if (!cancelled) setBootProblem(classifyIdentityCreateError(err));
            return;
          }
        }
      } else {
        // 2942aj: the link may also have been staged OVER an identity (linking
        // the silently created one to an existing account keeps it until the
        // server's yes). Died after that yes, the server knows only the staged
        // device — finish it. Not linked or no answer: the stored identity
        // stays and the staged copy waits for the person (`addThisDeviceToEudi`
        // asks again on the next link).
        try {
          if (await resumeStagedLink() === 'adopted') existing = loadIdentity() ?? existing;
        } catch (err) {
          console.error('Staged link could not be stored:', err);
        }
      }
      if (cancelled) return;

      // 3301 (H5e): the one view — no profile namespace is ever the page.
      // Started inside a separated profile (from before H5): the main
      // namespace comes back first and the app starts again; the profile's
      // stand is merged once every pot stands (`BackgroundPiece`).
      if (await returnToMainNamespace() === 'switched') { window.location.reload(); return; }
      if (cancelled) return;

      // 3412: the identity goes into the app only after the privacy consent.
      // Everything that reaches the server with it — WS login (`user_auth` row,
      // AL-ID), `/whoami`, the push token, the device sync — hangs on `identity`,
      // so who stops at the consent screen leaves nothing there. The silent
      // creation above asks only `/identity/id-taken`, which stores nothing.
      // Meanwhile the welcome path shows the consent step without an identity
      // (`awaitingConsent`). An account whose onboarding is through never
      // waits — also one from before the consent step (535h).
      if (!hasPrivacyConsent() && onboardingDue()) {
        setAwaitingConsent(true);
        setShowOnboarding(true);
        await whenPrivacyConsent();
        if (cancelled) return;
      }

      identityRef.current = existing;
      setIdentity(existing);
      setAwaitingConsent(false);
      // Multi-Profile (1070 Sub c): Legacy-Konto als „Persönlich"-Profil registrieren wenn noch keine Profil-Meta da ist.
      const profiles = ensureProfilesInitialized(existing.deviceId);
      // 3277: Signal stores of profiles no longer on this device (deleted, or
      // left after their own deletion) go. 3301 (H5e): every profile still
      // here — listed, put away or in the identity registry — keeps its store.
      const stillHere = [...profiles, ...listOrphanProfileSnapshots()].map((p) => p.id);
      void import('./lib/signal/identity-sweep')
        .then(async (m) => {
          const { listIdentities } = await import('./lib/identities/registry');
          m.sweepLeftSignalIdentities([...stillHere, ...listIdentities().map((r) => r.id)]);
        })
        .catch(() => undefined);
      // FSK-Status laden — Legacy-Accounts ohne FSK erhalten initFsk
      let fsk = loadFsk();
      if (!fsk) fsk = initFsk();
      setFskStatus(fsk);

      // 441h/1056m: Onboarding zeigen, solange es noch nie durch war UND das Konto
      // weder bestätigt noch an einen Verwalter gekoppelt ist. Der Merker ist der
      // eigentliche Anker: seit ein FSK-0-Konto ein gültiger Endzustand ist (Aras,
      // 1056m), sagt `!verified` nichts mehr darüber, ob jemand schon eingerichtet
      // hat. `verified` bleibt als zweite Bedingung stehen, damit Bestandskonten
      // ohne Merker nie in die Tür-Auswahl fallen.
      setShowOnboarding(onboardingDue(fsk));

      // Server als Wahrheitsquelle: /whoami überschreibt lokale FSK, Abo, Kind-Status.
      // 1137a: 410 = Konto wurde gelöscht → Auto-Reset triggern.
      // 1245: MIT Eigentümer-Nachweis (buildWhoamiUrl). Der Server gibt die eigene
      // AL-ID nur noch gegen Signatur heraus — ohne sie stünde im Profil bis zum
      // nächsten `auth_ok` der Platzhalter. Kein neuer Fingerabdruck-Griff: der
      // WS-Handshake signiert beim Start ohnehin schon dasselbe (287), und der
      // Android-Keystore signiert touch-frei (setUserAuthenticationRequired(false)).
      // Schlägt das Signieren doch fehl, liefert buildWhoamiUrl die nackte Adresse;
      // Stufe, Anruf-Schalter und Gerätevertrauen fehlen dann (1276, nur mit Nachweis),
      // und die Zeilen unten lassen den lokalen Stand stehen.
      // 1079: Zeitpunkt der ANFRAGE merken — die Antwort ist ein Schnappschuss von
      // vor der Anmeldung, und ob sie noch gilt, entscheidet sich weiter unten.
      // Steht NACH dem Signieren, weil die Anfrage erst dann rausgeht.
      // 5766c: not for an identity created in this start. Its `user_auth` row
      // comes only with the WS login, which starts at the same moment — the
      // ask overtook it and read 404 not_found (iPhone first starts, support
      // #349-#352), an answer this chain drops anyway. The login asks the same
      // proven `/whoami` right after `auth_ok` (askAccountTruth in
      // use-inbox-listener.ts: AL-ID, level), and the open line stamps contact.
      let whoamiAskedAt = Date.now();
      (createdThisStart ? null : buildWhoamiUrl(existing))
        ?.then(url => { whoamiAskedAt = Date.now(); return fetch(url); })
        .then(async r => {
          // 2941bj: only the server's own 410 (body `account_deleted`) ends the
          // account — a bare 410 from a proxy or captive portal is no proof.
          if (await isAccountDeletedAnswer(r)) {
            // 2941f: a 410 is an answer from OUR server to OUR request over
            // HTTPS — server contact just as much as the 200 below (1301d). Without
            // the stamp a non-latched day lock (574f, switch 2) would never lift
            // on an ended account, and it now stands ABOVE the ended notice.
            recordContact();
            // Through the ref: this effect closed over the FIRST render's
            // `endAccountSession`, whose `identity` may still be null — the
            // farewell would then be skipped without a word.
            void endAccountSessionRef.current();
            return null;
          }
          // 2942: the marker is asked again at every start — a 200 (the
          // account lives) takes it away, and the notice with it. Not a 404:
          // once the tombstone has run out, a really deleted ID answers 404 too.
          if (r.ok && isAccountEnded()) {
            clearAccountEnded();
            setAccountEnded(false);
          }
          return r.ok ? r.json() : null;
        })
        .then(data => {
          if (data) {
            // 1301d: Die zweite, nicht fälschbare Quelle des Kontakt-Stempels der
            // Verlust-Sperre (574f, Schalter 2). Diese Antwort kam auf UNSERE
            // Anfrage über HTTPS und trägt unseren Eigentümer-Nachweis in der
            // Adresse — sie belegt Kontakt zum Server, anders als ein Rahmen aus
            // dem offenen Inbox-Relay, wo der Stempel bis 1301d hing.
            recordContact();
            // Aufgabe 359: öffentliche AL-ID aus der /whoami-Antwort lokal spiegeln.
            saveAlId(data.al_id);
            // Aufgabe 593a: Geräte-Vertrauensstatus aus der Server-Wahrheit
            // spiegeln (treibt das UI-Gate für kritische Aktionen).
            if (typeof data.eudi_verified === 'boolean') setDeviceTrust(data.eudi_verified);
            // 3304i: das von der EU-Wallet bestätigte Alter (0 = keins) — steht
            // nur in dieser nachgewiesenen Antwort; so kennt es auch ein Zweitgerät.
            mirrorProvenAge(data.age_proven);
            // 1276: Die Stufe kommt nur mit Eigentümer-Nachweis. Fehlt sie (das
            // Signieren schlug fehl), ist das KEINE Stufe 0 — sonst stufte ein
            // abgebrochener Touch das Konto lokal herab. Dann bleibt der Stand.
            const hasServerFsk = (ACCOUNT_FSK_LEVELS as number[]).includes(data.fsk_stufe);
            const serverFsk: AccountFskLevel = hasServerFsk ? data.fsk_stufe : 0;
            const updatedFsk: FskStatus = {
              level: serverFsk,
              // 1056b: `verified` kommt jetzt aus der SERVER-Stufe, nicht mehr aus
              // dem lokalen Flag. Vorher stand hier `localVerified || …` — ein
              // einmal lokal gesetztes „verifiziert" überlebte damit jeden Abgleich,
              // auch wenn der Server das Konto längst auf 0 führt. Genau darauf
              // baute die Selbstauskunft: die App setzte sich selbst auf
              // verifiziert, und der Abgleich nahm es ihr nie wieder weg. Jetzt
              // entscheidet der Server, die App spiegelt — inklusive einer alten
              // App-Fassung, die ihre Stufe noch selbst schreibt.
              verified: serverFsk > 0,
              verifiedAt: fsk?.verifiedAt ?? null,
              // 1714hh: Steht lokal keine Herkunft, SAGT diese Stelle jetzt, was
              // sie getan hat — die Stufe kam ueber den Konto-Abgleich herein.
              // Vorher stand hier `?? null`, und die Karte in `FskTab` schloss
              // die Herkunft aus dem FEHLEN der anderen drei. Das Wissen ist
              // hier vorhanden und wurde weggeworfen; abgelesen schlaegt
              // abgeleitet (Befund des Designers, 1714hh).
              //
              // Und es ist kein Boot-Fenster, sondern dauerhaft: `applyAccountFsk`
              // steigt bei gleicher Stufe oben aus, der spaetere
              // `account_fsk_synced` schreibt also nichts nach. Ein frisches
              // Zweitgeraet stand damit bis zur naechsten Stufen-ANHEBUNG ohne
              // Herkunft da — und bekam sie dann als "eudi" (`applyAccountFsk`
              // erbt `?? "eudi"`), also das staerkste der Woerter fuer einen
              // Vorgang, von dem niemand weiss, ob er stattgefunden hat.
              //
              // `serverFsk > 0` haelt die Form der uebrigen Schreibwege ein
              // (`applyGuardianFsk`, `applySelfChosenFsk`): Stufe 0 traegt keine
              // Herkunft, sonst stuende an einem frischen Konto eine.
              method: fsk?.method ?? (serverFsk > 0 ? "account" : null),
              // 605b: eudiHash MUSS erhalten bleiben — sonst verliert ein frisch
              // verknüpftes Gerät seinen EUDI-Anker und relockAfterGuardianLoss()
              // (auth_ok) setzt das FSK zurück → Willkommen-Screen erscheint erneut.
              eudiHash: fsk?.eudiHash ?? null,
            };
            // 1079: Diese Antwort wurde VOR der Anmeldung losgeschickt. Hat der
            // Handshake seither die Stufe angehoben (Hand-Freischaltung — der
            // Server wendet sie erst im WS-`auth` an), ist die Zahl hier überholt:
            // sie anzuwenden hieße, die gerade freigeschaltete Stufe im selben
            // Atemzug wieder wegzunehmen. Übersprungen wird dann NUR die Stufe;
            // AL-ID, Gerätevertrauen und Anruf-Schalter oben gelten weiter.
            //
            // Bewusst nur gegen Anhebungen (`accountFskRaisedSince`): eine
            // HERABstufung erreicht das Gerät allein über diesen Weg — der
            // Handshake kann nicht senken. Sie darf nie übersprungen werden,
            // sonst bliebe ein herabgestuftes Konto auf seiner alten Stufe (R1).
            if (hasServerFsk && !accountFskRaisedSince(whoamiAskedAt)) {
              saveFsk(updatedFsk);
              setFskStatus(updatedFsk);
            }
            // 441h: Server kennt das Konto schon als verifiziert → Onboarding weg.
            // 1056b: Damit ist auch der Warte-Merker erledigt — das Konto wartet
            // auf nichts mehr. Ohne dieses Abräumen zeigte ein später wieder
            // gesperrtes Konto (Kind verliert seinen Verwalter) den Warte-Zustand,
            // obwohl es nie durch Tür A kam. 1079: gegen den STAND gefragt, nicht
            // gegen `updatedFsk` — bei einer überholten Antwort gilt die höhere
            // Stufe aus dem Handshake, und die räumt das Onboarding genauso ab.
            if (loadFsk()?.verified) setShowOnboarding(false);

            // Aufgabe 280: guardian_1/2 sind sensibel und kommen nur noch gegen
            // Eigentümer-Nachweis. Der Kind-/Verwalter-Status wird ohnehin
            // authentifiziert über das WS-`auth_ok`-Paket synchronisiert
            // (use-inbox-listener), deshalb hier kein ungesicherter Zweitpfad mehr.
          }
        })
        .catch(() => {}); // Offline: lokale Daten als Fallback

      // 3642t: the world lives in the cards module (card 0.134.5) — it seeds
      // once that module stands, after the first paint.
      void whenCards().then(ensureWorldSeeded).catch(() => {});

      // Auth passiert jetzt per WebSocket-Handshake, nicht per HTTP

      // Support #91: Hat ein Deep-Link (Einladungs-Link, angetippte
      // Benachrichtigung) den Bildschirm schon bestimmt, bleibt er stehen — wer
      // aus einem Link kommt, will genau dorthin und nicht auf den
      // Startbildschirm.
      if (screenClaimedRef.current) return;

      // Support #91: Liegt eine gemerkte Stelle an, gilt sie statt des
      // Startbildschirms — angewendet wird sie im eigenen Effekt weiter unten
      // (erst nach der App-Sperre und nach einem etwaigen Benachrichtigungs-Ziel).
      if (pendingSpotRef.current) return;

      // The stored start screen (3642q: its rules run in the core, see
      // `start-screen.ts`). 1057d: it must not lead past the age level — an
      // account that set „Entdecken" and was lowered later, or a value synced
      // from another device: then the app starts on the start page, without a
      // message, as everywhere with FSK. 2942j: the same gate as every other
      // way onto a tile — FSK, the guardian's world lever and the hidden house tile.
      const start = startScreenAtBoot((screen) => !isScreenFskBlocked(screen) && isTileReachable(screen));
      setCurrentScreen(start.screen as any);
    })();
    return () => { cancelled = true; };
  }, []);

  // 1228b: Foto-Backup-Manager binden (No-Op im Browser). Hört auf den
  // MediaStore-Observer der nativen Hülle und schiebt neue Aufnahmen durch
  // den bestehenden E2E-Upload-Pfad in den „Aufnahmen"-Top-Ordner.
  useEffect(() => {
    if (!identity) return;
    const cleanup = initPhotoBackupManager(identity);
    return () => cleanup();
  }, [identity?.deviceId]);

  // 577s: Nest-Auto-Aufnahme binden (No-Op im Browser). Steht ein Byte-Bereich
  // (Fotos/Videos) auf „automatisch ins Nest aufnehmen", schiebt der Manager neue
  // Galerie-Aufnahmen über denselben MediaStore-Observer direkt P2P ins Nest.
  const nestCaptureDeviceId = identity?.deviceId;
  useEffect(() => {
    if (!nestCaptureDeviceId) return;
    const cleanup = initNestCaptureManager(nestCaptureDeviceId);
    return () => cleanup();
  }, [nestCaptureDeviceId]);

  // 363z: Tap auf den eingehenden „Kontakt-Anfrage"-Toast öffnet direkt den
  // Antwort-Dialog (vorher passierte beim Antippen nichts). Wechselt auf die
  // Menschen-Liste und öffnet die Anfrage, sofern sie noch offen ist.
  const openContactRequestById = useCallback((deviceId: string) => {
    const req = getContactRequest(deviceId);
    if (!req) return;
    setCurrentScreen("menschen");
    setContactRequestDetail(req);
  }, []);

  // ── Navigation ─────────────────────────────────────────────────────────────

  // Task 1137a / task 19: what happens when the ID is no longer known. Driven by
  // the WS `account_deleted` event, by WS `auth_error: account_deleted` and by
  // HTTP 410 on /whoami.
  //
  // 2099d: IT ENDS THE SESSION, NOT THE DATA. Until now this ran
  // `wipeLocalAccount()` + `reload()` — a full wipe nobody had pressed, followed
  // by a silently created fresh identity, and the person was told nothing. Why
  // that is gone stands in ONE place (`auth/account-ended.ts`), not here
  // (**A22**). What stayed is everything that does not destroy: the one-shot
  // bolt, the farewell, the cutting of the connections. What came is the marker,
  // and `App` renders the notice screen from it.
  //
  // THE NAME IS HISTORICAL. The entry point `use-inbox-listener.ts` receives is
  // still called `triggerAccountAutoReset`, because that file was being worked on
  // at another cover sheet (1989) at the same time and two seats do not touch one
  // file. The rename stands as a step of its own; until then the caller says
  // "reset", and what really happens is written here.
  const autoResetTriggered = useRef(false);
  const endAccountSession = useCallback(async () => {
    if (autoResetTriggered.current) return;
    // 2943 (E MED 10a): standing down also notes the push for our own deletion.
    if (noteAccountDeletedPushDuringOwnWipe()) return;
    autoResetTriggered.current = true;
    // Task 74 / 903: say goodbye here too (this device learns that the account
    // was deleted server-side) — at EVERYTHING the account hangs on (contacts,
    // houses, whatever comes later). The list of channels stands in ONE place
    // (`account-farewell.ts`), here it is only triggered. Before the cutting and
    // awaitable so the messages get out; `sayFarewell` never throws and cuts
    // itself off after 6 s. Telling contacts that the account has ended is right
    // and is not destruction.
    //
    // ONLY THE FIRST TIME. Until 2099d this could not happen twice at all: the
    // wipe took the identity with it, so at the next start there was nothing left
    // to say goodbye with. Now it stays, and the boot `/whoami` runs into the
    // same 410 at EVERY start — without this bolt the farewell round would go out
    // to every contact and house again each time (**P13**).
    // 2942: through the ref — this callback may come from the first render
    // (boot `/whoami`), where `identity` was still null.
    const current = identityRef.current;
    if (!isAccountEnded() && current?.deviceId) {
      await sayFarewell({ manager, myDeviceId: current.deviceId });
    }
    try { (window as any).__aregolandWs?.close?.(); } catch {}
    try { manager.disconnectAll(); } catch {}
    // 2942h: the ended account's home-screen widget must not keep polling its
    // place with Open-Meteo — the app itself shows only the ended notice now.
    try { nativeSetWeatherWidgetLocation(''); } catch {}
    // The marker survives a start (network or not), the React bit carries the
    // running session — no reload, because a reload would be exactly the silent
    // fresh identity this change does away with.
    // 2941f: our own deletion is running (`deleteAccountOnServer` latched it
    // before its request). The server's push may overtake its HTTP answer; a
    // marker written now would land AFTER `wipeLocalAccount` cleared the storage
    // and greet the fresh account with this notice.
    if (isAccountWipeInProgress()) return;
    markAccountEnded();
    setAccountEnded(true);
  }, [manager, identity?.deviceId]);
  /** 2941f: the farewell of a deletion the person pressed, said once (see `onResetAccount`). */
  const farewellSaidRef = useRef(false);
  const endAccountSessionRef = useRef(endAccountSession);
  endAccountSessionRef.current = endAccountSession;

  // 4433t: the test app's hand on its screens (testmode/navigator.ts) — a tile's and a chat row's way in.
  const testNavigatorForHost: TestNavigator = {
    open: (screen) => setCurrentScreen(screen),
    openChat: (chatId) => {
      const c = loadPersistedChats().find((x) => x.id === chatId);
      if (!c) return false;
      openChat(c.id, { id: c.id, name: c.name, avatarUrl: c.avatarUrl, isGroup: c.isGroup, roomId: c.roomId, identityId: c.identityId, peerId: c.peerId });
      return true;
    },
  };

  // 4953f: the module gears (0.1.1 exception 8) — Einstellungen › <module>;
  // back returns to the module screen along the trail, as with the Menschen
  // and Entdecken gears.
  const openGearSettings = (submenu: GearSettingsSubmenu) => {
    setSettingsDeepLink({ submenu, nonce: Date.now() });
    navigateTo("settings");
  };

  const navigateTo = (screen: "profile" | "qrcode" | "settings" | "help") => {
    if (screen === "qrcode") setQrCodeMode("display");
    setCurrentScreen(screen);
  };

  // 599d: Den EINEN universellen Scanner (Mein Konto → QR-Code) direkt im
  // Scan-Modus öffnen — z.B. aus „Kontakt hinzufügen" heraus, statt eines zweiten
  // eigenen Scanners. Zurück führt über den Bildschirm-Pfad zur Ausgangs-Ansicht (6050e).
  const navigateToQrScan = () => {
    setQrCodeMode("scan");
    setCurrentScreen("qrcode");
  };

  const openHelp = () => navigateTo("help");

  // 607d: Deep-Link in die Wolke-Geräteverwaltung. Der „Geräte"-Eintrag in Mein
  // Konto setzt das auf 'home' und springt in die Wolke — dort öffnet
  // CloudScreen direkt „Geräte & Sicherung". Eine zweite Tür auf denselben
  // Screen, keine zweite Geräte-Liste.
  const [pendingCloudNest, setPendingCloudNest] = useState<"home" | null>(null);
  const openDevices = () => { setPendingCloudNest("home"); setCurrentScreen("cloud"); };

  // 662p: Der Abgleich-Ausfall-Toast (device-sync.ts) ist antippbar und feuert
  // dieses Signal — es öffnet die Geräte-Verwaltung, wo die Dauer-Warnung steht.
  // Ihr Knopf führt von dort an den Code dieses Geräts (1349f; bis dahin auf die
  // eigene Karte „Dieses Gerät neu koppeln", die in „Gerät verbinden" aufging).
  useEffect(() => {
    const handler = () => {
      // 7136: pressed above an open window (the banner row, a toast) — it would go
      // on covering the devices, and the button would look dead.
      closeOpenLayers();
      setContactDetail(null);
      setPendingCloudNest("home");
      setCurrentScreen("cloud");
    };
    window.addEventListener("aregoland-open-device-settings", handler);
    return () => window.removeEventListener("aregoland-open-device-settings", handler);
  }, []);

  // Dieselbe Tür für die Bitten eines Kindes: der Toast, der um eine
  // Entscheidung bittet („möchte einem Haus beitreten"), führt beim Antippen in
  // den Familien-Bereich, wo die Bitte liegt. Ein Toast, der nur SAGT, wo etwas
  // liegt, ist weg, bevor der Mensch es gefunden hat (`0 App Module.md` 0.1.20).
  useEffect(() => {
    const handler = () => setCurrentScreen("family");
    window.addEventListener("aregoland-open-family", handler);
    return () => window.removeEventListener("aregoland-open-family", handler);
  }, []);

  // Und dieselbe Tür für den Hinweis auf einen alten Link-Listen-Bestand: er
  // führt in die Sicherheits-Einstellung, wo das Auffrischen samt Fortschritt
  // und Fehler-Zeile steht — statt selbst zu laden und das Ergebnis in drei
  // weiteren Einblendungen zu melden (`0 App Module.md` 0.1.20/0.1.56).
  useEffect(() => {
    const handler = () => {
      setSettingsDeepLink({ submenu: "security", nonce: Date.now() });
      setCurrentScreen("settings");
    };
    window.addEventListener("aregoland-open-security", handler);
    return () => window.removeEventListener("aregoland-open-security", handler);
  }, []);

  // Und für den Speicher-Hinweis: er führt in die Wolke-Einstellungen (4937l:
  // group „Speicher"), wo Stand, Grenze und der Ausweg dauerhaft stehen
  // (`0 App Module.md` 0.1.20 — ein Toast darf melden, was im Hintergrund
  // schiefging, wenn er dorthin führt).
  useEffect(() => {
    const handler = () => {
      setSettingsDeepLink({ submenu: "cloud", nonce: Date.now() });
      setCurrentScreen("settings");
    };
    window.addEventListener("aregoland-open-storage", handler);
    return () => window.removeEventListener("aregoland-open-storage", handler);
  }, []);

  // Und für den Hinweis, dass die Sicherung in die eigene Cloud nicht mehr
  // (ganz) ankommt (1772): er führt auf die Sicherungs-Seite, wo die Status-
  // Karte mit dem Grund steht und „Jetzt sichern" danebenliegt.
  useEffect(() => {
    const handler = () => {
      setSettingsDeepLink({ submenu: "cloud-backup", nonce: Date.now() });
      setCurrentScreen("settings");
    };
    window.addEventListener("aregoland-open-cloud-backup", handler);
    return () => window.removeEventListener("aregoland-open-cloud-backup", handler);
  }, []);

  // 1490bq: das Zahnrad in „Alle Momente" führt auf Einstellungen › Kreis, mit
  // „Momente aufbewahren" offen (0.1.61 — die Einstellung steht auf der Seite ihres Themas).
  useEffect(() => {
    const handler = () => {
      setSettingsDeepLink({ submenu: "kreis-keep", nonce: Date.now() });
      setCurrentScreen("settings");
    };
    // The name of `OPEN_MOMENT_KEEP_EVENT` (moment-keep.ts) — as a string here, so
    // App.tsx does not load the moments chain for a listener.
    window.addEventListener("aregoland-open-moment-keep", handler);
    return () => window.removeEventListener("aregoland-open-moment-keep", handler);
  }, []);

  // Und für den angekommenen Test-Weckruf: zurück in die Benachrichtigungs-
  // Einstellungen, wo er gestartet wurde.
  useEffect(() => {
    const handler = () => {
      setSettingsDeepLink({ submenu: "notifications", nonce: Date.now() });
      setCurrentScreen("settings");
    };
    window.addEventListener("aregoland-open-notifications", handler);
    return () => window.removeEventListener("aregoland-open-notifications", handler);
  }, []);

  // ── Chat öffnen ────────────────────────────────────────────────────────────

  const openChat = (chatId: string, data: { id: string; name: string; avatarUrl: string; isGroup: boolean; roomId: string; identityId?: string; peerId?: string }) => {
    // 955: Ein offener Chat erledigt einen noch vorgemerkten Melde-Tap — egal ob
    // ihn die Meldung selbst geöffnet hat oder der Nutzer von Hand. Sonst risse
    // eine später eintreffende, ganz andere Nachricht den Bildschirm weg.
    dropNotificationTap("chat-opened");
    clearChatUnread(chatId);
    // 1201: Verpasste Anrufe für diesen Kontakt als gesehen markieren —
    // entfernt Missed-Call-Markierung aus der Menschen-Liste (Card 4.2).
    markMissedCallsSeen(chatId);
    setTotalUnread(getTotalUnread());
    setActiveChatData(data);
    setChatOrigin((prev) => chatOriginOnOpen(currentScreen, prev));
    setCurrentScreen("chatConversation");
    // Verbindung sicherstellen
    if (data.roomId.includes(':')) {
      manager.connect(data.roomId);
    } else if (data.isGroup && isGroupId(data.roomId)) {
      // 1188: Gruppen-Chat — pro Mitglied die 1:1-Pair-Room aufmachen.
      const me = identity ?? loadIdentity();
      if (me) {
        for (const m of loadGroupMembers(data.roomId)) {
          if (m.deviceId === me.deviceId) continue;
          manager.connect(deriveRoomId(me.deviceId, m.deviceId));
        }
      }
    }

    // 454az: KEINE Lesebestätigung mehr an die Gegenseite — das ganze Lese-/Zustell-
    // Quittungs-System ist app-weit entfernt. „Ist die Nachricht angekommen oder
    // nicht — du weißt es einfach nicht. Willst du's wissen, ruf an."
  };
  // 448bd: Ref laufend aktuell halten (Toast-Klick → Chat öffnen).
  openChatRef.current = openChat;


  /**
   * 4114: back from the open screen to the screen it was opened from (the
   * trail, screen-trail.ts); `fallback` when it was opened from the start page
   * or its origin is gone. The origin opens as it was left: the circle on the
   * group card, the house on its tab. Back into a chat runs through
   * `openChat` (unread counters and missed-call marks cleared, the room
   * connected), not a bare screen change.
   */
  const backReachable = (screen: AppScreen) => isTileReachable(screen) && !isScreenFskBlocked(screen)
    && (screen !== "chatConversation" || !!activeChatData)
    && (screen !== "groupProfile" || !!groupProfileData);
  const goBack = (fallback: AppScreen) => {
    const back = trailBack(trailRef.current, currentScreen, fallback, backReachable);
    const stop = back.stop;
    // 6050: the trail is cut to the stop back goes to (the open screen and any
    // skipped stop come off), so the move finds it on top and adds nothing —
    // and a fallback lands as the bottom, never above the screen that was left
    // (4015ag, no loop).
    trailRef.current = back.trail;
    if (stop.screen === "chatConversation" && activeChatData) {
      openChat(activeChatData.id, activeChatData);
      return;
    }
    if (stop.screen === "kreis" && stop.spot?.groupId) setKreisInitialOpenGroupId(currentGroupId(stop.spot.groupId));
    if (stop.screen === "spaces" && stop.spot?.space) setSpaceDeepLink(houseBackLink(stop.spot.space));
    if (stop.screen === "settings" && stop.spot?.settings) setSettingsReopen({ ...stop.spot.settings, nonce: Date.now() });
    setCurrentScreen(stop.screen);
  };
  goBackRef.current = goBack;

  /** 3523: back out of the chat — to where it was opened from (chat-back.ts). */
  /** Where back out of the open chat goes now — `leaveChat` and its preload ask the same. */
  const chatBackStopNow = () => {
    if (!activeChatData) return null;
    // 6050j: entered by a notification and nothing below the chat on the trail → the start page.
    const below = trailRef.current.filter((s) => s.screen !== "chatConversation");
    if (notificationEntryRef.current && below.length === 0) {
      return { stop: { screen: "dashboard" as AppScreen }, trail: [] as TrailStop<AppScreen>[] };
    }
    let origin: AppScreen = chatBackTarget(activeChatData.isGroup, chatOrigin);
    if (origin === "groupProfile" && !groupProfileData) origin = chatBackTarget(activeChatData.isGroup, null);
    if (!isTileReachable(origin)) origin = chatBackTarget(activeChatData.isGroup, null);
    return chatBackStop(trailRef.current, "chatConversation" as AppScreen, activeChatData.isGroup, origin, backReachable);
  };
  const leaveChat = () => {
    if (!activeChatData) { setCurrentScreen("menschen"); return; }
    // 4220v (Aras: on Mia's phone back went round in a circle): the chat went
    // back to where it was OPENED from, the group profile back along the
    // trail — and the trail's stop below the profile was the chat. Kreis →
    // group chat → its head → group profile → back → chat (now „opened from
    // the profile") → back → profile → … for ever. Back out of a chat now
    // walks the same trail as every other screen (4114, no loops by
    // construction); the remembered origin is only the way back when the
    // trail knows nothing (a notification tap, a restart).
    const back = chatBackStopNow()!;
    const stop = back.stop;
    const target: AppScreen = stop.screen;
    // A group chat returns to its own card in the circle, not a folded list.
    if (target === "kreis" && activeChatData.isGroup) setKreisInitialOpenGroupId(currentGroupId(activeChatData.id));
    else if (target === "kreis" && stop.spot?.groupId) setKreisInitialOpenGroupId(currentGroupId(stop.spot.groupId));
    if (target === "spaces" && stop.spot?.space) setSpaceDeepLink(houseBackLink(stop.spot.space));
    // 4673 (Support #218): the chat comes off the trail before the move, as
    // every other back press does (4015ag). Opened without a stop below it (a
    // notification, a restored spot) the trail was [chat]; back went to the
    // origin Menschen stacked ON TOP — [chat, menschen] — and back on Menschen
    // found the chat below it and opened it again, round and round.
    // 6050: cut to the stop back goes to (screen-trail.ts trailBack).
    trailRef.current = back.trail;
    setCurrentScreen(target);
  };

  // 3202bm: the screen back leads to is fetched while the chat is read, not at
  // the back press. A chat opened by a notice (or restored) is often the first
  // screen of the session; its back target's piece was not loaded yet, and the
  // one Suspense around the screen block showed an empty area until it came —
  // on a loaded phone longer than a person waits, and a chat opened by the next
  // notice stood behind the same wait.
  const chatBackPreload = currentScreen === "chatConversation" && activeChatData ? chatBackStopNow()?.stop.screen ?? null : null;
  useEffect(() => { if (chatBackPreload) preloadScreen(chatBackPreload); }, [chatBackPreload]);

  const handleStartChat = (contact: import("@/app/types").Contact) => {
    const currentIdentity = identity ?? loadIdentity();
    const isRealContact = isDeviceId(contact.id);
    const roomId = currentIdentity && isRealContact
      ? deriveRoomId(currentIdentity.deviceId, contact.id)
      : contact.id;

    const chatData = { id: contact.id, name: contact.name, avatarUrl: contact.avatar ?? '', isGroup: contact.type === 'group', roomId };

    if (isRealContact) {
      // Explizites Hinzufügen → Status = mutual (ich darf schreiben)
      updateContactStatus(contact.id, 'mutual');
      savePersistedChat({
        id: chatData.id, name: chatData.name, avatarUrl: chatData.avatarUrl,
        isGroup: chatData.isGroup, lastMessage: '', roomId: chatData.roomId,
        time: clockStamp(),
        sortKey: Date.now(), unreadCount: 0,
      });
    }
    openChat(chatData.id, chatData);
  };

  // Forgejo #24: Einen Menschen-Eintrag samt aller Geräte-IDs dieser Person
  // restlos tilgen. Das Tilgen selbst liegt in `person-purge.ts` — siehe dort,
  // warum es seit 1589 eine eigene Datei ist (der Kind-Weg lief daran vorbei).
  const purgeContactEverywhere = (contactId: string) => {
    const me = identity ?? loadIdentity();
    // 1589: Das Tilgen selbst liegt jetzt in `person-purge.ts` — dieselbe Stelle,
    // die auch das Entfernen eines Kindes benutzt. Vorher stand es nur hier, und
    // der Kind-Weg lief daran vorbei: die Kontakt-Zeilen des Kindes blieben
    // liegen und standen weiter in jeder Menschen-Auswahl (Support #122).
    // Hier bleibt, was NUR diese Stelle kann: offene Räume trennen und die
    // React-Stände auffrischen.
    const { deviceIds } = purgePersonLocally(contactId, { meDeviceId: me?.deviceId ?? null });
    for (const id of deviceIds) {
      if (me) manager.disconnect(deriveRoomId(me.deviceId, id));
      setContactStatusMap((prev) => { const next = { ...prev }; delete next[id]; return next; });
    }
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
  };

  // 4317: „An wen senden?" picked a chat (or a contact without one yet).
  const openChatForTarget = (target: SendTarget) => {
    if (target.kind === "chat") {
      const c = target.chat;
      openChat(c.id, {
        id: c.id, name: c.name, avatarUrl: c.avatarUrl, isGroup: c.isGroup, roomId: c.roomId,
        ...(c.identityId ? { identityId: c.identityId, peerId: c.peerId } : {}),
      });
      return;
    }
    handleStartChat({
      id: target.contact.deviceId,
      name: target.contact.displayName,
      avatar: "",
      categories: [],
      type: "individual",
    });
  };

  // ── Menschen-Liste: Klick-Pattern (1021c) ─────────────────────────────────

  const handleMenschenOpenChat = (entry: MenschenEntry) => {
    // 4.6: Mitte-Tap auf einen Floating-Raum-Eintrag führt in den Raum-Kanal,
    // wo die Aktivität war (entry.roomChannelId). Avatar-Tap → Raum-Profil
    // (handleOpenRoomProfile). Without a channel id (no message yet) the
    // middle tap still opens the house chats (channel list), never the
    // overview — that one belongs to the avatar tap.
    if (entry.kind === "room") {
      const spaceId = entry.roomId ?? entry.id;
      setSpaceDeepLink(entry.roomChannelId
        ? { spaceId, tab: "chats", channelId: entry.roomChannelId }
        : { spaceId, tab: "chats" });
      setCurrentScreen("spaces");
      return;
    }
    const persisted = loadPersistedChats().find((c) => c.id === entry.id);
    if (persisted) {
      openChat(entry.id, {
        id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId,
        // 3301 (H4c): a profile's conversation keeps whose it is.
        ...(persisted.identityId ? { identityId: persisted.identityId, peerId: persisted.peerId } : {}),
      });
      return;
    }
    // Eintrag aus Anruf-Log oder Kontakten ohne Chat → wie handleStartChat
    const stored = loadContacts().find((c) => c.deviceId === entry.id);
    const contact: import("@/app/types").Contact = {
      id: entry.id,
      name: stored?.displayName ?? entry.name,
      avatar: entry.avatar,
      categories: entry.categories ?? [],
      type: "individual", // 2943 (K LOW 9): Menschen holds no group entries (1039e)
    };
    handleStartChat(contact);
  };

  // 2943 (K LOW 10): a call asked for together with opening its chat. Until
  // here a 300 ms timer fired the start event and hoped the chat listened by
  // then — a slow mount (lazy chunk, cold device) lost the call silently, and
  // a chat still open on SOMEONE ELSE could catch it. Now the chat says when
  // it listens (`aregoland-chat-call-ready`) and gets the call only if it is
  // the one asked for. Stale after 15 s (e.g. the entry led into a house).
  const pendingChatCallRef = useRef<{ chatId: string; type: "audio" | "video"; until: number } | null>(null);
  const requestChatCall = (chatId: string, type: "audio" | "video", alreadyOpen: boolean) => {
    // 4082: the chat that listens right now decides, not the screen state this
    // render saw — a chat that stays mounted (asked for while already on it,
    // judged from a stale render) never says „ready" again, and the call died
    // after 15 s with „dieser Chat offen, kein Chat meldete sich".
    if (alreadyOpen || listeningChatRef.current === chatId) {
      pendingChatCallRef.current = null;
      window.dispatchEvent(new CustomEvent("aregoland-start-call", { detail: { type } }));
      return;
    }
    const asked = Date.now();
    const pending = { chatId, type, until: asked + 15_000 };
    pendingChatCallRef.current = pending;
    // 3934: a call the chat never took is named in the call trail, not lost silently.
    const check = () => {
      if (pendingChatCallRef.current !== pending) return;
      const screen = currentScreenRef.current;
      const thisChatOpen = screen === "chatConversation" && activeChatDataRef.current?.id === chatId;
      // 4135: the chat asked for still stands and its piece is still coming
      // (elternteil's iPhone, 5 s after a reload for new code: the call died at
      // 15 s with the chat on screen) — the call waits for it, up to 60 s.
      const caught = lastScreenError();
      const crashed = caught !== null && caught.at >= asked && caught.screen === "chatConversation";
      if (thisChatOpen && !crashed && chunkPhase("chatConversation").phase === "loading" && Date.now() - asked < CHAT_CALL_PIECE_WAIT_MS) {
        if (pending.until === asked + 15_000) logCallDiag("Anruf wartet auf den Chat", chunkPhaseText("chatConversation"));
        pending.until = Date.now() + 15_000;
        setTimeout(check, 2_000);
        return;
      }
      pendingChatCallRef.current = null;
      // 3986: where the app stood then — a cold page (grosseltern, 1 s after a
      // reload for new code) left only „not ready", not whether the chat was
      // even on screen, still loading, or answered for another conversation.
      const onChat = screen === "chatConversation"
        ? (thisChatOpen ? "dieser Chat offen" : "anderer Chat offen")
        : `Bildschirm ${screen}`;
      const listening = listeningChatRef.current;
      const mounted = listening === null ? "kein Chat lauscht" : listening === chatId ? "dieser Chat lauscht" : "ein anderer Chat lauscht";
      const ready = lastChatReadyRef.current;
      const heard = ready === null || ready.at < asked ? "kein Chat meldete sich seit dem Anruf"
        : ready.chatId === chatId ? "dieser Chat meldete sich zu spät" : "ein anderer Chat meldete sich";
      const pageAge = Math.round(performance.now() / 1000);
      // 4135: and why the chat stood silent — its piece, or a caught error.
      const why = chunkPhaseText("chatConversation") + (caught && crashed ? `, Bildschirm ${caught.load ? "nicht geladen" : "abgestürzt"}: ${caught.message.slice(0, 60)}` : "");
      const waited = Math.round((Date.now() - asked) / 1000);
      logCallDiag("Anruf nicht gestartet", `Chat meldete sich nicht bereit (${waited} s) — ${onChat}, ${mounted}, ${heard}, ${why}, Seite ${pageAge} s alt`);
    };
    setTimeout(check, 15_500);
  };
  /** 3986: the newest „chat listens" signal, for the trail of a call that was not taken. */
  const lastChatReadyRef = useRef<{ chatId: string | undefined; at: number } | null>(null);
  /** 4082: the chat whose call listener stands right now (ready until gone). */
  const listeningChatRef = useRef<string | null>(null);
  useEffect(() => {
    const onGone = (e: Event) => {
      if (listeningChatRef.current === (e as CustomEvent<{ chatId?: string }>).detail?.chatId) listeningChatRef.current = null;
    };
    const onReady = (e: Event) => {
      lastChatReadyRef.current = { chatId: (e as CustomEvent<{ chatId?: string }>).detail?.chatId, at: Date.now() };
      listeningChatRef.current = (e as CustomEvent<{ chatId?: string }>).detail?.chatId ?? null;
      const pending = pendingChatCallRef.current;
      if (!pending) return;
      // Too late: the call stays dropped; the timer above names it in the trail.
      if (Date.now() > pending.until) return;
      if ((e as CustomEvent<{ chatId?: string }>).detail?.chatId !== pending.chatId) return;
      pendingChatCallRef.current = null;
      window.dispatchEvent(new CustomEvent("aregoland-start-call", { detail: { type: pending.type } }));
    };
    window.addEventListener("aregoland-chat-call-ready", onReady);
    window.addEventListener("aregoland-chat-call-gone", onGone);
    return () => {
      window.removeEventListener("aregoland-chat-call-ready", onReady);
      window.removeEventListener("aregoland-chat-call-gone", onGone);
    };
  }, []);

  const handleMenschenStartCall = (entry: MenschenEntry, type: "audio" | "video") => {
    const alreadyOpen = currentScreen === "chatConversation" && activeChatData?.id === entry.id;
    handleMenschenOpenChat(entry);
    requestChatCall(entry.id, type, alreadyOpen);
  };

  // 4.6: Avatar-Tap auf einen Floating-Raum-Eintrag öffnet das Raum-Profil
  // (Übersicht) über den SpacesScreen-DeepLink.
  const handleOpenRoomProfile = useCallback((spaceId: string) => {
    setSpaceDeepLink({ spaceId, tab: "overview" });
    setCurrentScreen("spaces");
  }, []);

  // 1188: Avatar-Tap auf einen Gruppen-Eintrag öffnet das Gruppen-Profil.
  const handleOpenGroupProfile = useCallback((groupId: string, from?: "kreis") => {
    setGroupProfileData({ groupId, from });
    setCurrentScreen("groupProfile");
  }, []);

  // 1201: Avatar-Tap auf eine Person aus MenschenScreen — öffnet
  // ContactDetailModal auf App-Level (statt direkt den Chat). Der Contact
  // wird aus Stored-Contact (falls vorhanden) oder dem Entry gebaut.
  const handleOpenContactDetailFromEntry = useCallback((entry: MenschenEntry) => {
    const stored = loadContacts().find((c) => c.deviceId === entry.id);
    const contact: import("@/app/types").Contact = {
      id: entry.id,
      name: stored?.displayName ?? entry.name,
      avatar: entry.avatar,
      categories: entry.categories ?? [],
      type: "individual",
      // 63b: eigene lokale Notizen (Telefon/E-Mail/Adresse/Geburtstag/Notiz/Spitzname) mitladen.
      ...(getContactNote(entry.id) ?? {}),
    };
    setContactDetail(contact);
  }, []);

  // 343a: Tap auf einen Kontakt-Anfrage-Eintrag öffnet den Antwort-Dialog.
  const handleOpenContactRequest = useCallback((entry: MenschenEntry) => {
    const req = getContactRequest(entry.requestId ?? entry.id);
    if (req) setContactRequestDetail(req);
    // Gone meanwhile (settled, answered elsewhere): draw the list anew, never a dead row.
    else setContactsVersion((v) => v + 1);
  }, []);

  // 343a: Empfänger nimmt eine Kontakt-Anfrage an → beidseitige Verbindung wie
  // nach einem QR-Scan. Wir speichern den Absender lokal als gegenseitigen
  // Kontakt, legen den Chat an, verbinden den Pair-Room und schicken per
  // Sym-Pairing (4.17) die eigene Identität zurück, damit auch dessen Liste die
  // Verbindung bekommt.
  // 3328k: `quiet` — answered from the request's notice: the sheet is not open,
  // so its result line is not set (it would stand in the next sheet opened).
  // 3347l: `true` = the contact is stored and the request done; `false` = it
  // is not (the request stays and can be answered again).
  const handleAcceptContactRequest = useCallback(async (req: IncomingContactRequest, opts: { quiet?: boolean } = {}): Promise<boolean> => {
    // 3301 (H4d): a request to a profile is accepted AS that profile — its
    // contact, its conversation, its pairing back. Nothing of the page moves.
    if (req.identityId) {
      const keys = readIdentityKeys(req.identityId);
      const asProfile = keys ? ownIdentityForDevice(keys.deviceId) : null;
      if (!asProfile) return false;
      const storedP = saveIdentityContact({
        identityId: req.identityId,
        deviceId: req.deviceId,
        displayName: req.displayName,
        publicKeyJwk: req.publicKeyJwk,
        addedAt: new Date().toISOString(),
        ...(req.alId ? { alId: req.alId } : {}),
        ...(await provenAccountAnchor(req)),
      }, [asProfile.deviceId]);
      if (!storedP) return false;
      void learnPairedSignalBundle(req);
      const ridP = deriveRoomId(asProfile.deviceId, req.deviceId);
      const rowP = identityChatRowFor(ridP, req.displayName);
      if (rowP && !loadPersistedChats().some((c) => c.id === rowP.id)) {
        savePersistedChat({ ...rowP, time: clockStamp(), sortKey: Date.now() });
      }
      manager.connect(ridP);
      removeContactRequest(req.deviceId, req.identityId);
      setContactsVersion((v) => v + 1);
      setChatListVersion((v) => v + 1);
      const acceptedNameP = resolveContactRequestName(req);
      const okP = await sendSymPairing(asProfile, req.deviceId, req.publicKeyJwk, true, req.fromHouse === true);
      if (opts.quiet) return true;
      setContactRequestResult(okP
        ? i18n.t('contactRequest.acceptedToast', { name: acceptedNameP })
        : i18n.t('contactRequest.acceptedOfflineToast', { name: acceptedNameP }));
      return true;
    }
    const stored = saveContact({
      deviceId: req.deviceId,
      displayName: req.displayName,
      publicKeyJwk: req.publicKeyJwk,
      addedAt: new Date().toISOString(),
      // 6958: without a name the contact is called by the AL-ID the request brought.
      ...(req.alId ? { alId: req.alId } : {}),
      // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
      // 1559: nur den BEWIESENEN. Die Anfrage hat den Anker ungeprüft
      // aufgehoben; gebunden wird er erst hier, also wird er auch erst hier
      // gegen die Kennung des Anfragenden nachgerechnet.
      ...(await provenAccountAnchor(req)),
    });
    if (!stored) return false;
    updateContactStatus(req.deviceId, 'mutual');
    // 454k: beim Annehmen die geprüfte Signal-Linie aus dem mit der Anfrage
    // aufgehobenen Bundle aufbauen (gegen die Arego-ID geprüft, rein lokal). Das
    // anschließende Sym-Pairing zurück trägt unser eigenes Bundle — beide Seiten
    // haben danach die geprüfte Linie, der schwache ECDH-Pfad wird nie gebraucht.
    void learnPairedSignalBundle(req);

    const me = identity ?? loadIdentity();
    const rid = me ? deriveRoomId(me.deviceId, req.deviceId) : null;
    if (rid) {
      const existing = loadPersistedChats().find((c) => c.id === req.deviceId);
      if (!existing) {
        savePersistedChat({
          id: req.deviceId, name: req.displayName, avatarUrl: '',
          isGroup: false, lastMessage: '', roomId: rid,
          time: clockStamp(),
          sortKey: Date.now(), unreadCount: 0,
        });
      }
      manager.connect(rid);
    }

    removeContactRequest(req.deviceId);
    // Das Blatt bleibt OFFEN, bis das Sym-Pairing draußen ist — erst dann steht
    // fest, was zu sagen ist (Antwort ist raus / geht später raus). Vorher
    // schloss es sofort, und ein Toast trug die Auskunft davon (0.1.56).
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);

    // Sym-Pairing zurück an den Anfragenden — best-effort, der lokale Kontakt
    // steht bereits. Schlägt der Versand fehl, bleibt der Empfänger verbunden.
    // 363z: Im Toast den echten Namen zeigen, nie die nackte Aregoland-ID.
    // Namenlose/weggeworfene Absender tragen die ID als displayName — dann
    // greift die lokale Namens-Auflösung (Kontakt/Profil/Chat).
    const acceptedName = resolveContactRequestName(req);
    // 366x: Der Anfragende-Pubkey liegt in der angenommenen Anfrage — damit
    // sealt das Sym-Pairing unseren eigenen Namen für ihn (Server nur Ciphertext).
    const ok = await sendSymPairing(me, req.deviceId, req.publicKeyJwk, true, req.fromHouse === true);
    if (opts.quiet) return true;
    setContactRequestResult(ok
      ? i18n.t('contactRequest.acceptedToast', { name: acceptedName })
      : i18n.t('contactRequest.acceptedOfflineToast', { name: acceptedName }));
    return true;
  }, [identity, manager, updateContactStatus]);

  // 343a: Ablehnen → Anfrage rein lokal verwerfen.
  const handleRejectContactRequest = useCallback((req: IncomingContactRequest) => {
    removeContactRequest(req.deviceId, req.identityId);
    // 1377f: die Ablehnung merken — die App des Absenders schickt eine
    // unbeantwortete Anfrage einmal am Tag wieder (sie erfährt nicht, dass sie
    // abgelehnt wurde), und dieses Gerät übergeht sie dann still.
    // 3301 (H4d): a profile's decline is the profile's (its entry id).
    markContactRequestDeclined(contactRequestEntryId(req), Date.now(), provenAccountKey(req));
    setContactRequestDetail(null);
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
  }, []);

  // 343a: Blockieren → Absender in die Blocklist (4.12), Anfrage verwerfen.
  const handleBlockContactRequest = useCallback((req: IncomingContactRequest) => {
    // The request is dropped below — its name and AL-ID stay with the block,
    // so „Blockierte Nutzer" can still say who it was.
    blockContact(req.deviceId, { displayName: req.displayName, alId: req.alId });
    removeContactRequest(req.deviceId, req.identityId);
    setContactRequestDetail(null);
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
  }, []);

  // 3328k: „Annehmen"/„Ablehnen" from a request's toast or system notification
  // (contact-request-notice.ts). After Annehmen no toast — the standing system
  // notification turns into „<Name> ist jetzt dein Kontakt"; after Ablehnen
  // it just goes away.
  // 3005x: a button pressed while a lock stands (notification shade of a locked
  // phone) does not answer — the request opens behind the lock and the owner
  // decides after unlocking. The notification stays standing. Read from a ref
  // set at `lockOverlayCoversScreen` (the full lock set, further down).
  // 7091: a request of a person who is a contact by now goes by itself.
  useEffect(() => installRequestSettling(), []);
  const answerLockedRef = useRef(false);
  useEffect(() => {
    const removeBridge = installContactRequestAnswerBridge();
    const onAnswer = (e: Event) => {
      const detail = (e as CustomEvent<ContactRequestAnswerDetail>).detail;
      if (!detail) return;
      const req = getContactRequest(detail.requestId);
      if (!req) { void closeContactRequestNotice(detail.requestId); return; }
      if (answerLockedRef.current) { setContactRequestDetail(req); return; }
      if (detail.answer === 'reject') {
        handleRejectContactRequest(req);
        void closeContactRequestNotice(detail.requestId);
        return;
      }
      const name = resolveContactRequestName(req);
      const chatTarget = req.identityId ? { screen: 'messages' as const } : targetForChat(req.deviceId);
      // 3347l: the notification says „ist jetzt dein Kontakt" only once the
      // contact IS stored; a failed accept opens the request instead, so the
      // person sees it still waits (the quiet answer has no other line).
      void handleAcceptContactRequest(req, { quiet: true }).then((accepted) => {
        if (accepted) void replaceContactRequestNoticeAccepted(detail.requestId, name, chatTarget);
        else setContactRequestDetail(req);
      }, () => setContactRequestDetail(req));
    };
    window.addEventListener(CONTACT_REQUEST_ANSWER_EVENT, onAnswer);
    return () => {
      removeBridge();
      window.removeEventListener(CONTACT_REQUEST_ANSWER_EVENT, onAnswer);
    };
  }, [handleAcceptContactRequest, handleRejectContactRequest]);

  // 343b: Tap auf einen Empfehlungs-Eintrag öffnet den Empfehlungs-Dialog.
  const handleOpenContactShare = useCallback((entry: MenschenEntry) => {
    const share = getContactShare(entry.shareId ?? entry.id);
    if (share) setContactShareDetail(share);
  }, []);

  // 343b: „Anfragen" aus einer Empfehlung → startet selbst eine Kontakt-Anfrage
  // (343a) an die empfohlene Person. Keine automatische Verbindung — die
  // empfohlene Person entscheidet ihrerseits Ja/Nein/Blockieren. Empfehlung wird
  // danach aus der Liste entfernt.
  const handleRequestContactShare = useCallback(async (share: IncomingContactShare) => {
    const me = identity ?? loadIdentity();
    // 1377f: Den Schlüssel der empfohlenen Person aus der Empfehlung lernen —
    // ohne ihn lässt sich die Anfrage nicht versiegeln, und die Momentaufnahme
    // gibt ihn ohne Grund (gemeinsames Haus, …) nicht mehr her. Gegen die
    // Kennung nachgerechnet wird er dabei noch einmal (`learnIdentityKeyFromPresence`).
    if (share.recommendedPublicKeyJwk) {
      await learnIdentityKeyFromPresence(share.recommendedDeviceId, share.recommendedPublicKeyJwk);
    }
    const hatSchluessel = !!getLearnedIdentityKey(share.recommendedDeviceId);
    const sent = await sendContactRequest(me, share.recommendedDeviceId, { displayName: share.recommendedDisplayName || share.recommendedAlId || undefined });
    // 6660w: refused at the switch — said openly, and the recommendation stays
    // in the list for another time.
    if (sent.reason === "requests_disabled") {
      setContactShareResult({ refused: true, text: requestRefusalText(share.recommendedDeviceId, share.recommendedDisplayName, false) });
      return;
    }
    removeContactShare(share.recommendedDeviceId);
    // Das Blatt bleibt stehen und trägt die Bestätigung (0.1.56) — die Anfrage
    // liegt beim anderen, hier ist davon nichts zu sehen.
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
    // 1377f: Eine ältere Empfehlung trägt keinen Schlüssel. Dann wartet die
    // Anfrage, bis doch ein Grund auftaucht (etwa ein gemeinsames Haus) —
    // und das wird hier gesagt, statt „gesendet" zu melden (P14, P16).
    setContactShareResult({ text: hatSchluessel
      ? i18n.t('contactRequest.sentToast')
      : i18n.t('contactShare.noKeyToast', {
        from: resolvePeerLabel(share.fromDeviceId, share.fromDisplayName),
        name: resolveContactRequestName({ deviceId: share.recommendedDeviceId, displayName: share.recommendedDisplayName, alId: share.recommendedAlId }),
      }) });
  }, [identity]);

  // 343b: „Verwerfen" → Empfehlung rein lokal verwerfen.
  const handleDismissContactShare = useCallback((share: IncomingContactShare) => {
    removeContactShare(share.recommendedDeviceId);
    setContactShareDetail(null);
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
  }, []);

  // 864: Tap auf einen Freigabe-Eintrag öffnet den Annehmen/Ablehnen-Dialog auf
  // die älteste offene Freigabe dieses Absenders.
  const handleOpenPendingShare = useCallback((entry: MenschenEntry) => {
    const mine = pendingSharesFromPerson(entry.id);
    if (mine.length) setPendingShareDetail(mine[0]);
  }, []);

  // 864: nach Annehmen/Ablehnen die nächste offene Freigabe desselben Absenders
  // nachschieben (sonst Dialog schließen) — mehrere Freigaben ohne Umweg abarbeiten.
  const advancePendingShare = useCallback((fromDeviceId: string) => {
    setPendingShareDetail(pendingSharesFromPerson(fromDeviceId)[0] ?? null);
  }, []);

  // 864: „Annehmen" → das Geteilte wird lokal übernommen (Feature-Apply) und
  // erscheint jetzt in seinem Modul.
  // 5156: a share whose store lives in the cards module (a calendar invitation)
  // could not be taken while that module was still loading after the start —
  // the tap was swallowed and the dialog stood inert. Now the tap waits for it
  // (the button spins) and takes it then; what still fails says so, and the
  // question stays for a second tap.
  const handleAcceptPendingShare = useCallback(async (share: PendingShare) => {
    let result = acceptPendingShareResult(share.id);
    if (result === 'not-ready') {
      await whenCards();
      result = acceptPendingShareResult(share.id);
    }
    if (result !== 'accepted' && result !== 'gone') {
      showAppToast({ text: i18n.t('common.notChecked.failed'), type: 'danger' });
      return;
    }
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
    // Kein Erfolgs-Toast: das Geteilte steht ab jetzt in seinem Modul, und der
    // Eintrag ist aus der Freigabe-Liste weg — dieselbe Linie wie bei der
    // Beitrittsanfrage, deren Aktions-Toast auch keine Quittung nachschiebt
    // (`0 App Module.md` 0.1.20/0.1.56).
    advancePendingShare(share.fromDeviceId);
  }, [advancePendingShare]);

  // 5156: the open dialog follows the stored question — a re-sent invitation
  // brings its full title, and one taken elsewhere (another own device) moves
  // on to the next of that sender or closes, instead of a stale snapshot.
  useEffect(() => {
    const onChanged = () => setPendingShareDetail((cur) => (
      cur ? (getPendingShare(cur.id) ?? pendingSharesFromPerson(cur.fromDeviceId)[0] ?? null) : cur
    ));
    window.addEventListener(PENDING_SHARES_EVENT, onChanged);
    return () => window.removeEventListener(PENDING_SHARES_EVENT, onChanged);
  }, []);

  // 864: „Ablehnen" → still verwerfen (kommt nicht wieder).
  // 6912k: right after the start the calendar's store is still loading, as for „Annehmen".
  const handleDeclinePendingShare = useCallback(async (share: PendingShare) => {
    if (!declinePendingShare(share.id)) {
      await whenCards();
      declinePendingShare(share.id);
    }
    setContactsVersion((v) => v + 1);
    setChatListVersion((v) => v + 1);
    advancePendingShare(share.fromDeviceId);
  }, [advancePendingShare]);

  // 864: die Einblendung einer neuen Freigabe (sie wartet einen Moment, 4477aeb) — Toast mit
  // Annehmen/Ablehnen (überlebt Verdrängung, weil Aktions-Toast).
  // Annehmen/Ablehnen greifen per share.id auf den aktuellen Stand zu.
  useEffect(() => {
    const onAdded = (e: Event) => {
      const share = (e as CustomEvent<PendingShare>).detail;
      if (!share) return;
      const text = pendingShareText(share, (k, v) => i18n.t(k, v ?? {}));
      // Bewusst ohne `onClick`: die zwei Knöpfe reichen, den vollen Dialog
      // erreicht man über den Menschen-Eintrag. (Der frühere Grund — der
      // Toast-Rahmen fing als Knopf das Enter/Space der inneren Knöpfe ab — ist
      // im Baustein behoben, `0 App Module.md` 0.1.20.)
      showAppToast({
        text,
        type: 'info',
        actions: [
          { label: i18n.t('common.accept'), onAction: () => handleAcceptPendingShare(share) },
          { label: i18n.t('common.reject'), onAction: () => handleDeclinePendingShare(share) },
        ],
      });
    };
    window.addEventListener(PENDING_SHARE_ADDED_EVENT, onAdded as EventListener);
    return () => window.removeEventListener(PENDING_SHARE_ADDED_EVENT, onAdded as EventListener);
  }, [handleAcceptPendingShare, handleDeclinePendingShare]);

  // 864: Kommt das Objekt über den Geräte-Sync von einem anderen eigenen Gerät
  // (dort schon angenommen), räumt reconcile die dann gegenstandslose Abfrage weg.
  useEffect(() => {
    const run = () => reconcilePendingShares();
    run();
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
  }, []);

  // 1188: Ein Gruppen-Event an die gegebenen Empfänger schicken. Hier steht nur
  // noch die LEITUNG — Rooms verbinden, senden, wecken, vormerken. WAS mit
  // jedem Empfänger passiert, sagt die Zeile `group-timeline`.
  const dispatchGroupEvent = useCallback(async (
    me: NonNullable<ReturnType<typeof loadIdentity>>,
    evt: import("@/app/lib/p2p-manager").P2PGroupEvent,
    recipients: Array<{ deviceId: string; roomId: string }>,
  ): Promise<boolean> => {
    // 1758m: DURCH DIE ZUSTELL-TÜR, alle Spalten. Bis hierher fächerte der
    // Lebenslauf live auf (`openDirectFanout`) und rechnete daneben ab
    // (`settleGroupFanout`) — die Haltbarkeits-Zeile beschrieb nur, was hier
    // geschah, und ein Umbau der Abrechnung hätte sie still zur Lüge gemacht.
    // Jetzt führt die Tür sie aus: vormerken vor dem ersten Senden (für jeden
    // Empfänger; `addGroupEventPending` räumt dabei überholte Einträge desselben
    // Raums), räumen je Ziel — die Empfangs-Quittung, wo das Mitglied
    // quittiert, sonst der Sende-Erfolg —, wecken, wen die Leitung nicht nahm.
    //
    // DIE 1484-REIHENFOLGE BLEIBT: dieser Mantel läuft HINTER dem ersten `await`
    // des Versands (`refreshOwnFounderProof` in `deliverGroupEvent`), also hinter
    // dem synchron durchlaufenden `removeGroupForMe` — das Vormerken im ersten
    // Durchgang der Tür räumt `leaveGroup` darum nicht gleich wieder mit. Wer
    // den Versand „sauberer" abwarten lässt, dreht genau das um; der Grund steht
    // in `group-teardown.ts`.
    const out = await deliver("group-timeline", {
      fromDeviceId: me.deviceId,
      anchors: recipients.map((r) => r.deviceId),
    }, {
      acknowledges: (t) => manager.peerSupportsGroupTimelineAck(t.roomId),
      ensure: (t) => manager.connect(t.roomId),
      park: (t, ack) => addGroupEventPending(t.roomId, t.deviceId, evt, ack),
      unpark: (t) => { removeGroupEventPending(t.roomId, groupEventKey(evt)); },
      send: async (t, ack) => {
        const r = await manager.sendGroupEvent({
          evt: ack ? { ...evt, _ob: ack } : evt,
          perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }],
        });
        return r[0]?.delivered === true;
      },
      // 7434: only the new group itself is news; a new name, a member more or
      // less and „catch me up" bring the device up to date without a notice.
      wake: (t, how) => sendDeliveryWake(waker(me), t, evt.action !== 'group_announce' && how.via === 'wakeup' ? { ...how, kind: 'revoke' } : how),
    });
    return groupFanoutServed(recipients, out);
  }, [manager]);

  // 1188: Gruppen-Lifecycle-Events an alle aktuellen Mitglieder verschicken.
  // Vorher waren alle Events außer der Einladung best-effort und für nicht
  // erreichte Mitglieder still verloren.
  //
  // ⚠️ Diese Hülle ist bewusst NICHT `async` (1484). Sie darf nichts tun, was
  // den Weg in `fanoutToMembers` hinein unterbricht: dort werden die Empfänger
  // synchron festgehalten, bevor `removeGroupForMe` die Mitglieder-Liste
  // abräumt. Ein `await` an dieser Stelle nähme dem Riegel die Wirkung.
  // Begründung und Messung: `group-fanout.ts`.
  const sendGroupEventToMembers = useCallback((groupId: string, partial: GroupEventPartial): Promise<void> => {
    // 3301 (H5c): as the own identity the group knows (a profile's group as the profile).
    const me = kreisIdentity(groupId);
    if (!me) return Promise.resolve();
    return fanoutToMembers({ deviceId: me.deviceId, displayName: ownShareableNameAs(me.deviceId) }, groupId, partial, (evt, recipients) => dispatchGroupEvent(me, evt, recipients));
  }, [dispatchGroupEvent]);

  // 5192: a group just taken in on this device asks its members for what it
  // already holds (`group-catch-up.ts`) — one `catch_up` event through the
  // same door as every group event (parked per member, resent until receipt).
  useEffect(() => {
    const onAsk = (e: Event) => {
      const groupId = (e as CustomEvent<{ groupId?: string }>).detail?.groupId;
      if (groupId) void sendGroupEventToMembers(groupId, { action: 'catch_up' });
    };
    window.addEventListener(GROUP_CATCH_UP_ASK_EVENT, onAsk);
    return () => window.removeEventListener(GROUP_CATCH_UP_ASK_EVENT, onAsk);
  }, [sendGroupEventToMembers]);

  // The owner changed the group's name or picture — in the group profile or in
  // „Gruppe verwalten" (2950s). The chat row follows, the members get
  // `meta_updated`; an empty avatar is the removal (`group-avatar.ts`).
  const publishGroupMeta = useCallback((meta: GroupMeta) => {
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
  }, [sendGroupEventToMembers]);

  // 541a: Beim Anlegen einer Gruppe den Mitgliedern eine Einladung zustellen
  // (P2P, eiserne Regel — nichts liegt auf dem Server). Die Einladung trägt die
  // vollständige Gruppen-Meta + Mitgliederliste, sodass der Empfänger seinen
  // lokalen Gruppen-Spiegel sofort bootstrappen kann (ohne erste Nachricht).
  // Offline gewesene Mitglieder bekommen sie über die Pending-Outbox beim
  // nächsten gemeinsamen Online-Fenster nachgereicht; ein inhaltsfreier Weck-Ruf
  // bringt sie online.
  // `movedFrom` (1414): dieselbe Einladung, nur trägt sie zusätzlich die alte
  // Kennung — dann ist es ein UMZUG und der Empfänger zieht seinen eigenen
  // Bestand nach, statt einen zweiten Kreis danebenzustellen.
  //
  // Der Rückgabewert (1414s) ist die ehrliche Auskunft, ob die Einladung
  // wirklich bei jedem gelandet ist — live oder in seiner Outbox. Ohne
  // Identität ist sie es nicht; ohne Empfänger gibt es niemanden, dem sie
  // fehlen könnte, und dann ist nichts zu tun ein voller Erfolg.
  const announceNewGroup = useCallback(async (groupId: string, movedFrom?: string): Promise<boolean> => {
    // 3301 (H5c): announced as the identity the group knows (a move is the page's only).
    const me = kreisIdentity(groupId);
    if (!me) return false;
    await refreshOwnFounderProof(groupId); // 1380, wie oben: Nachweis deckt die gesendete Liste
    const members = loadGroupMembers(groupId);
    const recipients = buildGroupRecipients(me.deviceId, members);
    if (recipients.length === 0) return true;
    // Die Gründerin der ALTEN Gruppe ist im Mitglieder-Eintrag der neuen
    // dieselbe (die Liste zieht ja mit) — über sie läuft der Beleg.
    const bewilligung = movedFrom
      ? await buildGroupMoveProof({
          movedFrom, newGroupId: groupId, announcer: me.deviceId,
          ownerDeviceId: members.find((m) => m.role === 'owner')?.deviceId ?? "",
        })
      : undefined;
    const evt: import("@/app/lib/p2p-manager").P2PGroupEvent = {
      _t: 'group_event',
      groupId,
      action: 'group_announce',
      ...(movedFrom ? { movedFrom } : {}),
      // 1414ay: Die BERECHTIGUNG für genau diesen Umzug — Konto-Unterschrift
      // über (neue Kennung, alte Kennung, ICH als Ankündiger) plus der Beleg
      // fürs Gründer-Gerät. Immer beilegen, auch wenn ich selbst der
      // Gründer-Eintrag bin: ein Weg statt zwei, und zwei laufen auseinander.
      ...(bewilligung ? { movedFromProof: bewilligung } : {}),
      groupMeta: groupWireMeta(groupId),
      members: members.map((m) => ({
        deviceId: m.deviceId,
        displayName: m.displayName,
        avatar: m.avatar,
        role: m.role,
      })),
      senderDeviceId: me.deviceId,
      senderName: ownShareableNameAs(me.deviceId),
      ts: new Date().toISOString(),
    };
    // 1950: Das Ergebnis wird FESTGEHALTEN, nicht nur zurückgegeben. Der
    // Rückgabewert gibt es seit 1414s, aber die Oberfläche warf ihn weg — der
    // Einladende erfuhr danach gar nichts, weder ein Ja noch ein Nein
    // (**P16**). Was daraus „zugestellt / noch unterwegs / nicht angekommen"
    // wird und wo die P9-Grenzen liegen, steht in `group-invite-status.ts`.
    // 3005e: `senderName` per recipient (the member list above is gated as a
    // whole at its write door, `withOwnNameGated`).
    const versorgt = await dispatchNameGated(evt, recipients, (e, to) => dispatchGroupEvent(me, e, to));
    noteGroupInviteResult(groupId, versorgt);
    return versorgt;
  }, [dispatchGroupEvent]);

  // 1414: Der Gruppen-Umzug beim Start — Bestandsgruppen, in denen ich die
  // Gründerin bin, bekommen eine an mein Konto gebundene Kennung. Der Umzug
  // selbst ist rein lokal (`group-move.ts`); hier steht nur, was danach über die
  // Leitung geht, und das sind zwei Dinge in dieser Reihenfolge:
  //
  //  1. **Die Einladung in die neue Gruppe**, mit `movedFrom`. Eine aktuelle
  //     Fassung zieht daraufhin ihren eigenen Bestand nach und räumt die alte
  //     Karte ganz weg.
  //  2. **Die alte Gruppe wird umbenannt** („… (umgezogen)"). Das ist der
  //     einzige Weg, der eine App-Fassung erreicht, die von `movedFrom` nichts
  //     weiß: sie nimmt die Einladung oben an und lässt ihre alte Karte
  //     danebenstehen. Ohne die Umbenennung stünden dort zwei gleich heißende
  //     Gruppen und niemand könnte sagen, welche noch lebt (**P14**: ein „geht
  //     nicht" ohne Grund ist keine Antwort — und ein „woanders weiter" ohne
  //     Grund genauso wenig).
  //
  // **Die Reihenfolge ist Absicht und war einmal andersherum** (Befund des
  // Testers, 1414e). Ging die Umbenennung zuerst, benannte das Mitglied seine
  // alte Karte um — und der gleich darauf folgende Umzug schob GENAU DIESE Karte
  // auf die neue Kennung. Danach stand nur noch eine Gruppe da, nämlich die
  // lebende, und die trug den Zusatz, der sagen sollte „hier nicht mehr". So
  // herum läuft die Umbenennung bei einer aktuellen Fassung ins Leere: ihr
  // Spiegel der alten Gruppe ist dann schon weg, der Absender dort nicht mehr
  // privilegiert, und `meta_updated` fällt durch — genau richtig, sonst legte es
  // die alte Karte wieder an.
  //
  // Der Karten-Name hängt zusätzlich nicht mehr an dem, was der Umzug mitbringt,
  // sondern an der Meta (`use-p2p-handlers`, `group_announce`) — die Reihenfolge
  // hier ist damit nicht mehr die einzige Sicherung, sondern die, die den
  // Zusatz gar nicht erst aufblitzen lässt.
  //
  // Beide gehen über dieselbe Zustell-Kette wie jedes Gruppen-Ereignis: wer
  // gerade offline ist, bekommt sie aus der Outbox nachgereicht, und zwar in
  // derselben Reihenfolge (`flushGroupEvents` spielt die Queue der Reihe nach
  // ab, und ein Ereignis auf eine ANDERE Gruppen-Kennung überholt nichts —
  // `isSuperseded` steigt bei ungleicher `groupId` sofort aus). Der Umzug holt
  // das Mitglied also nach — es bleibt nicht in der alten Gruppe zurück,
  // während ich in der neuen schreibe.
  //
  // Empfänger sind die Mitglieder der NEUEN Gruppe: die Liste ist dieselbe (sie
  // ist mit umgezogen), und die alte gibt es lokal nicht mehr.
  //
  // **ANGEKÜNDIGT WIRD AUS DEM BUCH, nicht aus dem Rückgabewert des Umzugs**
  // (Befund des Testers, 1414s). Der Rückgabewert kennt nur, was DIESER Lauf
  // bewegt hat — die Einladung wäre damit ein Einmal-Schuss gewesen: stirbt die
  // App zwischen dem lokalen Umzug und dem Ablegen in der Outbox, oder lehnt der
  // volle Speicher das Ablegen ab, erfuhr davon nie ein Mitglied, und kein
  // späterer Start nahm es wieder auf (der Umzug stand ja abgehakt im Buch).
  // Danach schriebe ich in der neuen Gruppe, während alle anderen in der alten
  // sitzen — genau der gespaltene Zustand, den es nicht geben darf (**P5**).
  //
  // Jetzt hängt der Haken an der Zustellung: `markGroupMoveAnnounced` fällt erst,
  // wenn die Einladung UND die Umbenennung bei jedem Empfänger liegen (live oder
  // in seiner Outbox). Solange nicht, steht der Umzug beim nächsten Start wieder
  // in der Liste und wird erneut versucht (**P16**). Ein zweites Ankündigen ist
  // beim Empfänger folgenlos: dieselbe Einladung auf dieselbe Kennung, und der
  // Umzug selbst findet unter der alten Kennung längst nichts mehr.
  //
  // Die Umbenennung hält den Rest weiterhin nicht auf — aber sie darf auch nicht
  // still verschwinden: sie ist das, was eine ALTE App-Fassung überhaupt erfährt.
  // Sie stolpern zu lassen kostet darum den Haken, nicht die Einladung; beim
  // nächsten Start läuft beides noch einmal. Umgekehrt geht sie gar nicht erst
  // raus, wenn die EINLADUNG nicht durchkam: eine umbenannte alte Gruppe ohne
  // die neue daneben sagt „woanders weiter" und lässt offen, wohin — genau das
  // „geht nicht ohne Grund", das **P14** verbietet.
  const groupMovesRunning = useRef(false);
  const runGroupMoves = useCallback(async () => {
    const me = identity ?? loadIdentity();
    if (!me || groupMovesRunning.current) return;
    groupMovesRunning.current = true;
    // 6008 silent-ok: background run at start, no person waits; a failed move is retried at the next start
    try {
      await migrateGroupsToBoundIds(me.deviceId);
      for (const move of pendingGroupMoveAnnouncements(me.deviceId)) {
        // Ein Umzug, dessen Versand wirft, darf die übrigen nicht mitreißen —
        // er bleibt schlicht unangekündigt und ist beim nächsten Start dran.
        try {
          const members = loadGroupMembers(move.to);
          const recipients = buildGroupRecipients(me.deviceId, members);
          let angekuendigt = await announceNewGroup(move.to, move.from);
          if (angekuendigt && recipients.length > 0 && move.name) {
            // 3005e: `senderName` per recipient, as every group event.
            angekuendigt = await dispatchNameGated({
              _t: 'group_event',
              groupId: move.from,
              action: 'meta_updated',
              groupMeta: { name: `${move.name}${i18n.t("kreis.movedAwaySuffix")}` },
              senderDeviceId: me.deviceId,
              senderName: ownShareableName(),
              ts: new Date().toISOString(),
            }, recipients, (e, to) => dispatchGroupEvent(me, e, to));
          }
          if (angekuendigt) markGroupMoveAnnounced(move.from);
        } catch { /* nicht angekündigt — der nächste Start versucht es erneut */ }
      }
    } finally {
      groupMovesRunning.current = false;
    }
  }, [identity, dispatchGroupEvent, announceNewGroup]);

  // 1950: Jede Gruppe, deren Einladung beim letzten Versuch nicht vollständig
  // hinausging, noch einmal ankündigen. Nur `lost` — was in der Outbox wartet,
  // holt der Flush.
  //
  // 2038: `stopped` gehört NICHT dazu. Dort ist das Versuchen vorbei — eine
  // Sendung wartet nicht endlos (`delivery-pipeline.ts`), und ein erneutes
  // Ankündigen stempelte dem Eintrag eine frische Frist auf (`addGroupEventPending`
  // ersetzt ihn). Die Frist liefe damit nie ab, und die Zeile im Kreis, die den
  // Zustand benennt, wäre wieder für nichts da (**P16**). Was der Mensch tun
  // kann, sagt der Satz.
  const retryLostGroupInvites = useCallback(async () => {
    for (const chat of loadPersistedChats()) {
      if (!chat.isGroup) continue;
      if (groupInviteStatus(chat.id) !== "lost") continue;
      try { await announceNewGroup(chat.id); } catch { /* der nächste Start ist wieder dran */ }
    }
  }, [announceNewGroup]);

  // 2038 (Support #130): DERSELBE WEG, ABER WEIL EIN MENSCH DRÜCKT.
  //
  // Der Knopf „Erneut senden" an der Zeile im Kreis (Card 0.1.68, „The way out,
  // and where its button stands"). Er schickt DIESELBE Gruppe noch einmal
  // vollständig an (`group_announce`) — nicht `member_added`: das wird beim
  // Empfänger, der die Gruppe nicht kennt, abgewiesen (gemessen, 2038n). Nichts
  // entsteht neu, der Chat und alles an der Gruppe bleiben.
  //
  // DIE FRISCHE FRIST IST HIER RICHTIG und im automatischen Nachlauf falsch —
  // der ganze Unterschied ist, dass jemand gedrückt hat. `addGroupEventPending`
  // ersetzt den wartenden Eintrag samt Stempel; liefe das von allein, könnte die
  // Frist nie ablaufen und `stopped` gäbe es nicht mehr (**P16**). Darum bleibt
  // `retryLostGroupInvites` oben bei `lost` und rührt `stopped` nicht an.
  //
  // WAS DER RÜCKGABEWERT SAGT: ob wirklich gesendet wurde. `announceNewGroup`
  // liefert, ob jeder versorgt ist; steht der Zustand danach NICHT mehr auf
  // `stopped`, ist die Sendung durch die Tür. Beides zusammen deckt auch die
  // beiden stillen Ausgänge ab — ohne Identität geht gar nichts hinaus, und eine
  // Gruppe ohne andere Mitglieder hat niemanden, dem etwas fehlen könnte. `false`
  // heißt: es ist NICHTS passiert, und die Zeile sagt das (**P14**). Ein
  // Speicher, der das Vormerken abgelehnt hat, steht danach auf `lost` und
  // erklärt sich dort selbst — darum zählt der hier nicht als Fehlschlag.
  const retryGroupInvite = useCallback(async (groupId: string): Promise<boolean> => {
    try {
      const versorgt = await announceNewGroup(groupId);
      return versorgt || groupInviteStatus(groupId) !== "stopped";
    } catch {
      return false;
    }
  }, [announceNewGroup]);

  // Gemeinsamer Nach-dem-Anlegen-Pfad für beide Gruppen-Einstiege (Menschen +
  // Kreis): Mitglieder P2P einladen, dann direkt in den Gruppen-Chat.
  const handleGroupCreated = (groupId: string) => {
    // 1950: In dem Augenblick, in dem der Mensch die Frage stellt, bekommt er
    // die Antwort — eine von dreien, und keine davon sagt etwas über die
    // Eingeladenen (**P9**). „Noch unterwegs" ist dabei kein Fehler, sondern
    // die Wahrheit, solange jemand offline ist. Was danach noch offen bleibt,
    // steht weiter im Kreis über den Gruppen, bis es durch ist (**P14**) —
    // auch bei zugeklappter Karte und nach einem Neustart (1950w).
    void announceNewGroup(groupId).then(() => {
      const stand = groupInviteStatus(groupId);
      if (!stand) return;
      showAppToast({
        text: i18n.t(stand === "arrived" ? "kreis.inviteArrivedToast"
          : stand === "on-the-way" ? "kreis.inviteOnTheWayToast"
          : stand === "stopped" ? "kreis.inviteStoppedToast"
          : "kreis.inviteLostToast"),
        type: stand === "arrived" || stand === "on-the-way" ? "info" : "warning",
      });
    });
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
  };

  // 1730o: Eine Gruppe, die ein Kind unter 12 anlegen wollte, entsteht erst mit
  // dem unterschriebenen Ja seines Verwalters — im Kind-Handler, außerhalb von
  // React. Eingeladen wird dann auf demselben Weg wie nach dem direkten
  // Anlegen; nur der Chat öffnet sich nicht, das Kind schaut gerade woanders hin.
  useEffect(() => {
    const onCreatedByApproval = (e: Event) => {
      const groupId = (e as CustomEvent<{ groupId?: unknown }>).detail?.groupId;
      if (typeof groupId === 'string' && groupId) void announceNewGroup(groupId);
    };
    window.addEventListener(GROUP_CREATED_BY_APPROVAL_EVENT, onCreatedByApproval);
    return () => window.removeEventListener(GROUP_CREATED_BY_APPROVAL_EVENT, onCreatedByApproval);
  }, [announceNewGroup]);

  // ── Gruppen-Anruf (11.12): App-weiter Mesh-Call über den Haus-Call-Stack ──
  // Der Call-Raum trägt die virtuelle Space-Id `group:<callId>`; Klingeln läuft
  // als `group_call_ring` über die 1:1-Leitungen, die E2EE-Sender-Keys reisen
  // P2P (`group_call_key`), die Beitritts-Allowlist gibt der Ersteller dem
  // Signaling mit (RAM-only). Immer Mesh, Cap 8 — kein Haus, kein SFU-Knoten.
  const [groupCallState, setGroupCallState] = useState<SpaceCallState>("idle");
  // 4156: a hung screen piece reloads the page — never while a call rings or runs.
  const groupCallStateRef = useRef<SpaceCallState>("idle");
  // 5216f: the silent restart onto a staged version waits while a call runs or rings.
  useEffect(() => {
    setSilentRestartBusy(() =>
      activeCallRoomsRef.current.size > 0 || groupCallStateRef.current !== "idle" || incomingCallRef.current !== null);
    return () => setSilentRestartBusy(null);
  }, []);
  groupCallStateRef.current = groupCallState;
  useEffect(() => {
    holdStallReload(() => activeCallRoomsRef.current.size > 0 || incomingCallRef.current !== null || groupCallStateRef.current !== "idle");
    return () => holdStallReload(() => false);
  }, []);
  const [groupCallParticipants, setGroupCallParticipants] = useState<SpaceCallParticipant[]>([]);
  const [groupCallLocalStream, setGroupCallLocalStream] = useState<MediaStream | null>(null);
  const [groupCallLocalScreenStream, setGroupCallLocalScreenStream] = useState<MediaStream | null>(null);
  const [groupCallIsScreenSharing, setGroupCallIsScreenSharing] = useState(false);
  const [groupCallModeratorIds, setGroupCallModeratorIds] = useState<string[]>([]);
  const [groupCallReconnecting, setGroupCallReconnecting] = useState(false);
  const [groupCallMediaType, setGroupCallMediaType] = useState<CallMediaType>("audio");
  const [groupCallName, setGroupCallName] = useState("");
  /**
   * 2956 (0.1.93): this device is a GUEST in a house call — the call runs on
   * the group-call stack here, titled with the house name and Badge „Gast".
   */
  const [groupCallAsHouseGuest, setGroupCallAsHouseGuest] = useState(false);
  const groupCallAsHouseGuestRef = useRef(false);
  /** 5530hp: the house call this device is a guest in, for the way back; `back`: joined from the card. */
  const guestCallRef = useRef<{ call: GuestCall; back: boolean; stood: boolean; refused: string | null } | null>(null);
  /** Guests in the running call as the server reports them (house calls only). */
  const [groupCallGuestIds, setGroupCallGuestIds] = useState<string[]>([]);
  const groupCallManagerRef = useRef<SpaceCallManager | null>(null);
  const groupCallSpaceIdRef = useRef<string | null>(null);
  // 3301 (H5c): the own identity this group call runs as — a profile's Kreis
  // group calls as the profile (its rooms, key, line proof); null = the page.
  const groupCallSelfRef = useRef<UserIdentity | null>(null);
  /**
   * Vom Initiator geklingelte ZIELE — für das cancel an Nie-Beigetretene.
   *
   * 1661 (Schritt E): hier stehen die Ziele der Tür und nicht mehr bloß ihre
   * Geräte-Kennungen. Der Grund ist der Abbruch: er muss aus DERSELBEN
   * Auffächerung kommen wie das Klingeln (1561), und solange hier nur Kennungen
   * lagen, musste jede Abbruch-Stelle sich ihren Paar-Raum selbst ableiten —
   * also genau der Handgriff, den die Sende-Marke unmöglich macht. Jetzt reist
   * der Raum mit, den die Zeile `group-call` entschieden hat.
   */
  const groupCallRungRef = useRef<DeliveryTarget[]>([]);
  /**
   * Der Live-Fanout des Klingelns — seine Ausweise gelten, bis der Anruf vorbei
   * ist (Klingel-Wiederholung und Abbruch brauchen sie), dann zieht `close()`
   * sie ein (1825y).
   */
  const groupCallFanoutRef = useRef<DirectFanout | null>(null);
  const groupCallJoinedRef = useRef<Set<string>>(new Set());
  /** Geräte, deren native Klingel-Benachrichtigung schon weggeräumt wurde. */
  const groupCallCancelledRef = useRef<Set<string>>(new Set());
  /**
   * 1966ae: Wohin der Grund geht, wenn der eigene Anruf erst WÄHREND des Wartens
   * endet — an die Stelle, an der getippt wurde (Chat, Kreis-Karte,
   * Gruppen-Profil). Lebt vom Start bis zum Ende des Anrufs.
   */
  const groupCallLateReasonRef = useRef<((reason: string) => void) | null>(null);
  // 5686: why this call is ending. The call window goes in the same moment, so
  // the reason is said once the call is gone; `stood` = it came in a running call.
  const groupCallRefusedRef = useRef<{ reason: string; stood: boolean } | null>(null);
  // 5019: a rung device that answered on its lock screen or from the system
  // notification says „accepted, my line is coming" (the callaccept signal,
  // like a 1:1 call). The ring went out once and was lost on the sleeping
  // device, so it waits for a ring that never comes again — the call never
  // stood. `resend` rings that one device again; `pending` keeps it out of the
  // 35-s cancel, which would otherwise end its pre-armed accept.
  const groupCallRingAgainRef = useRef<((room: string) => void) | null>(null);
  const groupCallAcceptPendingRef = useRef<Set<string>>(new Set());
  /**
   * 5042 (11.12): the running group call told to the group's members who are
   * not in it („Anruf läuft", „Beitreten"). The group and the allowlist the
   * call runs under, the other devices in it as last reported (`null` until
   * the first report), how many were with me when I began to leave, the
   * repeat timer and the fan-out whose rooms the notices go through.
   */
  const groupCallGroupIdRef = useRef<string | null>(null);
  const groupCallAllowRef = useRef<string[]>([]);
  const groupCallOthersRef = useRef<string[]>([]);
  const groupCallOthersAtLeaveRef = useRef<number | null>(null);
  const groupCallLiveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const groupCallLiveFanoutRef = useRef<DirectFanout | null>(null);
  const groupCallLiveToldRef = useRef<Set<string>>(new Set());
  /** 5226: members a notice could not reach in this call (logged once each). */
  const groupCallLiveMissedRef = useRef<Set<string>>(new Set());
  const groupCallLiveStateRef = useRef<SpaceCallState>("idle");
  /** The call's kind — a video call stays one when I joined it „Nur mit Ton". */
  const groupCallKindRef = useRef<CallMediaType>("audio");
  /**
   * Who may say „it is over": the one who started it, or one who saw others in
   * it — never a joiner whose join failed before it saw anybody (the call may
   * well run on; without repeats it goes from the cards after 60 s anyway).
   */
  const groupCallLiveMayEndRef = useRef(false);

  /**
   * 5042: tell the group's members who are not in my group call that it runs
   * (or, `ended`, that it is over). Only the teller the core picks sends a
   * running notice; the end goes from whoever was the last one in. Live only
   * over the `group-call` row — a line that is not ready misses this notice
   * and gets the next.
   */
  const tellGroupCallLive = useCallback((ended: boolean) => {
    const callSpaceId = groupCallSpaceIdRef.current;
    const groupId = groupCallGroupIdRef.current;
    const me = groupCallSelfRef.current ?? loadIdentity();
    if (!callSpaceId || !groupId || !me || groupCallAsHouseGuestRef.current) return;
    const inside = ended ? [] : [me.deviceId, ...groupCallOthersRef.current];
    if (!ended && !groupCallLiveTeller(me.deviceId, inside)) return;
    let fanout = groupCallLiveFanoutRef.current;
    if (!fanout) {
      fanout = openDirectFanout("group-call", { fromDeviceId: me.deviceId, anchors: loadGroupMembers(groupId).map((m) => m.deviceId) });
      groupCallLiveFanoutRef.current = fanout;
      for (const t of fanout.targets) manager.connect(t.roomId);
    }
    const to = new Set(groupCallLiveSendTo(fanout.targets.map((t) => t.deviceId), groupCallAllowRef.current, inside, me.deviceId));
    const msg = groupCallLiveMessage({
      groupId, callSpaceId, callType: groupCallKindRef.current, senderDeviceId: me.deviceId,
      participantDeviceIds: inside, memberDeviceIds: groupCallAllowRef.current, ended,
    });
    for (const t of fanout.targets) {
      if (!to.has(t.deviceId)) continue;
      void manager.sendGroupCallLive(t.room, msg).then((sent) => {
        if (sent) { groupCallLiveToldRef.current.add(t.deviceId); return; }
        // 5226: the line to this member is not ready — on a minutes-old group
        // the teller is often a co-member who is no contact of it, and that
        // line had never come up to Signal. Without a nudge every repeat failed
        // the same way and the member never saw „Anruf läuft". Rebuild the line
        // (a frozen layer reconnects, an ECDH line sends its id again and
        // converges); the next repeat finds it ready. Once per call and member
        // in the call diagnostics.
        manager.ensureFreshConnection(t.roomId);
        if (!groupCallLiveMissedRef.current.has(t.deviceId)) {
          groupCallLiveMissedRef.current.add(t.deviceId);
          logCallDiag('Anruf-läuft nicht gesendet', `an=${shortId(t.deviceId)} leitung=${manager.getCallChannelSecurity(t.roomId) ?? 'keine'}`);
        }
      });
    }
  }, [manager]);
  const tellGroupCallLiveRef = useRef(tellGroupCallLive);
  tellGroupCallLiveRef.current = tellGroupCallLive;

  useEffect(() => {
    const mgr = new SpaceCallManager({
      onStateChange: (st) => {
        // 5042: how many were with me when I began to leave — the last one out
        // tells the group the call is over.
        if (st === "leaving" && groupCallOthersAtLeaveRef.current === null) groupCallOthersAtLeaveRef.current = groupCallOthersRef.current.length;
        groupCallLiveStateRef.current = st;
        // Ein neuer Anruf-Zustand räumt die alte Absage weg — ihr Grund ist mit
        // dem vorigen Versuch vorbei (0.1.56: sie bleibt, bis er weg ist).
        if (st === "joining" || st === "idle") setGroupCallError(null);
        if (st === "joining") groupCallRefusedRef.current = null;
        setGroupCallState(st);
        // 5530hp: from now on a restart of the app finds the way back.
        const guestCall = guestCallRef.current;
        if (guestCall && st === "active" && !guestCall.stood) {
          guestCall.stood = true;
          noteGuestCall(guestCall.call);
        }
        if (st !== "idle") return;
        const refused = groupCallRefusedRef.current;
        groupCallRefusedRef.current = null;
        const sayLate = groupCallLateReasonRef.current;
        groupCallLateReasonRef.current = null;
        if (refused && !(guestCall?.back && !guestCall.stood)) { // the way back says it on its card
          // A call that never stood was started a moment ago: the reason goes where it was tapped.
          if (sayLate && !refused.stood) sayLate(refused.reason);
          else showAppToast({ text: refused.reason, type: "warning" });
        }
        groupCallRingAgainRef.current = null;
        groupCallAcceptPendingRef.current = new Set();
        groupCallAnsweredRoomRef.current = null; // 5102c
        // 5019: the call is over, failed or never stood — the shell's ongoing-call
        // service (its „Anruf läuft" notice) goes with it. It may have been started
        // by the shell itself when the call was accepted from the lock screen,
        // before this side ever held it; the bridge keeps it while another call
        // (1:1, house) still runs.
        nativeNotifyCallEnded("group");
        // 5042: the group's „Anruf läuft" — the last one out says it is over.
        if (groupCallLiveTimerRef.current) clearInterval(groupCallLiveTimerRef.current);
        groupCallLiveTimerRef.current = null;
        const othersLeft = groupCallOthersAtLeaveRef.current ?? groupCallOthersRef.current.length;
        if (othersLeft === 0 && groupCallLiveMayEndRef.current) tellGroupCallLiveRef.current(true);
        groupCallLiveMayEndRef.current = false;
        groupCallLiveFanoutRef.current?.close();
        groupCallLiveFanoutRef.current = null;
        groupCallLiveToldRef.current = new Set();
        groupCallLiveMissedRef.current = new Set();
        groupCallGroupIdRef.current = null;
        groupCallAllowRef.current = [];
        groupCallOthersRef.current = [];
        groupCallOthersAtLeaveRef.current = null;
        setOwnGroupCallSpace(null);
        // Call zu Ende (aufgelegt, Fehler, gekickt): Klingeln bei Nie-
        // Beigetretenen beenden (nur der Initiator hat geklingelt) und die
        // flüchtigen Call-Schlüssel lokal wegräumen.
        const callSpaceId = groupCallSpaceIdRef.current;
        if (callSpaceId) {
          const me = groupCallSelfRef.current ?? loadIdentity();
          if (me && groupCallRungRef.current.length > 0) {
            const joined = groupCallJoinedRef.current;
            const signingKey = getSigningKey(me);
            for (const ziel of groupCallRungRef.current) {
              if (joined.has(ziel.deviceId)) continue;
              const rid = ziel.roomId;
              void manager.sendGroupCallCancel(ziel.room, { _t: "group_call_cancel", callSpaceId, senderDeviceId: me.deviceId });
              // Auch die NATIVE Klingel-Benachrichtigung wegräumen (wie 1:1) —
              // sonst klingelt ein gesperrtes Gerät endlos weiter.
              if (!groupCallCancelledRef.current.has(ziel.deviceId)) {
                groupCallCancelledRef.current.add(ziel.deviceId);
                void sendCallCancelPush(me.deviceId, signingKey, ziel.deviceId, rid, me.publicKeyJwk);
              }
            }
          }
          cleanupGroupCallKeys(callSpaceId);
        }
        groupCallSpaceIdRef.current = null;
        groupCallSelfRef.current = null;
        // 2956: a guest's house call is over — its keys went above, the names
        // and the guest line go now. Group calls used the same names.
        if (groupCallAsHouseGuestRef.current) setActiveHouseCall(null);
        if (guestCall) {
          // 5530hp: what is left of it is asked for: a call that goes on without me shows its card.
          guestCallRef.current = null;
          setGuestCallHere(false);
          if (guestCall.back && !guestCall.stood) void guestJoinUnanswered(guestCall.call, guestCall.refused ?? i18n.t("spaceCall.error_join_failed"));
        }
        groupCallAsHouseGuestRef.current = false;
        setGroupCallAsHouseGuest(false);
        setGroupCallGuestIds([]);
        forgetCallPeerNames();
        // Die Ausweise des Klingelns haben ihren Zweck erfuellt (1825y).
        groupCallFanoutRef.current?.close();
        groupCallFanoutRef.current = null;
        groupCallRungRef.current = [];
        groupCallJoinedRef.current = new Set();
        groupCallCancelledRef.current = new Set();
        setGroupCallParticipants([]);
        setGroupCallLocalStream(null);
        setGroupCallLocalScreenStream(null);
        setGroupCallIsScreenSharing(false);
        setGroupCallModeratorIds([]);
        setGroupCallReconnecting(false);
      },
      onParticipantsChange: (parts) => {
        setGroupCallParticipants(parts);
        for (const part of parts) groupCallJoinedRef.current.add(part.deviceId);
        // 5042: who is in it changed — the teller (maybe a new one) tells at once.
        const liveSt = groupCallLiveStateRef.current;
        if (liveSt !== "leaving" && liveSt !== "idle") {
          const meNow = groupCallSelfRef.current ?? loadIdentity();
          const others = parts.map((p) => p.deviceId).filter((id) => id !== meNow?.deviceId);
          const before = groupCallOthersRef.current;
          groupCallOthersRef.current = others;
          if (others.length > 0) groupCallLiveMayEndRef.current = true;
          if (others.length !== before.length || others.some((id) => !before.includes(id))) tellGroupCallLiveRef.current(false);
        }
        // 2956an: a guest meets the members only over the call's key line.
        // 6760: and only while they are in it does his sender gate let their call key in.
        if (groupCallAsHouseGuestRef.current) setGuestCallRoster(mgr.getRoster());
        // Nimmt ein Gerät einer Person an, verstummen die nativen Klingel-
        // Benachrichtigungen ihrer ANDEREN Geräte (analog 1:1-Fan-out; das
        // In-App-Banner der Geschwister stoppt schon über call_handled).
        //
        // 1561: über dieselbe Tür wie das Klingeln selbst. Beide Seiten müssen
        // aus DERSELBEN Auffächerung kommen — käme der Abbruch aus einer
        // engeren, bliebe ein angeklingeltes Gerät ewig läuten; käme er aus
        // einer weiteren, ginge ein Abbruch an ein Gerät hinaus, das nie
        // geklingelt hat (S13). Der Riegel darunter hält ohnehin: abgebrochen
        // wird nur, was in `groupCallRungRef` steht.
        const me = groupCallSelfRef.current ?? loadIdentity();
        if (!me || groupCallRungRef.current.length === 0) return;
        const signingKey = getSigningKey(me);
        const index = buildDeliveryIndex();
        for (const part of parts) {
          if (part.deviceId === me.deviceId) continue;
          for (const sib of index.devicesOf(part.deviceId)) {
            if (sib === part.deviceId) continue;
            const geklingelt = groupCallRungRef.current.find((t) => t.deviceId === sib);
            if (!geklingelt) continue;
            if (groupCallCancelledRef.current.has(sib)) continue;
            groupCallCancelledRef.current.add(sib);
            void sendCallCancelPush(me.deviceId, signingKey, sib, geklingelt.roomId, me.publicKeyJwk);
          }
        }
      },
      onLocalStream: setGroupCallLocalStream,
      onCameraProblem: setGroupCallCameraProblem,
      onMicLoss: setGroupCallMicLoss,
      onScreenProblem: setGroupCallScreenProblem,
      // 1197: Der Anruf meldet eine Kennung, keinen fertigen Satz — den Text
      // baut die App aus ihren eigenen Sprachen. `space_banned`/`not_a_member`
      // bleiben stumm (sie verrieten Sperre bzw. Rauswurf); im Gruppen-Anruf
      // können sie ohnehin nicht auftreten, der Riegel steht der Vollständigkeit
      // halber. Dieselbe Zuordnung wie im Haus-Bildschirm.
      onError: (err) => {
        if (err.code === "space_banned" || err.code === "not_a_member") return;
        // Die Absage steht IM Anruf-Bild und bleibt, bis der nächste Versuch
        // läuft (`0 App Module.md` 0.1.56) — wer im Anruf ist, schaut auf das
        // Bild, nicht auf den oberen Bildschirmrand.
        const reason = i18n.t(`spaceCall.error_${err.code}`, { defaultValue: i18n.t("spaceCall.errorGeneric") });
        setGroupCallError(reason);
        groupCallRefusedRef.current = { reason, stood: groupCallLiveStateRef.current === "active" };
        if (guestCallRef.current) guestCallRef.current.refused = reason; // 5530hp: said on the card
      },
      onModeratorsChange: setGroupCallModeratorIds,
      onReconnectingChange: setGroupCallReconnecting,
      onGuestsChange: (ids) => {
        setGroupCallGuestIds(ids);
        const callSpaceId = groupCallSpaceIdRef.current;
        if (groupCallAsHouseGuestRef.current && callSpaceId) {
          setActiveHouseCall({ spaceId: callSpaceId, guestIds: ids, asGuest: true });
        }
      },
      // 5686: the node said so itself — nothing is left to ask it for, so no way back.
      onEnded: () => {
        if (guestCallRef.current?.stood) { guestCallRef.current = null; guestCallGone(); }
      },
      // Beides tut ein ANDERER an mir (Moderator) — ein Ereignis von woanders,
      // und das darf ein Toast sein (0.1.20). Ein Ziel braucht er nicht: das
      // Anruf-Bild, um das es geht, steht bereits vor dem Nutzer.
      onKicked: () => {
        if (guestCallRef.current) { guestCallRef.current = null; guestCallGone(); }
        showAppToast({ text: i18n.t("spaceCall.kicked"), type: "warning" });
      },
      onMutedByModerator: () => { showAppToast({ text: i18n.t("spaceCall.mutedByModerator"), type: "info" }); },
      onScreenShareChange: (sharing, deviceId) => {
        const me = loadIdentity();
        if (deviceId === me?.deviceId) {
          setGroupCallIsScreenSharing(sharing);
          setGroupCallLocalScreenStream(sharing ? groupCallManagerRef.current?.getScreenStream() ?? null : null);
        }
      },
    });
    groupCallManagerRef.current = mgr;
    return () => { mgr.destroy(); groupCallManagerRef.current = null; };
  }, []);

  // Eigentums-Nachweis für die Call-WS-auth (wie beim Haus-Call).
  const groupCallAuthProvider = useCallback((self?: UserIdentity | null) => {
    const me = self ?? identity ?? loadIdentity();
    if (!me) return undefined;
    // 2955bq: the app's one session proof bound to this call line.
    return (ws: WebSocket) => getLineProof(ws, me, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>;
  }, [identity]);

  // E2EE-Schlüssel P2P an einen Teilnehmer — mit Verbindungsaufbau und
  // Wiederholen, bis er da ist (`call-key-send.ts`): die 1:1-Leitung zu einem
  // Mit-Gerufenen steht oft erst, wenn er annimmt; fail-closed überbrückt der
  // Frame-Worker mit Verwerfen.
  //
  // 2956: the same path carries a house member's key to a guest in his house
  // call (`sendCallKeyToGuest`) — `stillActive` says whose call it is.
  const sendCallKeyWithRetry = useCallback((peerDeviceId: string, msg: GroupCallKeyMessage, stillActive: () => boolean, lineStands?: () => boolean) => {
    // 3301 (H5c): the key of a group call goes as the identity the call runs as.
    const ownCall = !!groupCallSpaceIdRef.current && msg.channelId === `call:${groupCallSpaceIdRef.current}`;
    const me = (ownCall ? groupCallSelfRef.current : null) ?? identity ?? loadIdentity();
    if (!me) return;
    const rid = deriveRoomId(me.deviceId, peerDeviceId);
    // 5019: in my own group call it goes again until the line to that participant
    // stands (both sides then opened each other's sealed candidates).
    // 6760: a house member's key to a guest repeats the same way (`lineStands`).
    sendCallKeyUntilThere({
      stillActive,
      stale: () => loadOwnSenderKey(msg.channelId)?.keyBase64 !== msg.keyBase64,
      connected: () => lineStands?.() ?? (ownCall && (groupCallManagerRef.current?.isPeerConnected(peerDeviceId) ?? false)),
      send: () => { manager.connect(rid); return manager.sendGroupCallKey(rid, msg); },
      repeating: ownCall || !!lineStands,
      onSent: (tries) => logCallDiag('Gruppen-Anruf Schlüssel gesendet', `an=${shortId(peerDeviceId)} versuch=${tries}`),
      onWaiting: () => logCallDiag('Gruppen-Anruf Schlüssel nicht gesendet', `an=${shortId(peerDeviceId)} leitung=${manager.getCallChannelSecurity(rid) ?? 'keine'}, versucht es weiter`),
    });
  }, [identity, manager]);
  const sendGroupCallKeyWithRetry = useCallback((peerDeviceId: string, msg: GroupCallKeyMessage) => {
    sendCallKeyWithRetry(peerDeviceId, msg, () => {
      const current = groupCallSpaceIdRef.current;
      return !!current && msg.channelId === `call:${current}`;
    });
  }, [sendCallKeyWithRetry]);
  useEffect(() => {
    registerCallKeySender(sendCallKeyWithRetry);
    return () => registerCallKeySender(null);
  }, [sendCallKeyWithRetry]);

  // Gemeinsamer Beitritts-Pfad (Initiator UND Annehmender).
  //
  // Rückgabe: `null` = läuft, sonst der GRUND, warum nicht. Wer den Beitritt
  // ausgelöst hat, zeigt ihn an seiner Stelle — die Bibliothek blendet nichts
  // mehr selbst ein (`0 App Module.md` 0.1.56).
  const beginGroupCall = useCallback((args: { callSpaceId: string; memberDeviceIds: string[]; contextName: string; mediaType: CallMediaType; houseGuest?: boolean; guestCall?: GuestCall; guestBack?: boolean; self?: UserIdentity | null; groupId?: string; callKind?: CallMediaType; receiveVideo?: boolean }): string | null => {
    const me = args.self ?? identity ?? loadIdentity();
    const mgr = groupCallManagerRef.current;
    if (!me || !mgr || mgr.getState() !== "idle") return i18n.t("groupCall.busy");
    // 1966ae: Gate am gemeinsamen Beitritt — deckt BEIDE Wege ab (Starten und
    // ANNEHMEN, acceptIncomingCall landet direkt hier): der bekannt ausgefallene
    // Empfang.
    const refusal = groupCallRefusal();
    if (refusal) return refusal;
    groupCallSpaceIdRef.current = args.callSpaceId;
    groupCallSelfRef.current = args.self ?? null;
    groupCallJoinedRef.current = new Set([me.deviceId]);
    setGroupCallName(args.contextName);
    setGroupCallMediaType(args.mediaType);
    // 2956 (0.1.93): a guest in a house call. The house's call room, entered on
    // the seat the inviter asked for; keys and names travel peer to peer, the
    // members' keys are filed only along this guest line.
    const houseGuest = !!args.houseGuest;
    groupCallAsHouseGuestRef.current = houseGuest;
    setGroupCallAsHouseGuest(houseGuest);
    if (houseGuest) {
      setActiveHouseCall({ spaceId: args.callSpaceId, guestIds: [], asGuest: true });
      if (args.guestCall) {
        guestCallRef.current = { call: args.guestCall, back: args.guestBack === true, stood: false, refused: null };
        setGuestCallHere(true);
      }
      // Was the call over before the answer (the seat died with it), the
      // server stays silent like for anyone outside the house — do not wait
      // in „joining" for ever.
      const joiningCallId = args.callSpaceId;
      const thisJoin = guestCallRef.current;
      setTimeout(() => {
        const m = groupCallManagerRef.current;
        if (guestCallRef.current !== thisJoin) return; // 5530hp: a second try from the card has its own limit
        if (groupCallSpaceIdRef.current !== joiningCallId || m?.getState() !== "joining") return;
        // 5530hp: on the way back the card says what is true — he was invited.
        if (!args.guestBack) showAppToast({ text: i18n.t("spaceCall.error_not_invited"), type: "warning" });
        m.leave();
      }, 20_000);
    }
    const e2ee = buildGroupCallE2EE(args.callSpaceId, me.deviceId, sendGroupCallKeyWithRetry);
    if (houseGuest) {
      void mgr.join(args.callSpaceId, me.deviceId, args.mediaType, e2ee, groupCallAuthProvider(me), { guestDoor: args.guestCall?.door, receiveVideo: args.receiveVideo === true });
      return null;
    }
    const allow = Array.from(new Set([...args.memberDeviceIds, me.deviceId]));
    // 5042: the group's members not in it learn that it runs — told now and
    // every repeat while it runs (only the teller sends, `tellGroupCallLive`).
    groupCallGroupIdRef.current = args.groupId ?? null;
    groupCallAllowRef.current = allow;
    groupCallOthersRef.current = [];
    groupCallOthersAtLeaveRef.current = null;
    groupCallKindRef.current = args.callKind ?? args.mediaType;
    groupCallLiveMayEndRef.current = false;
    setOwnGroupCallSpace(args.callSpaceId);
    if (groupCallLiveTimerRef.current) clearInterval(groupCallLiveTimerRef.current);
    groupCallLiveTimerRef.current = null;
    if (args.groupId) {
      const callSpaceId = args.callSpaceId;
      groupCallLiveTimerRef.current = setInterval(() => {
        if (groupCallSpaceIdRef.current !== callSpaceId) return;
        tellGroupCallLiveRef.current(false);
      }, groupCallLiveTimes().repeatMs);
    }
    // Join nur ANSTOSSEN, nicht auswarten: das Klingeln (Ring + System-Push)
    // soll sofort losgehen, nicht erst nach Signaling-Handshake. Scheitert der
    // Join (Mikro verweigert, Netz), räumt der idle-Pfad die schon
    // angeklingelten Geräte über cancel + cancel-Push automatisch ab.
    void mgr.join(args.callSpaceId, me.deviceId, args.mediaType, e2ee, groupCallAuthProvider(me), { allowedDeviceIds: allow, receiveVideo: args.receiveVideo === true });
    return null;
  }, [identity, groupCallAuthProvider, sendGroupCallKeyWithRetry]);

  /**
   * Gruppen-Anruf starten (Kreis-Karte, Gruppen-Chat, Gruppen-Profil):
   * Call-Raum aufmachen, dann alle Geräte der gerufenen Personen anklingeln —
   * live-only mit Weck-Ruf und kurzem Wiederholen, keine Outbox.
   *
   * 1966ae: die EINE Stelle, an der ein Gruppen-Anruf beginnt und wartet. Sie
   * sagt den Grund, warum er nicht geht — Rückgabe `null` = läuft, sonst der
   * Grund; die Aufrufstelle zeigt ihn nur an ihrem Ort (0.1.56) und prüft
   * nichts selbst. Endet der Anruf erst während des Wartens (der Empfang stellt
   * sich als ausgefallen heraus), geht der Grund an `onLateReason`.
   */
  const startGroupCall = useCallback((args: { memberDeviceIds: string[]; contextName: string; mediaType: CallMediaType; groupId?: string }, onLateReason?: (reason: string) => void): string | null => {
    // 3301 (H5c): a Kreis group's call rings as the identity the group knows.
    const self = args.groupId ? kreisIdentity(args.groupId) : null;
    if (args.groupId && !self) return i18n.t("groupCall.busy");
    const me = self ?? identity ?? loadIdentity();
    if (!me) return i18n.t("groupCall.busy");
    const maxMembers = maxGroupCallMembers();
    if (args.memberDeviceIds.length > maxMembers) {
      return i18n.t("groupCall.tooMany", { max: maxMembers });
    }
    // Früh raus, bevor Ziele aufgelöst und ein Call-Raum erzeugt wird. Die harte
    // Prüfung sitzt in beginGroupCall (deckt auch das Annehmen ab) — dieselbe
    // Frage, `groupCallRefusal`.
    const refusal = groupCallRefusal();
    if (refusal) return refusal;
    // Personen → ihre Geräte (Multi-Device-Klingeln wie beim 1:1-Anruf).
    //
    // 1561: über die Empfänger-Tür, nicht über den vollen Index. Das ist die
    // Stelle, an der die Verengung am meisten trägt — gemessen (1561e) ging es
    // hier nicht nur ums Klingeln: die aufgelösten Ziele wandern unten als
    // `memberDeviceIds` in die Raum-Allowlist des Signaling-Servers. Wer darin
    // steht, DARF beitreten, bekommt über `e2ee.distribute` den Anruf-Schlüssel
    // und sieht die ganze Teilnehmer-Liste. Ein hineinvereinigter Fremder war
    // damit nicht Zuhörer am Klingelton, sondern Mitglied im Anruf.
    //
    // Die gerufene Kennung selbst bleibt IMMER Ziel (sie ist der Anker, keine
    // Behauptung) — enger wird nur der Kreis der Geschwister-Geräte.
    //
    // 1661 (Schritt B): gefragt wird das über die Zeile `group-call` statt über
    // `deliveryFanOut` von Hand. Dieselbe Auflösung (`person-devices` → dieselbe
    // Empfänger-Tür, dasselbe Ausschließen des eigenen Geräts), nur kommt sie
    // jetzt aus der Tabelle. Der Transport darunter bleibt hier: ein Klingeln
    // weckt VOR dem ersten Ring und wiederholt in einem eigenen Fenster —
    // `deliver` sendet je Ziel nacheinander und weckt danach (Grund im Kopf von
    // `delivery-pipeline.ts`).
    //
    // 1661 (Schritt E): die ZIELE bleiben stehen, statt auf ihre Kennungen
    // einzudampfen. Vorher wurde daraus unten je Ziel wieder ein Paar-Raum
    // abgeleitet — die Tür hatte ihn schon entschieden, und die Ableitung von
    // Hand war genau der zweite Weg hinaus. Ein `Set` braucht es dafür nicht:
    // die Tür gibt jede Geräte-Kennung ohnehin nur einmal heraus (`seen`).
    // 1825y: Die Ausweise kommen aus dem Live-Fanout. Sie gelten ueber das ganze
    // Klingel-Fenster (Wiederholung) bis zum Abbruch am Anruf-Ende; eingezogen
    // werden sie dort — oder hier sofort, wenn gar nicht geklingelt wird.
    const klingelFanout = openDirectFanout("group-call", { fromDeviceId: me.deviceId, anchors: args.memberDeviceIds });
    const ziele = klingelFanout.targets;
    // 3509d: no device to ring is a reason, not a running call — before, this
    // returned `null` and the caller saw nothing at all.
    if (ziele.length === 0) { klingelFanout.close(); return i18n.t("groupCall.noTargets"); }
    const callSpaceId = generateGroupCallSpaceId();
    // 3509ao: whom this ring goes to — the device run's receiver stayed silent,
    // and a stale device id in my member list looks exactly like that.
    logCallDiag('Gruppen-Klingeln startet', `ziele=${ziele.map((t) => shortId(t.deviceId)).join(',')} gruppe=${shortId(args.groupId ?? '')}`);
    const allDeviceIds = [...ziele.map((t) => t.deviceId), me.deviceId];
    const abgelehnt = beginGroupCall({ callSpaceId, memberDeviceIds: allDeviceIds, contextName: args.contextName, mediaType: args.mediaType, self, groupId: args.groupId });
    if (abgelehnt) { klingelFanout.close(); return abgelehnt; }
    // 5042: the starter tells the group at once — the call runs from now on.
    groupCallLiveMayEndRef.current = true;
    tellGroupCallLiveRef.current(false);
    groupCallLateReasonRef.current = onLateReason ?? null;
    groupCallFanoutRef.current?.close();
    groupCallFanoutRef.current = klingelFanout;
    groupCallRungRef.current = ziele;
    const signingKey = getSigningKey(me);
    const baseRing: Omit<GroupCallRingMessage, "ts"> = {
      _t: "group_call_ring",
      callSpaceId,
      callType: args.mediaType,
      senderDeviceId: me.deviceId,
      senderName: ownShareableNameAs(me.deviceId),
      contextName: args.contextName,
      memberDeviceIds: allDeviceIds,
      // 3509g: the group the ring is for — a co-member who is not the
      // receiver's contact rings for exactly this group (11.12).
      ...(args.groupId ? { groupId: args.groupId } : {}),
    };
    // Nativer System-Klingelton (wie 1:1): der Anruf-Push klingelt auch ein
    // gesperrtes/geschlossenes Gerät; die Annahme dort wird über den 84b-Puffer
    // angewandt, sobald der P2P-Ring das Banner gesetzt hat (gleicher
    // Pair-Room). Zusätzlich der inhaltslose Weck-Ruf fürs Web.
    //
    // 1661: WELCHE dieser beiden Kanäle das Klingeln benutzt, steht in der Zeile
    // `group-call` (`call-push+wakeup`) und nicht mehr hier. Das ist der
    // gemessene Unterschied zum 1:1-Anruf, der allein den Anruf-Push schickt —
    // vorher stand er als zwei Zeilen Code in zwei Dateien.
    const wake = deliveryWakeChannels("group-call");
    // 3207: the ring fails closed on a line that has not converged on Signal
    // (like a 1:1 call, 454cn). When not one device could be rung within the
    // window, the call would ring into nothing — it ends, and its reason stands
    // where it was started.
    // 3004z: a device with no line at all was rung by the push and may still
    // join — only an unverified line counts as failed (group-ring-give-up.ts).
    const ringGiveUp = createRingGiveUp(ziele.length, () => {
      if (groupCallSpaceIdRef.current !== callSpaceId || groupCallJoinedRef.current.size > 0) return;
      const late = groupCallLateReasonRef.current;
      groupCallLateReasonRef.current = null;
      late?.(i18n.t("groupCall.ringFailed"));
      groupCallManagerRef.current?.leave();
    });
    // 5019: one ring to one device, again — on its „accepted, line coming".
    const ringOnce = (ziel: DeliveryTarget, attempt: number) => {
      const klingel = { ...baseRing, senderName: ownNameTo(baseRing.senderName, [ziel.deviceId], me.deviceId) };
      return manager.sendGroupCallRing(ziel.room, { ...klingel, ts: new Date().toISOString() }).then((sent) => {
        if (sent) logCallDiag('Gruppen-Klingeln gesendet', `an=${shortId(ziel.deviceId)} versuch=${attempt}`);
        return sent;
      });
    };
    groupCallAcceptPendingRef.current = new Set();
    groupCallRingAgainRef.current = (room: string) => {
      if (groupCallSpaceIdRef.current !== callSpaceId) return;
      const ziel = ziele.find((t) => t.roomId === room);
      if (!ziel || groupCallJoinedRef.current.has(ziel.deviceId) || groupCallCancelledRef.current.has(ziel.deviceId)) return;
      groupCallAcceptPendingRef.current.add(ziel.deviceId);
      logCallDiag('Gruppen-Klingeln: angenommen, Leitung kommt', `von=${shortId(ziel.deviceId)}`);
      manager.ensureFreshConnection(room, true);
      void ringOnce(ziel, 0);
    };
    for (const ziel of ziele) {
      const rid = ziel.roomId;
      // 5019: the callaccept signal of this device names this room — known here
      // so the blinded push resolves to it.
      noteCallRoom(rid);
      manager.connect(rid);
      // 3509p: marked as a group ring — the sleeping device rings for a
      // co-member of a group that is really its own (groupRooms).
      if (wake.callPush) void sendCallPush(me.deviceId, signingKey, ziel.deviceId, rid, me.publicKeyJwk, args.mediaType, 'group');
      if (wake.wakeup) void sendWakeup(me.deviceId, signingKey, ziel.deviceId, me.publicKeyJwk, wake.wakeup);
      let attempts = 0;
      const tryRing = () => {
        if (groupCallSpaceIdRef.current !== callSpaceId) return; // aufgelegt
        // 3005e: my name only to a peer who may see my „Persönliche Daten" (ringOnce).
        void ringOnce(ziel, attempts + 1).then((sent) => {
          if (sent) {
            ringGiveUp.rang();
            return;
          }
          attempts += 1;
          if (attempts < 10) setTimeout(tryRing, 3000);
          else {
            logCallDiag('Gruppen-Klingeln nicht gesendet', `an=${shortId(ziel.deviceId)} leitung=${manager.getCallChannelSecurity(rid) ?? 'keine'}`);
            ringGiveUp.gaveUp(manager.getCallChannelSecurity(rid));
          }
        });
      };
      tryRing();
    }
    // Ring-Fenster-Ende: nach 35 s (Banner-Selbstauslauf + Puffer) die nativen
    // Klingel-Benachrichtigungen aller Nie-Beigetretenen wegräumen — der Call
    // läuft weiter, aber niemand soll endlos klingeln.
    setTimeout(() => {
      if (groupCallSpaceIdRef.current !== callSpaceId) return;
      const meNow = loadIdentity();
      if (!meNow) return;
      const keyNow = getSigningKey(meNow);
      for (const ziel of ziele) {
        if (groupCallJoinedRef.current.has(ziel.deviceId)) continue;
        if (groupCallCancelledRef.current.has(ziel.deviceId)) continue;
        // 5019: it answered and its line is coming — its accept stands.
        if (groupCallAcceptPendingRef.current.has(ziel.deviceId)) continue;
        groupCallCancelledRef.current.add(ziel.deviceId);
        void sendCallCancelPush(meNow.deviceId, keyNow, ziel.deviceId, ziel.roomId, meNow.publicKeyJwk);
      }
    }, 35_000);
    return null;
  }, [identity, manager, beginGroupCall]);

  /**
   * 5042 (11.12): join a group call that runs without me — „Beitreten" on the
   * card in the group, its chat or (by the group) the Kreis list. The call's
   * room and allowlist come from the notice of one in it; the server lets me
   * in when the caller's allowlist names this device. `withCamera` false in a
   * video call = „Nur mit Ton": no camera, the others' pictures still come.
   * Answers `null` (joining) or the reason why not, shown on the card (0.1.56).
   */
  const joinRunningGroupCall = useCallback((groupId: string, withCamera: boolean): string | null => {
    const rec = groupCallLiveOf(groupId, ownDeviceIds());
    if (!rec) return null;
    if (groupCallLiveFull(rec.participantDeviceIds.length)) return i18n.t("spaceCall.error_call_full");
    if (groupMembershipEnded(groupId)) return i18n.t("kreis.membershipEnded");
    const self = kreisIdentity(groupId);
    if (!self) return i18n.t("groupCall.busy");
    const video = rec.callType === "video";
    return beginGroupCall({
      callSpaceId: rec.callSpaceId,
      memberDeviceIds: rec.memberDeviceIds,
      contextName: loadGroupMeta(groupId)?.name ?? i18n.t("groupCall.fallbackName"),
      mediaType: video && withCamera ? "video" : "audio",
      callKind: rec.callType,
      receiveVideo: video && !withCamera,
      self,
      groupId,
    });
  }, [beginGroupCall]);

  // ── 5530hp (6.25): a guest's way back into the running house call ─────────
  const guestReturn = useGuestCallReturn();
  const guestReturnRuns = !!guestReturn && !guestReturn.ended;
  const guestReturnToldRef = useRef(false);
  useEffect(() => { if (identity) startGuestCallReturn(); }, [identity]);

  /** „Beitreten" on the card: asked once more, then in on the seat that still stands. */
  const rejoinHouseCallAsGuest = useCallback((withCamera: boolean) => {
    const call = guestCallReturn()?.call;
    if (!call) return;
    if (groupCallStateRef.current !== "idle") { setGuestCallRefusal(i18n.t("groupCall.busy")); return; }
    void guestCallStillRuns().then((runs) => {
      if (!runs) return;
      const video = call.callType === "video";
      const why = beginGroupCall({
        callSpaceId: call.callId,
        memberDeviceIds: [],
        contextName: call.houseName,
        mediaType: video && withCamera ? "video" : "audio",
        receiveVideo: video && !withCamera,
        houseGuest: true,
        guestCall: call,
        guestBack: true,
        self: ownIdentityForDevice(call.me),
      });
      if (why) setGuestCallRefusal(why);
    });
  }, [beginGroupCall]);

  // 5019: „accepted, my line is coming" from a device my group call rang
  // (push-call-accept / native callaccept — the same event the 1:1 chat hears).
  useEffect(() => {
    const onAcceptPending = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (room) groupCallRingAgainRef.current?.(room);
    };
    window.addEventListener('aregoland-call-accept-pending', onAcceptPending);
    return () => window.removeEventListener('aregoland-call-accept-pending', onAcceptPending);
  }, []);

  // 5019: the shell's ongoing-call service — Android takes the microphone (and
  // camera) from a minimised or locked app without it, and it cannot run
  // without its notice. So it stands only from the moment the group call is
  // really connected (in the call with at least one other) until the call ends
  // (the idle path above), never for a call that is still ringing or failed.
  const groupCallConnected = groupCallState === "active" && groupCallParticipants.length > 0;
  const [groupCallHeld, setGroupCallHeld] = useState(false);
  useEffect(() => {
    if (groupCallState === "idle") setGroupCallHeld(false);
    else if (groupCallConnected) setGroupCallHeld(true);
  }, [groupCallState, groupCallConnected]);
  useEffect(() => {
    // 5083: the idle path above clears the local stream in the same render in
    // which `groupCallHeld` is still true — without the state check this took
    // the service back right after `nativeNotifyCallEnded("group")`, and the
    // „Anruf läuft" notice stood on after the call.
    if (!groupCallHeld || groupCallState === "idle") return;
    const video = groupCallMediaType === "video" && !!groupCallLocalStream?.getVideoTracks().length;
    nativeNotifyCallScreenVisible(video, "group");
  }, [groupCallHeld, groupCallState, groupCallMediaType, groupCallLocalStream]);

  // ── 2956 (0.1.93): ring a guest into MY running house call ────────────────
  //
  // The house call lives in SpacesScreen; the ring needs the 1:1 lines, which
  // live here. SpacesScreen hands over the person and its `admitGuest`; this
  // resolves the person's devices through the `group-call` row (the same
  // fan-out as a group ring: all devices of the person, never my own), asks
  // the server for their seats, and rings the admitted ones exactly like a
  // group call — banner, native call push, wake-up, 35 s window, cancel.
  interface HouseGuestRing {
    spaceId: string;
    targets: DeliveryTarget[];
    fanout: DirectFanout;
    joined: Set<string>;
    cancelled: Set<string>;
  }
  const houseGuestRingsRef = useRef<HouseGuestRing[]>([]);

  const cancelHouseGuestRing = useCallback((ring: HouseGuestRing, withBanner: boolean) => {
    const me = loadIdentity();
    if (!me) return;
    const signingKey = getSigningKey(me);
    for (const ziel of ring.targets) {
      if (ring.joined.has(ziel.deviceId)) continue;
      if (withBanner) void manager.sendGroupCallCancel(ziel.room, { _t: "group_call_cancel", callSpaceId: ring.spaceId, senderDeviceId: me.deviceId });
      if (ring.cancelled.has(ziel.deviceId)) continue;
      ring.cancelled.add(ziel.deviceId);
      void sendCallCancelPush(me.deviceId, signingKey, ziel.deviceId, ziel.roomId, me.publicKeyJwk);
    }
  }, [manager]);

  const inviteHouseCallGuestImpl = useCallback(async (invite: GuestInvite): Promise<string | null> => {
    const me = identity ?? loadIdentity();
    if (!me) return i18n.t("spaceCall.errorGeneric");
    const fanout = openDirectFanout("group-call", { fromDeviceId: me.deviceId, anchors: [invite.anchorDeviceId] });
    if (fanout.targets.length === 0) { fanout.close(); return i18n.t("spaceCall.error_fsk_zu_niedrig"); }
    // 7197: the house's node must not learn an age, so it seats anybody; for a
    // house for 18 alone our server says „not possible" here, before a phone rings.
    if (await askGuestMayEnter(invite.houseDeviceId, invite.anchorDeviceId, invite.spaceId) === "no") {
      fanout.close();
      return i18n.t("spaceCall.error_fsk_zu_niedrig");
    }
    const answer = await invite.admit(fanout.targets.map((t) => t.deviceId));
    if ("refused" in answer) {
      fanout.close();
      if (answer.refused === "not_possible") return i18n.t("spaceCall.error_fsk_zu_niedrig");
      return i18n.t("spaceCall.errorGeneric");
    }
    const admitted = new Set(answer.admitted);
    const ziele = fanout.targets.filter((t) => admitted.has(t.deviceId));
    if (ziele.length === 0) { fanout.close(); return i18n.t("spaceCall.error_fsk_zu_niedrig"); }
    const ring: HouseGuestRing = { spaceId: invite.spaceId, targets: ziele, fanout, joined: new Set(), cancelled: new Set() };
    houseGuestRingsRef.current = [...houseGuestRingsRef.current, ring];
    const signingKey = getSigningKey(me);
    const baseRing: Omit<GroupCallRingMessage, "ts"> = {
      _t: "group_call_ring",
      callSpaceId: invite.spaceId,
      callType: invite.mediaType,
      senderDeviceId: me.deviceId,
      senderName: ownShareableName(),
      contextName: invite.spaceName,
      memberDeviceIds: [],
      houseGuest: true,
    };
    // 5530du: the node's door goes only to a device the node holds a seat for.
    const { node } = answer;
    const doorFor = (deviceId: string) => (node?.deviceIds.includes(deviceId) ? { houseDoor: node.door } : {});
    const ringing = () => houseGuestRingsRef.current.includes(ring);
    const endRing = () => {
      cancelHouseGuestRing(ring, false);
      ring.fanout.close();
      houseGuestRingsRef.current = houseGuestRingsRef.current.filter((r) => r !== ring);
    };
    const wake = deliveryWakeChannels("group-call");
    // 3207: the ring fails closed on a line that has not converged on Signal.
    // The sheet waits for the first device that rang (null) — or, when every
    // device gave up within the window, gets the reason instead of a guest
    // ringing into nothing.
    return new Promise<string | null>((resolve) => {
      let answered = false;
      const answer = (reason: string | null) => { if (!answered) { answered = true; resolve(reason); } };
      // 3004z: as for a group ring — a device with no line was rung by the
      // push; only unverified lines end the guest ring.
      const ringGiveUp = createRingGiveUp(ziele.length, () => {
        if (ringing()) endRing();
        answer(i18n.t("groupCall.ringFailed"));
      }, () => answer(null)); // 3004ac: rung by the push only — the seat stays, the sheet settles
      for (const ziel of ziele) {
        manager.connect(ziel.roomId);
        if (wake.callPush) void sendCallPush(me.deviceId, signingKey, ziel.deviceId, ziel.roomId, me.publicKeyJwk, invite.mediaType);
        if (wake.wakeup) void sendWakeup(me.deviceId, signingKey, ziel.deviceId, me.publicKeyJwk, wake.wakeup);
        let attempts = 0;
        const tryRing = () => {
          if (!ringing() || ring.joined.size > 0) { answer(null); return; }
          void manager.sendGroupCallRing(ziel.room, { ...baseRing, ...doorFor(ziel.deviceId), ts: new Date().toISOString() }).then((sent) => {
            if (sent) { ringGiveUp.rang(); answer(null); return; }
            attempts += 1;
            if (attempts < 10) { setTimeout(tryRing, 3000); return; }
            if (answered) return;
            ringGiveUp.gaveUp(manager.getCallChannelSecurity(ziel.roomId));
          });
        };
        tryRing();
      }
      // The ring window: after 35 s the native ring of every device that did
      // not answer goes away; the seat stays until the call ends.
      setTimeout(() => {
        answer(null); // 3004ac: the sheet never waits past the ring window
        if (!ringing()) return;
        endRing();
      }, 35_000);
    });
  }, [identity, manager, cancelHouseGuestRing]);

  useEffect(() => {
    registerHouseCallGuestInviter(inviteHouseCallGuestImpl);
    return () => registerHouseCallGuestInviter(null);
  }, [inviteHouseCallGuestImpl]);

  // The house call's roster, reported by SpacesScreen: an answered device
  // silences its siblings; the end of the call silences everyone still ringing.
  useEffect(() => subscribeHouseCallRoster((spaceId, participantIds) => {
    const mine = houseGuestRingsRef.current.filter((r) => r.spaceId === spaceId);
    if (mine.length === 0) return;
    if (participantIds === null) {
      for (const ring of mine) { cancelHouseGuestRing(ring, true); ring.fanout.close(); }
      houseGuestRingsRef.current = houseGuestRingsRef.current.filter((r) => r.spaceId !== spaceId);
      return;
    }
    const present = new Set(participantIds);
    for (const ring of mine) {
      for (const ziel of ring.targets) if (present.has(ziel.deviceId)) ring.joined.add(ziel.deviceId);
      if (ring.joined.size > 0) cancelHouseGuestRing(ring, false);
    }
  }), [cancelHouseGuestRing]);

  // 1966ae: Stellt sich der Empfang als ausgefallen heraus, WÄHREND ein
  // Gruppen-Anruf läuft, kann er nicht tragen — Klingeln und Anruf-Schlüssel
  // reisen über die gemeinsame Leitung, und die war in dieser Sitzung nie offen
  // (ein offener Riegel fällt nicht mehr aus). Der Anruf endet in diesem
  // Augenblick, und sein Grund steht dort, wo getippt wurde.
  const listenFailure = useListenLatchFailure();
  useEffect(() => {
    if (!listenFailure || groupCallState === "idle" || groupCallState === "leaving") return;
    const keys = listenLatchReasonKeys(listenFailure);
    if (!keys) return;
    const late = groupCallLateReasonRef.current;
    groupCallLateReasonRef.current = null;
    late?.(i18n.t(keys.desc));
    groupCallManagerRef.current?.leave();
  }, [listenFailure, groupCallState]);

  // Kind-Verknüpfungs-Pflege beim Start + bei jeder Verknüpfungs-Änderung.
  // Kein Safe-Space-Raum mehr (609cu) — der Kind-Chat ist der normale 1:1-Chat.
  useEffect(() => {
    if (!identity) return;
    const run = () => {
      // Alt-Bestände des früheren Safe-Space-Raums restlos abbauen (sonst bleibt
      // der Geister-Kontakt „Geschützter Raum <Kind>" unter Menschen — Bug 609cu).
      purgeSafeSpaceGroups();
      // Familien-Rückbau (Aras 1039b): bestehende Familien-Gruppen sind ab jetzt
      // ganz normale Gruppen — System-Marke weg, Mitglieder/Verlauf/Momente
      // bleiben. Läuft einmal je Gerät (Merker, 2950h), danach kehrt er sofort um.
      migrateFamilyGroupsToNormalGroups(
        identity.deviceId,
        // Die Sende-Fassung: die Liste geht als `group_announce` hinaus (0.1.60).
        resolveShareableSenderName,
        // Nicht `identity.displayName`: der kann auf der rohen Geräte-ID stehen
        // (757ae) — dann trüge mein Mitglieder-Eintrag eine Kennung als Namen.
        // Und nicht `ownDisplayName()`: der Platzhalter friert sonst ein.
        ownShareableName(),
        // Nur nötig, wo noch gar keine Karte lag (Gerät, das den Kreis nie
        // geöffnet hatte) — der bisherige Karten-Name bleibt sonst stehen.
        (creatorName) => i18n.t("kreis.familyOf", { name: creatorName }),
      );
      // Gruppen-Umzug (1414, Aras 1380s): Bestandsgruppen (`group-…`, `fg-…`)
      // tragen keinen Gründer-Anker und können keinen nachrüsten — ihre Kennung
      // muss sich ändern. Läuft NACH dem Familien-Rückbau: der legt die Karten
      // erst an, die hier umziehen sollen.
      void runGroupMoves();
      // 1950: Einladungen, die beim letzten Versuch nicht bei JEDEM Mitglied
      // ankamen — weder zugestellt noch gemerkt —, gehen hier noch einmal
      // hinaus. Das ist die Zusage aus **P16**: es bleibt liegen, bis es
      // ankommt, statt still zu verschwinden. „Noch unterwegs" ist NICHT
      // gemeint (dafür ist die Outbox da und ihr Flush); nur der echte
      // Fehlschlag, und der kann allein an diesem Gerät liegen.
      // Beim Empfänger folgenlos, wenn sie doch ankam: dieselbe Einladung auf
      // dieselbe Kennung legt nichts zweimal an.
      void retryLostGroupInvites();
      // Familien-Runde (11.14): das KIND sendet seine Verwalter-Liste (guardianIds)
      // an die Verwalter — Autorität über seine Verwalter, Basis für die
      // Mit-Verwalter-Erkennung (Taschengeld). Sie hängt NICHT an einer Gruppe und
      // bleibt darum unberührt. In den nächsten Tick verschoben: der Send-Listener
      // wird erst NACH diesem Effekt registriert.
      setTimeout(() => {
        // Kind → Verwalter: die eigene Verwalter-Liste (Taschengeld-Autorität).
        const round = computeOwnFamilyRound(identity.deviceId);
        if (round) {
          // 1561: über die Empfänger-Tür. Was hier hinausgeht, ist die
          // VERWALTER-LISTE eines Minderjährigen (**R2**) — gemessen (1561e)
          // stand ein hineinvereinigter Fremder in jeder Angriffs-Verfassung
          // im Ziel. Die Verwalter-Kennungen selbst bleiben Anker und fallen
          // nie weg; enger wird nur ihr Geschwister-Kreis.
          const targets = new Set<string>(
            deliveryFanOut([identity.deviceId, ...round.guardianIds], { exclude: identity.deviceId }),
          );
          if (targets.size > 0) {
            window.dispatchEvent(new CustomEvent("aregoland-send-family-round", {
              // `silent`: Das hier ist der Start-Abgleich, kein Ereignis — es
              // verteilt nur den BESTEHENDEN Stand erneut (idempotent, LWW).
              // Ohne die Markierung bekam das Handy bei JEDEM App-Start eine
              // „Neue Familien-Meldung", obwohl nichts passiert war.
              detail: { round, targetDeviceIds: Array.from(targets), silent: true },
            }));
          }
        }
      }, 0);
    };
    run();
    window.addEventListener("aregoland-linked-children-updated", run);
    return () => window.removeEventListener("aregoland-linked-children-updated", run);
  }, [identity]);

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
    const stored = loadContacts().find((c) => c.deviceId === contactId);
    handleStartChat({
      id: contactId,
      name: stored?.displayName ?? name,
      avatar,
      categories: [],
      type: "individual",
    });
  };

  // ── Send-Funktion für ChatScreen ───────────────────────────────────────────

  /**
   * 1758h: THE CIRCLE CHECK MARK WHEN THE DOOR ITSELF LEFT NOTHING BEHIND.
   *
   * The check mark of a circle send says the state of this device — „still
   * lies with me" or „is away from me" — and flips only when no member entry is
   * left (`markiereKreisWegVonMir`, `use-p2p-handlers.ts`). That flip used to
   * come only from a receipt or from the resend flush. Since the door clears
   * the entry of a member without receipts right after sending, a circle whose
   * members all predate 1758 has nothing left for either of them to clear, and
   * the mark would stay on „still lies with me" although nothing lies (**P16**).
   * So the send path asks the same question once: nothing parked, nothing
   * pending → away from me. Nothing about any other device goes into it (**P9**).
   */
  const markCircleSendAwayIfNothingLies = useCallback((
    groupId: string,
    msgId: string,
    out: { parkedDeviceIds: string[]; pendingDeviceIds: string[] },
  ) => {
    if (out.parkedDeviceIds.length > 0 || out.pendingDeviceIds.length > 0) return;
    updateMessagesStatus(groupId, [msgId], 'delivered');
    if (activeChatDataRef.current?.roomId === groupId) activeChatStatusRef.current?.(msgId, 'delivered');
  }, []);

  /**
   * Sendet P2P oder queued als pending. Gibt 'delivered' | 'pending' | false zurück.
   * `sentAt` — the message's own send moment (its `at`); it goes out as `at` and
   * stays with the parked entry for every resend (`message-time.ts`).
   */
  const sendP2PMessage = useCallback(async (text: string, msgId: string, sentAt: number = Date.now(), reply?: WireReply, callback?: boolean): Promise<'delivered' | 'pending' | false> => {
    const data = activeChatDataRef.current;
    if (!data) return false;
    const me = identity ?? loadIdentity();
    if (!me) return false;
    if (data.isGroup && isGroupId(data.roomId)) {
      // 3301 (H5c): a group is spoken to as the own identity it knows — its
      // device, key, room and nickname; none of this device may, nothing goes.
      const speaker = kreisIdentity(data.roomId);
      if (!speaker) return false;
      // 2786e: taken out of the circle (0.1.78) — nothing goes out, whatever
      // the screen shows. The composer is gone there; this is the layer below.
      if (groupMembershipEnded(data.roomId, speaker.deviceId)) return false;
      // 1188: Gruppen-Fanout über die jeweiligen 1:1-Pair-Rooms.
      const members = loadGroupMembers(data.roomId);
      const recipients = buildGroupContentRecipients(speaker.deviceId, members);
      if (recipients.length === 0) return 'delivered'; // niemand außer mir
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-message`.
      // Verhalten unverändert — die Zeile sagt, was hier stand: `anchor-only`
      // (ein Paar-Raum je MITGLIED, kein Geräte-Fan-out; der Fanout adressiert
      // Menschen, die übrigen Geräte eines Menschen versorgt dieser Mensch sich
      // selbst über seinen Verteiler), vorgemerkt erst nach einem Fehlschlag,
      // keine Sende-Historie, geweckt mit `message`.
      //
      // 664: Nicht erreichte Mitglieder (offline ODER fail-closed auf der noch
      // ungeprüften Leitung) bekommen die Nachricht pro Ziel-Room in die
      // Pending-Queue — der Reconnect-/Signal-Konvergenz-Flush schickt sie als
      // group_msg nach. 350c: zusätzlich per inhaltsfreiem Wecksignal wecken.
      //
      // Der Manager nimmt seine Ziele als Liste; die Tür fragt je Ziel. Das
      // Paket baut er je Aufruf neu — der Gruppen-Beleg darin ist zwischenge-
      // speichert, es bleibt ein `JSON.stringify`.
      const gruppe = {
        groupId: data.roomId,
        msgId,
        text,
        senderDeviceId: speaker.deviceId,
        senderName: ownShareableNameAs(speaker.deviceId),
        groupMeta: groupWireMeta(data.roomId),
        members,
        sentAt,
        re: reply, // 3382y: the quote of a reply
      };
      // 1758: `receiptId` — die Gegenseite quittiert den Kreis-Text auf die
      // msgId (`msg_ack`, seit 1758 auch im `group_msg`-Zweig), nicht auf die
      // Kennung der Tür. Die Zustell-Sonde misst daran die Zeit bis zur
      // Quittung; am Versand ändert es nichts. Genau wie beim 1:1-Text.
      //
      // 1758h: `clearedBy: "ack-if-acknowledged"`. A member whose app does not
      // acknowledge circle content is parked upfront like everyone else, and
      // the door clears its entry again once the line took the bytes (`unpark`).
      const out = await deliver("group-message", { fromDeviceId: speaker.deviceId, anchors: recipients.map((r) => r.deviceId), receiptId: msgId }, {
        acknowledges: (t) => manager.peerSupportsGroupAck(t.roomId),
        send: async (t) => {
          // 3005e: `senderName` per member (the list in `members` is gated as a whole).
          const r = await manager.sendGroupText({ ...gruppe, senderName: ownNameTo(gruppe.senderName, [t.deviceId], speaker.deviceId), perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
          return r[0]?.delivered === true;
        },
        park: (t) => savePendingMessage(t.roomId, msgId, text, data.roomId, undefined, sentAt, reply),
        unpark: (t) => { removePendingMessages(t.roomId, [msgId]); },
        // 3495cd: a group is named by its id — the same on every member's device.
        wake: (t, how) => sendDeliveryWake(waker(speaker), t, how, { chat: data.roomId }),
      });
      markCircleSendAwayIfNothingLies(data.roomId, msgId, out);
      return out.delivered ? 'delivered' : 'pending';
    }
    const roomId = data.roomId;
    if (!roomId.includes(':')) return false;
    // 506 Multi-Device Phase 4b: an ALLE Geräte des Kontakts fächern. Fast-Path bei
    // genau einem bekannten Gerät = exakt der heutige Einzel-send (keine Regression).
    // Nicht live erreichte Geräte warten pro Ziel-Room in der Pending-Queue; wir
    // wecken sie per inhaltslosem Push (350c), der Reconnect-Flush sendet dann nach.
    // 1661: Wecken entscheidet die Zeile `message`, nicht diese Stelle — der
    // Fan-out geht durch die Zustell-Tür und weckt die nicht erreichten Ziele
    // selbst. Hier steht nur noch, WOMIT geweckt werden darf (eigenes Gerät +
    // Schlüssel), nicht mehr, wen und mit welcher Sorte.
    // 3301 (H4c): a conversation of a further own identity is sent AS that
    // identity — its id, its key, its line — to its peer (`peerId`).
    const speaker = data.identityId ? ownIdentityForRoom(roomId) : me;
    if (!speaker) return false;
    // 1827: `callback` — a request to call back, 1:1 only (a circle has no such request).
    const { delivered } = await fanOutText(manager, speaker.deviceId, chatPeerId(data), text, msgId, {
      deviceId: speaker.deviceId, publicKeyJwk: speaker.publicKeyJwk, signingKey: getSigningKey(speaker),
    }, sentAt, reply, callback);
    return delivered ? 'delivered' : 'pending';
  }, [manager, identity, markCircleSendAwayIfNothingLies]);

  /**
   * Sendet eine Datei gestückelt über den P2P-DataChannel — in JEDER Größe (879).
   *
   * `source` ist der Blob der Datei; `mediaId` sagt, wo sie im Medien-Speicher
   * liegt, damit die Wiederhol-Queue nur diesen Verweis vormerkt statt die Bytes
   * je Ziel-Gerät ein weiteres Mal abzulegen. Kleine Anhänge dürfen weiter eine
   * Base64-Zeichenkette schicken (Kamera, Sprachnachricht).
   */
  const sendP2PFile = useCallback(async (fileData: Blob | string, fileName: string, fileMime: string, msgId: string, mediaId?: string, sentAt: number = Date.now()): Promise<boolean> => {
    const data = activeChatDataRef.current;
    if (!data) return false;
    const me = identity ?? loadIdentity();
    if (!me) return false;
    if (data.isGroup && isGroupId(data.roomId)) {
      // 3301 (H5c): a group is spoken to as the own identity it knows — its
      // device, key, room and nickname; none of this device may, nothing goes.
      const speaker = kreisIdentity(data.roomId);
      if (!speaker) return false;
      if (groupMembershipEnded(data.roomId, speaker.deviceId)) return false; // 2786e, as for text
      const members = loadGroupMembers(data.roomId);
      const recipients = buildGroupContentRecipients(speaker.deviceId, members);
      if (recipients.length === 0) return true;
      // 1661 (Schritt D): durch die Zustell-Tür, Zeile `group-file`. Sie WAR die
      // einzige Sorte, die auf dem eigenen Zweitgerät überhaupt keinen Weg hatte
      // (`mirror: none`); seit 1649a spiegelt der Speicher-Punkt sie mit, die
      // Zeile sagt jetzt `pot chat_message` mit `live-bytes-only` wie die
      // 1:1-Datei — die Bytes reisen live oder gar nicht.
      //
      // EINMAL ZUM BLOB, hier statt im Manager. Der Manager wandelt eine
      // Base64-Zeichenkette selbst um und tut das je Aufruf — bei einem Aufruf
      // je Ziel wäre das je Empfänger. Umgewandelt wird darum vorher, genau
      // einmal; der Manager bekommt einen Blob und reicht ihn durch. Damit
      // bleibt die Zusage seines Kommentars stehen: die Datei liegt nie
      // mehrfach am Stück im Speicher.
      const blobFuerGruppe = typeof fileData === 'string'
        ? base64StringToBlob(fileData, fileMime)
        : fileData;
      const gruppe = {
        groupId: data.roomId,
        msgId,
        fileData: blobFuerGruppe,
        fileName,
        fileMime,
        senderDeviceId: speaker.deviceId,
        senderName: ownShareableNameAs(speaker.deviceId),
        groupMeta: groupWireMeta(data.roomId),
        members,
        sentAt,
      };
      // 664: wie beim Gruppen-Text — nicht erreichte Mitglieder (offline ODER
      // fail-closed) pro Ziel-Room in die Datei-Wiederhol-Queue legen + wecken;
      // der Flush sendet als group_file nach.
      // 1758: Was in die Warteschlange kann, entscheidet sich VOR der Tür — ein
      // Blob ohne Medien-Verweis liesse sich nicht wieder hervorholen, und dann
      // wird gar nicht erst vorgemerkt, statt einen Eintrag ohne Inhalt zu
      // hinterlassen (**P16**, wie beim 1:1 in `message-fanout.ts`).
      const geparkt = mediaId
        ? { mediaId, fileName, fileMime, groupId: data.roomId, sentAt }
        : typeof fileData === 'string'
          ? { fileData, fileName, fileMime, groupId: data.roomId, sentAt }
          : null;
      // 1758h: Vorab vorgemerkt wird gegenüber JEDEM Mitglied. Was den Eintrag
      // räumt, entscheidet sich je Mitglied: bei einer Gegenseite, die
      // Kreis-Inhalte quittiert, die Quittung; bei einer älteren die Tür nach
      // gelungenem Senden (`unpark`) — sonst ginge das Foto bei jedem
      // Wiederverbinden komplett neu hinaus. Das ist die Spalte
      // `clearedBy: "ack-if-acknowledged"`, dieselbe wie bei der 1:1-Datei.
      const kreisQuittiert = (t: DeliveryTarget) => !!geparkt && manager.peerSupportsGroupAck(t.roomId);
      const out = await deliver("group-file", { fromDeviceId: speaker.deviceId, anchors: recipients.map((r) => r.deviceId), receiptId: msgId }, {
        acknowledges: kreisQuittiert,
        send: async (t) => {
          // 3005e: `senderName` per member, as for the text.
          const r = await manager.sendGroupFile({ ...gruppe, senderName: ownNameTo(gruppe.senderName, [t.deviceId], speaker.deviceId), perMemberRoomIds: [{ deviceId: t.deviceId, room: t.room }] });
          return r[0]?.delivered === true;
        },
        // 879: große Datei über den Medien-Verweis vormerken (Bytes liegen dort
        // schon), kleine wie bisher mit ihren Bytes.
        park: async (t) => {
          if (!geparkt) return false;
          await savePendingFile(t.roomId, { msgId, ...geparkt });
          return true;
        },
        unpark: async (t) => { await removePendingFiles(t.roomId, [msgId]); },
        // 3495cd: a group is named by its id — the same on every member's device.
        wake: (t, how) => sendDeliveryWake(waker(speaker), t, how, { chat: data.roomId }),
      });
      markCircleSendAwayIfNothingLies(data.roomId, msgId, out);
      return out.delivered;
    }
    const roomId = data.roomId;
    if (!roomId.includes(':')) return false;
    // 506 Multi-Device Phase 4b: Datei an ALLE Geräte des Kontakts fächern (Fast-Path
    // bei einem Gerät = heutiger Einzel-sendFile). 454br: nicht zugestellte Ziele NICHT
    // still verlieren — pro Ziel-Room in die Datei-Wiederhol-Queue (IndexedDB) legen
    // und das Gerät wecken; der Reconnect-/Signal-Konvergenz-Flush sendet sie nach,
    // sobald die geprüfte Leitung steht. 'delivered' = mind. ein Gerät hat sie live.
    // 1661: 873h/G2 („die Datei weckt mit kind 'file'") steht jetzt als Spalte in
    // der Zeile `file` und nicht mehr hier — die Tür weckt die nicht erreichten
    // Ziele selbst und nimmt die Weck-Sorte aus der Tabelle.
    // 3301 (H4c): as the conversation's own identity, like the text.
    const speaker = data.identityId ? ownIdentityForRoom(roomId) : me;
    if (!speaker) return false;
    const { delivered } = await fanOutFile(manager, speaker.deviceId, chatPeerId(data), fileData, fileName, fileMime, msgId, {
      deviceId: speaker.deviceId, publicKeyJwk: speaker.publicKeyJwk, signingKey: getSigningKey(speaker),
    }, mediaId, sentAt);
    return delivered;
  }, [manager, identity, markCircleSendAwayIfNothingLies]);

  /**
   * 4349: the speaker of a 1:1 chat signal — the own identity on this side of
   * the open chat's pair room (3301 H4c), with what wakes its peer — and the
   * peer it goes to, or null for a chat that is no pair room.
   */
  const chatSignalSides = useCallback(() => {
    const data = activeChatDataRef.current;
    const roomId = data?.roomId;
    if (!data || !roomId || !roomId.includes(':') || data.isGroup) return null;
    const me = ownIdentityForRoom(roomId);
    const peerId = me ? getPeerIdFromRoomId(roomId, me.deviceId) : null;
    if (!me || !peerId) return null;
    return { roomId, me, peerId, waker: waker(me) };
  }, []);

  /** 7140: the same for an open group — who I am there, and the members a message of mine goes to. */
  const groupSignalSides = useCallback(() => {
    const groupId = activeChatDataRef.current?.isGroup ? activeChatDataRef.current.roomId : null;
    if (!groupId || !isGroupId(groupId)) return null;
    const me = kreisIdentity(groupId);
    if (!me || groupMembershipEnded(groupId, me.deviceId)) return null;
    return { groupId, me, members: buildGroupContentRecipients(me.deviceId, loadGroupMembers(groupId)).map((r) => r.deviceId), waker: waker(me) };
  }, []);

  /** Sendet ein Edit-Signal an den Peer */
  const sendP2PEdit = useCallback(async (msgId: string, newText: string): Promise<boolean> => {
    const group = groupSignalSides();
    if (group) return correctGroupMessage(manager, group.me.deviceId, group.groupId, group.members, msgId, newText, group.waker);
    const sides = chatSignalSides();
    if (!sides) return false;
    const { me, peerId } = sides;
    // 802 (4.77): den Text noch wartender Outbox-Einträge über ALLE Ziel-Rooms des
    // Kontakts nachziehen — sonst liefert der Flush die ALTE Fassung nach.
    // Bewusst der WEITE Satz (1561): hier geht nichts hinaus, hier wird eine
    // wartende Nachricht nachgezogen. Ein vor der Verengung eingereihter
    // Eintrag läge im engen Satz nicht mehr und ginge beim nächsten Flush als
    // ALTE Fassung raus (S15).
    for (const t of resolveAllKnownRooms(me.deviceId, peerId)) {
      updatePendingMessageText(t.roomId, msgId, newText);
    }
    // 4349: the correction goes through the delivery door (row `message-edit`)
    // to every device of the contact, as the message went — parked before
    // sending in the travelling pot, so every own device may deliver it, and
    // to the contact's Nest while no line stands. Cleared by the receipt of a
    // device that acknowledges it, else by the send success.
    //
    // Bewusst AUCH dann, wenn die Ursprungs-Nachricht selbst noch in der
    // Text-Outbox liegt und ihren Text oben mitgezogen bekommen hat: seit 802
    // (Outbox-first) bleibt ein Eintrag bis zur Empfangs-Quittung liegen, „liegt
    // noch in der Queue" heißt also NICHT „ist noch nicht zugestellt". Ging die
    // Nachricht schon raus und blieb nur die Quittung aus, verwirft der Empfänger
    // den Nachsende-Versuch als Doppel (gleiche msgId) — der mitgezogene Text
    // käme dort nie an. Der eine kleine Zusatz-Ruf ist der Preis dafür, dass die
    // Korrektur sicher ankommt; er ist idempotent (setzt denselben Text) und
    // markiert die Nachricht drüben als bearbeitet — so wie hier auch.
    const out = await fanOutChatSignal(manager, me.deviceId, peerId, { kind: 'message-edit', msgId, text: newText }, sides.waker);
    return out.delivered;
  }, [manager, chatSignalSides, groupSignalSides]);

  /** Sendet ein Delete-Signal an den Peer */
  const sendP2PDelete = useCallback(async (msgId: string): Promise<boolean> => {
    const group = groupSignalSides();
    if (group) return deleteGroupMessage(manager, group.me.deviceId, group.groupId, group.members, msgId, group.waker);
    const sides = chatSignalSides();
    if (!sides) return false;
    return deleteMessageForBoth(manager, sides.me.deviceId, sides.peerId, msgId, sides.waker);
  }, [manager, chatSignalSides, groupSignalSides]);

  /**
   * „Für beide löschen"-Signal an Peer.
   * Liefert 'delivered' wenn live geschickt, 'pending' wenn in der Sende-Box
   * vorgemerkt (Peer offline), false wenn nicht persistierbar (kein P2P-Room).
   */
  const sendP2PChatClear = useCallback(async (reach: ChatClearReach): Promise<'delivered' | 'pending' | false> => {
    const sides = chatSignalSides();
    if (!sides) return false;
    // 4349: through the delivery door (row `chat-clear`), to every device of
    // the contact; 2912w: a mark that could not be stored never goes out — say so.
    const out = await fanOutChatSignal(manager, sides.me.deviceId, sides.peerId, { kind: 'chat-clear', reach }, sides.waker);
    return out.delivered ? 'delivered' : out.parked ? 'pending' : false;
  }, [manager, chatSignalSides]);

  // ── Eingehenden Anruf annehmen/ablehnen ─────────────────────────────────────

  // 3836: a 1:1 call rings — fetch the chat's code piece now, while it rings.
  // „Annehmen" opens the chat, and its call handler stands only once the piece
  // is there; fetched only at the tap, on a busy page it was not there 30 s
  // later (the grandparents' Mac, 25.10).
  const ringingOneToOne = Boolean(incomingCall && !incomingCall.groupCall);
  useEffect(() => { if (ringingOneToOne) preloadScreen("chatConversation"); }, [ringingOneToOne]);

  const acceptIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    // Gruppen-Anruf (11.12): Annehmen joint den Mesh-Call-Raum — es gibt kein
    // 1:1-Offer zu beantworten. Geschwister-Geräte hören auf zu klingeln.
    if (incomingCall.groupCall) {
      const gc = incomingCall.groupCall;
      const anruf = incomingCall;
      setIncomingCallError(null);
      const guestAs = (ownIdentityForRoom(anruf.roomId) ?? loadIdentity())?.deviceId;
      const grund = beginGroupCall({
        callSpaceId: gc.callSpaceId,
        memberDeviceIds: gc.memberDeviceIds,
        contextName: gc.contextName,
        mediaType: anruf.callType,
        houseGuest: gc.houseGuest === true,
        ...(gc.houseGuest === true && guestAs ? {
          guestCall: { callId: gc.callSpaceId, houseName: gc.contextName, inviter: gc.initiatorDeviceId, callType: anruf.callType, door: gc.houseDoor, me: guestAs, at: Date.now() },
        } : {}),
        // 3301 (H5c): answered as the identity the ring came to (its room).
        self: ownIdentityForRoom(anruf.roomId),
        // 5042: an answered group call tells its group it runs, like the caller.
        ...(gc.groupId ? { groupId: gc.groupId } : {}),
      });
      if (grund) {
        // Das Banner bleibt STEHEN und trägt den Grund unter seinen Knöpfen
        // (`0 App Module.md` 0.1.56). Vorher verschwand es sofort, und ein
        // Toast trug die Absage davon — der Mensch sah nur, dass sein
        // „Annehmen" nichts tat.
        setIncomingCallError(grund);
        // 5019: accepted on the lock screen, the shell already runs its
        // ongoing-call service — no call stands, so it goes.
        nativeNotifyCallEnded("group");
        return;
      }
      groupCallAnsweredRoomRef.current = anruf.roomId; // 5102c
      notifyCallHandledElsewhere(gc.initiatorDeviceId);
      setIncomingCall(null);
      // 5019: an accept from the lock screen or the system notice came before
      // the ring and put up the 1:1 setup window („Verbindung wird
      // hergestellt …"). A group call has no chat that would take it over, so it
      // stood over the running call until its 2-min deadline.
      setAcceptedCall((c) => (c?.roomId === anruf.roomId ? null : c));
      suppressSystemIncomingCallUi();
      return;
    }
    const { chatId, roomId, chatName, chatAvatar } = incomingCall;
    // 506: Den eigenen Geräten melden, dass dieses Gerät den Anruf übernimmt —
    // sie beenden sofort ihren parallelen Ring (Fan-out auf alle eigenen Geräte).
    // 3301 (H4e): the caller read from the own identity on this side of the room.
    const callerId = getPeerIdFromRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId);
    if (callerId) notifyCallHandledElsewhere(callerId);
    setIncomingCall(null);
    // 955: Das Anruf-Fenster bleibt stehen, bis der Chat seinen eigenen
    // Anruf-Bildschirm zeigt — sonst blitzt dazwischen der Chat auf.
    setAcceptedCall({ ...incomingCall, connecting: true });
    // 509a: Im Banner angenommen → eine ggf. noch stehende native/SW-System-Anruf-
    // Benachrichtigung wegräumen, damit sie nicht weiterklingelt („ich ging dran,
    // es klingelte weiter"). No-Op über dem Sperrbildschirm/im Hintergrund.
    suppressSystemIncomingCallUi();

    // Open the chat through the ref, not `openChat` itself: `openChat` is a
    // plain function with a new identity on every render, and closing over it
    // gave this callback — and the native call-listener effect that depends on
    // it — a new identity on every render too (2077). The ref always holds the
    // current `openChat`.
    // 3301 (H4e): a call to a profile opens the profile's conversation.
    const callRow = incomingCall.identityId ? loadPersistedChats().find((c) => c.roomId === roomId) : undefined;
    openChatRef.current?.(chatId, {
      id: chatId, name: chatName, avatarUrl: chatAvatar, isGroup: false, roomId,
      ...(callRow?.identityId ? { identityId: callRow.identityId, peerId: callRow.peerId } : {}),
    });

    // Gepufferte Signale an ChatScreen weiterleiten sobald Handler registriert ist
    // 955: Mit Abbruch-Marke und Deckel. Legt der Nutzer im Aufbau-Fenster auf,
    // BEVOR der Chat seinen Handler angemeldet hat, lief diese Schleife bisher
    // unbegrenzt weiter und nahm den gerade abgebrochenen Anruf danach doch noch
    // an — mit offenem Mikrofon.
    const token = { room: roomId, cancelled: false };
    // Eine noch laufende Schleife eines ANDEREN Anrufs abbrechen — sie feuerte
    // sonst ihr Annehmen in den inzwischen umgeschalteten Chat.
    if (acceptReplayRef.current && acceptReplayRef.current.room !== roomId) {
      acceptReplayRef.current.cancelled = true;
    }
    acceptReplayRef.current = token;
    // 3793: as long as the caller rings, not ~5 s — and a call step either way.
    handOverAcceptedCall({
      room: shortId(roomId),
      token,
      handler: () => activeChatCallRef.current,
      deliver: (handler) => {
        // 426: Der Nutzer hat im Toast/Banner bereits „Annehmen" getippt. ChatScreen
        // soll den Anruf direkt annehmen, sobald der Offer als 'incoming' verarbeitet
        // ist — statt erneut den Klingel-Screen mit zweitem Annehmen-Knopf zu zeigen.
        // 739ac: room-genau, damit die Vormerkung keinen fremden Anruf auto-annimmt.
        window.dispatchEvent(new CustomEvent("aregoland-accept-incoming-call", { detail: { room: roomId } }));
        if (pendingCallOfferRef.current) handler(roomId, pendingCallOfferRef.current);
        for (const ice of pendingCallIceRef.current) handler(roomId, ice);
        pendingCallOfferRef.current = null;
        pendingCallIceRef.current = [];
      },
      log: logCallDiag,
      // 3836: the line says why no chat took it — its piece, or a caught error.
      why: () => {
        const caught = lastScreenError();
        const recent = caught && Date.now() - caught.at < ACCEPT_HANDOVER_MS * 2 ? caught : null;
        return chunkPhaseText("chatConversation")
          + (recent ? `; Bildschirm ${recent.screen} ${recent.load ? "nicht geladen" : "abgestürzt"}: ${recent.message.slice(0, 60)}` : "");
      },
    });
  }, [incomingCall, beginGroupCall]);

  const rejectIncomingCall = useCallback(() => {
    if (!incomingCall) return;
    // Gruppen-Anruf: nur lokal verstummen (kein hangup — der Call der anderen
    // läuft weiter); Geschwister-Geräte hören auf zu klingeln.
    if (incomingCall.groupCall) {
      notifyCallHandledElsewhere(incomingCall.groupCall.initiatorDeviceId);
      setIncomingCall(null);
      suppressSystemIncomingCallUi();
      return;
    }
    const { roomId, chatId, chatName, chatAvatar, callType } = incomingCall;
    // 739ac: Auflegen im Aufbau-Modus (natives Annehmen wartete noch auf das
    // Offer) — die Vormerkung mit abräumen, sonst nähme ein doch noch
    // eintreffendes Offer den gerade abgebrochenen Anruf automatisch an.
    nativeAcceptedRoomsRef.current.delete(roomId);
    // 955: Ein abgelehnter Anruf hat kein Aufbau-Fenster mehr verdient.
    setAcceptedCall((c) => (c?.roomId === roomId ? null : c));
    // 506: Schwester-Geräte über das Ablehnen informieren → ihr Ring endet sofort
    // (der Anrufer kennt beim Ablehnen den „ganzen Menschen lehnt ab"-Fall nicht).
    // 3301 (H4e): as the own identity on this side of the room — a call to a
    // profile is declined by the profile, to its caller.
    const self = ownIdentityForRoom(roomId);
    const callerId = getPeerIdFromRoomId(roomId, self?.deviceId);
    if (callerId) notifyCallHandledElsewhere(callerId);
    // 3483: the decline says so on the line too (call-decline.ts) — a caller
    // without the push below learns it there.
    manager.sendCallSignal(roomId, { _t: 'call', action: 'hangup', callType, reason: 'rejected' });
    // 440an: Ablehnen zuverlässig + sofort beim Anrufer ankommen lassen — auch wenn
    // der P2P-Kanal (oben) noch nicht stand. Der Server-Push verstummt den
    // Wähl-/Klingel-Bildschirm des Anrufers und zeigt „Anruf abgelehnt", ohne
    // „versuch nochmal"-Toast. chatId ist die Arego-ID des Anrufers.
    if (self) {
      void sendCallRejectPush(self.deviceId, getSigningKey(self), callerId ?? chatId, roomId, self.publicKeyJwk);
    }
    pendingCallOfferRef.current = null;
    pendingCallIceRef.current = [];
    setIncomingCall(null);
    // 509a: Im Banner abgelehnt → die native/SW-System-Anruf-Benachrichtigung
    // wegräumen, damit sie nicht weiterklingelt. No-Op über dem Sperrbildschirm.
    suppressSystemIncomingCallUi();
    // 440ae: Ein abgelehnter (oder über die Benachrichtigung weggetippter)
    // eingehender Anruf bei geschlossenem Chat → als verpasst protokollieren.
    // Der Banner erscheint nur bei geschlossenem Chat (bei offenem Chat läuft
    // der Anruf direkt im ChatScreen, der dort selbst protokolliert), daher ist
    // ein Direkt-Schreiben in den Verlauf hier kollisionsfrei.
    const ts = Date.now();
    const callMsg = buildCallChatMessage({ callType, direction: 'missed', durationSeconds: null, timestamp: ts });
    appendCallToHistory(roomId, callMsg);
    saveCallLogEntry({
      id: callMsg.id, contactId: chatId, contactName: chatName,
      callType, direction: 'missed', timestamp: ts, durationSeconds: null,
    });
    window.dispatchEvent(new CustomEvent('aregoland-call-logged'));
  }, [incomingCall, manager]);

  // 3461bn: what the test bridge's call paths do (TestModeHost's scenarios).
  if (TEST_APP) testCallsRef.current = {
    start: (peerId, type) => {
      const c = loadContacts().find((x) => x.deviceId === peerId);
      if (!c) return false;
      const alreadyOpen = currentScreen === "chatConversation" && activeChatData?.id === peerId;
      handleStartChat({ id: c.deviceId, name: c.displayName, type: "individual", categories: [], avatar: "" });
      requestChatCall(peerId, type, alreadyOpen);
      return true;
    },
    accept: () => acceptIncomingCall(),
    reject: () => rejectIncomingCall(),
    rings: () => incomingCallRef.current?.roomId ?? null,
    hangup: () => window.dispatchEvent(new CustomEvent(TEST_HANGUP_EVENT)),
    inCall: () => activeCallRoomsRef.current.size > 0 || groupCallStateRef.current !== "idle",
    talking: () => callTalkingRef.current || testGroupCallRef.current?.talking() === true,
    leave: () => { if (currentScreen === "chatConversation") setCurrentScreen("dashboard"); },
    openChat: () => (currentScreen === "chatConversation" ? activeChatData?.id ?? null : null),
  };
  // 5021: the App's group call as a person sees it — rung from a group's call
  // button (`startGroupCall`), the call screen's participants, „Auflegen".
  if (TEST_APP) testGroupCallRef.current = {
    start: (ids, type) => startGroupCall({ memberDeviceIds: ids, contextName: "Testlauf", mediaType: type }),
    now: () => groupCallState === "idle" ? null : {
      state: groupCallState,
      participants: groupCallParticipants.map((p) => p.deviceId).filter((id) => id !== identity?.deviceId),
      moderators: groupCallModeratorIds,
      lineStands: groupCallManagerRef.current?.serverLineStands() ?? false,
    },
    cutLine: () => groupCallManagerRef.current?.cutServerLine(),
    leave: () => { void groupCallManagerRef.current?.leave(); },
    media: async (id) => {
      const mgr = groupCallManagerRef.current;
      if (!mgr || groupCallState === "idle") return null;
      const stream = groupCallParticipants.find((p) => p.deviceId === id)?.stream;
      return {
        line: mgr.isPeerConnected(id),
        lineState: mgr.peerLineState(id),
        track: !!stream?.getAudioTracks().some((t) => t.readyState === "live"),
        bytes: await mgr.peerAudioBytesReceived(id),
        sent: await mgr.peerAudioBytesSent(id),
        lineIn: await mgr.peerLineBytesIn(id),
        codec: await mgr.peerAudioCodec(id),
        // 5204: `ck` first — the shell rang a system call (CallKit) during this call.
        sendState: await mgr.peerAudioSendState(id).then((st) => st && nativeCallIncomingSince(Date.now() - 150_000) ? `ck ${st}` : st),
      };
    },
    // 7300: the camera button of the call screen, and what its picture looks like to the engine over there.
    camera: async (on) => await groupCallManagerRef.current?.setCamera(on) ?? false,
    pictures: async (id) => await groupCallManagerRef.current?.peerPictureKinds(id) ?? null,
    talking: () => groupCallConnected,
  };
  useEffect(() => {
    if (TEST_APP && incomingCall) window.dispatchEvent(new CustomEvent(TEST_INCOMING_CALL_EVENT, { detail: { chatId: incomingCall.chatId, roomId: incomingCall.roomId } }));
  }, [incomingCall]);


  /**
   * 955: Auflegen im Aufbau-Fenster („Verbindung wird hergestellt …").
   *
   * Der Anruf läuft hier noch nicht — aber er ist an mehreren Stellen SCHON
   * ANGENOMMEN: als Vormerkung für ein eintreffendes Offer (hier und im Chat)
   * und als Nachreich-Schleife. Alle drei müssen weg, sonst käme das Gespräch
   * nach dem Auflegen doch noch zustande. Dem Anrufer wird abgesagt wie beim
   * Ablehnen — über P2P UND über den Server-Push, denn die Leitung steht in
   * diesem Moment per Definition meist noch nicht.
   */
  const cancelConnectingCall = useCallback(() => {
    const call = acceptedCall ?? (incomingCall?.connecting ? incomingCall : null);
    if (!call) return;
    const { roomId, chatId, chatName, callType } = call;

    // 1) Jede Vormerkung, die den Anruf noch annehmen könnte.
    if (acceptReplayRef.current?.room === roomId) {
      acceptReplayRef.current.cancelled = true;
      acceptReplayRef.current = null;
    }
    nativeAcceptedRoomsRef.current.delete(roomId);
    // Das Angebot ist beim Auflegen per Definition noch unterwegs — der Anrufer
    // wiederholt es. Ohne diese Abweisung klingelte es Sekunden später erneut für
    // einen Anruf, den der Nutzer gerade weggedrückt hat.
    nativeRejectedRoomsRef.current.add(roomId);
    window.dispatchEvent(new CustomEvent(CALL_CANCEL_EVENT, { detail: { room: roomId } }));
    pendingCallOfferRef.current = null;
    pendingCallIceRef.current = [];

    // 2) Anzeige. Ein Banner für einen ANDEREN Anruf bleibt stehen.
    setAcceptedCall(null);
    if (incomingCallRef.current?.roomId === roomId) setIncomingCall(null);
    suppressSystemIncomingCallUi();

    // 3) Absage an den Anrufer + an die eigenen Geräte.
    // 3301 (H4e): as the own identity on this side of the room.
    const identity = ownIdentityForRoom(roomId);
    const callerId = getPeerIdFromRoomId(roomId, identity?.deviceId);
    if (callerId) notifyCallHandledElsewhere(callerId);
    manager.sendCallSignal(roomId, { _t: 'call', action: 'hangup', callType });
    if (identity) {
      void sendCallRejectPush(identity.deviceId, getSigningKey(identity), callerId ?? chatId, roomId, identity.publicKeyJwk);
    }

    // 4) Im Verlauf sichtbar machen — sonst verschwindet der Anruf spurlos.
    const ts = Date.now();
    const callMsg = buildCallChatMessage({ callType, direction: 'missed', durationSeconds: null, timestamp: ts });
    appendCallToHistory(roomId, callMsg);
    saveCallLogEntry({
      id: callMsg.id, contactId: chatId, contactName: chatName,
      callType, direction: 'missed', timestamp: ts, durationSeconds: null,
    });
    window.dispatchEvent(new CustomEvent('aregoland-call-logged'));
  }, [acceptedCall, incomingCall, manager]);

  // 448t: „Mit Nachricht ablehnen" — lehnt den Anruf normal ab UND schickt dem
  // Anrufer eine kurze Chat-Nachricht. Da der Chat hier i.d.R. NICHT offen ist,
  // wird direkt über den Manager gesendet (nicht über sendP2PMessage, das am
  // aktiven Chat hängt) und in den Verlauf + ggf. die Offline-Warteschlange
  // geschrieben — gleiche Mechanik wie eine normal getippte Nachricht.
  const rejectIncomingCallWithMessage = useCallback(async (text: string) => {
    const call = incomingCall;
    if (!call) return;
    const { roomId, chatId } = call;
    // Erst regulär ablehnen (Hangup-Signal, Reject-Push, als verpasst loggen).
    rejectIncomingCall();
    const trimmed = text.trim();
    if (!trimmed || !roomId.includes(':')) return;
    // 3301 (H4e): written as the own identity on this side of the room, into its row.
    const me = ownIdentityForRoom(roomId);
    if (!me) return;
    const callRow = loadPersistedChats().find((c) => c.roomId === roomId);
    const peerId = getPeerIdFromRoomId(roomId, me.deviceId) ?? chatId;
    const msgId = `rej-${Date.now()}`;
    const history = loadHistory(roomId);
    history.push({
      id: msgId,
      text: trimmed,
      sender: 'me',
      timestamp: clockStamp(),
      status: 'sent',
      type: 'text',
    });
    saveHistory(roomId, history);
    updateChatLastMessage(callRow?.id ?? chatId, trimmed);
    setChatListVersion((v) => v + 1);
    // 506 Multi-Device Phase 4b: auch die Ablehn-Nachricht an ALLE Geräte des Anrufers
    // fächern (Fast-Path bei einem Gerät = heutiger Einzel-send). Nicht erreichte Geräte
    // warten pro Ziel-Room in der Pending-Queue und werden geweckt (350c).
    // 802 (4.77): KEIN optimistisches 'delivered' mehr — send()==true beweist keine
    // Zustellung (Kanal kann eingefroren sein). Die Nachricht liegt seit Outbox-first
    // in der Queue; der Status wechselt erst mit der Empfangs-Quittung (onDeliveryAck).
    // 1661: Wecken macht die Tür aus der Zeile `message`.
    await fanOutText(manager, me.deviceId, peerId, trimmed, msgId, {
      deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signingKey: getSigningKey(me),
    });
  }, [incomingCall, rejectIncomingCall, manager]);

  // 84b: Annehmen/Ablehnen aus der nativen Anruf-Benachrichtigung. Die native
  // Hülle dispatcht 'aregolandnative:call-accepted' bzw. '-rejected' mit dem
  // Raum. Ist das Offer schon als Banner sichtbar → direkt anwenden; sonst Raum
  // vormerken (der Auto-Apply-Effekt unten greift, sobald das Offer eintrifft).
  useEffect(() => {
    // 550aa: liefert true, wenn dieses native Anruf-Event (per cid) schon behandelt
    // wurde — dann verwerfen. Ohne cid (alte Hülle) wird nie dedupliziert.
    const isDuplicate = (cid?: number): boolean => {
      if (typeof cid !== 'number') return false;
      const seen = seenNativeCallEventsRef.current;
      if (seen.has(cid)) return true;
      seen.add(cid);
      if (seen.size > 64) seen.delete(seen.values().next().value as number);
      return false;
    };
    const onAccepted = (e: Event) => {
      const detail = (e as CustomEvent<{ room?: string; callType?: 'audio' | 'video'; cid?: number }>).detail;
      const room = detail?.room;
      if (!room || isDuplicate(detail?.cid)) return;
      nativeRejectedRoomsRef.current.delete(room);
      // 3536x: the shell delivers the same accept twice (live, then again with
      // the WebView wake). When the open chat already runs this call, the late
      // one must not arm again: the chat's call screen stands and says so only
      // once, so nothing would clear the mark, and `signalComing` sent the
      // caller callaccept pushes through the whole call and logged „Offer kam
      // nie an" after it ended (diagnose #219, 10.11.).
      if (chatCallRoomRef.current === room) {
        logCallDiag('Annehmen am Gerät → Anruf läuft schon im Chat', `room=${shortId(room)}`);
        return;
      }
      // 5102c: the same for an answered group ring (diagnose #269, 17.11.):
      // the replayed accept came 0.2 s after the group call began, armed again,
      // pushed callaccept to the caller for 2 min while the call ran and logged
      // „Offer kam nie an".
      if (groupCallAnsweredRoomRef.current === room) {
        logCallDiag('Annehmen am Gerät → Gruppen-Anruf läuft schon', `room=${shortId(room)}`);
        return;
      }
      // 739ac: Das eigene Aufbau-Banner (connecting) zählt NICHT als „Offer schon
      // da" — die native Hülle stellt dasselbe Annehmen doppelt zu (live + Direkt-
      // Injektion ohne cid); der zweite Lauf darf nicht ohne Offer annehmen.
      if (incomingCallRef.current?.roomId === room && !incomingCallRef.current.connecting) {
        logCallDiag('Annehmen am Gerät → Offer schon da, verbinde direkt', `room=${shortId(room)}`);
        acceptIncomingCall();
      } else {
        // Hängt der Sperrbildschirm-/Hintergrund-Anruf: das „Annehmen" kommt an,
        // aber das WebRTC-Offer ist noch NICHT da (P2P-Leitung am gewachten Gerät
        // noch nicht aufgebaut). Wir merken den Raum vor — der Auto-Apply-Effekt
        // verbindet, sobald das Offer eintrifft. Bleibt es aus, sieht man hier das
        // Loch: „vorgemerkt", aber nie ein folgendes acceptCall/connecting.
        logCallDiag('Annehmen am Gerät → Offer fehlt noch, vorgemerkt', `room=${shortId(room)}`);
        nativeAcceptedRoomsRef.current.set(room, Date.now());
        // 739ac: Läuft der Anruf bereits im OFFENEN ChatScreen (dann gibt es KEIN
        // Banner — der Chat verarbeitet das Offer selbst als 'incoming'), verpuffte
        // das native Annehmen bisher als ewige Vormerkung und der Nutzer musste im
        // Chat-Klingel-Screen ein ZWEITES Mal annehmen. Genau das traf Serien-Tests
        // ab dem 2. Anruf immer: acceptIncomingCall öffnet den Chat, er bleibt offen.
        // Das Event deckt den Fall: der ChatScreen nimmt sofort an (wenn 'incoming'
        // läuft) bzw. merkt room-genau vor und nimmt an, sobald sein Offer eintrifft.
        window.dispatchEvent(new CustomEvent('aregoland-accept-incoming-call', { detail: { room } }));
        // 739ac: Sichtbares „Verbindung wird hergestellt …" — bisher zeigte die App
        // nach dem Tippen auf die Benachrichtigung NICHTS, bis das Offer (Signaling-
        // Reconnect + Offer-Wiederholung, mehrere Sekunden) eintraf; genau das las
        // sich als „App öffnet sich, aber nichts passiert". Das Banner erscheint im
        // Aufbau-Modus (kein Klingeln, nur Auflegen) und weicht dem Anruf-Bildschirm,
        // sobald der Auto-Apply die Annahme anwendet. Nicht nötig, wenn der offene
        // Chat den Anruf gerade selbst als 'incoming' führt (Event oben nimmt sofort
        // an und der Chat zeigt seinen eigenen Anruf-Bildschirm).
        const callType = detail?.callType ?? 'audio';
        // 5019: the identity of my side of this room (3301 H4e) — a Kreis
        // group's ring comes to the group's identity, and the page identity
        // read the caller as my own Kreis device.
        const identity = ownIdentityForRoom(room) ?? loadIdentity();
        const callerId = identity ? getPeerIdFromRoomId(room, identity.deviceId) : null;
        if (callerId && activeChatDataRef.current?.id !== callerId) {
          const connecting = buildConnectingCall(room, callType);
          if (connecting) {
            setIncomingCall(connecting);
            // 955: Ab hier gilt der Anruf als ANGENOMMEN — das Anruf-Fenster
            // steht, bis der Chat seinen eigenen Anruf-Bildschirm meldet. Das
            // muss SCHON HIER passieren und nicht erst in `acceptIncomingCall`:
            // Trifft das Offer ein, überschreibt use-p2p-handlers `incomingCall`
            // ohne `connecting` — dazwischen blitzten sonst Startseite und
            // klingelnder Banner auf, mitten in einem Anruf, den der Nutzer
            // längst angenommen hat.
            setAcceptedCall(connecting);
          }
        }
        // 666k: „Ich komme"-Meldung + Leitungs-Nudge — und zwar WIEDERHOLT,
        // solange das Offer noch fehlt: (a) die Leitung zum Anrufer-Room
        // hochziehen (mit kurzer Zombie-Frist), (b) dem Anrufer P2P-unabhängig
        // melden „angenommen, Leitung kommt" — er startet sein Klingelfenster
        // pro Meldung neu (gedeckelt) und wiederholt das Offer weiter. Ein
        // einzelner Push reichte nicht: ging er verloren oder dauerte die
        // Aufwach-Kette (App-Kaltstart + Reconnect + Signal-Konvergenz) länger
        // als die eine Verlängerung, legte der Anrufer auf, bevor das Offer je
        // ankam (Forgejo #40). Stoppt, sobald das vorgemerkte Annehmen
        // angewandt/gelöscht oder verfallen ist.
        const signalComing = () => {
          const armedAt = nativeAcceptedRoomsRef.current.get(room);
          if (armedAt === undefined || Date.now() - armedAt > NATIVE_ACCEPT_TTL_MS) {
            if (armedAt !== undefined) {
              nativeAcceptedRoomsRef.current.delete(room);
              logCallDiag('Vorgemerktes Annehmen verfallen — Offer kam nie an', `room=${shortId(room)}`);
              // 739ac: Das Aufbau-Banner nicht hängen lassen — der Anruf kam nie an.
              if (incomingCallRef.current?.roomId === room && incomingCallRef.current.connecting) {
                setIncomingCall(null);
              }
              // 955: … und ebenso das Aufbau-Fenster. Es hat zwar eine eigene
              // Frist, aber hier ist der Fall bewiesen: Es kommt nichts mehr.
              setAcceptedCall((c) => (c?.roomId === room ? null : c));
              // 5019: … and the shell's ongoing-call service it started at the
              // accept: no call came, so no „Anruf läuft" (kept while another
              // call runs — the bridge counts its sources).
              nativeNotifyCallEnded();
            }
            return;
          }
          manager.ensureFreshConnection(room, true);
          if (identity && callerId) {
            void sendCallAcceptPush(identity.deviceId, getSigningKey(identity), callerId, room, identity.publicKeyJwk);
          }
          setTimeout(signalComing, NATIVE_ACCEPT_RETRY_MS);
        };
        signalComing();
      }
    };
    const onRejected = (e: Event) => {
      const detail = (e as CustomEvent<{ room?: string; callType?: 'audio' | 'video'; rejectMessage?: boolean; cid?: number }>).detail;
      const room = detail?.room;
      const callType = detail?.callType ?? 'audio';
      if (!room || isDuplicate(detail?.cid)) return;
      // 448ab: „Mit Nachricht ablehnen" vom Sperrbildschirm — Standard-Vorlage
      // (call.rejectMsgDefault) als Chat-Nachricht mitsenden.
      const withMessage = detail?.rejectMessage === true;
      nativeAcceptedRoomsRef.current.delete(room);
      if (incomingCallRef.current?.roomId === room) {
        if (withMessage) void rejectIncomingCallWithMessage(defaultRejectTemplate().text);
        else rejectIncomingCall();
      } else {
        // Offer noch nicht da → Auflegen-Signal trotzdem senden und ein
        // spaeter eintreffendes Offer für diesen Raum direkt abweisen.
        nativeRejectedRoomsRef.current.add(room);
        // 448ab: Beim späteren Offer die Nachricht nachschicken (Auto-Apply unten).
        if (withMessage) nativeRejectWithMsgRoomsRef.current.add(room);
        manager.sendCallSignal(room, { _t: 'call', action: 'hangup', callType, reason: 'rejected' });
        // 440an: Da der P2P-Kanal hier i.d.R. noch nicht steht (Offer fehlt), das
        // Ablehnen zusätzlich per Server-Push an den Anrufer zustellen — sonst
        // klingelt es bei ihm weiter und er bekommt einen „versuch nochmal"-Toast.
        const identity = loadIdentity();
        const callerId = identity ? getPeerIdFromRoomId(room, identity.deviceId) : null;
        if (identity && callerId) {
          void sendCallRejectPush(identity.deviceId, getSigningKey(identity), callerId, room, identity.publicKeyJwk);
        }
        pendingCallOfferRef.current = null;
        pendingCallIceRef.current = [];
      }
    };
    // 3491: the open chat took the call itself (connecting or active) or the
    // call is off the table — the pre-arm is spent, so `signalComing` stops.
    // Before, a call accepted inside the open chat never cleared it, and the
    // caller got a callaccept push every 10 s until the 2-min TTL, also after
    // the call had ended (#86, 20.10.).
    const onCallScreen = (e: Event) => {
      const detail = (e as CustomEvent<{ roomId?: string; active?: boolean }>).detail;
      if (detail?.active === true && detail.roomId) nativeAcceptedRoomsRef.current.delete(detail.roomId);
      if (detail?.active === true && detail.roomId) chatCallRoomRef.current = detail.roomId;
      else if (detail?.roomId === chatCallRoomRef.current) chatCallRoomRef.current = null;
    };
    const onCallCancelled = (e: Event) => {
      const room = (e as CustomEvent<{ room?: string }>).detail?.room;
      if (room) nativeAcceptedRoomsRef.current.delete(room);
    };
    window.addEventListener('aregolandnative:call-accepted', onAccepted);
    window.addEventListener('aregolandnative:call-rejected', onRejected);
    window.addEventListener(CALL_SCREEN_VISIBLE_EVENT, onCallScreen);
    window.addEventListener(CALL_CANCEL_EVENT, onCallCancelled);
    return () => {
      window.removeEventListener('aregolandnative:call-accepted', onAccepted);
      window.removeEventListener('aregolandnative:call-rejected', onRejected);
      window.removeEventListener(CALL_SCREEN_VISIBLE_EVENT, onCallScreen);
      window.removeEventListener(CALL_CANCEL_EVENT, onCallCancelled);
    };
  }, [acceptIncomingCall, rejectIncomingCall, rejectIncomingCallWithMessage, manager]);

  // 2037a: the "frontend is ready" signal and the battery question hang on the
  // MOUNT, not on the render. Until now they stood in the effect above — and
  // that one depended on `acceptIncomingCall`, which got a new identity on every
  // render (it closed over `openChat`, a plain function; fixed in 2077). So the
  // effect re-ran on EVERY render and took both with it:
  //  • the "ready" made the shell hand out its whole buffer again — once a
  //    second while the line flapped. That is where Support #129's 38 deliveries
  //    of the same notification tap came from (the de-dup caught them, but the
  //    work ran anyway, and every replayed wake-up drove the next render).
  //  • the battery question was re-armed every 12 s and cleared again by the
  //    next render — if the app renders more often than that, it NEVER came.
  // The listeners above stay on the render: they MUST see the fresh functions.
  // What belongs once per app life stands here from now on.
  useEffect(() => {
    // 497s: the call listeners (the effect above + use-p2p-handlers for
    // call-incoming) stand after this mount pass — report "ready" to the shell,
    // buffered cold-start call events are flushed.
    flushNativeColdStartCalls();
    // 956: ask once — and only once — whether the app may be exempted from
    // battery saving. If Android puts it to sleep, a waiting message never goes
    // out; that is the root of "notification there, message not". The dialog
    // belongs to the operating system, we only trigger it. Details and the
    // reasoning for "only once" live in battery-exemption.ts.
    const stopBatteryAsk = scheduleBatteryExemptionAsk();
    return stopBatteryAsk;
  }, []);

  // 506: Hat ein anderes eigenes Gerät den eingehenden Anruf bereits
  // angenommen/abgelehnt, kommt darüber ein device-sync-Hinweis. Klingelt hier das
  // Banner für denselben Anrufer noch, beenden wir es sofort (Hangup an den Anrufer
  // → er nimmt dieses Gerät aus dem Fan-out) — kein Eintrag als verpasst, der Anruf
  // ist ja anderswo behandelt.
  useEffect(() => {
    const onHandledElsewhere = (e: Event) => {
      const callerDeviceId = (e as CustomEvent<CallHandledElsewhereDetail>).detail?.callerDeviceId;
      const call = incomingCallRef.current;
      if (!callerDeviceId || !call) return;
      const myCaller = getPeerIdFromRoomId(call.roomId, loadIdentity()?.deviceId);
      if (myCaller !== callerDeviceId) return;
      // Gruppen-Ring (11.12): nur das Banner räumen — es gibt kein 1:1-Offer,
      // dem Rufenden gehört kein hangup (sein Call läuft normal weiter).
      if (!call.groupCall) {
        manager.sendCallSignal(call.roomId, { _t: 'call', action: 'hangup', callType: call.callType });
      }
      pendingCallOfferRef.current = null;
      pendingCallIceRef.current = [];
      setIncomingCall(null);
      // 955: Hat ein anderes eigenes Gerät übernommen, gehört auch das
      // Aufbau-Fenster weg — hier passiert nichts mehr.
      setAcceptedCall((c) => (c?.roomId === call.roomId ? null : c));
    };
    window.addEventListener(CALL_HANDLED_ELSEWHERE_EVENT, onHandledElsewhere);
    return () => window.removeEventListener(CALL_HANDLED_ELSEWHERE_EVENT, onHandledElsewhere);
  }, [manager]);

  // 84b: Auto-Apply einer nativen Entscheidung, sobald das P2P-Offer das
  // incomingCall-Banner gesetzt hat (Race: Annehmen/Ablehnen kam zuerst).
  useEffect(() => {
    if (!incomingCall) return;
    // 739ac: Das Aufbau-Banner („Verbindung wird hergestellt …") ist KEIN
    // eingetroffenes Offer — es zeigt nur die schon vorgemerkte Annahme an.
    // Erst wenn use-p2p-handlers das Banner mit dem echten Offer überschreibt
    // (ohne connecting-Marker), wird die Vormerkung hier eingelöst.
    if (incomingCall.connecting) return;
    const room = incomingCall.roomId;
    if (nativeRejectedRoomsRef.current.has(room)) {
      nativeRejectedRoomsRef.current.delete(room);
      // 448ab: War es „mit Nachricht ablehnen", jetzt (mit gesetztem Offer) die
      // Standard-Vorlage an den Anrufer schicken statt nur abzulehnen.
      if (nativeRejectWithMsgRoomsRef.current.has(room)) {
        nativeRejectWithMsgRoomsRef.current.delete(room);
        void rejectIncomingCallWithMessage(defaultRejectTemplate().text);
      } else {
        rejectIncomingCall();
      }
    } else if (nativeAcceptedRoomsRef.current.has(room)) {
      const armedAt = nativeAcceptedRoomsRef.current.get(room) ?? 0;
      nativeAcceptedRoomsRef.current.delete(room);
      // 666k: Verfallenes Pre-Arm NICHT anwenden — eine Stunden-alte, nie
      // angewandte Annahme darf einen NEUEN Anruf desselben Raums nicht
      // ungefragt auto-annehmen. Dann klingelt regulär das Banner.
      if (Date.now() - armedAt <= NATIVE_ACCEPT_TTL_MS) {
        logCallDiag('Offer eingetroffen → vorgemerktes Annehmen wird angewandt', `room=${shortId(room)}`);
        acceptIncomingCall();
      } else {
        logCallDiag('Vorgemerktes Annehmen verfallen — Banner klingelt regulär', `room=${shortId(room)}`);
      }
    }
  }, [incomingCall, acceptIncomingCall, rejectIncomingCall, rejectIncomingCallWithMessage]);

  // 955: Übergabe des Aufbau-Fensters an den Anruf-Bildschirm des Chats. Sobald
  // der Chat meldet „mein Anruf-Bildschirm steht", tritt das Aufbau-Fenster ab.
  useEffect(() => {
    if (!acceptedCall) return;
    const room = acceptedCall.roomId;
    const onCallScreen = (e: Event) => {
      const detail = (e as CustomEvent<{ roomId?: string; active?: boolean }>).detail;
      // Nur „steht jetzt" löst ab. Eine Meldung „kein Anruf mehr" kommt nur NACH
      // einem „steht" — sie hier mitzunehmen, hieße auf einen Zustand zu
      // reagieren, den es zu diesem Zeitpunkt nicht geben kann.
      if (detail?.roomId !== room || detail?.active !== true) return;
      setAcceptedCall(null);
    };
    // Der Anruf ist vom Tisch, bevor er zustande kam — der Nutzer hat aufgelegt
    // ODER der Anrufer hat aufgegeben (use-p2p-handlers feuert das beim P2P-hangup
    // und beim Abbruch-Push). Ohne das wartete das Fenster weiter auf ein Angebot,
    // das nie kommt, und deckte dabei die ganze App zu.
    const onCancelled = (e: Event) => {
      if ((e as CustomEvent<{ room?: string }>).detail?.room !== room) return;
      setAcceptedCall(null);
    };
    window.addEventListener(CALL_SCREEN_VISIBLE_EVENT, onCallScreen);
    window.addEventListener(CALL_CANCEL_EVENT, onCancelled);
    // Sicherheitsnetz: Kommt der Anruf-Bildschirm nie (das Offer bleibt aus),
    // darf das Fenster nicht ewig stehen bleiben. Die Frist ist bewusst dieselbe
    // wie die des vorgemerkten Annehmens (`signalComing` gibt genau dann auf) —
    // eine kürzere risse das Fenster weg, während der Aufbau noch läuft.
    // Auflegen geht die ganze Zeit über den Knopf im Fenster.
    const bail = setTimeout(() => setAcceptedCall(null), NATIVE_ACCEPT_TTL_MS);
    return () => {
      window.removeEventListener(CALL_SCREEN_VISIBLE_EVENT, onCallScreen);
      window.removeEventListener(CALL_CANCEL_EVENT, onCancelled);
      clearTimeout(bail);
    };
  }, [acceptedCall]);

  // 509a: Klingelte das Gerät im Hintergrund (native System-Anruf-Benachrichtigung)
  // und holt der Nutzer die App nach vorn, während noch ein Anruf-Banner aktiv ist,
  // ist ab jetzt das In-App-Banner der alleinige Kanal — die native Benachrichtigung
  // wegräumen (sonst klingelt sie neben dem Banner weiter). Greift nur bei aktivem
  // Banner; über dem Sperrbildschirm bleibt die native Anzeige (508, native Prüfung).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (incomingCallRef.current) suppressSystemIncomingCallUi();
      // 550aa: Wird die App wieder sichtbar (aus dem Hintergrund/Sperrbildschirm
      // geweckt), die nativen Anruf-Events erneut abholen. Android friert/verwirft
      // die Hintergrund-WebView — ein in dieser Zeit natives „Annehmen" (callAccepted)
      // lief sonst ins Leere. Der native Puffer reicht alle noch frischen Events per
      // drainPendingCallEvents nach (egal ob die WebView neu lud oder nur auftaute);
      // doppelt zugestellte Events sind idempotent (Set-add / state-guarded accept).
      flushNativeColdStartCalls();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // 574d Schalter 3: Auto-Sperre nach Inaktivität / im Hintergrund. Greift nur,
  // wenn eine App-Sperre (PIN/Biometrie) aktiv ist — rein lokal, kein Server.
  useAutoLock({ locked: appLocked, onLock: () => setAppLocked(true) });

  // 1081b: den Sperr-Zustand den Modulen zugänglich machen. Der Sperr-Schirm
  // legt sich nur DARÜBER — was hinter ihm im Speicher offen steht, bliebe sonst
  // offen. Wer an **S16** hängt (geöffnete gebundene Inhalte), hört hier zu und
  // lässt beim Zugehen fallen.
  useEffect(() => { setAppLockedNow(appLocked); }, [appLocked]);

  // 574e Schalter 1: Sicherheits-Gate gegen Geräteverlust. Reversible Sperre,
  // getrennt von der PIN/Biometrie-App-Sperre — sie hebt sich von selbst, sobald
  // die Bedingung wieder erfüllt ist (z.B. Internet zurück). Rein lokal.
  // 1011c: bis auf die eskalierte Tage-Sperre (`stale-contact-eudi`), die den
  // EUDI-Hash verlangt.
  const securityGate = useSecurityGate();

  // 1029: Geräte-Sperre — dieses Gerät wurde aus dem Konto entfernt. Die härteste
  // der Sperren: die App tut gar nichts mehr. Netz und WebSocket sind schon vor
  // dem ersten Render dicht (`installDeviceLockNetworkGate` in main-app.tsx),
  // Wecker sind geräumt; hier bleibt nur, den Aufsperr-Bildschirm ÜBER alles
  // andere zu legen und den Rest der Oberfläche gar nicht erst zu zeigen.
  const [deviceLocked, setDeviceLocked] = useState<boolean>(() => isDeviceLocked());
  // 1159: WELCHE der beiden Geräte-Sperren steht. Der Grund entscheidet über
  // Text UND über die Tür zurück (Entsperr-Geheimnis vs. EUDI-Nachweis), darum
  // wird er hier mitgelesen und nicht im Sperrbildschirm erraten.
  const [deviceLockReason, setDeviceLockReason] = useState(() => getDeviceLock()?.reason ?? "removed");
  useEffect(() => {
    const sync = () => {
      setDeviceLocked(isDeviceLocked());
      setDeviceLockReason(getDeviceLock()?.reason ?? "removed");
    };
    window.addEventListener(DEVICE_LOCK_CHANGED_EVENT, sync);
    return () => window.removeEventListener(DEVICE_LOCK_CHANGED_EVENT, sync);
  }, []);

  /**
   * Kein Weg von hier zur Notfall-Hilfe mehr (1033): Der frühere
   * `openEmergencyContacts()` wechselte auf den Hilfe-Bildschirm — und der wird
   * INNERHALB der App-Schale gezeichnet, also unter jedem Sperr-Overlay. Wer den
   * Knopf drückte, sah nichts. Die Sperren zeigen die Anlaufstellen seitdem in
   * sich selbst (`LockEmergencyPanel`, 0 App Module.md 0.27) und brauchen von der
   * App gar nichts dafür — das ist der Punkt: eine Sperre, um die man auf einen
   * App-Bildschirm herumgehen kann, ist keine.
   */

  // 1606m: Die belegten Geräte-Listen einmal je Sitzung nachrechnen. Der
  // Beweis-Index nimmt nur, was in DIESER Sitzung geprüft wurde — auf der Platte
  // liegt seit 1606m der Beleg, nicht sein Schluss. Bis das hier gelaufen ist,
  // trägt keine Liste eine Berechtigung; das ist die richtige Richtung (**P16**)
  // und dieselbe Lage wie bei den zwei Nachbar-Eingängen, die sich ebenfalls
  // erst im Lauf der Sitzung füllen. Danach ein Listen-Neubau, damit die
  // Menschen-Zeilen nicht bis zur nächsten Änderung eng bleiben.
  // 1624: Do not move this behind an await (e.g. the Signal setup). A packet
  // from a contact's second device arriving before this ran is dropped, not
  // deferred; only the measured time margin keeps that harmless, and no run
  // turns red if it shrinks. See card 4.107.
  useEffect(() => {
    if (!identity) return;
    // 3977: Steckbriefe, die gewöhnliche Kontakte vorher mitbekamen, fallen weg.
    try { dropStrangerRosterProfiles(); } catch { /* der nächste Start versucht es wieder */ }
    void verifyStoredAttestations()
      .then(({ belegt }) => {
        if (belegt > 0) window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
      })
      .catch(() => { /* nichts belegt → der nächste Empfang bringt es */ });
  }, [identity]);

  // 574g/685: Wächter für die Geräte-Selbstlöschung — immer aktiv. Holt an
  // „jetzt online"-Momenten das signierte Widerruf-Flag und säubert dieses
  // Gerät bei gültigem Signal (aus dem Konto entfernt / als verloren gemeldet).
  useDeviceRevocationWatch();

  // Doppelte Familien-Einträge falten (Kind sieht Verwalter je Gerät doppelt in
  // der Menschen-Liste): Der Personen-Merge kann Verwalter↔Kind-Kontakte NUR über
  // den Familien-Verbund-Anker falten (person-identity, familyVerbuende) — die
  // beiden anderen Merge-Quellen (geteiltes Geräte-Roster, Konto-Schlüssel) sind
  // bei Familien-Kontakten strukturell leer. Der Anker ist bewusst flüchtig und
  // wurde bisher nur beim ANRUF (resolveGuardianTargets im ChatScreen) oder über
  // den authOwner-gegateten auth_ok-Weg befüllt — nach jedem App-Start zeigte
  // die Liste also wieder zwei Einträge, während der Anruf korrekt fächerte.
  // Darum beim Start die berechtigten Familien-Beziehungen proaktiv auflösen:
  // beide Richtungen (Kind → Verwalter aus der Identität, Verwalter → verknüpfte
  // Kinder aus dem Cache). Best-effort — der Server liefert nur für echte
  // Verwalter↔Kind-Beziehungen den Verbund (sonst 403), speichert nichts, und
  // resolveGuardianTargets registriert den Anker + stößt den Listen-Neubau an.
  useEffect(() => {
    if (!identity) return;
    const familyIds = new Set<string>(getVerwalter());
    try {
      for (const child of loadLinkedChildren()) if (child.childId) familyIds.add(child.childId);
    } catch { /* kein Kinder-Cache — nichts aufzulösen */ }
    familyIds.delete(identity.deviceId);
    if (!familyIds.size) return;
    // 1606: durch dieselbe Tür wie der `auth_ok`-Anlass, mit demselben
    // Sitzungs-Merker — sonst liefe die Auflösung zweimal, und auf einem
    // Fingerabdruck-Konto ohne Token wäre jeder Lauf ein Touch je Familien-
    // Mitglied. Was zuerst kommt, macht die Arbeit; das andere ist dann still.
    void resolveFamilyVerbuende(
      identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, [...familyIds],
    );
  }, [identity]);

  // Support #79/#64: getombstonete (gelöschte) Verwalter-/Kontakt-Geräte beim
  // Start restlos verwerfen statt ewig falten. Der Server hält ein aus dem Konto
  // gefallenes Alt-Gerät bewusst als AL-ID-Geschwister im Verbund (Alt-Client-
  // Faltung) — ein WIRKLICH gelöschtes (Tombstone → /whoami 410) räumt der Client
  // hier selbst weg, sonst bleibt der Verwalter beim Kind doppelt sichtbar.
  // Best-effort, einmal je Sitzung; Kind wird nie ohne Verwalter zurückgelassen.
  useEffect(() => {
    if (!identity) return;
    void pruneTombstonedKnownDevices(identity.deviceId);
  }, [identity]);

  // 685: Wurde dieses Gerät gerade zurückgesetzt, weil es aus dem Konto
  // entfernt wurde (Wipe + Reload, Merker überlebt als einziger Schlüssel),
  // dem Nutzer einmalig sagen, WARUM die App leer startet.
  useEffect(() => {
    try {
      const notice = localStorage.getItem(POST_RESET_NOTICE_KEY);
      if (notice === POST_RESET_NOTICE_DEVICE_REMOVED) {
        localStorage.removeItem(POST_RESET_NOTICE_KEY);
        // Ereignis von woanders: ein anderes Gerät hat DIESES aus dem Konto
        // genommen, die App startet darum leer. Kein Ergebnis einer eigenen
        // Handlung — das darf ein Toast sein (0.1.20). Ein Ziel hat er nicht,
        // weil nach dem Zurücksetzen nichts mehr da ist, wohin er führen könnte;
        // die lange Standzeit gibt dafür Lesezeit.
        showAppToast({ text: i18n.t('settings.deviceRemovedResetToast'), type: 'warning', durationMs: 15_000 });
      }
    } catch { /* Storage nicht lesbar — dann ohne Hinweis */ }
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────────

  const activeRoomId = activeChatData?.roomId ?? '';
  const activeP2P = p2pStatuses[activeRoomId];

  /**
   * 955: Der Anruf, dessen Verbindung gerade aufgebaut wird — entweder frisch an
   * der Benachrichtigung angenommen (`incomingCall.connecting`) oder schon in der
   * Übergabe an den Chat (`acceptedCall`). Solange einer davon steht, füllt das
   * Anruf-Fenster den Bildschirm.
   */
  const connectingCall = acceptedCall ?? (incomingCall?.connecting ? incomingCall : null);

  /**
   * 1562: Deckt gerade eine Vollbild-Sperre den Schirm? Nur dafür da, den
   * Beglaubigungs-Hinweis stumm zu stellen — siehe seinen Render weiter unten.
   *
   * WARUM NICHT `isAppLockedNow()`, obwohl es das gibt: es spiegelt allein
   * `appLocked` (eine Zeile weiter oben, in einem `useEffect`). Der Tester hat
   * gemessen (1562ak), dass der Hinweis beim **Sicherheits-Gate** damit weiter
   * im Vorlese-Baum steht, samt „dein Kind" — der Riegel deckte eine von vier
   * Sperren. Ihn zu weiten wäre der falsche Griff: `isAppLockedNow` hängt an
   * gebundenen Downloads (`space-download-open`, die Bild-Ansichten), die beim
   * Offline-Gate NICHT freigegeben werden sollen.
   *
   * Hier steht darum die volle Menge, und zwar aus den Zuständen, die die
   * Overlays SELBST gaten (unmittelbar darüber im Render). Das nimmt zugleich
   * die zweite Hälfte des Befunds mit: gelesen wird beim Zeichnen, nicht in
   * einem Effekt — der Hinweis kann also gar nicht erst kurz im Baum stehen,
   * bevor der Riegel greift, und er kommt nach dem Entsperren von selbst
   * zurück, ohne auf ein Listen-Ereignis zu warten (**P14**).
   *
   * WER HIER EINE SPERRE DAZUNIMMT, nimmt sie in diese Zeile mit.
   */
  const lockOverlayCoversScreen =
    deviceLocked || appLocked || accountEnded || accountLocked || (securityGate.gated && !!securityGate.reason)
    || bootProblem !== null;
  answerLockedRef.current = lockOverlayCoversScreen;
  // 5530hp: once per start, when the call I was a guest in still runs — never under a lock.
  useEffect(() => {
    if (!guestReturnRuns || lockOverlayCoversScreen || guestReturnToldRef.current) return;
    guestReturnToldRef.current = true;
    const call = guestCallReturn()?.call;
    if (!call) return;
    showAppToast({
      text: i18n.t(call.callType === "video" ? "groupCall.live.titleVideo" : "groupCall.live.title"),
      type: "info",
      onClick: () => {
        const chat = inviterChat(call.inviter);
        if (chat) openChatRef.current?.(chat.id, chat);
      },
    });
  }, [guestReturnRuns, lockOverlayCoversScreen]);

  // 2941j: Steht der Update-Zwang der Hülle (z-[81]), ist alles UNTER
  // ihm still — die App und die Sperren darunter. Vorher deckte der Zwang nur
  // optisch: ein Tab führte vom einzigen Knopf direkt in die App dahinter.
  // Nicht in `lockOverlayCoversScreen`: der Zwang verrät nichts über einen
  // Menschen, der Beglaubigungs-Hinweis hängt nicht an ihm. Die Geräte-Sperre
  // (z-[90]) liegt darüber und bleibt bedienbar.
  const versionSync = useVersionSync();
  // 5548r: der Zwang des Web-Teils ist gestrichen; es bleibt der der Hülle.
  const updateBlocksScreen = versionSync.nativeState === "hard";

  // 1703ay: Was den ganzen Schirm ÜBERDECKT — nicht, was darunter liegt.
  //
  // `currentScreen` beschreibt die Route. Mehrere Vollbild-Zustände hängen NICHT
  // daran und legen sich trotzdem ganz darüber; in jedem davon meldete die Demo
  // bis hierher den Bildschirm DARUNTER (Befund des Testers, 1703aw: der
  // Willkommen-Weg steht auf dem Schirm, gemeldet wurde `dashboard`, und der
  // Verweis führte 94 Zeilen daneben).
  //
  // KEINE ZWEITE LISTE: Die vier Sperren führt `lockOverlayCoversScreen` schon,
  // samt der Anweisung darüber, eine neue dort einzutragen. Wer sie hier noch
  // einmal aufzählte, hätte zwei Listen, die auseinanderlaufen. Dazu kommen die
  // beiden Zustände, die keine Sperre sind — Willkommen und Profilwahl.
  //
  // Die Reihenfolge ist die z-Ordnung, nicht Geschmack: die Sperren liegen bei
  // z-90/80/75 über allem, die Profilwahl über dem Willkommen-Weg (dessen
  // eigene Bedingung schließt beide aus).
  // 2099d: `!accountEnded` — the welcome path sits at `z-[60]` and would
  // otherwise cover the account-ended notice (`z-[55]`). The two cannot stand at
  // once today (`isOnboardingDone()` is long set on an account that gets a 410),
  // but the visibility of the notice should not rest on that.
  const zeigtWillkommen = showOnboarding && (Boolean(identity) || awaitingConsent) && !appLocked && !accountEnded;
  const vollbild = lockOverlayCoversScreen
    ? "lockOverlayCoversScreen"
    : zeigtWillkommen
      ? "zeigtWillkommen"
      : null;
  useEffect(() => {
    // Ein Attribut, kein Element — dieselbe Überlegung wie bei `data-screen`.
    // Gelesen wird es nur vom Demo-Modus; ein fremder Ursprung kommt an das DOM
    // ohnehin nicht heran.
    if (vollbild) document.documentElement.dataset.vollbild = vollbild;
    else delete document.documentElement.dataset.vollbild;
  }, [vollbild]);

  // 4873m (0.1.120): the three Menschen pieces, rendered in the Menschen frame
  // on a Menschen trip and at their own places otherwise.
  const chatInMenschen = currentScreen === "chatConversation" && !!activeChatData && chatOrigin === "menschen";
  const menschenFramed = currentScreen === "menschen" || chatInMenschen;
  const contactInMenschen = !!contactDetail && menschenFramed;
  // 1:1-Chat eines Gruppen-Mitglieds öffnen — aus dem Gruppen-Profil und aus
  // dem Mitglieds-Fenster über dem Gruppen-Chat (6660).
  const openGroupMemberChat = (groupId: string, member: GroupMember): void => {
    if (!identity) return;
    // 3301 (H5c): in a profile's group the member knows the profile —
    // its conversation with them, never the page's.
    const gIdentity = kreisIdentityId(groupId);
    const gMe = kreisIdentity(groupId);
    if (gIdentity && gMe) {
      const room = deriveRoomId(gMe.deviceId, member.deviceId);
      const row = loadPersistedChats().find((c) => c.roomId === room && c.identityId === gIdentity)
        ?? identityChatRowFor(room, member.displayName);
      if (!row) return;
      if (!loadPersistedChats().some((c) => c.id === row.id)) {
        savePersistedChat({ ...row, avatarUrl: member.avatar ?? '', time: clockStamp(), sortKey: Date.now() });
      }
      openChat(row.id, {
        id: row.id, name: row.name || member.displayName, avatarUrl: row.avatarUrl || member.avatar || '',
        isGroup: false, roomId: room, identityId: gIdentity, peerId: member.deviceId,
      });
      return;
    }
    if (!kreisIdentity(groupId)) return; // a profile's group without its keys here
    const rid = deriveRoomId(identity.deviceId, member.deviceId);
    const persisted = loadPersistedChats().find((c) => c.id === member.deviceId);
    if (persisted) {
      openChat(member.deviceId, {
        id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl,
        isGroup: false, roomId: persisted.roomId,
      });
    } else {
      savePersistedChat({
        id: member.deviceId, name: member.displayName, avatarUrl: member.avatar ?? '',
        isGroup: false, lastMessage: '', roomId: rid,
        time: clockStamp(),
        sortKey: Date.now(), unreadCount: 0,
      });
      openChat(member.deviceId, {
        id: member.deviceId, name: member.displayName, avatarUrl: member.avatar ?? '',
        isGroup: false, roomId: rid,
      });
    }
  };

  const chatScreenNode = activeChatData ? (
          <ChatScreen
            // 3301 (H4c): the peer — for a profile's conversation its `peerId`.
            chatId={chatPeerId(activeChatData)}
            chatName={activeChatData.name}
            chatAvatar={activeChatData.avatarUrl}
            isGroup={activeChatData.isGroup}
            roomId={activeChatData.roomId}
            onStartGroupCall={(type, onLateReason) => {
              // 2786e: no call into a circle I was taken out of (0.1.78).
              if (groupMembershipEnded(activeChatData.id)) return i18n.t("kreis.membershipEnded");
              const members = loadGroupMembers(activeChatData.id);
              // Der Grund geht zurück an den Chat — dort steht er unter dem
              // Kopf, in dem der Anruf-Knopf sitzt (`0 App Module.md` 0.1.56).
              return startGroupCall({
                memberDeviceIds: members.map((m) => m.deviceId),
                contextName: activeChatData.name,
                mediaType: type,
                groupId: activeChatData.id,
              }, onLateReason);
            }}
            runningGroupCall={activeChatData.isGroup && !groupMembershipEnded(activeChatData.id)
              ? { groupId: activeChatData.id, onJoin: (withCamera) => joinRunningGroupCall(activeChatData.id, withCamera) }
              : undefined}
            guestCallReturn={activeChatData.isGroup ? undefined : { chatId: activeChatData.id, onJoin: rejoinHouseCallAsGuest }}
            // 4873m: in the Menschen frame „Zurück" also closes the contact details to its right (0.1.120).
            onBack={() => { if (chatInMenschen) setContactDetail(null); leaveChat(); }}
            onDeleteContact={(contactId) => {
              // Forgejo #24: „Konto löschen" direkt aus dem Chat — gleiche restlose
              // Tilgung wie „Kontakt entfernen" im Kontakt-Detail, danach zurück.
              purgeContactEverywhere(contactId);
              leaveContactOf(contactId);
            }}
            onBlockContact={(contactId) => leaveContactOf(contactId)}
            chatLockReason={
              // 454az: Kein 'removed'-Sperrhinweis mehr — Block/Entfernen wirkt still.
              // Für den Absender sieht es aus wie normal gesendet (die Nachricht wird
              // beim Entferner still verworfen, shouldDropIncomingFrom). Nur der
              // 'pending'-Fall (eigene noch nicht zurück-bestätigte Anfrage) bleibt.
              contactStatusMap[activeChatData.id] === 'pending'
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
            onLastMessage={(text) => { updateChatLastMessage(activeChatData.id, text); setChatListVersion((v) => v + 1); }}
            registerMessageHandler={registerMessageHandlerCb}
            unregisterMessageHandler={unregisterMessageHandlerCb}
            registerStatusHandler={registerStatusHandlerCb}
            unregisterStatusHandler={unregisterStatusHandlerCb}
            registerEditHandler={registerEditHandlerCb}
            unregisterEditHandler={unregisterEditHandlerCb}
            registerDeleteHandler={registerDeleteHandlerCb}
            unregisterDeleteHandler={unregisterDeleteHandlerCb}
            registerClearHandler={registerClearHandlerCb}
            unregisterClearHandler={unregisterClearHandlerCb}
            sendCallSignal={async (roomId, signal) => manager.sendCallSignal(roomId, signal)}
            // 538af — beim Anruf-Start nicht nur verbinden, sondern einen still toten
            // („Zombie") Pair-Room-Socket sofort prüfen + neu aufbauen (NAT-Timeout,
            // auch im selben WLAN). Sonst ginge das erste Offer ins Leere und der
            // Anruf käme erst nach der ~20s-Heartbeat-Heilung an (oder gar nicht).
            connectCallRoom={(roomId) => manager.ensureFreshConnection(roomId)}
            getCallChannelSecurity={(roomId) => manager.getCallChannelSecurity(roomId ?? activeChatData.roomId)}
            // 635 (Schicht 3): P2P-Status JEDER Pair-Room (nicht nur der aktiven) —
            // so startet der Anruf, sobald irgendein aufgelöstes Geräte-Ziel verbindet.
            getRoomP2PStatus={(roomId) => p2pStatuses[roomId]?.status ?? 'disconnected'}
            // Anruf-Schnellstart: Anruf-Signale sind zustellbar (Signal-Session +
            // Relay-Notweg/DataChannel) — der Anruf startet, ohne den vollen
            // DataChannel-Aufbau der Gegenseite abzuwarten.
            isCallPathReady={(roomId) => manager.isCallPathReady(roomId)}
            isPairRefused={(roomId) => manager.isPairRefused(roomId)}
            registerCallSignalHandler={registerCallSignalHandlerCb}
            unregisterCallSignalHandler={unregisterCallSignalHandlerCb}
            setActiveCallRooms={setActiveCallRoomsCb}
            setCallTalking={setCallTalkingCb}
            onChatCleared={() => { updateChatLastMessage(activeChatData.id, ''); setChatListVersion((v) => v + 1); }}
            deepLinkMessageId={chatDeepLinkMessageId}
            onDeepLinkConsumed={() => setChatDeepLinkMessageId(null)}
            onOpenTaskDiscussion={(containerId, messageId) => {
              setAlltagDeepLink({ containerId, messageId });
              setCurrentScreen("calendar");
            }}
            onOpenGroupProfile={handleOpenGroupProfile}
            onOpenGroupMember={openGroupMemberChat}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
          />
  ) : null;
  const menschenNode = (
          <MenschenScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenMenschenSettings={() => {
              // 4936n: the gear — Einstellungen › Menschen; back returns here
              // along the trail.
              setSettingsDeepLink({ submenu: "menschen", nonce: Date.now() });
              navigateTo("settings");
            }}
            onOpenHelp={openHelp}
            onSelectEntry={(entry) => menschenReplace.guard(contactDetail ? ["contact"] : [], () => { setContactDetail(null); handleMenschenOpenChat(entry); })}
            openEntryId={chatInMenschen ? activeChatData?.id ?? null : contactDetail?.id ?? null}
            onStartCall={handleMenschenStartCall}
            onOpenRoomProfile={handleOpenRoomProfile}
            onOpenContactDetail={(entry) => menschenReplace.guard(contactDetail && contactDetail.id !== entry.id ? ["contact"] : [], () => handleOpenContactDetailFromEntry(entry))}
            onOpenContactRequest={handleOpenContactRequest}
            onOpenContactShare={handleOpenContactShare}
            onOpenPendingShare={handleOpenPendingShare}
            onRemoveDeletedAccount={(entry) => purgeContactEverywhere(entry.id)}
            onOpenChatAtMessage={handleSearchOpenChatAtMessage}
            onOpenRoomMessage={handleSearchOpenRoomMessage}
            onOpenCallContact={handleSearchOpenCallContact}
            entriesVersion={chatListVersion + contactsVersion}
          />
  );
  /** The person is removed or blocked: their page closes, and the 1:1 chat it was opened from goes too, as from the chat's own menu (4477aov, 4477aox). */
  const leaveContactOf = (contactId: string) => {
    setContactDetail(null);
    const chat = activeChatDataRef.current;
    if (!chat || chat.isGroup || (chat.id !== contactId && chatPeerId(chat) !== contactId)) return;
    // 4477apj: back must not open it again either, wherever it was opened from.
    trailRef.current = trailWithout(trailRef.current, "chatConversation");
    if (currentScreen === "chatConversation") setCurrentScreen("menschen");
  };
  const contactDetailNode = contactDetail ? (
        <AfterPaint><ContactDetailModal
          contact={contactDetail}
          onClose={() => setContactDetail(null)}
          onUpdateContact={(updated) => {
            // 63b: eigene lokale Notiz-Felder persistieren (rein lokal, nur für den Betrachter).
            if (updated.type !== "group") {
              saveContactNote(updated.id, {
                phone: updated.phone, email: updated.email, address: updated.address,
                birthday: updated.birthday, note: updated.note, nickname: updated.nickname,
              });
            }
            setContactDetail(updated);
          }}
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
            const alreadyOpen = currentScreen === "chatConversation" && activeChatData?.id === c.id;
            setContactDetail(null);
            const persisted = loadPersistedChats().find((p) => p.id === c.id);
            if (persisted) {
              openChat(c.id, { id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl, isGroup: persisted.isGroup, roomId: persisted.roomId });
            } else {
              handleStartChat(c);
            }
            // ChatScreen lauscht auf das Event und startet den Anruf, sobald p2pStatus=connected.
            // 2943 (K LOW 10): handed over when the chat says it listens.
            requestChatCall(c.id, type, alreadyOpen);
          }}
          onRemoveContact={(contactId) => {
            // 1299: Vollständige lokale Tilgung — sonst tauchen Reste aus
            // CallLog oder PersistedChat als Geister-Einträge in der
            // Menschen-Liste auf (siehe buildMenschenEntries-Aggregation).
            purgeContactEverywhere(contactId);
            leaveContactOf(contactId);
          }}
          onBlockContact={leaveContactOf}
          // 5812bq: a page of its own (0.1.124) — a column in Menschen's frame,
          // over the screen elsewhere; the account menu leaves the page.
          inFrame={contactInMenschen}
          onOpenProfile={() => { setContactDetail(null); navigateTo("profile"); }}
          onOpenQRCode={() => { setContactDetail(null); navigateTo("qrcode"); }}
          onOpenSettings={() => { setContactDetail(null); navigateTo("settings"); }}
          onOpenHelp={() => { setContactDetail(null); openHelp(); }}
        /></AfterPaint>
  ) : null;

  return (
    <AppErrorBoundary>
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
    {/* 1966: Das Hintergrund-Stück — Empfang, Verbindungen, Geräte-Abgleich.
        Zeigt nichts, steht unbedingt im Baum (auch hinter jeder Sperre, wie
        vorher die Hooks in App), eigene Fehler-Grenze: kommt das Stück nicht,
        läuft die App weiter, der Riegel bleibt zu, und `ListenLatchBanner`
        sagt es. Die Reihenfolge darin ist die aus App.tsx — Kopf von
        `BackgroundPiece.tsx`. */}
    <BackgroundBoundary>
      <Suspense fallback={null}>
        <BackgroundPiece
          identity={identity}
          manager={manager}
          p2pHandlers={{
            manager,
            activeChatHandlerRef, activeChatStatusRef, activeChatCallRef,
            activeCallRoomsRef,
            activeChatEditRef, activeChatDeleteRef, activeChatClearRef,
            activeChatDataRef, currentScreenRef,
            pendingCallOfferRef, pendingCallIceRef,
            setP2PStatuses, setToast: showAppToast, setChatListVersion, setContactsVersion,
            setIncomingCall, incomingCallRef, setTotalUnread,
            updateContactStatus,
            openChatRef,
          }}
          inboxListener={{
            identity,
            manager,
            // 2099d: same entry point, different behaviour — the session ends,
            // the data stays. The prop name moves separately (see endAccountSession).
            triggerAccountAutoReset: () => { void endAccountSession(); },
            updateContactStatus,
            setToast: showAppToast,
            setContactsVersion,
            setChatListVersion,
            setSpaceDeepLink,
            setCurrentScreen,
            openContactRequest: openContactRequestById,
          }}
        />
      </Suspense>
    </BackgroundBoundary>
    {/* ⚠️ Whoever adds a FULL-SCREEN lock here or takes one away pulls
        `lockOverlayCoversScreen` (above) along. On that hangs whether the
        attestation notice is silenced — it gives away a RELATIONSHIP and must not
        stand in the screen-reader tree behind a lock (S16, 1562). Five
        full-screen surfaces today: this one, the PIN lock, the security gate, the
        account self-lock and the account-ended notice (2099d). The last is NOT a
        lock — it holds nothing shut and protects nothing — but it covers the
        screen just the same and therefore counts here. */}
    {/* 1029: Geräte-Sperre ganz oben (z-[90] > PIN-Sperre z-[80] > Gate z-[75]).
        Sie legt die App still, also darf keine andere Sperre und keine
        Oberfläche davor stehen. Aufgesperrt wird über den lokal verglichenen
        EUDI-Hash — danach neu laden, damit der normale Start wieder alles
        aufbaut (Verbindungen, Wecker), statt eine halb tote Sitzung
        weiterzuführen. */}
    {deviceLocked && (
      <AccountLockedModal
        variant={deviceLockReason === "suspended" ? "device-suspended" : "device-removed"}
        zClass="z-[90]"
        onUnlock={() => { try { window.location.reload(); } catch { setDeviceLocked(false); } }}
      />
    )}
    {/* 2941j: die Sperren UNTER einem Update-Zwang (siehe `updateBlocksScreen`). */}
    <LockShield locked={updateBlocksScreen}>
    {appLocked && !deviceLocked && <LockScreen onUnlock={() => setAppLocked(false)} />}
    {/* 4317: „An wen senden?" — Wolke file, phone-gallery tile, a share from another app. */}
    <SendToChatHost locked={lockOverlayCoversScreen || !identity} onOpenChat={openChatForTarget} />
    {/* 2099d: the account-ended notice (z-[55]). It stands UNDER every lock —
        device lock z-[90], PIN lock z-[80], security gate z-[75], self-lock
        z-[70] — and is not rendered at all while one of them stands.
        2941f: until now the gate and the self-lock stepped aside for it ("both
        are about reaching a server"). They are not: the self-lock and the
        latched day lock are opened with the unlock secret, purely locally, and
        this screen offers the full archive and the local deletion. A lost,
        self-locked device whose account was deleted from another device showed
        the finder everything without the secret (S16). Unlock first, then the
        notice. The plain gate lifts by itself once the server answers — the
        boot `/whoami` 410 stamps that contact. */}
    {accountEnded && !deviceLocked && !appLocked && !accountLocked && !(securityGate.gated && securityGate.reason) && <AccountEndedScreen />}
    {/* 2942: the boot stopped without an identity — same layer and reasoning
        as the account-ended notice right above. */}
    {bootProblem && !deviceLocked && !appLocked && <BootProblemScreen problem={bootProblem} />}
    {/* The number is forced, not chosen: the screen opens DIALOGS, and a dialog
        portals into the root stacking context (`stacked` = dim z-[60], content
        z-[70]). Anything above 70 would render its own dialogs invisibly behind
        itself. Reasoning in the head of `AccountEndedScreen`. */}
    {/* 574e: Sicherheits-Gate (kein Internet → gesperrt). Liegt unter dem
        PIN/Biometrie-LockScreen (z-[80] > z-[75]): erst entsperren, dann zeigt
        sich ggf. das Gate. Hebt sich von selbst, sobald wieder Verbindung.
        1011c: Ausnahme ist die ESKALIERTE Tage-Sperre — die hebt sich nicht von
        selbst, sondern will den EUDI-Hash. Dafür steht hier das
        `AccountLockedModal` (derselbe Aufsperr-Weg wie beim Selbst-Lock, samt
        Notfall-Knopf), nicht der Gate-Bildschirm. */}
    {securityGate.gated && securityGate.reason && !appLocked && !deviceLocked && (
      securityGate.reason === "stale-contact-eudi" ? (
        <AccountLockedModal
          variant="stale-contact"
          // Aufheben verbucht `unlockLastContactByEudi()` im Modal selbst
          // (Riegel weg + frischer Kontakt-Stempel) und feuert dabei das
          // Änderungs-Event — das Gate wertet daraufhin neu aus und rendert
          // dieses Overlay nicht mehr. Hier bleibt darum nichts zu tun.
          onUnlock={() => {}}
        />
      ) : (
        <SecurityGateScreen reason={securityGate.reason} />
      )
    )}
    {/* 1011c/1258: Die Selbst-Sperre des Kontos (z-[70]). Stand bis 1605 mitten
        im App-Rumpf — dort wäre sie von der Stillstellung gleich mit erwischt
        worden, und niemand käme mehr an seine eigene Entsperrung. Sie gehört
        hierher zu den anderen Sperren: außerhalb von `LockShield`. */}
    {accountLocked && (
      <AccountLockedModal onUnlock={() => setAccountLocked(false)} />
    )}
    </LockShield>

    {/* ── Ab hier ist alles hinter einer Sperre STILL (1605, S16, Card 0.60) ─
        `LockShield` nimmt seinen ganzen Inhalt aus dem Zugänglichkeits-Baum,
        aus dem Fokus und aus der Ereignis-Verteilung, solange eine der vier
        Vollbild-Sperren oben steht. Vorher deckte der Sperr-Schirm nur optisch:
        gemessen stand die ganze Navigation im Vorlese-Baum, und ein erzwungenes
        Ereignis erreichte den Handler eines Knopfs darunter (Befund 1562ae).

        WAS BEWUSST DRAUSSEN BLEIBT — und der Grund ist bei allen derselbe:
        diese Ebenen stehen NICHT unter der Sperre, sondern ÜBER ihr, und sie
        stillzulegen hieße, eine sichtbare Oberfläche unbedienbar zu machen.
          - die zwei Update-Zwänge (z-[80]/z-[81]): der einzige Weg aus einer
            veralteten Fassung. Sie zeigen Fassungsstand und Bauzeit, nichts
            über einen Menschen.
          - Anruf-Fenster (z-[100]), Anruf-Streifen (z-[200]) und die Meldungen
            (z-[300]): sie liegen seit jeher über jeder Sperre, ein Anruf ist
            am gesperrten Gerät also weiter anzunehmen. Aras hat das bestätigt
            (1605g) und zugleich gesagt, wonach es sich richtet: „Wir haben
            dafür die Einstellung gemacht, das der Nutzer selber entscheidet was
            und wo er sehen will." Der Anruf kommt also durch — WAS dabei
            dasteht, entscheidet der Schalter „Anruf: wer anruft". Der
            Anruf-Streifen bekommt dafür `locked` mit; die Meldungen brauchen
            nichts, ihre einzige, die etwas verrät (die Erinnerung), fragt
            denselben Schalter längst (`reminder-runner.ts`).
        Wer eine Ebene hier heraus- oder hineinnimmt, beantwortet dieselben zwei
        Fragen: Steht sie über der Sperre? Und verrät sie etwas über einen
        Menschen? Verrät sie etwas, gehört die Antwort dem Nutzer und nicht
        uns — es gibt dafür Schalter. */}
    <LockShield locked={lockOverlayCoversScreen || updateBlocksScreen}>
    {/* 3461ac: the test mode (only in the test app, on a test device in the test world) — role pick, then the test run. */}
    {TestModeHost && (
      // 4442: an error of the test mode never covers the app (QuietBoundary).
      <QuietBoundary name="TestModeHost"><Suspense fallback={null}><TestModeHost ready={Boolean(identity) && !zeigtWillkommen && !accountEnded} navigateTo={navigateTo} screen={currentScreen} testNavigator={testNavigatorForHost} /></Suspense></QuietBoundary>
    )}
    {zeigtWillkommen && (
      <AfterPaint><OnboardingScreen
        onComplete={() => { markOnboardingDone(); setShowOnboarding(false); setFskStatus(loadFsk()); }}
      /></AfterPaint>
    )}
    {/* 501a: Safe-Area rundum — bei Android edge-to-edge (viewport-fit=cover in
        index.html) zeichnet die WebView bis unter Kamera/Statusleiste (oben) und
        System-Navigationsleiste (unten, Zurück/Gesten-Bar) sowie seitliche
        Display-Aussparungen (Querformat). Die App-Schale polstert genau diese
        Streifen aus, sodass auf keinem Screen Inhalt darunter rutscht — wie die
        alte native Hülle, die die ganze WebView einrückte. Die fest am Rand
        sitzenden Vollbild-Overlays (LockScreen, Anruf, Banner) liegen außerhalb
        dieser Schale und rücken sich per `safe-*`-Klassen selbst ein (theme.css).
        Inset = 0 auf Web/Desktop → unverändert. */}
    <div
      className="size-full flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      {/* 1966an: Die Banner-Zeile — EIN Platz für alles, was app-weit über dem
          Bildschirm-Bereich steht, mit einer Grenze für die ganze Zeile
          (`BannerRow.tsx`). Sie steht über dem Bereich und nicht darin: ein Chat
          füllt seinen Bereich und rollt zur neuesten Nachricht, und dort lagen
          die Hinweise oberhalb des Sichtbaren (1966r). Wer ein neues app-weites
          Banner baut, hängt es hier hinein — dann gilt die Grenze für es mit. */}
      <BannerRow>
        {/* 2650q: Spielwiese — nur auf dev.aregoland.*, Band 0 (oberster Zustand). */}
        <PlaygroundBanner />
        {/* 1966 (P14): Der Empfang kam beim Start nicht zustande — die
            gemeinsame Leitung bleibt zu, und das steht hier, statt dass die App
            still „offline" wirkt. Endet von selbst, sobald der Riegel aufgeht. */}
        <ListenLatchBanner />
        {/* 1261b/38: Versions-Drift — stilles Auto-Update im Hintergrund (startSilentAutoUpdate in main.tsx), Hard-Block nach Frist. */}
        {/* 1261c: Native-APK-Update via Play Store + Grace-Period (nur Android-Shell). */}
        <NativeUpdateBanner />
        {/* 493: Update der Desktop-Hülle (nur Aregoland-Desktop/Tauri). */}
        <DesktopUpdateBanner />
        {/* 5408: „Neue Version bereit" tritt erst beim nächsten Bildschirmwechsel
            oder der Rückkehr in den Vordergrund ein, nie unter dem Finger. */}
        <UpdateReadyBanner screen={currentScreen} />
        {/* 1131b (S6): Dieses Gerät steht nicht mehr in der Geräte-Liste des
            Kontos. App-weit, weil ein Hinweis nur in den Geräte-Einstellungen
            niemanden erreicht, der ausgesperrt ist. Sperrt nichts, blockiert
            nichts — steht nur da, bis das Gerät wieder in der Liste steht. */}
        <DeviceUnlistedBanner />
        {/* 1247 (S6/P14): Die Anmeldung lief ohne Eigentums-Nachweis — der Server
            stellt an diese Verbindung nichts zu. Steht app-weit, bis der Nachweis
            gelingt, und trägt den Weg zurück (Bestätigung wiederholen). */}
        <ProofMissingBanner />
        {/* 1902 (P14/P16): Ein anderes Fenster desselben Geräts hält die
            gemeinsame Leitung — hier kommt über den Paar-Raum nichts an. Steht,
            bis die Leitung hier ist, und trägt den Weg dahin („Hier verwenden"). */}
        <LineElsewhereBanner />
        {/* 1562 (P14/P16): Die Konto-Beglaubigung dieses Fingerabdruck-Kontos
            fehlt — ohne sie erkennt das eigene Kind die ANDEREN Geraete des
            Verwalters nicht, und bei einem gesperrten Kind (FSK 6) wird daraus
            `dropped`: es sieht nichts, und der Verwalter erfaehrt nichts. Stand
            bis 1562 nur in der Familien-Sicht; wer die nie oeffnet, erfuhr es
            nie. Traegt den Weg zurueck (ein Tipp) und geht von selbst weg.

            NICHT HINTER EINER SPERRE (S16). Anders als seine beiden Nachbarn sagt
            er etwas ueber eine BEZIEHUNG — „damit dein Kind …" verraet, dass
            dieser Mensch ein Kind hat, der Kontakt-Wortlaut, dass er Kontakte
            hat. Optisch deckt jede Sperre voll, im VORLESE-Baum stand er
            trotzdem, und als `aria-live` wurde er dort sogar angesagt: kommt ein
            Zweitgeraet dazu, waehrend das Geraet in der Tasche liegt, erfaehrt
            das jeder, der es in der Hand haelt (gemessen, 1562ae).

            DIESE ZEILE BLEIBT — und zwar dauerhaft, nicht bis zu einem naechsten
            Ereignis. Sie stand hier zuerst mit einem Wartepunkt („faellt weg,
            sobald 1605 gebaut und gemessen ist"). Beides ist eingetreten: 1605
            legt hinter jeder Sperre alles stumm, und der Pruefer hat am ECHTEN
            Zugaenglichkeits-Baum von Chromium gemessen, dass das auch einen
            Live-Bereich trifft, der erst WAEHREND der Sperre entsteht (1605h).
            Der Wartepunkt ist damit erfuellt, der Riegel bleibt trotzdem.

            WARUM ER BLEIBT, mit der Einschraenkung dazu (1605h): Gegen einen
            BEDINGUNGS-Fehler ist er KEIN zweiter Riegel — er liest dieselbe Zeile
            `lockOverlayCoversScreen` wie die Stillstellung; faellt die eine,
            fallen beide. Gegen einen MECHANISMUS-Fehler ist er sehr wohl einer:
            traegt `inert`/`aria-hidden` in einem Browser nicht so wie in
            Chromium, haelt er weiter, weil er gar nicht erst zeichnet. Und
            gemessen ist NUR Chromium — Firefox und WebKit sind auf der
            Pruef-Maschine nicht installiert. Er kostet eine Zeile.

            KEINE NEUE AUFLOESE-BEDINGUNG. Kein „faellt weg, sobald WebKit
            gemessen ist". Eine Zeile mit Verfallsdatum wird von allein falsch und
            holt niemand ab — genau das ist hier passiert, in dieser Datei, an
            dieser Stelle. Wer den Riegel doch ausbauen will, entscheidet das dann
            und mit dem Stand von dann, nicht auf Zuruf einer alten Zeile.

            live-region-ok: bewusster Sperr-Riegel (S16) — der Banner kommt mit dem
            Entsperren, also mit dem Wechsel des ganzen Bildschirms (1745d). */}
        {!lockOverlayCoversScreen && <GuardianCertBanner />}
        {/* 1979 (P18/P14): Ein Verwalter hat etwas eingestellt, das diese
            Fassung nicht anzeigen kann, und zwar fuer eine Kategorie, fuer die
            es hier gar keinen Bildschirm gibt — dann steht es app-weit, weil
            es sonst nirgends stehen koennte (0.1.89). Hat die Kategorie einen
            Bildschirm, steht der Satz DORT im Sperr-Kasten und dieser Eintrag
            bleibt leer; nie an beiden Stellen zugleich.

            HINTER DER SPERRE BLEIBT ER WEG (S16) — dieselbe Zeile wie beim
            Nachbarn darueber: „Dein Verwalter hat etwas eingestellt" verraet,
            dass dieser Mensch einen Verwalter hat, und ein Live-Bereich wird
            im Vorlese-Baum auch dann angesagt, wenn er optisch verdeckt ist
            (gemessen 1562ae). Er kostet eine Zeile.

            live-region-ok: bewusster Sperr-Riegel (S16) — der Eintrag kommt mit
            dem Entsperren, also mit dem Wechsel des ganzen Bildschirms (1745d). */}
        {!lockOverlayCoversScreen && <GuardianSettingTooOldBanner />}
      </BannerRow>
      {/* 1966af: `overflow-y-clip` — was ein Bildschirm nach oben über seinen
          Bereich hinaus zeichnet, wird abgeschnitten, statt über der Zeile zu
          liegen; rollen lässt sich der Bereich dadurch nicht (anders als mit
          `hidden`). Was fest am Fenster hängt, hält `--banner-row-bottom`
          von der Zeile fern (`app/lib/banner-row-inset.ts`). */}
      <div className="flex-1 min-h-0 relative overflow-y-clip" data-screen-host>
      {/* 1059: Die Bildschirme liegen in eigenen Stuecken und werden erst beim
          ersten Zeigen geholt. EINE Suspense-Grenze um den ganzen Block — alles
          Boot-Kritische (Sperre, Anruf, Update-Zwang, Meldungen) steht bewusst
          DARUEBER und bleibt sichtbar, waehrend ein Bildschirm noch kommt.
          Der Rueckfall ist absichtlich leer: der Wechsel ist im Normalfall
          unsichtbar kurz, ein aufblitzender Ladekringel waere unruhiger als
          nichts. Wer laenger warten muss, sieht die stehende Kopfzeile. */}
      {/* Die Fehler-Grenze liegt AUSSEN um das Nachladen: schlaegt ein
          Bildschirm-Stueck endgueltig fehl, bekommt der Nutzer hier einen Satz
          und einen Knopf — statt der app-weiten Entwickler-Fehlerseite.
          3200: a screen that crashes in its own render is caught here too;
          its way out is the start page (none when the start page crashed). */}
      <ScreenLoadBoundary
        resetKey={currentScreen}
        onHome={currentScreen === "dashboard" ? undefined : () => setCurrentScreen("dashboard")}
      >
      <Suspense fallback={<div className="min-h-dvh" aria-busy="true" aria-live="polite" />}>
        {/* 4433g: commits with the screen, i.e. once its piece is loaded (0.136). */}
        <ScreenStanding key={currentScreen} screen={currentScreen} />
        {currentScreen === "dashboard" && (
          <DashboardScreen
            chatUnreadCount={totalUnread}
            kreisUnreadCount={groupUnread}
            onNavigate={(target) => {
              // 3642bf: a tile the person tapped claims the screen like a deep
              // link — the start effect (async, it waits for the boot's answers)
              // and a remembered spot no longer throw them back to the start
              // page when the tap came first (measured: a tap during the start
              // landed on Kreis and was reset to the start page).
              screenClaimedRef.current = true;
              if (target === "menschen") setCurrentScreen("menschen");
              else if (target === "calendar") setCurrentScreen("calendar");
              else if (target === "kreis") setCurrentScreen("kreis");
              else if (target === "diary") setCurrentScreen("diary");
              else if (target === "passwords") setCurrentScreen("passwords");
              else if (target === "cooking") setCurrentScreen("cooking");
              else if (target === "community") setCurrentScreen("spaces");
              else if (target === "discover") setCurrentScreen("discover");
              else if (target === "world") setCurrentScreen("world");
              else if (target === "cloud") setCurrentScreen("cloud");
              else if (target === "money") setCurrentScreen("money");
            }}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
            onOpenWeather={() => setCurrentScreen("weather")}
          />
        )}

        {/* 4873m: a chat opened from Menschen stands in the Menschen frame below. */}
        {screenOpen && currentScreen === "chatConversation" && activeChatData && !chatInMenschen && chatScreenNode}

        {screenOpen && currentScreen === "profile" && (
          <ProfileScreen
            onBack={() => goBack("dashboard")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
            onResetAccount={async () => {
              // 6051h: the card „Daten löschen“ moved from the Wolke to the
              // bottom of the profile, so the handler goes to ProfileScreen.
              // Aufgabe 19: Konto-Reset wipet alles und lädt neu — der Mount-Effect
              // erzeugt anschließend silent eine neue Identität.
              // Aufgabe 74 / 903: VOR dem Wipe bei allem verabschieden, woran das
              // Konto hängt — Kontakte, Häuser, und was später dazukommt. Welche
              // Kanäle das sind, steht an EINER Stelle (`account-farewell.ts`);
              // hier wird nur ausgelöst. Danach ist alles lokal weg, es gäbe
              // nichts mehr, wovon man sich verabschieden könnte.
              //
              // 2099b: DER WIPE SELBST IST `wipeLocalAccount()` — hier stand bis
              // jetzt eine ABSCHRIFT davon. Sie war 1137a als „identisch" angelegt
              // (account-deletion.ts), dieser Aufrufer wurde aber nie umgestellt,
              // und dann trat genau ein, wovor eine Abschrift immer steht: sie
              // blieb stehen, während das Original weiterging (**A22**). Es fehlten
              // `clearStorageMirror()` und `clearIdbMirror()`, und die stehen im
              // Original AWAITED VOR allem anderen, weil die Boot-Rückholung das
              // bewusst gelöschte Konto sonst aus dem nativen Spiegel zurückspielt
              // (storage-mirror.ts). Gemessen 2099c: in der Tauri-/Android-Hülle
              // stand das gelöschte Konto beim nächsten Start wieder da. Online
              // heilt es sich über die eigene 410-Antwort in der zweiten Runde —
              // OHNE Netz blieb es liegen (**R6**).
              //
              // 2941f: THE FAREWELL GOES BEFORE THE REQUEST. `/account/delete`
              // closes this device's sockets (`pushAccountDeletedAndClose`) and
              // takes its bearer along, so a farewell after the answer only got
              // out over what happened to be open. 2941bj: but not before the
              // deletion is certain — `deleteAccountOnServer` calls it only
              // after signing succeeded and the server answered, so a cancelled
              // prompt or no network announces nothing. Said once per session —
              // a retry after a failed call does not say it a second time.
              const myDeviceId = identity?.deviceId;
              const result = await deleteAccountOnServer({
                beforeSend: async () => {
                  if (!myDeviceId || farewellSaidRef.current) return;
                  farewellSaidRef.current = true;
                  await sayFarewell({ manager, myDeviceId });
                },
              });
              if (!result.ok) return result;
              // 2942: the inbox socket too — open, it could still deliver a
              // frame whose handler writes back between the wipe and the reload.
              try { (window as any).__aregolandWs?.close?.(); } catch {}
              manager.disconnectAll();
              // 3301 (H5f): the page is always the main identity, so the
              // server deletes the account (a profile is deleted on its card).
              await wipeLocalAccount();
              window.location.reload();
              return result;
            }}
          />
        )}
        {screenOpen && currentScreen === "qrcode" && (
          <QRCodeScreen
            onBack={() => goBack("dashboard")}
            initialMode={qrCodeMode}
            onOpenProfile={() => navigateTo("profile")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
            onJoinSpace={(code) => {
              // 328d: Haus-Einladung aus dem allgemeinen Scanner → SpacesScreen
              // wickelt den Beitritt über seine eigene Einlöse-Logik ab.
              setPendingSpaceInvite(code);
              setCurrentScreen("spaces");
            }}
          />
        )}
        {screenOpen && currentScreen === "settings" && (
          <SettingsScreen
            onBack={() => goBack("dashboard")}
            notificationDeepLink={settingsDeepLink}
            onNotificationDeepLinkConsumed={() => setSettingsDeepLink(null)}
            reopenPage={settingsReopen}
            onReopenPageConsumed={() => setSettingsReopen(null)}
            onOpenPageChange={noteSettingsOpen}
            onOpenPast={() => { setCalendarEntryLink({ kind: "past" }); setCurrentScreen("calendar"); }}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenHelp={openHelp}
            onOpenDevices={openDevices}
            onScanQRCode={navigateToQrScan}
            onContactAdded={() => { setContactsVersion((v) => v + 1); setChatListVersion((v) => v + 1); }}
          />
        )}
        {screenOpen && currentScreen === "help" && (
          <HelpScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
          />
        )}
        {/* 4873m (0.1.120): Menschen on the column frame — level 1 the people,
            level 2 a chat opened from them, level 3 (or 2) the contact details
            as a window. One place in the tree for both screens, so the list
            stays mounted while a chat opens beside it. */}
        {screenOpen && menschenFramed && (
          <>
            <ColumnFrame
              module="menschen"
              unsaved={menschenReplace.unsaved}
              levels={[
                { id: "list", title: i18n.t("menschen.title"), node: menschenNode },
                ...(chatInMenschen && chatScreenNode ? [{ id: "chat", key: activeChatData?.id, title: activeChatData?.name ?? "", node: chatScreenNode }] : []),
                ...(contactInMenschen && contactDetailNode ? [{ id: "contact", key: contactDetail?.id, title: contactDetail?.name ?? "", node: contactDetailNode }] : []),
              ]}
            />
            {menschenReplace.dialog}
          </>
        )}
        {screenOpen && currentScreen === "groupProfile" && groupProfileData && identity && (
          <GroupProfileScreen
            groupId={groupProfileData.groupId}
            myDeviceId={kreisDeviceId(groupProfileData.groupId) ?? identity.deviceId}
            onBack={() => goBack(groupProfileData.from ?? "menschen")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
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
                  time: clockStamp(),
                  sortKey: Date.now(), unreadCount: 0,
                });
                openChat(meta.id, {
                  id: meta.id, name: meta.name, avatarUrl: meta.avatar ?? '',
                  isGroup: true, roomId: meta.id,
                });
              }
            }}
            onStartCall={(type, onLateReason) => {
              const gid = groupProfileData.groupId;
              const members = loadGroupMembers(gid);
              const meta = loadGroupMeta(gid);
              // Der Grund geht zurück ans Gruppen-Profil und steht dort unter
              // der Knopf-Reihe (`0 App Module.md` 0.1.56).
              return startGroupCall({
                memberDeviceIds: members.map((m) => m.deviceId),
                contextName: meta?.name ?? i18n.t("groupCall.fallbackName"),
                mediaType: type,
                groupId: gid,
              }, onLateReason);
            }}
            onOpenMember={(member) => openGroupMemberChat(groupProfileData.groupId, member)}
            onGroupLeft={() => {
              // Geräumt hat schon `removeGroupForMe` (11.26) — inklusive des
              // Chat-Eintrags. Hier bleibt nur, die Liste neu zu lesen und den
              // Schirm zu verlassen, auf dem die Gruppe stand.
              setChatListVersion((v) => v + 1);
              const back = groupProfileData.from ?? "menschen";
              setGroupProfileData(null);
              setCurrentScreen(back);
            }}
            onMemberAdded={(member) => {
              void sendGroupEventToMembers(groupProfileData.groupId, {
                action: 'member_added',
                member,
              });
            }}
            onMemberRemoved={(deviceId, ownerHandover) => {
              const me = kreisIdentity(groupProfileData.groupId);
              const isSelf = !!me && deviceId === me.deviceId;
              void sendGroupEventToMembers(groupProfileData.groupId, {
                action: isSelf ? 'left' : 'member_removed',
                memberDeviceId: deviceId,
                // 2950n: the owner's leave carries her signed handover (card 11.41).
                ...(isSelf && ownerHandover ? { ownerHandover } : {}),
              });
            }}
            onMetaUpdated={publishGroupMeta}
          />
        )}
        {screenOpen && currentScreen === "family" && (
          <FamilyTab
            onBack={() => goBack("kreis")}
            t={i18n.t.bind(i18n)}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
            initialChildId={familyInitialChildId}
            initialShowAddChild={familyInitialShowAddChild}
          />
        )}
        {screenOpen && currentScreen === "calendar" && (
          <CalendarScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
            miniChatDeepLink={alltagDeepLink}
            onMiniChatDeepLinkConsumed={() => setAlltagDeepLink(null)}
            notificationDeepLink={calendarDeepLink}
            onNotificationDeepLinkConsumed={() => setCalendarDeepLink(null)}
            entryDeepLink={calendarEntryLink}
            onEntryDeepLinkConsumed={() => setCalendarEntryLink(null)}
            circleCreatePreset={circleCreatePreset}
            onCircleCreatePresetConsumed={() => setCircleCreatePreset(null)}
            onCircleEventSaved={(ev) => { if (circleBring.current) { circleBring.current.saved = true; circleBring.current.invitees = (ev.invitees ?? []).map((i) => i.deviceId); } }}
            onOpenContact={(deviceId) => {
              const stored = loadContacts().find((c) => c.deviceId === deviceId);
              if (!stored) return;
              setContactDetail({
                id: deviceId,
                name: stored.displayName,
                avatar: "",
                categories: [],
                type: "individual",
                ...(getContactNote(deviceId) ?? {}),
              });
            }}
            onCircleCreateDone={() => {
              // Die Maske aus dem Kreis ist zu — zurück auf ihre Gruppen-Karte.
              // Ohne gemerkte Gruppe (Alt-Zustand) bleibt der Nutzer schlicht im
              // Alltag: eine Rückkehr ins Nichts wäre schlimmer als keine.
              if (!circleReturnGroupId) return;
              // Am Umzugs-Buch nachfragen (1414): der gemerkte Zettel ist der
              // eine Ort, den der Gruppen-Umzug NICHT mit umschreibt — er liegt
              // im Bildschirm-Zustand und ist ihm unbekannt. Ist die Gruppe
              // inzwischen umgezogen, zeigte er auf eine Kennung, zu der es
              // keine Karte mehr gibt, und die Rückkehr landete auf einer
              // zugeklappten Liste.
              setKreisInitialOpenGroupId(currentGroupId(circleReturnGroupId));
              const bring = circleBring.current;
              circleBring.current = null;
              if (bring?.saved) setKreisBringList({ groupId: currentGroupId(bring.groupId), title: bring.title, items: bring.items, ...(bring.invitees ? { invitees: bring.invitees } : {}) });
              setCircleReturnGroupId(null);
              setCurrentScreen("kreis");
            }}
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
              const contact = loadContacts().find((c) => c.deviceId === peerId);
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
        {screenOpen && currentScreen === "spaces" && (
          <SpacesScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenSpacesSettings={() => openGearSettings("gear-spaces")}
            onOpenHelp={openHelp}
            deepLink={spaceDeepLink}
            onDeepLinkConsumed={() => setSpaceDeepLink(null)}
            initialInvite={pendingSpaceInvite}
            onInviteConsumed={() => setPendingSpaceInvite(null)}
            onOpenSpaceChange={noteSpacesOpen}
            onOpenTaskDiscussion={(containerId, messageId) => {
              // 1160b — Klick auf eine task_discussion_marker-Pille im Raum-Chat.
              // Springt in den Alltag-Tab und hebt den Kommentar in der
              // Container-Bubble hervor (gleiches Muster wie ChatScreen 1155d).
              setAlltagDeepLink({ containerId, messageId });
              setCurrentScreen("calendar");
            }}
          />
        )}
        {screenOpen && currentScreen === "discover" && !isScreenFskBlocked("discover") && (
          <DiscoverScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
            onOpenDiscoverSettings={() => {
              // 385j: the gear — Einstellungen › Entdecken, „Kategorien" open;
              // back returns here along the trail.
              setSettingsDeepLink({ submenu: "discover-categories", nonce: Date.now() });
              navigateTo("settings");
            }}
          />
        )}
        {screenOpen && currentScreen === "world" && (
          <WorldScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenWorldSettings={() => openGearSettings("gear-world")}
            onOpenHelp={openHelp}
          />
        )}
        {/* 609: Kreis — Prototyp mit Beispiel-Daten (Familie & Freunde). */}
        {screenOpen && currentScreen === "kreis" && (
          <KreisScreen
            initialOpenGroupId={kreisInitialOpenGroupId}
            onInitialOpenGroupConsumed={() => setKreisInitialOpenGroupId(null)}
            initialFoodOffer={kreisFoodOffer}
            onInitialFoodOfferConsumed={() => setKreisFoodOffer(null)}
            initialRecipeShare={kreisRecipeShare}
            onInitialRecipeShareConsumed={() => setKreisRecipeShare(null)}
            initialBringList={kreisBringList}
            onInitialBringListConsumed={() => setKreisBringList(null)}
            onOpenGroupChange={noteKreisOpenGroup}
            initialOpenKids={kreisInitialOpenKids}
            onInitialOpenKidsConsumed={() => setKreisInitialOpenKids(false)}
            onStartGroupCall={startGroupCall}
            onJoinGroupCall={joinRunningGroupCall}
            onGroupMetaUpdated={publishGroupMeta}
            onRemoveGroup={(groupId) => {
              // Derselbe Weg wie „Gruppe verlassen" im Gruppen-Profil (4.15):
              // erst das `left`-Event an die verbleibenden Mitglieder (es baut
              // seine Empfänger aus der Mitglieder-Liste, die gleich fällt),
              // dann die eine Aufräum-Stelle (11.26).
              // 2950n: the owner who removes a group others are still in hands
              // it over first — here without a pick, so to the default successor
              // (longest in, adults first; card 11.41). Signed BEFORE the
              // teardown, which takes meta and members away. If it cannot be
              // signed, the group goes as before: without an owner.
              void (async () => {
                // 3301 (H5c): the identity the group knows — read before the teardown.
                const me = kreisIdentity(groupId);
                let ownerHandover: Awaited<ReturnType<typeof buildOwnerHandover>> = null;
                if (me && (await groupOwnership(groupId, me.deviceId)).mine) {
                  const next = defaultSuccessor(groupId, me.deviceId);
                  if (next) ownerHandover = await buildOwnerHandover(groupId, me.deviceId, next.deviceId).catch(() => null);
                }
                removeGroupForMe(groupId, () => {
                  if (!me) return;
                  void sendGroupEventToMembers(groupId, {
                    action: 'left', memberDeviceId: me.deviceId,
                    ...(ownerHandover ? { ownerHandover } : {}),
                  });
                });
                setChatListVersion((v) => v + 1);
              })();
            }}
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenKreisSettings={() => openGearSettings("gear-kreis")}
            onOpenHelp={openHelp}
            identity={identity}
            onOpenGroupChat={(chat) =>
              openChat(chat.id, {
                id: chat.id,
                name: chat.name,
                avatarUrl: chat.avatarUrl,
                isGroup: true,
                roomId: chat.roomId,
              })
            }
            onOpenPersonChat={(deviceId, displayName) => {
              // Normaler 1:1-Chat mit der Person (Kind/Verwalter) — derselbe Chat
              // wie in Menschen auf die Person tippen (kein separater Raum).
              if (!identity) return;
              const rid = deriveRoomId(identity.deviceId, deviceId);
              const persisted = loadPersistedChats().find((c) => c.id === deviceId);
              if (persisted) {
                openChat(deviceId, {
                  id: persisted.id, name: persisted.name, avatarUrl: persisted.avatarUrl,
                  isGroup: false, roomId: persisted.roomId,
                });
              } else {
                savePersistedChat({
                  id: deviceId, name: displayName, avatarUrl: '',
                  isGroup: false, lastMessage: '', roomId: rid,
                  time: clockStamp(),
                  sortKey: Date.now(), unreadCount: 0,
                });
                openChat(deviceId, {
                  id: deviceId, name: displayName, avatarUrl: '',
                  isGroup: false, roomId: rid,
                });
              }
            }}
            onGroupCreated={handleGroupCreated}
            onRetryInvite={retryGroupInvite}
            onOpenGroupProfile={(groupId) => handleOpenGroupProfile(groupId, "kreis")}
            onOpenCalendar={(target, groupId) => {
              // Eine Zeile der Gruppen-Karte verspricht „Termin … öffnen". Ohne
              // Ziel landete der Tap im Alltag von HEUTE — ein Termin an einem
              // anderen Tag war über die Gruppe damit gar nicht erreichbar.
              // Jetzt trägt jede Zeile ihr Ziel mit und schlägt es auf.
              // 4220r: opened from a group's row, the Alltag is again only the
              // transit stop (11.29) — closing the entry goes back to the group.
              const circle = groupId && target && target.kind !== "day" ? { circle: true as const } : {};
              setCalendarDeepLink(
                // 4699 (card 0.1.121): its creator taps a group appointment — „Termin bearbeiten" at once.
                target?.kind === "event" ? { date: target.date, eventId: target.eventId, ...circle, ...(target.edit ? { edit: true as const } : {}) }
                : target?.kind === "day" ? { date: target.date }
                : null,
              );
              setCalendarEntryLink(
                target?.kind === "task" ? { kind: "task", id: target.taskId, date: target.date, ...circle }
                : target?.kind === "list" ? { kind: "list", id: target.listId, ...circle }
                : null,
              );
              setCircleReturnGroupId("circle" in circle && groupId ? groupId : null);
              setCurrentScreen("calendar");
            }}
            onCreateCircleEvent={(inviteeIds, includeSelf, groupId, preset) => {
              // Die Zuweisung liefert immer mindestens einen Zuständigen — mich
              // selbst oder ein Mitglied (5.66). Darum ohne Längen-Prüfung: nur
              // ich ausgewählt heisst „nicht geteilt", nicht „nichts anlegen".
              setCircleCreatePreset({ kind: "event", memberIds: inviteeIds, includeSelf, groupId, ...(preset ? { event: preset } : {}) });
              circleBring.current = preset?.bring ? { groupId, ...preset.bring, saved: false } : null;
              setCircleReturnGroupId(groupId);
              setCurrentScreen("calendar");
            }}
            onCreateCircleTask={(memberIds, includeSelf, groupId) => {
              // 4115t: made in a group — the task remembers it (Sichtbarkeit).
              setCircleCreatePreset({ kind: "task", memberIds, includeSelf, groupId });
              setCircleReturnGroupId(groupId);
              setCurrentScreen("calendar");
            }}
            onCreateCircleList={(memberIds, includeSelf, groupId) => {
              setCircleCreatePreset({ kind: "list", memberIds, includeSelf, groupId });
              setCircleReturnGroupId(groupId);
              setCurrentScreen("calendar");
            }}
            onManageChildren={(childId) => {
              setFamilyInitialChildId(childId ?? null);
              setFamilyInitialShowAddChild(false);
              setCurrentScreen("family");
            }}
            onAddChild={() => {
              setFamilyInitialChildId(null);
              setFamilyInitialShowAddChild(true);
              setCurrentScreen("family");
            }}
            /* Der normale Einstieg im Kreis: „Familie & Kinder" ohne Vorauswahl
               — weder ein Kind aufgeschlagen noch der Verknüpfungs-QR (1596).
               Gleiche Bewegung wie `onLinkGuardian`, aber ein eigener Name:
               eine Verwalter-Seite zu öffnen ist etwas anderes, als ein Kind
               seinen Verwalter suchen zu lassen. */
            onOpenFamily={() => {
              setFamilyInitialChildId(null);
              setFamilyInitialShowAddChild(false);
              setCurrentScreen("family");
            }}
            onLinkGuardian={() => {
              setFamilyInitialChildId(null);
              setFamilyInitialShowAddChild(false);
              setCurrentScreen("family");
            }}
          />
        )}
        {/* Tagebuch — private Einträge, nur auf diesem Gerät und den eigenen (Karte 12). */}
        {/* Tresor — Passwörter und 2FA-Codes, nur auf den eigenen Geräten (Karte 13). */}
        {screenOpen && currentScreen === "passwords" && (
          <PasswordsScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
          />
        )}
        {/* Kochen — own recipes, saved filters, cooking mode (0.1.106, card 5.61). */}
        {screenOpen && currentScreen === "cooking" && (
          <CookingScreen
            key={cookingStart?.nonce ?? "cooking"}
            initialView={cookingStart?.view}
            initialRecipeId={cookingStart?.recipeId}
            onBack={() => { setCookingStart(null); goBack("dashboard"); }}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
          />
        )}
        {screenOpen && currentScreen === "diary" && (
          <DiaryScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
          />
        )}
        {screenOpen && currentScreen === "cloud" && (
          <CloudScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenCloudSettings={() => openGearSettings("gear-cloud")}
            onOpenHelp={openHelp}
            initialNestView={pendingCloudNest}
            onInitialNestViewConsumed={() => setPendingCloudNest(null)}
            nestDeepLink={cloudNestDeepLink}
            onNestDeepLinkConsumed={() => setCloudNestDeepLink(null)}
            folderLink={cloudFolderLink}
            onFolderLinkConsumed={() => setCloudFolderLink(null)}
            nestPairRequest={cloudNestPair}
            onNestPairRequestConsumed={() => setCloudNestPair(null)}
          />
        )}
        {screenOpen && currentScreen === "weather" && (
          <WeatherScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
          />
        )}
        {screenOpen && currentScreen === "money" && !isScreenFskBlocked("money") && (
          <MoneyScreen
            onBack={() => goBack("dashboard")}
            onOpenProfile={() => navigateTo("profile")}
            onOpenQRCode={() => navigateTo("qrcode")}
            onOpenSettings={() => navigateTo("settings")}
            onOpenHelp={openHelp}
          />
        )}
      </Suspense>
      </ScreenLoadBoundary>

      {/* 343b: Dialog auf eine eingehende Kontakt-Empfehlung („Teilen"). */}
      <AfterPaint><ContactShareDialog
        share={contactShareDetail}
        onClose={() => { setContactShareDetail(null); setContactShareResult(null); }}
        onRequest={handleRequestContactShare}
        onDismiss={handleDismissContactShare}
        result={contactShareResult}
      /></AfterPaint>

      {/* 3400: „In der App öffnen" von einer öffentlichen Seite — erst mit Identität (die Kopie wird mit der AL-ID unterschrieben). */}
      {OPENED_WITH_PAGE_REPORT && <AfterPaint><PageReportHandover ready={!!identity} /></AfterPaint>}

      {/* 864: Dialog auf eine eingehende Freigabe („X möchte … mit dir teilen"). */}
      <AfterPaint><PendingShareDialog
        share={pendingShareDetail}
        onClose={() => setPendingShareDetail(null)}
        onAccept={handleAcceptPendingShare}
        onDecline={handleDeclinePendingShare}
      /></AfterPaint>

      {/* 328: Dialog auf einen geöffneten Kontakt-Teilen-Link (`?qr=…`). */}
      <AfterPaint><ContactLinkDialog
        payload={linkContactPayload}
        onClose={() => setLinkContactPayload(null)}
        onAdded={() => {
          // No toast: the dialog stays and shows its own confirmation
          // (`0 App Module.md` 0.1.56).
          setContactsVersion((v) => v + 1);
          setChatListVersion((v) => v + 1);
        }}
      /></AfterPaint>

      {/* 405f: Vorschau-Dialog auf einen geöffneten Theme-Teilen-Link (`?theme=…`). */}
      <AfterPaint><ThemeLinkDialog config={linkTheme} onClose={() => setLinkTheme(null)} /></AfterPaint>

      {/* 1094b: „Deine AL-ID wurde getauscht" — steht auf App-Ebene, weil die
          Meldung beim Anmelden kommt und den Menschen erreichen muss, egal auf
          welchem Bildschirm er gerade ist. Holt sich alles selbst (Speicher +
          Ereignis); von hier kommt nur der Weg in die Hilfe für den Widerspruch. */}
      <AfterPaint><AlIdForcedNoticeDialog /></AfterPaint>

      {/* 343a: Antwort-Dialog auf eine eingehende Kontakt-Anfrage. */}
      <AfterPaint><ContactRequestDialog
        request={contactRequestDetail}
        onClose={() => { setContactRequestDetail(null); setContactRequestResult(null); }}
        onAccept={handleAcceptContactRequest}
        onReject={handleRejectContactRequest}
        onBlock={handleBlockContactRequest}
        result={contactRequestResult}
      /></AfterPaint>

      {/* 1201: App-Level ContactDetailModal — Avatar-Tap auf Person aus
          MenschenScreen öffnet dieses Modal. Aktionen aus dem Modal
          (Chat, Anruf, Blockieren, Entfernen) routen an die App-Handler. */}
      {contactDetail && !contactInMenschen && contactDetailNode}

      {/* 869: Neuverbinden-Abfrage — „was willst du zurückholen?". Zeigt sich
          nur auf einem frisch mit dem Profil verbundenen Gerät und hält den
          Bestand zurück, bis der Nutzer gewählt hat. Während des Onboardings
          bewusst NICHT: dort läuft die Kopplung selbst noch (die Frage kommt
          nach dem Neustart, den die Kopplung ohnehin auslöst). */}
      {!showOnboarding && !appLocked && <AfterPaint><RestoreChoiceDialog /></AfterPaint>}

      {/* 5356cq: „warst du das?" — a copy of the Konto-Rettung fetched for a new
          device, or a new recovery key made without the old one on another own
          device. A window that goes only with an answer (Aras Q1370). */}
      {!showOnboarding && !appLocked && <AfterPaint><RecoveryAskDialog /></AfterPaint>}

      </div>
    </div>
    </LockShield>

    {/* ── Ab hier steht alles ÜBER jeder Sperre (1605) ───────────────────────
        Diese Ebenen liegen seit jeher über den Sperr-Schirmen (z-[80] bis
        z-[300]) und bleiben darum AUSSERHALB von `LockShield`: sie
        stillzulegen hieße, eine sichtbare Oberfläche unbedienbar zu machen.
        Sie standen bis 1605 mitten im App-Rumpf; dort hätte die Stillstellung
        sie mitgenommen — ein klingelnder Anruf, den niemand annehmen kann, und
        ein Update-Zwang über einer Sperre, der die einzige Tür aus einer
        veralteten Fassung zuhält. Beides wäre schlimmer als der Befund.

        Dass ein gesperrtes Gerät einen Anruf zeigt und annehmen lässt, bleibt
        so — Aras, 1605g. Was dabei ZU SEHEN ist, entscheidet der Nutzer über
        „Anruf: wer anruft"; darum bekommt der Anruf-Streifen `locked` mit. */}
    {/* 1261c: Native-APK-Update via Play Store + Grace-Period (nur Android). */}
    <NativeUpdateRequiredScreen covered={deviceLocked} />

    {/* In-App Toast-Benachrichtigung — Host des zentralen Toast-Bausteins */}
    <AppToastHost />

    {/* 955: Angenommen heißt Anruf — nicht Startseite mit Streifen obendrüber.
        Sobald der Nutzer „Annehmen" getippt hat (an der Handy-Benachrichtigung
        oder im Banner), füllt das Anruf-Fenster den Bildschirm und zeigt den
        Verbindungsaufbau dort. Aras: „bei drucken auf Annehmen ein Anrufs
        Fenster sofort angezeigt wird, nicht App Startseite, dann der Anruf
        selbst." Beim Kaltstart steht dieser Zustand schon vor dem ersten Bild
        (bootConnectingCall), es blitzt also nichts anderes auf.
        Es KLINGELT hier nichts mehr — darum bleibt der Banner (mit Annehmen/
        Ablehnen/Vorlage) genau das, was er war: die Meldung über einen Anruf,
        über den der Nutzer noch nicht entschieden hat. */}
    {connectingCall && (
      <AfterPaint><CallOverlay
        locked={lockOverlayCoversScreen}
        callState="connecting"
        activeSince={null}
        callType={connectingCall.callType}
        contactName={connectingCall.chatName}
        contactAvatar={connectingCall.chatAvatar}
        onAccept={() => {}}
        onReject={cancelConnectingCall}
        onHangup={cancelConnectingCall}
        localStream={null}
        remoteStream={null}
        instant
      /></AfterPaint>
    )}

    {/* Globaler Incoming-Call-Banner — zeigt an wenn Chat nicht offen ist.
        955: Nur für einen Anruf, über den noch NICHT entschieden ist. Der
        gerade angenommene liegt als Anruf-Fenster darüber; sein Banner (mit
        Klingelton und zweitem „Annehmen") wäre dort nur Rückschritt. Ein
        ANDERER Anruf klingelt weiter ganz normal — der Banner liegt mit
        z-[200] über dem Fenster, sonst käme ein zweiter Anrufer während des
        Aufbaus weder zu sehen noch zu hören. */}
    {/* 1745at: Die Ansage des Anruf-Fensters steht HIER, bevor ein Anruf
        beginnt — das Fenster selbst wird erst mit dem Anruf eingehängt, und ein
        Ansage-Bereich, der mit hereinkommt, bleibt stumm (0.1.64). Außerhalb der
        Sperr-Abschirmung wie der Streifen; den Namen nimmt der Baustein hinter
        einer Sperre selbst heraus (S16). Nicht bedingt einhängen. */}
    <CallAnnouncer locked={lockOverlayCoversScreen} />
    <IncomingCallBanner
      locked={lockOverlayCoversScreen}
      incomingCall={incomingCall && incomingCall.roomId !== connectingCall?.roomId ? incomingCall : null}
      onAccept={acceptIncomingCall}
      onReject={rejectIncomingCall}
      onRejectWithMessage={rejectIncomingCallWithMessage}
      acceptError={incomingCallError}
    />

    {/* Gruppen-Anruf (11.12): laufender Mesh-Call — gleiche Oberfläche wie
        der Haus-Anruf, App-weit gerendert (Kreis, Gruppen-Chat, Profil). */}
    {groupCallState !== "idle" && identity && (
      <AfterPaint><SpaceCallOverlay
        locked={lockOverlayCoversScreen}
        callState={groupCallState}
        activeSince={groupCallManagerRef.current?.getActiveSince() ?? null}
        mediaType={groupCallMediaType}
        spaceName={groupCallName}
        participants={groupCallParticipants}
        localStream={groupCallLocalStream}
        localScreenStream={groupCallLocalScreenStream}
        isScreenSharing={groupCallIsScreenSharing}
        reconnecting={groupCallReconnecting}
        callError={groupCallError}
        cameraProblem={groupCallCameraProblem}
        micLoss={groupCallMicLoss}
        screenProblem={groupCallScreenProblem}
        moderatorIds={groupCallModeratorIds}
        myDeviceId={identity.deviceId}
        guestIds={groupCallGuestIds}
        asGuest={groupCallAsHouseGuest}
        // 5058 (11.12): the split for 3 and 4 with the own tile „Du".
        ownTile
        // 2956 (0.1.93): the cascade with the snapshot that came with the call
        // key — my nickname and a contact still win, then the sender's own
        // name, then AL-ID, never the device ID.
        getDisplayName={(deviceId) => {
          const label = resolvePeerLabel(deviceId, callPeerName(deviceId));
          return label && label !== deviceId ? label : i18n.t("call.unknownCaller");
        }}
        readAudioLevels={() => groupCallManagerRef.current?.participantAudioLevels() ?? Promise.resolve(new Map())}
        onLeave={() => {
          // 5530hp: hung up myself — no way back.
          if (guestCallRef.current) { guestCallRef.current = null; guestCallGone(); }
          void groupCallManagerRef.current?.leave();
        }}
        onToggleMic={() => groupCallManagerRef.current?.toggleMic() ?? false}
        onToggleCamera={() => groupCallManagerRef.current?.toggleCamera() ?? false}
        onSetCamera={(on) => groupCallManagerRef.current?.setCamera(on) ?? Promise.resolve(false)}
        onSwitchCamera={() => { groupCallManagerRef.current?.switchCamera(); }}
        onToggleScreenShare={() => {
          const mgr = groupCallManagerRef.current;
          if (!mgr) return;
          if (mgr.isScreenSharing()) mgr.stopScreenShare();
          else void mgr.startScreenShare();
        }}
        onMuteRemote={(id) => groupCallManagerRef.current?.muteRemote(id)}
        onKick={(id) => groupCallManagerRef.current?.kick(id)}
      /></AfterPaint>
    )}
    </MotionConfig>
    </AppErrorBoundary>
  );
}
