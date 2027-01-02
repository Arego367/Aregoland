import { replyFromWire, replyOfStored } from "@/app/lib/reply-quote";
import { receivedGroupId } from "@/app/lib/received-group";
import { clockStamp } from "@/app/lib/clock-format";
import { placeReceived, receivedIndex } from "@/app/lib/message-time";
import { acceptGroupAvatar, acceptGroupName } from "@/app/lib/group-avatar";
import { listenEarly } from "@/app/lib/early-events";
import { NO_NAME, wireName } from "@/app/lib/shareable-name";
import { momentWithOwnNameGated, ownNameTo } from "@/app/lib/own-name-gate";
import { useEffect, type MutableRefObject } from "react";
import {
  loadPersistedChats, savePersistedChat,
  isOlderInHistory,
  updateChatLastMessage,
  loadHistory, saveHistory, receiptFromWrite, receiptFromHistory, receiptFromDeletion, type HistoryVerdict,
  incrementChatUnread, clearChatUnread, getTotalUnread,
  type ContactStatus,
  type StoredMessage,
  loadPendingMessages, removePendingMessages, updateMessagesStatus,
  loadPendingFiles, removePendingFiles,
  isGroupMessageQueued, isGroupFileQueued,
  type PendingMessage, type PendingFile,
  bumpPendingMessageAttempts,
  setPendingOrderDeadlines, setPendingFileDeadlines,
  endPendingMessageTrying,
  // 6369: the resend run's own file entries — no read of all file orders per file.
  bumpQueuedFileAttempts, endQueuedFileTrying,
  getRoomsWithPending,
  getContactStatus,
  loadAllPendingFiles,
  identityChatRowFor,
} from "@/app/lib/chats";
import { endRequestsOfGone } from "@/app/lib/chat-removals"; // 7137: `receiptFromDeletion` asks it too
import {
  forgetContactSend,
  loadContactPeerSeq,
  saveContactPeerSeq,
  buildContactDelta,
  getContactRebuilder,
  registerContactRebuilder,
  shouldRequestDeliveryState,
  shouldAnswerDeliveryState,
  markPacketSent,
  wasRecentlySent,
  unmarkPacketSent,
  packetKey,
  packetDueInMs,
} from "@/app/lib/contact-delivery";
import { resendDueInMs, onDoorSendNoted } from "@/app/lib/resend-spacing";
import { createRoomChainGuard } from '@/app/lib/room-chain-guard';
import { createResendRecheck } from "@/app/lib/resend-recheck";
import { askBeforeResend } from "@/app/lib/delivery-ask";
import { externalizeMedia, getChatMediaBlob, fillMissingChatMedia } from "@/app/lib/chat-media";
import {
  loadGroupMembers, loadGroupMeta, saveGroupMeta, addGroupMember, removeGroupMember,
  groupWireMeta, upsertGroupMirror, healGroupMirror, isGroupId, isMemberOfAnyGroup, groupArrival,
} from "@/app/lib/menschen-group-members";
import { retireHeldGroupInvitation, heldGroupInvitation } from "@/app/lib/group-guardian-admission";
import { admitIfGroupMessageFromInvitingGuardian, admitIfInvitedByGuardian, drainHeldGroupInvitations, parkGroupInvitation } from "@/app/lib/group-invitation-apply";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { staggerConnects, preferRooms, staggerNumbers, type ConnectStagger } from "@/app/lib/connect-stagger";
import { groupRemovedByMe, readmitGroup } from "@/app/lib/group-removal";
import { evaluateGroupFounderBinding, founderProofOnlyStampAhead } from "@/app/lib/group-founder-binding";
import { adoptOwnerHandover } from "@/app/lib/group-ownership";
import { dropUncheckableInvitation, noteUncheckableInvitation } from "@/app/lib/group-invite-uncheckable";
import { followGroupMove, mayAnnounceGroupMove } from "@/app/lib/group-move";
import { noteRefusedGroupMove } from "@/app/lib/group-move-refused";
import { isBoundGroupId, isGroupRoomId } from "@/app/lib/room-id";
import { loadIdentity, getSigningKey, getVerwalter, isChildAccount } from "@/app/auth/identity";
import { isProfileShareSenderAuthorized, acceptSharedAlId } from "@/app/lib/profile-share-guard";
import { encodeNotificationTarget } from "@/app/lib/notification-target";
import { targetForChat, targetForKreis, deliverNotificationTarget, claimNotificationTapFor } from "@/app/lib/notification-tap";
import { claimTapOnFileStart, fileStartCategory } from "@/app/lib/file-start-tap";
import { endTransfer, progressTransfer, startTransfer, transferKind } from "@/app/lib/incoming-transfers";
import { storesChangedBy, isKreisNewsArea, KREIS_NEWS_KIDS } from "@/app/lib/kreis-news";
import { noteAndAnnounceKreisNews } from "@/app/lib/kreis-news-notice";
import { CALL_CANCEL_EVENT } from "@/app/lib/boot-call";
import { postAppNotification, appIsInForeground, appIsVisible } from "@/app/lib/app-notification";
import { noteWakeDelivery } from "@/app/lib/wake-marks";
import { noteChatRead, setOpenChatLook } from "@/app/lib/chat-read-sync";
import { loadContacts, updateContactDisplayName, updateContactAlId, clearContactDisplayName } from "@/app/auth/contacts";
import { isDeviceId } from "@/app/auth/crypto";
import {
  buildMyProfileShare,
  getMyProfileUpdatedAt,
  saveSharedContactProfile,
  saveSharedContactAvatar,
  removeSharedContactProfile,
  markContactAccountDeleted,
  isMyProfileDeleted,
  AVATAR_SHARE_MAX,
  getMyAvatarBase64,
  chunkAvatar,
} from "@/app/lib/shared-contact-profiles";
import {
  buildMyDeviceRosterMessage,
  handleIncomingDeviceRoster,
  isRosterPeer,
} from "@/app/lib/device-roster-share";
import { flushGuardianRelayOutbox } from "@/app/lib/guardian-relay-outbox";
import { checkStalledOutboxAccounts } from "@/app/lib/outbox-stall-check";
import { markDeviceSeen } from "@/app/lib/device-last-seen";
import {
  addInvitation,
  answerInvitation,
  loadInvitations,
  updateRsvp,
  handleCalendarInviteCancel,
  removeCalendarPendingByAckIds,
  sendingOfCalendarItem,
  firstInvitationReachedBy,
  flushCalendarPendingQueue,
  registerCalendarContactRebuilders,
} from "@/app/lib/calendar-invitations";
import { chatSending, noteSendingReached } from "@/app/lib/sending-ledger";
import { forgetCopiesOf } from "@/app/lib/send-withdraw";
import { SENDING_RESEND_EVENT, type SendingResendDetail } from "@/app/lib/sending-resend";
import { applyReceivedProposalResponse, applyReceivedRsvp } from "@/app/lib/calendar-events-store";
import {
  loadRestoreAsk,
  loadRestoreGrant,
  clearRestoreGrant,
  isRestoreAskOpen,
  noteIncomingRestoreRequest,
  buildRestorePackets,
  stageRestorePacketFull,
  pruneRestoreOutbox,
  RESTORE_FLUSH_EVENT,
  type RestoreFlushDetail,
} from "@/app/lib/history-restore";
import { deliver } from "@/app/lib/delivery-pipeline";
import { sendDeliveryWake } from "@/app/lib/delivery-push";
import {
  applyResyncInvites,
  applyResyncOwnEvents,
  sendCalendarResyncPackets,
  loadCalendarResync,
  clearCalendarResync,
  pruneCalendarResync,
} from "@/app/lib/calendar-resync";
import { addInboxEntry as addProposalInboxEntry } from "@/app/lib/calendar-proposals";
import {
  DAY_MALFORMED_WHY, parseCalendarInvite, parseCalendarProposal, parseCalendarProposalResponse,
  parseEventAlternativeProposal,
} from "@/app/lib/day-wire-guard";
import { addEventAlternativeProposal } from "@/app/lib/event-alternative-proposals";
import {
  handleTaskInvite,
  handleTaskStatusUpdate,
  handleTaskListInvite,
  handleTaskListItemStatus,
  handleTaskListInviteRevoke,
  handleTaskInviteRevoke,
  handleTaskInviteDecline,
  declineFiled,
  handleTaskApprovalReport,
  handleTaskApprovalDecision,
  flushTaskPendingQueue,
  taskReceiptsReached,
  registerTaskContactRebuilders,
} from "@/app/lib/task-invitations";
import {
  handleRoomTaskUpsert,
  handleRoomTaskRemove,
  handleRoomTaskComment,
  flushRoomTaskPendingQueue,
  removeRoomTasksByAckIds,
} from "@/app/lib/room-task-pending";
import { mirrorTakenRoomTask, roomTaskCommentIds } from '@/app/lib/room-task-devices';
import { FAMILY_ROUND_MALFORMED_WHY, FAMILY_ROUND_NOT_CHILD_WHY, FAMILY_ROUND_NOT_MY_CHILD_WHY } from "@/app/lib/receipt-verdict";
import { POCKET_MONEY_CHILD_NOT_MINE_WHY, POCKET_MONEY_LINE_UNBOUND_WHY, POCKET_MONEY_MALFORMED_WHY, POCKET_MONEY_NO_GUARDIANS_WHY, POCKET_MONEY_NO_IDENTITY_WHY, POCKET_MONEY_NOT_GUARDIAN_WHY, POCKET_MONEY_NOT_IN_ROUND_WHY } from "@/app/lib/receipt-verdict";
import { ROOM_TASK_REFUSED_WHY, HOUSE_CHAT_NOT_YET_WHY, HOUSE_CHAT_REFUSED_WHY, HOUSE_POINTS_NOT_YET_WHY, HOUSE_POINTS_REFUSED_WHY, SHOPPING_DROPPED_WHY, SHOPPING_MALFORMED_WHY, SHOPPING_NOT_MEMBER_WHY } from "@/app/lib/receipt-verdict";
import { handleBookingRelay, bookingRelayActor, bookingRelayFromPeer } from "@/app/lib/booking-sync";
import { flushBookingPendingQueue } from "@/app/lib/booking-pending";
import { sendAllOfOne } from "@/app/lib/line-ready";
import { handleAbsenceRelay, absenceRelayActor, absenceRelayFromPeer } from "@/app/lib/absence-sync";
import { isSameHouseMember } from "@/app/lib/house-co-member";
import { houseRelaySpeaksFor, removeHouseRelaysByAckIds } from "@/app/lib/house-relay-pending";
import { flushAbsencePendingQueue } from "@/app/lib/absence-pending";
import {
  chatClearReceipts, clearPendingChatClear, deleteReceipts, editReceipts, loadChatClearPending, loadDeletePending, loadEditPending,
  removeChatSignalsByAckIds, removeDeletePending, removeEditPending,
  addRestoreAskPending, addRestoreGrantPending, clearRestoreAskPending, loadRestoreAskPending, loadRestoreGrantPending,
  restoreAskReceipts, restoreGrantReceipts, type PendingRestoreAsk, type PendingRestoreGrant,
  addCalendarResyncPending, calendarResyncReceipts, clearCalendarResyncPending, loadCalendarResyncPending, type PendingCalendarResync,
} from "@/app/lib/chat-signals";
import { sendMessageDelete, sendMessageEdit } from "@/app/lib/message-fanout";
import { applyIncomingChatClear, applyIncomingDelete, applyIncomingEdit, applyIncomingGroupDelete, applyIncomingGroupEdit, restoreAskerRoom } from "@/app/lib/chat-signals-receive";
import { handleIncomingWelcome, type MlsWelcomeInner } from "@/app/lib/mls/welcome";
import { loadWelcomePending, addWelcomePending, removeWelcomePending, WELCOME_ADOPTED_EVENT } from "@/app/lib/mls/welcome-pending";
import { groupEventForSend, loadGroupEventPending, removeGroupEventPending } from "@/app/lib/group-event-pending";
import { deriveRoomId } from "@/app/auth/share";
import { legacyRosterAnchors } from "@/app/lib/contact-device-rosters";
import { sendMessageWakeup, clearMessageWakeupThrottle, sendWakeup, nextWakeDueAt } from "@/app/lib/signal/push-wakeup";
import { createResendWaker, resendSpentLocalStore } from "@/app/lib/resend-wake";
import { deliveryNumbers } from "@/app/lib/delivery-rest-rules";
import { firePushTrigger } from "@/app/lib/push-triggers";
import { loadTasks, loadTaskLists, askInTaskSession } from "@/app/lib/tasks";
import { applyReceivedMoment, applyRemoteMomentRevoke, applyMomentReaction, applyMomentComment, applyArchivedMomentReaction, applyArchivedMomentComment, reactionFindsNoMoment, askMomentMedia, autoAskMomentMedia, endMomentPostTrying, fillMomentOriginal, inlineMomentMedia, isMomentCovered, isMomentMediaAsked, isMomentRemoved, loadMomentPending, loadMoments, momentHasMedia, momentInFeed, momentSmallForWire, momentsWaitingOn, removeMomentPending, sendingGroupIdOfMoment, type MomentDoorExit } from "@/app/lib/moments";
import { decideMomentMediaReceive, loadOriginalAlways, MOMENT_MEDIA_ASK_EVENT, MOMENT_MEDIA_PROGRESS_EVENT, momentMediaNumbers, MOMENT_VIDEO_CELLULAR_CHANGED_EVENT } from "@/app/lib/moment-media-receive";
import { subscribeNetworkType } from "@/app/lib/network-type";
import { getNestByteTransport, MOMENT_HELD_PREFIX } from "@/app/lib/nest/nest-byte-transport";
import { kreisIdentity } from "@/app/lib/identities/kreis-identity";
import { getEffectiveDndForSender } from "@/app/lib/block-dnd";
import { decideNotif } from "@/app/lib/notif-gate";
import { isOwnContactPeer } from "@/app/lib/contact-added-notice";
import { isListPeer, isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof, isTaskInviteConsistent } from "@/app/lib/task-invitations";
import {
  GROUP_SENDER_NOT_BROUGHT_WHY,
  GROUP_SENDER_NOT_LINE_WHY,
  GROUP_SENDER_NOT_MEMBER_WHY,
  GROUP_WAITS_FOR_GUARDIAN_WHY,
  isGroupMessageSenderAuthorized,
} from "@/app/lib/group-message-guard";
import { hausIdentity, ownIdentityForDevice, ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { findIdentityContact, listIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { applyCardAvatarToIdentity, applyCardToIdentity } from "@/app/lib/identities/identity-card-share";
import { sendIdentityCardOver } from "@/app/hooks/use-profile-broadcast";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { announceDayWake } from "@/app/lib/day-wake-notice";
import { isNamedWakeKind, nameWakeNotice } from "@/app/lib/wake-sender-notice";
import { applyIncomingGroupCallKey, isGroupCallSpaceId } from "@/app/lib/group-call";
import { applyIncomingPocketMoneyConfig, applyPocketMoneyEntryFromPeer, applyPocketMoneyRequestFromPeer } from "@/app/lib/pocket-money";
import { flushPocketMoneyPendingQueue, removePocketMoneyByAckIds } from "@/app/lib/pocket-money-requests";
import { familySenderRole } from "@/app/lib/family-sender";
import { applyIncomingGroupAreaConfig, enabledGroupAreas, loadGroupAreaConfig, loadGroupAreasPending, removeGroupAreasPending } from "@/app/lib/group-areas";
import { mayChangeGroupAreas, applyGroupAreasFromWire } from "@/app/lib/group-area-gate";
import { answerGroupCatchUp, askGroupCatchUp } from "@/app/lib/group-catch-up";
import { applyReceivedPinboardEntry, isPinboardEntryCovered, isPinboardEntryRefused, loadPinboardEntries, loadPinboardPending, removePinboardPending } from "@/app/lib/pinboard";
import { applyReceivedBringList, bringListWaitsForCreator, isBringListRefused, isBringSenderMember, loadBringLists, loadBringPending, removeBringPending } from "@/app/lib/bring-list";
import { applyReceivedMealSuggestion, isMealSuggestionSenderKnown, loadMealSuggestionPending, removeMealSuggestionPending } from "@/app/lib/meal-suggestions";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { applyReceivedFoodOffer, foodOfferWaitsForAuthor, isFoodOfferRefused, isFoodSenderMember, loadFoodOffers, loadFoodPending, removeFoodPending } from "@/app/lib/food-offers";
import { activeMembers as activeShoppingMembers, announceJoinedShoppingList, applyDirectShoppingList, applyReceivedShoppingList, isShoppingSenderMember, loadShoppingMembers, flushShoppingPendingQueue, removeShoppingByAckIds } from "@/app/lib/shopping-list";
import { showAcceptedShoppingList } from "@/app/lib/shopping-list-place";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { applyReceivedPoll, isPollRefused, pollWaitsForCreator, isPollSenderMember, loadPolls, loadPollPending, removePollPending } from "@/app/lib/poll";
import { applyReceivedTimetablePlan, isTimetablePlanRefused, isTimetableStoreFull, timetablePlanWaitsForCreator, isTimetableSenderMember, loadTimetablePlans, loadTimetablePending, removeTimetablePending } from "@/app/lib/group-timetable";
import { applyReceivedCostItem, costItemRefusal, isCostItemCovered, isCostSenderMember, loadExpenses, loadSettlements, loadCostPending, removeCostPending } from "@/app/lib/cost-split";
import { flushHouseChat, receiveHouseChat, removeHouseChatByAckIds } from "@/app/lib/house-chat-post";
import { admitHouseFile, finishHouseFile, houseFileTid, tellHouseFileProgress } from "@/app/lib/house-chat-media";
import { yieldChannelTransfer } from "@/app/lib/space-chat-files";
import { findSpaceChatMessage } from "@/app/lib/space-chats";
import { flushHousePoints, receiveHousePoints, removeHousePointsByAckIds } from "@/app/lib/house-points";
import { POINTS_PACKET_KINDS } from "@/app/lib/shared-points";
import { loadPointsPending, receiveGroupPoints, removePointsPending, groupPoints, type PendingPointsItem } from "@/app/lib/group-points";
import { pointsSystem } from "@/app/lib/points";
import { applyReceivedBudgetItem, isBudgetItemCovered, isBudgetItemMalformed, isBudgetSenderMember, budgetCount, listBudgetConfigs, loadBudgetPending, removeBudgetPending } from "@/app/lib/group-budget";
import { gateIncomingShare, registerShareHandler, isSenderMyGuardian, getPendingShare, shareIdOf, heldPhotos, keepBehindShare, onHeldPhotosGone } from "@/app/lib/share-consent";
import { holdCalendarInviteForGuardian } from '@/app/lib/calendar-guardian-hold';
import { decideCalendarInviteGate } from "@/app/lib/calendar-invite-gate";
// 1988: the calendar handler of the share gate lives in its own module, so a gate
// run can drive the real one without loading this hook.
import "@/app/lib/calendar-share";
import { deleteNamedTaskPhotos, fileReceivedAttachment, getAttachment, isAttachmentSenderAdmitted, loadAttachmentPending, removeAttachmentPending } from "@/app/lib/group-attachments";
import { isMyChild } from "@/app/lib/guardian-children";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { applyIncomingFamilyRound, getFamilyRound, flushFamilyRoundPendingQueue, removeFamilyRoundByAckIds } from "@/app/lib/family-round";
import {
  isNestInvite, loadNestAnswerPending, loadNestInvitePending, nestAnswerReceipts, nestInviteReceipts, removeNestAnswerPending,
  removeNestInvitePending, removeNestInvitesByAckIds, takeNestInvite, takeNestInviteAnswer,
} from "@/app/lib/nest/nest-invite";
import {
  NEST_ANSWER_MALFORMED_WHY, NEST_ANSWER_STRANGER_WHY, NEST_ANSWER_UNKNOWN_WHY, NEST_ANSWER_UNREACHABLE_WHY,
  NEST_INVITE_MALFORMED_WHY, NEST_INVITE_NOT_CONTACT_WHY, NEST_INVITE_NOT_OWNER_WHY, NEST_INVITE_NOT_STORED_WHY,
} from "@/app/lib/receipt-verdict";
import { isUnknownSender, loadUnknownPolicy, shouldDropIncomingFrom } from "@/app/lib/menschen-unknown";
import { groupRingRefusal } from "@/app/lib/group-call-ring-gate";
import { readGroupCallLive, fileGroupCallLive } from "@/app/lib/group-call-live";
import { isChatMuted } from "@/app/lib/chat-mute";
import { isHouseCallLinePeer } from "@/app/lib/house-call-guest";
import { isHouseLinePeer } from '@/app/lib/house-co-member';
import { readHouseDoor } from "@/app/lib/house-line";
import { logDiag, shortId } from "@/app/lib/diagnostics";
// 1825d: jedes Nachsenden einer Sorte mit Zeile geht durch die Nachsende-Tür —
// nur dort gibt es den markierten Raum, und sie meldet an die Diagnose.
import { resendFromQueue } from "@/app/lib/delivery-resend";
import { flushReceiptQueue, type ReceiptQueueOps, type WithReceipt } from "@/app/lib/circle-receipts";
import {
  areaSwitchReceipts, attachmentReceipts, budgetReceipts, pointsReceipts, bringReceipts, foodReceipts, mealSuggestionReceipts, costReceipts, groupEventReceipts, momentReceipts, pinboardReceipts, pollReceipts,
  clearCircleAnswered, timetableReceipts, circleQueueLive, circleQueueLiveRooms,
} from "@/app/lib/circle-receipt-queues";
import type { SendRoom } from "@/app/lib/send-room";

import { loadOrders, mayIDeliver, onBrakeHeld, takeBrakeTurn, mintRosterIntro, noteIntroduced, readRosterAckId, targetOfRoom, roomOfTarget } from "@/app/lib/delivery-queue";
import { FILE_ORDER_BYTES_ARRIVED_EVENT } from "@/app/lib/file-order-fetch";
import { getAttestedContactDevices, getContactDevices } from "@/app/lib/contact-device-rosters";
import { openResendWave, type WaveReason } from "@/app/lib/delivery-diag";
import { clearedByFor, knownKind, quietAfterFor, tryingEndedFor } from "@/app/lib/delivery-pipeline";
import {
  DECLINE_NO_TASK_WHY, FILED, neverFiled, notYetFiled, NO_IDENTITY_WHY, REVOKE_NO_TARGET_WHY, SENDER_UNPROVEN_WHY,
  SHARE_FULL_WHY, SHARE_WAITS_WHY, AREA_SWITCH_NOT_ALLOWED_WHY, AREA_SWITCH_NOT_PLACED_WHY, RESTORE_ASK_NOT_NOTED_WHY, RESTORE_INCOMPLETE_WHY, RESTORE_NOT_ASKED_WHY, RESYNC_PART_WHY, CIRCLE_MALFORMED_WHY, CIRCLE_NOT_MEMBER_WHY, MEAL_SUGGESTION_NOT_PLACED_WHY, MEAL_SUGGESTION_STRANGER_WHY, circleNotPlacedWhy, MOMENT_UNBOUND_WHY, MOMENT_UNKNOWN_SENDER_WHY, MOMENT_TOMBSTONED_WHY, MOMENT_NOT_MINE_WHY, MOMENT_MALFORMED_WHY, MOMENT_NOT_STORED_WHY, CIRCLE_REFUSED_WHY, CIRCLE_STORE_FULL_WHY, CIRCLE_WAITS_FOR_CREATOR_WHY, MOMENT_REACTION_NO_MOMENT_WHY, MOMENT_REACTION_WAITS_WHY, shareGateVerdict,
  TIMELINE_ANNOUNCE_ALREADY_IN_WHY, TIMELINE_GROUP_REMOVED_WHY, TIMELINE_LEFT_FOR_OTHER_WHY, TIMELINE_NOT_ALLOWED_WHY,
  TIMELINE_CATCH_UP_NOT_MEMBER_WHY, TIMELINE_CATCH_UP_UNKNOWN_WHY,
  TIMELINE_OWNER_PROTECTED_WHY, TIMELINE_SENDER_NOT_LINE_WHY,
  APPROVAL_NOT_APPLIED_WHY,
} from "@/app/lib/receipt-verdict";
import { getSignalingMux } from "@/app/lib/signaling-mux";
import { turnedAway } from "@/app/lib/receipt-verdict";
import type { P2PManager, P2PStatus, CallSignal, HistoryRestoreRequestMessage } from "@/app/lib/p2p-manager";
import type { CalendarEvent } from "@/app/types";
import {
  getPeerIdFromRoomId,
  resolveCanonicalRoomId,
  routeStrangerForChildLock,
  resolveSenderDisplayName,
  resolveShareableSenderName,
  resolveKnownShareableName,
  resolveGroupSenderName,
  ownShareableName,
  ownShareableNameAs,
  hasLocalRowFor,
} from "@/app/lib/app-helpers";
import type { AppToastInfo } from "@/app/components/AppToast";
import { nativeSetIncomingCallerName, nativeNotifyMissedCallCaller, suppressSystemIncomingCallUi, nativeEnrichWakeup, nativeWithdrawWakeup, wakeTrace, probeWakePaths } from "@/app/lib/native/bridge";
import { effectiveChatPreviewLevel, showCallerName } from "@/app/lib/notif-content";
import { buildCallChatMessage, appendCallToHistory, saveCallLogEntry } from "@/app/lib/calls";
// 905a: Anruf-Weckrufe tragen die Raum-ID nur noch als Zufalls-Kennung.
import { resolveCallRoomToken, resolveGroupRingToken, recentCallRooms, noteCallRoom } from "@/app/lib/signal/call-room-token";
import { allowedCallRooms, callRoomAllowed, groupCallRooms } from "@/app/lib/native-call-gate";
// 956: Rück-Weckruf „ich bin wach, schick jetzt" — der Weckruf sagt jetzt auch,
// WER uns erreichen will, damit wir den Absender aufwecken können.
import {
  requestDeliveryFrom,
  resolveWakeupRoom,
  shouldWakeBack,
  wakeBackGraceMs,
  type WakeupRouting,
} from "@/app/lib/delivery-wake";
import i18n from "@/i18n/i18n";
import { messagePreview } from "@/app/lib/message-preview";
import { showAppToast } from "@/app/lib/app-toast";
import { endMyGroupMembership, groupMembershipEnded, isMyGroupEntry } from "@/app/lib/group-membership-ended";
import { settleGroupInviteHeardFrom } from "@/app/lib/circle-pending-sweep";
import { logCallDiag } from "@/app/lib/call-diagnostics";
import { holdIce } from "@/app/lib/core/ice-hold-core";

/**
 * Die Bytes eines wartenden Datei-Eintrags fürs Nachsenden (879).
 *
 * Ein Eintrag hält entweder die Bytes selbst (kleiner/alter Weg) oder nur den
 * Verweis in den Medien-Speicher — bei großen Dateien liegen sie dort ohnehin
 * schon, und sie je Ziel-Gerät ein weiteres Mal abzulegen wäre bei 1 TB absurd.
 * Der Verweis wird als Blob geliefert; der Sende-Pfad liest daraus stückweise
 * und fasst die Datei nie am Stück an.
 *
 * `null` heißt: die Bytes sind endgültig weg (Verlauf gelöscht, Medium
 * aufgeräumt) — der Eintrag ist nicht mehr zustellbar. 4352b: so only on the
 * device that parked it ({@link fileBytesNotHereYet}).
 */
async function pendingFileSource(f: { fileData?: string; mediaId?: string }): Promise<Blob | string | null> {
  if (f.mediaId) return getChatMediaBlob(f.mediaId);
  return f.fileData ?? null;
}

/**
 * 4352b: a file order another own device parked, whose bytes are not on THIS
 * device (yet). That is no „bytes gone": the order stays lying and untouched
 * — no deadline ends, the device that has the bytes delivers.
 */
function fileBytesNotHereYet(f: { parkedHere?: boolean }, source: Blob | string | null): boolean {
  return !source && f.parkedHere === false;
}

// Zustimmung beim Teilen (Aufgabe 864): jedes teilbare Feature meldet EINMAL, wie
// es Geteiltes nach der Annahme übernimmt (`apply`) und wann es bereits bekannt ist
// (`isKnown` → Update auf schon Angenommenes, keine erneute Abfrage). Der eigentliche
// Gate-Aufruf sitzt weiter unten im jeweiligen Empfangs-Handler (vor `applyReceived*`).
//
// Inkrementelle Features (Kosten/Pinnwand/Budget) schicken pro Paket EIN Element; unter
// der EINEN Gruppen-Abfrage sammeln wir sie als `{items:[…]}` und mischen neue dazu
// (Dedup nach Element-Schlüssel, neuer gewinnt). Ohne dieses Sammeln überschriebe jedes
// Element beim Parken das vorige und ginge bis auf das letzte verloren.
function accumulateByKey(keyOf: (x: unknown) => string) {
  return (existing: unknown, incoming: unknown) => {
    const map = new Map<string, unknown>();
    for (const x of (existing as { items: unknown[] }).items) map.set(keyOf(x), x);
    for (const x of (incoming as { items: unknown[] }).items) map.set(keyOf(x), x);
    return { items: [...map.values()] };
  };
}
// 7128: the photos of a waiting task lie here before its yes; with a no or a
// withdrawal those it named go, unless a stored task carries them or another
// share still waits with them.
onHeldPhotosGone((named) => {
  void whenCards().then(() => {
    const waiting = new Set(heldPhotos().map((p) => p.photo));
    const loose = new Set(askInTaskSession<string[]>("tasks", "loosePhotos", { ids: named.map((p) => p.photo) }));
    return deleteNamedTaskPhotos(named.filter((p) => loose.has(p.photo) && !waiting.has(p.photo)));
  }).catch((err: unknown) => { console.warn("[share] the photos of an ended share stay for the orphan run", err); });
});
/** 7128: an answer to a task that is not here but waits for „Annehmen" — before, a „done" was acknowledged and lost. */
function waitsForItsTask(taskId: string, listId: string | undefined, key: string, take: () => void): boolean {
  return !loadTasks().some((t) => t.id === taskId) && keepBehindShare(taskId, listId, key, take);
}
registerShareHandler("shopping_list", {
  // 2944f #1: „bekannt" ist der ABSENDER, nicht ich — er steht als aktives
  // Mitglied in MEINEM Roster. Vorher reichte es, dass ich in meinem eigenen
  // Roster stehe (das tue ich immer), und jede Liste lief an der Frage vorbei.
  isKnown: (p) => {
    const sender = (p as { senderDeviceId: string }).senderDeviceId;
    const scope = (p as { scope?: string | null }).scope ?? null; // 3301 (H5c)
    // 3897an: the roster is card 5's, in the core's cards module — before it
    // stands nothing is known yet (the question stays, the next reconcile asks).
    return !!sender && cardsReady() && activeShoppingMembers(scope).some(
      (m) => m.deviceId === sender || isSenderAccountProven(m.deviceId, sender),
    );
  },
  apply: (p) => {
    const d = p as { payload: unknown; senderDeviceId: string; scope?: string | null };
    // 3897c: the list's store is card 5's, in the core's cards module.
    afterCards(() => { applyReceivedShoppingList(d.payload, d.senderDeviceId, d.scope ?? null); });
  },
  // 4477aau: hidden with „Aus Listen nehmen" before, it stands there again.
  // 7077: the entries this person had before go to the whole household.
  onAccept: (p) => {
    const d = p as { payload: unknown; scope?: string | null };
    afterCards(() => {
      try { showAcceptedShoppingList(); } finally { announceJoinedShoppingList(d.payload, d.scope ?? null); }
    });
  },
});
/**
 * 2950ah: the sender for an offer parked by an app before 2950 (no
 * `senderDeviceId` in it). The share's `fromDeviceId` is the FIRST sender, but
 * a re-park kept only the LATEST payload — so a voter's offer replaced by the
 * creator's poll would be applied as the voter's and refused as „new, not
 * creator", and the offer was gone. When the line sender is not the object's
 * creator but that creator is a current member, the creator stands in.
 */
function oldOfferSender(fromDeviceId: string, createdBy: unknown, groupId: string, isMember: (groupId: string, deviceId: string) => boolean): string {
  if (typeof createdBy !== "string" || !createdBy || createdBy === fromDeviceId) return fromDeviceId;
  return isMember(groupId, createdBy) ? createdBy : fromDeviceId;
}
/**
 * Run `fn` now when the core's cards module stands (a throw reaches the
 * caller, as before), else once it does — an accepted or reconciled share
 * of a card that lives there must not throw `CoreNotReady` into the
 * reconcile loop of the other kinds.
 */
function afterCards(fn: () => void): void {
  if (cardsReady()) fn();
  else void whenCards().then(fn).catch((err: unknown) => console.warn("[share] taking a share failed", err));
}
registerShareHandler("bring_list", {
  // The lists are card 11's in the core's cards module: before it stands
  // nothing is known yet (the question stays, the next reconcile asks again).
  isKnown: (p) => {
    const l = (p as { list: { id: string; groupId: string } }).list;
    return cardsReady() && loadBringLists(l.groupId).some((x) => x.id === l.id);
  },
  // 2950c: der belegte Absender reist im geparkten Stand mit — an ihm hängen die
  // Ersteller-/Claim-Rechte. 2950x: ein Stand von vor 2950 hat ihn nicht; dann
  // gilt der Absender der Abfrage, beim Parken an der Leitung geprüft.
  // Before the cards module stands, the taking follows once it does.
  apply: (p, share) => afterCards(() => {
    const d = p as { list: Parameters<typeof applyReceivedBringList>[0]; senderDeviceId?: string };
    applyReceivedBringList(d.list, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.list?.createdBy, d.list?.groupId, isBringSenderMember));
  }),
});
registerShareHandler("food_offer", {
  // Card 11 in the cards module, as for „Wer bringt was" above.
  isKnown: (p) => {
    const o = (p as { offer: { id: string; groupId: string } }).offer;
    return cardsReady() && loadFoodOffers(o.groupId).some((x) => x.id === o.id);
  },
  apply: (p, share) => afterCards(() => {
    const d = p as { offer: Parameters<typeof applyReceivedFoodOffer>[0]; senderDeviceId?: string };
    applyReceivedFoodOffer(d.offer, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.offer?.createdBy, d.offer?.groupId, isFoodSenderMember));
  }),
});
registerShareHandler("poll", {
  // Card 11 in the cards module, as for „Wer bringt was" above.
  isKnown: (p) => {
    const poll = (p as { poll: { id: string; groupId: string } }).poll;
    return cardsReady() && loadPolls(poll.groupId).some((x) => x.id === poll.id);
  },
  // 2950c: wie bei „Wer bringt was" — der belegte Absender reist mit.
  apply: (p, share) => afterCards(() => {
    const d = p as { poll: Parameters<typeof applyReceivedPoll>[0]; senderDeviceId?: string };
    applyReceivedPoll(d.poll, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.poll?.createdBy, d.poll?.groupId, isPollSenderMember));
  }),
});
registerShareHandler("timetable", {
  // Card 11 in the cards module, as for „Wer bringt was" above (4003a).
  isKnown: (p) => {
    const plan = (p as { plan: { id: string; groupId: string } }).plan;
    return cardsReady() && loadTimetablePlans(plan.groupId).some((x) => x.id === plan.id);
  },
  // 2950c: wie bei „Wer bringt was" — der belegte Absender reist mit.
  apply: (p, share) => afterCards(() => {
    const d = p as { plan: Parameters<typeof applyReceivedTimetablePlan>[0]; senderDeviceId?: string };
    applyReceivedTimetablePlan(d.plan, d.senderDeviceId || oldOfferSender(share.fromDeviceId, d.plan?.createdBy, d.plan?.groupId, isTimetableSenderMember));
  }),
});
registerShareHandler("pinboard", {
  // Card 11 in the cards module, as for „Wer bringt was" above.
  isKnown: (p) => {
    const gid = (p as { items: { entry: { groupId: string } }[] }).items[0]?.entry.groupId;
    return !!gid && cardsReady() && loadPinboardEntries(gid).length > 0;
  },
  accumulate: accumulateByKey((x) => (x as { entry: { id: string } }).entry.id),
  apply: (p) => afterCards(() => {
    for (const it of (p as { items: { entry: Parameters<typeof applyReceivedPinboardEntry>[0]; peerId: string }[] }).items) {
      applyReceivedPinboardEntry(it.entry, it.peerId);
    }
  }),
});
registerShareHandler("cost", {
  // Card 11 in the cards module, as for „Wer bringt was" above.
  isKnown: (p) => {
    const gid = (p as { items: { item: { groupId: string } }[] }).items[0]?.item.groupId;
    return !!gid && cardsReady() && (loadExpenses(gid).length > 0 || loadSettlements(gid).length > 0);
  },
  accumulate: accumulateByKey((x) => { const d = x as { kind: string; item: { id: string } }; return `${d.kind}:${d.item.id}`; }),
  apply: (p, share) => afterCards(() => {
    // 2950b: the sender rides along — the roles (creator, debtor, creditor) are checked against it.
    // 2950x: an item parked by an app before 2950 has none; then the share's
    // sender (line-checked when parked) stands in. On a board merged from
    // several senders that may be the wrong one — then the role check refuses
    // the item rather than taking it under a role it does not have.
    for (const it of (p as { items: { kind: Parameters<typeof applyReceivedCostItem>[0]; item: unknown; senderDeviceId?: string }[] }).items) {
      const sender = typeof it.senderDeviceId === "string" && it.senderDeviceId ? it.senderDeviceId : share.fromDeviceId;
      if (sender) applyReceivedCostItem(it.kind, it.item, sender);
    }
  }),
});
registerShareHandler("budget", {
  // Card 11 in the cards module, as for „Wer bringt was" above.
  isKnown: (p) => {
    const gid = (p as { items: { item: { groupId: string } }[] }).items[0]?.item.groupId;
    return !!gid && cardsReady() && (budgetCount(gid) > 0 || listBudgetConfigs(gid).length > 0);
  },
  accumulate: accumulateByKey((x) => {
    const d = x as { kind: string; item: { id?: string; memberDeviceId?: string } };
    return d.kind === "config" ? `config:${d.item.memberDeviceId}` : `entry:${d.item.id}`;
  }),
  apply: (p) => afterCards(() => {
    for (const it of (p as { items: { kind: Parameters<typeof applyReceivedBudgetItem>[0]; item: unknown; senderDeviceId: string }[] }).items) {
      applyReceivedBudgetItem(it.kind, it.item, it.senderDeviceId);
    }
  }),
});
registerShareHandler("points", {
  // Card 11 in the cards module, as for „Wer bringt was" above.
  isKnown: (p) => cardsReady() && !!pointsSystem(groupPoints((p as { groupId: string }).groupId)),
  accumulate: (existing, incoming) => ({
    ...(incoming as object),
    ...accumulateByKey((x) => { const { msg } = x as { msg: PendingPointsItem }; return `${msg.kind}:${msg.id}`; })(existing, incoming),
  }),
  apply: (p) => afterCards(() => {
    for (const it of (p as { items: { msg: PendingPointsItem; senderDeviceId: string }[] }).items) receiveGroupPoints(it.msg, it.senderDeviceId);
  }),
});
registerShareHandler("task", {
  isKnown: (p) => {
    // 3897b: the task store lives in the cards module — until it stands the
    // share is „not known yet" and stays parked; the next reconcile takes it.
    if (!cardsReady()) return false;
    // 2944e #1/#13: an der Kennung der AUFGABE (nicht der Hülle) — und ein
    // Listen-Item ist nur bekannt, wenn der Transport-Peer zu dieser Liste gehört.
    const d = p as { msg: { taskId: string; task: { id: string; listId?: string } }; peerId: string | null };
    const m = d.msg;
    return loadTasks().some((t) => t.id === m.task.id)
      || (!!m.task.listId && isListPeer(loadTaskLists().find((l) => l.id === m.task.listId), d.peerId));
  },
  apply: (p) => {
    const d = p as { msg: Parameters<typeof handleTaskInvite>[0]; peerId: string | null; asDeviceId?: string };
    // 3301 (H5c): taken in as the own identity it came to (a profile's: the profile).
    const me = d.asDeviceId ? ownIdentityForDevice(d.asDeviceId) : loadIdentity();
    if (!me) return;
    handleTaskInvite(d.msg, me.deviceId, ownShareableNameAs(me.deviceId), d.peerId);
  },
});
registerShareHandler("task_list", {
  isKnown: (p) => {
    // 3897b: the task store lives in the cards module — until it stands the
    // share is „not known yet" and stays parked; the next reconcile takes it.
    if (!cardsReady()) return false;
    // 2944e #13: the list id alone is no proof — known only when the transport
    // peer is the owner or a member of that list.
    const d = p as { msg: { listId: string }; peerId: string | null };
    return isListPeer(loadTaskLists().find((l) => l.id === d.msg.listId), d.peerId);
  },
  apply: (p) => {
    const d = p as { msg: Parameters<typeof handleTaskListInvite>[0]; peerId: string | null; asDeviceId?: string };
    // 3301 (H5c): taken in as the own identity it came to (a profile's: the profile).
    const me = d.asDeviceId ? ownIdentityForDevice(d.asDeviceId) : loadIdentity();
    if (!me) return;
    handleTaskListInvite(d.msg, me.deviceId, ownShareableNameAs(me.deviceId), d.peerId);
  },
});
/**
 * Anrufer-Anzeigename aus der Anruf-Room-ID auflösen (Aufgabe 440y) — REIN
 * lokal: aus Kontakt/geteiltem Profil/Kind-Name, gleiche Quelle wie das
 * In-App-Banner. Liefert „Unbekannt" statt einer nackten Geräte-ID. Damit kann
 * die native Hülle bei gesperrtem Gerät anzeigen, WER anruft, ohne dass ein
 * Name jemals im Push über Firebase läuft.
 */
function resolveCallerNameForRoom(roomId: string): string {
  const me = ownIdentityForRoom(roomId);
  const senderId = getPeerIdFromRoomId(roomId, me?.deviceId);
  const resolved = senderId ? resolveSenderDisplayName(senderId) : null;
  if (resolved && resolved !== senderId) return resolved;
  return i18n.t('call.unknownCaller');
}

export interface IncomingCallInfo {
  roomId: string;
  chatId: string;
  /** 3301 (H4e): the call is to this further own identity (a profile's conversation). */
  identityId?: string;
  chatName: string;
  chatAvatar: string;
  callType: 'audio' | 'video';
  /** Ob der Klingelton hörbar sein darf (Ruhe-Regeln); false → nur Pulse + Vibration. */
  soundEnabled?: boolean;
  /** Ob das Banner vibrieren darf; im Stumm-Modus false → rein visuell. */
  vibrationEnabled?: boolean;
  /**
   * Gruppen-Anruf (11.12): gesetzt, wenn das Klingeln aus einem
   * `group_call_ring` stammt. Annehmen joint dann den Mesh-Call-Raum
   * (virtuelle Space-Id) statt das 1:1-Offer zu beantworten.
   */
  groupCall?: {
    callSpaceId: string;
    memberDeviceIds: string[];
    contextName: string;
    initiatorDeviceId: string;
    /** 2956: guest ring into a running house call (0.1.93). */
    houseGuest?: true;
    /** 5530du: the door of that house's node, when it holds a seat for this device. */
    houseDoor?: { nodeId: string; url: string };
    /** 5042: the group the call is for — the accepted call tells its members it runs. */
    groupId?: string;
  };
}

export interface ActiveChatData {
  id: string;
  name: string;
  avatarUrl: string;
  isGroup: boolean;
  roomId: string;
  /** 3301 (H4c): a further own identity's conversation (see `PersistedChat`). */
  identityId?: string;
  peerId?: string;
}

type ScreenName =
  | "dashboard" | "profile" | "qrcode" | "settings" | "help"
  | "family" | "menschen" | "spaces" | "discover" | "chatConversation"
  | "groupProfile" | "cloud" | "calendar" | "weather" | "world" | "kreis" | "diary" | "money" | "passwords" | "cooking";

export interface UseP2PHandlersArgs {
  manager: P2PManager;
  activeChatHandlerRef: MutableRefObject<((msg: StoredMessage) => void) | null>;
  activeChatStatusRef: MutableRefObject<((msgId: string, newStatus: StoredMessage['status']) => void) | null>;
  activeChatCallRef: MutableRefObject<((roomId: string, signal: CallSignal) => void) | null>;
  /**
   * 506 Multi-Device: Pair-Rooms des laufenden Anrufs (Fan-out über alle Geräte
   * des Kontakts). Call-Signale dieser Rooms gehen an den aktiven Handler, auch
   * wenn die Room ≠ die offene Chat-Room ist (sonst fielen die Antworten/ICE der
   * Zusatz-Geräte durch).
   */
  activeCallRoomsRef: MutableRefObject<Set<string>>;
  activeChatEditRef: MutableRefObject<((msgId: string, newText: string) => void) | null>;
  activeChatDeleteRef: MutableRefObject<((msgId: string) => void) | null>;
  activeChatClearRef: MutableRefObject<(() => void) | null>;
  activeChatDataRef: MutableRefObject<ActiveChatData | null>;
  currentScreenRef: MutableRefObject<ScreenName>;
  pendingCallOfferRef: MutableRefObject<CallSignal | null>;
  pendingCallIceRef: MutableRefObject<CallSignal[]>;
  setP2PStatuses: (fn: (prev: Record<string, { status: P2PStatus; error: string | null }>) => Record<string, { status: P2PStatus; error: string | null }>) => void;
  setToast: (toast: AppToastInfo | null) => void;
  setChatListVersion: (fn: (v: number) => number) => void;
  setContactsVersion: (fn: (v: number) => number) => void;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallInfo | null>>;
  /** What the banner shows now — a cancel of another call must not end it (6751). */
  incomingCallRef: MutableRefObject<IncomingCallInfo | null>;
  setTotalUnread: (n: number) => void;
  updateContactStatus: (deviceId: string, status: ContactStatus) => void;
  // 448bd: Tippen auf den „neue Nachricht"-Toast soll direkt in den Chat führen.
  // Über einen Ref, weil openChat in App.tsx erst nach diesem Hook definiert wird.
  openChatRef: MutableRefObject<((chatId: string, data: ActiveChatData) => void) | null>;
  // 448bx: Tippen auf die native Nachrichten-Benachrichtigung ohne (bekannte)
}

/**
 * 2943cc: the name a group co-member's id handshake carried. His „Unbekannt"
 * row is made only with his first real message (2943bx), and by then the
 * handshake that knew his name has passed — without this the row read
 * „Unbekannt" for everybody. In memory only: the handshake repeats at every
 * connect.
 */
const coMemberHandshakeNames = new Map<string, string>();

/**
 * Registers all P2PManager callbacks (incoming chat/group messages, call
 * signals, calendar invites/RSVPs, task invites, presence/edit/delete/clear,
 * contact-discover/-removed) on mount and ties their effects back into the
 * App state via the refs/setters passed in `args`.
 *
 * Cleanup disconnects all P2P rooms when the manager changes.
 */

/**
 * 4393u: a heart or comment that waits — content-free, so the next report says
 * WHY: its moment is not here at all, or it is here and the heart's sender is not
 * provably the device it came over (claimed only, or not even claimed).
 */
function logReactionWaits(what: string, roomId: string, momentHeld: boolean, senderDeviceId: unknown, peerId: string | null): void {
  const sender = typeof senderDeviceId === 'string' ? senderDeviceId : '';
  const line = !!sender && sender === peerId;
  const claimed = !line && !!sender && !!peerId && isSenderAccountBound(sender, peerId);
  const proven = !line && !!sender && !!peerId && isSenderAccountProven(sender, peerId);
  logDiag('delivery', `${what} wartet auf Moment`, `room=${shortId(roomId)} moment=${momentHeld ? 'da' : 'fehlt'} absender=${line ? 'leitung' : proven ? 'belegt' : claimed ? 'behauptet' : 'fremd'}`);
}

/**
 * 5950: a caller's candidate that came before its offer (an older caller sent
 * it first). Dropped here, it was lost for good — its nonce was burnt on the
 * way in, so the caller's resends were dropped as doubles („fern keine"). It
 * waits here, per room, for the offer that follows; at most 64 a room, gone
 * after EARLY_CALL_ICE_MS and on the room's hangup.
 */
const EARLY_CALL_ICE_MS = 30_000;
const earlyCallIce = new Map<string, { at: number; ice: CallSignal[] }>();

function holdEarlyCallIce(roomId: string, signal: CallSignal): void {
  const now = Date.now();
  for (const [room, held] of earlyCallIce) if (now - held.at > EARLY_CALL_ICE_MS) earlyCallIce.delete(room);
  const known = earlyCallIce.get(roomId);
  // 6169: said once a room — a candidate with no offer here is where a call's
  // candidates go missing (#386: the callee's path stayed „new").
  if (!known) logCallDiag('ICE ohne Angebot gehalten', `room=${shortId(roomId)} wartet auf das Angebot`);
  const held = known ?? { at: now, ice: [] };
  held.at = now;
  holdIce(held.ice, signal);
  earlyCallIce.set(roomId, held);
}

/** 5950: the room's early candidates for its offer — only those of this offer's ICE session. */
function takeEarlyCallIce(roomId: string, offerSdp: string | undefined): CallSignal[] {
  const held = earlyCallIce.get(roomId);
  earlyCallIce.delete(roomId);
  if (!held || Date.now() - held.at > EARLY_CALL_ICE_MS) return [];
  const ufrag = /a=ice-ufrag:(\S+)/.exec(offerSdp ?? '')?.[1];
  const kept = held.ice.filter((s) => !ufrag || !s.candidate?.usernameFragment || s.candidate.usernameFragment === ufrag);
  if (kept.length) logCallDiag('ICE vor dem Angebot gehalten', `${kept.length} Kandidat(en) mit dem Angebot weitergegeben`);
  return kept;
}

export function useP2PHandlers(args: UseP2PHandlersArgs) {
  const {
    manager,
    activeChatHandlerRef,
    activeChatStatusRef,
    activeChatCallRef,
    activeCallRoomsRef,
    activeChatEditRef,
    activeChatDeleteRef,
    activeChatClearRef,
    activeChatDataRef,
    currentScreenRef,
    pendingCallOfferRef,
    pendingCallIceRef,
    setP2PStatuses,
    setToast,
    setChatListVersion,
    setContactsVersion,
    setIncomingCall,
    incomingCallRef,
    setTotalUnread,
    openChatRef,
  } = args;

  useEffect(() => {
    // Multi-Device (506): Nachrichten von JEDEM Gerät eines bekannten Kontakts
    // in DESSEN eine Unterhaltung führen. Die Transport-Room-ID gehört zum
    // sendenden Gerät; die kanonische Room-ID bündelt alle Geräte des Kontakts.
    // Für direkte Kontakte/Unbekannte unverändert (= transportRoomId).
    // 6099c: the same resolver goes to the manager, which checks the
    // receipt's room with it — filing and receipt never ask two lookups.
    const historyRoomOf = (transportRoomId: string): string =>
      resolveCanonicalRoomId(transportRoomId, ownIdentityForRoom(transportRoomId)?.deviceId);
    // Eingehende P2P-Nachricht
    manager.onMessage(async (transportRoomId, msg) => {
      const roomId = historyRoomOf(transportRoomId);
      let chat = loadPersistedChats().find((c) => c.roomId === roomId);

      // Kind-Konto (4.9-Hardlock): Nachricht von Unbekanntem geht in die
      // Verwalter-Inbox, nicht auf die Kind-Seite. Erwachsene bekommen den
      // Eintrag direkt mit „Unbekannt"-Markierung in die Liste (1146b);
      // blockierte Sender wurden bereits im P2P-Receiver verworfen.
      if (!chat) {
        const me = ownIdentityForRoom(transportRoomId);
        const senderId = getPeerIdFromRoomId(roomId, me?.deviceId);
        if (me && senderId) {
          const preview = messagePreview(msg, 60);
          if (
            routeStrangerForChildLock({
              senderId,
              // 732: Der Name geht per Verwalter-Relais raus (`from_display_name`)
              // — ohne meinen rein lokalen Spitznamen. Der Verwalter soll ohnehin
              // sehen, wie der Fremde wirklich heißt, nicht meine Eigen-Benennung.
              senderName: resolveShareableSenderName(senderId),
              myId: me.deviceId,
              request: { kind: 'message', preview },
            })
          ) {
            // 1844: NICHT abgelegt — und quittiert wird trotzdem. Der Fremde
            // geht hier immer an die Verwalter und nie auf die Kind-Seite; ein
            // zweiter Anlauf nähme denselben Weg. Bliebe die Quittung aus,
            // wäre gerade DAS die Auskunft „hier sitzt ein geschirmtes Konto"
            // — genau das Orakel, das 1816 aus der Nachfrage geschnitten hat
            // (**P9**).
            return turnedAway(
              'Kind-Schirm: die Nachricht eines Fremden geht an die Verwalter (`routeStrangerForChildLock`) und nie in den Verlauf dieses Geräts. Ein Nachsenden nähme denselben Weg.',
            );
          }
          // 2943bx: the „Unbekannt" row comes with the first REAL message — not
          // with the id handshake alone (a group co-member's pair room opens on
          // every start; that is no contact attempt, see onContactDiscovered).
          // 3301 (H4c): a message to a further own identity (a profile's 1:1)
          // opens THAT identity's conversation — never the page's row with the
          // same peer. Its contact, or by the same unknown-sender rule.
          const identityRow = identityChatRowFor(roomId);
          if (identityRow) {
            const known = findIdentityContact(identityRow.identityId!, senderId);
            if (known || loadUnknownPolicy() === 'allow') {
              savePersistedChat({
                ...identityRow,
                name: known?.displayName ?? coMemberHandshakeNames.get(senderId) ?? '',
                time: clockStamp(), sortKey: Date.now(),
              });
              chat = loadPersistedChats().find((c) => c.roomId === roomId);
            }
          } else if (loadUnknownPolicy() === 'allow' && !loadPersistedChats().some((c) => c.id === senderId)) {
            savePersistedChat({
              // 2943cc: a known name, else the one his handshake carried — never
              // the „Unbekannt" placeholder frozen into the row (0.1.60); an
              // empty name is resolved when the list renders.
              id: senderId, name: resolveKnownShareableName(senderId) ?? coMemberHandshakeNames.get(senderId) ?? '', avatarUrl: '',
              isGroup: false, lastMessage: '', roomId,
              time: clockStamp(),
              sortKey: Date.now(), unreadCount: 0,
            });
            chat = loadPersistedChats().find((c) => c.roomId === roomId);
          }
        }
      }

      const msgId = msg.senderMsgId ?? `p2p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // ERST die Entdopplung, DANN die Bytes ablegen — die Reihenfolge ist der
      // Punkt. `externalizeMedia` vergibt IMMER eine frische Id; lief es vor der
      // Prüfung, hinterließ jede Doppel-Zustellung ein Medium, auf das nie eine
      // Nachricht zeigt: kein Löschen erwischt es, und in die Sicherung wandert
      // es trotzdem. Doppelt kommt real an — der Nachsende-Flush nach
      // ausgebliebener Quittung schickt dieselbe msgId erneut, und auf einem
      // Multi-Device-Konto trifft jede Datei zusätzlich als Spiegel ein.
      // Dieselbe Reihenfolge hält der Spiegel-Pfad ein (`chat-mirror-sync`).
      const already = loadHistory(roomId).find((m) => m.id === msgId);
      if (already) {
        // 1830c: Steht die Nachricht schon da, aber OHNE Bytes (sie kam über den
        // eigenen Spiegel), füllt ein Nachsenden des Absenders die Lücke —
        // sonst ginge die Datei vollständig über die Leitung und würde hier
        // verworfen. Nur ein Eintrag, den DIESER Kontakt geschrieben hat: sonst
        // füllte er über eine geratene msgId die Blase einer eigenen Nachricht.
        // Geprüft wird vor dem Ablegen, abgelegt unter der Id des vorhandenen
        // Eintrags — es entsteht kein Medium ohne Nachricht.
        if (already.sender === 'them' && (msg.fileData || msg.fileBlob)) {
          await fillMissingChatMedia(already, {
            type: msg.type ?? 'text', fileData: msg.fileData, fileBlob: msg.fileBlob, fileMime: msg.fileMime,
          }, 'direct');
        }
        // 1844: die Kennung liegt hier — das Doppel ist der Beweis. 2013: der
        // Verlauf stellt das `yes` aus, nicht die Erinnerung an den Blick oben.
        return receiptFromHistory(roomId, msgId);
      }
      // 7137: deleted here or on another own device — a copy that comes later
      // (the mailbox, a resend) does not bring it back; filed, so it ends.
      const deleted = msg.senderMsgId ? receiptFromDeletion(roomId, msgId) : null;
      if (deleted) return deleted;
      // Die Bytes gehen in den Medien-Speicher, BEVOR die Nachricht in den
      // Verlauf geht — sonst schriebe `saveHistory` unten ein mehrere MB großes
      // Bild in den ~5-MB-localStorage und flöge (ungefangen) mit einem
      // Quota-Fehler heraus: die Nachricht wäre weg. Für Text-Nachrichten ist
      // das ein Nichts-Tun, sie laufen unverändert durch.
      // The time it shows: the sender's send time, clamped to this device's now
      // and to the chat's previous message; without one, the arrival as before.
      // The chat stays in arrival order — the clamp keeps its times from
      // running backwards (`message-time.ts`).
      const externalized: StoredMessage = await externalizeMedia({
        id: msgId,
        text: msg.text,
        sender: 'them',
        timestamp: msg.timestamp,
        status: 'delivered',
        type: msg.type ?? 'text',
        fileData: msg.fileData,
        // 879: Eine große Datei kommt roh als Blob an (gestückelt empfangen).
        // `externalizeMedia` legt sie so im Medien-Speicher ab — nie als
        // DataURL-Zeichenkette, die bei rund 512 MB am Ende wäre.
        fileBlob: msg.fileBlob,
        fileName: msg.fileName,
        fileMime: msg.fileMime,
        relatedTaskId: msg.relatedTaskId,
        relatedTaskTitle: msg.relatedTaskTitle,
        // 3382y: a reply's quote; in a 1:1 chat a quote not of the sender is mine.
        replyTo: msg.reply ? replyFromWire(msg.reply, loadHistory(roomId), chat?.name ?? '', () => true, () => chat?.name ?? '') : undefined,
        // 1827: a request to call back — shown as a pill, not a bubble.
        ...(msg.callback ? { callbackRequest: true } : {}),
      }, 'direct');
      // Read the floor only now: a second message that arrived while the media
      // was stored is already in the history, so the times do not run backwards.
      // 3522bz: the floor of the entry it goes after — a file of a burst that
      // finished first goes in before the later-sent ones of the same sender.
      const shownAt = placeReceived(loadHistory(roomId), msg.sentAt, Date.now(), { sender: 'them' }).at;
      const stored: StoredMessage = {
        ...externalized,
        timestamp: msg.sentAt !== undefined ? clockStamp(shownAt) : msg.timestamp,
        at: shownAt,
      };

      const chatId = chat?.id;

      // Ist der Chat gerade offen?
      const isOpen =
        currentScreenRef.current === 'chatConversation' &&
        activeChatDataRef.current?.roomId === roomId &&
        activeChatHandlerRef.current;

      // 2013: Was der Verlauf zu DIESER Nachricht sagt — die Quittung unten hängt
      // daran, nicht am bloßen Durchlaufen des Schreibaufrufs.
      let filed: HistoryVerdict;
      if (isOpen) {
        // 455 (Durabilität): Die Nachricht SOFORT synchron in den Verlauf
        // schreiben — nicht nur an den React-Handler des offenen Chats geben.
        // Der ChatScreen persistiert seinen `messages`-State zwar per Effekt
        // (saveHistory), das läuft aber ASYNCHRON. Android friert/killt
        // Hintergrund-WebViews; trifft die Nachricht in so einem Moment ein,
        // wird der Effekt vor dem Kill nicht mehr ausgeführt → die Nachricht ist
        // für immer weg (Aras 455: „sehe den Chat sofort, Nachricht ist nicht
        // drin, auch nach App-Neustart weg"). Synchrones Schreiben hier ist das
        // Sicherheitsnetz; der ChatScreen-Handler und sein Persist-Effekt
        // entdoppeln über die msgId, es entsteht kein Doppel-Eintrag.
        // Die id-Prüfung deckt jetzt nur noch das enge Rest-Fenster ab, in dem
        // ein Doppel GENAU während des `await` oben eintrifft — der Normalfall
        // ist vorher raus.
        const history = loadHistory(roomId);
        if (!history.some((m) => m.id === msgId)) {
          history.splice(receivedIndex(history, shownAt, stored), 0, stored); // 3522bz
          // 506 Phase 4c: das Spiegeln an die eigenen verknüpften Geräte hängt
          // seit 1649 am Speicher-Punkt (`chats.ts` → `setHistoryMirror`) — hier
          // nichts mehr zu rufen. Ein zweiter Aufruf schickte dasselbe Paket ein
          // zweites Mal auf die Leitung.
          filed = receiptFromWrite(saveHistory(roomId, history), msgId);
        } else {
          filed = receiptFromHistory(roomId, msgId);
        }
        // Der offene Chat zeigt sie in jedem Fall — was dort steht, ist wahr;
        // ob sie auch GESPEICHERT ist, sagt der Hinweis über dem Verlauf.
        activeChatHandlerRef.current!(stored);
        // 454az: KEINE Lese-/Zustell-Quittung mehr an die Gegenseite — app-weit
        // entfernt. Niemand sieht, ob/wann empfangen oder gelesen wurde.
      } else {
        // 454n: Eine nachgesendete 1:1-Nachricht (ausgebliebene Empfangs-Quittung
        // → Reconnect-Flush, 448ag) trägt DIESELBE msgId. Steht sie schon im
        // Verlauf, ist sie ein Doppel — nicht erneut anhängen und keine Folge-
        // Effekte (Ungelesen-Zähler, Toast, Benachrichtigung) auslösen. Wie im
        // offenen Zweig bleibt hier nur das Rest-Fenster des `await`; der
        // Normalfall ist schon vor dem Ablegen der Bytes raus. Die Empfangs-Quittung
        // an den Absender hängt seit 1844 am Urteil dieses Handlers — darum das
        // `FILED` unten statt eines nackten `return`: die Kennung LIEGT hier,
        // der Nachsende-Zyklus endet also trotzdem.
        const history = loadHistory(roomId);
        if (history.some((m) => m.id === msgId)) return receiptFromHistory(roomId, msgId); // 1844: liegt schon da
        history.splice(receivedIndex(history, shownAt, stored), 0, stored); // 3522bz
        // 506 Phase 4c: gespiegelt wird am Speicher-Punkt, siehe oben.
        filed = receiptFromWrite(saveHistory(roomId, history), msgId);
      }
      // 2013: Steht sie nicht im Verlauf, gibt es weder Quittung noch Ungelesen-
      // Zähler, Vorschau oder Meldung — das Nachsenden des Absenders bringt sie
      // wieder, und dann meldet sie sich einmal, als die Nachricht, die sie ist.
      if (filed.filed !== 'yes') return filed;
      // 4892ac: filed while nobody looks — the proof of the background fetch a
      // device check reads (content-free, the push probe's line, also in the
      // shells' device logs).
      if (!appIsVisible()) logDiag('push', 'filed while hidden', 'kind=message');
      // 3495j: came into the open chat in front of the person — read here, so
      // read on the other own devices too.
      if (isOpen && chatId && appIsVisible()) noteChatRead(chatId);

      // 1155d: Offene Mini-Chats in der DayView-Bubble auf neue Diskussions-
      // Kommentare aufmerksam machen — sie reloaden dann ihre History.
      if (stored.type === 'task_discussion_marker') {
        window.dispatchEvent(new CustomEvent('aregoland-chat-history-changed', { detail: { roomId } }));
      }

      if (chatId) {
        const lastMessageText = msg.callback ? i18n.t('absence.callbackAsks') : messagePreview(msg);
        // The row shows the message's own time (`at`), not the arrival. 7097: and
        // only the newest message — an older one that comes late does not replace it.
        if (!isOlderInHistory(roomId, msgId)) updateChatLastMessage(chatId, lastMessageText, stored.at);
        setChatListVersion((v) => v + 1);
        if (!isOpen) {
          incrementChatUnread(chatId);
          setTotalUnread(getTotalUnread());
          // 444: Im Toast (und der System-Benachrichtigung) den lesbaren Namen
          // zeigen, nie die rohe Geräte-ID. Für 1:1-Chats über den vollen
          // Auflöser (verknüpftes Kind → Kontakt → geteiltes Profil → Chat →
          // AL-ID → „Unbekannt", siehe resolveSenderDisplayName) — ein als
          // Geräte-ID gespeicherter Chat-Name fällt damit auf AL-ID/Name zurück.
          // Gruppen behalten ihren Gruppen-Namen.
          const name = chat
            // 3301 (H4c): a profile's conversation is named by its own row (its
            // identity contact), never by the page's knowledge of that peer.
            ? (chat.isGroup || chat.identityId ? chat.name : resolveSenderDisplayName(chat.id))
            : chatId;
          // 1827: a request to call back notifies like a message, worded as what it is.
          const callbackText = msg.callback ? i18n.t('absence.callbackTheirs', { name }) : null;
          const preview = callbackText ?? messagePreview(msg, 60);
          // 873g: EINE Entscheidung für Toast, native Meldung UND System-
          // Benachrichtigung — decideNotif bündelt Master + Kategorie-Schalter +
          // Ruhe-Modus (Stumm pro Chat, Ruhezeit, Kalender-Block). Vorher folgte
          // der Toast NUR der Chat-Stummschaltung und ignorierte Master/Nachrichten
          // („Schalter da, wirkt nicht" — 873 G1). Eine Datei hängt am eigenen
          // 'files'-Schalter (873 G2), sonst am 'messages'-Schalter.
          const isFileMsg = msg.type === 'file';
          // 3522co: the shell's notice slot is the kind the sender WOKE with — 'file'
          // for every file transfer, a picture and a voice message included
          // (sendP2PFile). Enriching or withdrawing 'message' for a picture that
          // came over a still-standing line posted it as a text („Neue Nachricht"
          // slot) beside the coarse „Neue Datei" (P98 run 2, app in the background).
          const wokeAs = msg.type === 'file' || msg.type === 'image' || msg.type === 'audio' ? 'file' : 'message';
          const decision = decideNotif(isFileMsg ? 'files' : 'messages', { chatId: chat?.id ?? null });
          // 446e/448aq: Was in Toast UND System-Benachrichtigung steht, richtet
          // sich nach der Chat-Vorschau-Stufe. Default seit 459 („full"): Name +
          // Vorschau. „sender" zeigt nur den Namen, „none" generisch „Neue
          // Nachricht" / „Du hast eine neue Nachricht" — kein Name, kein Inhalt
          // (forensik-sicher, übersteht Deinstallation/Selbstlöschung). Name und
          // Vorschau sind hier bereits REIN LOKAL aufgelöst
          // (resolveSenderDisplayName / msg-Vorschau), nie über Push.
          // 459h: WIRKSAME Stufe (FSK-18-Gate) — ein nicht-FSK-18-Konto bleibt hart
          // auf 'none', selbst wenn lokal eine höhere Stufe gespeichert wäre.
          // 3301 (H5b): a hidden identity's conversation is not in the Post —
          // its notice says no name, no preview, no tag, and leads nowhere
          // (CEO 3301t), until it is shown again with the unlock secret.
          const hiddenChat = !!chat && isHiddenConversation(chat);
          const previewLevel = hiddenChat ? 'none' : effectiveChatPreviewLevel();
          // 873g: generischer Fallback ist für Dateien „Neue Datei" statt „Neue
          // Nachricht" (bei Vorschau-Stufe 'none' das Einzige, was erscheint).
          // 3522ct: by the notice's slot, not the message type — a picture fills
          // in the „Neue Datei" notice (wokeAs), and its generic title said
          // „Neue Nachricht": the standing file notice changed its wording.
          const genericTitle = wokeAs === 'file' ? i18n.t('settings.notifContentGenericFileTitle') : i18n.t('settings.notifContentGenericTitle');
          const genericBody = wokeAs === 'file' ? i18n.t('settings.notifContentGenericFileBody') : i18n.t('settings.notifContentGenericBody');
          const previewTitle = previewLevel !== 'none' ? name : genericTitle;
          const previewBody = previewLevel === 'full' ? preview : genericBody;
          // 448bd: Tippen auf den Toast öffnet direkt den passenden Chat.
          const openThisChat = chat && !hiddenChat
            ? () => {
                openChatRef.current?.(chat.id, {
                  id: chat.id,
                  name: chat.isGroup ? chat.name : name,
                  avatarUrl: chat.avatarUrl ?? '',
                  isGroup: chat.isGroup,
                  roomId: chat.roomId,
                  ...(chat.identityId ? { identityId: chat.identityId, peerId: chat.peerId } : {}),
                });
              }
            : undefined;
          // 550o: Der In-App-Toast folgt derselben Staffelung wie die
          // System-Benachrichtigung — none = generisch, sender = nur Name,
          // full = Name + Vorschau. Vorher zeigte der Toast IMMER Name + Inhalt
          // und übersprang den Inhalt-Schalter (chat_preview).
          const toastText = previewLevel === 'full'
            ? (callbackText ?? `${name}: ${preview}`)
            : previewLevel === 'sender'
            ? name
            : genericTitle;
          // 955: Hat der Nutzer genau diese Meldung schon auf dem Handy gesehen
          // und angetippt? Dann ist alles Weitere Lärm — kein Törtchen, keine
          // zweite System-Meldung. Stattdessen wird jetzt eingelöst, was der Tap
          // wollte: der Chat geht auf. Beim Kaltstart trifft die Nachricht erst
          // Sekunden nach dem Tap ein (Leitung neu aufbauen); bis dahin stand der
          // Nutzer auf der Menschen-Liste und musste selbst weitertippen.
          // Nur von dort (bzw. der Startseite) aus öffnen: Ist er inzwischen
          // woanders unterwegs, reißt ihm nichts den Bildschirm weg.
          // Die Vormerkung wird nur EINGELÖST, wenn beides zutrifft:
          //  • diese Nachricht hätte sich überhaupt gemeldet (`decision.show`) —
          //    eine stumme Nachricht kann nie die angetippte gewesen sein, und
          //    sie dürfte den Tap darum auch nicht verbrauchen;
          //  • wir können jetzt auch wirklich handeln, also den Chat öffnen. Der
          //    Nutzer steht noch da, wo der Tap ihn abgesetzt hat (Menschen-Liste
          //    bzw. Startseite). Ist er inzwischen woanders unterwegs, reißt ihm
          //    nichts den Bildschirm weg — dann meldet sich die Nachricht ganz
          //    normal, statt lautlos zu verschwinden.
          const canOpenNow =
            !!openThisChat && !!decision.show &&
            (currentScreenRef.current === 'menschen' || currentScreenRef.current === 'dashboard');
          const tapAlreadySeen = canOpenNow && claimNotificationTapFor(chatId);
          if (tapAlreadySeen) {
            openThisChat!();
          } else {
            if (decision.show) setToast({ text: toastText, type: 'info', onClick: openThisChat });
            // 746 (B3) / 873g: Native Android-Hülle — die generische Weck-Meldung
            // durch Absender (+ Vorschau bei Stufe „full") ersetzen, REIN LOKAL
            // aufgelöst (nie über Push). Nur wenn die Stufe einen Namen zeigt (bei
            // „none" bleibt die generische Meldung). Der Weck-/Enrich-Typ ist 'file'
            // bzw. 'message', damit die native Hülle die passende Kategorie trifft.
            // 955: Nur wenn die App NICHT sichtbar ist. Das Anreichern postet auf
            // der Hülle eine System-Meldung — bei offener App wäre das die zweite
            // Ansage derselben Nachricht neben dem Törtchen. Hier zählt die
            // SICHTBARKEIT, nicht der Fokus: Es ist genau die Frage, die die
            // Hülle sich selbst stellt (`isAppVisible`).
            // 1336: NICHT mehr an `previewLevel !== 'none'` gekoppelt. Das
            // Anreichern trägt zweierlei: den sichtbaren TEXT (Absender/Vorschau)
            // und das SPRUNG-ZIEL. Nur der Text geht die Vorschau-Stufe etwas an;
            // das Ziel ist rein lokal gebildet, steht in keiner Meldung und
            // verrät nichts. Wer „none" gewählt hatte, bekam vorher eine Meldung,
            // deren Tap NIE in seinen Chat führen konnte — die Stufe schaltete
            // still die Navigation mit ab. Bei „none" bleiben Titel/Text nun
            // generisch, nur das Ziel wird nachgereicht.
            // 3495c: muted chat (or quiet time, switch off) — the coarse
            // „Neue Nachricht" the shell posted before it knew the chat goes.
            if (!decision.show && !appIsVisible()) nativeWithdrawWakeup(wokeAs);
            if (decision.show && !appIsVisible()) {
              // Das Sprung-Ziel gleich mitgeben: Hier steht fest, WER geschrieben
              // hat — also führt der Tap direkt in diesen Chat statt nur auf die
              // Menschen-Liste. Rein lokal aufgelöst wie Name und Vorschau.
              // Enrich-Typ = der Typ, mit dem der Sender GEWECKT hat. Seit 873h weckt
              // der Datei-Sender (App.tsx sendP2PFile) mit kind:'file' → die native
              // „Neue Datei"-Meldung wird lokal mit Absender/Vorschau angereichert;
              // Text mit 'message'.
              nativeEnrichWakeup(
                wokeAs,
                previewTitle,
                previewLevel === 'full' ? previewBody : undefined,
                chatId && !hiddenChat ? encodeNotificationTarget(targetForChat(chatId)) : undefined,
              );
            }
            // 955: dito — bei offener App genügt der Hinweis in der App.
            if (decision.show && !appIsInForeground()) {
              postAppNotification(previewTitle, {
                body: previewBody,
                icon: '/favicon.ico',
                tag: hiddenChat ? 'aregoland-msg' : `aregoland-msg-${chatId}`,
                silent: !decision.sound,
              }, hiddenChat ? null : targetForChat(chatId));
            }
            if (decision.vibrate && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate([200]);
            }
          }
        }
      }
      // 1844/2013: das Urteil des Verlaufs von oben. Wirft irgendetwas
      // dazwischen, kommt dieses `return` nie, und die abgewiesene Zusage heisst
      // „nicht abgelegt": keine Quittung, die Nachricht bleibt beim Absender
      // liegen (**P16**).
      return filed;
    }, historyRoomOf);

    // Status-Updates → React State + Pending-Flush
    manager.onStatusChange((roomId, status, error) => {
      setP2PStatuses((prev) => ({ ...prev, [roomId]: { status, error } }));

      if (status === 'connected') {
        // 448s: Ziel ist online → Wakeup-Drossel für diesen Kontakt zurücksetzen,
        // damit eine spätere Offline-Phase sofort wieder weckt, statt ein altes
        // Drossel-Fenster abzuwarten.
        if (roomId.includes(':')) {
          const me = ownIdentityForRoom(roomId);
          const peerId = getPeerIdFromRoomId(roomId, me?.deviceId);
          if (peerId) clearMessageWakeupThrottle(peerId);
          // 999b: Eine stehende Verbindung ist der stärkste Beleg, dass dieses
          // Gerät lebt — rein lokal vermerken (kein Server-Verlauf, siehe
          // device-last-seen). Damit weiß der gedrosselte Tombstone-Rundgang,
          // von wem er zuletzt etwas gehört hat, und fragt gar nicht erst nach.
          if (peerId && isDeviceId(peerId)) markDeviceSeen(peerId);
        }
        // Geräte-Liste VOR den Aufgaben-Paketen nachreichen (explizit gekettet,
        // die Flushes laufen sonst nebenläufig): die Absender-Bindung der
        // Aufgaben-Pakete (task-invitations.ts) ordnet ein Zweitgerät über die
        // geteilte Geräte-Liste dem Konto zu — kommt das Task-Paket zuerst an,
        // würde die erste Meldung nach Reconnect beim Empfänger als ungebunden
        // abgewiesen.
        // Alle Pending-Typen nachreichen (Roster ZUERST, dann roster-abhängige Typen
        // gekettet, Rest unabhängig) — eine Quelle, siehe flushAllPendingTypes.
        // WIEDERHOLUNG, keine neue Ziel-Entscheidung (Schritt E): dieser Room
        // steht in einer Warteschlange, weil `deliver` ihn dort vorgemerkt hat.
        flushAllPendingTypes(roomId);
        // 802 (4.77): „was kam seit X?" — die Pull-Seite zum Flush (Push). Nur an
        // quittungs-fähige 1:1-Gegenseiten, 60s/Room gedrosselt. Der Peer-Cursor sagt,
        // ab welchem Sequenz-Stand die Gegenseite nachliefern soll (null = frisch).
        if (roomId.includes(':') && manager.peerSupportsDelivery(roomId) && shouldRequestDeliveryState(roomId)) {
          void manager.sendDeliveryStateRequest(roomId, loadContactPeerSeq(roomId));
        }
        // 538: Reaktiver Anstoß für einen vorgemerkten Anruf. Ein vorgemerkter
        // Anruf wartet nicht nur auf 'connected', sondern auch auf die geprüfte
        // Signal-Linie (getCallChannelSecurity === 'signal'). Die ECDH→Signal-
        // Konvergenz re-emittiert 'connected' (flushAfterSignalConverged), ohne
        // den p2pStatus-String zu ändern — ChatScreens p2pStatus-Effekt würde
        // also nicht erneut feuern. Dieses Fenster-Ereignis triggert die Pending-
        // Flush-Prüfung bei JEDEM 'connected' (inkl. Signal-Konvergenz) erneut.
        window.dispatchEvent(new CustomEvent('aregoland-p2p-connected', { detail: { room: roomId } }));
      }
    });

    // MLS-Welcome-Outbox (380a) — pro Peer-Room nachreichen. Ist das neue Gerät
    // beim Bootstrap/Abgleich offline gewesen, holt der (Re-)Connect das Welcome
    // direkt P2P nach; der Empfänger tritt der Gruppe bei (onMlsWelcome unten).
    async function flushPendingWelcome(roomId: string) {
      const items = loadWelcomePending(roomId);
      const { welcomeGoneViaNest } = await import("@/app/lib/mls/welcome-pending");
      for (const item of items) {
        // 4354m: my Nest already brought it — not twice.
        const target = getPeerIdFromRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId ?? "") ?? "";
        if (welcomeGoneViaNest(target, item.inner)) { removeWelcomePending(roomId, item.key); continue; }
        const ok = await manager.sendMlsWelcome(roomId, item.inner);
        if (ok) removeWelcomePending(roomId, item.key);
        else break;
      }
    }

    // 63a: Beim (Re-)Connect dem Kontakt das eigene aktuelle Profil schicken,
    // damit Name/Bild/Status auch nach Offline-Phasen nachgereicht werden.
    async function flushProfileShare(roomId: string) {
      if (!roomId.includes(':')) return;
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      // 3301: the page's card goes over the page's rooms only — never as a
      // profile (`buildMyProfileShare` is the page's name and picture). Over a
      // profile's room, to its contact, the profile's own card (U1c).
      if (me.deviceId !== loadIdentity()?.deviceId) {
        const identityId = furtherIdentityOfDevice(me.deviceId);
        const peer = getPeerIdFromRoomId(roomId, me.deviceId);
        if (identityId && peer && findIdentityContact(identityId, peer)) await sendIdentityCardOver(manager, roomId, identityId);
        return;
      }
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !loadContacts().some((c) => c.deviceId === peerId)) return;
      // 69a: Gelöschtes Profil auch beim (Re-)Connect als Lösch-Meldung nachreichen,
      // damit Kontakte, die beim Löschen offline waren, den Eintrag entfernen.
      if (isMyProfileDeleted()) {
        await manager.sendProfileShare(roomId, {
          _t: 'profile_share',
          senderDeviceId: me.deviceId,
          deleted: true,
          updatedAt: getMyProfileUpdatedAt(),
        });
      } else {
        const updatedAt = getMyProfileUpdatedAt();
        // 2943 (Audit K MED 2): nur, was dieser Kontakt sehen darf.
        const recipient = { kind: 'contact' as const, deviceId: peerId };
        await manager.sendProfileShare(roomId, {
          _t: 'profile_share',
          senderDeviceId: me.deviceId,
          profile: buildMyProfileShare(recipient),
          updatedAt,
        });
        // 69b: Großes Avatar-Bild, das nicht inline passt, stückweise nachreichen.
        // 75: gedrosselt über sendAvatarChunks, sonst reißt der große Sende-Burst
        // den geteilten DataChannel ab und der Foto-Versand schlägt fehl.
        const fullAvatar = getMyAvatarBase64(recipient);
        if (fullAvatar && fullAvatar.length > AVATAR_SHARE_MAX) {
          await manager.sendAvatarChunks(
            roomId, me.deviceId, updatedAt,
            chunkAvatar(me.deviceId, updatedAt, fullAvatar),
          );
        }
      }
    }

    // 506 (Phase 2): Beim (Re-)Connect dem Kontakt die eigene Konto-Geräte-Liste
    // nachreichen, damit er nach Offline-Phasen alle Geräte kennt (Anruf/Chat an
    // alle). Reuse der zwischengespeicherten Signatur — kein Hardware-Touch.
    async function flushDeviceRoster(roomId: string) {
      if (!roomId.includes(':')) return;
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isRosterPeer(peerId)) return;
      // 941: mit dem Empfänger bauen, damit die von mir vergebenen Geräte-Namen
      // (peerProfiles) nur an dessen Konto gehen.
      const msg = await buildMyDeviceRosterMessage(peerId);
      if (!msg) return;
      // 1817m/1817o: DIE VORSTELL-NOTIZ HÄNGT AN DER QUITTUNG, NICHT AM SENDEN.
      //
      // Hier stand einmal „ging hinaus → vorgestellt". Gemessen ist das falsch,
      // und zwar in der teuren Richtung: `sendDeviceRoster` gibt `true` auch
      // gegenüber jemandem, der uns gar nicht kennt und die Liste wegwirft — das
      // Tor für die Schwestergeräte ginge auf eine Tatsache auf, die es nicht
      // gibt, und beim Empfänger stünde ein Fremder im Verlauf.
      //
      // Zwei Kennungen, weil die Quittung sagen muss, WAS angekommen ist: als
      // Behauptung oder BEGLAUBIGT. Der Empfänger echot genau eine zurück, und
      // nur die beglaubigte öffnet das Tor. Kein Echo (Alt-Client, Liste
      // verworfen) heißt: keine Notiz, Tor bleibt zu, nur das anlegende Gerät
      // stellt zu — also genau das Verhalten von vorher (**P16**).
      // 1817aa: ERST SENDEN, DANN EROEFFNEN. Stand die Vorstellung schon vor dem
      // Senden offen, galt sie auch dann, wenn nichts hinausging und die
      // Gegenseite gar nichts bekommen hatte — dieselbe Klasse wie „die Leitung
      // nahm die Bytes", nur eine Ebene tiefer.
      const vorstellung = mintRosterIntro(peerId);
      const raus = await manager.sendDeviceRoster(roomId, {
        ...msg,
        _ob: vorstellung.claim,
        _obAttested: vorstellung.attested,
      });
      if (raus) vorstellung.open();
    }

    // 541a: Gruppen-Lifecycle-Events (Einladung, Mitglied-Hinzu/-Entf,
    // Meta-Update, Austritt) an offline gewesene Mitglieder nachreichen.
    // Reihenfolge der Queue beibehalten (z.B. add vor remove), darum bei der
    // ersten Nicht-Zustellung abbrechen statt weiterzuspringen.
    async function flushGroupEvents(roomId: string) {
      if (!roomId.includes(':')) return;
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId) return;
      // 1758m: durch den gemeinsamen Kreis-Lauf — wer quittiert, dessen Eintrag
      // räumt die Quittung (`pkt_ack`), sonst der Sende-Erfolg; Deckel und Frist
      // je Eintrag. Die Reihenfolge der Warteschlange bleibt (add vor remove):
      // bricht einer ab, stoppt der Lauf.
      groupEventReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: groupEventReceipts,
        peerAcknowledges: manager.peerSupportsGroupTimelineAck(roomId),
        items: loadGroupEventPending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'group-timeline', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          async (raum) => (await manager.sendGroupEvent({
            evt: groupEventForSend(item, me.deviceId, ob),
            perMemberRoomIds: [{ deviceId: peerId, room: raum }],
          }))[0]?.delivered === true,
        ),
        clearOnSendOk: (item) => removeGroupEventPending(roomId, item.key),
      });
    }

    // Task-Pakete: EINE Flush-Kette, geteilt mit dem Initial-Mount-Pass der
    // Outbox (use-calendar-sync-outbox) — Typ-Verdrahtung + Reihenfolge-Regel
    // leben in task-invitations.ts (flushTaskPendingQueue).
    async function flushPendingTasks(roomId: string) {
      await flushTaskPendingQueue(manager, roomId);
    }

    /**
     * 1490af: the asks this device made for a waiting moment medium, towards
     * the device that delivered the moment. Kept until the medium lies here.
     * 3892: asked again whenever no byte came for the stall time (momentMediaNumbers().stallMs) — on
     * each new line and on the stall round below. The holder runs one transfer
     * per line and moment, so an ask while bytes still come starts nothing twice.
     */
    const momentMediaAskedAt = new Map<string, number>();
    /** 3892: when the last chunk of an asked medium came in, by moment. */
    const momentMediaProgressAt = new Map<string, number>();
    const momentMediaStalled = (roomId: string, momentId: string, now = Date.now()) =>
      now - Math.max(momentMediaAskedAt.get(`${roomId}|${momentId}`) ?? 0, momentMediaProgressAt.get(momentId) ?? 0) >= momentMediaNumbers().stallMs;
    async function flushMomentMediaAsks(roomId: string) {
      // 4000b: the moments' feed is card 11's in the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      const peerId = me ? getPeerIdFromRoomId(roomId, me.deviceId) : null;
      if (!peerId) return;
      for (const m of momentsWaitingOn(peerId)) {
        if (!m.mediaWaiting?.asked && !m.mediaWaiting?.autoAsk) continue;
        if (!momentMediaStalled(roomId, m.id)) continue;
        // 4220i: the chunks before `from` lie here from a transfer the line broke off.
        const from = manager.momentResumeFrom(roomId, m.id);
        if (await manager.sendMomentMediaRequest(roomId, { _t: 'moment_media_request', momentId: m.id, ...(from > 0 ? { from } : {}) })) momentMediaAskedAt.set(`${roomId}|${m.id}`, Date.now());
      }
    }

    // Momente-Outbox (Kreis) — pro Peer-Room nachreichen.
    //
    // 1758l: durch den gemeinsamen Kreis-Lauf (`flushReceiptQueue`): wer
    // quittiert, dessen Eintrag räumt die Quittung, sonst der Sende-Erfolg; Deckel
    // und Frist je Eintrag. Alle vier Momente-Wege gehören zur Zeile `group-moment`.
    async function flushPendingMoments(roomId: string) {
      // 4000b: the moments' queues are card 11's in the core's cards module.
      await whenCards();
      momentReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: momentReceipts,
        peerAcknowledges: manager.peerSupportsGroupAreaAck(roomId),
        items: loadMomentPending(roomId),
        send: async (item, ob, marks) => {
          const moment = { kind: 'group-moment', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' } as const;
          const mitKennung = <M extends object>(m: M): M => (ob ? { ...m, _ob: ob } : m);
          if (item.kind === 'post') {
            // 4348c: a waiting post goes out as the moment that was shared —
            // its recipient list is the feed's (the pot keeps none); a moment
            // no longer in the feed ends, as one whose medium is gone.
            if (!momentInFeed(item.momentId)) { endMomentPostTrying(roomId, item); return 'skip'; }
            // Die Bytes hängen seit 1461 nicht mehr am wartenden Paket, sondern im
            // Medien-Speicher (`11 Circle Module.md` 11.37) — für die Leitung werden sie hier wieder angehängt.
            // `null` = sie liegen nicht mehr hier (Aufräum-Lauf, Rückzug): dann
            // endet der Versuch für dieses Paket, statt sie für immer zu
            // blockieren. Ein Moment ohne sein Bild ist nicht der Moment, den
            // jemand geteilt hat. 2950d: BEENDET, nicht weggeworfen — sonst
            // stand das Mitglied im Sende-Buch für immer auf „wird zugestellt".
            const wire = await inlineMomentMedia(item.moment);
            if (!wire) { endMomentPostTrying(roomId, item); return 'skip'; }
            const small = await momentSmallForWire(item.moment); // 1490be
            return resendFromQueue(moment, (raum) => manager.sendMoment(raum, wire, ob, small));
          }
          if (item.kind === 'revoke') return resendFromQueue(moment, (raum) => manager.sendMomentRevoke(raum, mitKennung(item.msg), item.groupId ?? sendingGroupIdOfMoment(item.momentId)));
          if (item.kind === 'react') return resendFromQueue(moment, (raum) => manager.sendMomentReact(raum, mitKennung(item.msg), sendingGroupIdOfMoment(item.momentId)));
          return resendFromQueue(moment, (raum) => manager.sendMomentComment(raum, mitKennung(item.msg), sendingGroupIdOfMoment(item.momentId)));
        },
        clearOnSendOk: (item) => removeMomentPending(roomId, item),
      });
    }

    // Taschengeld (11.14) — Einstellungen, Buchungen + Anfragen nachreichen
    async function flushPendingPocketMoney(roomId: string) {
      // 4350d: the waiting pocket money lies in the travelling pot; the common
      // queue run sends it, in the name of THIS device (the receiver binds it
      // to the guardian's or child's account).
      await flushPocketMoneyPendingQueue({
        acknowledges: (r) => manager.peerSupportsPocketMoneyAck(r),
        send: (raum, item, ob) => {
          const me = ownIdentityForRoom(roomId);
          if (!me) return Promise.resolve(false);
          const o = ob ? { _ob: ob } : {};
          if (item.kind === 'config') return manager.sendPocketMoneyConfig(raum, { _t: 'pocket_money_config', senderDeviceId: me.deviceId, config: item.config, ...o });
          if (item.kind === 'entry') return manager.sendPocketMoneyEntry(raum, { _t: 'pocket_money_entry', senderDeviceId: me.deviceId, entry: item.entry, ...o });
          return manager.sendPocketMoneyRequest(raum, { _t: 'pocket_money_request', senderDeviceId: me.deviceId, request: item.request, ...o });
        },
      }, roomId);
    }

    // Bereichs-Einschalt-Stand (11.17) — pro Peer-Room nachreichen
    // 4348d: through the common circle run (`flushReceiptQueue`) and the
    // resend door — row `group-area-switch`, cleared by the receipt of a
    // member that acknowledges it, else by the send success; deadline and cap
    // per entry; a sister device sends only where the member can place it.
    async function flushPendingGroupAreas(roomId: string) {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      // 2950e: a peer taken out of the group (or a group I left) gets no
      // queued state any more — the entry goes instead of going out.
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      for (const config of loadGroupAreasPending(roomId)) {
        const stillMember = !!peerId && loadGroupMembers(config.groupId).some(
          (m) => m.deviceId === peerId || isSenderAccountProven(m.deviceId, peerId),
        );
        if (!stillMember) removeGroupAreasPending(roomId, config.groupId, config.updatedAt);
      }
      areaSwitchReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: areaSwitchReceipts,
        peerAcknowledges: manager.peerSupportsGroupAreaSwitchAck(roomId),
        items: loadGroupAreasPending(roomId),
        send: (config, ob, marks) => resendFromQueue(
          { kind: 'group-area-switch', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => manager.sendGroupAreaConfig(raum, { _t: 'group_areas', senderDeviceId: me.deviceId, config, ...(ob ? { _ob: ob } : {}) }),
        ),
        clearOnSendOk: (config) => removeGroupAreasPending(roomId, config.groupId, config.updatedAt),
      });
    }

    // Die sechs Kreis-Bereiche (Pinnwand, Bringliste, Abstimmung, Stundenplan,
    // Kosten, Budget) gehören zur Zeile `group-area` — ihr Nachsenden geht durch
    // die Nachsende-Tür (1825d). 1758l: und durch den gemeinsamen Kreis-Lauf
    // (`flushReceiptQueue`) — geräumt wird je Ziel von der Quittung oder vom
    // Sende-Erfolg, mit Deckel und Frist je Eintrag.
    async function flushBereich<T extends object>(
      roomId: string,
      ops: ReceiptQueueOps<T>,
      items: WithReceipt<T>[],
      send: (item: T, raum: SendRoom, me: { deviceId: string }, ob: string | null) => Promise<boolean>,
      clearOnSendOk: (item: WithReceipt<T>) => void,
    ): Promise<void> {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      ops.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops,
        peerAcknowledges: manager.peerSupportsGroupAreaAck(roomId),
        items,
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'group-area', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => send(item, raum, me, ob),
        ),
        clearOnSendOk,
      });
    }
    const kennung = (ob: string | null) => (ob ? { _ob: ob } : {});

    // Pinnwand-Einträge (11.18) — pro Peer-Room nachreichen
    async function flushPendingPinboard(roomId: string) {
      await flushBereich(roomId, pinboardReceipts, loadPinboardPending(roomId),
        (entry, raum, me, ob) => manager.sendPinboard(raum, { _t: 'pinboard_post', senderDeviceId: me.deviceId, entry, ...kennung(ob) }),
        (entry) => removePinboardPending(roomId, entry.id, entry.updatedAt));
    }

    // Anhänge (11.20) — je Peer-Room nachreichen: Id aus der Outbox, Blob aus IndexedDB.
    // 2950q: durch den gemeinsamen Kreis-Lauf — wer Anhänge quittiert
    // (`attachmentAckCapable`), dessen Eintrag räumt erst die Quittung, und die
    // kommt erst, wenn die Bytes dort im Speicher liegen.
    async function flushPendingAttachments(roomId: string) {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      attachmentReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: attachmentReceipts,
        peerAcknowledges: manager.peerSupportsAttachmentAck(roomId),
        items: loadAttachmentPending(roomId),
        send: async ({ attachmentId }, ob, marks) => {
          const blob = await getAttachment(attachmentId);
          if (!blob) { removeAttachmentPending(roomId, attachmentId); return 'skip'; } // Blob weg → nichts nachzureichen
          return resendFromQueue(
            { kind: 'group-area', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
            (raum) => manager.sendAttachment(raum, { attachmentId, dataUrl: blob.dataUrl, mime: blob.mime, groupId: blob.groupId, scope: blob.scope, senderDeviceId: me.deviceId }, ob), // 2943 (G MED 8)
          );
        },
        clearOnSendOk: (item) => removeAttachmentPending(roomId, item.attachmentId),
      });
    }

    // „Wer bringt was"-Listen (11.19) — pro Peer-Room nachreichen
    async function flushPendingBring(roomId: string) {
      await flushBereich(roomId, bringReceipts, loadBringPending(roomId),
        (list, raum, me, ob) => manager.sendBringList(raum, { _t: 'bring_list_post', senderDeviceId: me.deviceId, list, ...kennung(ob) }),
        (list) => removeBringPending(roomId, list.id));
    }

    // „Essen" offers (0.1.107) — per peer room, like „Wer bringt was".
    async function flushPendingFood(roomId: string) {
      await flushBereich(roomId, foodReceipts, loadFoodPending(roomId),
        (offer, raum, me, ob) => manager.sendFoodOffer(raum, { _t: 'food_offer_post', senderDeviceId: me.deviceId, offer, ...kennung(ob) }),
        (offer) => removeFoodPending(roomId, offer.id));
    }

    // Einkaufsliste (5.62) — pro Haushalts-Peer-Room den wartenden Voll-Stand nachreichen
    async function flushPendingShoppingList(roomId: string): Promise<void> {
      // 3897an: the receipt rules are card 11's, in the core's cards module —
      // the other kinds of the chain do not wait for it.
      if (!cardsReady()) {
        void whenCards().then(() => flushPendingShoppingList(roomId)).catch((err: unknown) => console.warn('[p2p] shopping flush failed', err));
        return;
      }
      // 4350c: the waiting version lies in the travelling pot; the common queue run sends it.
      await flushShoppingPendingQueue(manager, roomId);
    }

    // Abstimmungen (11.21) — pro Peer-Room nachreichen
    async function flushPendingPoll(roomId: string) {
      await flushBereich(roomId, pollReceipts, loadPollPending(roomId),
        (poll, raum, me, ob) => manager.sendPoll(raum, { _t: 'poll_post', senderDeviceId: me.deviceId, poll, ...kennung(ob) }),
        (poll) => removePollPending(roomId, poll.id));
    }

    // Stundenpläne (11.28) — pro Peer-Room nachreichen
    async function flushPendingTimetable(roomId: string) {
      await flushBereich(roomId, timetableReceipts, loadTimetablePending(roomId),
        (plan, raum, me, ob) => manager.sendTimetablePlan(raum, { _t: 'timetable_plan', senderDeviceId: me.deviceId, plan, ...kennung(ob) }),
        (plan) => removeTimetablePending(roomId, plan.id));
    }

    // Kosten-Items (11.22) — Ausgaben/Ausgleiche pro Peer-Room nachreichen
    async function flushPendingCost(roomId: string) {
      await flushBereich(roomId, costReceipts, loadCostPending(roomId),
        (p, raum, me, ob) => manager.sendCostItem(raum, { _t: 'cost_item', senderDeviceId: me.deviceId, kind: p.kind, item: p.item, ...kennung(ob) }),
        (p) => removeCostPending(roomId, p.item.id));
    }

    // Budget-Items (11.23) — pro Peer-Room nachreichen
    async function flushPendingBudget(roomId: string) {
      await flushBereich(roomId, budgetReceipts, loadBudgetPending(roomId),
        (p, raum, me, ob) => manager.sendBudgetItem(raum, { _t: 'budget_item', senderDeviceId: me.deviceId, kind: p.kind, item: p.item, ...kennung(ob) }),
        (p) => removeBudgetPending(roomId, p));
    }

    // Points of a group (11.78)
    async function flushPendingPoints(roomId: string) {
      await flushBereich(roomId, pointsReceipts, loadPointsPending(roomId),
        ({ groupId, kind, id, item, relay }, raum, me, ob) => manager.sendPointsItem(raum, { _t: 'points_item', senderDeviceId: me.deviceId, groupId, kind, id, item, ...(relay ? { relay } : {}), ...kennung(ob) }),
        (p) => removePointsPending(roomId, p));
    }

    // Familien-Runden (11.15) — pro Peer-Room nachreichen
    async function flushPendingFamilyRound(roomId: string) {
      // 4350e: the waiting rounds lie in the travelling pot; the common queue
      // run sends them, in the name of THIS device.
      await flushFamilyRoundPendingQueue({
        acknowledges: (r) => manager.peerSupportsFamilyRoundAck(r),
        send: (raum, round, ob) => {
          const me = ownIdentityForRoom(roomId);
          if (!me) return Promise.resolve(false);
          return manager.sendFamilyRound(raum, { _t: 'family_round', senderDeviceId: me.deviceId, round, ...(ob ? { _ob: ob } : {}) });
        },
      }, roomId);
    }

    // 5737c: the Nest invitations and declines waiting for this line (house
    // queues in the travelling pot), sent in the name of THIS device; cleared
    // only by the receipt (`ack`), so every send carries its id.
    async function flushPendingNestInvites(roomId: string) {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      if (loadNestInvitePending(roomId).length) {
        nestInviteReceipts.ensureDeadlines(roomId);
        await flushReceiptQueue({
          roomId,
          ops: nestInviteReceipts,
          peerAcknowledges: true,
          items: loadNestInvitePending(roomId),
          send: (item, ob, marks) => resendFromQueue(
            { kind: 'nest-invite', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
            (raum) => manager.sendNestInvite(raum, { _t: 'nest_invite', senderDeviceId: me.deviceId, invite: item, ...kennung(ob) }),
          ),
          clearOnSendOk: (item) => { removeNestInvitePending(roomId, item); },
        });
      }
      if (loadNestAnswerPending(roomId).length) {
        nestAnswerReceipts.ensureDeadlines(roomId);
        await flushReceiptQueue({
          roomId,
          ops: nestAnswerReceipts,
          peerAcknowledges: true,
          items: loadNestAnswerPending(roomId),
          send: (item, ob, marks) => resendFromQueue(
            { kind: 'nest-invite-answer', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
            (raum) => manager.sendNestInviteAnswer(raum, { _t: 'nest_invite_answer', senderDeviceId: me.deviceId, answer: item, ...kennung(ob) }),
          ),
          clearOnSendOk: (item) => { removeNestAnswerPending(roomId, item); },
        });
      }
    }

    // Räume-Aufgaben-Outbox (1158a) — pro Peer-Room nachreichen
    // Shared with the mount drain (use-calendar-sync-outbox): one flush per room at a time.
    function flushPendingRoomTasks(roomId: string) {
      return flushRoomTaskPendingQueue(manager, roomId);
    }

    // Abwesenheits-Outbox (379d) — pro Peer-Room nachreichen
    // Shared with the mount drain (use-calendar-sync-outbox): one flush per room at a time.
    function flushPendingAbsence(roomId: string) {
      return flushAbsencePendingQueue(manager, roomId);
    }

    /**
     * 4349: the chat signals of this line — corrections and deleted messages —
     * through the common queue run (`flushReceiptQueue`) and the resend door
     * (rows `message-edit`, `message-delete`): cleared by the receipt of a
     * device that acknowledges them (`chatSignalAckCapable`), else by the send
     * success; deadline and cap per entry; a sister device sends only where
     * the recipient can place it. Runs after the text: a correction before its
     * message would find nothing there (the recipient then does not
     * acknowledge it, and it comes again).
     */
    async function flushPendingChatSignals(roomId: string) {
      const peerAcknowledges = manager.peerSupportsChatSignalAck(roomId);
      editReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: editReceipts,
        peerAcknowledges,
        items: loadEditPending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'message-edit', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => sendMessageEdit(manager, raum, item, ob ? { _ob: ob } : {}),
        ),
        clearOnSendOk: (item) => removeEditPending(roomId, item.msgId),
      });
      deleteReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: deleteReceipts,
        peerAcknowledges,
        items: loadDeletePending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'message-delete', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => sendMessageDelete(manager, raum, item, ob ? { _ob: ob } : {}),
        ),
        clearOnSendOk: (item) => removeDeletePending(roomId, item.msgId),
      });
    }

    /** 4349: a waiting „delete for both" of this line — before the text, as before (row `chat-clear`). */
    async function flushPendingChatClear(roomId: string) {
      if (!loadChatClearPending(roomId).length) return;
      chatClearReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: chatClearReceipts,
        peerAcknowledges: manager.peerSupportsChatSignalAck(roomId),
        items: loadChatClearPending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'chat-clear', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => manager.sendChatClear(raum, { roomId, upTo: item.upTo, last: item.last, at: item.at, ...(ob ? { _ob: ob } : {}) }),
        ),
        clearOnSendOk: () => clearPendingChatClear(roomId),
      });
    }

    // Buchungs-Outbox (379c) — pro Peer-Room nachreichen
    // Shared with the mount drain (use-calendar-sync-outbox): one flush per room at a time.
    function flushPendingBooking(roomId: string) {
      return flushBookingPendingQueue(manager, roomId);
    }

    /**
     * 901 / 4349b: the ask as it goes on the wire — it names the ASKING device
     * (`askedBy`), also when a sister device delivers it: the contact answers
     * that device. 3005e: my name only to a peer who may see my „Persönliche Daten".
     */
    function restoreAskWire(roomId: string, item: PendingRestoreAsk, ob: string | null): HistoryRestoreRequestMessage | null {
      const me = ownIdentityForRoom(roomId);
      if (!me) return null;
      const askPeer = getPeerIdFromRoomId(roomId, me.deviceId);
      return {
        _t: 'history_restore_request',
        requestId: item.requestId,
        fromDeviceId: item.askedBy,
        fromName: askPeer ? ownNameTo(ownShareableName(), [askPeer], me.deviceId) : NO_NAME,
        ts: new Date().toISOString(),
        ...(ob ? { _ob: ob } : {}),
      };
    }

    /**
     * 901 / 4349b: the yes, packet by packet, built from THIS device's own copy
     * of the chat with the asking device's person (`buildRestorePackets` — today's
     * state, what was deleted stays deleted). Every packet carries the same `_ob`;
     * the asker acknowledges it once the history is complete. `true` only when
     * every packet went out — a break leaves the order, the next run starts over.
     */
    async function sendRestorePackets(room: SendRoom, roomId: string, item: PendingRestoreGrant, ob: string | null): Promise<boolean> {
      const me = ownIdentityForRoom(roomId);
      if (!me) return false;
      const packets = buildRestorePackets(resolveCanonicalRoomId(roomId, me.deviceId));
      const extra = ob ? { _ob: ob } : {};
      if (packets.length === 0) {
        // Ja erteilt, aber nichts (mehr) zu geben — sauber melden statt schweigen.
        return manager.sendHistoryRestoreChunk(room, { _t: 'history_restore_chunk', requestId: item.requestId, idx: 0, total: 0, messages: [], ...extra });
      }
      // 7063: without a line every packet goes to the contact's Nest, not the first alone.
      const all = await sendAllOfOne(roomId, packets, (messages, idx) => manager.sendHistoryRestoreChunk(room, {
        _t: 'history_restore_chunk', requestId: item.requestId, idx, total: packets.length, messages, ...extra,
      }));
      if (!all) return false;
      logDiag('chat', 'history restore → peer', `room=${shortId(roomId)} n=${packets.length}`);
      return true;
    }

    /**
     * 4349b: a fresh ask or yes — through the delivery door (rows
     * `history-restore-ask` / `history-restore-grant`): parked before sending in
     * the travelling pot, cleared by the receipt of a device that acknowledges
     * it (`restoreAckCapable`), else by the send success; woken silently, and to
     * the contact's Nest without a line.
     */
    async function deliverRestore(detail: RestoreFlushDetail) {
      const roomId = detail.roomId;
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peer = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peer) return;
      const waker = { deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signingKey: getSigningKey(me) };
      const common = {
        ensure: (t: { roomId: string }) => manager.connect(t.roomId),
        acknowledges: (t: { roomId: string }) => manager.peerSupportsRestoreAck(t.roomId),
        wake: (t: Parameters<typeof sendDeliveryWake>[1], how: Parameters<typeof sendDeliveryWake>[2]) => sendDeliveryWake(waker, t, how, { chat: t.roomId }),
      };
      if (detail.ask) {
        const ask = loadRestoreAsk(roomId);
        if (!ask || loadRestoreAskPending(roomId).some((q) => q.requestId === ask.requestId)) return;
        const item: PendingRestoreAsk = { requestId: ask.requestId, askedBy: me.deviceId };
        await deliver('history-restore-ask', { fromDeviceId: me.deviceId, anchors: [peer] }, {
          ...common,
          park: (t, ack) => addRestoreAskPending(t.roomId, item, ack),
          unpark: (t) => clearRestoreAskPending(t.roomId),
          send: async (t, ack) => {
            const wire = restoreAskWire(t.roomId, item, ack);
            return !!wire && manager.sendHistoryRestoreRequest(t.room, wire);
          },
        });
      }
      if (detail.grant) {
        const item: PendingRestoreGrant = { requestId: detail.grant.requestId, grantedAt: detail.grant.grantedAt };
        await deliver('history-restore-grant', { fromDeviceId: me.deviceId, anchors: [peer] }, {
          ...common,
          park: (t, ack) => addRestoreGrantPending(t.roomId, item, ack),
          unpark: (t) => clearRestoreGrant(t.roomId),
          send: (t, ack) => sendRestorePackets(t.room, t.roomId, item, ack),
        });
      }
    }

    /**
     * 901 / 4349b: the waiting ask of this line — through the common queue run
     * (`flushReceiptQueue`) and the resend door; a sister device sends only
     * where the contact can place it, and names the asking device.
     */
    async function flushRestoreAsk(roomId: string) {
      if (!loadRestoreAskPending(roomId).length) return;
      restoreAskReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: restoreAskReceipts,
        peerAcknowledges: manager.peerSupportsRestoreAck(roomId),
        items: loadRestoreAskPending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'history-restore-ask', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          async (raum) => {
            const wire = restoreAskWire(roomId, item, ob);
            return !!wire && manager.sendHistoryRestoreRequest(raum, wire);
          },
        ),
        clearOnSendOk: () => clearRestoreAskPending(roomId),
      });
    }

    /**
     * 901 / 4349b: the waiting yes of this line (towards the asking device).
     * Its trying ends after seven days, as the yes itself does (`RESTORE_LIMITS.ttlMs`).
     */
    async function flushRestoreGrant(roomId: string) {
      if (!loadRestoreGrant(roomId)) return;
      restoreGrantReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: restoreGrantReceipts,
        peerAcknowledges: manager.peerSupportsRestoreAck(roomId),
        items: loadRestoreGrantPending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'history-restore-grant', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => sendRestorePackets(raum, roomId, item, ob),
        ),
        clearOnSendOk: () => clearRestoreGrant(roomId),
      });
    }

    /**
     * 901c: Die gemeinsamen Termine ausliefern. Anders als der Verlauf braucht
     * das kein „Ja" — zurück geht nur, woran der Fragende ohnehin beteiligt ist
     * (Begründung in `calendar-resync.ts`). Der Auftrag bleibt liegen, bis ALLE
     * Pakete durch sind; der nächste Flush baut sie frisch und schickt sie neu.
     * Der Empfänger legt nur an, was er noch nicht hat — ein zweiter Durchlauf
     * dupliziert also nichts.
     */
    /**
     * 4349c: the packets of one owed resync, built from THIS device's calendar
     * for the asking device (the pair room's other side); every packet carries
     * the same `_ob`. Nothing shared to give: the order ends here (`"skip"`).
     */
    async function sendResyncFor(room: SendRoom, roomId: string, item: PendingCalendarResync, ob: string | null): Promise<boolean | 'skip'> {
      const me = ownIdentityForRoom(roomId);
      const peerId = me ? getPeerIdFromRoomId(roomId, me.deviceId) : null;
      if (!me || !peerId) return false;
      const result = await sendCalendarResyncPackets({
        roomId,
        requestId: item.requestId,
        peerId,
        myDeviceId: me.deviceId,
        myName: ownShareableName(), // 3005e: gated per invitee in `buildCalendarInviteMessage`
        send: (packet) => manager.sendCalendarResyncOffer(room, { _t: 'calendar_resync_offer', ...packet, ...(ob ? { _ob: ob } : {}) }),
      });
      if (result === 'nothing') { clearCalendarResync(roomId); return 'skip'; }
      if (result === 'done') logDiag('day', 'calendar resync → peer', `room=${shortId(roomId)}`);
      return result === 'done';
    }

    /**
     * 4349c: a fresh resync order (an ask came in) — through the delivery door
     * (row `calendar-resync`) towards the ASKING device: parked before sending
     * in the travelling pot, woken silently, to its Nest without a line.
     */
    async function deliverCalendarResyncOrder(roomId: string, requestId: string) {
      const me = ownIdentityForRoom(roomId);
      const peer = me ? getPeerIdFromRoomId(roomId, me.deviceId) : null;
      if (!me || !peer) return;
      const item: PendingCalendarResync = { requestId, createdAt: Date.now() };
      const waker = { deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signingKey: getSigningKey(me) };
      await whenCards();
      await deliver('calendar-resync', { fromDeviceId: me.deviceId, anchors: [peer] }, {
        ensure: (t) => manager.connect(t.roomId),
        acknowledges: (t) => manager.peerSupportsCalendarResyncAck(t.roomId),
        park: (t, ack) => addCalendarResyncPending(t.roomId, item, ack),
        unpark: (t) => clearCalendarResyncPending(t.roomId),
        send: async (t, ack) => (await sendResyncFor(t.room, t.roomId, item, ack)) === true,
        wake: (t, how) => sendDeliveryWake(waker, t, how, { chat: t.roomId }),
      });
    }

    /**
     * 901c / 4349c: the owed shared appointments of this line — through the
     * common queue run and the resend door; a sister device sends only where
     * the asker can place it, from its own calendar. Built fresh each run: the
     * asker only lays what it does not have yet.
     */
    async function flushCalendarResync(roomId: string) {
      if (!loadCalendarResync(roomId)) return;
      await whenCards();
      calendarResyncReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: calendarResyncReceipts,
        peerAcknowledges: manager.peerSupportsCalendarResyncAck(roomId),
        items: loadCalendarResyncPending(roomId),
        send: async (item, ob, marks) => {
          let skipped = false;
          const r = await resendFromQueue(
            { kind: 'calendar-resync', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
            async (raum) => {
              const out = await sendResyncFor(raum, roomId, item, ob);
              if (out === 'skip') { skipped = true; return true; }
              return out;
            },
          );
          return skipped ? 'skip' : r;
        },
        clearOnSendOk: () => clearCalendarResync(roomId),
      });
    }

    // 1645a: die EINE Flush-Kette, dieselbe wie beim Mount-Durchgang. Vorher
    // hielt jeder Aufrufer seine eigene, und sie waren verschieden: diese hier
    // kannte `slot_request`/`slot_response` nicht — ein solcher Eintrag am
    // Anfang der Warteschlange blieb auf `ok = false` stehen und blockierte beim
    // Wiederverbinden den ganzen Room.
    async function flushPendingCalendar(roomId: string) {
      await flushCalendarPendingQueue(manager, roomId);
    }

    // Pro Room höchstens EIN Flush gleichzeitig. Ohne diesen Riegel könnten zwei
    // gleichzeitige Auslöser (z.B. 'connected'-Status UND das 'online'-Ereignis)
    // dieselbe Warteschlange parallel laden und jede Nachricht doppelt schicken.
    const flushingRooms = new Set<string>();
    /** Rooms a trigger came for while their flush ran (6863). */
    const flushOnceMore = new Set<string>();

    /**
     * 1758: DER KREIS-HAKEN SAGT DEN ZUSTAND DES EIGENEN GERÄTS.
     *
     * Eine Kreis-Sendung liegt je Mitglied einmal in der Warteschlange seines
     * Paar-Raums. Eine einzelne Quittung räumt genau einen dieser Einträge —
     * sie sagt also etwas über EIN fremdes Gerät, und genau das bekommt der
     * Absender nie zu sehen (**P9**). Umgestellt wird der Haken darum erst,
     * wenn NICHTS mehr bei mir liegt: „ist von mir weg". Kein Zähler, keine
     * Namensliste, kein „drei von fünf".
     *
     * Die Gegenrichtung ist genauso wichtig: gar nichts zu tun liesse den Haken
     * für immer auf „liegt noch hier" stehen, obwohl die Sendung längst weg ist
     * — ein Nein der App, das nicht mehr stimmt (**P16**).
     */
    function markiereKreisWegVonMir(
      texte: PendingMessage[],
      dateien: Promise<PendingFile[]>,
    ): void {
      const fertig = (groupId: string, msgId: string) => {
        updateMessagesStatus(groupId, [msgId], 'delivered');
        if (activeChatDataRef.current?.roomId === groupId && activeChatStatusRef.current) {
          activeChatStatusRef.current(msgId, 'delivered');
        }
      };
      for (const m of texte) {
        if (!m.groupId || isGroupMessageQueued(m.groupId, m.msgId)) continue;
        fertig(m.groupId, m.msgId);
      }
      void dateien.then(async (entfernt) => {
        for (const f of entfernt) {
          if (!f.groupId || await isGroupFileQueued(f.groupId, f.msgId)) continue;
          fertig(f.groupId, f.msgId);
        }
      }).catch(() => { /* Warteschlange nicht lesbar — der Haken bleibt, wo er ist */ });
    }

    // 4126: what the flush skips as sent too recently is looked at again when
    // its spacing ends — on a line that stays up, nothing else runs the flush.
    const resendRecheck = createResendRecheck({
      run: (roomId) => {
        if (!manager.isConnected(roomId)) return; // the next 'connected' flushes it
        if (flushingRooms.has(roomId)) { resendRecheck.later(roomId, 0); return; }
        void flushPending(roomId).catch((err) => console.warn('[p2p] recheck flush failed', err));
      },
    });
    // 4249: a send the door recorded is looked at again when its spacing ends —
    // not only a skip. 01.11 kind2 sent its test picture to kind over a line
    // that stood the whole 300 s; the send was not acknowledged, no flush ran
    // after it (no new line, wave or wake), and it lay with 0 resends. Only the
    // kinds `flushPending` resends; if the receipt came first, the queue is
    // empty and the flush does nothing.
    const offDoorSend = onDoorSendNoted((kind, roomId, dueInMs) => {
      if (kind === 'message' || kind === 'group-message' || kind === 'file' || kind === 'group-file') {
        resendRecheck.later(roomId, dueInMs);
      }
    });

    // 6863: an order the brake holds goes when the brake ends. Every queue of
    // the pot skips a held order, so the whole room is flushed then.
    const brakeRecheck = createResendRecheck({
      run: (roomId) => {
        if (manager.isConnected(roomId)) flushAllPendingTypes(roomId); // else the next 'connected' flushes it
      },
    });
    const offBrakeHeld = onBrakeHeld((target, dueInMs) => {
      const roomId = roomOfTarget(target);
      if (!roomId) return;
      if (!brakeRecheck.pending().includes(roomId)) {
        logDiag('delivery', 'brake holds', `room=${shortId(roomId)} again in ${Math.round(dueInMs / 1000)}s (another own device tried)`);
      }
      brakeRecheck.later(roomId, dueInMs);
    });

    async function flushPending(roomId: string) {
      // 6863: a trigger during a run asks for one more look after it — what the
      // run had passed already would wait for the next line otherwise.
      if (flushingRooms.has(roomId)) { flushOnceMore.add(roomId); return; }
      flushingRooms.add(roomId);
      const skipped = (inMs: number) => resendRecheck.later(roomId, inMs);
      try {
        await flushPendingChatClear(roomId);

        // 1816 (Card 0.69): ERST FRAGEN, DANN NACHSENDEN. Was die Gegenseite
        // schon hat, räumt ihre Antwort über denselben Weg wie `msg_ack`
        // (`onDeliveryAck` unten) — beide Warteschlangen werden darum erst
        // danach gelesen. Keine Antwort binnen der Frist: alles geht raus wie
        // vorher. Die Frage deckt auch Aufgaben und Termine dieses Raums; deren
        // Flush wartet auf dieselbe Antwort, statt eine zweite zu stellen.
        await askBeforeResend(manager, roomId);

        // 1831: Bestands-Einträge bekommen ihre Frist, bevor der Lauf sie
        // ansieht (**S15**) — danach trägt jeder Eintrag eine.
        setPendingOrderDeadlines(roomId);
        const pending = loadPendingMessages(roomId);
        if (pending.length > 0) {
          // Reihenfolge wahren: bricht eine Nachricht ab, stoppen wir — der nächste
          // Auslöser (Reconnect, App-Vordergrund, 'online') reicht den Rest nach.
          // 664: Einträge mit `groupId` sind Gruppen-Nachrichten — die gehen als
          // `group_msg` an genau diesen Peer nach (sendGroupText mit Einzel-Ziel),
          // damit sie beim Empfänger im Gruppen-Verlauf landen. Ihr Chat-Verlauf
          // liegt unter der groupId, nicht unter dem Pair-Room.
          const flushMe = ownIdentityForRoom(roomId);
          const flushPeerId = getPeerIdFromRoomId(roomId, flushMe?.deviceId);
          const delivered1to1: string[] = [];     // 802: bleiben in der Queue (Quittung räumt) — nur fürs Log
          const deliveredGroup: Array<{ msgId: string; groupId: string }> = [];
          // 3362: which attempt each resend of this run was — the door's first
          // send is attempt 1, so a queue resend is its unacknowledged runs + 2
          // (the same count as the resend note of `resendFromQueue`).
          const resentAttempts: number[] = [];
          // 1758/1831: nur noch der Kreis-Eintrag an eine Gegenseite OHNE
          // Kreis-Quittung („gesendet = raus"). Der Attempts-Deckel füllt diese
          // Liste nicht mehr — er beendet das Versuchen, statt zu entfernen.
          const cappedRemove: string[] = [];
          // 1817: Der Topf-Eintrag neben der Ansicht — er trägt, was die
          // Ansicht nicht braucht und die zwei Regeln unten brauchen: wer den
          // Auftrag angelegt hat (Erkennung) und wer zuletzt einen Versuch
          // gemacht hat (Bremse).
          const orders = new Map(
            (flushPeerId ? loadOrders(flushPeerId) : []).map((o) => [o.receipt, o] as const),
          );
          // 1758h: Quittiert diese Gegenseite Kreis-Inhalte? Einmal je Lauf
          // gelesen — dieselbe Antwort entscheidet, was den Kreis-Eintrag
          // räumt, und ob ein Schwestergerät ihn übernehmen darf.
          const kreisQuittiert = manager.peerSupportsGroupAck(roomId);
          for (const item of pending) {
            // 1831: Ist das Versuchen vorbei — Frist abgelaufen, Deckel
            // erreicht oder die Gegenseite hat gesperrt —, wird nicht mehr
            // gesendet. Der Eintrag BLEIBT: er steht beim Absender als „nicht
            // zugestellt" und kann erneut gesendet werden (**P16**). Bis 1831
            // flog er hier still aus der Warteschlange.
            // 1827: held while the recipient's absence lasts — the row says so
            // (`expiry.absence`), and only towards that person.
            if (tryingEndedFor(item.groupId ? 'group-message' : 'message', flushPeerId, item.triesUntil, item.attempts ?? 0)) {
              // Der Delta-Nachlieferer liest aus der Sende-Historie, nicht aus
              // dieser Warteschlange — ohne diese Zeile schickte er weiter.
              forgetContactSend(roomId, 'msg', item.msgId);
              continue;
            }
            const order = orders.get(item.msgId);
            // ERKENNUNG VOR ZUSTELLUNG (1817k). Ein Gerät stellt nur an einen
            // Empfänger zu, der es dem richtigen Konto zurechnen kann; sonst
            // sieht der Empfänger keinen Doppel-Eintrag, sondern einen FREMDEN.
            // „Nein" heißt: der Eintrag bleibt liegen und das bekannte Gerät
            // stellt zu, wenn es zurückkommt — also genau das Verhalten von
            // heute, kein Rückschritt.
            //
            // 1758h: the gate also asks what clears THIS entry. A circle entry
            // towards a peer without circle receipts clears on its own send
            // success; a sister device must not take it over (**S10**).
            if (order && !mayIDeliver(order, kreisQuittiert)) continue;
            // DIE BREMSE, KEIN SCHLOSS (1817f). Hat ein anderes eigenes Gerät
            // gerade einen Versuch gemacht, fange ich nicht auch noch an. Ist
            // der Abgleich noch nicht durch, stellen zwei zu — das kostet Bytes
            // und ist beim Empfänger unsichtbar (gemessen, 1801s §1): entdoppelt
            // wird beim Ablegen über die Kennung, und die reist mit dem Auftrag.
            // Übersprungen heißt nicht verloren: der nächste Anstoß nimmt den
            // Eintrag wieder mit. Beim Empfänger landet er dann nach seiner
            // ANKUNFT, nicht nach der Schreib-Zeit: kein Chat-Paket trägt eine,
            // der Empfänger stempelt seine eigene Uhr und hängt hinten an
            // (gelesen, 1834ac Q3) — hier stand bis dahin das Gegenteil.
            if (order && !takeBrakeTurn(order)) continue;
            if (item.groupId) {
              if (!flushMe || !flushPeerId) break;
              const members = loadGroupMembers(item.groupId);
              // 2786e: or *I* am no longer in the circle (0.1.78) — the same
              // sure no, the entry stays as „nicht zugestellt".
              if (groupMembershipEnded(item.groupId, flushMe.deviceId) || !members.some((m) => m.deviceId === flushPeerId)) {
                // 1831n: DER EMPFÄNGER IST NICHT MEHR IM KREIS — das Gerät weiß
                // damit sicher, dass nichts ankommt, und hört sofort auf
                // (**S2** „Warten hat eine Frist — ein Nein kommt sofort").
                //
                // HIER FLOG DER EINTRAG BIS 1831n AUS DER WARTESCHLANGE, und
                // das war die stille Form desselben Vorgangs: beim Absender
                // wird aus dem VERSCHWINDEN eines Eintrags ein „zugestellt" —
                // ein Ja, das nie stattgefunden hat (**P16**). Jetzt endet nur
                // das Versuchen; die Sendung bleibt liegen und steht als „nicht
                // zugestellt".
                endPendingMessageTrying(roomId, item.msgId);
                forgetContactSend(roomId, 'msg', item.msgId);
                continue;
              }
              // 1758: DER KREIS NACHSENDEN — Feld für Feld wie das 1:1 daneben.
              // Bis hierher stand hier „gesendet = raus": der Eintrag flog auf
              // `delivered === true` aus der Queue, und der Status sprang
              // optimistisch auf 'delivered'. Beides ist genau das, was drei
              // Zeilen tiefer für das 1:1 seit 802 nicht mehr gilt — `send()`
              // beweist keine Zustellung. Jetzt: Drossel gegen zwei gleichzeitig
              // anlaufende Nachsende-Wege, Deckel gegen eine still blockierende
              // Gegenseite, und geräumt wird von der Quittung (onDeliveryAck).
              const gkey = packetKey(roomId, 'msg', item.msgId);
              // 2042: the spacing lets up with every run the line took unacknowledged.
              if (wasRecentlySent(gkey, item.attempts ?? 0)) { skipped(packetDueInMs(gkey, item.attempts ?? 0)); continue; }
              markPacketSent(gkey, item.attempts ?? 0);
              const groupClearedBy = clearedByFor('group-message', kreisQuittiert);
              const groupOk = await resendFromQueue(
                { kind: 'group-message', roomId, receipt: groupClearedBy === 'ack' ? item.msgId : null, unackedBefore: item.attempts ?? 0, via: 'queue' },
                async (raum) => (await manager.sendGroupText({
                  groupId: item.groupId!,
                  msgId: item.msgId,
                  text: item.text,
                  senderDeviceId: flushMe.deviceId,
                  senderName: ownNameTo(ownShareableNameAs(flushMe.deviceId), [flushPeerId], flushMe.deviceId), // 3005e
                  perMemberRoomIds: [{ deviceId: flushPeerId, room: raum }],
                  groupMeta: groupWireMeta(item.groupId!),
                  members,
                  sentAt: item.sentAt, // the ORIGINAL send moment, as for 1:1
                  re: item.reply, // 3382y: the reply's quote travels on every resend
                }))[0]?.delivered === true,
              );
              // 2148b: the door's own spacing said not yet — the packet throttle above
              // was set a moment before the door's record; skip it, as the throttle would.
              if (groupOk === 'not-due') { unmarkPacketSent(gkey); skipped(resendDueInMs('group-message', roomId, groupClearedBy === 'ack' ? item.msgId : null, item.attempts ?? 0)); continue; }
              if (!groupOk) { unmarkPacketSent(gkey); break; }
              deliveredGroup.push({ msgId: item.msgId, groupId: item.groupId });
              resentAttempts.push((item.attempts ?? 0) + 2);
              // Eine Gegenseite, die Kreis-Inhalte gar nicht quittiert (Fassung
              // vor 1758), räumt den Eintrag nie — für sie gilt weiter
              // „gesendet = raus", sonst läge er bis zum Deckel. Für jede
              // quittungs-fähige zählt nur der Deckel. 1758h: die Zeile sagt
              // es je Ziel (`clearedBy: "ack-if-acknowledged"`), nicht diese Stelle.
              if (groupClearedBy === 'own-send-ok') {
                cappedRemove.push(item.msgId);
              } else {
                // 1831: Der Deckel wirft nicht mehr raus — er beendet das
                // Versuchen und schreibt dasselbe Feld wie die Frist.
                const gn = bumpPendingMessageAttempts(roomId, item.msgId);
                const gcap = quietAfterFor('group-message');
                if (gcap !== null && gn >= gcap) endPendingMessageTrying(roomId, item.msgId);
              }
              continue;
            }
            // 802 (4.77): 1:1 Outbox-first — die Empfangs-Quittung (msg_ack →
            // onDeliveryAck) räumt den Eintrag, NICHT der Sende-Erfolg (send()==true
            // beweist keine Zustellung). Resend-Drossel: ein Paket mit noch
            // ausstehender Quittung nicht doppelt senden.
            const pkey = packetKey(roomId, 'msg', item.msgId);
            if (wasRecentlySent(pkey, item.attempts ?? 0)) { skipped(packetDueInMs(pkey, item.attempts ?? 0)); continue; } // 2042
            // 1816: die Marke VOR dem Senden. Dieser Flush und die Delta-Antwort
            // warten auf dieselbe Nachfrage und laufen danach im selben Takt los;
            // setzte jeder die Marke erst nach seinem `await`, kämen beide an
            // der Prüfung vorbei und schickten die Nachricht zweimal (Befund der
            // Korrektheits-Prüfung). Scheitert das Senden, wird sie zurückgenommen.
            markPacketSent(pkey, item.attempts ?? 0);
            // 886b: Ein Container-Diskussions-Kommentar (5.51) trägt `relatedTaskId` —
            // er muss als task_discussion nachgehen, sonst verlöre er beim Nachreichen
            // die Aufgaben-Pille und stünde beim Empfänger als loser Chat-Text.
            const ok = await resendFromQueue(
              { kind: 'message', roomId, receipt: item.msgId, unackedBefore: item.attempts ?? 0, via: 'queue' },
              (raum) => item.relatedTaskId
                ? manager.sendTaskDiscussion(raum, item.text, item.msgId, item.relatedTaskId, item.relatedTaskTitle ?? '', item.sentAt)
                : manager.send(raum, item.text, item.msgId, item.sentAt, item.reply, item.callback),
            );
            // 2148b: the door's own spacing said not yet — the packet throttle above
            // was set a moment before the door's record; skip it, as the throttle would.
            if (ok === 'not-due') { unmarkPacketSent(pkey); skipped(resendDueInMs('message', roomId, item.msgId, item.attempts ?? 0)); continue; }
            if (!ok) { unmarkPacketSent(pkey); break; }
            delivered1to1.push(item.msgId);
            resentAttempts.push((item.attempts ?? 0) + 2);
            // Deckel gegen Endlos-Resends: nach MAX erfolglosen (unquittierten)
            // Sende-Durchläufen den Eintrag aufgeben (still blockierende Gegenseite).
            const n = bumpPendingMessageAttempts(roomId, item.msgId);
            const cap = quietAfterFor('message');
            if (cap !== null && n >= cap) {
              // 1831: Schluss mit dem Versuchen, aber der Eintrag bleibt liegen.
              endPendingMessageTrying(roomId, item.msgId);
              forgetContactSend(roomId, 'msg', item.msgId);
            }
          }
          // 1758: Was hier aus der Queue fällt, ist damit „von mir weg". Ohne
          // diese Zeilen bliebe der Haken für immer auf „liegt noch hier"
          // stehen, obwohl nichts mehr liegt (**P16**).
          //
          // 1831n: Es fällt nur noch der Kreis-Eintrag an eine Gegenseite OHNE
          // Kreis-Quittung heraus. Weder der Deckel noch ein ausgetretenes
          // Mitglied entfernen etwas — sie beenden das Versuchen. Der
          // Unterschied ist genau die Umkehrung, um die es geht: „von mir weg"
          // heißt zugestellt, und das darf aus einem Ende des Versuchens nie
          // werden.
          const wegAusQueue = [
            ...removePendingMessages(roomId, cappedRemove),
          ];
          markiereKreisWegVonMir(wegAusQueue.filter((m) => m.groupId), Promise.resolve([]));

          if (delivered1to1.length > 0 || deliveredGroup.length > 0) {
            // 571 chat-Sonde: die lokale Outbox geht beim (Wieder-)Verbinden
            // direkt raus — belegt „wartete lokal, nicht am Server".
            // 3362 (0.68, every repetition reports): „resent", not „flushed" —
            // the entries stay until their receipt, and a line that drops
            // gets the same text again; the attempt says which time it was.
            logDiag("chat", "pending resent (text)", `room=${shortId(roomId)} n=${delivered1to1.length + deliveredGroup.length} attempt=${resentAttempts.join(',')}`);
            // 1758: KEIN optimistisches 'delivered' mehr — auch nicht im Kreis.
            // Text wie Kreis-Text bleiben bis zur Empfangs-Quittung in der Queue
            // (Outbox-first); den Status setzt erst `onDeliveryAck`, und im
            // Kreis erst, wenn KEIN Mitglieds-Eintrag mehr liegt. Hier stand,
            // der Gruppen-Fanout behalte „gesendet = raus", weil es für ihn
            // keinen Quittungs-Pfad gebe — den gibt es jetzt.
          }
        }

        // 454br: Wartende Dateien nachreichen (Kind-fail-closed über ungeprüfte
        // Leitung ODER offline gesendet). Eigene Queue, weil Dateien chunked über
        // sendFile laufen — sonst ginge eine vom Kind-Schutz blockierte Datei still
        // verloren. Gleiche Break-on-Fail-Semantik wie beim Text.
        // 1831: wie beim Text — Bestands-Einträge bekommen ihre Frist, bevor
        // der Lauf sie ansieht (**S15**).
        await setPendingFileDeadlines(roomId);
        const pendingFiles = await loadPendingFiles(roomId);
        if (pendingFiles.length > 0) {
          // 664: Einträge mit `groupId` sind Gruppen-Dateien — Flush über
          // sendGroupFile mit Einzel-Ziel (analog zum Gruppen-Text oben).
          // 3301 (H5c): the identity on this side of the room (a profile's group file as the profile).
          const fileMe = ownIdentityForRoom(roomId);
          const filePeerId = getPeerIdFromRoomId(roomId, fileMe?.deviceId);
          const fileDeliveredGroup: Array<{ msgId: string; groupId: string }> = [];
          // 4352b: the pot's orders beside the view (who parked, the brake).
          const fileOrders = new Map(
            (targetOfRoom(roomId) ? loadOrders(targetOfRoom(roomId)!) : []).filter((o) => o.family === 'file').map((o) => [o.receipt, o] as const),
          );
          const fileRemoveNow: string[] = [];    // 802: 1:1 an Alt-Peer (quittiert Dateien nie) → gesendet = raus
          for (const f of pendingFiles) {
            // 1831: Versuchen vorbei → nicht mehr senden, aber liegen lassen —
            // SAMT BYTES. Diese Warteschlange IST der Byte-Speicher des
            // Nachsendens; bis hierher waren die Bytes am Deckel weg (1801t §6),
            // und „erneut senden" braucht sie (**P16**).
            if (tryingEndedFor(f.groupId ? 'group-file' : 'file', filePeerId, f.triesUntil, f.attempts ?? 0)) {
              forgetContactSend(roomId, 'file', f.msgId);
              continue;
            }
            if (f.groupId) {
              if (!fileMe || !filePeerId) break;
              const members = loadGroupMembers(f.groupId);
              if (groupMembershipEnded(f.groupId, fileMe.deviceId) || !members.some((m) => m.deviceId === filePeerId)) {
                // 1831n: wie beim Kreis-Text — sicheres Nein, Versuchen zu
                // Ende, Eintrag bleibt liegen (samt Bytes).
                endQueuedFileTrying(roomId, f.msgId);
                forgetContactSend(roomId, 'file', f.msgId);
                continue;
              }
              // 4352b: the same two rules as the text above — recognition
              // before delivery and the brake; the circle file lies in the pot too.
              const gfOrder = fileOrders.get(f.msgId);
              if (gfOrder && !mayIDeliver(gfOrder, manager.peerSupportsGroupAck(roomId))) continue;
              const source = await pendingFileSource(f);
              if (fileBytesNotHereYet(f, source)) continue;
              if (gfOrder && !takeBrakeTurn(gfOrder)) continue;
              // 1831n: Die eigenen Bytes sind weg — auch das ist ein sicheres
              // Nein, nur liegt sein Grund auf dem EIGENEN Gerät (**P14**, nicht
              // P9). Der Eintrag bleibt trotzdem liegen: ohne ihn stünde beim
              // Absender „zugestellt".
              if (!source) {
                endQueuedFileTrying(roomId, f.msgId);
                forgetContactSend(roomId, 'file', f.msgId);
                continue;
              }
              // 1758: wie beim Kreis-Text — Drossel vor dem (langen) Transfer,
              // geräumt von der Quittung. Die Drossel wiegt hier schwerer als
              // beim Text: ohne sie überträgt ein zweiter Nachsende-Weg dasselbe
              // Foto ein zweites Mal komplett.
              const gfkey = packetKey(roomId, 'file', f.msgId);
              if (wasRecentlySent(gfkey, f.attempts ?? 0)) { skipped(packetDueInMs(gfkey, f.attempts ?? 0)); continue; } // 2042
              markPacketSent(gfkey, f.attempts ?? 0);
              const gfClearedBy = clearedByFor('group-file', manager.peerSupportsGroupAck(roomId));
              const groupOk = await resendFromQueue(
                { kind: 'group-file', roomId, receipt: gfClearedBy === 'ack' ? f.msgId : null, unackedBefore: f.attempts ?? 0, via: 'queue' },
                async (raum) => (await manager.sendGroupFile({
                  groupId: f.groupId!,
                  msgId: f.msgId,
                  fileData: source,
                  fileName: f.fileName,
                  fileMime: f.fileMime,
                  senderDeviceId: fileMe.deviceId,
                  senderName: ownNameTo(ownShareableNameAs(fileMe.deviceId), [filePeerId], fileMe.deviceId), // 3005e
                  perMemberRoomIds: [{ deviceId: filePeerId, room: raum }],
                  groupMeta: groupWireMeta(f.groupId!),
                  members,
                  sentAt: f.sentAt, // the ORIGINAL send moment, on the file head
                }))[0]?.delivered === true,
              );
              // 2148b: the door's own spacing said not yet — the packet throttle above
              // was set a moment before the door's record; skip it, as the throttle would.
              if (groupOk === 'not-due') { unmarkPacketSent(gfkey); skipped(resendDueInMs('group-file', roomId, gfClearedBy === 'ack' ? f.msgId : null, f.attempts ?? 0)); continue; }
              if (!groupOk) { unmarkPacketSent(gfkey); break; }
              fileDeliveredGroup.push({ msgId: f.msgId, groupId: f.groupId });
              // Gegenseite ohne Kreis-Quittung: „gesendet = raus" wie beim
              // 1:1-Alt-Client — sonst ginge das Foto bei jedem Wiederverbinden
              // komplett neu hinaus, bis der Deckel greift.
              if (gfClearedBy === 'own-send-ok') {
                fileRemoveNow.push(f.msgId);
              } else {
                // 1831: Der Deckel beendet das Versuchen, er wirft nichts weg.
                const gfn = bumpQueuedFileAttempts(roomId, f.msgId);
                const gfcap = quietAfterFor('group-file');
                if (gfcap !== null && gfn >= gfcap) endQueuedFileTrying(roomId, f.msgId);
              }
              continue;
            }
            // 802 (4.77): 1:1-Datei. Bei quittungs-fähiger Gegenseite Outbox-first — die
            // Datei-Quittung (msg_ack auf die chunkId → onDeliveryAck) räumt den Eintrag;
            // hier nur Resend-Drossel + Attempts-Deckel. Ein Alt-Client quittiert Dateien
            // nie → altes Verhalten (gesendet = raus), sonst würde die Datei bei jedem
            // Wiederverbinden komplett neu übertragen.
            const fkey = packetKey(roomId, 'file', f.msgId);
            if (wasRecentlySent(fkey, f.attempts ?? 0)) { skipped(packetDueInMs(fkey, f.attempts ?? 0)); continue; } // 2042
            // 802 (4.77): Drossel VOR dem (langen) Transfer setzen — sonst könnte eine
            // parallele Delta-Nachlieferung dieselbe Datei ein zweites Mal komplett
            // übertragen (der flushingRooms-Guard deckt nur Flush-vs-Flush). Die Outbox
            // trägt die Datei bis zur Quittung, ein false-'sent' im Delta ist folgenlos.
            // 4352b: recognition before delivery and the brake, as for the text.
            const fOrder = fileOrders.get(f.msgId);
            if (fOrder && !mayIDeliver(fOrder, manager.peerMayAcknowledgeFile(roomId))) continue;
            const source = await pendingFileSource(f);
            if (fileBytesNotHereYet(f, source)) continue;
            if (fOrder && !takeBrakeTurn(fOrder)) continue;
            markPacketSent(fkey, f.attempts ?? 0);
            // Bytes weg (Verlauf gelöscht, Medium aufgeräumt): der Eintrag kann
            // nie mehr zugestellt werden.
            //
            // 1831n: DAS BEENDET DAS VERSUCHEN, ES ENTFERNT NICHTS MEHR. Der
            // Grund gehört hier dem Absender selbst — die Datei liegt auf
            // SEINEM Gerät nicht mehr —, also ist es ein Fall für **P14** und
            // nicht für P9: er darf genannt werden. Den Satz erfindet diese
            // Stelle nicht; Wortlaut und Aussehen gehören zur Zustands-Anzeige
            // (1834u). Bis die steht, bleibt der Fall ohne Satz — aber nicht
            // ohne Eintrag. Woran die Anzeige ihn erkennt, ist kein gemerkter
            // Grund, sondern der Eintrag selbst: eine Datei, deren Quelle nicht
            // mehr auflösbar ist (**P9** bleibt unberührt, es wird nichts
            // gespeichert).
            if (!source) {
              endQueuedFileTrying(roomId, f.msgId);
              forgetContactSend(roomId, 'file', f.msgId);
              continue;
            }
            // Quittiert die Gegenseite Dateien nicht (Alt-Client), trägt dieses
            // Nachsenden keine Quittungs-Kennung — dann steht auch keine Zeit da.
            // 3993: a peer not introduced yet counts as acknowledging — the entry stays until its receipt.
            const fileClearedBy = clearedByFor('file', manager.peerMayAcknowledgeFile(roomId));
            const ok = await resendFromQueue(
              { kind: 'file', roomId, receipt: fileClearedBy === 'ack' ? f.msgId : null, unackedBefore: f.attempts ?? 0, via: 'queue' },
              (raum) => manager.sendFile(raum, source, f.fileName, f.fileMime, f.msgId, f.sentAt),
            );
            // 2148b: the door's own spacing said not yet — the packet throttle above
            // was set a moment before the door's record; skip it, as the throttle would.
            if (ok === 'not-due') { unmarkPacketSent(fkey); skipped(resendDueInMs('file', roomId, fileClearedBy === 'ack' ? f.msgId : null, f.attempts ?? 0)); continue; }
            if (!ok) break;
            if (fileClearedBy === 'ack') {
              const n = bumpQueuedFileAttempts(roomId, f.msgId);
              const fcap = quietAfterFor('file');
              if (fcap !== null && n >= fcap) {
                // 1831: Schluss mit dem Versuchen — die Datei bleibt samt Bytes liegen.
                endQueuedFileTrying(roomId, f.msgId);
                forgetContactSend(roomId, 'file', f.msgId);
              }
            } else {
              fileRemoveNow.push(f.msgId);
              forgetContactSend(roomId, 'file', f.msgId); // evtl. Historie-Eintrag (Sendezeit noch quittungs-fähig) mit-räumen
            }
          }
          // 1758: „Gesendet = raus" gilt nur noch für eine Gegenseite OHNE
          // Quittung (1:1-Alt-Client wie Kreis-Alt-Client) — für jede andere
          // räumt die Quittung. Was hier aus der Queue fällt, ist damit „von mir
          // weg". 1831n: Das ist NUR noch dieser eine Fall; ein ausgetretenes
          // Mitglied und verlorene Bytes beenden das Versuchen, sie entfernen
          // nichts.
          const fileWeg = [
            ...await removePendingFiles(roomId, fileRemoveNow),
          ];
          markiereKreisWegVonMir([], Promise.resolve(fileWeg));
          if (fileRemoveNow.length > 0 || fileDeliveredGroup.length > 0) {
            logDiag("chat", "pending flushed (files)", `room=${shortId(roomId)} n=${fileRemoveNow.length + fileDeliveredGroup.length}`);
            // Nur der 1:1-Weg ohne Quittung setzt hier noch einen Status; der
            // Kreis-Haken hängt an `markiereKreisWegVonMir` — er springt erst
            // um, wenn KEIN Mitglieds-Eintrag mehr liegt.
            if (fileRemoveNow.length > 0) updateMessagesStatus(roomId, fileRemoveNow, 'delivered');
            if (activeChatStatusRef.current) {
              const activeRoom = activeChatDataRef.current?.roomId;
              if (activeRoom === roomId) {
                for (const msgId of fileRemoveNow) activeChatStatusRef.current(msgId, 'delivered');
              }
            }
          }
        }
      } finally {
        flushingRooms.delete(roomId);
        if (flushOnceMore.delete(roomId)) resendRecheck.later(roomId, 0);
      }
    }

    // 448w: Zentraler Wieder-Online-Flush. Der per-Room-Flush oben hängt am
    // 'connected'-Status — der feuert nur, wenn GENAU dieser Room neu verbindet.
    // Wartet eine Nachricht in einem Room, dessen Verbindung gerade still steht
    // (App war eingefroren, Socket tot, oder Nachricht stammt aus einer früheren
    // Sitzung im localStorage), gäbe es ohne dies keinen Anstoß. Hier gehen wir
    // ALLE Rooms mit wartenden Nachrichten durch: verbundene sofort flushen,
    // unverbundene frisch anstoßen — deren 'connected' löst dann den Flush aus.
    // ALLE Pending-Typen eines Rooms nachreichen — EINE Quelle, genutzt vom
    // 'connected'-Handler (oben) UND vom zentralen Flush (unten). 757bj: früher stand
    // diese Kette nur inline im 'connected'-Zweig; flushAllPending's „schon verbunden"-
    // „Mahlzeiten teilen" (0.1.106) — per peer room; its own receipt flag and row.
    async function flushPendingMealSuggestions(roomId: string) {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      mealSuggestionReceipts.ensureDeadlines(roomId);
      await flushReceiptQueue({
        roomId,
        ops: mealSuggestionReceipts,
        peerAcknowledges: manager.peerSupportsMealSuggestion(roomId),
        items: loadMealSuggestionPending(roomId),
        send: (item, ob, marks) => resendFromQueue(
          { kind: 'meal-suggestion', roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: 'queue' },
          (raum) => manager.sendMealSuggestion(raum, { _t: 'meal_suggestion_post', senderDeviceId: me.deviceId, suggestion: item, ...kennung(ob) }),
        ),
        clearOnSendOk: (item) => removeMealSuggestionPending(roomId, item.id),
      });
    }

    // Zweig rief nur flushPending() (Text/Datei) → ein Moment/Familien-Paket auf einem
    // bereits verbundenen Guardian↔Kind-Room (nach dem Familien-Austausch verbunden)
    // blieb liegen. Reihenfolge: Geräte-Roster ZUERST (Absender-Bindung), dann die
    // roster-abhängigen Typen gekettet; der Rest unabhängig.
    // 4222g: the chained kinds, one run per room at a time (`room-chain-guard.ts`)
    // — on #163 every trigger started its own copy of the same moment's
    // transfer. Roster first (sender binding), then the kinds that hang on it.
    async function runChainedFlush(roomId: string): Promise<void> {
      // Each step on its own: a step that throws is logged and the chain goes
      // on — before, one rejection skipped every later type and surfaced as an
      // unhandled rejection.
      const chained: Array<[string, (roomId: string) => Promise<unknown>]> = [
        ['tasks', flushPendingTasks],
        ['moments', flushPendingMoments],
        ['moment-media-asks', flushMomentMediaAsks],
        ['pocket-money', flushPendingPocketMoney],
        ['family-round', flushPendingFamilyRound],
        ['nest-invite', flushPendingNestInvites],
        ['group-areas', flushPendingGroupAreas],
        ['pinboard', flushPendingPinboard],
        ['bring', flushPendingBring],
        ['food', flushPendingFood],
        ['meal-suggestions', flushPendingMealSuggestions],
        ['shopping', flushPendingShoppingList],
        ['poll', flushPendingPoll],
        ['timetable', flushPendingTimetable],
        ['cost', flushPendingCost],
        ['budget', flushPendingBudget],
        ['points', flushPendingPoints],
        ['attachments', flushPendingAttachments],
      ];
      try { await flushDeviceRoster(roomId); } catch { /* Roster-Fehler blockiert die Folge-Pakete nicht */ }
      for (const [name, step] of chained) {
        try { await step(roomId); } catch (err) { console.warn('[p2p] flush step failed', name, err); }
      }
    }
    const chainGuard = createRoomChainGuard(runChainedFlush, (roomId) => manager.isConnected(roomId));

    function flushAllPendingTypes(roomId: string) {
      chainGuard.trigger(roomId);
      // Text zuerst, die Chat-Signale danach (ausdrücklich gekettet): eine
      // Korrektur, die VOR ihrer Nachricht einträfe, fände beim Empfänger nichts
      // (er quittiert sie dann nicht, und sie kommt wieder — 4349).
      flushPending(roomId)
        .catch(() => { /* Text-Fehler blockiert die Korrektur nicht */ })
        .then(() => flushPendingChatSignals(roomId))
        .catch((err) => console.warn('[p2p] chat signal flush failed', err));
      flushPendingCalendar(roomId);
      void flushPendingRoomTasks(roomId).catch((err) => console.warn('[p2p] room-task flush failed', err));
      void flushHousePoints((room, msg) => manager.sendHousePoints(room, msg), roomId).catch((err) => console.warn('[p2p] house points flush failed', err));
      void flushHouseChat(manager, roomId).catch((err) => console.warn('[p2p] house chat flush failed', err));
      void flushPendingBooking(roomId).catch((err) => console.warn('[p2p] booking flush failed', err));
      void flushPendingAbsence(roomId).catch((err) => console.warn('[p2p] absence flush failed', err));
      void flushPendingWelcome(roomId).catch((err) => console.warn('[p2p] welcome flush failed', err));
      flushProfileShare(roomId);
      flushGroupEvents(roomId);
      // 901: Rückholung — erst die eigene Frage, dann ein schon erteiltes Ja,
      // dann die gemeinsamen Termine (901c).
      void flushRestoreAsk(roomId);
      void flushRestoreGrant(roomId);
      void flushCalendarResync(roomId);
    }

    // 1826: Die Räume eines Rückkehr-Durchlaufs laufen durch DIESELBE Staffel
    // wie der Kaltstart (`connect-stagger.ts`) — vorher zog jeder der drei
    // Auslöser (online, sichtbar, entsperrt) alle Räume im selben Moment hoch.
    // Ein neuer Durchlauf ersetzt den laufenden: er hat die frischere Liste, und
    // Entsperren feuert `visibilitychange` und `user-unlocked` fast zugleich —
    // zwei Staffeln nebeneinander wären wieder der doppelte Schub.
    let returnStagger: ConnectStagger | null = null;

    // 2076v: the resend wake — a room the wave cannot reach, whose other side is
    // measured off the line, gets knocked again on the 1924 curve while an item
    // for it is still being tried. The rules stand in `resend-wake.ts`.
    const resendWaker = createResendWaker({
      now: () => Date.now(),
      presence: (roomId) => manager.peerPresence(roomId),
      connected: (roomId) => manager.isConnected(roomId),
      targetOfRoom,
      hasLiveItem: async (target, roomId, now) => {
        // 1827: an entry held by the recipient's absence is still being tried.
        const attemptsOf = (o: { attemptsBy?: Record<string, number> }) => Object.values(o.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
        if (loadOrders(target).some((o) => !tryingEndedFor(knownKind(o.kind), target, o.triesUntil, attemptsOf(o), now))) return true;
        // 3642x (CEO 3642au item 5): a circle queue entry still being tried
        // knocks too — card 11's rule in the core (`circleQueueLive`).
        if (circleQueueLive(roomId, now)) return true;
        const files = await loadAllPendingFiles();
        return files.some((f) => f.roomId === roomId && !tryingEndedFor(f.file.groupId ? 'group-file' : 'file', target, f.file.triesUntil, f.file.attempts ?? 0, now));
      },
      nextWakeDueAt,
      knock: async (target, nth) => {
        // 3737b: which target and how far into its count — a series of
        // „wakeup gesendet typ=revoke" reads as N targets × the cap, and ends.
        logDiag('push', 'resend knock', `ziel=${shortId(target)} ${nth}/${deliveryNumbers().resendKnocksPerAbsence}`);
        const me = loadIdentity();
        if (!me) return 'keine Identität';
        return sendWakeup(me.deviceId, getSigningKey(me), target, me.publicKeyJwk, 'revoke');
      },
      // 2076az: the sweep — rooms with a waiting item and no line.
      // 3642x: plus the rooms of a circle entry still being tried — two of the
      // circle queues are not in `getRoomsWithPending`'s list at all.
      listWaitingRooms: async () => [...new Set([...(await getRoomsWithPending({ live: true })), ...circleQueueLiveRooms()])].filter((r) => !manager.isConnected(r)),
      minGapMs: deliveryNumbers().wakeThrottleMs,
      // The stagger has asked the room to join by then, and the server's answer
      // to the join says whether the other side is there.
      firstLookMs: staggerNumbers().windowMs + 2_000,
      setTimer: (fn, ms) => setTimeout(() => { void fn(); }, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      // 3536c: the count survives an app start (a wake that starts a killed app).
      spentStore: resendSpentLocalStore,
    });
    // 2076az: it does not wait for a wave — a foreground app may never get one.
    resendWaker.start();

    /** Die Paar-Räume des gerade offenen Chats — sie bekommen den ersten Platz. */
    function openChatRooms(): Set<string> {
      const open = activeChatDataRef.current?.roomId;
      if (!open) return new Set();
      if (open.includes(':')) return new Set([open]);
      const me = loadIdentity()?.deviceId;
      if (!me || !isGroupId(open)) return new Set();
      return new Set(
        loadGroupMembers(open)
          .filter((m) => m.deviceId !== me)
          .map((m) => deriveRoomId(me, m.deviceId)),
      );
    }

    // 3491: one pass at a time. On a frozen Android WebView every wake-up of
    // the background still ran its handler, and each pass then waited on
    // IndexedDB until the thaw — #87 thawed with 24 passes that all opened the
    // wave in the same millisecond and staggered the same rooms 24 times. A
    // call while a pass runs only asks for ONE pass after it (the queues may
    // have changed meanwhile), whatever the number of calls.
    let flushRunning: Promise<void> | null = null;
    let flushAgain: WaveReason | null = null;
    function flushAllPending(reason: WaveReason = 'other'): Promise<void> {
      if (flushRunning) { flushAgain = reason; return flushRunning; }
      const run = runFlushAllPending(reason).finally(() => {
        flushRunning = null;
        const again = flushAgain;
        flushAgain = null;
        if (again) flushAllPending(again).catch(() => { /* the next cause starts a pass again */ });
      });
      flushRunning = run;
      return run;
    }

    async function runFlushAllPending(reason: WaveReason) {
      // 901: Abgelaufene Rückhol-Aufträge zuerst wegräumen — `getRoomsWithPending`
      // sieht nur, DASS ein Eintrag da ist, nicht wie alt er ist; ein toter
      // Auftrag zöge sonst bei jedem Online-Werden eine Verbindung hoch.
      pruneRestoreOutbox();
      pruneCalendarResync();
      // getRoomsWithPending deckt jetzt ALLE room-gekeyten Pending-Typen ab (chats.ts,
      // 757bh): Text/Datei + Momente/Familien-Gruppe/-Runde/Taschengeld/Gruppen-Inhalte.
      // Unverbundene Rooms frisch anstoßen (deren 'connected'-Flush reicht dann alle
      // Typen nach); VERBUNDENE direkt mit ALLEN Typen flushen (757bj: nicht nur Text).
      const roomsWithPending = await getRoomsWithPending();
      // 999a: Derselbe Durchlauf trägt den Zustell-Stau nach. Liegt an einem Kontakt
      // seit Tagen etwas fest, wird EINMAL gefragt, ob sein Konto überhaupt noch
      // existiert — nur ein eindeutiges HTTP 410 markiert ihn dann als „Gelöschtes
      // Konto". Nebenläufig: die Frage darf das Nachreichen nicht aufhalten, und die
      // wartende Sendung bleibt in jedem Fall unangetastet liegen.
      checkStalledOutboxAccounts(roomsWithPending, loadIdentity()?.deviceId)
        .catch(() => { /* die Frage ist Beiwerk — ihr Scheitern hält nichts auf */ });
      // 3886b: the stall question above sees every room, ended entries included
      // (a contact whose account is gone is exactly such a room). The wave and
      // the stagger below only the rooms with something still being tried —
      // an entry whose trying is over sends nothing, and its room was joined on
      // every start for good.
      const liveRooms = await getRoomsWithPending({ live: true });
      // Wie oben: `roomsWithPending` kommt aus den Warteschlangen selbst.
      // Eine stehende Leitung baut nichts auf — dort geht das Wartende sofort
      // raus. Gestaffelt werden nur die Räume, die eine Leitung brauchen; ob sie
      // inzwischen steht, wird erst beim Anstoß gefragt (ein Senden oder Anruf
      // dazwischen verbindet sie ohne Staffel).
      // 1825d: die WELLE — was dieser Anstoß nachsendet, zählt die Diagnose
      // zusammen (wie viele Einträge, wie viele über den Notweg). Vor dem
      // Nachsenden, damit sie das erste schon sieht. Bei ausgeschalteter Sonde
      // kostet das die kleine Raum-Liste und eine Abfrage des Schalters.
      openResendWave(
        reason,
        liveRooms.map((roomId) => ({ roomId, lineUp: manager.isConnected(roomId) })),
        // 2076: for the rooms the wave cannot reach, whether the other device was
        // on the line at all — read at the wave's end, not now.
        (roomId) => manager.peerPresence(roomId),
      );
      const needLine: string[] = [];
      for (const roomId of liveRooms) {
        if (manager.isConnected(roomId)) flushAllPendingTypes(roomId);
        else needLine.push(roomId);
      }
      returnStagger?.cancel();
      returnStagger = staggerConnects(preferRooms(needLine, openChatRooms()), (roomId) => {
        if (manager.isConnected(roomId)) flushAllPendingTypes(roomId);
        else manager.ensureFreshConnection(roomId);
      });
      resendWaker.consider(needLine);
    }

    // 6751: a hangup or cancel ends only ITS call. Before, any of them cleared
    // whatever rang: B's call went silent because A gave up. An empty room is a
    // cancel that did not resolve; a ringing call's room is noted
    // (`noteCallRoom`), so its own cancel always resolves.
    const ringsForAnother = (room: string): boolean => {
      const ringing = incomingCallRef.current?.roomId;
      if (!ringing || ringing === room) return false;
      logCallDiag('Abbruch gilt einem anderen Anruf', `room=${room ? shortId(room) : '—'} klingelt=${shortId(ringing)}`);
      return true;
    };

    // Anruf-Signaling → an ChatScreen oder globalen Handler weiterleiten
    manager.onCallSignal((roomId, signal) => {
      console.log('[App] Call-Signal empfangen:', signal.action, 'roomId:', roomId, 'chatOffen:', activeChatDataRef.current?.roomId === roomId, 'imAnruf:', activeCallRoomsRef.current.has(roomId), 'handler:', !!activeChatCallRef.current);

      // 506 Multi-Device: an den aktiven Anruf-Handler liefern, wenn die Room die
      // offene Chat-Room IST oder zum laufenden Anruf-Fan-out gehört (Zusatz-Geräte).
      if (
        activeChatCallRef.current &&
        (activeChatDataRef.current?.roomId === roomId || activeCallRoomsRef.current.has(roomId))
      ) {
        activeChatCallRef.current(roomId, signal);
        return;
      }

      // 2958: an ICE-restart offer only renegotiates a call that runs here. No
      // running call took it (above) — so it is not a new call: no banner, no
      // ring. Tell the caller its call is over (as call-manager does).
      if (signal.action === 'offer' && signal.restart) {
        void manager.sendCallSignal(roomId, { _t: 'call', action: 'hangup', callType: signal.callType });
        return;
      }

      if (signal.action === 'offer') {
        const chat = loadPersistedChats().find((c) => c.roomId === roomId);

        if (!chat) {
          const me = ownIdentityForRoom(roomId);
          const senderId = getPeerIdFromRoomId(roomId, me?.deviceId);
          if (me && senderId) {
            if (
              routeStrangerForChildLock({
                senderId,
                // 732: geht per Verwalter-Relais raus — ohne lokalen Spitznamen.
                senderName: resolveShareableSenderName(senderId),
                myId: me.deviceId,
                request: { kind: 'call', callKind: signal.callType },
              })
            ) {
              return;
            }
          }
        }

        // 905a: Diesen Anruf-Raum lokal merken. Kommt der Anrufer-Rückzug später als
        // Weckruf (`callcancel`), trägt der die Raum-ID nur noch als Zufalls-Kennung —
        // ohne den Merker ließe sie sich für einen Anrufer, der in keinem Kontakt
        // steht, gegen nichts auflösen, und das Klingel-Banner bliebe stehen.
        noteCallRoom(roomId);
        pendingCallOfferRef.current = signal;
        pendingCallIceRef.current = takeEarlyCallIce(roomId, signal.sdp);
        if (chat) {
          // 873g/G8: Der „Anrufe"-Schalter (+ Master-Push) entscheidet jetzt, ob das
          // Banner bei offener App überhaupt klingelt — vorher zeigte es sich IMMER,
          // egal wie der Schalter stand (Audit G8). Damit wirkt „Anrufe aus" auch im
          // Vordergrund, gleich wie am gesperrten Gerät (sw.ts prüft push && calls).
          // Der Ruhe-Modus (decision.dnd) steuert nur Ton/Vibration: 'normal' →
          // Klingelton + Vibration; 'vibration' → lautlos, nur Vibration; 'silent' →
          // rein visuell. Der Klingelton hängt bewusst NICHT am Töne-Schalter (4.43),
          // darum decision.dnd statt decision.sound.
          const decision = decideNotif('calls', { chatId: chat.id });
          // 424h: Der Chat-Eintrag trägt als Name oft nur die rohe Aregoland-ID
          // (z.B. ein Kind, dessen Profilname nie zum Verwalter geflossen ist) —
          // dann stand im Banner die Geräte-ID statt eines Namens. Erst den besten
          // bekannten Namen auflösen (Kontakt → geteiltes Profil → Chat-Eintrag);
          // nur wenn nirgends ein echter Name existiert, bleibt die ID als letzte
          // Notlösung. Gleiche Quelle wie der Verwalter-Posteingang (320a).
          const me = ownIdentityForRoom(roomId);
          const senderId = getPeerIdFromRoomId(roomId, me?.deviceId);
          // 3301 (H4e): a call to a profile is named by the profile's contact
          // (its row), never by what the page knows of that person.
          const resolved = senderId && !chat.identityId ? resolveSenderDisplayName(senderId) : null;
          let chatName =
            resolved && resolved !== senderId ? resolved : chat.name;
          // 429: Letztes Sicherheitsnetz — kennt der Anrufer nirgends lokal einen
          // Namen (kein Kontakt-/Profil-/Kind-Name, auch keine hübsche AL-ID), bleibt
          // als Notlösung die nackte Geräte-ID übrig. Die darf im Banner NIE als Name
          // erscheinen (Forgejo #20: „Anruf Toast zeigt Geräte ID"). Statt der rohen
          // ID ein freundliches „Unbekannt" zeigen — dieselbe Markierung wie in der
          // Menschen-Liste für Unbekannte.
          if (chatName === chat.id || (senderId && chatName === senderId)) {
            chatName = i18n.t('call.unknownCaller');
          }
          // 873g/G8: Kein Banner, wenn „Anrufe"/Master aus. Der Offer bleibt gepuffert
          // (pendingCallOfferRef), wird aber ohne Banner nicht angenommen — genau die
          // gewollte Wirkung des Schalters. Der Anrufer läuft normal in sein Timeout.
          // 3489: the callee's own call steps say whether the banner rang — a test
          // call that „rang" but was never taken reads apart from one held back here.
          if (!decision.enabled) { logCallDiag('Eingehend: kein Banner (Anrufe aus)', signal.callType); return; }
          setIncomingCall({
            roomId, chatId: chat.id, chatName,
            chatAvatar: chat.avatarUrl, callType: signal.callType,
            // 3301 (H4e): the call is to this own identity („als … · über Haus X", U4).
            ...(chat.identityId ? { identityId: chat.identityId } : {}),
            soundEnabled: decision.dnd === 'normal',
            vibrationEnabled: decision.dnd !== 'silent',
          });
          // 509a: Das In-App-Banner ist jetzt der Anzeige-Kanal. Ist die App im
          // Vordergrund (entsperrt), eine ggf. doch gepostete native/SW-System-
          // Anruf-Benachrichtigung wegräumen — sonst klingeln Banner UND
          // System-Benachrichtigung doppelt (Aras 509). Über dem Sperrbildschirm
          // bleibt die native Anzeige (508) — das prüft die native Seite selbst.
          // 538q: roomId mitgeben — der sichtbare Client beansprucht den Raum, damit
          // ein knapp DANACH eintreffender call-Push (Offer über P2P war schneller
          // als der FCM-Push) keine doppelte native Benachrichtigung mehr postet.
          suppressSystemIncomingCallUi(roomId);
          // 440y: Den jetzt feststehenden Namen (inkl. Chat-Eintrag-Fallback) auch
          // ans native Sperrbildschirm-Deckblatt melden — verfeinert die frühe
          // Auflösung aus dem call-incoming-Event, falls die nun mehr weiß.
          // 446e: nur, wenn der Anrufer-Name-Schalter an ist; sonst bleibt die
          // Anruf-Benachrichtigung generisch („Eingehender Anruf").
          if (showCallerName()) nativeSetIncomingCallerName(chatName);
          // The banner rings now — tell the caller, so its „Es klingelt …" stands
          // only when it really rings here (call-ring-confirm.ts). Only after the
          // banner: no banner (switch off, unknown sender) → no signal, and the
          // caller falls back after its short wait, same as with an old version.
          logCallDiag('Eingehend: Banner klingelt', `${signal.callType} von ${chat.id.slice(0, 6)}`);
          void manager.sendCallSignal(roomId, { _t: 'call', action: 'ringing', callType: signal.callType });
        }
      } else if (signal.action === 'ice' && pendingCallOfferRef.current) {
        pendingCallIceRef.current.push(signal);
      } else if (signal.action === 'ice') {
        // 5950: no offer yet — the candidate waits for it instead of being lost.
        holdEarlyCallIce(roomId, signal);
      } else if (signal.action === 'hangup') {
        earlyCallIce.delete(roomId);
        // 440ae: Anrufer hat aufgelegt, BEVOR der eingehende Anruf angenommen
        // wurde (Chat geschlossen → der Anruf lief nie im ChatScreen). Als
        // verpassten Anruf protokollieren. Nur wenn ein Offer offen war (sonst
        // ist es ein Hangup ohne sichtbaren eingehenden Anruf).
        if (pendingCallOfferRef.current) {
          const chat = loadPersistedChats().find((c) => c.roomId === roomId);
          if (chat) {
            const ct = signal.callType ?? pendingCallOfferRef.current.callType;
            const me = ownIdentityForRoom(roomId);
            const senderId = getPeerIdFromRoomId(roomId, me?.deviceId);
            const resolved = senderId && !chat.identityId ? resolveSenderDisplayName(senderId) : null; // 3301 (H4e)
            const nm = resolved && resolved !== senderId ? resolved : chat.name;
            const ts = Date.now();
            const callMsg = buildCallChatMessage({ callType: ct, direction: 'missed', durationSeconds: null, timestamp: ts });
            appendCallToHistory(roomId, callMsg);
            saveCallLogEntry({
              id: callMsg.id, contactId: chat.id, contactName: nm,
              callType: ct, direction: 'missed', timestamp: ts, durationSeconds: null,
            });
            window.dispatchEvent(new CustomEvent('aregoland-call-logged'));
            // 509f: War die App im Hintergrund/gesperrt, hat der FCM-Dienst beim
            // callcancel eine generische „Verpasster Anruf"-Benachrichtigung gepostet
            // (Name steht NIE im Push). Den jetzt lokal aufgelösten Namen nachreichen
            // → „Verpasster Anruf von <Name>". No-Op, wenn keine gezeigt wird (App war
            // sichtbar) oder der Anrufer-Name-Schalter aus ist (446e).
            if (showCallerName()) nativeNotifyMissedCallCaller(nm);
          }
        }
        if (!ringsForAnother(roomId)) {
          pendingCallOfferRef.current = null;
          pendingCallIceRef.current = [];
          setIncomingCall(null);
        }
        // 955: Der Anrufer hat aufgegeben. Ein Aufbau-Fenster („Verbindung wird
        // hergestellt …") wartet sonst weiter auf ein Angebot, das nie kommt —
        // und deckt dabei die ganze App zu. Auch der Chat räumt darüber seine
        // Auto-Annehmen-Vormerkung ab.
        window.dispatchEvent(new CustomEvent(CALL_CANCEL_EVENT, { detail: { room: roomId } }));
      }
    });

    // Kalender-Einladung vom Peer empfangen → in Invitations-Store ablegen.
    // Privacy-Shield Voll (1179): `blocked === true` markiert die Variante ohne
    // Title/Ort/Note — wir kennen nur das Zeitfenster.
    manager.onCalendarInvite(async (roomId, rawInvite) => {
      // 4023: the packet is read by the core's cards module.
      await whenCards();
      // 2944c #2: erst die Form, dann alles andere — ein kaputtes Paket kommt
      // nie in den Speicher (und von dort nie auf die eigenen anderen Geräte).
      const invite = parseCalendarInvite(rawInvite);
      if (!invite) return neverFiled(DAY_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // 2944c #1/#3: DER ORGANISATOR IST AN DER LEITUNG BELEGT, nicht im Paket
      // behauptet. Liegt die Einladung schon hier, zählt der GESPEICHERTE
      // Organisator (wie bei der Absage, `handleCalendarInviteCancel`) — sonst
      // schrieb ein Mit-Eingeladener mit derselben Kennung die Einladung um und
      // lenkte die Antwort auf ein Gerät seiner Wahl. Ist sie neu, muss der
      // behauptete Organisator zum Konto der Leitung gehören: sein Name steht in
      // der Abfrage, und an ihn geht die Antwort. Wartet sie noch auf
      // „Annehmen", gilt dasselbe gegen den, der sie zuerst geschickt hat.
      const existingInvite = loadInvitations().find((i) => i.eventId === invite.eventId);
      const heldInvite = getPendingShare(shareIdOf('calendar', invite.eventId));
      const ownerRef = existingInvite?.organizerDeviceId ?? heldInvite?.fromDeviceId ?? invite.organizerDeviceId;
      if (!isSenderAccountProven(invite.organizerDeviceId, peerId) || !isSenderAccountProven(ownerRef, peerId)) {
        return notYetFiled(SENDER_UNPROVEN_WHY);
      }
      const inviteRecord = {
        eventId: invite.eventId,
        title: invite.blocked ? '' : invite.title,
        date: invite.date,
        startTime: invite.startTime,
        duration: invite.duration as CalendarEvent['duration'],
        organizerDeviceId: existingInvite?.organizerDeviceId ?? invite.organizerDeviceId,
        organizerName: invite.organizerName,
        note: invite.blocked ? undefined : invite.note,
        address: invite.blocked ? undefined : invite.address,
        blocked: invite.blocked,
        // 4115r: only to look at — no answer asked.
        ...(invite.viewer ? { viewer: true } : {}),
        // 4699n: its group, where the sender and I are members of it.
        ...(receivedGroupId(invite.groupId, peerId) ? { groupId: receivedGroupId(invite.groupId, peerId) } : {}),
        // 2944c #9: Serie, Spanne, freie Dauer.
        ...(invite.rrule ? { rrule: invite.rrule } : {}),
        ...(invite.exdates ? { exdates: invite.exdates } : {}),
        ...(invite.skipDays ? { skipDays: invite.skipDays } : {}),
        ...(invite.endDate ? { endDate: invite.endDate } : {}),
        ...(invite.spanMode ? { spanMode: invite.spanMode } : {}),
        ...(invite.customDurationMinutes ? { customDurationMinutes: invite.customDurationMinutes } : {}),
        ...(invite.splitFrom ? { splitFrom: invite.splitFrom } : {}),
        // 3301 (H5c): which own identity it came to — the answer goes as that one.
        ...(me && me.deviceId !== loadIdentity()?.deviceId ? { toDeviceId: me.deviceId } : {}),
      };
      // Zustimmung beim Teilen (864, CEO-Entscheidung 864d): eine Termin-Einladung eines
      // Nicht-Verwalters erscheint NICHT im Kalender, bevor sie angenommen ist — gleicher
      // Annehmen-Ablauf wie beim Rest (Annehmen = Zusage, Ablehnen = Absage, beides als RSVP
      // an den Organisator; siehe calendar-Handler oben). Bei `held`/`dropped` informiert der
      // Zustimmungs-Toast (PENDING_SHARE_ADDED), nicht der Kalender-Toast unten. Gilt für
      // EINZEL-Einladungen (`calendar_invite`); selbst zugeschaltete Raum-/Haus-Kalender-Layer
      // laufen NICHT hier durch. `isSenderMyGuardian`/Eigen-Konto sind kanal-gebunden (peerId).
      // 1844: `held` heisst ABGELEGT — die Einladung liegt in der
      // Zustimmungs-Warteschlange und erscheint nach „Annehmen"; `dropped` ist
      // die Entscheidung dieses Menschen (schon einmal abgelehnt) oder der
      // Kind-Schirm. Beide quittieren, keines von beiden käme durch ein
      // Nachsenden anders heraus.
      // 3195f: von einer Serie abgetrennt („nur dieser", „dieser und folgende",
      // ein übernommener Gegenvorschlag), der ich schon zugestimmt habe — vom
      // Organisator DIESER Serie, an der Leitung belegt. Das Stück geht ohne
      // zweite Abfrage rein und behält meine Antwort auf die Serie; vorher fragte
      // „Mit dir geteilt" ein zweites Mal, und der Tag fehlte bis dahin.
      // 3005t: the series shortcut runs INSIDE the consent gate — behind the
      // decline note and the child lock, which it skipped before. 3005u: one
      // function, so the smoke drives exactly this decision.
      const { gate, seriesInvite, toGuardian } = decideCalendarInviteGate({ invite, peerId, existingInvite, inviteRecord });
      // 4175 (Aras 4175e): a child under 12 is not asked — with a guardian
      // linked, the invitation waits here for HIS yes instead of being dropped.
      // Filed = held and asked; the inviter gets the same receipt either way.
      if (toGuardian && holdCalendarInviteForGuardian({
        facts: {
          eventId: invite.eventId, title: invite.title, date: invite.date, startTime: invite.startTime,
          duration: invite.duration, customDurationMinutes: invite.customDurationMinutes, endDate: invite.endDate,
          address: invite.address, organizerDeviceId: inviteRecord.organizerDeviceId,
        },
        organizerName: invite.organizerName,
        record: { invite: inviteRecord },
      })) {
        logDiag('day', 'calendar invite ←', `room=${shortId(roomId)} gate=to_guardian`);
        return FILED;
      }
      // 4113: the gate's answer, content-free — before, none of the three left
      // a trace, and a parked invitation read like a lost one in the report.
      logDiag('day', 'calendar invite ←', `room=${shortId(roomId)} gate=${gate === 'apply' ? 'applied' : gate}`);
      if (gate === 'held') return FILED;
      if (gate === 'full') return notYetFiled(SHARE_FULL_WHY);
      if (gate === 'dropped') return neverFiled(
        'Diese Einladung ist hier schon einmal abgelehnt worden oder das Konto nimmt Geteiltes nur vom Verwalter an (`gateIncomingShare`). Dieselbe Einladung fiele beim zweiten Mal genauso.',
      );
      // apply (Verwalter-Bypass / schon bekannte Einladung / eigenes Konto).
      // 873g/G10: „vorher absent" merken und NACH addInvitation prüfen, ob sie WIRKLICH hinzukam
      // (eine wieder-zugestellte GELÖSCHTE Einladung wird per Tombstone verworfen).
      const calWasAbsent = !loadInvitations().some((i) => i.eventId === invite.eventId);
      const rec = addInvitation(inviteRecord);
      // 873g/G10: nur melden, wenn absent→present (echt hinzugekommen) UND nicht blockiert.
      if (calWasAbsent && !invite.blocked
          && loadInvitations().some((i) => i.eventId === invite.eventId)
          && decideNotif('calendar', { senderDeviceId: invite.organizerDeviceId }).show) {
        setToast({
          text: i18n.t('settings.notifToastNewCalendar'),
          type: 'info',
          onClick: () => deliverNotificationTarget({ screen: 'calendar', eventId: `invite-${invite.eventId}` }),
        });
        // 4393: with the app not visible, the system notice says who and what (preview level).
        announceDayWake('calendar', 'calendar', {
          senderDeviceId: invite.organizerDeviceId, senderName: invite.organizerName, objectTitle: invite.title,
          // 6583: the tap opens this invitation, not only the day view.
          named: me.deviceId === loadIdentity()?.deviceId, target: { screen: 'calendar', eventId: `invite-${invite.eventId}` },
        });
      }
      // Ein Termin vom eigenen Verwalter geht als zugesagt rein — nur wenn noch offen,
      // damit reconcile/Geräte-Sync eine schon getroffene Ab-/Zusage nicht überschreibt.
      // 1988h: the acceptance also goes to the guardian (the organizer), the same
      // parked way as a tapped answer — else the guardian saw „Ausstehend" forever
      // while the child's calendar said „zugesagt" (**P16**). The `pending` guard
      // keeps a re-sent invitation from sending a second answer.
      if (rec.myStatus === 'pending' && invite.viewer) {
        // 4115r: not invited, only allowed to look — nothing to answer, so it
        // does not wait among the open invitations. Only here and on my own
        // devices: the organizer asked no answer of a viewer.
        updateRsvp(invite.eventId, 'accepted');
      } else if (rec.myStatus === 'pending' && isSenderMyGuardian(invite.organizerDeviceId, peerId)) {
        answerInvitation(invite.eventId, 'accepted');
      } else if (rec.myStatus === 'pending' && seriesInvite && seriesInvite.myStatus !== 'pending') {
        // 3195f: die Antwort auf die Serie gilt auch für das abgetrennte Stück —
        // nur hier und auf meinen Geräten: der Organisator hat sie beim Abtrennen
        // schon mitgenommen, ein zweites Senden wäre ein Paket ohne Neuigkeit.
        updateRsvp(invite.eventId, seriesInvite.myStatus);
      }
      // 1844: `addInvitation` legt ab — ausser gegen eine Lösch-Notiz
      // (Tombstone): dann hat dieser Mensch die Einladung weggeworfen, und ein
      // Nachsenden träfe dieselbe Notiz.
      return loadInvitations().some((i) => i.eventId === invite.eventId)
        ? FILED
        : neverFiled(
            'Diese Einladung ist hier gelöscht worden; die Lösch-Notiz (Tombstone) hält den Nachzügler ab (`addInvitation`). Ein Nachsenden träfe dieselbe Notiz.',
          );
    });

    // ── 901: Chat-Rückholung ────────────────────────────────────────────────
    //
    // Eine Anfrage „mein Gerät hat den Verlauf verloren" landet NUR als Frage im
    // Chat mit genau dieser Person — es geht nichts raus, bevor der Mensch „Ja"
    // getippt hat (ChatScreen). Bei „Nein" bleibt es still: der Fragende bekommt
    // keine Antwort, damit niemand Druck aufbauen kann.
    //
    // Die GEMEINSAMEN TERMINE (901c) beantwortet dasselbe Paket sofort und ohne
    // eigene Frage: zurück geht nur, woran der Fragende ohnehin schon beteiligt
    // ist (Begründung in `calendar-resync.ts`).
    manager.onHistoryRestoreRequest((lineRoomId, req) => {
      const me = ownIdentityForRoom(lineRoomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(lineRoomId, me.deviceId);
      if (!peerId) return notYetFiled(NO_IDENTITY_WHY);
      // 4349b: the ask names the ASKING device; a sister device of that person
      // may deliver it. The answer goes to the asker, over its own pair room —
      // a device that is not the line's nor a proven device of its account is refused.
      const bound = restoreAskerRoom(lineRoomId, req.fromDeviceId);
      if (!bound) return notYetFiled(SENDER_UNPROVEN_WHY);
      const { asker, roomId } = bound;
      const canonical = resolveCanonicalRoomId(roomId, me.deviceId);

      // (1) Chat-Verlauf: nur die Frage stellen. Every refusal is acknowledged
      // as filed-never: the asker learns nothing, the same as after a „Nein".
      const noted = noteIncomingRestoreRequest({
        requestId: req.requestId,
        canonicalRoomId: canonical,
        transportRoomId: roomId,
        fromDeviceId: asker,
        fromName: wireName(req.fromName),
      });
      if (noted) {
        logDiag('chat', 'history restore ← peer', `room=${shortId(roomId)} gefragt`);
      }

      // (2) Gemeinsame Termine: als AUFTRAG ablegen und ausliefern — nicht als
      // Sofort-Reflex feuern. Die Anfrage kommt inhaltsfrei auch über eine noch
      // ungeprüfte Leitung herein, das Senden der Termine ist aber fail-closed
      // geriegelt; blockt der Riegel gerade, wäre ein einmaliger Versuch still
      // verloren. Der Fragende holt das nicht nach: er darf nur fragen, solange
      // sein Verlauf leer ist — und der füllt sich gerade.
      // 4349c: towards the ASKING device, through the delivery door.
      void deliverCalendarResyncOrder(roomId, req.requestId).catch((err) => console.warn('[p2p] calendar resync failed', err));
      return noted ? FILED : neverFiled(RESTORE_ASK_NOT_NOTED_WHY);
    });

    // 901b: Ein Stück des zurückgeholten Verlaufs. Übernommen wird NUR, was auf
    // eine EIGENE, noch offene Anfrage antwortet — ungefragt hereingereichter
    // Verlauf würde sonst fremde Sätze als meine eigenen in meinen Chat schreiben
    // (die Seiten werden beim Einsortieren gedreht).
    manager.onHistoryRestoreChunk((roomId, chunk) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const canonical = resolveCanonicalRoomId(roomId, me.deviceId);
      if (!isRestoreAskOpen(canonical, chunk.requestId)) {
        logDiag('chat', 'history restore ← peer verworfen', 'keine offene eigene Anfrage');
        // 4349b: also the resend of a history already restored here (its
        // receipt was lost) — nothing to do, and the giver stops.
        return neverFiled(RESTORE_NOT_ASKED_WHY);
      }
      const { added, complete } = stageRestorePacketFull({
        canonicalRoomId: canonical,
        requestId: chunk.requestId,
        idx: chunk.idx,
        total: chunk.total,
        messages: chunk.messages,
      });
      if (added > 0) {
        logDiag('chat', 'history restore ← peer', `room=${shortId(roomId)} n=${added}`);
        setToast({ text: i18n.t('chat.restore.doneToast', { count: added }), type: 'info' });
        setChatListVersion((v) => v + 1);
      }
      // 4349b: the receipt answers the yes as a whole — only the last packet carries it.
      return complete ? FILED : notYetFiled(RESTORE_INCOMPLETE_WHY);
    });

    // 901c: Die gemeinsamen Termine zurück. Gleiche Schranke wie beim Verlauf —
    // nur auf eine eigene, offene Anfrage hin, und nur vom gefragten Kontakt.
    manager.onCalendarResyncOffer(async (roomId, offer) => {
      // 3897a: the own appointments are written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId) return notYetFiled(NO_IDENTITY_WHY);
      const canonical = resolveCanonicalRoomId(roomId, me.deviceId);
      // 4349c: no own open ask (never asked, expired, or already answered) —
      // nothing to do, and the giver stops.
      if (!isRestoreAskOpen(canonical, offer.requestId)) return neverFiled(RESTORE_NOT_ASKED_WHY);
      const invites = applyResyncInvites({ invites: offer.invites, peerId });
      const own = applyResyncOwnEvents({
        events: offer.own,
        peerId,
        // 732: Der Name landet als `invitees[].displayName` im Termin und wird
        // mit ihm weitergereicht — darum die versendbare Auflösung ohne meinen
        // rein lokalen Spitznamen.
        peerName: resolveShareableSenderName(peerId),
        myDeviceId: me.deviceId,
      });
      if (invites + own > 0) {
        logDiag('day', 'calendar resync ← peer', `room=${shortId(roomId)} n=${invites + own}`);
        setToast({ text: i18n.t('chat.restore.calendarToast', { count: invites + own }), type: 'info' });
      }
      // 4349c: the receipt answers the order as a whole — it comes with the last packet.
      return Number(offer.idx) >= Number(offer.total) - 1 ? FILED : notYetFiled(RESYNC_PART_WHY);
    });

    // 817h: Einladungs-Absage empfangen → NICHT mehr still löschen, sondern
    // entscheidungs-offen markieren (Behalten/Löschen-Banner). Konto-gebunden
    // gegen den gespeicherten Organizer geprüft (schließt zugleich die alte
    // fehlende Absender-Prüfung des Kalender-Cancels).
    manager.onCalendarInviteCancel(async (roomId, msg) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // 4098: the invitations are the core's cards module.
      await whenCards();
      // 1844: `false` heisst — die Einladung liegt hier, aber der Organisator
      // ist an dieser Leitung (noch) nicht belegt: die beglaubigte Geräte-Liste
      // kann noch kommen, darum keine Quittung. 4477adi: liegt hier gar keine,
      // ist die Absage abgelegt (`withdrawHeldShare`) — sie kam vor der
      // Einladung oder ohne sie, und ein Nachsenden änderte nichts.
      return handleCalendarInviteCancel(msg, getPeerIdFromRoomId(roomId, me.deviceId))
        ? FILED
        : notYetFiled(SENDER_UNPROVEN_WHY);
    });

    // 1740: the answer is bound to the line, not to the id it claims — and it
    // is receipted only once it is recorded, so an answer that matches nothing
    // stays queued with its sender instead of vanishing here.
    manager.onCalendarRsvp(async (roomId, rsvp) => {
      // 3897a: the appointment is written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      return applyReceivedRsvp(rsvp, getPeerIdFromRoomId(roomId, me.deviceId));
    });

    // Aufgabe 1083: Kind-Termin-Vorschlag (an Verwalter) empfangen → Inbox.
    // 1975: quittiert wird, was in der Inbox LIEGT — ohne eigene Identität kann
    // dieses Gerät den Eintrag nicht auf sich ausstellen, also `not-yet`: der
    // Wunsch soll wiederkommen, statt mit leerem Verwalter dazustehen.
    manager.onCalendarProposal(async (roomId, rawProposal) => {
      // 4023: the packet is read by the core's cards module.
      await whenCards();
      const proposal = parseCalendarProposal(rawProposal);
      if (!proposal) return neverFiled(DAY_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // 2944c #4 / 2945 MED: EIN KIND-WUNSCH KOMMT NUR VON EINEM EIGENEN KIND —
      // an der Leitung belegt. Vorher legte jeder Kontakt einen „Wunsch" mit
      // frei gewählter Kind-Kennung und frei gewähltem Namen in die Inbox des
      // Verwalters, und die Antwort ging an die behauptete Kennung. `not-yet`:
      // die Verknüpfung des Kindes kann noch ankommen.
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!isSenderAccountProven(proposal.childDeviceId, peerId) || !isMyChild(proposal.childDeviceId)) {
        return notYetFiled(
          `Der Absender ist an dieser Leitung (noch) kein eigenes Kind (\`isMyChild\`) — ${SENDER_UNPROVEN_WHY}`,
        );
      }
      addProposalInboxEntry({
        proposalId: proposal.proposalId,
        childDeviceId: proposal.childDeviceId,
        childName: proposal.childName,
        parentDeviceId: me.deviceId,
        title: proposal.title,
        date: proposal.date,
        startTime: proposal.startTime,
        duration: proposal.duration,
        customDurationMinutes: proposal.customDurationMinutes,
        note: proposal.note,
        createdAt: new Date().toISOString(),
      });
      return FILED;
    });

    // 1975: die Antwort wird im SPEICHER abgelegt, nicht an einen Bildschirm
    // gereicht (`applyReceivedProposalResponse`) — und quittiert wird ihr Urteil.
    // 2944c #5/#6: an die Leitung gebunden (der gefragte Verwalter aus der
    // eigenen Outbox) und mit der Termin-Kennung des Verwalters.
    manager.onCalendarProposalResponse(async (roomId, rawResponse) => {
      // 3897a: an approved answer can lay an own appointment (the core's
      // cards module); 4023: the packet is read there too.
      await whenCards();
      const response = parseCalendarProposalResponse(rawResponse);
      if (!response) return neverFiled(DAY_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      return applyReceivedProposalResponse({
        proposalId: response.proposalId,
        parentDeviceId: response.parentDeviceId,
        parentName: response.parentName,
        approved: response.approved,
        declineNote: response.declineNote,
        ...(response.eventId ? { eventId: response.eventId } : {}),
      }, getPeerIdFromRoomId(roomId, me.deviceId));
    });

    // 3300g: „Termin anfragen" is gone — `slot_request`/`slot_response`/
    // `slot_withdraw` of an older client are dropped and receipted in the
    // manager itself (`p2p-manager.ts`), no handler here.

    // 1975: der Gegenvorschlag liegt danach in der Konflikt-Liste — das Urteil.
    manager.onEventAlternativeProposal(async (roomId, rawAlt) => {
      // 3897a: the inbox is written by the core's cards module; 4023: the
      // packet is read there too.
      await whenCards();
      const alt = parseEventAlternativeProposal(rawAlt);
      if (!alt) return neverFiled(DAY_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // 2944c #19: der Absender des Gegenvorschlags ist an der Leitung belegt.
      // Ob er auch Eingeladener des Termins ist, prüft das Übernehmen
      // (CalendarScreen `onApplyIncomingAlt`) — der Termin kann sich bis dahin ändern.
      if (!isSenderAccountProven(alt.fromDeviceId, getPeerIdFromRoomId(roomId, me.deviceId))) {
        return notYetFiled(SENDER_UNPROVEN_WHY);
      }
      addEventAlternativeProposal({
        proposalId: alt.proposalId,
        eventId: alt.eventId,
        fromDeviceId: alt.fromDeviceId,
        fromName: alt.fromName,
        kind: alt.kind,
        counterDate: alt.counterDate,
        counterStartTime: alt.counterStartTime,
        counterDurationMinutes: alt.counterDurationMinutes,
        occurrenceDate: alt.occurrenceDate,
        note: alt.note,
        receivedAt: new Date().toISOString(),
      });
      window.dispatchEvent(new CustomEvent('aregoland-receive-event-alternative-proposal', {
        detail: alt,
      }));
      return FILED;
    });

    manager.onTaskInvite(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // Transport-Peer für Absender-Bindung + Freigabe-Härtung (5.60): der
      // Handler weist gefälschte `senderDeviceId`s ab und entscheidet, ob der
      // Invite vom Urheber-Konto kommt (nur der darf `done`/Meldung/
      // `invitedBy`/Pflicht tragen).
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // 873g/G10: „Vorher absent" merken; die Meldung kommt NACH handleTaskInvite und
      // nur wenn die Aufgabe danach WIRKLICH im Bestand ist. Deckt beide Fälle ab:
      // Zustimmungs-Rückstellung/Block (Handler kehrt vorher um) UND ein wieder-
      // zugestelltes gelöschtes/abgelehntes Paket (Anwender verwirft es per Tombstone).
      const taskWasAbsent = !loadTasks().some((t) => t.id === msg.taskId);
      // Zustimmung beim Teilen (864): eine neue geteilte Aufgabe eines Nicht-Verwalters
      // erst nach Annehmen. Bindung hier gespiegelt, damit kein gefälschtes Paket eine
      // Abfrage erzeugt. Ein Item einer schon angenommenen Liste ist „bekannt" (isKnown)
      // und fließt ohne Abfrage.
      // 1844: DER FALL, DEN CARD 0.69 ALS „BENANNTEN REST" FÜHRTE — eine
      // Aufgabe, deren Absender dieses Gerät noch keinem Konto zuordnen kann.
      // Sie wurde bis hierher quittiert und kam nie wieder.
      if (!isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      // 2944e #1: Hülle und Aufgabe müssen dieselbe Kennung nennen — sonst
      // prüften Zustimmung und Urheber eine andere Aufgabe als die übernommene.
      if (!isTaskInviteConsistent(msg)) return neverFiled(DAY_MALFORMED_WHY);
      // 4699n: the task's group stays only where the sender and I are its
      // members — otherwise it is an own task here, as before.
      if (msg.task.groupId !== undefined) {
        const gid = receivedGroupId(msg.task.groupId, peerId);
        msg = { ...msg, task: { ...msg.task, groupId: gid } };
        if (!gid) delete msg.task.groupId;
      }
      const gate = gateIncomingShare({ kind: 'task', objectId: msg.task.id, fromDeviceId: msg.senderDeviceId, peerId, title: msg.task.title ?? '', payload: { msg, peerId, asDeviceId: me.deviceId } });
      if (gate === 'held') return FILED; // liegt in der Zustimmungs-Warteschlange
      if (gate === 'full') return notYetFiled(SHARE_FULL_WHY);
      if (gate === 'dropped') return neverFiled(
        'Diese Aufgabe ist hier schon einmal abgelehnt worden oder das Konto nimmt Geteiltes nur vom Verwalter an (`gateIncomingShare`). Ein Nachsenden fiele genauso aus.',
      );
      handleTaskInvite(msg, me.deviceId, ownShareableNameAs(me.deviceId), peerId);
      // 873n/G4+G9: Ein Listen-Eintrag reist als task_invite mit gesetzter listId.
      // Er meldet sich als „Neuer Listen-Eintrag" über den 'list'-Schalter, nicht
      // als „Neue Aufgabe" über 'task' (der tote list_item_member_added-Trigger
      // fällt damit weg — der 'list'-Schalter deckt es).
      const isListItem = !!msg.task.listId;
      if (taskWasAbsent && loadTasks().some((t) => t.id === msg.taskId)
          && decideNotif(isListItem ? 'list' : 'task', { senderDeviceId: peerId }).show) {
        setToast({
          text: i18n.t(isListItem ? 'settings.notifToastNewListItem' : 'settings.notifToastNewTask'),
          type: 'info',
          onClick: () => deliverNotificationTarget(isListItem ? { screen: 'calendar' } : { screen: 'calendar', taskId: msg.taskId }),
        });
        // 4393: a list entry travels in the `task` row — it woke as `task`.
        announceDayWake('task', isListItem ? 'listItem' : 'task', {
          senderDeviceId: peerId, senderName: msg.senderName, objectTitle: msg.task.title,
          // 6583: the tap opens this task (a list entry: the day view, as before).
          named: me.deviceId === loadIdentity()?.deviceId, target: isListItem ? { screen: 'calendar' } : { screen: 'calendar', taskId: msg.taskId },
        });
      }
      // 1844: dieselbe Frage, die die Meldung oben schon stellt — liegt sie
      // jetzt wirklich im Bestand? Fehlt sie, hat eine Lösch-Notiz den
      // Nachzügler abgehalten, und die trifft ein Nachsenden wieder.
      return loadTasks().some((t) => t.id === msg.taskId)
        ? FILED
        : neverFiled(
            'Diese Aufgabe ist hier gelöscht oder abgelehnt worden; die Lösch-Notiz (Tombstone) hält den Nachzügler ab. Ein Nachsenden träfe dieselbe Notiz.',
          );
    });

    // Kreis-Momente: Übernahme mit Absender-Bindung (der behauptete Autor muss
    // konto-gebunden zum Transport-Peer gehören — Prüfung in moments.ts).
    manager.onMomentPost(async (roomId, moment, held, small) => {
      // 4000b: the feed is card 11's in the core's cards module (card 0.134.5) —
      // a moment that comes in before it stands waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // Asynchron seit 1461: die Bytes gehen erst in den Medien-Speicher, dann
      // der Eintrag in den Feed. Die Meldung hängt weiter am ECHTEN Ergebnis —
      // 873g/G10: `applyReceivedMoment` liefert true nur bei wirklich
      // neuem/neuerem Moment (ein Re-Delivery desselben gibt false).
      let doorExit: MomentDoorExit | null = null;
      const applied = await applyReceivedMoment(moment, peerId, held, small, (exit) => { doorExit = exit; });
      // 1490be: „Original immer holen" asks for the original as soon as the small version is here.
      if (applied && small && !moment.keepsSmall && loadOriginalAlways() && autoAskMomentMedia(moment.id)) {
        window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_ASK_EVENT, { detail: { momentId: moment.id } }));
      }
      // 3454: the group the moment was filed in — its „Neu", the named
      // notification and the toast's way in all point there.
      const momentGroupId = applied ? loadMoments().find((m) => m.id === moment.id)?.groupId : undefined;
      if (momentGroupId) void noteAndAnnounceKreisNews(momentGroupId, 'moments');
      // 4120: a member who posts into the group holds it — like a chat word (3911).
      if (momentGroupId && peerId) settleGroupInviteHeardFrom(momentGroupId, peerId);
      if (applied && decideNotif('moments', { senderDeviceId: peerId }).show) {
        setToast({
          text: i18n.t('settings.notifToastNewMoment'),
          type: 'info',
          onClick: () => deliverNotificationTarget(momentGroupId ? targetForKreis({ groupId: momentGroupId }) : { screen: 'kreis' }),
        });
      }
      // 1758l: a re-delivery gives `false` and is filed all the same — the moment lies here.
      if (applied || isMomentCovered(moment)) return FILED;
      // 4222f: the door's exit decides. Removed here, or not addressed to this
      // device: a resend meets the same — the receipt goes, the sender stops
      // (#159-#162 resent the same moment on every wave). Everything else can
      // still turn and keeps it coming.
      switch (doorExit as MomentDoorExit | null) { // set in the callback above
        case 'tombstoned': return neverFiled(MOMENT_TOMBSTONED_WHY);
        case 'notMine': return neverFiled(MOMENT_NOT_MINE_WHY);
        case 'unbound':
          // 4393u: which half of the binding is missing — the device only CLAIMED
          // for the author's account (no attested roster here), or not even that.
          // Content-free: short ids and yes/no.
          logDiag('delivery', 'Moment nicht zugeordnet', `room=${shortId(roomId)} author=${shortId(moment?.authorDeviceId ?? '')} same-line=${moment?.authorDeviceId === peerId ? 'ja' : 'nein'} behauptet=${peerId && moment?.authorDeviceId && isSenderAccountBound(moment.authorDeviceId, peerId) ? 'ja' : 'nein'} belegt=nein`);
          return notYetFiled(MOMENT_UNBOUND_WHY);
        case 'unknownSender': return notYetFiled(MOMENT_UNKNOWN_SENDER_WHY);
        case 'malformed': return notYetFiled(MOMENT_MALFORMED_WHY);
        default: return notYetFiled(MOMENT_NOT_STORED_WHY);
      }
    });
    // 1490af: the receive bound — this device's own „Große Dateien laden"
    // value decides, before a single chunk is held; an asked medium is taken.
    // 4000b: the head is weighed at once — before the cards module stands no ask
    // of this run reads as one (the stall round asks again once it does).
    manager.onMomentMediaAdmit((_roomId, head) =>
      decideMomentMediaReceive({ kind: head.kind, bytes: head.bytes, asked: cardsReady() && isMomentMediaAsked(head.momentId) }));
    // 1490af: someone the moment was addressed to asks for its medium. Sent once
    // more, with its bytes, through the resend door (answer to an ask, like
    // the delta). A medium that does not lie here is not answered — the ask
    // stays open there and goes to whoever has it next time.
    // 3892: one transfer per line and moment at a time, and no clock beyond it.
    // An ask that comes while one runs is kept; if that transfer then breaks
    // off (its line went, a new one came), the kept ask is answered at once.
    // Before, a 10-minute spacing turned away the ask that followed a broken
    // transfer, and the receiver waited for good.
    const momentMediaAnswering = new Set<string>();
    const momentMediaAskedAgain = new Set<string>();
    // 1490bd: the transfer state of an incoming moment medium, for the full view.
    manager.onMomentMediaProgress((momentId, received, total) => {
      momentMediaProgressAt.set(momentId, Date.now()); // 3892: bytes are coming — no new ask
      window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_PROGRESS_EVENT, { detail: { momentId, received, total } }));
    });
    // 4393u: a heart or comment came for a moment this device never placed — ask
    // its sender for the moment over the same line (the media ask, answered also
    // for a moment without a medium), once per moment and run. P2P only: the
    // sender holds it, nothing waits anywhere else (Aras 4393m).
    const askedMissingMoments = new Set<string>();
    const askMissingMoment = (roomId: string, momentId: unknown): void => {
      if (typeof momentId !== 'string' || !momentId) return;
      const key = `${roomId}|${momentId}`;
      if (askedMissingMoments.has(key)) return;
      askedMissingMoments.add(key);
      void manager.sendMomentMediaRequest(roomId, { _t: 'moment_media_request', momentId })
        .then((ok) => logDiag('delivery', 'Moment nachgefragt', `room=${shortId(roomId)} ${ok ? 'gesendet' : 'nicht gesendet'}`))
        .catch(() => { /* the next heart asks again in the next run */ });
    };
    const answerMomentMedia = async (roomId: string, momentId: string, from = 0): Promise<void> => {
      await whenCards(); // 4000b
      const me = ownIdentityForRoom(roomId);
      const peerId = me ? getPeerIdFromRoomId(roomId, me.deviceId) : null;
      if (!peerId) return;
      const moment = loadMoments().find((m) => m.id === momentId);
      // 1490be: only an original is sent on an ask — a device that holds the small version has none to give.
      // 4393u: a moment WITHOUT a medium is answered too — the ask then comes from
      // a receiver that got a heart or comment for a moment it never placed.
      if (!moment || isMomentRemoved(moment) || (momentHasMedia(moment) && moment.mediaSmall)) return;
      if (!moment.recipients.some((r) => isSenderAccountProven(r.deviceId, peerId))) return;
      const key = `${roomId}|${moment.id}`;
      if (momentMediaAnswering.has(key)) { momentMediaAskedAgain.add(key); return; }
      momentMediaAnswering.add(key);
      let sent = false;
      try {
        const wire = await inlineMomentMedia(moment);
        if (!wire) return;
        sent = await resendFromQueue(
          { kind: 'group-moment', roomId, receipt: null, unackedBefore: null, via: 'delta' },
          (room) => manager.sendMoment(room, momentWithOwnNameGated(wire, [peerId], me?.deviceId), null, null, from), // 3005ai; 4220i from
        );
      } finally {
        momentMediaAnswering.delete(key);
        const again = momentMediaAskedAgain.delete(key);
        // Only a transfer that broke off is sent anew — one that went through is what the ask wanted.
        if (again && !sent && manager.isConnected(roomId)) void answerMomentMedia(roomId, momentId, from);
      }
    };
    manager.onMomentMediaRequest((roomId, msg) => {
      const from = typeof msg.from === 'number' && Number.isSafeInteger(msg.from) && msg.from > 0 ? msg.from : 0;
      void answerMomentMedia(roomId, msg.momentId, from).catch((err) => console.warn('[p2p] moment media answer failed', err));
    });
    manager.onMomentRevoke(async (roomId, msg) => {
      await whenCards(); // 4000b: the feed and its tombstones are in the cards module.
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (applyRemoteMomentRevoke(msg, peerId)) return FILED;
      // 1758l: what the revoke is for — the moment not standing here — already
      // holds when it is not in the feed (revoked before, or never arrived). A
      // refused revoke leaves it standing: not filed, it may come again.
      return loadMoments().some((m) => m.id === msg.momentId) ? notYetFiled(circleNotPlacedWhy('moment-revoke')) : FILED;
    });
    manager.onMomentReact(async (roomId, msg) => {
      await whenCards(); // 4000b
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // 1758l: a duplicate merges without effect and reports success — filed.
      // `false` is a rejected sender or a moment that is not (yet) here.
      if (applyMomentReaction(msg, peerId)) {
        // 4219: a heart in the group's feed is a word in the group (3911, 4120).
        const heartGroupId = loadMoments().find((m) => m.id === msg.momentId)?.groupId;
        if (heartGroupId && peerId) settleGroupInviteHeardFrom(heartGroupId, peerId);
        return FILED;
      }
      // 2950d: not in the warm feed — maybe in the cold archive (1493).
      // 4219: and where its moment will never take it here, the receipt goes.
      const held = loadMoments().some((m) => m.id === msg.momentId);
      const filed = held ? false : await applyArchivedMomentReaction(msg, peerId);
      if (filed) return FILED;
      if (await reactionFindsNoMoment(msg?.momentId, msg?.at)) return neverFiled(MOMENT_REACTION_NO_MOMENT_WHY);
      logReactionWaits('Herz', roomId, held, msg?.deviceId, peerId);
      if (!held) askMissingMoment(roomId, msg?.momentId);
      return notYetFiled(MOMENT_REACTION_WAITS_WHY);
    });
    manager.onMomentComment(async (roomId, msg) => {
      await whenCards(); // 4000b
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (applyMomentComment(msg, peerId)) {
        // 4120: a comment in the group's feed is a word in the group (3911).
        const commentGroupId = loadMoments().find((m) => m.id === msg.momentId)?.groupId;
        if (commentGroupId && peerId) settleGroupInviteHeardFrom(commentGroupId, peerId);
        return FILED;
      }
      // 2950d: not in the warm feed — maybe in the cold archive (1493).
      // 4219: and where its moment will never take it here, the receipt goes.
      const held = loadMoments().some((m) => m.id === msg.momentId);
      const filed = held ? false : await applyArchivedMomentComment(msg, peerId);
      if (filed) return FILED;
      if (await reactionFindsNoMoment(msg?.momentId, msg?.comment?.createdAt)) return neverFiled(MOMENT_REACTION_NO_MOMENT_WHY);
      logReactionWaits('Kommentar', roomId, held, msg?.comment?.authorDeviceId, peerId);
      if (!held) askMissingMoment(roomId, msg?.momentId);
      return notYetFiled(MOMENT_REACTION_WAITS_WHY);
    });

    // Group call ring (11.12): live-only over the 1:1 line. The claimed caller
    // must be account-bound to the transport peer, and the ring passes the same
    // gate as a 1:1 call (`shouldDropIncomingFrom`): a contact or a proven
    // device of one, a stranger only where the account opened itself to them,
    // a blocked one never.
    //
    // 1785: the gate used to read „contact OR co-member of any group"
    // (`isMemberOfAnyGroup`). The intent was right, the source was not: the
    // group mirror is built from the sender's own first group message. A
    // stranger who knew only my Arego-ID founded a real, signed group, wrote me
    // into it and rang the open app — measured by the Tester (1781d), from
    // FSK 12 on past the guardian as well (**S13**, **S17**). The founder proof
    // says „I founded it", never „you belong in it".
    //
    // 3509g/3509l (Aras 3509F/3509K): the co-member rings again — but asked
    // of the group the ring NAMES (`msg.groupId`), and only for a group that is
    // really mine (I founded it, or its founder is my contact), from a member
    // of exactly that group (`groupRingAllowedFrom`). The stranger's own group
    // from 1781d fails that. A direct 1:1 call from the same person still
    // meets the contact gate; a house guest ring keeps the house's rules.
    // Unwanted rings: mute the group (silent ring) or leave it.
    let groupRingDismissTimer: ReturnType<typeof setTimeout> | null = null;
    // 5226: which dropped „Anruf läuft" notices were already logged (call|reason).
    const groupCallLiveDropLogged = new Set<string>();
    // 2956 (0.1.93): a guest ring into a house call that ends unanswered is a
    // missed call in the 1:1 chat with the person who invited (4.39) — the
    // guest has no house where it could stand.
    // Logged from inside a state updater (the hook does not see an accept any
    // other way), so once per ring even when React runs the updater twice.
    const missedHouseGuestRings = new Set<string>();
    const logMissedHouseGuestRing = (roomId: string, callSpaceId: string, callType: 'audio' | 'video', inviterName: string) => {
      const key = `${roomId}|${callSpaceId}`;
      if (missedHouseGuestRings.has(key)) return;
      missedHouseGuestRings.add(key);
      const chat = loadPersistedChats().find((c) => c.roomId === roomId);
      if (!chat) return;
      const ts = Date.now();
      const callMsg = buildCallChatMessage({ callType, direction: 'missed', durationSeconds: null, timestamp: ts });
      appendCallToHistory(roomId, callMsg);
      saveCallLogEntry({
        id: callMsg.id, contactId: chat.id, contactName: inviterName || chat.name,
        callType, direction: 'missed', timestamp: ts, durationSeconds: null,
      });
      window.dispatchEvent(new CustomEvent('aregoland-call-logged'));
    };
    manager.onGroupCallRing((roomId, msg) => {
      // 3509ao: every way a ring ends here says so in the call diagnostics —
      // the device run found a silent receiver twice, and only the reason
      // tells which check it was. Short ids only, never a name.
      const verworfen = (grund: string) => logCallDiag('Gruppen-Klingeln verworfen',
        `grund=${grund} von=${shortId(String(msg.senderDeviceId ?? ''))} gruppe=${shortId(String(msg.groupId ?? ''))}`);
      const me = ownIdentityForRoom(roomId);
      if (!me) return verworfen('keine-identitaet');
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return verworfen('absender-nicht-an-leitung');
      // 3509g: a co-member of a group that is really mine rings like a
      // contact — for THIS group's call only (a house guest ring never).
      const houseGuest = msg.houseGuest === true;
      const coMemberRefusal = houseGuest ? 'haus-gast' : groupRingRefusal(msg.groupId, peerId, me.deviceId);
      if (coMemberRefusal && shouldDropIncomingFrom(peerId, me.deviceId)) return verworfen(`kein-kontakt/${coMemberRefusal}`);
      // Reconnect-Nachzügler verwerfen — ein Klingeln ist nur frisch etwas wert.
      const age = Date.now() - Date.parse(msg.ts);
      if (!Number.isFinite(age) || Math.abs(age) > 45_000) return verworfen(`zu-alt/${Number.isFinite(age) ? Math.round(age / 1000) : '?'}s`);
      // 2956: a house guest ring names a house call; a plain group ring a
      // `group:` room. Neither may claim the other's kind.
      if (houseGuest === isGroupCallSpaceId(String(msg.callSpaceId ?? ''))) return verworfen('falsche-sorte');
      logCallDiag('Gruppen-Klingeln: Banner', `von=${shortId(peerId)} gruppe=${shortId(String(msg.groupId ?? ''))}${coMemberRefusal ? '' : ' als-mitglied'}`);
      const resolved = resolveSenderDisplayName(msg.senderDeviceId);
      const callerName = resolved !== msg.senderDeviceId ? resolved : i18n.t('call.unknownCaller');
      // 3509l: a muted group rings silent — the remedy against unwanted rings.
      const dnd = typeof msg.groupId === 'string' && isChatMuted(msg.groupId) ? 'silent' : getEffectiveDndForSender(msg.senderDeviceId);
      noteCallRoom(roomId); // 6751: this ring's cancel comes blinded plain and must resolve
      setIncomingCall({
        roomId,
        chatId: msg.senderDeviceId,
        chatName: `${callerName} · ${msg.contextName}`,
        chatAvatar: '',
        callType: msg.callType,
        soundEnabled: dnd === null || dnd === 'normal',
        vibrationEnabled: dnd !== 'silent',
        groupCall: {
          callSpaceId: msg.callSpaceId,
          memberDeviceIds: Array.isArray(msg.memberDeviceIds) ? msg.memberDeviceIds : [],
          contextName: msg.contextName,
          initiatorDeviceId: msg.senderDeviceId,
          ...(houseGuest ? { houseGuest: true as const, houseDoor: readHouseDoor(msg.houseDoor) ?? undefined } : {}),
          ...(!houseGuest && typeof msg.groupId === 'string' && msg.groupId ? { groupId: msg.groupId } : {}),
        },
      });
      // 5155: the visible page rings this group call itself — claim the room on
      // the native side as the 1:1 ring does (538q). Without it the call push
      // that comes just after the ring (the pair line is faster) made the iPhone
      // shell report a CallKit call over the group call the page had already
      // taken, and iOS silenced the page's microphone: the iPhone heard its
      // partners, nobody heard it (calls.group-accept on safari-mac and kind2).
      suppressSystemIncomingCallUi(roomId);
      // Empfänger-seitiges Ring-Ende: ohne Annahme verschwindet das Banner nach
      // 30 s von selbst (der Rufende schickt zusätzlich cancel beim Auflegen).
      if (groupRingDismissTimer) clearTimeout(groupRingDismissTimer);
      const dismissId = msg.callSpaceId;
      groupRingDismissTimer = setTimeout(() => {
        setIncomingCall((cur) => {
          if (cur?.groupCall?.callSpaceId !== dismissId) return cur;
          if (cur.groupCall.houseGuest) logMissedHouseGuestRing(roomId, dismissId, msg.callType, callerName);
          return null;
        });
      }, 30_000);
    });
    manager.onGroupCallCancel((roomId, msg) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return;
      setIncomingCall((cur) => {
        if (cur?.groupCall?.callSpaceId !== msg.callSpaceId) return cur;
        if (cur.groupCall.houseGuest) {
          const resolved = resolveSenderDisplayName(msg.senderDeviceId);
          logMissedHouseGuestRing(roomId, msg.callSpaceId, cur.callType, resolved !== msg.senderDeviceId ? resolved : '');
        }
        return null;
      });
    });
    // 5042 (11.12): a group call runs in a group of mine, told by one in it.
    // Only from a member of exactly that group, for a group that is really
    // mine (the ring's gate) — held in memory only, gone without a repeat.
    manager.onGroupCallLive((roomId, msg) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // 5226: every way a notice ends here says so once per call and reason —
      // a member without „Anruf läuft" left no trail before (5192o).
      const dropped = (grund: string) => {
        const key = `${String(msg.callSpaceId ?? '')}|${grund}`;
        if (groupCallLiveDropLogged.has(key)) return;
        if (groupCallLiveDropLogged.size > 50) groupCallLiveDropLogged.clear();
        groupCallLiveDropLogged.add(key);
        logCallDiag('Anruf-läuft verworfen', `grund=${grund} von=${shortId(String(msg.senderDeviceId ?? ''))} gruppe=${shortId(String(msg.groupId ?? ''))}`);
      };
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return dropped('absender-nicht-an-leitung');
      const refusal = groupRingRefusal(msg.groupId, peerId, me.deviceId);
      if (refusal) return dropped(refusal);
      const rec = readGroupCallLive(msg, me.deviceId);
      if (rec) fileGroupCallLive(rec);
      else dropped('ungueltig');
    });
    manager.onGroupCallKey((roomId, msg) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return;
      applyIncomingGroupCallKey(msg);
    });

    // Gemeinsame Autoritäts-Prüfung aller Taschengeld-/Familien-Runden-Pakete
    // (11.14/11.15). Der Absender muss konto-gebunden zum Transport-Peer sein;
    // seine Rolle ergibt sich aus den DIREKTEN Verknüpfungs-Daten (kein
    // Safe-Space-Spiegel mehr):
    //  - KIND: der Absender ist konto-weit das Kind selbst.
    //  - VERWALTER: der Absender steht in der Verwalter-Liste des Kindes. Die
    //    kenne ich direkt, wenn ich das Kind bin (getVerwalter); als Verwalter
    //    liefert sie das Kind selbst über seine Runde (family_round.guardianIds,
    //    autoritativ vom Kind gesendet — deckt den Mit-Verwalter).
    // Rückgabe: KIND, Verwalter oder unberechtigt (null).
    // 5599: a refusal names the check that held it (`why`, a fixed text) —
    // it becomes the receiver's „Quittung zurückgehalten" line. Until 5599
    // one sentence stood for all four checks, and a receipt withheld run
    // after run (Support #334) could not say which one held it.
    type PocketMoneyRole = { role: 'child' | 'guardian' } | { role: null; why: string };
    const pocketMoneySenderRole = (roomId: string, senderDeviceId: string, childId: string): PocketMoneyRole => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return { role: null, why: POCKET_MONEY_NO_IDENTITY_WHY };
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      const line = !!peerId && isSenderAccountProven(senderDeviceId, peerId);
      if (!line) return { role: null, why: POCKET_MONEY_LINE_UNBOUND_WHY };
      if (typeof childId !== 'string' || !childId) return { role: null, why: POCKET_MONEY_CHILD_NOT_MINE_WHY };
      // 4477xd: the rule is the core's (card 11, `rewards` q `sender`); here
      // stand the facts. The aliases cover the child's other devices.
      const aliases = [...childAliasSet(childId)];
      const guardians = getVerwalter();
      const round = getFamilyRound(childId)?.guardianIds;
      const said = familySenderRole({
        line, me: me.deviceId, child: childId, sender: senderDeviceId, isChild: isChildAccount(),
        aliases, linked: aliases.filter((id) => isMyChild(id)), guardians, ...(round ? { round: [...round] } : {}),
        proven: [...new Set([childId, ...guardians, ...(round ?? [])])].filter((id) => isSenderAccountProven(id, senderDeviceId)),
      });
      if (said.role !== null) return { role: said.role };
      switch (said.why) {
        case 'line': return { role: null, why: POCKET_MONEY_LINE_UNBOUND_WHY };
        case 'child': return { role: null, why: POCKET_MONEY_CHILD_NOT_MINE_WHY };
        case 'guardians': return { role: null, why: POCKET_MONEY_NO_GUARDIANS_WHY };
        default: return { role: null, why: POCKET_MONEY_NOT_IN_ROUND_WHY };
      }
    };
    // 4350d: the verdict is the sender's receipt (`_ob`).
    manager.onPocketMoneyConfig(async (roomId, msg) => {
      if (!msg?.config) return neverFiled(POCKET_MONEY_MALFORMED_WHY);
      const placed = pocketMoneySenderRole(roomId, msg.senderDeviceId, msg.config.childId);
      if (placed.role === null) return notYetFiled(placed.why);
      const role = placed.role;
      if (role !== 'guardian') return neverFiled(POCKET_MONEY_NOT_GUARDIAN_WHY); // das Kind setzt die Einstellung nie
      // 4456h: the rules are card 11's in the cards module.
      if (!cardsReady()) await whenCards();
      // 3454: what changed stands in the children window — its „Neu".
      if (storesChangedBy(['aregoland_pocket_money_config'], () => applyIncomingPocketMoneyConfig(msg.config)).changed) {
        void noteAndAnnounceKreisNews(KREIS_NEWS_KIDS, 'pocketMoney');
      }
      return FILED;
    });
    // 4350d: the verdict is the sender's receipt (`_ob`).
    manager.onPocketMoneyEntry(async (roomId, msg) => {
      if (!msg?.entry) return neverFiled(POCKET_MONEY_MALFORMED_WHY);
      const placed = pocketMoneySenderRole(roomId, msg.senderDeviceId, msg.entry.childId);
      if (placed.role === null) return notYetFiled(placed.why);
      const role = placed.role;
      // 4456h: the rules are card 11's in the cards module.
      if (!cardsReady()) await whenCards();
      // 3454: what changed stands in the children window — its „Neu".
      if (storesChangedBy(['aregoland_pocket_money_ledger'], () => applyPocketMoneyEntryFromPeer(msg.entry, role === 'child')).changed) {
        void noteAndAnnounceKreisNews(KREIS_NEWS_KIDS, 'pocketMoney');
      }
      return FILED;
    });
    // 4350d: the verdict is the sender's receipt (`_ob`).
    manager.onPocketMoneyRequest(async (roomId, msg) => {
      if (!msg?.request) return neverFiled(POCKET_MONEY_MALFORMED_WHY);
      const placed = pocketMoneySenderRole(roomId, msg.senderDeviceId, msg.request.childId);
      if (placed.role === null) return notYetFiled(placed.why);
      const role = placed.role;
      // 4456h: the rules are card 11's in the cards module.
      if (!cardsReady()) await whenCards();
      // 3454: what changed stands in the children window — its „Neu".
      if (storesChangedBy(['aregoland_pocket_money_requests'], () => applyPocketMoneyRequestFromPeer(msg.request, role === 'child')).changed) {
        void noteAndAnnounceKreisNews(KREIS_NEWS_KIDS, 'pocketMoney');
      }
      return FILED;
    });
    // Bereichs-Einschalt-Stand (11.17): geteilte Gruppen-Eigenschaft (LWW).
    // Absender konto-gebunden zum Transport-Peer. 3329at (Aras: „Das sollte nur
    // der Gründer machen können, nicht egal wer"): nur der EIGENTÜMER der Gruppe
    // (die Rolle `owner` in meinem Spiegel — nach einer Übergabe der neue) darf
    // ihn setzen; bis 3329at genügte jedes Mitglied.
    // 4348d: every way out says what became of the switch — the member's
    // receipt (`pkt_ack` on `_ob`) hangs on it (1844).
    manager.onGroupAreaConfig((roomId, msg) => {
      if (!msg?.config?.groupId) return neverFiled(CIRCLE_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!mayChangeGroupAreas(msg.config.groupId, msg.senderDeviceId)) return notYetFiled(AREA_SWITCH_NOT_ALLOWED_WHY);
      // 2950c: `setBy` ist der belegte Absender; der Stempel wird in der Lib geprüft.
      // 3454: an area switched on is new in the group — „Neu" on its card.
      const groupId = msg.config.groupId;
      const before = new Set(enabledGroupAreas(groupId));
      const taken = applyIncomingGroupAreaConfig(msg.config, msg.senderDeviceId);
      // 3642x: which areas a „Neu" names is card 11's rule in the core's cards
      // module — asked once that module stands.
      const fresh = enabledGroupAreas(groupId).filter((area) => !before.has(area));
      if (fresh.length > 0) {
        void whenCards().then(() => {
          for (const area of fresh) void noteAndAnnounceKreisNews(groupId, isKreisNewsArea(area) ? area : 'areas');
        });
      }
      // A newer or equal state already here is filed as well (an older one LWW does not take).
      const held = loadGroupAreaConfig(groupId);
      return taken || (!!held && Date.parse(held.updatedAt) >= Date.parse(msg.config.updatedAt)) ? FILED : neverFiled(AREA_SWITCH_NOT_PLACED_WHY);
    });

    // Pinnwand (11.18): Eintrag eines Mitglieds — Absender-Bindung + Gruppen-
    // Mitgliedschaft prüft `applyReceivedPinboardEntry` selbst, LWW je Eintrag.
    manager.onPinboardPost(async (roomId, msg) => {
      if (!msg?.entry) return neverFiled(CIRCLE_MALFORMED_WHY);
      // The Pinnwand is card 11's in the core's cards module (card 0.134.5) —
      // an entry that comes in before it stands waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // Absender-Bindung wie bei den Geschwister-Handlern (bring/poll/cost/budget):
      // ohne sie könnte ein Fremder mit gefälschtem `senderDeviceId` (= eigene ID oder
      // Verwalter-ID) das Zustimmungs-Gate umgehen. `applyReceivedPinboardEntry` bindet
      // zusätzlich `entry.authorDeviceId` + Mitgliedschaft.
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      // 2950c: an entry id that belongs here to another author or group never lands.
      if (isPinboardEntryRefused(msg.entry)) return neverFiled(CIRCLE_REFUSED_WHY);
      // Zustimmung beim Teilen (864): eine neue Pinnwand eines Nicht-Verwalters
      // erst nach Annehmen; danach fließen weitere Einträge (isKnown) ohne Abfrage.
      const gate = gateIncomingShare({ kind: 'pinboard', objectId: msg.entry.groupId, fromDeviceId: msg.senderDeviceId, peerId, title: '', payload: { items: [{ entry: msg.entry, peerId }] } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      // 3454: a stand new on this device (not a resend, not a removal) is news.
      const placed = storesChangedBy(['aregoland_pinboard'], () => applyReceivedPinboardEntry(msg.entry, peerId));
      if (placed.result && placed.changed && !msg.entry.deleted) void noteAndAnnounceKreisNews(msg.entry.groupId, 'pinboard');
      if (placed.result) settleGroupInviteHeardFrom(msg.entry.groupId, msg.senderDeviceId); // 4120
      return placed.result || isPinboardEntryCovered(msg.entry) ? FILED : notYetFiled(circleNotPlacedWhy('pinboard'));
    });

    // „Wer bringt was" (11.19): der SENDER (nicht ein einzelner Autor) muss ein
    // Mitglied der Gruppe sein — konto-gebunden zum Peer + in loadGroupMembers.
    manager.onBringList(async (roomId, msg) => {
      if (!msg?.list?.groupId) return neverFiled(CIRCLE_MALFORMED_WHY);
      // „Wer bringt was" is card 11's in the core's cards module — waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isBringSenderMember(msg.list.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      // 2950c: a new list only from its creator; no list changes group by id.
      if (isBringListRefused(msg.list, msg.senderDeviceId)) return neverFiled(CIRCLE_REFUSED_WHY);
      // 2950x: a claim that overtook its list places later — not refused.
      if (bringListWaitsForCreator(msg.list, msg.senderDeviceId)) return notYetFiled(CIRCLE_WAITS_FOR_CREATOR_WHY);
      // Zustimmung beim Teilen (864): eine neue „Wer bringt was"-Liste erst nach Annehmen.
      const gate = gateIncomingShare({ kind: 'bring_list', objectId: msg.list.id, fromDeviceId: msg.senderDeviceId, peerId, title: msg.list.title, payload: { list: msg.list, senderDeviceId: msg.senderDeviceId } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      // The merge writes whenever the list is valid, a duplicate included — `false` is a rejected or unstored list.
      // 2950c: the proven sender goes into the lib — creator and claim rules are checked there.
      const placed = storesChangedBy(['aregoland_bring_lists'], () => applyReceivedBringList(msg.list, msg.senderDeviceId));
      if (placed.result && placed.changed && !msg.list.deleted) void noteAndAnnounceKreisNews(msg.list.groupId, 'bring');
      if (placed.result) settleGroupInviteHeardFrom(msg.list.groupId, msg.senderDeviceId); // 4120
      return placed.result ? FILED : notYetFiled(circleNotPlacedWhy('bring-list'));
    });

    // „Essen" (0.1.107): the same bindings as „Wer bringt was" — sender proven to the peer
    // and a member of the group; author and cook rules are checked in the lib.
    manager.onFoodOffer(async (roomId, msg) => {
      if (!msg?.offer?.groupId) return neverFiled(CIRCLE_MALFORMED_WHY);
      // The offers are card 11's in the core's cards module — waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isFoodSenderMember(msg.offer.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      if (isFoodOfferRefused(msg.offer, msg.senderDeviceId)) return neverFiled(CIRCLE_REFUSED_WHY);
      if (foodOfferWaitsForAuthor(msg.offer, msg.senderDeviceId)) return notYetFiled(CIRCLE_WAITS_FOR_CREATOR_WHY);
      const gate = gateIncomingShare({ kind: 'food_offer', objectId: msg.offer.id, fromDeviceId: msg.senderDeviceId, peerId, title: msg.offer.title, payload: { offer: msg.offer, senderDeviceId: msg.senderDeviceId } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      const placed = storesChangedBy(['aregoland_food_offers'], () => applyReceivedFoodOffer(msg.offer, msg.senderDeviceId));
      if (placed.result && placed.changed && !msg.offer.deleted) void noteAndAnnounceKreisNews(msg.offer.groupId, 'food');
      if (placed.result) settleGroupInviteHeardFrom(msg.offer.groupId, msg.senderDeviceId); // 4120
      return placed.result ? FILED : notYetFiled(circleNotPlacedWhy('food-offer'));
    });

    // „Mahlzeiten teilen" (0.1.106): sender proven to the line, and a person I
    // know — a contact or a member of a group I am in. The card itself is the
    // consent: nothing is laid before „Übernehmen".
    manager.onMealSuggestion(async (roomId, msg) => {
      if (!msg?.suggestion?.id) return neverFiled(CIRCLE_MALFORMED_WHY);
      // 3642aa: shared meals are kept by card 14 in the core's cards module
      // (card 0.134.5) — one that comes in before it is there waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isMealSuggestionSenderKnown(msg.senderDeviceId)) return notYetFiled(MEAL_SUGGESTION_STRANGER_WHY);
      const placed = applyReceivedMealSuggestion(msg.suggestion, msg.senderDeviceId);
      return placed ? FILED : notYetFiled(MEAL_SUGGESTION_NOT_PLACED_WHY);
    });

    // Einkaufsliste (5.62): kontakt-basiert (nicht gruppen-, sondern haushalts-
    // gebunden). Der SENDER muss konto-gebunden zum Peer der Leitung sein UND ein
    // Haushalts-Mitglied — entweder schon in meinem Roster oder (Bootstrap beim
    // Dazukommen) der mitgereiste Roster führt Sender UND mich als aktiv. So schiebt
    // kein Fremder eine Liste unter; ein neues Mitglied kommt trotzdem sauber rein.
    // 4350c: the verdict is the sender's receipt (`_ob`). A sister device of
    // the author may deliver it (the travelling pot): the author stands in the
    // message, and is bound to the line's account (`isSenderAccountProven`).
    manager.onShoppingList(async (roomId, msg) => {
      if (!msg?.payload) return neverFiled(SHOPPING_MALFORMED_WHY);
      // 3897c: the list's store is card 5's, in the core's cards module.
      if (!cardsReady()) await whenCards();
      {
        const me = ownIdentityForRoom(roomId);
        if (!me) return notYetFiled(NO_IDENTITY_WHY);
        const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
        if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
        // 2944f #1: in meinen Roster kommen nur Menschen, die ich kenne — ich
        // selbst, das Konto des Absenders, meine Kontakte (samt ihrer Geräte) und
        // wer ohnehin schon drinsteht. Sonst schrieb ein Absender beliebige
        // Fremde in meinen Haushalt, und meine nächste Änderung ging an sie.
        // 3301 (H5c): over a profile's room it is the profile's household list —
        // its own roster, its own contacts.
        const scope = furtherIdentityOfDevice(me.deviceId);
        const contactIds = new Set(scope
          ? listIdentityContacts(scope).map((c) => c.deviceId)
          : loadContacts().map((c) => c.deviceId));
        const localRoster = new Set(loadShoppingMembers(scope).map((m) => m.deviceId));
        // 3005x: a further device counts through the contact it belongs to — and
        // the device rosters are the page's store. In a profile's scope only a
        // contact OF THE PROFILE carries its devices in; else a contact of the
        // profile could seat a page contact's second device in the profile's
        // household (a profile/page link).
        const isContactsDevice = (deviceId: string) => {
          const owner = findContactByDevice(deviceId);
          return !!owner && (!scope || contactIds.has(owner));
        };
        const members = (Array.isArray(msg.payload.members) ? msg.payload.members : []).filter((m) =>
          !!m && typeof m.deviceId === 'string' && (
            m.deviceId === me.deviceId || localRoster.has(m.deviceId) || contactIds.has(m.deviceId)
            || isContactsDevice(m.deviceId) || isSenderAccountProven(m.deviceId, peerId)));
        const payload = { ...msg.payload, members };
        if (!isShoppingSenderMember(msg.senderDeviceId, members, scope)) return neverFiled(SHOPPING_NOT_MEMBER_WHY);
        // Zustimmung beim Teilen (864): eine Einkaufsliste eines neuen Haushalts erst
        // nach Annehmen; bin ich schon Mitglied (isKnown), fließen Änderungen ohne Abfrage.
        const gate = gateIncomingShare({ kind: 'shopping_list', objectId: scope ? `shopping:${scope}` : 'shopping', fromDeviceId: msg.senderDeviceId, peerId, title: '', payload: { payload, senderDeviceId: msg.senderDeviceId, scope } });
        if (gate === 'held') return FILED; // liegt in der Zustimmungs-Warteschlange
        if (gate === 'full') return notYetFiled(SHARE_FULL_WHY);
        if (gate !== 'apply') return neverFiled(SHOPPING_DROPPED_WHY);
        applyDirectShoppingList(payload, scope);
        return FILED;
      }
    });

    // Abstimmung (11.21): der SENDER muss ein Mitglied der Gruppe sein —
    // konto-gebunden zum Peer + in loadGroupMembers. Merge per Wähler-LWW.
    manager.onPoll(async (roomId, msg) => {
      if (!msg?.poll?.groupId) return neverFiled(CIRCLE_MALFORMED_WHY);
      // The polls are card 11's in the core's cards module — waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isPollSenderMember(msg.poll.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      // 2950c: a new poll only from its creator; no poll changes group by id.
      if (isPollRefused(msg.poll, msg.senderDeviceId)) return neverFiled(CIRCLE_REFUSED_WHY);
      // 2950x: a vote that overtook its poll places later — not refused.
      if (pollWaitsForCreator(msg.poll, msg.senderDeviceId)) return notYetFiled(CIRCLE_WAITS_FOR_CREATOR_WHY);
      // Zustimmung beim Teilen (864): eine neue Umfrage erst nach Annehmen; danach
      // fließen Stimmen/Änderungen zur angenommenen Umfrage (isKnown) ohne Abfrage.
      const gate = gateIncomingShare({ kind: 'poll', objectId: msg.poll.id, fromDeviceId: msg.senderDeviceId, peerId, title: msg.poll.question, payload: { poll: msg.poll, senderDeviceId: msg.senderDeviceId } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      // 2950c: the proven sender goes into the lib — creator and voter rules are checked there.
      const placed = storesChangedBy(['aregoland_polls'], () => applyReceivedPoll(msg.poll, msg.senderDeviceId));
      if (placed.result && placed.changed && !msg.poll.deleted) void noteAndAnnounceKreisNews(msg.poll.groupId, 'polls');
      if (placed.result) settleGroupInviteHeardFrom(msg.poll.groupId, msg.senderDeviceId); // 4120
      return placed.result ? FILED : notYetFiled(circleNotPlacedWhy('poll'));
    });

    // Stundenplan (11.28): der SENDER muss ein Mitglied der Gruppe sein —
    // konto-gebunden zum Peer + in loadGroupMembers. Merge pro Feld/Zeile/Eintrag.
    manager.onTimetablePlan(async (roomId, msg) => {
      if (!msg?.plan?.groupId) return neverFiled(CIRCLE_MALFORMED_WHY);
      // The timetables are card 11's in the core's cards module — waits for it (4003a).
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isTimetableSenderMember(msg.plan.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      // 2950c: no plan changes group by id; a plan arriving deleted only from its creator.
      // 4003c: a plan out of the bounds is refused the same way every time.
      if (isTimetablePlanRefused(msg.plan, msg.senderDeviceId)) return neverFiled(CIRCLE_REFUSED_WHY);
      // 2950x: a deletion passed on before the plan reached here places later.
      if (timetablePlanWaitsForCreator(msg.plan, msg.senderDeviceId)) return notYetFiled(CIRCLE_WAITS_FOR_CREATOR_WHY);
      // 4003c: a new plan into a full store is not taken (mine stay) — it may place once space frees.
      if (isTimetableStoreFull(msg.plan)) return notYetFiled(CIRCLE_STORE_FULL_WHY);
      // Zustimmung beim Teilen (864): ein neuer Plan erst nach Annehmen; danach
      // fließen Änderungen am angenommenen Plan (isKnown) ohne Abfrage.
      const gate = gateIncomingShare({ kind: 'timetable', objectId: msg.plan.id, fromDeviceId: msg.senderDeviceId, peerId, title: msg.plan.name, payload: { plan: msg.plan, senderDeviceId: msg.senderDeviceId } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      // 2950c: the proven sender goes into the lib — the delete right is checked there.
      const placed = storesChangedBy(['aregoland_group_timetable'], () => applyReceivedTimetablePlan(msg.plan, msg.senderDeviceId));
      if (placed.result && placed.changed && !msg.plan.deleted) void noteAndAnnounceKreisNews(msg.plan.groupId, 'timetable');
      if (placed.result) settleGroupInviteHeardFrom(msg.plan.groupId, msg.senderDeviceId); // 4120
      return placed.result ? FILED : notYetFiled(circleNotPlacedWhy('timetable'));
    });

    // Kosten-Item (11.22): der SENDER muss ein Mitglied der Gruppe sein —
    // konto-gebunden zum Peer + in loadGroupMembers. Merge union-nach-Id + LWW.
    manager.onCostItem(async (roomId, msg) => {
      if (!msg?.item?.groupId || (msg.kind !== 'expense' && msg.kind !== 'settlement')) return neverFiled(CIRCLE_MALFORMED_WHY);
      // The cost split is card 11's in the core's cards module — waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isCostSenderMember(msg.item.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      // 2950b: bounds and roles. Broken form or a change this sender may not make
      // is refused the same way every time (`never`); a stamp from the future can
      // pass later (`not-yet`).
      const refusal = costItemRefusal(msg.kind, msg.item, msg.senderDeviceId);
      if (refusal === 'future') return notYetFiled(circleNotPlacedWhy('cost'));
      if (refusal) return neverFiled(CIRCLE_REFUSED_WHY);
      // Zustimmung beim Teilen (864): eine neue Kosten-Aufteilung erst nach Annehmen;
      // danach fließen weitere Posten der angenommenen Gruppe (isKnown) ohne Abfrage.
      const gate = gateIncomingShare({ kind: 'cost', objectId: msg.item.groupId, fromDeviceId: msg.senderDeviceId, peerId, title: '', payload: { items: [{ kind: msg.kind, item: msg.item, senderDeviceId: msg.senderDeviceId }] } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      const placed = storesChangedBy(['aregoland_cost_expenses', 'aregoland_cost_settlements'], () => applyReceivedCostItem(msg.kind, msg.item, msg.senderDeviceId));
      if (placed.result && placed.changed && !msg.item.deleted) void noteAndAnnounceKreisNews(msg.item.groupId, 'costs');
      if (placed.result) settleGroupInviteHeardFrom(msg.item.groupId, msg.senderDeviceId); // 4120
      return placed.result || isCostItemCovered(msg.kind, msg.item) ? FILED : notYetFiled(circleNotPlacedWhy('cost'));
    });

    // Budget-Item (11.23): Einstellung/Ausgabe eines persönlichen Frei-Betrags.
    // Drei Schichten: Absender konto-gebunden zum Peer (kein Spoofing) + Mitglied
    // der Gruppe + Eigentümer-Regel (prüft die Lib: nur das eigene Budget).
    manager.onBudgetItem(async (roomId, msg) => {
      if (!msg?.item?.groupId || (msg.kind !== 'config' && msg.kind !== 'entry')) return neverFiled(CIRCLE_MALFORMED_WHY);
      // The budget is card 11's in the core's cards module — waits for it.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isBudgetSenderMember(msg.item.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      // 2950b: a line no later try can take (form, bounds) is refused for good.
      if (isBudgetItemMalformed(msg.kind, msg.item)) return neverFiled(CIRCLE_REFUSED_WHY);
      // Zustimmung beim Teilen (864): ein neues geteiltes Budget erst nach Annehmen;
      // danach fließen weitere Budget-Posten der Gruppe (isKnown) ohne Abfrage.
      const gate = gateIncomingShare({ kind: 'budget', objectId: msg.item.groupId, fromDeviceId: msg.senderDeviceId, peerId, title: '', payload: { items: [{ kind: msg.kind, item: msg.item, senderDeviceId: msg.senderDeviceId }] } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      const placed = storesChangedBy(['aregoland_budget_config', 'aregoland_budget_ledger'], () => applyReceivedBudgetItem(msg.kind, msg.item, msg.senderDeviceId));
      if (placed.result && placed.changed && !('deleted' in msg.item && msg.item.deleted)) void noteAndAnnounceKreisNews(msg.item.groupId, 'budget');
      if (placed.result) settleGroupInviteHeardFrom(msg.item.groupId, msg.senderDeviceId); // 4120
      return placed.result || isBudgetItemCovered(msg.kind, msg.item) ? FILED : notYetFiled(circleNotPlacedWhy('budget'));
    });

    // One record of a group's points (11.78): the sender proven and a member;
    // who may write what is the core's (`points.rs` `receive`).
    manager.onPointsItem(async (roomId, msg) => {
      if (typeof msg?.groupId !== 'string' || !msg.groupId || !msg.item || !POINTS_PACKET_KINDS.includes(msg.kind)) return neverFiled(CIRCLE_MALFORMED_WHY);
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!isBudgetSenderMember(msg.groupId, msg.senderDeviceId)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      const { groupId, kind, id, item, relay } = msg;
      const entry: PendingPointsItem = { groupId, kind, id: String(id), item, ...(relay === true ? { relay } : {}) };
      const gate = gateIncomingShare({ kind: 'points', objectId: groupId, fromDeviceId: msg.senderDeviceId, peerId, title: '', payload: { groupId, items: [{ msg: entry, senderDeviceId: msg.senderDeviceId }] } });
      if (gate !== 'apply') return shareGateVerdict(gate);
      const { done, news } = receiveGroupPoints(entry, msg.senderDeviceId);
      if (done.ok) {
        if (news) void noteAndAnnounceKreisNews(groupId, 'points');
        settleGroupInviteHeardFrom(groupId, msg.senderDeviceId); // 4120
        return FILED;
      }
      if (done.why === 'known') return FILED;
      // What no later try can take. The rest heals: its system, a new setting or the change of manager is still on its way.
      if (['shape', 'full', 'none', 'decided'].includes(done.why)) return neverFiled(CIRCLE_REFUSED_WHY);
      return notYetFiled(circleNotPlacedWhy('points'));
    });

    // Anhang (11.20): reassemblierter Blob eines Mitglieds — Absender-Bindung
    // (konto-gebunden zum Peer + Mitglied des Containers), dann in IndexedDB
    // legen. `scope: 'task'` (5.60, Foto-Beweis einer Freigabe-Aufgabe): der
    // Container ist die geteilte Aufgabe, geprüft wird gegen deren
    // `invitedMembers` + Urheber statt gegen eine Kreis-Gruppe.
    // 2944e #2: dieselbe Prüfung schon am KOPF (`attachment_start`), bevor die
    // Leitung auch nur einen Puffer dafür anlegt — und noch einmal am Ende,
    // weil sich die Mitgliedschaft während der Übertragung ändern kann.
    const attachmentSenderAdmitted = (roomId: string, info: { senderDeviceId: string; groupId: string; scope?: 'group' | 'task' }): boolean => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return false;
      return isAttachmentSenderAdmitted(info, getPeerIdFromRoomId(roomId, me.deviceId));
    };
    manager.onAttachmentAdmit((roomId, head) => attachmentSenderAdmitted(roomId, head));
    manager.onAttachment(async (roomId, info) => {
      // 3897b: a task's proof photo is matched against the task store (cards module).
      await whenCards();
      if (!info?.attachmentId || !info.groupId || !info.dataUrl) return neverFiled(CIRCLE_MALFORMED_WHY);
      if (!attachmentSenderAdmitted(roomId, info)) return notYetFiled(CIRCLE_NOT_MEMBER_WHY);
      // `scope` bleibt am Blob: liefert dieses Gerät den Anhang später an ein
      // eigenes Gerät weiter (Rückholweg, 10.14a) oder räumt es den Container,
      // steht so fest, ob `groupId` eine Gruppe oder eine Aufgabe meint.
      // 2944e #2: nie über einen liegenden Anhang (`putReceivedAttachment`) —
      // sonst ersetzte ein Mitglied das Beweis-Foto eines anderen.
      // 2950q: das Urteil hängt am Speicher — voll heisst keine Quittung, und
      // der Absender schickt den Anhang wieder.
      return fileReceivedAttachment(info.attachmentId, {
        dataUrl: info.dataUrl, mime: info.mime, groupId: info.groupId,
        ...(info.scope === 'task' ? { scope: 'task' as const } : {}),
      });
    });

    // Familien-Runde (11.14): das KIND sendet seine Verwalter-Liste an seine
    // Verwalter — nur es weiß, wer der Mit-Verwalter ist (Taschengeld,
    // Familien-Belohnungen). Angenommen wird sie darum nur vom Kind selbst
    // (Absender konto-gebunden zum Peer UND zum Kind), und nur, wenn ich ein
    // Verwalter dieses Kindes bin. Eine Runde, die ein Verwalter schickt, hat
    // keine Autorität: sie trüge nur ihn selbst als Verwalter.
    // 4350e: the verdict is the sender's receipt (`_ob`). A sister device of the
    // child may deliver it (the travelling pot): it is bound to the child's account.
    manager.onFamilyRound((roomId, msg) => {
      if (!msg?.round) return neverFiled(FAMILY_ROUND_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      const childId = msg.round.childId;
      if (msg.senderDeviceId !== childId && !isSenderAccountProven(childId, msg.senderDeviceId)) return notYetFiled(FAMILY_ROUND_NOT_CHILD_WHY);
      if (!isMyChild(childId)) return notYetFiled(FAMILY_ROUND_NOT_MY_CHILD_WHY);
      applyIncomingFamilyRound(msg.round);
      return FILED;
    });

    // 5737c: a Nest invitation (10.77) — taken only from a contact (the sender
    // bound to the line's peer, the peer one of my contacts) and only when the
    // owner it names is the sender's account. A sister device of the owner may
    // deliver it (the travelling pot): it is bound to the owner's account.
    manager.onNestInvite((roomId, msg) => {
      if (!msg?.invite || !isNestInvite(msg.invite)) return neverFiled(NEST_INVITE_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      if (!loadContacts().some((c) => c.deviceId === peerId || isSenderAccountProven(c.deviceId, peerId))) return notYetFiled(NEST_INVITE_NOT_CONTACT_WHY);
      const owner = msg.invite.ownerDeviceId;
      if (owner !== msg.senderDeviceId && !isSenderAccountProven(owner, msg.senderDeviceId)) return notYetFiled(NEST_INVITE_NOT_OWNER_WHY);
      return takeNestInvite(msg.invite) ? FILED : notYetFiled(NEST_INVITE_NOT_STORED_WHY);
    });

    // 5737c: the contact's decline — the owner's device withdraws the place,
    // only for an offer this account made to that person and only while it is
    // still an invitation (`takeNestInviteAnswer`).
    manager.onNestInviteAnswer(async (roomId, msg) => {
      if (!msg?.answer) return neverFiled(NEST_ANSWER_MALFORMED_WHY);
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      switch (await takeNestInviteAnswer(msg.answer, msg.senderDeviceId)) {
        case "withdrawn":
        case "claimed": return FILED;
        case "malformed": return neverFiled(NEST_ANSWER_MALFORMED_WHY);
        case "stranger": return neverFiled(NEST_ANSWER_STRANGER_WHY);
        case "unknown": return notYetFiled(NEST_ANSWER_UNKNOWN_WHY);
        case "unreachable": return notYetFiled(NEST_ANSWER_UNREACHABLE_WHY);
      }
    });

    // Absender-Bindung: die im Paket behauptete Mitglieds-ID muss KONTO-weit
    // zum verifizierten Peer der Transport-Pair-Room gehören (Zweitgerät
    // spricht legitim für den Erstgeräte-Eintrag) — sonst könnte ein Mitglied
    // im Namen eines anderen dessen Status setzen. Analog Gruppen-Events.
    manager.onTaskStatusUpdate(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const line = getPeerIdFromRoomId(roomId, me.deviceId);
      if (waitsForItsTask(msg.taskId, undefined, `status|${line}|${msg.deviceId}|${msg.date ?? ''}|${msg.cancel ? 'cancel' : ''}`, () => { handleTaskStatusUpdate(msg, line); })) return notYetFiled(SHARE_WAITS_WHY);
      if (!handleTaskStatusUpdate(msg, line)) {
        // 1844: `false` heisst Absender nicht belegt ODER ein `done`, das der
        // Freigabe-Riegel nur vom Urheber-Konto annimmt (5.60). Das erste kann
        // sich ändern, das zweite ist eine Regel — im Zweifel keine Quittung
        // (**P16**), der Absender behält seinen Eintrag bis zur Frist.
        return notYetFiled(
          `Der Status ist hier nicht übernommen: ${SENDER_UNPROVEN_WHY} Oder eine Erledigung auf einer Freigabe-Aufgabe kam nicht vom Urheber-Konto.`,
        );
      }
      if (me.deviceId === msg.deviceId) return FILED;
      // 3300n: a call-off carries the sender's unchanged status — no „fertig"
      // push for it; the task stands under „Erledigte Aufgaben" as called off.
      if (msg.cancel) return FILED;
      const task = loadTasks().find((t) => t.id === msg.taskId);
      const title = task?.title ?? i18n.t('settings.pushTriggerFallbackTask');
      const statusSender = getPeerIdFromRoomId(roomId, me.deviceId);
      if (msg.status === 'done') {
        firePushTrigger('task_member_done', {
          title,
          body: i18n.t('settings.pushTriggerMemberDone', { name: msg.name }),
          tag: `aregoland-task-done-${msg.taskId}-${msg.deviceId}`,
          senderDeviceId: statusSender,
        });
      } else if (msg.status === 'snoozed') {
        firePushTrigger('task_member_snoozed', {
          title,
          body: i18n.t('settings.pushTriggerMemberSnoozed', { name: msg.name }),
          tag: `aregoland-task-snoozed-${msg.taskId}-${msg.deviceId}`,
          senderDeviceId: statusSender,
        });
      }
      return FILED;
    });

    manager.onTaskListInviteRevoke(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // Kein Push-Trigger (stiller Rückzug); die Liste wird nur entscheidungs-
      // offen markiert (Behalten/Löschen-Banner). Die UI zieht über das
      // `aregoland-task-lists-changed`-Event aus `saveStoredTaskLists` nach.
      return handleTaskListInviteRevoke(msg, getPeerIdFromRoomId(roomId, me.deviceId))
        ? FILED
        : notYetFiled(REVOKE_NO_TARGET_WHY);
    });

    manager.onTaskInviteRevoke(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      return handleTaskInviteRevoke(msg, getPeerIdFromRoomId(roomId, me.deviceId))
        ? FILED
        : notYetFiled(REVOKE_NO_TARGET_WHY);
    });

    manager.onTaskInviteDecline(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // Der Austritt eines Mitglieds (5314): quittiert wird jeder Endstand —
      // übernommen, schon ausgetragen (die alte Quittung ging verloren), ein
      // jüngerer Eintrag steht, oder die Aufgabe wurde hier gelöscht. Nur ein
      // unbelegter Absender und eine Aufgabe ohne Lösch-Notiz warten; die
      // Zeile nennt, welcher der beiden Fälle galt.
      const line = getPeerIdFromRoomId(roomId, me.deviceId);
      if (waitsForItsTask(msg.taskId, undefined, `leave|${line}|${msg.deviceId}`, () => { handleTaskInviteDecline(msg, line); })) return notYetFiled(SHARE_WAITS_WHY);
      const outcome = handleTaskInviteDecline(msg, line);
      if (declineFiled(outcome)) return FILED;
      return notYetFiled(outcome === "unproven" ? SENDER_UNPROVEN_WHY : DECLINE_NO_TASK_WHY);
    });

    // Erledigungs-Meldung einer Freigabe-Aufgabe (5.60) — Hinweis vor allem für
    // den Urheber, der bestätigen/ablehnen soll. Fälschungen unterdrücken den
    // Push (handleTaskApprovalReport liefert dann false).
    manager.onTaskApprovalReport(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // 1975: erst ablegen, dann melden — und quittiert wird das Ablegen. Der
      // eigene Absender-Zweig darunter unterdrückt nur den PUSH; er ist keine
      // Aussage darüber, ob die Meldung liegt.
      const line = getPeerIdFromRoomId(roomId, me.deviceId);
      if (waitsForItsTask(msg.taskId, undefined, `report|${line}|${msg.deviceId}|${msg.date ?? ''}`, () => { handleTaskApprovalReport(msg, line); })) return notYetFiled(SHARE_WAITS_WHY);
      if (!handleTaskApprovalReport(msg, line)) {
        return notYetFiled(APPROVAL_NOT_APPLIED_WHY);
      }
      if (me.deviceId !== msg.deviceId) {
        const task = loadTasks().find((t) => t.id === msg.taskId);
        firePushTrigger('task_member_reported', {
          title: task?.title ?? i18n.t('settings.pushTriggerFallbackTask'),
          body: i18n.t('settings.pushTriggerMemberReported', { name: msg.name }),
          tag: `aregoland-task-reported-${msg.taskId}-${msg.deviceId}`,
          senderDeviceId: getPeerIdFromRoomId(roomId, me.deviceId),
        });
      }
      return FILED;
    });

    // Urheber-Entscheidung über eine gemeldete Erledigung (5.60) — Hinweis nur
    // für das gemeldete Mitglied selbst (bestätigt/abgelehnt).
    manager.onTaskApprovalDecision(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const line = getPeerIdFromRoomId(roomId, me.deviceId);
      if (waitsForItsTask(msg.taskId, undefined, `decision|${line}|${msg.memberDeviceId}|${msg.date ?? ''}`, () => { handleTaskApprovalDecision(msg, line); })) return notYetFiled(SHARE_WAITS_WHY);
      if (!handleTaskApprovalDecision(msg, line)) {
        return notYetFiled(APPROVAL_NOT_APPLIED_WHY);
      }
      // Wie oben: der Zweig darunter entscheidet nur, wer den Push bekommt.
      if (me.deviceId === msg.memberDeviceId) {
        const task = loadTasks().find((t) => t.id === msg.taskId);
        firePushTrigger('task_approval_decided', {
          title: task?.title ?? i18n.t('settings.pushTriggerFallbackTask'),
          body: msg.decision === 'approved'
            ? i18n.t('settings.pushTriggerApprovalApproved')
            : i18n.t('settings.pushTriggerApprovalRejected'),
          tag: `aregoland-task-decided-${msg.taskId}-${msg.memberDeviceId}`,
          senderDeviceId: getPeerIdFromRoomId(roomId, me.deviceId),
        });
      }
      return FILED;
    });

    manager.onTaskListInvite(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      // 873g/G10: „Vorher absent" merken; Meldung nach handleTaskListInvite und nur wenn
      // die Liste danach WIRKLICH im Bestand ist (Zustimmungs-Block ODER Tombstone-Drop
      // eines wieder-zugestellten gelöschten Pakets → keine Falsch-Meldung).
      const listWasAbsent = !loadTaskLists().some((l) => l.id === msg.listId);
      // Zustimmung beim Teilen (864): eine neue geteilte Liste eines Nicht-Verwalters
      // erst nach Annehmen (die mitreisenden Items kommen mit der Liste als ein Paket).
      if (!isSenderAccountProven(msg.senderDeviceId, peerId)) return notYetFiled(SENDER_UNPROVEN_WHY);
      const gate = gateIncomingShare({ kind: 'task_list', objectId: msg.listId, fromDeviceId: msg.senderDeviceId, peerId, title: msg.list.title ?? '', payload: { msg, peerId, asDeviceId: me.deviceId } });
      if (gate === 'held') return FILED; // liegt in der Zustimmungs-Warteschlange
      if (gate === 'full') return notYetFiled(SHARE_FULL_WHY);
      if (gate === 'dropped') return neverFiled(
        'Diese Liste ist hier schon einmal abgelehnt worden oder das Konto nimmt Geteiltes nur vom Verwalter an (`gateIncomingShare`). Ein Nachsenden fiele genauso aus.',
      );
      handleTaskListInvite(msg, me.deviceId, ownShareableNameAs(me.deviceId), peerId);
      if (listWasAbsent && loadTaskLists().some((l) => l.id === msg.listId)
          && decideNotif('list', { senderDeviceId: peerId }).show) {
        setToast({
          text: i18n.t('settings.notifToastNewList'),
          type: 'info',
          onClick: () => deliverNotificationTarget({ screen: 'calendar' }),
        });
        announceDayWake('list', 'list', {
          senderDeviceId: peerId, senderName: msg.senderName, objectTitle: msg.list.title,
          named: me.deviceId === loadIdentity()?.deviceId, target: { screen: 'calendar' },
        });
      }
      return loadTaskLists().some((l) => l.id === msg.listId)
        ? FILED
        : neverFiled(
            'Diese Liste ist hier gelöscht oder abgelehnt worden; die Lösch-Notiz (Tombstone) hält den Nachzügler ab. Ein Nachsenden träfe dieselbe Notiz.',
          );
    });

    manager.onTaskListItemStatus(async (roomId, msg) => {
      // 3897b: the task store is read and written by the core's cards module.
      await whenCards();
      const me = ownIdentityForRoom(roomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      const line = getPeerIdFromRoomId(roomId, me.deviceId);
      if (waitsForItsTask(msg.taskId, msg.listId, `item|${line}|${msg.taskId}|${msg.deviceId}|${msg.date ?? ''}`, () => { handleTaskListItemStatus(msg, line); })) return notYetFiled(SHARE_WAITS_WHY);
      if (!handleTaskListItemStatus(msg, line)) {
        // Wie beim Aufgaben-Status: nicht belegt oder Freigabe-Riegel.
        return notYetFiled(
          `Der Eintrags-Status ist hier nicht übernommen: ${SENDER_UNPROVEN_WHY} Oder eine Erledigung auf einer Freigabe-Aufgabe kam nicht vom Urheber-Konto.`,
        );
      }
      if (me.deviceId === msg.deviceId) return FILED;
      if (msg.status !== 'done') return FILED;
      const item = loadTasks().find((t) => t.id === msg.taskId);
      const list = loadTaskLists().find((l) => l.id === msg.listId);
      const itemTitle = item?.title ?? i18n.t('settings.pushTriggerFallbackItem');
      const listTitle = list?.title;
      firePushTrigger('list_item_member_done', {
        title: listTitle ? `${listTitle}: ${itemTitle}` : itemTitle,
        body: i18n.t('settings.pushTriggerListItemDone', { name: msg.name }),
        tag: `aregoland-list-item-done-${msg.taskId}-${msg.deviceId}`,
        senderDeviceId: getPeerIdFromRoomId(roomId, me.deviceId),
      });
      return FILED;
    });

    // 1262: Der Absender kommt aus der Pair-Room-ID, nicht aus dem Paket — nur
    // so ist er belegt (Begruendung bei `acceptedForSpace`). Ohne eigene
    // Identitaet gibt es keinen Peer zu bestimmen; dann lehnt der Empfang ab.
    const roomTaskSender = (roomId: string): string | null =>
      getPeerIdFromRoomId(roomId, ownIdentityForRoom(roomId)?.deviceId);

    // The change event fires only for a change this device took — the
    // receivers validate shape and sender rights first, so `msg.task` etc. are
    // only read after they said yes.
    manager.onRoomTaskUpsert((roomId, msg) => {
      // 4350b: the verdict is the sender's receipt (`_ob`): taken in, or refused for good by the room's rules.
      if (!handleRoomTaskUpsert(msg, roomTaskSender(roomId))) return neverFiled(ROOM_TASK_REFUSED_WHY);
      mirrorTakenRoomTask(msg.spaceId, { kind: 'upsert', taskId: msg.task.id, updatedAt: msg.task.updatedAt });
      window.dispatchEvent(new CustomEvent('aregoland:room-tasks-changed', {
        detail: { spaceId: msg.spaceId, taskId: msg.task.id, kind: 'upsert' },
      }));
      return FILED;
    });

    manager.onRoomTaskRemove((roomId, msg) => {
      // 4350b: the verdict is the sender's receipt (`_ob`): taken in, or refused for good by the room's rules.
      const commentIds = roomTaskCommentIds(msg.spaceId, msg.taskId);
      if (!handleRoomTaskRemove(msg, roomTaskSender(roomId))) return neverFiled(ROOM_TASK_REFUSED_WHY);
      mirrorTakenRoomTask(msg.spaceId, { kind: 'remove', taskId: msg.taskId, commentIds });
      window.dispatchEvent(new CustomEvent('aregoland:room-tasks-changed', {
        detail: { spaceId: msg.spaceId, taskId: msg.taskId, kind: 'remove' },
      }));
      return FILED;
    });

    // 6791g: one record of a house's points (6.142). The sender is the line's
    // device; which member it speaks for and what that member may write are
    // `house-points.ts` and the core's.
    manager.onHousePoints(async (roomId, msg) => {
      if (typeof msg?.spaceId !== 'string' || !msg.spaceId || !msg.item || !['done', 'ask', ...POINTS_PACKET_KINDS].includes(msg.kind)) return neverFiled(HOUSE_POINTS_REFUSED_WHY);
      await whenCards();
      const peer = roomTaskSender(roomId);
      if (!peer) return notYetFiled(NO_IDENTITY_WHY);
      const { spaceId, kind, id, item, relay } = msg;
      const { done } = receiveHousePoints({ spaceId, kind, id: String(id), item, ...(relay === true ? { relay } : {}) }, peer);
      if (done.ok || done.why === 'known') return FILED;
      return ['shape', 'full', 'none', 'decided'].includes(done.why) ? neverFiled(HOUSE_POINTS_REFUSED_WHY) : notYetFiled(HOUSE_POINTS_NOT_YET_WHY);
    });
    // 7197: a post of a house chat (6.24) through the send box. The sender is
    // the line's device; whether it may bring the post is the core's.
    manager.onHouseChat(async (roomId, msg) => {
      await whenCards();
      const peer = roomTaskSender(roomId);
      if (!peer) return notYetFiled(NO_IDENTITY_WHY);
      // 7197av: they can place now what they could not — what waits for them goes again.
      if (msg && 'ready' in msg) { void flushHouseChat(manager, roomId).catch((err) => console.warn('[p2p] house chat flush failed', err)); return FILED; }
      const got = await receiveHouseChat(msg ?? {}, peer);
      if (got === 'filed') return FILED;
      return got === 'never' ? neverFiled(HOUSE_CHAT_REFUSED_WHY) : notYetFiled(HOUSE_CHAT_NOT_YET_WHY);
    });
    // 7197: its pictures, voice messages and files, in pieces (`house-chat-media.ts`).
    const houseFileVerdict = (got: 'filed' | 'done' | 'never' | 'early') =>
      (got === 'filed' || got === 'done' ? FILED : got === 'never' ? neverFiled(HOUSE_CHAT_REFUSED_WHY) : notYetFiled(HOUSE_CHAT_NOT_YET_WHY));
    manager.onHouseFile({
      async answer(roomId, head) {
        await whenCards();
        const peer = roomTaskSender(roomId);
        return peer ? admitHouseFile(head, peer) : 'early';
      },
      verdict: houseFileVerdict,
      begin(roomId, head) {
        const { channelId, id } = head.ref;
        const post = head.part === 'bytes' ? findSpaceChatMessage(channelId, id) : null;
        if (post) yieldChannelTransfer(channelId, id);
        return { tid: houseFileTid(roomId, head), fileName: post?.fileName ?? '', fileMime: post?.fileMime ?? '' };
      },
      async whole(roomId, head, blob) {
        const peer = roomTaskSender(roomId);
        return peer ? houseFileVerdict(await finishHouseFile(head, blob, peer, receiveHouseChat)) : notYetFiled(NO_IDENTITY_WHY);
      },
      progress: tellHouseFileProgress,
    });
    manager.onRoomTaskComment((roomId, msg) => {
      // 4350b: the verdict is the sender's receipt (`_ob`): taken in, or refused for good by the room's rules.
      if (!handleRoomTaskComment(msg, roomTaskSender(roomId))) return neverFiled(ROOM_TASK_REFUSED_WHY);
      mirrorTakenRoomTask(msg.spaceId, { kind: 'comment', commentId: msg.comment.id });
      window.dispatchEvent(new CustomEvent('aregoland:room-tasks-changed', {
        detail: { spaceId: msg.spaceId, taskId: msg.comment.roomTaskId, kind: 'comment' },
      }));
      return FILED;
    });

    // 379c: Buchungs-Sync über P2P empfangen. Die moderator-autoritative Logik
    // (anwenden / als Moderator neu verteilen) lebt in booking-sync.ts.
    // 3005q: bound to the transport peer — before, any member could book,
    // cancel or ask in another member's name (`bookingRelayFromPeer`).
    // 3005x: and taken only by the identity whose room it came over.
    // 4025: the check runs in the core's cards module — a message that comes
    // before it stands waits for it.
    // 4350a: a sister device of the one it speaks for may deliver it (the
    // order lies in the travelling pot) — the speaker must then be a proven
    // device of the line's account (`houseRelaySpeaksFor`). The verdict is the
    // sender's receipt: taken in once the Haus handler ran (`FILED`), not yet
    // while the speaker is unproven (it may come again proven) or the handler
    // threw (a full store).
    manager.onBookingRelay(async (roomId, msg) => {
      if (!cardsReady()) await whenCards();
      const peer = roomTaskSender(roomId);
      if (!bookingRelayFromPeer(msg, peer) && !houseRelaySpeaksFor(bookingRelayActor(msg), peer) && !isSameHouseMember(msg.spaceId, bookingRelayActor(msg), peer)) return notYetFiled(SENDER_UNPROVEN_WHY);
      // 5932: the handler's verdict — a sender not yet in the member list waits (`not-yet`).
      return handleBookingRelay(msg, ownIdentityForRoom(roomId)?.deviceId ?? null);
    });

    // 379d: Abwesenheits-Sync über P2P empfangen. Die gründer-autoritative Logik
    // (Berechtigung, anwenden / als Gründer neu verteilen) lebt in absence-sync.ts.
    // 3005q: bound to the transport peer, as the booking relay above.
    // 4026: the check runs in the core's cards module — a message that comes
    // before it stands waits for it.
    // 4350a: the same binding and verdict as the booking above.
    manager.onAbsenceRelay(async (roomId, msg) => {
      if (!cardsReady()) await whenCards();
      const peer = roomTaskSender(roomId);
      if (!absenceRelayFromPeer(msg, peer) && !houseRelaySpeaksFor(absenceRelayActor(msg), peer) && !isSameHouseMember(msg.spaceId, absenceRelayActor(msg), peer)) return notYetFiled(SENDER_UNPROVEN_WHY);
      // 5932: the handler's verdict — a fresh member's first report waits for the roster (`not-yet`), never a receipt for a refusal.
      return handleAbsenceRelay(msg, ownIdentityForRoom(roomId)?.deviceId ?? null);
    });

    // 3522: a file's head arrived. Two things follow from it, both only for a
    // chat this device already has and a sender who may write there:
    //  • a tapped „Neue Datei" opens its chat now, not after the bytes
    //    (file-start-tap.ts) — the finished file then comes into the open chat;
    //  • the chat shows the file on its way (card 0.1.111, incoming-transfers.ts)
    //    until the finished message stands there.
    manager.onFileStart((transportRoomId, head) => {
      const me = ownIdentityForRoom(transportRoomId);
      if (!me) return;
      const decide = (chatId: string) => decideNotif(fileStartCategory(head.fileMime), { chatId }).show;
      const screen = currentScreenRef.current;
      const transit = (chatRoomId: string, senderName: string) => startTransfer({
        chatRoomId,
        msgId: head.chunkId,
        lineKey: `${transportRoomId}|${head.chunkId}`,
        kind: transferKind(head.fileMime, head.fileName),
        fileName: head.fileName ?? '',
        senderName,
        size: head.size ?? null,
        totalChunks: head.totalChunks,
      });
      // 3522co: the app is not in front and the file came over a line that still
      // stood — the sender woke nobody, so no notice stands. Announced at its
      // head, not only when the whole file is here (a 6 MB picture into a
      // backgrounded app took minutes or stalled, and the person saw nothing):
      // the shell's „Neue Datei" (generic title — the preview level is the
      // finished message's business), its tap into this chat.
      const announce = (chatId: string, hidden: boolean) => {
        if (appIsVisible() || hidden || !decide(chatId)) return;
        nativeEnrichWakeup('file', '', undefined, encodeNotificationTarget(targetForChat(chatId)));
      };
      if (head.groupId) {
        const groupId = head.groupId;
        const chat = loadPersistedChats().find((c) => c.id === groupId && c.isGroup);
        if (!chat || groupRemovedByMe(groupId)) return;
        // Only a member's file, never one of my own devices' (that is a mirror).
        const transportPeer = getPeerIdFromRoomId(transportRoomId, me.deviceId);
        if (!isGroupMessageSenderAuthorized({
          transportPeer, senderDeviceId: head.senderDeviceId,
          priorMembers: loadGroupMembers(groupId), matches: isSenderAccountProven, allowBootstrap: false,
        })) return;
        if (head.senderDeviceId !== me.deviceId && isOwnContactPeer(head.senderDeviceId!)) return;
        // Already in the chat (a resend after a lost receipt): nothing on its way.
        const firstHead = !loadHistory(groupId).some((m) => m.id === head.chunkId);
        if (firstHead) {
          transit(groupId, resolveGroupSenderName({ groupId, senderDeviceId: head.senderDeviceId!, myDeviceId: me.deviceId }));
        }
        const hidden = isHiddenConversation({ id: groupId, identityId: chat.identityId });
        if (firstHead) announce(groupId, hidden);
        if (!claimTapOnFileStart({ chatId: groupId, isGroup: true, hidden, wouldNotify: decide(groupId), screen })) return;
        const meta = loadGroupMeta(groupId);
        openChatRef.current?.(groupId, {
          id: groupId, name: meta?.name ?? chat.name, avatarUrl: meta?.avatar ?? chat.avatarUrl ?? '',
          isGroup: true, roomId: groupId,
        });
        return;
      }
      const roomId = resolveCanonicalRoomId(transportRoomId, me.deviceId);
      const chat = loadPersistedChats().find((c) => c.roomId === roomId);
      if (!chat || chat.isGroup) return;
      const name = chat.identityId ? chat.name : resolveSenderDisplayName(chat.id);
      const firstHead = !loadHistory(roomId).some((m) => m.id === head.chunkId);
      if (firstHead) transit(roomId, name);
      const hidden = isHiddenConversation(chat);
      if (firstHead) announce(chat.id, hidden);
      if (!claimTapOnFileStart({ chatId: chat.id, isGroup: false, hidden, wouldNotify: decide(chat.id), screen })) return;
      openChatRef.current?.(chat.id, {
        id: chat.id,
        name,
        avatarUrl: chat.avatarUrl ?? '',
        isGroup: false,
        roomId: chat.roomId,
        ...(chat.identityId ? { identityId: chat.identityId, peerId: chat.peerId } : {}),
      });
    });
    manager.onFileProgress((transportRoomId, chunkId, received) => {
      progressTransfer(`${transportRoomId}|${chunkId}`, received);
    });
    manager.onFileEnd((transportRoomId, chunkId) => {
      endTransfer(`${transportRoomId}|${chunkId}`);
    });

    // 1188: Gruppen-Nachricht empfangen — schreibt in den lokalen Gruppen-Verlauf
    // statt in den 1:1-Verlauf. Beim ersten Empfang einer unbekannten Gruppe
    // legen wir die Stammdaten (Meta + Mitglieder) anhand der mitgelieferten
    // Felder lokal an, damit der Empfänger sofort einen Gruppen-Eintrag in
    // der Menschen-Liste hat.
    manager.onGroupMessage(async (connRoomId, msg) => {
      const me = ownIdentityForRoom(connRoomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);
      // `group_file_start` validiert die groupId nicht (anders als `group_msg`,
      // das sie im Dispatch erzwingt) — ein Paket ohne Gruppe früh raus.
      if (!msg.groupId) return neverFiled(
        'Das Paket nennt keine Gruppe — es gibt keinen Verlauf, in den es gehörte, und dieselben Bytes nennen auch beim zweiten Mal keine.',
      );

      // 1599: Eine Gruppe, die ich ENTFERNT habe, baut eine Nachricht nicht
      // wieder auf. Der Bootstrap darunter legt aus einem einzigen Paket Meta,
      // Mitglieder und Karte an — genau daran stand sie auf einem Gerät wieder
      // da, während sie auf dem anderen weg blieb (der Fanout erreicht je
      // Person EIN Gerät). Zurück in die Gruppe komme ich mit einer Einladung,
      // nicht dadurch, dass jemand darin redet (`readmitGroup`).
      if (groupRemovedByMe(msg.groupId)) return neverFiled(
        'Diesen Kreis habe ich entfernt; eine Nachricht darin baut ihn nicht wieder auf (`readmitGroup` braucht eine Einladung). Ein Nachsenden träfe dieselbe Entscheidung. Quittiert wird trotzdem: Schweigen sagte dem Absender, dass ich gegangen bin (**P9**).',
      );

      // 860: Absender-Mitgliedschaft durchsetzen, BEVOR irgendetwas gespeichert
      // wird (Meta, Mitglieder-Bootstrap, Kontaktname, Verlauf). Ein aus der
      // Gruppe entferntes Mitglied darf nicht länger in den Verlauf aller
      // anderen schreiben, nur weil seine 1:1-Leitung noch steht. Gilt für
      // `group_msg` wie `group_file` (beide laufen durch diesen Rückruf).
      //
      // Autoritative Mitgliederliste ist `loadGroupMembers` (live über
      // `onGroupEvent`); die Bootstrap-Ausnahme (unbekannte Gruppe bringt ihre
      // Mitgliederliste selbst mit) steckt in `isGroupMessageSenderAuthorized`.
      // Seit dem Familien-Rückbau (Aras 1039b) gibt es hier nur noch EINE Sorte.
      //
      // Zuordnung KONTO-gebunden (`isSenderAccountProven`), nicht geräte-exakt:
      // ein Mitglieds-Eintrag trägt die kanonische Kennung einer PERSON, aber
      // seit dem Gruppen-Geräte-Abgleich (1039g) liegt dieselbe Gruppe auf ALLEN
      // Geräten ihrer Mitglieder — schreibt jemand von seinem Zweitgerät, käme
      // er bei exaktem Vergleich nicht durch, obwohl er legitim Mitglied ist.
      // `matches` gilt NUR für die Mitglieds-Zuordnung; die Transport-Bindung
      // (Absender == verifizierter Pair-Peer) bleibt exakt.
      // 1730: Der Bootstrap ist der zweite Weg, auf dem hier eine bis dahin
      // unbekannte Gruppe ENTSTEHT — die erste Nachricht bringt Meta +
      // Mitgliederliste selbst mit. Dieselbe Frage wie bei der Einladung
      // (`mayJoinGroup`): ein Kind unter 12 mit Verwalter kommt erst nach
      // dessen Ja hinein, sonst wäre das Ja über diesen Weg zu umgehen. Eine
      // BEKANNTE Gruppe bleibt unberührt (nicht-leere Autorität) — gestuft ist
      // das Entstehen, nicht das Reden in einer Gruppe, die schon da ist.
      const senderCheck = {
        transportPeer: getPeerIdFromRoomId(connRoomId, me.deviceId),
        senderDeviceId: msg.senderDeviceId,
        priorMembers: loadGroupMembers(msg.groupId),
        broughtMembers: msg.members,
        matches: isSenderAccountProven,
      };
      // 3329ar: the first message coming from my own guardian is his yes too —
      // 3005x: only when he is the one who invited (inviter of the held
      // invitation, or owner of the brought roster), not as any member.
      const mayBootstrap = admitIfGroupMessageFromInvitingGuardian(msg.groupId, msg.senderDeviceId ?? '', senderCheck.transportPeer, msg.members);
      if (!isGroupMessageSenderAuthorized({ ...senderCheck, allowBootstrap: mayBootstrap })) {
        // Nur das Ja fehlt? Dann fragt dieses Gerät den Verwalter — einmal je
        // Gruppe: das Paket kommt wieder, bis es abgelegt ist, und jede
        // Wiederkehr wäre sonst eine neue Bitte. Die Einladung selbst fragt
        // jedes Mal (sie kommt nur, wenn jemand einlädt).
        // 1950: Dieselbe Frage wie bei der Einladung, und dieselbe Antwort —
        // geparkt wird bei jedem Urteil außer `self`. Stünde hier weiter
        // `=== 'guardian'`, läge neben der geparkten Einladung ein zweiter Weg,
        // auf dem dieselbe Gruppe still verschwindet (**S12**).
        if (!mayBootstrap
          && !heldGroupInvitation(msg.groupId)
          && isGroupMessageSenderAuthorized({ ...senderCheck, allowBootstrap: true })) {
          const bootVerdict = await evaluateGroupFounderBinding({
            groupId: msg.groupId,
            members: msg.members,
            proof: msg.groupMeta?.founderProof,
            localProofAt: 0,
          });
          if (bootVerdict.kind !== 'reject' && msg.senderDeviceId && Array.isArray(msg.members)) {
            parkGroupInvitation({
              groupId: msg.groupId,
              name: acceptGroupName(msg.groupMeta?.name) ?? '',
              avatar: acceptGroupAvatar(msg.groupMeta?.avatar),
              members: msg.members,
              founderProof: msg.groupMeta?.founderProof,
              areas: msg.groupMeta?.areas, // 3382ap
              senderDeviceId: msg.senderDeviceId,
              fromInvitation: false,
              heldAt: Date.now(),
            }, { me: me.deviceId, inviterName: msg.senderName ?? NO_NAME });
          }
        }
        // 2042: one sentence per cause. It stands in this device's probe (the
        // sender learns nothing of it, **P9**), and a single sentence for all
        // of them left a dump unable to say which one it was.
        if (!senderCheck.senderDeviceId || senderCheck.transportPeer !== senderCheck.senderDeviceId) {
          return notYetFiled(GROUP_SENDER_NOT_LINE_WHY);
        }
        if (senderCheck.priorMembers.length === 0 && !mayBootstrap) {
          return notYetFiled(GROUP_WAITS_FOR_GUARDIAN_WHY);
        }
        return notYetFiled(
          senderCheck.priorMembers.length > 0 ? GROUP_SENDER_NOT_MEMBER_WHY : GROUP_SENDER_NOT_BROUGHT_WHY,
        );
      }

      // 1380: Die erste Gruppen-NACHRICHT ist der zweite Weg, auf dem hier ein
      // Spiegel entsteht — sie bringt Meta + Mitglieder selbst mit. Wäre nur
      // die Einladung gegen den Gründer-Anker gesichert, stünde neben der
      // verschlossenen Tür eine offene (S12). Darum dieselbe Frage, dieselbe
      // Antwort: bei gebundener Kennung ohne gültigen Nachweis entsteht hier
      // NICHTS. Eine schon bekannte Gruppe läuft unberührt weiter — der
      // Nachweis gatet das ENTSTEHEN, nicht das Reden.
      const mirrorEmpty = loadGroupMembers(msg.groupId).length === 0;
      const groupKnown = !mirrorEmpty || loadGroupMeta(msg.groupId) !== null;
      const verdict = await evaluateGroupFounderBinding({
        groupId: msg.groupId,
        members: msg.members,
        proof: msg.groupMeta?.founderProof,
        localProofAt: loadGroupMeta(msg.groupId)?.founderProofAt ?? 0,
        knownHandover: loadGroupMeta(msg.groupId)?.founderProof?.owner_handover,
      });
      if (verdict.kind === 'reject' && !groupKnown) return neverFiled(
        'Ein hier unbekannter Kreis entsteht nur mit gültigem Gründer-Nachweis (1380). Dieses Paket trägt keinen gültigen; dieselben Bytes trügen beim zweiten Mal denselben.',
      );

      if (msg.groupMeta && !loadGroupMeta(msg.groupId) && verdict.kind !== 'reject') {
        saveGroupMeta({
          id: msg.groupId,
          name: acceptGroupName(msg.groupMeta.name) ?? '',
          avatar: acceptGroupAvatar(msg.groupMeta.avatar),
          createdAt: new Date().toISOString(),
          // 3509s: who brought the group here, and whether a contact did.
          arrival: groupArrival(msg.senderDeviceId, !isUnknownSender(msg.senderDeviceId, me.deviceId)),
        });
      }
      if (verdict.kind !== 'reject' && Array.isArray(msg.members) && mirrorEmpty) {
        upsertGroupMirror({
          groupId: msg.groupId, members: msg.members, verdict, me: { deviceId: me.deviceId, displayName: ownShareableNameAs(me.deviceId) },
          isSenderEntry: (id) => id === msg.senderDeviceId || isSenderProvenByActorProof(id, msg.senderDeviceId), // 2950e
        });
        // 5192: the group is new here — ask the members for what it already holds.
        askGroupCatchUp(msg.groupId);
      } else if (verdict.kind === 'accept' && verdict.heals && Array.isArray(msg.members)) {
        // Der weitergereichte Nachweis heilt auch hier — beglaubigt und neuer
        // als das, was zuletzt hier angenommen wurde.
        healGroupMirror({ groupId: msg.groupId, members: msg.members, verdict, me: { deviceId: me.deviceId, displayName: ownShareableNameAs(me.deviceId) } });
      }
      // 3382ap: every group packet carries the owner's areas state — a member
      // who missed it (added later, offline through the switch) gets it with
      // the owner's next message, without anybody flipping a switch.
      applyGroupAreasFromWire(msg.groupId, msg.groupMeta?.areas, msg.senderDeviceId);
      // 3911: whoever writes in the group holds it — my invitation to him has
      // done its job and must not stand „in Zustellung" over the group.
      if (msg.senderDeviceId) settleGroupInviteHeardFrom(msg.groupId, msg.senderDeviceId);

      // 63a-Fallback: Name aus eingehender Nachricht nachführen, falls der
      // Kontakt seinen Namen geändert hat und (noch) kein profile_share ankam.
      // Forgejo #98: NICHT, wenn der mitgereiste „Name" selbst die rohe
      // Geräte-ID ist — bei namenloser Konto-Erstellung fällt
      // `identity.displayName` genau darauf zurück (identity.ts) und reist mit.
      // Sonst schriebe der Empfang die Kennung als Anzeigenamen in seinen
      // Kontakt-Schnappschuss und würde sie überall zeigen (711 für
      // profile_share, hier derselbe Fall über die Gruppen-Leitung).
      if (msg.senderDeviceId && msg.senderName && !isDeviceId(msg.senderName)) {
        updateContactDisplayName(msg.senderDeviceId, msg.senderName);
      }

      const groupRoomId = msg.groupId;
      const msgId = msg.senderMsgId ?? `g2p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      // Forgejo #98: Absender IMMER als Name, nie als rohe Kennung — lokal
      // bekannter Name → mitgereister Name → Gruppen-Mitglieder-Profil → AL-ID →
      // „Unbekannt" (resolveGroupSenderName). Der Wert landet in der Blase, in
      // der Chat-Vorschau, im flüchtigen Hinweis und in der Meldung.
      const senderLabel = resolveGroupSenderName({
        groupId: msg.groupId,
        senderDeviceId: msg.senderDeviceId,
        wireName: msg.senderName,
        myDeviceId: me.deviceId,
      });
      // Erst entdoppeln, dann die Bytes ablegen (s. 1:1-Empfang): der
      // Nachsende-Flush der Gruppen-Queue schickt dieselbe msgId erneut, und
      // eine frische Id vor der Prüfung ließe jedes Mal Bytes ohne Nachricht
      // zurück. Ohne `senderMsgId` gibt es nichts zu entdoppeln — die Id oben
      // ist dann frisch gewürfelt und kann gar nicht schon dastehen.
      const alreadyInGroup = msg.senderMsgId
        ? loadHistory(groupRoomId).find((m) => m.id === msg.senderMsgId)
        : undefined;
      if (alreadyInGroup) {
        // 1830c wie im 1:1-Empfang: ein Eintrag ohne Bytes wird aus der zweiten
        // Zustellung gefüllt. In der Gruppe schreibt jeder Mitglied „them" —
        // gefüllt wird darum nur ein Eintrag desselben Absender-Geräts.
        if (
          alreadyInGroup.sender === 'them' && !!msg.senderDeviceId &&
          alreadyInGroup.senderDeviceId === msg.senderDeviceId &&
          (msg.fileData || msg.fileBlob)
        ) {
          await fillMissingChatMedia(alreadyInGroup, {
            type: msg.type ?? 'text', fileData: msg.fileData, fileBlob: msg.fileBlob, fileMime: msg.fileMime,
          }, 'direct');
        }
        return receiptFromHistory(groupRoomId, alreadyInGroup.id); // 1844/2013: die Kennung liegt hier
      }
      // 7137: deleted on an own device — see the 1:1 receive.
      const deleted = msg.senderMsgId ? receiptFromDeletion(groupRoomId, msgId, msg.senderDeviceId) : null;
      if (deleted) return deleted;
      // 3495: written by me on another of my devices (an app from before
      // `buildGroupContentRecipients` still sends there when my member entry is
      // this device). Filed as mine — no unread mark, no toast, no notice: my
      // own message is no news to me (Aras, 3495a).
      const fromOwnDevice = !!msg.senderDeviceId && msg.senderDeviceId !== me.deviceId && isOwnContactPeer(msg.senderDeviceId);
      // The time it shows: the sender's send time, clamped as in the 1:1
      // receive — never after this device's now, never before the circle's
      // previous message (`message-time.ts`); without one, the arrival.
      const externalized: StoredMessage = await externalizeMedia({
        id: msgId,
        text: msg.text,
        sender: fromOwnDevice ? 'me' : 'them',
        timestamp: msg.timestamp,
        status: fromOwnDevice ? 'sent' : 'delivered',
        type: (msg.type as StoredMessage['type']) ?? 'text',
        fileData: msg.fileData,
        // 879: Eine große Datei kommt roh als Blob an (gestückelt empfangen).
        // `externalizeMedia` legt sie so im Medien-Speicher ab — nie als
        // DataURL-Zeichenkette, die bei rund 512 MB am Ende wäre.
        fileBlob: msg.fileBlob,
        fileName: msg.fileName,
        fileMime: msg.fileMime,
        senderLabel,
        senderDeviceId: msg.senderDeviceId,
        // 3382y: a reply's quote, its author named as this circle names them.
        replyTo: msg.reply ? replyFromWire(
          msg.reply, loadHistory(groupRoomId), senderLabel,
          (id) => id === me.deviceId,
          (id) => resolveGroupSenderName({ groupId: msg.groupId, senderDeviceId: id, myDeviceId: me.deviceId }),
        ) : undefined,
      }, 'direct');
      // Read the floor only now: a second message that arrived while the media
      // was stored is already in the history, so the times do not run backwards.
      // 3522bz: placed by the sender's send time within one sender's burst (see the 1:1 path).
      const shownAt = placeReceived(loadHistory(groupRoomId), msg.sentAt, Date.now(), { sender: 'them', senderDeviceId: msg.senderDeviceId }).at;
      const stored: StoredMessage = {
        ...externalized,
        timestamp: msg.sentAt !== undefined ? clockStamp(shownAt) : msg.timestamp,
        at: shownAt,
      };

      const persisted = loadPersistedChats().find((c) => c.id === groupRoomId);
      if (!persisted) {
        const metaNow = loadGroupMeta(groupRoomId);
        savePersistedChat({
          id: groupRoomId,
          name: metaNow?.name ?? acceptGroupName(msg.groupMeta?.name) ?? i18n.t('groupCall.fallbackName'),
          avatarUrl: metaNow?.avatar ?? acceptGroupAvatar(msg.groupMeta?.avatar) ?? '',
          isGroup: true,
          lastMessage: messagePreview(msg),
          roomId: groupRoomId,
          time: clockStamp(),
          sortKey: Date.now(),
          unreadCount: 0,
        });
      }

      const isOpen =
        currentScreenRef.current === 'chatConversation' &&
        activeChatDataRef.current?.roomId === groupRoomId &&
        activeChatHandlerRef.current;

      // 2013: wie im 1:1-Empfang — die Quittung hängt am Urteil des Verlaufs.
      let filed: HistoryVerdict;
      if (isOpen) {
        stored.status = 'read';
        // Durabilität wie im 1:1-Empfang: SOFORT synchron in den Verlauf, nicht
        // nur an den React-Handler des offenen Chats. Dessen Persist-Effekt
        // läuft ASYNCHRON — friert/killt Android den WebView vorher, ist die
        // Nachricht für immer weg. Der ChatScreen-Handler und sein Effekt
        // entdoppeln über die id, es entsteht kein Doppel-Eintrag.
        const history = loadHistory(groupRoomId);
        if (!history.some((m) => m.id === msgId)) {
          history.splice(receivedIndex(history, shownAt, stored), 0, stored); // 3522bz
          filed = receiptFromWrite(saveHistory(groupRoomId, history), msgId);
        } else {
          filed = receiptFromHistory(groupRoomId, msgId);
        }
        activeChatHandlerRef.current!(stored);
        // 3495j: read in front of the person — read on the own devices too.
        if (filed.filed === 'yes' && appIsVisible()) noteChatRead(groupRoomId);
      } else {
        const history = loadHistory(groupRoomId);
        // 664: Doppel-Bremse wie im 1:1-Pfad — seit der Gruppen-Nachsende-Queue
        // kann dieselbe msgId theoretisch doppelt ankommen (Flush-Wiederholung
        // nach Abbruch zwischen Senden und Queue-Aufräumen). Der offene Chat
        // entdoppelt im ChatScreen-Handler; hier der geschlossene Pfad.
        if (msg.senderMsgId && history.some((m) => m.id === msg.senderMsgId)) return receiptFromHistory(groupRoomId, msgId); // 1844
        history.splice(receivedIndex(history, shownAt, stored), 0, stored); // 3522bz
        filed = receiptFromWrite(saveHistory(groupRoomId, history), msgId);
        // 2013: nicht gespeichert → keine Quittung und auch kein Ungelesen-Punkt,
        // keine Meldung: das Nachsenden bringt sie wieder und meldet sie dann.
        if (filed.filed !== 'yes') return filed;
        if (fromOwnDevice) {
          if (!isOlderInHistory(groupRoomId, msgId)) updateChatLastMessage(groupRoomId, `${senderLabel}: ${messagePreview(msg)}`, stored.at);
          setChatListVersion((v) => v + 1);
          return filed;
        }
        incrementChatUnread(groupRoomId);
        setTotalUnread(getTotalUnread());
        const metaNow = loadGroupMeta(groupRoomId);
        const groupName = metaNow?.name ?? acceptGroupName(msg.groupMeta?.name) ?? i18n.t('groupCall.fallbackName');
        const preview = messagePreview(msg, 60);
        // 550o: Der Gruppen-Toast folgt derselben Inhalt-Staffelung wie der
        // 1:1-Toast und die System-Benachrichtigung (effectiveChatPreviewLevel):
        // none = generisch, sender = Gruppe + Absender (kein Inhalt),
        // full = Gruppe + Absender + Vorschau. Vorher immer voll.
        // 3301 (H5b/H5c): a hidden identity's group is not in the Kreis — its
        // notice says no name, no preview, no group, and leads nowhere.
        const hiddenGroup = isHiddenConversation({ id: groupRoomId, identityId: loadPersistedChats().find((c) => c.id === groupRoomId)?.identityId });
        const groupPreviewLevel = hiddenGroup ? 'none' : effectiveChatPreviewLevel();
        // 873g: Gruppen-Toast folgt jetzt decideNotif (Master + Kategorie + Stumm),
        // vorher ungegated (873 G1). Datei → 'files'-Schalter, sonst 'messages'.
        const groupIsFile = msg.type === 'file';
        // 3522co: the shell's slot = the kind the sender woke with (see the 1:1 path).
        const groupWokeAs = msg.type === 'file' || msg.type === 'image' || msg.type === 'audio' ? 'file' : 'message';
        const groupDecision = decideNotif(groupIsFile ? 'files' : 'messages', { chatId: groupRoomId });
        const groupToastText = groupPreviewLevel === 'full'
          ? `${groupName} · ${senderLabel}: ${preview}`
          : groupPreviewLevel === 'sender'
          ? `${groupName} · ${senderLabel}`
          : (groupWokeAs === 'file' ? i18n.t('settings.notifContentGenericFileTitle') : i18n.t('settings.notifContentGenericTitle'));
        // 955: Wie beim 1:1-Empfang — eine schon auf dem Handy angetippte
        // Meldung wird nicht ein zweites Mal angesagt, sondern eingelöst.
        const openThisGroup = () => {
          openChatRef.current?.(groupRoomId, {
            id: groupRoomId,
            name: groupName,
            avatarUrl: metaNow?.avatar ?? acceptGroupAvatar(msg.groupMeta?.avatar) ?? '',
            isGroup: true,
            roomId: groupRoomId,
          });
        };
        // 1336: Der Kreis zählt mit. Ein Gruppen-Tap setzt den Nutzer seit 11.4
        // dort ab (Gruppen stehen nicht mehr unter Menschen) — ohne den Kreis in
        // dieser Liste bliebe die Vormerkung liegen und die Gruppe ginge nicht
        // auf, obwohl der Nutzer genau dafür getippt hat.
        const groupCanOpenNow =
          !hiddenGroup && !!groupDecision.show &&
          (currentScreenRef.current === 'menschen' ||
            currentScreenRef.current === 'dashboard' ||
            currentScreenRef.current === 'kreis');
        const groupTapAlreadySeen = groupCanOpenNow && claimNotificationTapFor(groupRoomId);
        if (groupTapAlreadySeen) {
          openThisGroup();
        } else {
          // 448bd: Tippen auf den Gruppen-Toast öffnet die Gruppe.
          if (groupDecision.show) setToast({
            text: groupToastText,
            type: 'info',
            ...(hiddenGroup ? {} : { onClick: openThisGroup }),
          });
          // Forgejo #98: Der Gruppen-Empfang hatte NUR den flüchtigen Hinweis —
          // keine Meldung der Hülle und keine System-Benachrichtigung, anders als
          // der 1:1-Empfang darüber. Wer den Hinweis verpasste (App im
          // Hintergrund, anderer Bildschirm), erfuhr nichts. Gleiche Staffelung
          // wie oben: Titel = Gruppe, Text = Absender (+ Vorschau bei „full"),
          // bei „none" bleibt es generisch. Alles REIN LOKAL aufgelöst, nie über
          // Push.
          // 3522ct: by the notice's slot (see the 1:1 path).
          const groupGenericTitle = groupWokeAs === 'file'
            ? i18n.t('settings.notifContentGenericFileTitle')
            : i18n.t('settings.notifContentGenericTitle');
          const groupGenericBody = groupWokeAs === 'file'
            ? i18n.t('settings.notifContentGenericFileBody')
            : i18n.t('settings.notifContentGenericBody');
          const groupNotifTitle = groupPreviewLevel !== 'none' ? groupName : groupGenericTitle;
          const groupNotifBody = groupPreviewLevel === 'full'
            ? `${senderLabel}: ${preview}`
            : groupPreviewLevel === 'sender'
            ? senderLabel
            : groupGenericBody;
          // 955: Beides nur, wenn die App nicht vorne ist — bei offener App genügt
          // der Hinweis in der App (sonst zweimal dieselbe Ansage). Die
          // Anreicherung fragt nach der Sichtbarkeit (so entscheidet die Hülle
          // selbst), die Browser-Meldung zusätzlich nach dem Fokus.
          // 1336: wie im 1:1-Zweig — das Ziel hängt NICHT an der Vorschau-Stufe.
          // Titel/Text bleiben bei „none" generisch (groupNotifTitle/-Body sind
          // dann schon die generischen), das Sprung-Ziel wird trotzdem
          // nachgereicht, sonst führte der Tap nie in die Gruppe.
          // 3495c: a muted group — the coarse notice the shell posted goes.
          if (!groupDecision.show && !appIsVisible()) nativeWithdrawWakeup(groupWokeAs);
          if (groupDecision.show && !appIsVisible()) {
            nativeEnrichWakeup(
              groupWokeAs,
              groupNotifTitle,
              groupNotifBody,
              hiddenGroup ? undefined : encodeNotificationTarget(targetForChat(groupRoomId)),
            );
          }
          if (groupDecision.show && !appIsInForeground()) {
            postAppNotification(groupNotifTitle, {
              body: groupNotifBody,
              icon: '/favicon.ico',
              tag: hiddenGroup ? 'aregoland-msg' : `aregoland-msg-${groupRoomId}`,
              silent: !groupDecision.sound,
            }, hiddenGroup ? null : targetForChat(groupRoomId));
          }
          if (groupDecision.vibrate && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate([200]);
          }
        }
      }

      if (filed.filed !== 'yes') return filed; // 2013: offener Chat, nicht gespeichert
      if (!appIsVisible()) logDiag('push', 'filed while hidden', 'kind=group-message'); // 4892ac
      // Vorschau + Sortierung nachziehen (für offenen wie geschlossenen Chat).
      // Läuft NACH incrementChatUnread im geschlossenen Zweig — früher nullte
      // updateChatLastMessage dabei den gerade hochgezählten Ungelesen-Zähler
      // wieder, darum blieb ein geschlossener Gruppen-Chat ohne Ungelesen-Punkt.
      // updateChatLastMessage fasst den Zähler nun nicht mehr an (s. chats.ts),
      // die Reihenfolge ist damit unkritisch.
      if (!isOlderInHistory(groupRoomId, msgId)) updateChatLastMessage(groupRoomId, `${senderLabel}: ${messagePreview(msg)}`, stored.at); // 7097
      setChatListVersion((v) => v + 1);
      // 1844/2013: das Urteil des Verlaufs aus dem Zweig oben, nicht die Annahme,
      // der Schreibaufruf habe geklappt.
      return filed;
    });

    // 1188: Gruppen-Lifecycle-Event empfangen — Mitglieder-Liste und Meta-Daten
    // werden im lokalen Spiegel nachgezogen. Idempotent.
    //
    // 322a — Berechtigungs-Durchsetzung: Steuer-Ereignisse (Mitglied
    // hinzufügen/entfernen, umbenennen) wurden bisher ungeprüft angenommen.
    // Zwei Lecks werden hier geschlossen:
    //   1. Absender-Spoofing: `senderDeviceId` ist ein Selbst-Anspruch im
    //      Body. Wir binden ihn an den verifizierten Peer der Transport-Pair-Room
    //      (E2E-Session). Wer das Ereignis über seine eigene Pair-Room schickt,
    //      kann sich nicht als jemand anderes (z. B. der Gründer) ausgeben.
    //   2. Fehlende Rollen-Prüfung: nur Owner/Admin dürfen steuern. Ein einfaches
    //      Mitglied kann andere nicht entfernen oder die Gruppe umbenennen.
    //      Selbst-Austritt (`left`) bleibt jedem erlaubt, aber nur für sich selbst.
    manager.onGroupEvent(async (connRoomId, evt) => {
      // 1758m: JEDER Ausgang sagt, was mit dem Ereignis geschah (1844) — daran
      // hängt die Quittung, die beim Absender den Eintrag räumt. Im Zweifel
      // `not-yet`: das Ereignis soll dann wiederkommen (**P16**). `never` nur,
      // wo dasselbe Paket hier sicher wieder genauso ausginge.
      const me = ownIdentityForRoom(connRoomId);
      if (!me) return notYetFiled(NO_IDENTITY_WHY);

      // (1) Absender an die Transport-Identität binden.
      const transportPeer = getPeerIdFromRoomId(connRoomId, me.deviceId);
      if (!transportPeer || transportPeer !== evt.senderDeviceId) return neverFiled(TIMELINE_SENDER_NOT_LINE_WHY);

      // 1599: Habe ich diese Gruppe entfernt, kommt sie über den Draht nur mit
      // einer EINLADUNG zurück. Alles andere (`meta_updated`, `member_added`,
      // `left`, `member_removed`) legte hier sonst Meta, Spiegel und Karte neu
      // an — und `syncUpsert` räumte im selben Zug die Lösch-Notiz weg, sodass
      // die Gruppe von diesem Gerät aus auch noch an meine übrigen zurückfloss.
      // Aufgehoben wird die Notiz erst unten, NACH den Rechte- und
      // Stufen-Schranken der Einladung (**S17**).
      if (groupRemovedByMe(evt.groupId) && evt.action !== 'group_announce') return neverFiled(TIMELINE_GROUP_REMOVED_WHY);

      // (2) Rolle des Absenders im eigenen Spiegel nachschlagen — KONTO-gebunden
      // (1039g): der Eintrag trägt die kanonische Kennung der Person, gehandelt
      // wird aber von irgendeinem ihrer Geräte. Rein geräte-exakt verglichen
      // verlöre ein Eigentümer seine Rechte, sobald er am Zweitgerät sitzt.
      //
      // 1477: BEWIESEN, nicht behauptet (`isSenderAccountProven`). Die Lockerung
      // von 1039g lehnte bis hierher auf dem Personen-Index, und dessen
      // Kontakt-Listen sind Absender-Text: Ben konnte ANNAS Gerät in seine eigene
      // Liste schreiben und damit ihre Rolle erben (gemessen, 1414bn). Zugleich
      // erreichte die ECHTE Liste einer Absenderin, die man nur aus der Gruppe
      // kennt, den Empfänger nie — dieselbe Zeile ließ also das Falsche durch und
      // hielt das Richtige auf. Beides beantwortet jetzt der Beleg am Paket.
      const members = loadGroupMembers(evt.groupId);
      const senderRole = members.find(
        (m) => m.deviceId === evt.senderDeviceId || isSenderAccountProven(m.deviceId, evt.senderDeviceId),
      )?.role;
      // 1380: NUR `owner`. `admin` ist weg — und das ist eine WEGNAHME, kein
      // Entfernen eines toten Zweigs: der Familien-Rückbau hatte die Rolle
      // legitim an Verwalter migrierter Familien-Gruppen vergeben, die dort
      // damit echte Rechte verloren haben. LAUFEND vergeben ließ sie sich aber
      // nirgends (es gibt keinen Rollen-Setzer, die Oberfläche
      // kennt keine Ernennung), und NEU erreichbar war sie nur über die Lücke
      // daneben: ein `member_added` durfte die Rolle aus dem Draht setzen.
      // Begründung vollständig bei `GroupMemberRole` (menschen-group-members).
      const senderPrivileged = senderRole === 'owner';

      // 1730: Wartet eine Einladung in diese Gruppe noch auf den Verwalter und
      // die Gründerin nimmt mich wieder heraus, ist die Einladung hinfällig — ein
      // späteres Ja legte mir sonst eine Gruppe an, in der mir niemand mehr
      // schreibt. Wer entfernen darf, steht in der gehaltenen Einladung (die
      // Eigentümer-Rolle), nicht im Paket.
      if (evt.action === 'member_removed' && members.length === 0 && evt.memberDeviceId
        && (evt.memberDeviceId === me.deviceId || isSenderAccountProven(evt.memberDeviceId, me.deviceId))) {
        const held = heldGroupInvitation(evt.groupId);
        if (held?.members.some((m) => m.role === 'owner'
          && (m.deviceId === evt.senderDeviceId || isSenderProvenByActorProof(m.deviceId, evt.senderDeviceId)))) {
          // 1705s: über den Trichter. Hier entsteht keine Gruppe — die
          // Einladung wird zurückgezogen —, also fällt die Absage über die
          // Ankündigung mit. Genau diese Tür hat der Tester gefunden (1705q):
          // wer ankündigen durfte, kann danach mit einem gewöhnlichen
          // `member_removed` wieder herausnehmen, und die Zeile fiel still auf
          // einen Satz zurück, der auf etwas zeigt, das es nicht mehr gibt.
          retireHeldGroupInvitation(evt.groupId, null);
        }
        return FILED;
      }

      if (evt.action === 'group_announce') {
        // 541a: Einladung in eine brandneue Gruppe. Vollständigen lokalen Spiegel
        // anlegen (Meta + Mitglieder + Chat-Eintrag) — genau wie der group_msg-
        // Bootstrap, aber ohne Inhalts-Nachricht. An die Transport-Identität ist
        // der Absender oben bereits gebunden; WAS ihn hier berechtigt, hängt an
        // der Sorte der Kennung (siehe direkt darunter).
        const announced = Array.isArray(evt.members) ? evt.members : [];
        // 1380: Bei einer GEBUNDENEN Kennung (`group-g…`) entscheidet der
        // Gründer-Nachweis gegen den Anker IN der Kennung — fail-closed, ohne
        // gültigen Nachweis entsteht hier nichts. Bei der alten Sorte liefert
        // das Urteil `unbound` und alles bleibt wie zuvor.
        const verdict = await evaluateGroupFounderBinding({
          groupId: evt.groupId,
          members: announced,
          proof: evt.groupMeta?.founderProof,
          localProofAt: loadGroupMeta(evt.groupId)?.founderProofAt ?? 0,
          knownHandover: loadGroupMeta(evt.groupId)?.founderProof?.owner_handover,
        });
        // 3911: I already hold this circle and stand in it — the invitation
        // got me in long ago. Where it is refused below, it is refused for
        // good, not „not yet": without a receipt it waited at the sender's
        // forever („In Zustellung", then „Nicht zugestellt" with „Erneut
        // senden" over a group the person sits in). Only the clock case stays
        // „not yet" — there the same bytes pass once this clock caught up.
        const alreadyIn = members.some((m) => isMyGroupEntry(m.deviceId, me.deviceId))
          && !groupMembershipEnded(evt.groupId, me.deviceId);
        if (verdict.kind === 'reject') {
          // 2038 (Support #130): Bis hierher endete die Einladung GENAU HIER und
          // ohne jede Spur — sie sah nichts, er sah „unterwegs". Das Urteil
          // bleibt unverändert (nichts entsteht, keine Quittung); was dazukommt,
          // ist der GRUND auf ihrem eigenen Schirm (**P14**).
          //
          // NUR DER UHREN-FALL, und er wird eigens gefragt: `reject` heißt
          // „irgendein Glied hält nicht", und daraus einen Satz über eine Uhr zu
          // machen wäre geraten (**A17**). `founderProofOnlyStampAhead` antwortet
          // genau dann ja, wenn jedes andere Glied hält.
          //
          // NUR VON JEMANDEM MIT EINER ZEILE (**S13**, Card 0.1.68). Ein
          // Fremder bekommt hier keinen Platz auf ihrem Schirm; für ihn geht
          // der Grund allein in ihre eigene Diagnose. Der Absender ist an
          // dieser Stelle längst an seine Leitung gebunden (Schritt 1 oben) —
          // die Kennung, die gemerkt wird, ist also die des Geräts, das wirklich
          // gesendet hat, und nicht die aus dem Paket.
          const stampAhead = await founderProofOnlyStampAhead(evt.groupMeta?.founderProof, evt.groupId);
          if (alreadyIn && !stampAhead) return neverFiled(TIMELINE_ANNOUNCE_ALREADY_IN_WHY);
          if (stampAhead) {
            if (hasLocalRowFor(evt.senderDeviceId)) noteUncheckableInvitation(evt.senderDeviceId);
            else logDiag('delivery', 'Kreis-Einladung nicht pruefbar', `uhr · von=${shortId(evt.senderDeviceId)}`);
          }
          return notYetFiled(TIMELINE_NOT_ALLOWED_WHY);
        }
        // 1414 (Umzug): Die Einladung kann sagen, dass diese Gruppe VORHER eine
        // andere Kennung hatte. Dann ist sie kein neuer Kreis, sondern derselbe
        // unter neuem Namen — mein eigener Bestand (Verlauf, Momente, Pinnwand,
        // Kosten) zieht mit, statt neben einer toten Karte liegen zu bleiben.
        //
        // WER das darf, steht NICHT im Paket, sondern in meinem eigenen Spiegel
        // (S17): nur wer bei MIR die Gründerin der ALTEN Gruppe ist, kann sie
        // umziehen — dieselbe Rechte-Basis, aus der er sie auch umbenennen oder
        // jemanden entfernen dürfte. Ein einfaches Mitglied, das eine eigene
        // gebundene Gruppe gründet und `movedFrom` daraufsetzt, kommt hier nicht
        // durch: es steht in meinem Spiegel der alten Gruppe nicht als `owner`.
        // Dazu drei Form-Schranken, jede fail-closed: der Nachweis für die NEUE
        // Kennung muss aufgehen (`accept` — sonst wäre der Umzug selbst
        // ungeprüft), die alte Kennung muss eine ALTE sein (eine gebundene zieht
        // nicht um, sie ist schon am Ziel), und sie muss eine andere sein.
        const movedFrom = typeof evt.movedFrom === 'string' ? evt.movedFrom : '';
        // WER DARF DIESE GRUPPE UMZIEHEN? Die ganze Frage steht in EINER
        // Funktion (`mayAnnounceGroupMove`), und sie lautet vollständig:
        // „Darf DIESER Absender MIR sagen, dass Gruppe X nach Gruppe Y
        // umgezogen ist?" Hier standen vorher zwei benachbarte Fragen, die
        // beide richtig beantwortet waren und beide nicht diese — zuletzt eine,
        // die vom Absender gar nicht sprach und darum das Umbiegen einer echten
        // Ankündigung auf eine FREMDE alte Gruppe zuließ (1414ay, **S17**).
        //
        // Der Konto-Schlüssel kommt aus dem GEPRÜFTEN Nachweis, nicht aus dem
        // Paket: nur so ist es das Konto, dessen Anker in der neuen Kennung
        // steckt.
        const umzugsRecht = !!movedFrom && verdict.kind === 'accept' && await mayAnnounceGroupMove({
          movedFrom,
          newGroupId: evt.groupId,
          senderDeviceId: evt.senderDeviceId,
          ownerDeviceIds: loadGroupMembers(movedFrom).filter((m) => m.role === 'owner').map((m) => m.deviceId),
          proof: evt.movedFromProof,
          founderAccountKeyJwk: verdict.kind === 'accept' ? verdict.proof.founder_account_key_jwk : undefined,
        });
        const isMove = !!movedFrom
          && verdict.kind === 'accept'
          && movedFrom !== evt.groupId
          && isGroupRoomId(movedFrom)
          && !isBoundGroupId(movedFrom)
          && umzugsRecht;
        // 1705 (Card 0.1.80): DIE ABSAGE SAGT JETZT ETWAS. Bis hierher war ein
        // abgelehnter Umzug vollkommen stumm — und unter Stufe 12 ist das die
        // härtere Gestalt: die Ankündigung zählt dann als brandneue Gruppe, die
        // Aufnahme-Frage aus 11.45 wird gestellt, und die Einladung liegt beim
        // Verwalter, als träte das Kind einer Gruppe bei, in der es seit Monaten
        // ist. Das Kind sah gar nichts, seine Gruppe stand einfach da: ein „geht
        // nicht" ohne jeden Grund (**P14**).
        //
        // GEMERKT WIRD NUR, WO BEIDES GILT, und beide Hälften tragen etwas:
        //
        //  * **Die Form-Schranken gehen auf und nur `mayAnnounceGroupMove` sagt
        //    nein.** Ein `reject`-Urteil kommt gar nicht bis hierher (der Zweig
        //    steigt vorher aus), und eine gebundene oder gleiche `movedFrom` ist
        //    kein Umzug, über den etwas zu sagen wäre. Übrig bleibt genau der
        //    gemessene Fall: das Zweitgerät der Gründerin ohne Bewilligung.
        //  * **Diese Gruppe liegt WIRKLICH in meinem eigenen Spiegel.** Ohne das
        //    hätte die Zeile keinen eigenen Namen zu tragen und müsste ihn vom
        //    Draht nehmen (**S17**) — genau der Unterschied zur abgelehnten
        //    Einladung in 0.1.68, wo der Gruppen-Name bewusst NICHT dasteht.
        //
        // Gemerkt werden ausschließlich zwei Kennungen, nichts aus dem Paket:
        // kein Name, kein Absender, kein Grund. Was die Zeile sagt, entscheidet
        // sich beim Hinsehen an dem, was dieses Gerät hält.
        if (!isMove && !!movedFrom
          && verdict.kind === 'accept'
          && movedFrom !== evt.groupId
          && isGroupRoomId(movedFrom)
          && !isBoundGroupId(movedFrom)
          && loadGroupMeta(movedFrom) !== null) {
          noteRefusedGroupMove(movedFrom, evt.groupId);
        }
        // 1477: konto-gebunden, nicht geräte-genau. Bei einer Gruppe der ALTEN
        // Sorte ist diese Zeile die einzige Rechte-Basis (es gibt keinen
        // Gründer-Nachweis), und mein Spiegel ist beim Bootstrap leer — rein
        // geräte-genau verglichen bekam eine Neue, die vom ZWEITGERÄT der
        // Gründerin eingeladen wurde, darum gar nichts (gemessen in 1477a).
        //
        // ⚠️ UND DARUM `isSenderProvenByActorProof` UND NICHT `…AccountProven`.
        // Diese Zeile ist die einzige im Gruppen-Empfang, die von geräte-exakt
        // AUFGEMACHT wird — bei allen anderen wird zugemacht. Sie darf deshalb an
        // nichts lehnen, was der Personen-Index liefert, auch nicht an seinem
        // engeren Modus: ein Index VEREINIGT, was über fremde Leitungen
        // hereinkam. Gemessen (1477x): über `isSenderAccountProven` trug sich
        // eine Fremde bei einem Dritten wieder als Gründerin ein — der
        // Phantom-Bootstrap aus 1414ay, den 1414bn geschnitten hatte. Der Weg
        // dorthin lief damals über den Konto-Schlüssel-Hebel 693.
        //
        // WELCHE Hebel gerade offen sind, ist dabei ausdrücklich NICHT der Grund.
        // 693 ist seit 1500 aus dem engeren Modus heraus — und die Zeile bleibt
        // trotzdem falsch dort aufgehoben, weil der Grund zwei Zeilen weiter oben
        // steht und an keinem Datum hängt: ein Index VEREINIGT. Wer hier lockert,
        // sobald der zuletzt bekannte Hebel geschlossen ist, wartet nur auf den
        // nächsten. (Bis 1477bh stand hier stattdessen, 693 SEI behauptbar —
        // richtig zum Zeitpunkt, überholt einen Tag später, und genau die Sorte
        // Satz, die eine geschlossene Lücke wieder aufmacht.)
        //
        // Die Zugehörigkeit kommt hier ausschließlich aus dem beigelegten Beleg,
        // den der Empfangs-Weg vor dieser Zeile geprüft hat
        // (`group-actor-proof.ts`) — nicht aus der Liste im Paket und nicht aus
        // dem Index. Wer sie zurückdreht, macht 1414ay wieder auf; der
        // Quelltext-Riegel in `tests/group-actor-proof.smoke.mjs` (Abschnitt 5)
        // wird dabei rot.
        const senderIsOwner = announced.some(
          (m) => m.role === 'owner'
            && (m.deviceId === evt.senderDeviceId || isSenderProvenByActorProof(m.deviceId, evt.senderDeviceId)),
        );
        // Unbekannte Gruppe der ALTEN Sorte: der Owner-Nachweis kann nur aus der
        // mitgeschickten Liste kommen (Vertrauen beim ersten Kontakt — die
        // bewusst getragene Grenze aus 1380). Bekannte Gruppe: der LOKALE
        // Spiegel ist die stärkere Rechte-Basis — er blockt einen längst
        // Entfernten trotz Owner-Selbst-Auskunft. Bei der neuen Sorte hat der
        // geprüfte Nachweis beides ersetzt: er trägt die Erlaubnis selbst.
        if (verdict.kind !== 'accept' && !senderIsOwner && !(members.length > 0 && senderPrivileged)) {
          return alreadyIn ? neverFiled(TIMELINE_ANNOUNCE_ALREADY_IN_WHY) : notYetFiled(TIMELINE_NOT_ALLOWED_WHY);
        }
        // 1730: AUFGENOMMEN wird ein Konto in jedem Alter — unter 12 mit
        // Verwalter erst nach dessen Ja (`mayJoinGroup`). Bei einer Gruppe
        // vermittelt kein Server (S2) — belastbar ist allein, was das eigene
        // Gerät für sich selbst entscheidet, und das ist die EIGENE Stufe vom
        // Anker. Fehlt das Ja, entsteht hier nichts: kein Spiegel, kein
        // Chat-Eintrag, kein Hinweis — die Einladung wartet auf diesem Gerät
        // und der Verwalter wird gefragt. Eine schon bekannte Gruppe läuft
        // weiter (Re-Add-Heilung, Mitglieder-Nachzug) — gestuft ist das
        // Entstehen einer Gruppe, nicht ihr Weiterleben.
        //
        // Ein UMZUG zählt hier als bekannt (1414). Er ist kein Beitritt: die
        // Gruppe ist schon da, sie heißt nur anders — und dass sie da ist, weiß
        // dieses Gerät aus seinem EIGENEN Spiegel (`isMove` verlangt, dass der
        // Absender dort die Gründerin der alten Gruppe ist). Ohne diese Zeile
        // bliebe ein Mitglied unter Stufe 12, das eine Bestandsgruppe aus der
        // Zeit vor 1358 hält, beim Umzug in der ALTEN Gruppe zurück, während die
        // Gründerin in der neuen schreibt — genau der gespaltene Zustand, den
        // das Deckblatt ausschließt (**P5**).
        // 2950e: a group I was TAKEN OUT of (0.1.78) still stands here, but
        // being taken back in is a new join — below 12 the guardian decides it
        // again, his earlier yes ended with the membership.
        const rejoining = !isMove && groupMembershipEnded(evt.groupId, me.deviceId);
        const groupKnown = !rejoining && (members.length > 0 || loadGroupMeta(evt.groupId) !== null || isMove);
        // 3329ar: invited by my own guardian → his invitation is his yes, the
        // group comes into being now (`admitIfInvitedByGuardian`).
        if (!groupKnown && !admitIfInvitedByGuardian(evt.groupId, evt.senderDeviceId, transportPeer)) {
          // 1950: JEDES Urteil, das nicht `self` ist, wird hier GEPARKT — nicht
          // nur `guardian`. Bis dahin stand an dieser Stelle ein `return`, und
          // für `none` war die Einladung damit weg: kein Spiegel, nichts
          // gehalten, niemand gefragt, keine Spur auf keiner Seite. Genau das
          // hat Aras gemeldet (er lud zwei Menschen ein, sie sahen nichts, und
          // bestätigen musste er auch nichts) und genau das ist an dieser
          // Stelle gemessen worden, für alle drei Gestalten von `none`.
          //
          // Am URTEIL ändert das Parken nichts: `mayJoinGroup` antwortet wie
          // zuvor, und unten wird weiterhin nichts geschrieben. Es ändert, dass
          // die Einladung irgendwo steht und sagt, wer am Zug ist (**P16**,
          // **P17**) — `parkGroupInvitation` entscheidet, ob ein Verwalter
          // gefragt werden kann, und `drainHeldGroupInvitations` nimmt sie
          // wieder auf, sobald es einen gibt oder das Konto selbst darf.
          parkGroupInvitation({
            groupId: evt.groupId,
            name: acceptGroupName(evt.groupMeta?.name) ?? '',
            avatar: acceptGroupAvatar(evt.groupMeta?.avatar),
            members: announced,
            founderProof: evt.groupMeta?.founderProof,
            areas: evt.groupMeta?.areas, // 3382ap
            senderDeviceId: evt.senderDeviceId,
            fromInvitation: true,
            heldAt: Date.now(),
          }, { me: me.deviceId, inviterName: evt.senderName ?? NO_NAME });
          return FILED; // die Einladung liegt hier — gehalten, bis ein Verwalter entscheidet
        }
        // 1599: Ab HIER ist die Einladung durch — Absender gebunden, Nachweis
        // bzw. Eigentümer-Rolle geprüft, Stufe geprüft. Erst jetzt fällt die
        // Lösch-Notiz einer von mir entfernten Gruppe; vorher hübe sie eine
        // bloße Behauptung vom Draht auf, und der nächste Streuner legte die
        // Gruppe wieder an. Für eine Gruppe, die ich nie entfernt habe, ist der
        // Aufruf folgenlos.
        // 2038: Kam von diesem Absender etwas durch, ist sein „nicht prüfbar"
        // hinfällig — die Zeile verschwindet von allein, statt stehenzubleiben,
        // bis jemand sie wegräumt (**P16**).
        dropUncheckableInvitation(evt.senderDeviceId);
        // 0.1.78: being taken back in reaches ME as this invitation, not as
        // `member_added` (`deliverGroupEvent` sends that only to the others).
        // Read before the mirror is touched — the watch drops the mark the
        // moment my entry is back (`initGroupMembershipEndedWatch`).
        const wasEndedBeforeAnnounce = groupMembershipEnded(evt.groupId, me.deviceId);
        readmitGroup(evt.groupId);
        if (evt.groupMeta && !loadGroupMeta(evt.groupId)) {
          saveGroupMeta({
            id: evt.groupId,
            name: acceptGroupName(evt.groupMeta.name) ?? '',
            avatar: acceptGroupAvatar(evt.groupMeta.avatar),
            createdAt: new Date().toISOString(),
            // 1414: Beim Umzug hängt hieran, dass auch meine EIGENEN anderen
            // Geräte nachziehen — sie bekommen die Gruppe über den
            // Geräte-Abgleich und lesen den Auslöser aus diesem Feld. Die
            // Einladung erreicht immer nur EIN Gerät je Mensch.
            ...(isMove ? { movedFrom } : {}),
            // 3509s: who brought the group here, and whether a contact did.
            arrival: groupArrival(evt.senderDeviceId, !isUnknownSender(evt.senderDeviceId, me.deviceId)),
          });
        }
        // NACH den Rechte- und Stufen-Schranken: ein Umzug, der hier gar nicht
        // ankommen darf, darf auch meinen Bestand nicht verschieben — sonst
        // läge er unter einer Kennung, zu der es keine Gruppe gibt. Und NACH
        // dem Anlegen der Meta, damit `followGroupMove` seinen `movedFrom`-Stempel
        // auch dann setzen kann, wenn die Gruppe hier schon bekannt war.
        if (isMove) followGroupMove(movedFrom, evt.groupId);
        if (loadGroupMembers(evt.groupId).length === 0) {
          upsertGroupMirror({
            groupId: evt.groupId, members: announced, verdict, me: { deviceId: me.deviceId, displayName: ownShareableNameAs(me.deviceId) },
            isSenderEntry: (id) => id === evt.senderDeviceId || isSenderProvenByActorProof(id, evt.senderDeviceId), // 2950e
          });
          // 5192: the group is new here — ask the members for what it already holds.
          askGroupCatchUp(evt.groupId);
        } else if (verdict.kind === 'accept' && verdict.heals) {
          // ES HEILT (1380): der beglaubigte Stand der Gründerin ERSETZT den
          // vorhandenen Spiegel. Ohne das bliebe ein einmal gefälschter Stand
          // für immer stehen — die echte Gründerin steht darin gar nicht und
          // käme über den Rollen-Weg (`senderPrivileged`) nie wieder hinein.
          // Der Chat-Verlauf hängt an der Kennung und bleibt unberührt.
          healGroupMirror({ groupId: evt.groupId, members: announced, verdict, me: { deviceId: me.deviceId, displayName: ownShareableNameAs(me.deviceId) } });
        } else if (senderPrivileged) {
          // Re-Add-Heilung: der Empfänger kennt die Gruppe schon — z.B. wurde
          // er entfernt und wieder hinzugefügt, dann fehlt im nicht-leeren
          // Spiegel ausgerechnet sein eigener Eintrag. Die owner-attestierte
          // Mitgliederliste in den Bestand upserten (addGroupMember erhält
          // vorhandene Rollen), nichts entfernen — Entfernungen kommen weiter
          // als `member_removed`. Rechte-Basis ist hier der LOKALE Spiegel
          // (senderPrivileged), nicht die Selbst-Auskunft der Liste.
          for (const m of announced) {
            addGroupMember(evt.groupId, {
              deviceId: m.deviceId,
              displayName: m.displayName,
              avatar: m.avatar,
              // 1380: NIE die Rolle aus dem Draht. Ein bestehender Eintrag
              // behält seine ohnehin (`addGroupMember`); ein NEUER käme sonst
              // als `owner` herein, obwohl ihn niemand dazu gemacht hat.
              role: 'member',
            });
          }
        }
        // 3382ap: the areas the owner has switched on come with the invitation
        // — a member added after they were switched on had „nothing switched
        // on" until the owner flipped a switch again. After the mirror, so the
        // owner check (`mayChangeGroupAreas`) has a list to ask.
        applyGroupAreasFromWire(evt.groupId, evt.groupMeta?.areas, evt.senderDeviceId);
        const metaNow = loadGroupMeta(evt.groupId);
        const groupName = metaNow?.name ?? acceptGroupName(evt.groupMeta?.name) ?? i18n.t('groupCall.fallbackName');
        // 0.1.78: the one toast on being taken back in — the same as in
        // `member_added` below, which an own other device may still get.
        if (wasEndedBeforeAnnounce && !groupMembershipEnded(evt.groupId, me.deviceId)) {
          showAppToast({ text: i18n.t('kreis.membershipBack', { name: groupName }), type: 'info' });
          // 5192: taken back in — what came while I was out is asked for too.
          if (!isMove) askGroupCatchUp(evt.groupId);
        }
        const groupAvatar = metaNow?.avatar ?? acceptGroupAvatar(evt.groupMeta?.avatar) ?? '';
        // Der Karten-Name ist eine ABBILDUNG der Meta, kein eigener Stand — er
        // wird darum IMMER nachgezogen, nicht nur beim Anlegen der Karte. Bei
        // einem vorhandenen Eintrag fasst `savePersistedChat` ohnehin nur Name,
        // Bild und Raum an; Vorschau, Ungelesen und Sortierung bleiben stehen.
        //
        // Ohne diese Zeile trug die LEBENDE Gruppe nach einem Umzug den Zusatz
        // „(umgezogen)" (Befund des Testers, 1414e): das Mitglied bekommt erst
        // die Umbenennung auf die alte Kennung, der Umzug schiebt genau diese
        // Karte auf die neue — und der Zusatz reiste mit, während die Meta
        // daneben den sauberen Namen trug. Es stand dann nur noch eine Gruppe
        // da, und die trug den Hinweis, der sagen sollte „hier nicht mehr".
        const chatWasNew = !loadPersistedChats().find((c) => c.id === evt.groupId);
        savePersistedChat({
          id: evt.groupId,
          name: groupName,
          avatarUrl: groupAvatar,
          isGroup: true,
          lastMessage: '',
          roomId: evt.groupId,
          time: clockStamp(),
          sortKey: Date.now(),
          unreadCount: 0,
        });
        if (chatWasNew) {
          // 448bd: Tippen auf den Einladungs-Toast öffnet die Gruppe.
          // 873g: gegen Master + 'messages'-Schalter gaten (vorher ungegated, G1).
          // Feuert ohnehin nur beim ERSTEN Bekanntwerden der Gruppe (kein Re-Spam).
          // Forgejo #98: auch hier der NAME statt der rohen Kennung — derselbe
          // Auflöser wie beim Gruppen-Empfang (Mitglieder-Liste steht oben
          // schon), niemals `senderDeviceId` als Anzeige-Notlösung.
          const inviterName = resolveGroupSenderName({
            groupId: evt.groupId,
            senderDeviceId: evt.senderDeviceId,
            wireName: evt.senderName,
            myDeviceId: ownIdentityForRoom(connRoomId)?.deviceId ?? null,
          });
          if (decideNotif('messages', { chatId: evt.groupId }).show) setToast({
            text: i18n.t('kreis.addedToGroup', { who: inviterName, group: groupName }),
            type: 'info',
            onClick: () => {
              openChatRef.current?.(evt.groupId, {
                id: evt.groupId,
                name: groupName,
                avatarUrl: groupAvatar,
                isGroup: true,
                roomId: evt.groupId,
              });
            },
          });
        }
        setChatListVersion((v) => v + 1);
        return FILED;
      }

      if (evt.action === 'member_added' && evt.member) {
        // Nur Owner/Admin dürfen Mitglieder aufnehmen. Unbekannte Gruppe (leerer
        // Spiegel) = Bootstrap-Fall, der über die Gruppen-Nachricht läuft; das
        // Self-Add-Ereignis an ein frisch hinzugefügtes Mitglied wird hier ohne
        // bekannten Owner verworfen und kommt mit dem nächsten Gruppen-Bootstrap.
        if (!senderPrivileged) return notYetFiled(TIMELINE_NOT_ALLOWED_WHY);
        // 0.1.78: was I out of this group, and is this me being taken back in?
        const wasEnded = groupMembershipEnded(evt.groupId, me.deviceId);
        // 2950e: taking ME back in is a join — below 12 it waits for the
        // guardian like any invitation. The owner's `group_announce` to me
        // carries the whole invitation and is parked there; this event adds
        // nothing then.
        if (wasEnded && isMyGroupEntry(evt.member.deviceId, me.deviceId) && !admitIfInvitedByGuardian(evt.groupId, evt.senderDeviceId, transportPeer)) return FILED;
        addGroupMember(evt.groupId, {
          deviceId: evt.member.deviceId,
          displayName: evt.member.displayName,
          avatar: evt.member.avatar,
          // 1380: aus dem Draht kommt NIE mehr als `member`. Ein bestehender
          // Eintrag behält seine Rolle (`addGroupMember`) — der NEUE war die
          // Lücke: ein Absender konnte ein bis dahin unbekanntes Mitglied
          // direkt als `owner` in meinen Spiegel schreiben und sich damit eine
          // Rolle geben, die sonst niemand hätte vergeben können.
          role: 'member',
        });
        // 0.1.78: one toast, once, and only now — the app is open, the event
        // came from elsewhere, and for a sighted person it is the only thing
        // that makes the quietly returning composer readable. Nobody who was
        // away gets it later: no row, no badge, no catching up.
        if (wasEnded && !groupMembershipEnded(evt.groupId, me.deviceId)) {
          showAppToast({
            text: i18n.t('kreis.membershipBack', { name: loadGroupMeta(evt.groupId)?.name ?? '' }),
            type: 'info',
          });
        }
      } else if (evt.action === 'left' && evt.memberDeviceId) {
        // Selbst-Austritt: man darf ausschließlich sich selbst austragen (exakt).
        if (evt.memberDeviceId !== evt.senderDeviceId) return neverFiled(TIMELINE_LEFT_FOR_OTHER_WHY);
        // Ausgetragen wird der KANONISCHE Eintrag: wer von seinem Zweitgerät geht,
        // meldet dessen Kennung, in meiner Liste steht aber die der Person (1039g).
        // Ohne die Auflösung liefe der Austritt ins Leere und der Ausgetretene
        // stünde bei allen anderen weiter in der Gruppe.
        const leaving = members.find(
          (m) => m.deviceId === evt.memberDeviceId || isSenderAccountProven(m.deviceId, evt.memberDeviceId!),
        )?.deviceId ?? evt.memberDeviceId;
        // 2950n: the OWNER leaves and hands the group over. Taken in BEFORE her
        // entry goes — for an old-kind group the chain is checked from the owner
        // my mirror names, and that is her. Its own signatures carry it, not
        // this line (`adoptOwnerHandover`, card 11.41); a chain that does not
        // check out changes nothing and the leave goes through as before.
        if (evt.ownerHandover !== undefined) await adoptOwnerHandover(evt.groupId, evt.ownerHandover);
        removeGroupMember(evt.groupId, leaving);
      } else if (evt.action === 'member_removed' && evt.memberDeviceId) {
        // Fremd-Entfernung nur durch Owner/Admin; der Owner ist geschützt.
        if (!senderPrivileged) return notYetFiled(TIMELINE_NOT_ALLOWED_WHY);
        const targetRole = members.find((m) => m.deviceId === evt.memberDeviceId)?.role;
        if (targetRole === 'owner') return neverFiled(TIMELINE_OWNER_PROTECTED_WHY);
        // 0.1.78: it is ME who is taken out. The mark goes on first, so the one
        // state my other devices receive carries both — the mark and the list
        // without me (`group-membership-ended.ts`). One step, so the watch
        // cannot drop the mark in between (2786e).
        if (isMyGroupEntry(evt.memberDeviceId, me.deviceId)) endMyGroupMembership(evt.groupId, evt.memberDeviceId);
        else removeGroupMember(evt.groupId, evt.memberDeviceId);
      } else if (evt.action === 'meta_updated' && evt.groupMeta) {
        if (!senderPrivileged) return notYetFiled(TIMELINE_NOT_ALLOWED_WHY);
        const current = loadGroupMeta(evt.groupId);
        // 2950s: the picture only as a small inline image ("" = removed), the
        // name only as a real one — anything else keeps what stands here.
        const name = acceptGroupName(evt.groupMeta.name) ?? current?.name;
        if (!name) return neverFiled(CIRCLE_MALFORMED_WHY);
        const avatar = acceptGroupAvatar(evt.groupMeta.avatar) ?? current?.avatar;
        saveGroupMeta({
          id: evt.groupId,
          name,
          avatar,
          createdAt: current?.createdAt ?? new Date().toISOString(),
          // System-Kennzeichnung (Safe-Space) übersteht ein Meta-Update.
          system: current?.system,
          // Die Gründer-Bindung steht hier bewusst NICHT — `saveGroupMeta`
          // rettet sie selbst. Der Grund steht dort: an dieser Stelle ging sie
          // genau deshalb verloren, weil hier jemand an ein Feld nicht dachte.
        });
        const persisted = loadPersistedChats().find((c) => c.id === evt.groupId);
        if (persisted) {
          savePersistedChat({
            ...persisted,
            name,
            avatarUrl: avatar ?? persisted.avatarUrl,
          });
          setChatListVersion((v) => v + 1);
        }
      } else if (evt.action === 'catch_up') {
        // 5192: a member who just took the group in asks for what it already
        // holds (`group-catch-up.ts`). The sender must be a member in MY
        // mirror, account-proven — not yet: its `member_added` is still on its
        // way, so the ask comes again. I answer with the items I made for the
        // whole group, towards the asking device only.
        if (members.length === 0) return neverFiled(TIMELINE_CATCH_UP_UNKNOWN_WHY);
        if (groupMembershipEnded(evt.groupId, me.deviceId)) return FILED;
        const asker = members.some((m) => m.deviceId === evt.senderDeviceId || isSenderAccountProven(m.deviceId, evt.senderDeviceId));
        if (!asker) return notYetFiled(TIMELINE_CATCH_UP_NOT_MEMBER_WHY);
        await whenCards();
        const sent = answerGroupCatchUp(evt.groupId, evt.senderDeviceId, me.deviceId);
        logDiag('delivery', 'Kreis-Bestand nachgereicht', `${Object.entries(sent).map(([k, n]) => `${k} ${n}`).join(' · ')}`);
      } else {
        return neverFiled(CIRCLE_MALFORMED_WHY);
      }
      return FILED;
    });

    // 63a: Kontakt hat sein eigenes Profil geteilt. In den GETRENNTEN
    // „vom-Kontakt-geteilt"-Speicher schreiben (LWW) und den eingefrorenen
    // Namens-Schnappschuss entschärfen — Name + Bild auch im PersistedChat
    // nachziehen (Quelle für Menschen-Liste/Chat-Kopf).
    // 69b: Wiederzusammensetz-Puffer für stückweise übertragene große Avatare,
    // pro Kontakt höchstens ein laufender Transfer.
    const avatarChunkBuffers = new Map<string, {
      id: string; total: number; totalBytes: number; updatedAt: string;
      parts: (string | undefined)[]; received: number;
    }>();
    // 380a: direkt P2P empfangenes MLS-Welcome → der Gruppe beitreten
    // (handleIncomingWelcome ruft joinFromWelcome). Idempotent gegen
    // Doppel-Zustellung; danach hält dieses Gerät den Group-State und kann
    // Raum-Nachrichten ent-/verschlüsseln.
    // The sender comes from the pair room (never from the packet); the welcome
    // is taken only from the house's founder (`welcome.ts`).
    manager.onMlsWelcome((roomId, inner) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const senderId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!senderId) return;
      // 4354m: the answer goes back to the manager — from the Nest it is receipted only once taken.
      return handleIncomingWelcome(inner, me.deviceId, senderId).then((joined) => {
        if (joined) console.info('[mls/380a] Gruppe beigetreten aus P2P-Welcome', inner.spaceId);
        return joined;
      });
    });

    // 506 (Phase 2): Eine vom Kontakt geteilte Konto-Geräte-Liste empfangen,
    // prüfen (Signatur + Selbst-Zert. je Eintrag) und unter seiner bekannten
    // Geräte-ID speichern. Die Bindung „gehört zu diesem Kontakt" stammt aus dem
    // bereits authentifizierten 1:1-Kanal (peerId der Room).
    manager.onDeviceRoster((roomId, roster) => {
      const me = ownIdentityForRoom(roomId);
      if (!me) return;
      const peerId = getPeerIdFromRoomId(roomId, me.deviceId);
      if (!peerId || !isRosterPeer(peerId)) return;
      void (async () => {
        const saved = await handleIncomingDeviceRoster(peerId, roster);
        // 1817w: QUITTIERT WIRD DER ZUSTAND, NICHT DIE ÄNDERUNG.
        //
        // Bis hier hing die Quittung an `saved` — also an „es hat sich etwas
        // geändert". Das ist die falsche Frage: gefragt ist „liegt eure Liste
        // jetzt bei mir, und in welcher Güte?", und darauf ist die Antwort auch
        // beim zweiten Mal ja. Sonst bekäme ein Bestands-Kontakt sein Tor nie
        // (seine Liste ändert sich ja nicht), und die reisende Warteschlange
        // wäre für die allermeisten Menschen gebaut und wirkungslos.
        //
        // „Beglaubigt" heißt dabei: JEDES Gerät der gerade angekommenen Liste
        // ist hier belegt. Nicht „irgendetwas ist belegt" — sonst öffnete ein
        // alter, beglaubigter Stand das Tor für ein Gerät, das gar nicht darin
        // steht, und der Empfänger könnte es nicht zuordnen.
        const belegteIds = new Set(getAttestedContactDevices(peerId).map((d) => d.deviceId));
        const gemeldet = (roster.devices ?? []).map((d) => d?.deviceId).filter(Boolean) as string[];
        const belegt = gemeldet.length > 0 && gemeldet.every((id) => belegteIds.has(id));
        const liegt = belegt || getContactDevices(peerId).length > 0;
        const ack = liegt
          ? (roster as { _ob?: string; _obAttested?: string })[belegt ? "_obAttested" : "_ob"]
          : undefined;
        if (ack) void manager.acknowledgePacket(roomId, [ack]);
        // 812d: Kind-Seite — die Liste eines Verwalters ist neu/aktualisiert, also
        // kennen wir jetzt womöglich Zweitgeräte, für die eine Bridge-Meldung
        // wartet. Der Beleg „erreichbar" kommt weiter aus der Anwesenheit; hier
        // erst einmal die Empfänger-Menge neu bewerten.
        if (saved && getVerwalter().includes(peerId)) void flushGuardianRelayOutbox();
      })();
    });

    manager.onProfileShare((roomId, share) => {
      // 1187f (S17): WER hier spricht, entscheidet die Leitung — nicht das Feld
      // im Paket. `senderDeviceId` wurde ungeprüft aus dem Inhalt übernommen:
      // ein Kontakt konnte damit Namen, Bild, Geburtstag und sogar die
      // Konto-Löschung eines ANDEREN Kontakts setzen, obwohl seine Leitung gar
      // nicht zu dem gehört. Die Geräte-Liste nebenan macht es seit jeher
      // richtig (`onDeviceRoster` liest das Gegenüber aus der Room-ID und
      // ignoriert das mitgeschickte Feld) — hier jetzt genauso.
      const myDeviceId = ownIdentityForRoom(roomId)?.deviceId;
      const roomPeer = myDeviceId ? getPeerIdFromRoomId(roomId, myDeviceId) : null;
      const senderId = share.senderDeviceId;
      if (!isProfileShareSenderAuthorized({ transportPeer: roomPeer, claimedSender: senderId })) return;
      // 3301 (U1c), 3347h: over a profile's room the card is for the profile's
      // contact and conversation — never the page's shared profile, contact,
      // AL-ID or row of that peer (`identity-card-share.ts`).
      const asIdentity = myDeviceId ? furtherIdentityOfDevice(myDeviceId) : null;

      // 69b: Segment eines großen Avatar-Bildes. Puffern, bei Vollständigkeit
      // zusammensetzen, Länge prüfen und ans geteilte Profil anhängen.
      if (share.avatarChunk) {
        const ch = share.avatarChunk;
        let buf = avatarChunkBuffers.get(senderId);
        if (!buf || buf.id !== ch.id) {
          buf = {
            id: ch.id, total: ch.total, totalBytes: ch.totalBytes,
            updatedAt: share.updatedAt, parts: new Array(ch.total), received: 0,
          };
          avatarChunkBuffers.set(senderId, buf);
        }
        if (ch.index < 0 || ch.index >= buf.total) return;
        if (buf.parts[ch.index] !== undefined) return; // Duplikat
        buf.parts[ch.index] = ch.data;
        buf.received++;
        if (buf.received < buf.total) return;
        const avatar = buf.parts.join('');
        avatarChunkBuffers.delete(senderId);
        if (avatar.length !== buf.totalBytes) return; // unvollständig/korrupt
        if (asIdentity) {
          if (applyCardAvatarToIdentity(asIdentity, senderId, avatar)) setChatListVersion((v) => v + 1);
          return;
        }
        if (!saveSharedContactAvatar(senderId, avatar, buf.updatedAt)) return;
        const chunkChat = loadPersistedChats().find((c) => c.id === senderId);
        if (chunkChat && chunkChat.avatarUrl !== avatar) {
          savePersistedChat({ ...chunkChat, avatarUrl: avatar });
          setChatListVersion((v) => v + 1);
        }
        setContactsVersion((v) => v + 1);
        window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', {
          detail: { deviceId: senderId },
        }));
        return;
      }

      // 69a: Kontakt hat sein Profil gelöscht — kompletten geteilten Eintrag
      // (Name, Bild, Status) entfernen und den Bild-Schnappschuss im
      // PersistedChat mit-leeren, damit in Liste/Detail wirklich nichts bleibt.
      // 74: Bei `reason: 'account_deleted'` ist das ganze Konto weg — den Kontakt
      // zusätzlich als „Konto gelöscht" merken, damit er als „Gelöschtes Konto"
      // ohne Bild erscheint (Chatverlauf bleibt unangetastet).
      if (share.deleted) {
        const accountDeleted = share.reason === 'account_deleted';
        if (asIdentity) {
          // 3347h: the profile's contact and row lose name and picture; what
          // the page knows of the peer stays. A whole account gone is true for
          // every side, so its mark stays as below.
          if (accountDeleted) markContactAccountDeleted(senderId);
          applyCardToIdentity({ identityId: asIdentity, myDeviceId: myDeviceId!, senderId, share: { profile: { withheld: ['personal'] }, updatedAt: share.updatedAt } });
          setContactsVersion((v) => v + 1);
          setChatListVersion((v) => v + 1);
          window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', { detail: { deviceId: senderId } }));
          return;
        }
        const removed = removeSharedContactProfile(senderId);
        if (accountDeleted) {
          markContactAccountDeleted(senderId);
          endRequestsOfGone(senderId);
        }
        // 2822i: auch den NAMEN räumen — der Share hat ihn in Kontakt und Chat
        // geschrieben; ohne das blieb „Was B teilt" nach der Löschung stehen.
        const nameCleared = clearContactDisplayName(senderId);
        const delChat = loadPersistedChats().find((c) => c.id === senderId);
        const hadAvatar = !!delChat?.avatarUrl;
        const hadName = !!delChat?.name;
        if (delChat && (hadAvatar || hadName)) {
          savePersistedChat({ ...delChat, avatarUrl: '', name: '' });
        }
        if (removed || hadAvatar || hadName || nameCleared || accountDeleted) {
          setContactsVersion((v) => v + 1);
          setChatListVersion((v) => v + 1);
        }
        window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', {
          detail: { deviceId: senderId },
        }));
        return;
      }

      if (!share.profile) return;
      if (asIdentity) {
        if (applyCardToIdentity({ identityId: asIdentity, myDeviceId: myDeviceId!, senderId, share })) {
          setContactsVersion((v) => v + 1);
          setChatListVersion((v) => v + 1);
        }
        window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', { detail: { deviceId: senderId } }));
        return;
      }
      const fresher = saveSharedContactProfile(senderId, share.profile, share.updatedAt);

      // 1187f: Die AL-ID des Kontakts kam bisher nur beim Hinzufügen mit; fehlte
      // sie dort, blieb sie für immer leer und die Namens-Kaskade endete bei
      // „Unbekannt", obwohl jeder Mensch eine AL-ID hat. Jetzt reist sie im
      // geteilten Profil mit und füllt sich beim nächsten Verbinden von selbst
      // nach — ohne Server-Auskunft „welche AL-ID hat diese Geräte-ID?" (S2,
      // Card 1101a), ohne Zutun und ohne Neu-Koppeln (S15).
      //
      // Welcher Wert durchkommt, entscheidet `acceptSharedAlId` (Form, noch
      // keine bekannt → jedes Alter, sonst nur aus einem neueren Profil).
      const sharedAlId = acceptSharedAlId({
        incoming: share.profile.alId,
        known: loadContacts().find((c) => c.deviceId === senderId)?.alId,
        fresher,
      });
      const alIdChanged = !!sharedAlId && updateContactAlId(senderId, sharedAlId);

      if (!fresher) {
        // Älteres Profil — nur die AL-ID durfte noch durch.
        if (alIdChanged) {
          setContactsVersion((v) => v + 1);
          window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', {
            detail: { deviceId: senderId },
          }));
        }
        return;
      }

      // 2943 (Audit K MED 2): Der Kontakt zeigt mir seine persönlichen Daten
      // nicht (mehr) — Name und Bild auch aus Kontakt und Chat räumen, nicht nur
      // aus dem geteilten Schnappschuss (den hat `saveSharedContactProfile`
      // schon ersetzt). Wie bei der Profil-Löschung (2822i) löst danach die
      // Namens-Kaskade auf (eigener Spitzname › AL-ID › „Unbekannt").
      if (Array.isArray(share.profile.withheld) && share.profile.withheld.includes('personal')) {
        const nameCleared = clearContactDisplayName(senderId);
        const wChat = loadPersistedChats().find((c) => c.id === senderId);
        const chatHad = !!wChat && (!!wChat.avatarUrl || !!wChat.name);
        if (wChat && chatHad) savePersistedChat({ ...wChat, avatarUrl: '', name: '' });
        if (nameCleared || chatHad || alIdChanged) {
          setContactsVersion((v) => v + 1);
          setChatListVersion((v) => v + 1);
        }
        window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', {
          detail: { deviceId: senderId },
        }));
        return;
      }

      // 711 (Forgejo #59): Ein geteilter Name, der selbst die rohe Geräte-ID ist
      // (Kontakt ohne echten Namen — `identity.displayName` fällt auf die deviceId
      // zurück, u.a. von Alt-Clients), darf den gespeicherten Kontakt-/Chat-Namen
      // NICHT mit der ID überschreiben. Echter displayName gewinnt, sonst der vom
      // Kontakt gesetzte Spitzname; beides nur, wenn es keine nackte Geräte-ID ist.
      const incomingName =
        share.profile.displayName && !isDeviceId(share.profile.displayName) ? share.profile.displayName
        : share.profile.nickname && !isDeviceId(share.profile.nickname) ? share.profile.nickname
        : '';
      let dirty = alIdChanged;
      if (incomingName && updateContactDisplayName(senderId, incomingName)) {
        dirty = true;
      }
      const chat = loadPersistedChats().find((c) => c.id === senderId);
      if (chat) {
        const nextName = incomingName || chat.name;
        const nextAvatar = share.profile.avatarBase64 ?? chat.avatarUrl;
        if (nextName !== chat.name || nextAvatar !== chat.avatarUrl) {
          savePersistedChat({ ...chat, name: nextName, avatarUrl: nextAvatar });
          dirty = true;
        }
      }
      if (dirty) {
        setContactsVersion((v) => v + 1);
        setChatListVersion((v) => v + 1);
      }
      window.dispatchEvent(new CustomEvent('aregoland-shared-profile-updated', {
        detail: { deviceId: senderId },
      }));
    });

    // 2943 (G MED 8): the `contact_remove` frame has no sender in the app any
    // more; its receive branch (`onContactRemoved`) went with it.

    // 448ag: Empfangs-Quittung bestätigt → die optimistisch auf 'delivered'
    // gesetzte Nachricht bleibt zugestellt; ein evtl. vorgemerkter Nachsende-
    // Eintrag wird wieder entfernt (die Live-Zustellung hat ja gegriffen).
    manager.onDeliveryAck((roomId, msgIds) => {
      // 1758: Der Rückgabewert sagt, WOZU die geräumten Einträge gehörten. Eine
      // Kreis-Nachricht liegt im Paar-Raum ihres Mitglieds, ihr Verlauf aber
      // unter der Gruppen-Kennung — und die Quittung trägt nur die msgId.
      const removedMsgs = removePendingMessages(roomId, msgIds);
      // 802 (4.77): Die Quittung deckt Text UND Datei ab — der Empfänger quittiert
      // eine 1:1-Datei nach dem Zusammenbau über denselben `msg_ack`-Kanal (ID =
      // chunkId = msgId). Beides aus der Outbox + der Sende-Historie räumen (bestätigt
      // = angekommen = nie wieder nachliefern).
      const files = removePendingFiles(roomId, msgIds);
      // 1834 (Card 0.89): THE FACT A CHECK STANDS ON — and only for what this
      // receipt really removed. `status: 'delivered'` below is written at three
      // more places without any receipt; the sign never reads it.
      const quittiertVon = targetOfRoom(roomId);
      if (quittiertVon) {
        for (const m of removedMsgs) noteSendingReached(chatSending(m.msgId), quittiertVon, m.msgId);
        void files.then((weg) => {
          for (const f of weg) noteSendingReached(chatSending(f.msgId), quittiertVon, f.msgId);
        }).catch(() => { /* Warteschlange nicht lesbar — dann ist nichts nachweislich geräumt */ });
      }
      forgetCopiesOf(roomId, msgIds); // 7218: this device has them, its copies outside are doubles
      for (const id of msgIds) {
        forgetContactSend(roomId, 'msg', id);
        forgetContactSend(roomId, 'file', id);
      }
      updateMessagesStatus(roomId, msgIds, 'delivered');
      if (activeChatDataRef.current?.roomId === roomId && activeChatStatusRef.current) {
        for (const msgId of msgIds) activeChatStatusRef.current(msgId, 'delivered');
      }
      // 1758: DER KREIS-HAKEN, und er sagt den Zustand des EIGENEN Geräts.
      //
      // Eine Kreis-Nachricht hat einen Eintrag je Mitglied; diese Quittung räumt
      // genau einen davon. Der Haken springt darum erst um, wenn KEINER mehr
      // liegt — „ist von mir weg", nicht „drei von fünf haben sie". Wer hier auf
      // die erste Quittung hin auf „zugestellt" ginge, machte aus dem Haken eine
      // Aussage über ein fremdes Gerät (**P9**); wer gar nichts täte, ließe ihn
      // für immer stehen, obwohl die Sendung längst weg ist (**P16**).
      markiereKreisWegVonMir(removedMsgs.filter((m) => m.groupId), files);
      // 1816: das Räumen der Datei-Warteschlange ist asynchron (IndexedDB). Wer
      // danach nachsenden will — die Antwort auf die Nachfrage vor dem
      // Nachsenden —, wartet darauf; sonst läse der Flush die Datei noch und
      // schickte sie doch.
      return files;
    });

    // 448ag: KEINE Empfangs-Quittung binnen Frist → der (scheinbar offene) Kanal
    // ist tot/eingefroren. Genau Aras' Bild „Nachrichten kommen gar nicht an":
    // der Absender hielt sie für zugestellt, der gesperrte Empfänger bekam nie
    // etwas. Jetzt: Nachricht zum Nachsenden vormerken (Reconnect-Flush reicht sie
    // nach), Status zurück auf 'pending', und den Empfänger per Push wecken — so
    // erscheint die native „neue Nachricht"-Benachrichtigung auf dem gesperrten Gerät.
    manager.onDeliveryAckTimeout((roomId, msgId, peerDeviceId) => {
      // 802 (4.77): Die Nachricht/Datei liegt seit Outbox-first schon vor dem Senden in
      // der Queue — kein Vormerken mehr nötig. Hier nur den Status zurück auf 'pending'
      // und den (scheinbar offenen, aber toten/eingefrorenen) Empfänger wecken.
      updateMessagesStatus(roomId, [msgId], 'pending');
      if (activeChatDataRef.current?.roomId === roomId && activeChatStatusRef.current) {
        activeChatStatusRef.current(msgId, 'pending');
      }
      // 1758: der Kreis-Verlauf liegt unter der Gruppen-Kennung, nicht unter dem
      // Paar-Raum — ohne diese Zeile bliebe sein Haken auf „weg", obwohl die
      // Nachricht wieder bei mir liegt. Die Kennung bringt der noch wartende
      // Eintrag mit (er liegt ja gerade deshalb da).
      const kreis = loadPendingMessages(roomId).find((p) => p.msgId === msgId && p.groupId);
      if (kreis?.groupId) {
        updateMessagesStatus(kreis.groupId, [msgId], 'pending');
        if (activeChatDataRef.current?.roomId === kreis.groupId && activeChatStatusRef.current) {
          activeChatStatusRef.current(msgId, 'pending');
        }
      }
      const me = ownIdentityForRoom(roomId);
      // 3495cd: named like the first wake-up of this sending — the group, or
      // the pair room — so a muted chat stays silent on the receiver's phone
      // here too (an untagged wake-up always shows its notice).
      if (me) void sendMessageWakeup(me.deviceId, getSigningKey(me), peerDeviceId, me.publicKeyJwk, { chats: [kreis?.groupId ?? roomId] });
    });

    // 802 (4.77): generische Paket-Quittung — der Empfänger hat das `_ob`-Paket
    // verarbeitet. Räumt Queue-Eintrag UND Sende-Historie (bestätigt =
    // angekommen = nie wieder nachliefern).
    //
    // ZWEI WARTESCHLANGEN, EINE QUITTUNG (1645a). Die Kennung ist generisch, die
    // Töpfe sind es nicht: eine quittierte Termin-Einladung liegt in der
    // Termin-Warteschlange, eine quittierte Aufgabe in der Aufgaben-. Beide
    // werden gefragt; die, in der die Kennung nicht steht, tut nichts. Wer eine
    // Sorte auf `clearedBy: "ack"` umstellt und ihren Topf hier vergisst, bekäme
    // eine Warteschlange, die nie leer wird — genau davor steht der Rückfall im
    // Flush („ohne `ackId` gilt gesendet = raus").
    manager.onPacketAck((roomId, ackIds) => {
      // 2076: a task or task-list withdrawal the receipt really removed is
      // reached, the same fact as below.
      // 2755: an invitation reaching a member also reaches its first version
      // (`taskReceiptsReached` says which records).
      for (const hit of taskReceiptsReached(roomId, ackIds)) noteSendingReached(hit.sending, hit.target, hit.receipt);
      // 1834 (Card 0.89): an invitation or an answer the receipt really removed
      // is reached — the one other place that writes this fact.
      // 4098: the calendar queue's rules are the core's cards module — before
      // it stands the receipt waits for it (the entries stay until then).
      const calendarReached = () => {
        for (const weg of removeCalendarPendingByAckIds(roomId, ackIds)) {
          const sending = sendingOfCalendarItem(weg.item);
          if (sending) noteSendingReached(sending, weg.target, weg.receipt);
          // 2076: any version of the invitation reaching this target means the
          // first one arrived — that decides „Einladung" or „Änderung".
          const first = weg.item.kind === "invite" ? firstInvitationReachedBy(weg.item.eventId, weg.target) : null;
          if (first) noteSendingReached(first.sending, weg.target, first.receipt);
        }
      };
      if (cardsReady()) calendarReached();
      else void whenCards().then(calendarReached).catch((err: unknown) => console.warn("[p2p] calendar receipt failed", err));
      // 2754 (0.1.68): a moment or an area object this receipt answers is
      // reached — read before the queues below clear their entries.
      // 6491: one walk — each queue loaded once for both.
      clearCircleAnswered(roomId, ackIds, (weg) => noteSendingReached(weg.sending, weg.target, weg.receipt)); // 1758l: Kreis-Bereiche und Momente
      removeChatSignalsByAckIds(roomId, ackIds); // 4349: Bearbeiten, Löschen, „Für beide löschen", Rückholung (4349b)
      removeHouseRelaysByAckIds(roomId, ackIds); // 4350a: Haus-Buchung und -Abwesenheit
      removeRoomTasksByAckIds(roomId, ackIds); // 4350b: Raum-Aufgaben
      removeShoppingByAckIds(roomId, ackIds); // 4350c: Einkaufsliste
      removePocketMoneyByAckIds(roomId, ackIds); // 4350d: Taschengeld
      removeFamilyRoundByAckIds(roomId, ackIds); // 4350e: Familien-Runde
      removeHousePointsByAckIds(roomId, ackIds); // 6791g: Haus-Punkte
      removeHouseChatByAckIds(roomId, ackIds); // 7197: a post of a house chat
      removeNestInvitesByAckIds(roomId, ackIds); // 5737c: Nest-Einladung und Absage
      // 1817: die Quittung der Geräte-Liste. Erst hier steht fest, dass die
      // Gegenseite sie WIRKLICH liegen hat — und ob als Beweis oder als
      // Behauptung. Das Ziel steht in der Kennung selbst; die Gegenseite hat sie
      // nur zurückgeworfen und behauptet damit nichts, was nicht von hier kam.
      // 1817w: … und zwar NUR über die Gegenseite DIESER Leitung, und nur, wenn
      // wir ihr wirklich etwas hingeschickt haben. Gemessen konnte sonst ein
      // beliebiger Kontakt das Tor für einen DRITTEN öffnen (**S13**, **S17**).
      const ackMe = ownIdentityForRoom(roomId)?.deviceId;
      const ackPeer = ackMe ? getPeerIdFromRoomId(roomId, ackMe) : null;
      if (ackPeer) {
        for (const id of ackIds) {
          const intro = readRosterAckId(ackPeer, id);
          if (intro) noteIntroduced(intro.target, intro.attested);
        }
      }
    });

    // 802 (4.77): „was kam seit X?" — die Gegenseite fragt das Delta ab ihrem Cursor
    // ab. Delta bauen, jedes fehlende Paket aus dem AKTUELLEN Store-Stand
    // rekonstruieren + nachsenden (Empfänger dedupliziert idempotent), am Ende den
    // WIRKLICH gelieferten Stand melden — ein gescheitertes Nachsenden (Leitung zu)
    // drückt den gemeldeten Stand zurück, der Cursor des Fragers rückt nie über
    // ungelieferte Pakete.
    manager.onDeliveryStateRequest((roomId, since) => {
      if (!shouldAnswerDeliveryState(roomId)) return;
      const me = ownIdentityForRoom(roomId);
      const peerDeviceId = getPeerIdFromRoomId(roomId, me?.deviceId);
      if (!peerDeviceId) return;
      void (async () => {
        // 1816 (Card 0.69): auch dieser Weg sendet nach — also fragt er vorher.
        // Was die Gegenseite schon hat, räumt ihre Antwort samt Sende-Historie
        // (`forgetContactSend`), und das Delta unten enthält es dann nicht mehr.
        // Läuft schon eine Frage für diesen Raum (der Flush beim Verbinden),
        // wartet er auf deren Antwort.
        await askBeforeResend(manager, roomId);
        const { entries, maxSeq } = buildContactDelta(roomId, since);
        let lastOk = since ?? 0;
        for (const entry of entries) {
          const rebuilder = getContactRebuilder(entry.kind);
          if (!rebuilder) { lastOk = entry.seq; continue; } // ohne Rebuilder = queue-gedeckt
          // Der Peer hat NACH DIESEM Room gefragt („was kam seit X?"), die
          // Ziel-Entscheidung ist also längst gefallen — Wiederholung, nicht
          // Auswahl (Schritt E).
          // Seit 1825d holt sich jeder Rebuilder den markierten Raum selbst in der
          // Nachsende-Tür — dort wird das Nachliefern gemeldet.
          const result = await rebuilder(roomId, entry.domKey, peerDeviceId, entry).catch(() => 'failed' as const);
          if (result === 'failed') break;       // Leitung zu → Runde hier abbrechen
          lastOk = entry.seq;                    // 'sent' ODER 'gone' (gelöscht) = abgedeckt
        }
        const lastEntrySeq = entries.length ? entries[entries.length - 1].seq : 0;
        // Alle Einträge durch (kein Abbruch) → voller maxSeq; sonst nur bis lastOk.
        const reported = entries.length === 0 ? maxSeq : (lastOk >= lastEntrySeq ? maxSeq : lastOk);
        void manager.sendDeliveryState(roomId, reported);
      })();
    });

    // 802 (4.77): gemeldeter Stand der Gegenseite → eigenen Peer-Cursor vorrücken
    // (nur monoton aufwärts). Die nächste Anfrage holt dann nur noch Neueres.
    manager.onDeliveryState((roomId, maxSeq) => {
      saveContactPeerSeq(roomId, maxSeq);
    });

    // 802 (4.77): Rebuilder für die Delta-Nachlieferung. Text/Diskussion aus dem
    // lokalen Verlauf (sender='me'), Datei-Bytes aus der Outbox, Aufgaben/Listen aus
    // dem aktuellen Store-Stand (registerTaskContactRebuilders).
    registerContactRebuilder('msg', async (roomId, domKey) => {
      const meId = ownIdentityForRoom(roomId)?.deviceId;
      // Der Chat-Verlauf liegt KANONISCH (pro Kontakt), die Leitung/Historie aber pro
      // Transport-Room — sonst liefe die Nachlieferung an ein Zweitgerät ins Leere.
      const canonical = resolveCanonicalRoomId(roomId, meId);
      const m = loadHistory(canonical).find((x) => x.id === domKey && x.sender === 'me');
      if (!m) return 'gone';
      const pkey = packetKey(roomId, 'msg', domKey);
      // 2042: the same spacing as the flush, read off the same counter. With the
      // flat 15 s here, this path would clear the flush's longer mark and knock
      // at the old cadence after all.
      const parked = loadPendingMessages(roomId).find((p) => p.msgId === domKey);
      const unacked = parked?.attempts ?? 0;
      // The ORIGINAL send moment — the history entry's, else the parked order's.
      const sentAt = m.at ?? parked?.sentAt;
      if (wasRecentlySent(pkey, unacked)) return 'sent';
      // 1816: die Marke VOR dem Senden — derselbe Grund wie im Flush (beide
      // laufen nach der Nachfrage im selben Takt los).
      markPacketSent(pkey, unacked);
      // Container-Diskussions-Kommentare tragen relatedTaskId → als task_discussion
      // nachsenden, damit der Empfänger sie wieder dem Container zuordnet.
      const ok = await resendFromQueue(
        { kind: 'message', roomId, receipt: m.id, unackedBefore: null, via: 'delta' },
        (raum) => m.relatedTaskId
          ? manager.sendTaskDiscussion(raum, m.text, m.id, m.relatedTaskId, m.relatedTaskTitle ?? '', sentAt)
          : manager.send(raum, m.text, m.id, sentAt, parked?.reply ?? replyOfStored(m, loadHistory(canonical), meId), parked?.callback ?? m.callbackRequest),
      );
      if (!ok) unmarkPacketSent(pkey);
      return ok ? 'sent' : 'failed';
    });
    registerContactRebuilder('file', async (roomId, domKey) => {
      // Unbestätigte 1:1-Dateien liegen (Outbox-first, quittungs-fähige Gegenseite)
      // mit ihren Bytes in der Datei-Queue dieses Transport-Rooms. Quittiert +
      // entfernt = nicht mehr in der Historie → hier 'gone' (abgedeckt).
      const pending = await loadPendingFiles(roomId);
      const f = pending.find((p) => p.msgId === domKey);
      if (!f) return 'gone';
      const pkey = packetKey(roomId, 'file', domKey);
      if (wasRecentlySent(pkey, f.attempts ?? 0)) return 'sent'; // 2042
      // 802 (4.77): VOR dem Transfer markieren (verhindert Flush-vs-Delta-Doppel-
      // Übertragung derselben großen Datei); die Outbox trägt sie bis zur Quittung.
      markPacketSent(pkey, f.attempts ?? 0);
      // 879: Bytes selbst ODER Verweis in den Medien-Speicher (große Datei).
      // Sind sie endgültig weg, ist der Eintrag nicht mehr zustellbar — das ist
      // 'gone', kein Fehlschlag, sonst würde ewig weiter versucht.
      const source = await pendingFileSource(f);
      if (fileBytesNotHereYet(f, source)) { unmarkPacketSent(pkey); return 'failed'; } // 4352b
      if (!source) return 'gone';
      const ok = await resendFromQueue(
        { kind: 'file', roomId, receipt: f.msgId, unackedBefore: null, via: 'delta' },
        (raum) => manager.sendFile(raum, source, f.fileName, f.fileMime, f.msgId, f.sentAt),
      );
      return ok ? 'sent' : 'failed';
    });
    registerTaskContactRebuilders(manager);
    // 1645a: derselbe Weg für die Termin-Einladung — sie hat seitdem eine
    // Sende-Historie, also gehört ihr auch der Nachlieferer, der sie liest.
    registerCalendarContactRebuilders(manager);


    // 4349: the chat signals of a peer (`chat-signals-receive.ts`): each finds
    // the conversation the way a message does, changes only a message the
    // sender's side wrote, and says what became of it — the sender's receipt
    // (`pkt_ack` on `_ob`) hangs on it (1844).

    // Edit-Signal vom Peer empfangen → Nachricht in History + ChatScreen aktualisieren
    manager.onMessageEdit((transportRoomId, msgId, newText, groupId) => {
      const out = groupId ? applyIncomingGroupEdit(transportRoomId, groupId, msgId, newText) : applyIncomingEdit(transportRoomId, msgId, newText);
      if (out.changed && activeChatDataRef.current?.roomId === out.roomId && activeChatEditRef.current) {
        activeChatEditRef.current(msgId, newText);
      }
      return out.verdict;
    });

    // Delete-Signal vom Peer empfangen → Nachricht aus History + ChatScreen entfernen
    manager.onMessageDelete((transportRoomId, msgId, groupId) => {
      const out = groupId ? applyIncomingGroupDelete(transportRoomId, groupId, msgId) : applyIncomingDelete(transportRoomId, msgId);
      if (out.changed && activeChatDataRef.current?.roomId === out.roomId && activeChatDeleteRef.current) {
        activeChatDeleteRef.current(msgId);
      }
      return out.verdict;
    });

    // Chat-Clear-Signal vom Peer empfangen → kompletten Verlauf lokal löschen
    manager.onChatClear((transportRoomId, reach) => {
      const out = applyIncomingChatClear(transportRoomId, reach);
      if (!out.changed) return out.verdict;
      const roomId = out.roomId;
      const chat = loadPersistedChats().find((c) => c.roomId === roomId);
      if (chat && loadHistory(roomId).length > 0) {
        setChatListVersion((v) => v + 1); // 7137: newer messages stay, their row and count too
      } else if (chat) {
        updateChatLastMessage(chat.id, '');
        // Der Peer hat den Verlauf geleert — ein jetzt leerer Chat darf keinen
        // Ungelesen-Punkt behalten. updateChatLastMessage nullt den Zähler nicht
        // mehr (Reihenfolge-Falle im Empfang), also hier ausdrücklich mit dem
        // richtigen Werkzeug clearen und den Gesamt-Zähler nachziehen.
        clearChatUnread(chat.id);
        setChatListVersion((v) => v + 1);
        setTotalUnread(getTotalUnread());
      }
      if (activeChatDataRef.current?.roomId === roomId && activeChatClearRef.current) {
        activeChatClearRef.current();
      }
      return out.verdict;
    });

    // Kontakt-Austausch über DataChannel — Status prüfen
    manager.onContactDiscovered((info, roomId) => {
      // 3301 (H4b): a peer met under a FURTHER own identity (a profile's 1:1) is
      // never filed as the page's contact — it belongs to that identity.
      const meHere = roomId ? ownIdentityForRoom(roomId) : null;
      if (meHere && meHere.deviceId !== loadIdentity()?.deviceId) return;
      const status = getContactStatus(info.deviceId);
      if (status === 'removed') return;

      // 3328: my own devices and identities are never a contact, nor a
      // stranger's row — saveContact refuses them, and the peer stayed „new"
      // at every reconnect, announcing itself again each time.
      if (isOwnContactPeer(info.deviceId)) return;
      const known = loadContacts().find((c) => c.deviceId === info.deviceId);

      // Kind-Konto (4.9-Hardlock): Unbekannter Peer landet in der Verwalter-
      // Inbox, nicht im Kontakt-Store. Erwachsene speichern den Kontakt nicht
      // automatisch, sondern lassen den Eintrag mit „Unbekannt"-Markierung in
      // der Liste stehen, bis der Nutzer explizit „Als Kontakt speichern"
      // wählt (1146b). Block-Filter greift bereits im P2P-Receiver.
      if (!known) {
        const me = loadIdentity();
        if (me && me.deviceId !== info.deviceId) {
          // 2943bx: a co-member of one of my groups connects because the group
          // opened our pair room (BackgroundPiece joins every member's room on
          // start) — that is no contact attempt. Neither a guardian request
          // („will … per Nachricht erreichen") nor an empty „Unbekannt" row;
          // only a real message of his does either (onMessage above).
          // 5530ff: the same for a house — the founder's device opens the line
          // to a newcomer for the house's keys, and a child's guardian read
          // „will … per Nachricht erreichen" though nobody had written.
          if (isMemberOfAnyGroup(info.deviceId) || isHouseLinePeer(info.deviceId, me.deviceId)) {
            // 2943cc: keep his name for the row his first message makes, and
            // fill a row that already stands without one.
            if (info.displayName) {
              coMemberHandshakeNames.set(info.deviceId, info.displayName);
              const row = loadPersistedChats().find((c) => c.id === info.deviceId);
              if (row && !row.isGroup && !row.name) {
                savePersistedChat({ ...row, name: info.displayName });
                setChatListVersion((v) => v + 1);
              }
            }
            return;
          }
          // 2956an: nor is the key line of a house call between a guest and the
          // members — it opens for the call, not to reach me.
          if (isHouseCallLinePeer(info.deviceId)) return;
          if (
            routeStrangerForChildLock({
              senderId: info.deviceId,
              senderName: info.displayName,
              myId: me.deviceId,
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
            const matchingRoom = manager.getRoomIds().find((rid) => rid.includes(info.deviceId));
            if (matchingRoom && !loadPersistedChats().some((c) => c.id === info.deviceId)) {
              savePersistedChat({
                id: info.deviceId, name: info.displayName, avatarUrl: '',
                isGroup: false, lastMessage: '', roomId: matchingRoom,
                time: clockStamp(),
                sortKey: Date.now(), unreadCount: 0,
              });
              setChatListVersion((v) => v + 1);
            }
            return;
          }
        }
        // 3328: anybody else not in my list — with Unbekannte = blockieren —
        // is neither saved as a 'pending' contact nor announced. The handshake
        // is a connection, no add: „hat dich als Kontakt hinzugefügt" said so
        // at every reconnect. A real add is the sym_pairing (use-inbox-listener).
        return;
      }

      // A KNOWN contact is not written anew from the id handshake. Saving it
      // replaced the whole stored entry — its AL-ID went — and put back the
      // name the handshake carries, which is the peer's own say and may be one
      // it has since taken back (profile deleted, 4.24; personal data hidden
      // from me, 4.21). At every reconnect, i.e. after each reload, that name
      // returned. A contact's name follows the profile share alone.
      const existingChats = loadPersistedChats();
      if (!existingChats.some((c) => c.id === info.deviceId)) {
        const matchingRoom = manager.getRoomIds().find((rid) => rid.includes(info.deviceId));
        if (matchingRoom) {
          savePersistedChat({
            id: info.deviceId, name: known.displayName, avatarUrl: '',
            isGroup: false, lastMessage: '', roomId: matchingRoom,
            time: clockStamp(),
            sortKey: Date.now(), unreadCount: 0,
          });
        }
      }

      setContactsVersion((v) => v + 1);
      setChatListVersion((v) => v + 1);
    });

    // ── Anruf-Push-Routing (350d) ─────────────────────────────────────────────
    // Der Service Worker meldet einen eingehenden Anruf-Push (_t:'call') bzw. den
    // Klick auf die „Eingehender Anruf"-Benachrichtigung an die Seite (sw.ts).
    // Trifft das Wecksignal eine im Hintergrund eingefrorene App, ist der
    // Signaling-Socket zum Anrufer oft tot — wir ziehen die Verbindung zum
    // Anruf-Room sofort hoch, damit der eigentliche Anruf-Offer (über unseren
    // eigenen verschlüsselten P2P-Kanal) ohne Heartbeat-Wartezeit ankommt und das
    // Klingel-Banner zeigt. Aus dem Push selbst kommt KEIN Inhalt — nur die
    // Room-ID als Wecksignal (Datenschutz-Bedingung 350a).
    const onSwMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'push-call' && typeof data.room === 'string' && data.room) {
        // 1654: Beziehungs-Gate, bevor die Leitung hochgeht — sonst zieht ein
        // Fremder, der nur die Arego-ID kennt, mit einem Anruf-Push eine Leitung
        // zu sich hoch (Aras 550n/550q, gemessen 1652c/1654d). Der Service
        // Worker weist so einen Push seit 1654 selbst ab; dieser Riegel greift,
        // wenn ein NOCH NICHT ERNEUERTER Worker die Meldung geschickt hat — er
        // lebt getrennt von der Seite und kann einen Ladevorgang älter sein.
        // Dieselbe Quelle wie dort (`computeCallContactsPayload`), kein zweiter Satz.
        // 3509p: a group ring also for a co-member of a group that is really mine.
        if (!callRoomAllowed(data.room, data.group === true)) return;
        // 666: urgent — Anruf-Wecken trifft fast immer einen aufgetauten Zombie-Socket.
        manager.ensureFreshConnection(data.room, true);
      } else if (data.type === 'push-call-reject' && typeof data.room === 'string' && data.room) {
        // 440an: Der Angerufene hat abgelehnt (Server-Relay, P2P-unabhängig). An die
        // offene App weiterreichen — der wählende ChatScreen verstummt damit sofort.
        window.dispatchEvent(new CustomEvent('aregoland-call-rejected-by-peer', { detail: { room: data.room } }));
      } else if (data.type === 'push-call-accept' && typeof data.room === 'string' && data.room) {
        // 666: Der Angerufene hat ANGENOMMEN, seine Leitung steht aber noch nicht
        // (gesperrtes Gerät taut gerade auf). Der wählende ChatScreen verlängert
        // darauf sein Klingelfenster, damit die Offer-Wiederholung durchträgt.
        window.dispatchEvent(new CustomEvent('aregoland-call-accept-pending', { detail: { room: data.room } }));
      } else if (
        data.type === 'notification-click' &&
        data.payload?.type === 'call' &&
        typeof data.payload?.room === 'string' &&
        data.payload.room
      ) {
        // 1654: derselbe Riegel wie oben. Eine Anruf-Meldung für einen nicht
        // erlaubten Raum entsteht seit 1654 gar nicht mehr — eine von einem
        // älteren Worker stehengelassene aber schon, und ein Klick darauf ist
        // der dritte Mund (Fund des Testers, 1654d).
        if (!callRoomAllowed(data.payload.room, data.payload.group === true)) return;
        manager.ensureFreshConnection(data.payload.room, true);
      } else if (data.type === 'push-wakeup') {
        // Hintergrund-Empfang (PWA mit lebendem Fenster): der SW reicht den
        // stillen Weckruf herein — Leitung wecken + Warteschlange nachreichen,
        // statt ihn wie bisher nur im Diagnose-Log verpuffen zu lassen.
        // 6283: the web's wake in the push probe, as the native one stands there —
        // `nachgereicht` when the worker kept it while no window was open (6259).
        // 5526f: `via=house` — the house's node woke this browser itself (house-push.ts).
        const viaHouse = data.via === 'house';
        logDiag('push', 'push-wakeup (web)', `type=${typeof data.kind === 'string' ? data.kind : '?'} room=${shortId(typeof data.room === 'string' ? data.room : undefined)}${data.replayed === true ? ' nachgereicht' : ''}${viaHouse ? ' via=house' : ''}`);
        wakeForIncomingDelivery(viaHouse ? 'sw-house' : 'sw', typeof data.kind === 'string' ? data.kind : undefined);
        // 956: … und den Absender anstoßen, der die Sendung noch hat. Auf dem
        // Web-Push-Weg steht der Paar-Raum im Klartext in der Nutzlast (die ist
        // dort für den Vermittler unlesbar verschlüsselt).
        void handleWakeupRouting({
          kind: typeof data.kind === 'string' ? data.kind : undefined,
          room: typeof data.room === 'string' ? data.room : undefined,
          // 6259: kept by the worker while no window was open (TAKE_PENDING_WAKES below).
          replayed: data.replayed === true,
        });
      }
    };
    const swContainer = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    listenEarly(swContainer, 'message', onSwMessage, 'use-p2p-handlers');
    // 6259 (Regel 146): the wake-ups that came while no window was open — the
    // worker kept them, this page wakes their senders back (as the Android
    // shell's PendingWakeStore replay does).
    try {
      void swContainer?.ready.then((reg) => reg.active?.postMessage({ type: 'TAKE_PENDING_WAKES' })).catch(() => { /* no worker */ });
    } catch { /* no worker */ }

    // ── Anruf-Wakeup aus der nativen Android-Hülle (440d) ─────────────────────
    // Auf dem nativen Gerät läuft der Anruf-Push NICHT über den Service Worker,
    // sondern über FCM in der App-Hülle. Die Hülle meldet das in die WebView:
    //   • 'aregolandnative:call-incoming'  — Full-Screen-Intent bei gesperrtem/
    //     geschlossenem Gerät bringt die App über den Sperrbildschirm.
    //   • 'aregolandnative:push-wakeup'    — stiller Weck-Broadcast des FCM-Pushes;
    //     bei _t:'call' trägt er die Anruf-Room-ID.
    // Beide ziehen — wie der SW-Pfad oben — die Verbindung zum Anruf-Room sofort
    // hoch, damit der eigentliche Anruf-Offer (über unseren verschlüsselten
    // P2P-Kanal) ankommt und das Klingel-Banner mit dem Anrufer-Namen erscheint.
    // Fehlte das, blieb beim gesperrten Gerät nach dem Entsperren nur der native
    // Klingelton — ohne sichtbaren Anrufer (Aras: „ich konnte nicht sehen wer
    // mich anruft, war nur der Ton da").
    const onNativeCallIncoming = (ev: Event) => {
      const room = (ev as CustomEvent<{ room?: string }>).detail?.room;
      if (room) {
        // 666: urgent — Anruf-Wecken trifft fast immer einen aufgetauten Zombie-Socket.
        manager.ensureFreshConnection(room, true);
        // 440y: Schon BEVOR das Anruf-Offer ankommt den lokal bekannten Namen ans
        // native Sperrbildschirm-Deckblatt melden — bei gesperrtem/kaltem Gerät
        // erscheint der Name dann sofort, nicht erst nach dem P2P-Verbindungsaufbau.
        // 446e: nur, wenn der Anrufer-Name-Schalter an ist.
        if (showCallerName()) nativeSetIncomingCallerName(resolveCallerNameForRoom(room));
      }
    };
    // Hintergrund-Empfang: Ein Nachrichten-Weckruf ({_t:'wakeup'}) hatte hier
    // bisher KEINEN Zweig — die Zustellung hing allein an visibilitychange →
    // visible, obwohl der Weckruf genau in dem Moment kommt, in dem der Absender
    // online ist. Jetzt: Signaling-Leitung wecken (Zombie-Socket-Probe) + eigene
    // Warteschlange nachreichen — der Absender erreicht uns dann sofort, die
    // native Hülle taut die WebView dafür kurz auf (AregolandNativePlugin).
    // Gedrosselt: FCM kann in Schüben kommen, eine Probe je 15 s genügt (der
    // Server drosselt Weckrufe ohnehin auf 60 s je Ziel).
    let lastDeliveryWakeMs = 0;
    let lastDeliverKindWakeMs = 0;
    let lastNestKindWakeMs = 0;
    const wakeForIncomingDelivery = (source: string, kind?: string) => {
      const now = Date.now();
      // 5526c: a house's node woke us — a house wake (`space`), or the keyless
      // native wake our server sends for the node (`node_wake`). Wake the house
      // lines and ask the houses what is new (house-wake-pull.ts, own gap).
      if (kind === 'space' || !kind) {
        void import('@/app/lib/house-wake-pull').then((m) => m.pullHousesOnWake(`${source} ${kind ?? '-'}`)).catch(() => { /* next round */ });
      }
      // 5562: the Nest woke us (a new reason for „Dein Nest braucht deine
      // Aufmerksamkeit"). Nothing a contact sent — no catch-up, no mail; only
      // ask the Nest and settle the shell's coarse notice. Its own short beat.
      if (kind === 'nest') {
        if (now - lastNestKindWakeMs < 3_000) return;
        lastNestKindWakeMs = now;
        logDiag('push', 'wake-nest', `source=${source}`);
        noteWakeDelivery(kind);
        void import('@/app/lib/nest/nest-sync-bridge').then((m) => m.settleNestAttentionOnWake()).catch(() => { /* next round */ });
        return;
      }
      // 956: Der Rück-Weckruf („ich bin wach, schick jetzt") ist der Moment, auf
      // den gewartet wird — er darf nicht 15 s an der normalen Drossel hängen.
      // Aber auch NICHT ungebremst durch: Wer eine Arego-ID kennt, könnte sonst
      // mit dem Server-Höchstmaß (5 Pushes/Minute je Absender) ebenso viele
      // Voll-Durchläufe erzwingen, und ein Kontakt mit mehreren Geräten weckt
      // ohnehin mehrfach. Darum ein EIGENER, kurzer Takt statt eines Freifahrt-
      // scheins — beide Zähler getrennt, damit keiner den anderen verbraucht.
      if (kind === 'deliver') {
        if (now - lastDeliverKindWakeMs < 3_000) return;
        lastDeliverKindWakeMs = now;
      } else {
        if (now - lastDeliveryWakeMs < 15_000) return;
        lastDeliveryWakeMs = now;
      }
      logDiag('push', 'wake-delivery', `source=${source} kind=${kind ?? '-'}`);
      wakeTrace(`delivery kind=${kind ?? '-'}`);
      noteWakeDelivery(kind); // 4892ag: the scenario chat.background-fetch reads it
      try { getSignalingMux().wake(); } catch { /* Mux noch nicht gebaut — Boot erledigt es */ }
      flushAllPending('wake');
      // 4892d: someone sent me something — when it lies at my Nest, take it in
      // this wake window (the sender may be asleep again). The own back-wake
      // (`deliver`), a read mark (`seen`) and the own-device sync bring nothing
      // a contact handed in.
      if (kind !== 'deliver' && kind !== 'seen' && kind !== 'sync') {
        void import('@/app/lib/nest/nest-sync-bridge').then((m) => m.takeNestMailOnWake()).catch(() => { /* next round */ });
        // 6595d: and what a contact laid on the relay mailbox for this device (no Nest).
        void import('@/app/lib/relay-mailbox').then((m) => m.takeRelayMailOnWake()).catch(() => { /* next round */ });
      }
    };

    // 956: Wer will uns erreichen? Der Weckruf trägt seit 956 die (verschleierte)
    // Kennung des Paar-Raums. Damit ziehen wir GENAU DIESE Leitung hoch — und
    // wecken den Absender zurück, denn die Nachricht liegt bei ihm und seine App
    // schläft in dem Moment, in dem wir aufwachen, meistens schon wieder. Ohne das
    // stand die Meldung da und die Nachricht kam erst irgendwann später (Aras'
    // Befund am gesperrten Handy).
    const handleWakeupRouting = async (routing: WakeupRouting | undefined) => {
      if (!routing) return;
      const room = await resolveWakeupRoom(routing);
      wakeTrace(room ? 'room-ok' : 'room-none');
      if (!room) return;
      // 6583: name the shell's coarse notice now — who woke us is known from
      // the room, the content may stay on a sleeping sender's phone (4.132).
      if (isNamedWakeKind(routing.kind)) {
        void nameWakeNotice(routing, room, { visible: appIsVisible, enrich: nativeEnrichWakeup })
          .then((out) => logDiag('push', 'wake named', `kind=${routing.kind} ${typeof out === 'string' ? `nicht: ${out}` : 'ja'}`))
          .catch(() => { /* the coarse notice stays */ });
      }
      // 1924: Wer uns weckt, ist wach — ein Lebenszeichen. Das Nachlassen der
      // Weckrufe an ihn springt sofort auf das erste Fenster zurück.
      const waker = getPeerIdFromRoomId(room, ownIdentityForRoom(room)?.deviceId);
      if (waker) clearMessageWakeupThrottle(waker);
      // urgent: Der Weckruf trifft fast immer einen gerade aufgetauten Zombie-Socket.
      manager.ensureFreshConnection(room, true);
      // Stille Typen und der Rück-Weckruf selbst wecken nie zurück (Endlos-
      // Schleife bzw. lautlose „bist du wach?"-Sonde) — dort reicht das
      // Hochziehen der Leitung, die Warteschlange läuft ohnehin schon.
      if (!shouldWakeBack(routing)) return;
      wakeTrace(`wake-back room connected=${manager.isConnected(room)}`);
      // Erst kurz abwarten: Ist der Absender noch wach (der Regelfall bei einem
      // LIVE eingetroffenen Weckruf), kommt die Leitung von allein zustande und
      // der zusätzliche Push entfällt — eine Spur weniger beim Push-Vermittler.
      requestDeliveryFrom(room, {
        delayMs: wakeBackGraceMs(routing),
        alreadyReached: () => manager.isConnected(room),
      });
    };

    // 905a: Anruf-Pushes tragen die Raum-ID nicht mehr im Klartext, sondern nur als
    // kurzlebige Zufalls-Kennung (`rn`/`rt`) — der Push-Vermittler soll nicht
    // mitlesen, wer wen anruft. Die native Hülle löst sie schon vor dem Aufwachen
    // gegen ihre gespiegelte Anruf-Liste auf und legt `room` dann in die Nutzlast.
    // Reichte ihre Liste nicht (z.B. vor der ersten Spiegelung, oder ein über den
    // Verwalter-/Kind-Verbund aufgelöstes Gerät, das in keinem Kontakt steht),
    // versuchen wir es hier mit dem größeren Wissen der App noch einmal.
    const resolvePushCallRoom = async (
      detail?: { room?: string; rn?: string; rt?: string },
    ): Promise<string> => {
      if (detail?.room) return detail.room;
      if (!detail?.rn || !detail?.rt) return '';
      try {
        const rooms = [...recentCallRooms(), ...allowedCallRooms()];
        // 3509p: a group ring is blinded under the group label — resolved
        // against the contact rooms and the rooms of my real groups.
        return (await resolveCallRoomToken(detail.rn, detail.rt, rooms))
          ?? (await resolveGroupRingToken(detail.rn, detail.rt, [...rooms, ...groupCallRooms()]))
          ?? '';
      } catch {
        return '';
      }
    };

    const onNativeCallPush = (kind: string, room: string) => {
      // 905a: Einen aufgelösten Anruf-Raum merken — der Gegen-Push (Rücknahme/
      // Ablehnen) findet ihn sonst später womöglich nicht mehr.
      if (room) noteCallRoom(room);
      if (kind === 'call' && room) manager.ensureFreshConnection(room, true); // 666: urgent
      // 440an: Auf dem nativen Gerät kommt das Ablehnen des Angerufenen als
      // FCM-Broadcast (kein Service Worker). An die offene App weiterreichen, damit
      // der wählende ChatScreen sofort verstummt und „Anruf abgelehnt" zeigt.
      else if (kind === 'callreject' && room) {
        window.dispatchEvent(new CustomEvent('aregoland-call-rejected-by-peer', { detail: { room } }));
      }
      // 666: Der Angerufene hat ANGENOMMEN, seine Leitung steht aber noch nicht
      // (Annehmen am gesperrten Gerät). Auf dem nativen Gerät kommt das als
      // FCM-Broadcast — an den wählenden ChatScreen weiterreichen, der darauf
      // sein Klingelfenster verlängert (Offer-Wiederholung läuft weiter).
      else if (kind === 'callaccept' && room) {
        window.dispatchEvent(new CustomEvent('aregoland-call-accept-pending', { detail: { room } }));
      }
      // 508a: Der Anrufer hat aufgelegt, BEVOR angenommen wurde. Die native Hülle
      // räumt ihre Klingel-Benachrichtigung über den callcancel-Push selbst weg —
      // aber wenn die (im Hintergrund geweckte) WebView den Offer schon über P2P
      // bekam, klingelt ZUSÄTZLICH ihr eigenes In-App-Banner + Klingelton weiter
      // (das P2P-hangup-Signal erreicht ein wieder eingeschlafenes Gerät nicht).
      // Darum hier denselben Weg wie ein P2P-hangup gehen: das eingehende
      // Anruf-Banner samt Ton/Vibration sofort wegräumen (Geister-Klingeln, 508a).
      // 6751: only for the call it names — a cancel for another call (or for a
      // sister device's room, which does not resolve here) leaves this one ringing.
      else if (kind === 'callcancel') {
        if (!ringsForAnother(room)) {
          pendingCallOfferRef.current = null;
          pendingCallIceRef.current = [];
          setIncomingCall(null);
        }
        // 955: Wie beim P2P-hangup — ein wartendes Aufbau-Fenster gehört weg.
        if (room) window.dispatchEvent(new CustomEvent(CALL_CANCEL_EVENT, { detail: { room } }));
        // 509f: Der FCM-Dienst hat (bei nicht sichtbarer App) eine generische
        // „Verpasster Anruf"-Benachrichtigung gepostet — der Name steht NIE im Push.
        // Hier, kurz geweckt, den REIN LOKAL aufgelösten Namen nachreichen. No-Op,
        // wenn keine gezeigt wird oder der Anrufer-Name-Schalter aus ist (446e).
        if (room && showCallerName()) {
          nativeNotifyMissedCallCaller(resolveCallerNameForRoom(room));
        }
      }
    };

    const onNativePushWakeup = (ev: Event) => {
      const detail = (ev as CustomEvent<{ _t?: string; room?: string; rn?: string; rt?: string; kind?: string }>).detail;
      const t = detail?._t;
      // 6145at: what runs of a background wake (read by the shell, see wakeTrace).
      if (t === 'wakeup') {
        wakeTrace(`in kind=${detail?.kind ?? '-'} vis=${document.visibilityState}`);
        probeWakePaths();
      }
      if (t === 'call' || t === 'callreject' || t === 'callaccept' || t === 'callcancel') {
        void resolvePushCallRoom(detail).then((room) => onNativeCallPush(t, room));
      }
      // Hintergrund-Empfang: stiller Weckruf (Nachricht/Datei/Abgleich) — Leitung
      // hochziehen, solange der Absender noch online ist.
      else if (t === 'wakeup') {
        wakeForIncomingDelivery('native', detail?.kind);
        // 956: … und den Absender zurückwecken, damit er seine wartende Sendung
        // losschickt. Gilt auch für einen NACHGEREICHTEN Weckruf: die Hülle hebt
        // ihn auf, wenn die Web-Schicht gerade tot war (der Normalfall am
        // gesperrten Handy), und spült ihn beim nächsten Start nach.
        void handleWakeupRouting(detail);
      }
    };
    listenEarly(window, 'aregolandnative:call-incoming', onNativeCallIncoming, 'use-p2p-handlers');
    listenEarly(window, 'aregolandnative:push-wakeup', onNativePushWakeup, 'use-p2p-handlers');
    // 6145ax: since when does the wake handler listen? Read by the shell with the trace.
    (window as unknown as { __aregoWakeListenAt?: number }).__aregoWakeListenAt = Date.now();

    // ── MLS-Welcome Fan-Out (380a) ─────────────────────────────────────────
    // Der Gründer (auto-switch.ts, eine lib ohne Manager-Zugriff) feuert dieses
    // Event pro neuem Gerät. Wir bauen die 1:1-Pair-Room auf, senden das Welcome
    // E2E über den DataChannel und puffern bei offline-Gerät in der
    // Welcome-Outbox (Flush beim `connected`-Status). Ist das Gerät offline,
    // bringt ein inhaltsfreier Weck-Ruf es online — dann greift der Flush.
    const onSendMlsWelcome = async (e: Event) => {
      const detail = (e as CustomEvent<{ targetDeviceId: string; inner: MlsWelcomeInner }>).detail;
      if (!detail?.targetDeviceId || !detail?.inner) return;
      // 3301 (U1b): from the identity the Haus knows the founder as — a
      // member takes a Welcome only from its founder, and a founder who is in
      // the Haus as a profile (or continued as one) is not the page.
      const me = hausIdentity(detail.inner.spaceId) ?? loadIdentity();
      if (!me || detail.targetDeviceId === me.deviceId) return;
      const roomId = deriveRoomId(me.deviceId, detail.targetDeviceId);
      manager.connect(roomId);
      const sent = await manager.sendMlsWelcome(roomId, detail.inner);
      if (!sent) {
        addWelcomePending(roomId, detail.inner);
        // 7434: house news, not „New message" — no chat holds anything. Not the
        // silent kind: that one asks no sleeping founder back (`shouldWakeBack`).
        void sendWakeup(me.deviceId, getSigningKey(me), detail.targetDeviceId, me.publicKeyJwk, 'space');
      }
    };
    listenEarly(window, 'aregoland-send-mls-welcome', onSendMlsWelcome, 'use-p2p-handlers');

    // 4351e: a welcome a sister founder device made was taken in here — join
    // the pair room with its target; the flush on `connected` sends it.
    const onWelcomeAdopted = (e: Event) => {
      const roomId = (e as CustomEvent<{ roomId?: string }>).detail?.roomId;
      if (typeof roomId === 'string' && roomId.includes(':')) manager.connect(roomId);
    };
    listenEarly(window, WELCOME_ADOPTED_EVENT, onWelcomeAdopted, 'use-p2p-handlers');

    // ── 901: Rückholung anstoßen ────────────────────────────────────────────
    // Der ChatScreen schreibt nur den lokalen Auftrag (Frage bzw. erteiltes Ja)
    // und feuert dies. Hier steht der P2P-Manager: Room aufbauen, sofort
    // ausliefern; klappt es nicht, liegt der Auftrag in der Outbox und der
    // Wieder-Online-Flush reicht ihn nach — ohne dass irgendetwas am Server
    // zwischengelagert würde.
    const onRestoreFlush = (e: Event) => {
      const detail = (e as CustomEvent<RestoreFlushDetail>).detail;
      const roomId = detail?.roomId;
      if (!roomId) return;
      manager.connect(roomId);
      // 4349b: a fresh ask or yes goes through the door; what already waits, through its queue run.
      void deliverRestore(detail).catch((err) => console.warn('[p2p] restore delivery failed', err))
        .then(() => flushRestoreAsk(roomId)).then(() => flushRestoreGrant(roomId));
      void flushCalendarResync(roomId);
    };
    listenEarly(window, RESTORE_FLUSH_EVENT, onRestoreFlush, 'use-p2p-handlers');

    // 1490af: „laden" on a waiting moment medium. The line goes to the device
    // that delivered the moment, under the identity the group knows me as;
    // not up yet, its 'connected' flush sends the ask.
    const momentMediaRoom = (moment: { groupId?: string; mediaWaiting?: { peer: string } }): string | null => {
      const peer = moment.mediaWaiting?.peer;
      const me = kreisIdentity(moment.groupId);
      return peer && me ? [me.deviceId, peer].sort().join(':') : null;
    };
    const askMomentMediaOn = (roomId: string) => {
      if (manager.isConnected(roomId)) void flushMomentMediaAsks(roomId);
      else manager.connect(roomId);
    };
    // 4220i: the original may lie on one of MY devices — the PC beside the
    // phone held the video while the phone waited for a sender who was away.
    // Asked over the byte mesh beside the delivering device; whichever comes
    // first is filed, the other then finds nothing to wait for. One ask per
    // moment at a time; its pieces count as progress, so the stall round does
    // not ask the delivering device anew while my own device sends.
    const momentOwnFetching = new Set<string>();
    const askOwnDevicesForMoment = (momentId: string) => {
      if (momentOwnFetching.has(momentId)) return;
      const transport = getNestByteTransport();
      if (!transport.isRunning() || !transport.hasReachableOwnDevice()) return;
      momentOwnFetching.add(momentId);
      void transport.fetchHeldMedia(MOMENT_HELD_PREFIX + momentId, {
        onProgress: (received, total) => {
          momentMediaProgressAt.set(momentId, Date.now());
          window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_PROGRESS_EVENT, { detail: { momentId, received, total } }));
        },
      })
        .then((got) => (got ? fillMomentOriginal(momentId, got.bytes, got.mime) : false))
        .catch((err) => { console.warn('[p2p] moment original from own device failed', err); return false; })
        .finally(() => momentOwnFetching.delete(momentId));
    };
    const onMomentMediaAsk = (e: Event) => {
      // 4000b: the feed is in the cards module — an early ask is taken once it stands.
      if (!cardsReady()) { void whenCards().then(() => onMomentMediaAsk(e)); return; }
      const momentId = (e as CustomEvent<{ momentId?: string }>).detail?.momentId;
      const moment = momentId ? loadMoments().find((m) => m.id === momentId) : undefined;
      const roomId = moment ? momentMediaRoom(moment) : null;
      if (!moment || !roomId) return;
      // A tap (also „Erneut versuchen", 3892) asks now, whatever came before.
      momentMediaAskedAt.delete(`${roomId}|${moment.id}`);
      momentMediaProgressAt.delete(moment.id);
      askMomentMediaOn(roomId);
      askOwnDevicesForMoment(moment.id);
    };
    listenEarly(window, MOMENT_MEDIA_ASK_EVENT, onMomentMediaAsk, 'use-p2p-handlers');
    // 3892: the stall round — an asked medium whose bytes stopped (or never
    // started) is asked again, on the line if it stands, else the line is
    // opened and its 'connected' flush asks. Without it, a transfer that broke
    // off waited for a new line that may never come while the old one stands.
    const momentMediaStallRound = setInterval(() => {
      if (!cardsReady()) return; // 4000b: the next round reads the feed.
      const now = Date.now();
      for (const m of loadMoments()) {
        const w = m.mediaWaiting;
        if (!w || (!w.asked && !w.autoAsk) || (momentHasMedia(m) && !m.mediaSmall)) continue;
        const roomId = momentMediaRoom(m);
        if (roomId && momentMediaStalled(roomId, m.id, now)) { askMomentMediaOn(roomId); askOwnDevicesForMoment(m.id); }
      }
    }, momentMediaNumbers().stallRoundMs);
    // 1490af: a video held only for mobile data, and within the value, loads
    // by itself once the device is off mobile data — that was the only reason.
    // 3613: the same once „Videos auch über mobile Daten laden" is switched on.
    const releaseCellularHolds = () => {
      if (!cardsReady()) return; // 4000b: the call below runs once the cards module stands.
      for (const m of loadMoments()) {
        const w = m.mediaWaiting;
        if (!w || w.asked || w.cause !== 'cellular' || momentHasMedia(m)) continue;
        if (decideMomentMediaReceive({ kind: w.kind, bytes: w.bytes }) !== 'take') continue;
        if (askMomentMedia(m.id)) window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_ASK_EVENT, { detail: { momentId: m.id } }));
      }
    };
    const offCellularRelease = subscribeNetworkType(releaseCellularHolds);
    window.addEventListener(MOMENT_VIDEO_CELLULAR_CHANGED_EVENT, releaseCellularHolds);
    void whenCards().then(releaseCellularHolds);

    // 1834 (Card 0.89): „Erneut senden" hat die Aufträge einer Sendung wieder
    // geöffnet (neue Frist). Hinaus gehen sie über den gewöhnlichen Nachsende-
    // Lauf — stehende Leitung sofort, sonst frisch anstoßen, dessen
    // 'connected' reicht dann nach. Kein zweiter Sende-Weg.
    const onSendingResend = (e: Event) => {
      const rooms = (e as CustomEvent<SendingResendDetail>).detail?.rooms ?? [];
      for (const roomId of rooms) {
        if (manager.isConnected(roomId)) flushAllPendingTypes(roomId);
        else manager.ensureFreshConnection(roomId);
      }
    };
    listenEarly(window, SENDING_RESEND_EVENT, onSendingResend, 'use-p2p-handlers');
    // 4352c: the bytes of a waiting file another own device parked arrived
    // here (`file-order-fetch.ts`) — the ordinary resend run takes it: a
    // standing line now, else a fresh knock whose 'connected' flushes it.
    const onFileBytesArrived = (e: Event) => {
      const target = (e as CustomEvent<{ target?: string }>).detail?.target;
      const roomId = target ? roomOfTarget(target) : null;
      if (!roomId) return;
      if (manager.isConnected(roomId)) resendRecheck.later(roomId, 0);
      else manager.ensureFreshConnection(roomId);
    };
    window.addEventListener(FILE_ORDER_BYTES_ARRIVED_EVENT, onFileBytesArrived);

    // 448w: Wieder-Online → wartende Nachrichten nachreichen. 'online' feuert,
    // wenn das Gerät wieder Netz hat; 'visibilitychange' fängt das Android-Muster
    // ab, bei dem die App aus dem eingefrorenen Hintergrund zurückkommt (Sockets
    // dann oft tot — ensureFreshConnection im Flush zieht sie hoch).
    const onBackOnline = () => flushAllPending('online');
    // 7234: a message from another own device into the open chat is read here, not counted.
    setOpenChatLook(() => (currentScreenRef.current === 'chatConversation' && activeChatHandlerRef.current ? activeChatDataRef.current : null));
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      flushAllPending('visible');
      // 3495j: back in front of an open chat — what came in meanwhile is read now.
      const openChat = activeChatDataRef.current;
      if (currentScreenRef.current === 'chatConversation' && openChat?.id) noteChatRead(openChat.id);
    };
    listenEarly(window, 'online', onBackOnline, 'use-p2p-handlers');
    listenEarly(document, 'visibilitychange', onVisible, 'use-p2p-handlers');

    // 448bv: Handy entsperrt (native ACTION_USER_PRESENT) — wie der Foreground
    // (onVisible) die wartenden AUSGEHENDEN Nachrichten nachreichen. Reine Symmetrie
    // zum Foreground, damit „Entsperren" sich verhält wie „App nach vorn".
    const onUserUnlocked = () => flushAllPending('unlocked');
    listenEarly(window, 'aregolandnative:user-unlocked', onUserUnlocked, 'use-p2p-handlers');

    // 757be: Beim Start EINMAL nachreichen. Die Auslöser oben (online/sichtbar/
    // entsperrt) feuern auf einem frisch geladenen, bereits sichtbaren+online Tab
    // NICHT — ein wartendes Familien-/Runden-Paket hinge sonst bis zum nächsten
    // Tab-Wechsel (genau das Reload-hilft-nicht-Symptom aus 757be). Kurzer Verzug,
    // damit der P2P-Manager + der Sende-Effekt (App.tsx) erst ihre Erst-Verbindung
    // anstoßen; danach zieht der Flush noch unverbundene Pending-Rooms aktiv hoch.
    const initialFlushTimer = setTimeout(() => {
      void flushAllPending('start');
      // 1650 (**S15**): der Weg für die alten Daten. Ein vor 1606m abgelegter
      // Roster trägt nur den alten Schluss und kein Beweismaterial — er wird aus
      // eigener Kraft nie wieder beglaubigt (gemessen 1650h: `geprueft=0`), und
      // seit die drei Eingangs-Türen eng sind, kommen die ZUSATZ-Geräte dieses
      // Kontakts dann nicht mehr durch. Der Kontakt selbst bleibt erreichbar, der
      // Anker fällt nie. Statt still darauf zu warten, dass die Gegenseite von
      // sich aus vorbeikommt, ziehen wir die Leitung zum ANKER einmal je Sitzung
      // hoch: sein `connected` schickt die Liste samt Beleg neu
      // (`flushDeviceRoster` oben), `upgradeAttestation` hebt den Beweis auch bei
      // gleichem Zeitstempel an — und ein Eintrag MIT Beleg steht nicht mehr auf
      // dieser Liste, der Anstoß erledigt sich also selbst. Nur Alt-Bestand: ein Kontakt, der noch
      // nie beglaubigt geteilt hat, steht gar nicht in der Liste (dort ist nichts
      // zu heilen, und ein Anstoß bei jedem Start wäre Dauer-Verbrauch ohne
      // Gegenwert). Best-effort — klappt es nicht, steht es beim nächsten Start
      // wieder an.
      const meForLegacy = loadIdentity();
      if (meForLegacy?.deviceId) {
        for (const anchor of legacyRosterAnchors()) {
          if (!anchor || anchor === meForLegacy.deviceId) continue;
          try { manager.connect(deriveRoomId(meForLegacy.deviceId, anchor)); } catch { /* best effort */ }
        }
      }
    }, 4000);

    // Der Tap auf eine Benachrichtigung (nativ wie Service Worker) läuft NICHT
    // mehr hier durch: er trägt jetzt ein Ziel und wird zentral in
    // `notification-target.ts` angenommen und in App.tsx navigiert — für alle
    // Weck-Typen, nicht nur für Nachrichten. Hier bleibt allein der Anruf-Fall
    // (oben in `onSwMessage`), weil der kein Ziel meint, sondern die Verbindung
    // hochzieht.

    // 1730: Held group invitations this device may now take in itself — the
    // child reached 12, or a guardian's yes whose apply did not finish. Once at
    // start and whenever the level changes.
    //
    // 1950: AND whenever the guardian side changes (`aregoland-profile-updated`
    // carries the server's `guardian_confirmed` from the handshake). Since a
    // `none` verdict parks the invitation instead of dropping it, there is now
    // something to pick up at exactly that moment: an invitation that arrived
    // while nobody could answer for this account. Without this second wire it
    // would wait for the next app start.
    const onGroupAdmissionMaybeChanged = () => {
      const meNow = loadIdentity();
      if (!meNow) return;
      void drainHeldGroupInvitations({ deviceId: meNow.deviceId, displayName: ownShareableName() }).then((applied) => {
        if (applied.length) setChatListVersion((v) => v + 1);
      });
    };
    onGroupAdmissionMaybeChanged();
    listenEarly(window, FSK_UPDATED_EVENT, onGroupAdmissionMaybeChanged, 'use-p2p-handlers');
    listenEarly(window, 'aregoland-profile-updated', onGroupAdmissionMaybeChanged, 'use-p2p-handlers');

    return () => {
      window.removeEventListener(FSK_UPDATED_EVENT, onGroupAdmissionMaybeChanged);
      window.removeEventListener('aregoland-profile-updated', onGroupAdmissionMaybeChanged);
      swContainer?.removeEventListener('message', onSwMessage);
      window.removeEventListener('aregolandnative:call-incoming', onNativeCallIncoming);
      window.removeEventListener('aregolandnative:push-wakeup', onNativePushWakeup);
      (window as unknown as { __aregoWakeListenAt?: number }).__aregoWakeListenAt = 0;
      window.removeEventListener('aregoland-send-mls-welcome', onSendMlsWelcome);
      window.removeEventListener(WELCOME_ADOPTED_EVENT, onWelcomeAdopted);
      window.removeEventListener(RESTORE_FLUSH_EVENT, onRestoreFlush);
      window.removeEventListener(MOMENT_MEDIA_ASK_EVENT, onMomentMediaAsk);
      clearInterval(momentMediaStallRound);
      offCellularRelease();
      window.removeEventListener(MOMENT_VIDEO_CELLULAR_CHANGED_EVENT, releaseCellularHolds);
      window.removeEventListener(SENDING_RESEND_EVENT, onSendingResend);
      window.removeEventListener(FILE_ORDER_BYTES_ARRIVED_EVENT, onFileBytesArrived);
      window.removeEventListener('online', onBackOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('aregolandnative:user-unlocked', onUserUnlocked);
      clearTimeout(initialFlushTimer);
      returnStagger?.cancel();
      resendWaker.stop();
      offDoorSend();
      resendRecheck.stop();
      offBrakeHeld();
      brakeRecheck.stop();
      manager.disconnectAll();
    };
  }, [manager]);
}
