import { clockStamp } from "@/app/lib/clock-format";
// 5689: content-free lines on the iPhone shell's console for the pairing check.
import { nativeDeviceLog } from "@/app/lib/native/bridge";
import { listenEarly } from "@/app/lib/early-events";
import { registerMailedRequests, type MailedAnswer, type MailedRequest } from "@/app/lib/contact-request-sinks";
import { answerInboxTaken, inboxFrameAdmitted, inboxWork } from "@/app/lib/inbox-taken";
import { wireName } from "@/app/lib/shareable-name";
import { acceptDeviceHoldNotice, onDeviceHoldChanged, CHILD_DEVICE_HOLDS_CHANGED_EVENT } from "@/app/lib/device-hold";
import { useEffect } from "react";
import i18n from "@/i18n/i18n";
import type { UserIdentity } from "@/app/auth/identity";
import { normalizeAlId, getSigningKey, saveAlId, loadAlId, getVerwalter, setKindStatus, setVerwalterConfirmed, applyServerChildStatus, requiresTouchToSign } from "@/app/auth/identity";
// 1094b: Zwangstausch der AL-ID — Meldung aus dem auth_ok ablegen (Card 2.1.19).
import { noteForcedAlIdNotice } from "@/app/lib/al-id-forced-notice";
import {
  IDENTITY_REPROVE_EVENT,
  noteAuthProven,
  proofRetryDueOnForeground,
  resetIdentityProofState,
  unprovenReloginDelay,
} from "@/app/lib/identity-proof-state";
import { isGuardianAnchored, addGuardianAnchor, initGuardianAnchorSync } from "@/app/lib/guardian-anchors";
import { noteClaimedGuardians, clearDroppedGuardians } from "@/app/lib/guardian-drop-note";
import { initGuardianDropRepair } from "@/app/lib/guardian-drop";
import { initRemovedDeviceSync } from "@/app/lib/removed-devices";
import { initSuspendedDeviceSync } from "@/app/lib/suspended-devices";
import { holdDeliveryWrites, initDeliveryQueueSync, pruneIntros } from "@/app/lib/delivery-queue";
import { initSendingLedgerSync } from "@/app/lib/sending-ledger";
import { sweepSendingLedgerAtStart } from "@/app/lib/sending-sweep";
import { whenCards } from "@/app/lib/core/app-core";
import { startPersonChatFold } from "@/app/lib/person-chat-fold";
import { CONTACT_DEVICES_PROVEN_EVENT } from "@/app/lib/contact-device-rosters";
import { sweepCirclePendingAtStart } from "@/app/lib/circle-pending-sweep";
import { isRosterPeer } from "@/app/lib/device-roster-share";
import { holdStatusWrites, migrateLegacyTextQueue, migrateLegacyFileQueue } from "@/app/lib/chats";
import { migrateLegacyTaskQueue } from "@/app/lib/task-invitations";
import { migrateLegacyCalendarQueue } from "@/app/lib/calendar-invitations";
import { migrateLegacyCircleQueues } from "@/app/lib/circle-receipt-queues";
import { migrateLegacyChatSignals } from "@/app/lib/chat-signals";
import { migrateLegacyRestore } from "@/app/lib/history-restore";
import { migrateLegacyCalendarResync } from "@/app/lib/calendar-resync";
import { migrateLegacyBookingPending } from "@/app/lib/booking-pending";
import { migrateLegacyAbsencePending } from "@/app/lib/absence-pending";
import { migrateLegacyRoomTaskPending } from "@/app/lib/room-task-pending";
import { migrateLegacyShoppingPending } from "@/app/lib/shopping-list";
import { migrateLegacyPocketMoneyPending } from "@/app/lib/pocket-money-requests";
import { migrateLegacyFamilyRoundPending } from "@/app/lib/family-round";
import { isDeviceId } from "@/app/auth/crypto";
import { getLineProof, resetOwnershipProof } from "@/app/auth/ownership-proof";
import { SESSION_TOKEN_REFUSED_EVENT, setSessionToken } from "@/app/auth/session-token";
import { hasFskFor } from "@/app/lib/fsk-catalog";
import { checkSupportAnswers } from "@/app/lib/support-tickets";
import { checkPublicWishNews } from "@/app/lib/public-wishes";
import { recordContact } from "@/app/auth/security-lock";
import { maybeCheckRevocation } from "@/app/auth/device-revocation";
import { maybeCheckSuspension } from "@/app/auth/device-suspension";
import { checkRecoveryCopyRequests } from "@/app/auth/recovery-copy-requests";
import { loadFsk, applyAccountFsk, applySyncedAccountFsk, relockAfterGuardianLoss, fskLevelsFloor } from "@/app/auth/fsk";
import { decodePayload, deriveRoomId, type ContactSharePayload } from "@/app/auth/share";
import { loadContacts, saveContact, isNonceUsed, markNonceUsed, isBlocked, updateContactDisplayName, contactRemovedAt } from "@/app/auth/contacts";
import { savePersistedChat, loadPersistedChats, getContactStatus, identityChatRowFor, endPendingFileTrying, type ContactStatus } from "@/app/lib/chats";
import { handleIncomingSenderKeyShare } from "@/app/lib/sender-key-distribution";
import { isSenderKeyAskMessage, answerSenderKeyAsk, reportMarkCarries } from "@/app/lib/sender-key-ask";
import { saveLinkedChildrenFromServer, reapplyChildOwnNamesToCache, isMyChild, loadLinkedChildren, getChildDisplayName } from "@/app/lib/guardian-children";
import { dropMirrorsOfUnlinkedChildren } from "@/app/lib/guardian-mirror";
import { handleChildGuardianState, handleGuardianPullChildState, pullChildGuardianStates, scheduleChildGuardianStateSend } from "@/app/lib/child-guardian-state";
import { syncAuditRebindFromState, dropUnreachableAuditOrphans } from "@/app/lib/guardian-audit-notify";
import { isChildLocked, isChildStrangersOff, markVerwalterApproved, isChildAccount } from "@/app/lib/child-lock";
import { addContactRequest, removeContactRequest, getContactRequest, isContactRequestDeclined, contactRequestEntryId } from "@/app/lib/contact-requests";
import { findIdentityContact, identityContactRemovedAt, saveIdentityContact } from "@/app/lib/identities/identity-contacts";
import { noteReleaseAnswer, releaseAnswerHere } from "@/app/lib/release-answer";
import { askOpenReleases, takeReleaseSealCerts } from "@/app/lib/release-ask";
import { contactRequestKin, isBlockedPersonAsking } from "@/app/lib/contact-request-person";
import { shouldDropContactRequestFrom } from "@/app/lib/menschen-unknown";
import { sharesGroupWith } from "@/app/lib/group-contact";
import { isTestPartnerDevice } from "@/app/lib/test-app";
import { addContactShare, removeContactShare } from "@/app/lib/contact-shares";
import { forwardStrangerRequestToGuardians } from "@/app/lib/parent-inbox";
import { handleContactRevokedAck, flushPendingContactRevokes } from "@/app/lib/contact-grants";
import { acceptIncomingChildLinkRequest, verifyChildLinkDecline } from "@/app/lib/child-link-requests";
import {
  acceptIncomingConsentRequest,
  applyIncomingChildLinkConsent,
  applyIncomingChildLinkConsentDecline,
} from "@/app/lib/child-link-consent";
import { answerChildLinkNameAsk, markPendingChildLinkDeclined, clearPendingChildLink } from "@/app/lib/child-link-pending";
import { flushGuardianDeliveries, handleGuardianDeliveryAck, handleGuardianDeliveryRefusal } from "@/app/lib/guardian-delivery-outbox";
import { flushChildSettingsResend } from "@/app/lib/child-settings-resend";
import { replayUnreadableGuardianSettings } from "@/app/lib/guardian-setting-unreadable";
import { endInAppCalendarSubscriptions } from "@/app/lib/calendar-subscriptions";
import { isTauri as isAregolandDesktop } from "@/app/lib/tauri-bridge";
import { nodeGrantsForJoinAnswer, sendJoinNameToNode } from "@/app/lib/node-join";
import { ackJoinResponse, fetchJoinRequests, fetchOwnJoinRequests, holdJoinResponse, loadPendingRequests, peekHeldJoinResponseFounder, removePendingRequest, requestSpaceSyncFromFounder, noteHouseStateArrived, houseStateArrivedSince, INBOX_LINE_OPEN_EVENT, sendInviteHeartbeat, setInviteJoinIdentity, storeApprovedSpace, takeHeldJoinResponse, type SpaceSyncPayload, type WaitingJoinResponse } from "@/app/lib/spaces-api";
import { hasSpaceJoinWish } from "@/app/lib/space-join-guardian";
import { decryptSpaceSync } from "@/app/lib/space-sync-crypto";
import { isCloudFolderKeyMessage, applyIncomingCloudFolderKey, type CloudFolderKeySyncMessage } from "@/app/lib/space-cloud-folder-key-sync";
import { isCloudDelegationMessage, applyIncomingCloudDelegation, type CloudDelegationSyncMessage } from "@/app/lib/space-cloud-delegation-sync";
import { noteAllGoneInHouses } from "@/app/lib/house-file-gone";
import { isSpaceCloudIndexMessage, applyIncomingSpaceCloudIndex, dropForeignDeleteRequests, type SpaceCloudIndexMessage } from "@/app/lib/space-cloud-index-sync";
import { isSpaceDownloadGrantMessage, applyIncomingSpaceDownloadGrant, type SpaceDownloadGrantSyncMessage } from "@/app/lib/space-download-entitlements";
import { isSpaceFolderProviderSecretMessage, applyIncomingSpaceFolderProviderSecret, type SpaceFolderProviderSecretMessage } from "@/app/lib/space-cloud-folder-secret-sync";
import { isRoomRightsMessage, applyIncomingRoomRights, type RoomRightsMessage } from "@/app/lib/space-room-rights-sync";
import { isSpaceWishesMessage, applyIncomingSpaceWishes, applyIncomingNodeWishes } from "@/app/lib/space-wishes";
import { applyIncomingPageReport } from "@/app/lib/page-reports";
import { isSpaceCloudRelayMessage, applyIncomingSpaceCloudRelay, type SpaceCloudRelayMessage } from "@/app/lib/space-cloud-relay";
import { isCrossOwnerDeliveryMessage, applyIncomingCrossOwnerDelivery, flushCrossOwnerOutbox, noteHouseMemberHere, startCrossOwnerResends, stopCrossOwnerResends, type CrossOwnerDeliveryMessage } from "@/app/lib/cross-owner-delivery";
import { clearMessageWakeupThrottle } from "@/app/lib/signal/push-wakeup";
import { isSpaceMemberAlIdMessage, applyIncomingMemberAlId, type SpaceMemberAlIdMessage } from "@/app/lib/space-member-al-id";
import { isSpaceMemberNameMessage, applyIncomingMemberName } from "@/app/lib/space-member-name";
import { isSpaceMemberContinueMessage, isSpaceMemberContinuedMessage, applyIncomingSpaceContinuation, applyIncomingSpaceContinued } from "@/app/lib/space-member-continue";
import { adoptRosterAlIdsIntoContacts } from "@/app/lib/space-roster-contact-al-id";
import { isSpaceWakePrefMessage, applyIncomingWakePref, type SpaceWakePrefMessage } from "@/app/lib/space-wake";
// 1097: Haus-Tod — der Merker (Sperre) und der Transport (annehmen/antworten).
import { isSpaceDead } from "@/app/lib/space-death";
import { isSpaceDeathMessage, isSpaceDeathAckMessage, applyIncomingSpaceDeath, applyIncomingSpaceDeathAck, answerWithSpaceDeath, type SpaceDeathMessage, type SpaceDeathAckMessage } from "@/app/lib/space-death-sync";
import {
  isSpaceRemovalMessage,
  applyIncomingSpaceRemoval,
  answerWithSpaceRemoval,
  currentSpaceRemoval,
  type SpaceRemovalMessage,
} from "@/app/lib/space-removal-sync";
// 3386: a member's leave request (applier side) and the answer to it (member side).
import {
  isSpaceLeaveMessage, isSpaceLeaveDoneMessage, applyIncomingSpaceLeave, applyIncomingSpaceLeaveDone, endLeaveByDeath,
  startSpaceLeaveResends, stopSpaceLeaveResends,
} from "@/app/lib/space-leave-sync";
import { allowSpaceAgain, purgeChannelData, sweepClearedHouses } from "@/app/lib/space-purge";
import { deletedBySender, listGained, listIdsOf, listKnownByChanged, recordListKnownBy, removalsKnownToSender } from "@/app/lib/space-list-known-by";
import { dropNamedDeletions, listDeletedSet, listEntriesNewToDevice, noteListDeleted, noteListUnseen, roomsWithoutDeleted, splitSyncRemovals, withoutDeleted } from "@/app/lib/space-list-deleted";
import { syncLeavesGatedFieldsOpen } from "@/app/lib/space-sync-gated-hold";
import { noteGuardianPresence, noteGuardianReturned, handleGuardianRelayAck, pullFromGuardians, GUARDIAN_RELAY_QUEUED } from "@/app/lib/guardian-relay-outbox";
import { replaceTemplates as replaceTaskTemplates } from "@/app/lib/room-task-templates";
import { replaceTimetableForSpace } from "@/app/lib/timetable";
import { replaceHolidaysForSpace, replaceConfigsForSpace } from "@/app/lib/school-schedule";
import { localGuardiansOfChild, isOwnChildData } from "@/app/lib/space-child-guardians";
import type { ChildScheduleConfig } from "@/app/types";
import { notifyCancellation } from "@/app/lib/reminder-scheduler";
import { resolveFamilyVerbuende } from "@/app/lib/signal/guardian-targets";
import { postsDeletedBySender } from "@/app/lib/space-posts-deleted";
import { ownPostsMissingIn, postsGainedFromStaleSync } from "@/app/lib/space-posts-stale";
// 4009bc: one showing of my state per house and sender at a time (a core gate:
// made on first use, never at load).
let ownPostsShownGate4009: BackfillThrottle | null = null;
const ownPostsShown4009 = (): BackfillThrottle => (ownPostsShownGate4009 ??= new BackfillThrottle());
// 5921: one showing of my newer role matrix per house and sender at a time.
let matrixShownGate5921: BackfillThrottle | null = null;
const matrixShown5921 = (): BackfillThrottle => (matrixShownGate5921 ??= new BackfillThrottle());
// 5937: when this device last showed a kept own field edit, per house.
const ownFieldsShown5937 = new Map<string, number>();
const OWN_FIELDS_SHOW_GAP_MS = 20_000;
import { mergeSpacePosts, keepPostsForMe, mergeSpaceRoster, mergeRewardAwardsOnly, canSeeContent, stripErbfolgeAltfelder, ALL_FEATURES_ON, normalizeFeatures, memberRoleList, mergeIncomingReports, filterChannelsForRecipient, filterRoomsForRecipient, filterChildConfigsForRecipient, mayReceiveChildData, mergeSpaceChannels, mergeSpaceRooms, mergeChannelActivityOnly, mergeRoomChannelActivityOnly, channelsRemovedBySync, listDeletionGate, syncLeavesDeletionsOpen, sanitizeAppearance, sanitizeAttachmentCloudFolder, spaceSyncSenderAuthority, spaceSyncSenderMay, type SpaceSyncGatedField, type CustomRole, findSpaceMember, loadSpaces, memberHasDevice, APPEARANCE_KEY, SPACES_KEY } from "@/app/lib/spaces-domain";
import { DELETED_SPACES_KEY as DELETED_KEY } from "@/app/lib/space-purge";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { plainFieldsPick } from "@/app/lib/space-field-stamps";
import { gainedIdsOf, showGainedList, showListToSender } from "@/app/lib/space-list-show";
import { noteListAbsence } from "@/app/lib/space-list-diag";
import { answerSpaceSyncRequest } from "@/app/lib/space-sync-answer";
import { replaceCustomEmojis, sanitizeCustomEmojis } from "@/app/lib/space-custom-emojis";
import { applyIncomingImageRefs, loadSpaceImageRefs } from "@/app/lib/space-image-refs";
import { ensureSpaceImagesLoaded } from "@/app/lib/space-image-transfer";
import { computeAccessChangeNotices, accessNoticeHeadline } from "@/app/lib/space-access-notify";
import { normalizeFounderGoneAction } from "@/app/lib/space-founder-gone";
// Aufgabe 863: Rollen-/Gründer-Signatur — Empfangs-Autorisierung.
import { resolveIncomingFounderId, computeBestGrants, applyRosterRoles, mergeRoleDelegations, appendFounderTransferChain } from "@/app/lib/space-role-signature";
import { verifyIncomingFolderSharePolicies, combineFolderSharePolicies } from "@/app/lib/space-cloud-folder-share-policy";
import { verifyIncomingNodeGrants, combineNodeGrants } from "@/app/lib/node-grant";
import { computeBestMemberDevices, applyMemberDevices } from "@/app/lib/space-member-devices";
import { computeBestMemberBundles, computeBestDeviceBundles, applyMemberBundles } from "@/app/lib/space-member-bundles";
import { approveJoinRequestFromStore, approveOwnChildrenJoinRequests, mayAutoApproveOwnChild } from "@/app/lib/space-join-approve";
import { learnPeerBundleOffer } from "@/app/lib/space-bundle-exchange";
import { founderBehindPinnedSibling, dropFounderSiblingEntries } from '@/app/lib/space-founder-sibling';
import { admitSpaceSync } from "@/app/lib/space-sync-admission";
import { houseNodeReaders } from "@/app/lib/node-sender-keys";
import { sweepCallSenderKeys } from "@/app/lib/sender-keys";
import { admitInboxMessage, type InboxProofContext } from "@/app/lib/inbox-sender-proof";
import { answerPairKnock } from "@/app/lib/pair-knock";
import { registerOwnHouseApplier, type OwnHouseApplier } from "@/app/lib/own-house-mirror";
import { houseSyncPasses, isFromHouseLine, markFromHouseLine, registerHouseSyncReceiver } from "@/app/lib/house-sync-line";
import { nodeFramePasses, wireHouseNodeLine } from "@/app/lib/house-node-line";
import { IDENTITY_INBOX_TYPES, proveIdentitiesOnLine, proveMissingIdentitiesOnLine, registerIdentityInbox, routeIdentityFrame } from "@/app/lib/identities/inbox-identities";
import { IDENTITIES_CHANGED_EVENT, updateIdentity } from "@/app/lib/identities/registry";
import { listIdentityKeyIds, readIdentityKeys } from "@/app/lib/identities/keys";
import { ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { activeSignalIdentityId } from "@/app/lib/signal/identity-scope";
import { createFrameKey, importFrameKey, isServerFrame, splitServerFrame } from "@/app/lib/server-frame-proof";
import { DEVICE_ADD_ACK_EVENT, deviceAddAckDetail } from "@/app/lib/device-pairing";
import { judgePairing, noteAskedMe } from "@/app/lib/pairing-offers";
import { askAccountTruth, askChildStillLinked, askGuardianStillLinked, askOwnGuardianSlots, askUntilAnswered } from "@/app/lib/account-truth";
import { logGuardianAnswerIn } from "@/app/lib/guardian-bridge-diag";
import { syncAccountFromServer } from "@/app/lib/child-account-sync";
import { memberListMayCarryMyName } from "@/app/lib/shared-contact-profiles";
import { askSpaceStanding } from "@/app/lib/space-truth";
import { getAccountPublicKeyJwk } from "@/app/lib/account-key";
// 925: Signatur der Rechte-Matrix — Empfangs-Gate für `customRoles`.
import { resolveIncomingRoleMatrix, canonicalRoleMatrix, founderOnlyRoleNames, roleMatrixSenderBehind } from "@/app/lib/space-role-matrix-signature";
import { resolveIncomingSpaceAlIdGrant } from "@/app/lib/space-al-id-grant";
// 1151: Empfangs-Gate für die FSK-Stufe des Hauses (Nachweis vom Gründer).
import { resolveIncomingSpaceFskGrant, canonicalFskLevels } from "@/app/lib/space-fsk-grant";
import { BackfillThrottle, SpaceVersionStore, boundedVersionMeta, sanitizeIncomingVersionMeta } from "@/app/lib/gossip";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { decideNotif } from "@/app/lib/notif-gate";
import { claimContactAddedNotice, showContactAddedNotice } from "@/app/lib/contact-added-notice";
import { answerContactRequest, postContactRequestNotice, requestActionsOn } from "@/app/lib/contact-request-notice";
import { postAppNotification } from "@/app/lib/app-notification";
import { answerSpaceReport, applyIncomingSpaceReport, applyIncomingSpaceReportAck, isSpaceReportAckMessage, isSpaceReportMessage, startSpaceReportResends, stopSpaceReportResends } from "@/app/lib/space-report-send";
import { targetForSpace } from "@/app/lib/notification-tap";
import { spaceEventAllowed, type SpaceEventClass } from "@/app/lib/menschen-rooms";
import { type P2PManager, FILE_REFUSED_EVENT, PAIR_PEER_PRESENT_EVENT, PAIR_REFUSED_EVENT } from "@/app/lib/p2p-manager";
import { endTryingForRoom } from "@/app/lib/delivery-refusal";
import type { AppToastInfo } from "@/app/components/AppToast";
import { createChildActionHandlers, type ChildActionsContext } from "@/app/hooks/use-child-actions";
import { ownAlIdAs, readNotifSettings, resolveContactRequestName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { onContactTargetOnline, flushContactOutbox, startContactRequestResends, stopContactRequestResends, learnPairedSignalBundle, onPairingAnswered, onPairPeerPresent, answerKnownContactRequest, sameDeviceKey, healAskOutcome, lockedChildTakesPairingFrom } from "@/app/lib/contact-pairing";
import { contactOutboxTargets, CONTACT_OUTBOX_CHANGED, CONTACT_OUTBOX_EXPIRED, CONTACT_OUTBOX_DROPPED, type ContactOutboxItem } from "@/app/lib/contact-outbox";
import { presenceWatchList } from "@/app/lib/presence-watch-list";
import { HOUSE_MEMBER_WATCH_CHANGED } from "@/app/lib/house-member-watch";
import { learnIdentityKeyFromPresence, getLearnedIdentityKey, isKeySelfCertifying, learnPresenceKeyAndSealCert, learnSealCert, tidyLearnedKeys } from "@/app/lib/learned-identity-keys";
import { getOwnSealCert, getOpeningKey, type SealCert } from "@/app/lib/device-seal-key";
import { decryptStringFromSender } from "@/app/lib/cross-owner-crypto";
import { provenAccountAnchor, provenAccountKey, carriedAccountAnchor } from "@/app/lib/account-key-cert";
import { signalingWsUrl } from "@/app/lib/server-base";
import { readLocal, readLocalList, writeLocal, placeLocal, localKey } from "@/app/lib/local-store";
import { markFounderGone, clearFounderGone } from "@/app/lib/space-founder-gone-status";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { lineBeat } from "@/app/lib/line-beat";
import { noteMembersDropped } from "@/app/lib/space-member-drop-diag";
import { noteProvenLine } from "@/app/lib/signal/line-wake";
import { logIncomingRoleGrants } from "@/app/lib/space-role-diag";

/**
 * 1297: Mindestabstand zwischen zwei Abrufen des eigenen Anfrage-Stands, wenn
 * währenddessen ein weiterer Anlass kam. Ein Weckruf im offenen Relay kostet
 * damit höchstens einen signierten Abruf alle zwei Sekunden.
 */
const JOIN_PULL_GAP_MS = 2000;

/** 2957cl: wait after an approval before asking the founder for a house state that has not come. */
const JOIN_FOUNDER_ASK_DELAY_MS = 4000;

const SUCCESSION_NOTICE_KEY = localKey("aregoland_succession_notices", {
  stays: "marker",
  why: "Einmal-Merker je Haus und Gründer: die Wechsel-Meldung wurde auf diesem Gerät gezeigt.",
});
const INVITE_HEARTBEAT_KEY = localKey("aregoland_invite_heartbeat", {
  stays: "transport",
  why: "Zeitpunkt des letzten Lebenszeichens dieses Geräts an die Einladungs-Liste des Servers.",
});

/**
 * 873i: Darf dieses HAUS-Ereignis eine sichtbare Meldung zeigen (und mit Ton)?
 *
 * Bündelt zwei Ebenen, die diese Stellen vorher BEIDE übersprangen — sie prüften
 * nur die Browser-Erlaubnis und umgingen damit sogar den Master-Schalter:
 *  1. global: Master-Push + Kategorie „Haus & Räume" + Ruhezeit (decideNotif),
 *  2. pro Haus: der Modus Alle / Nur Erwähnungen / Stumm (spaceEventAllowed).
 *
 * Der pro-Haus-Modus wird über den `muted`-Weg von decideNotif eingespeist —
 * damit gibt es genau EINE Stelle, die „zeigen ja/nein" entscheidet.
 */
function spaceDecision(spaceId: string | undefined | null, cls: SpaceEventClass = "important") {
  const modeBlocks = !!spaceId && !spaceEventAllowed(spaceId, cls);
  return decideNotif("spaces", { chatId: spaceId ?? null, muted: modeBlocks });
}

/**
 * 1171b / 2961at: New reports aimed at my role → one notice. Reports to the
 * moderators are „important" (873i): they pass „Nur Erwähnungen", not „Stumm".
 */
function announceNewReports(space: { id: string; name?: string }, added: readonly unknown[]): void {
  if (added.length === 0) return;
  const d = spaceDecision(space.id);
  if (!d.show) return;
  const title = space.name || 'Aregoland';
  const body = i18n.t('spaceInbox.reportNew', { count: added.length, name: title });
  postAppNotification(title, { body, tag: `space-report-${space.id}`, silent: !d.sound }, targetForSpace(space.id));
}

interface SpaceDeepLink {
  spaceId: string;
  tab?: string;
  channelId?: string;
  focusMessageId?: string;
}

type ScreenName =
  | "dashboard" | "profile" | "qrcode" | "settings" | "help"
  | "family" | "menschen" | "spaces" | "discover" | "chatConversation"
  | "groupProfile" | "cloud" | "calendar" | "weather" | "world" | "kreis" | "diary" | "money" | "passwords" | "cooking";

/**
 * Aufgabe 417n: Anzeige-Name eines (Familien-)Kontakts aus einem Share-Payload.
 * Ein echter Name gewinnt; die rohe Geräte-ID als „Name" gilt NICHT als Name
 * (ein Verwalter ohne gesetzten Namen trägt seine Geräte-ID als displayName) und
 * fällt auf die hübsche AL-ID zurück, erst zuletzt die Geräte-ID. Verhindert, dass
 * beim Verknüpfen (contact_reverse) und im „Familie hinzugefügt"-Toast die lange
 * Hex-Geräte-ID statt der AL-ID/Name beim Kind erscheint. Gleiche Logik wie der
 * family_contacts-Sync (auth_ok) in 417k.
 */
// Aufgabe 863: Der `space_sync`-Apply braucht jetzt eine asynchrone Signatur-
// Autorisierung (Rollen-Grants + Gründer-Wechsel prüfen). Damit zwei Voll-Syncs
// den localStorage-Stand nicht ineinander schreiben (Read-Modify-Write-Rennen,
// das die frühere rein-synchrone Verarbeitung nicht hatte), werden die Apply-
// Läufe hier serialisiert — einer nach dem anderen, wie zuvor. Jeder Lauf liest
// `aregoland_spaces` NACH seinen await-Punkten frisch, damit ein zwischenzeitlicher
// Fremd-Schreiber (z.B. `space_heir_accepted`) nicht überschrieben wird.
let spaceSyncApplyChain: Promise<void> = Promise.resolve();

function shareDisplayName(p: { deviceId: string; displayName?: string; al_id?: string }): string {
  const name = p.displayName?.trim();
  if (name && name !== p.deviceId) return name;
  return p.al_id?.trim() || p.deviceId;
}

export interface InboxListenerArgs {
  identity: UserIdentity | null;
  manager: P2PManager;
  triggerAccountAutoReset: () => void;
  updateContactStatus: (id: string, status: ContactStatus) => void;
  setToast: (toast: AppToastInfo | null) => void;
  setContactsVersion: (fn: (v: number) => number) => void;
  setChatListVersion: (fn: (v: number) => number) => void;
  setSpaceDeepLink: (link: SpaceDeepLink) => void;
  setCurrentScreen: (screen: ScreenName) => void;
  /** 363z: Öffnet den Antwort-Dialog zu einer eingehenden Kontakt-Anfrage (Toast-Tap). */
  openContactRequest: (deviceId: string) => void;
}

/**
 * Persistenter Inbox-Listener + Online-Presence.
 *
 * 1263b: Auto-Reconnect mit Exponential-Backoff. Wenn die Verbindung kappt
 * (Mobile-Background, Netz-Blip, Service-Worker-Interferenz), versucht der
 * Client 1s/2s/5s/15s/60s erneut (cap bei 60 s). Bei erfolgreichem Connect
 * joint `onopen` automatisch `inbox:<me>` neu. 379a: einen 24-h-Server-Puffer
 * gibt es nicht mehr — der Inbox-Join macht den Client nur wieder live
 * empfangsbereit (plus die separat in SQLite gehaltenen Sonderfälle wie
 * child_profile_sync / Anruf-Erlaubnis-Scheine); verpasste Inhalte holt der
 * Sender beim nächsten gemeinsamen Online-Fenster nach (Presence-Weckruf). Ein
 * visibilitychange-Listener triggert beim Foreground sofort einen Re-Check,
 * ohne auf den nächsten Backoff-Tick zu warten.
 */
export function useInboxListener(args: InboxListenerArgs) {
  const {
    identity, manager,
    triggerAccountAutoReset,
    updateContactStatus,
    setToast,
    setContactsVersion,
    setChatListVersion,
    setSpaceDeepLink,
    setCurrentScreen,
    openContactRequest,
  } = args;

  useEffect(() => {
    if (!identity) return;

    // 834c: Den Verwalter-Anker-Topf am gemeinsamen Geräte-Abgleich registrieren,
    // sobald eine Identität steht. Dieser Listener ist der Boot-Zeit-Konsument des
    // Ankers (das auth_ok-Gate weiter unten); damit ein Zweitgerät, das den QR nie
    // gescannt hat, den bezeugten Anker vom Erstgerät P2P lernt, muss der Satz als
    // Sync-Topf laufen. Idempotent (registerJsonArrayPot überschreibt denselben Topf).
    initGuardianAnchorSync();
    // 1725 (Karte 0.1.91): Kommt der Anker eines verworfenen Verwalters nach —
    // Abgleich vom Zweitgerät oder erneuter Scan —, ist er sofort wieder da.
    initGuardianDropRepair();
    // 1029: Dito für die Notiz „ein Gerät wurde aus dem Konto entfernt" — sie
    // soll auf ALLEN verbleibenden Geräten stehen, nicht nur auf dem, an dem
    // jemand das Entfernen ausgelöst hat (S6).
    initRemovedDeviceSync();
    // 1159: Dasselbe für „ein Gerät wurde aus der Ferne stillgelegt". Eigener
    // Topf statt eines Feldes am obigen: ein Gerät, das den neuen Wert noch
    // nicht kennt, läse eine Stilllegung sonst als Entfernung vor.
    initSuspendedDeviceSync();
    // 1817: Die reisende Zustell-Warteschlange. Was an einen anderen Menschen
    // hängt, liegt nicht mehr nur auf dem Gerät, das es angelegt hat — es reist
    // über denselben Abgleich, jedes eigene Gerät kann zustellen, und die
    // Quittung räumt es über die Lösch-Notizen überall. Der Umzug der alten,
    // geräte-lokalen Text-Warteschlange läuft direkt danach, einmal (**S15**).
    initDeliveryQueueSync();
    // 4301: from here on a burst of arrivals, receipts and deadlines writes the
    // queue once per two seconds, not once each (`delivery-queue.ts`).
    holdDeliveryWrites();
    // 4340: and a burst of receipts writes a chat's ticks once a second, not
    // the whole history once per receipt (`chats.ts`).
    holdStatusWrites();
    // 1834 (Card 0.89): das Sendungs-Buch — ob eine eigene Sendung angekommen
    // ist, reist auf die eigenen Geräte. Was zu keiner gezeigten Sendung mehr
    // gehört, fällt beim Start weg (**R6**), und zwar nur hier auf dem Gerät.
    initSendingLedgerSync();
    // Nicht im Start selbst: das Aufräumen liest jeden Verlauf einmal, und der
    // Start soll davon nichts merken (**P10**).
    // 4703z: one person, one chat — a second chat of a person folds into its one chat.
    const stopPersonChatFold = startPersonChatFold(whenCards, CONTACT_DEVICES_PROVEN_EVENT);
    const sendingSweepTimer = setTimeout(() => {
      // 3460: first the circle queues — an entry without a deadline gets one,
      // an entry towards a device outside its group goes. Then the ledger,
      // which keeps a record as long as one of its entries still waits.
      try {
        const kreis = sweepCirclePendingAtStart();
        if (kreis.removed + kreis.stamped > 0) console.info(`[3460] Kreis-Warteschlangen: ${kreis.removed} weg, ${kreis.stamped} mit Frist`);
      } catch { /* das Aufräumen darf nichts aufhalten */ }
      // 3897a: the ledger keeps what an appointment still shows, and a
      // Pinnwand, „Wer bringt was", poll, food offer, cost, budget or timetable record as long as its object stands —
      // those come from the core's cards module (card 0.134.5), so the
      // sweep waits for it.
      void whenCards().then(() => {
        try {
          const gefegt = sweepSendingLedgerAtStart();
          if (gefegt.removed + gefegt.folded > 0) console.info(`[1834] Sendungs-Buch: ${gefegt.removed} weg, ${gefegt.folded} zusammengelegt`);
        } catch { /* das Aufräumen darf nichts aufhalten */ }
        // 6897: and the keys of calls long over.
        try { sweepCallSenderKeys(loadSpaces().map((s) => s.id), readLocalList<string>(DELETED_KEY)); } catch { /* tidying holds nothing up */ }
        // 6930: and the learned keys of people nothing here names any more.
        try { tidyLearnedKeys(); } catch { /* tidying holds nothing up */ }
        // 7102: and delete requests of a house that are not for this device.
        try { dropForeignDeleteRequests(); } catch { /* tidying holds nothing up */ }
        // 6878: house files deleted for good are noted at the copies in the own cloud.
        try { noteAllGoneInHouses(); } catch { /* tidying holds nothing up */ }
        // 7012: and what older purges left of houses cleared here.
        void Promise.resolve().then(sweepClearedHouses).catch(() => { /* tidying holds nothing up */ });
      }, () => undefined);
    }, 15_000);
    // 1817p: Die Frist dieser Angabe ist die Verbindung selbst, kein Datum —
    // was zu niemandem mehr gehört, mit dem wir verbunden sind, fällt weg
    // (**R6**). Nur die Notiz; wartende Zustellungen nimmt allein das Entfernen
    // eines Menschen mit.
    const vergessen = pruneIntros(isRosterPeer);
    if (vergessen > 0) console.info(`[1817] ${vergessen} Vorstell-Notiz(en) ohne Verbindung weggeräumt`);
    const gehoben = migrateLegacyTextQueue() + migrateLegacyTaskQueue() + migrateLegacyCalendarQueue();
    if (gehoben > 0) console.info(`[1817] ${gehoben} wartende Nachricht(en) in den reisenden Topf gehoben`);
    // 4352b: the waiting files too — the old IndexedDB queue moves once.
    void migrateLegacyFileQueue().then((n) => {
      if (n > 0) console.info(`[4352b] ${n} wartende Datei(en) in den reisenden Topf gehoben`);
    }).catch(() => { /* IndexedDB unavailable — the old entries stay for the next start */ });
    // 4348: the circle queues (areas, shared meals) travel too — their old
    // device-local lists move once.
    const kreis = migrateLegacyCircleQueues();
    if (kreis > 0) console.info(`[4348] ${kreis} wartende Kreis-Sendung(en) in den reisenden Topf gehoben`);
    // 4349: the chat signals too (corrections, a pending „delete for both").
    // 4349b: and the history restore's old ask/yes outboxes.
    const chatSignale = migrateLegacyChatSignals() + migrateLegacyRestore();
    if (chatSignale > 0) console.info(`[4349] ${chatSignale} wartende Chat-Signal(e) in den reisenden Topf gehoben`);
    // 4349c: the old resync orders lie in the core's store — moved once its cards module stands.
    void migrateLegacyCalendarResync().then((n) => {
      if (n > 0) console.info(`[4349c] ${n} Termin-Rücklauf/-läufe in den reisenden Topf gehoben`);
    }).catch((err) => console.warn('[4349c] resync move failed', err));
    // 4350a: the old booking and absence outboxes of a Haus.
    // 4350b: and its room tasks.
    const hausSync = migrateLegacyBookingPending() + migrateLegacyAbsencePending() + migrateLegacyRoomTaskPending()
      // 4350c: and the household's shopping list.
      + migrateLegacyShoppingPending()
      // 4350d: and pocket money.
      + migrateLegacyPocketMoneyPending()
      // 4350e: and the family round.
      + migrateLegacyFamilyRoundPending();
    if (hausSync > 0) console.info(`[4350a] ${hausSync} wartende Haus-Buchung(en)/-Abwesenheit(en) in den reisenden Topf gehoben`);

    const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 15000, 60000] as const;
    // 3359: how long a refused session token waits before it may trigger the next fresh login.
    const TOKEN_RELOGIN_GAP_MS = 5 * 60_000;
    let unmounted = false;
    let currentWs: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    // 5346: the inbox line's own liveness beat, the mux's (card 4.65): a zombie
    // TCP socket stays OPEN for minutes and the server's ws.ping only cleans the
    // server side — without a client check the line stayed dead, unseen, on a
    // phone in the foreground (no visibilitychange), until TCP gave up.
    const INBOX_PING_INTERVAL_MS = 15_000;
    const INBOX_PONG_TIMEOUT_MS = 10_000;
    let beatTimer: ReturnType<typeof setInterval> | null = null;
    let pongTimer: ReturnType<typeof setTimeout> | null = null;
    let pongPending = false;
    // 3644: a login without our own proof on a touch-free key is tried again
    // on a timer (`unprovenReloginDelay`), not only at foreground or line drop.
    let unprovenRelogins = 0;
    let unprovenReloginTimer: ReturnType<typeof setTimeout> | null = null;
    let planUnprovenRelogin: (ws: WebSocket, sentProof: boolean, needsTouch: boolean) => void = () => {};
    // 1859: the key under which the server attests the frames it builds for
    // one connection (`server-frame-proof.ts`). One per socket, in memory only,
    // gone with the socket.
    const frameKeys = new WeakMap<WebSocket, { hex: string; key: Promise<CryptoKey> }>();
    // 2998: lines whose `auth` carried a proof. An `auth_ok` with
    // `proven:false` on such a line is a refusal, not a cancelled touch — the
    // notice must not ask for a confirmation that changes nothing.
    const authSentProof = new WeakSet<WebSocket>();
    // Aufgabe 287: Eigentümer-Nachweis für den WS-Handshake. Der zwischen-
    // gespeicherte Nachweis liegt seit 1378 in `@/app/auth/ownership-proof` —
    // einmal für die ganze App statt einmal je Leitungs-Sorte. Der Grund ist
    // derselbe wie vorher (bei einer WebAuthn-/Keystore-Identität kostet jede
    // Signatur ein Antippen), nur reicht ihn jetzt auch die gemeinsame
    // Signaling-Leitung mit — sonst käme beim Start eine zweite Abfrage dazu.

    const childActionsCtx: ChildActionsContext = {
      identity,
      manager,
      updateContactStatus,
      setContactsVersion,
      setChatListVersion,
    };
    const child = createChildActionHandlers(childActionsCtx);

    const handleOpen = async (ws: WebSocket) => {
      reconnectAttempt = 0;
      // 1301d: DER KONTAKT-STEMPEL DER VERLUST-SPERRE (574f, Schalter 2) steht
      // jetzt HIER — an unserer eigenen Leitung, die gerade aufgegangen ist.
      //
      // Er stand bis 1301d im `presence_update`-Zweig, und das war die falsche
      // Stelle: dieser Rahmen kommt über den offenen Relay, jeder kann ihn
      // schicken. Wer die Geräte-Kennung eines VERLORENEN Geräts kennt und
      // regelmäßig sendet, hielt damit dessen Verlust-Sperre offen — genau die
      // Sperre, die zuschlagen soll, wenn das Gerät nicht mehr beim Menschen ist.
      //
      // Diese Leitung geht nicht auf, weil ein Fremder etwas schickt: sie geht
      // auf, weil der Server UNS angenommen hat. Das ist der Unterschied zwischen
      // „es kam etwas an" und „wir hatten Kontakt".
      //
      // Was das kostet, offen gesagt: bleibt eine Leitung tagelang offen, ohne
      // je neu aufzugehen, wird hier auch nicht neu gestempelt. Die zweite Quelle
      // daneben ist die nachgewiesene `/whoami`-Antwort (`recordContact` in
      // `App.tsx`), die beim Start ohnehin läuft; für ein Gerät mit Zweitgerät
      // kommt `onPeerReachable` dazu. Der frühere Stempel kam häufiger — aber er
      // kam eben auch von Fremden.
      recordContact();
      // Auth-Handshake: Arego-ID + FSK + Kontakte in einer Nachricht
      const fskData = loadFsk();
      // 469: Der Online-Status ist als Funktion entfernt. Wir melden uns dem
      // Server immer als „versteckt" (hideOnlineStatus: true) — er broadcastet
      // also keine Präsenz an Beobachter. watchIds bleibt gesetzt: der Server
      // liefert daraus weiterhin im auth_ok die self-zertifizierenden Identitäts-
      // Schlüssel der Ziele (374) — nötig für Erstkontakt/Familien-Verschlüsselung.
      const hideOnline = true;

      // Aufgabe 287: Eigentümer-Nachweis für den WS-Handshake. Der Server gibt die
      // sensiblen Konto-Felder (is_child, guardians, linked_children inkl. Kind-
      // Namen, family_contacts) im auth_ok nur gegen diese Signatur heraus —
      // gleiche Bauart wie der /whoami-Nachweis aus 280 (Signatur über
      // `<id>auth<ts>`). Schlägt das Signieren fehl (z.B. WebAuthn-Touch
      // abgebrochen), melden wir uns ohne Nachweis an: die sensiblen Familien-
      // Felder bleiben aus — die App lädt sie dann über den signierten /whoami-
      // Pfad nach. Seit 1247 kommt über so eine Verbindung auch nichts zugestellt
      // an (`auth_ok.proven: false`, der stehende Hinweis zeigt es), und seit
      // 1377 fehlen `statuses`/`keys`: eine Auskunft über andere gibt es nur mit
      // Nachweis. Gelernte Schlüssel warten also bis zum nächsten nachgewiesenen
      // Login.
      // 2955: bound to this line — the server's nonce and the frame key below
      // are signed (`getLineProof`: session key, one touch for all lines;
      // legacy proof when the server gives no nonce).
      const authProof = await getLineProof(ws, identity, 'auth', frameKeys.get(ws)?.hex ?? '');
      if (ws.readyState !== ws.OPEN) return;
      if (authProof) authSentProof.add(ws);
      // 2952c: this device's seal certificate (keystore/passkey devices only),
      // handed by the server to askers that get our key (`sealCerts`). Not
      // covered by the line proof — receivers verify it on its own.
      const ownSealCert = getOwnSealCert();

      ws.send(JSON.stringify({
        type: 'auth',
        deviceId: identity.deviceId,
        displayName: identity.displayName,
        publicKeyJwk: identity.publicKeyJwk,
        fsk_stufe: fskData?.level ?? 0,
        // 371c: zusätzlich die Sender-Outbox-Ziele beobachten, damit der Server
        // den Presence-Weckruf auch für offline Kontakt-Anfragen schickt, sobald
        // das Ziel online geht (Wiederhol-Auslöser, kein neuer Server-Push).
        // 374: zusätzlich die Familien-Mitglieder (verknüpfte Kinder + eigene
        // Verwalter) beobachten — auch wenn sie nach Reinstall/Sync gerade noch
        // KEIN voller Kontakt sind. So liefert der Server ihren live, self-
        // zertifizierenden Identitäts-Schlüssel im Anwesenheits-Signal, der den
        // entfallenen Server-Schlüssel (Anker) ersetzt: der Verwalter lernt den
        // Kind-Schlüssel (Eltern→Kind-Verschlüsselung), das Kind den Verwalter-
        // Schlüssel — sobald beide online sind.
        // 812d: zusätzlich die ZWEITGERÄTE der eigenen Verwalter beobachten (aus
        // deren geteilter, geprüfter Geräte-Liste). Ohne sie erfährt das Kind nie,
        // wann der PC des Verwalters erreichbar ist — und eine für den PC wartende
        // Bridge-Meldung ginge nie raus. Kein neues Server-Wissen: dass diese Geräte
        // zum Verwalter gehören, weiß der Server ohnehin (er fächert selbst an sie auf).
        // 1377f: dieselbe Liste wie `update_presence` (`presenceWatchList`).
        ...presenceWatchList(),
        hideOnlineStatus: hideOnline,
        ...(authProof ?? {}),
        ...(ownSealCert ? { sealCert: ownSealCert } : {}),
        // 1859: this connection's key for server-attested frames. Only in the
        // signed `auth`, over TLS, to the server — nobody else ever sees it.
        // 7101: `takes` — this app answers `inbox_taken` (`inbox-taken.ts`).
        ...(frameKeys.get(ws) ? { frame_key: frameKeys.get(ws)!.hex, takes: true } : {}),
        // 1227c: in Tauri-Webview → Session als Aregoland-Desktop registrieren,
        // damit Cross-Device-Bridge-Anfragen anderer Geräte hier landen.
        ...(isAregolandDesktop() ? { client_type: 'aregoland-desktop' } : {}),
      }));

      // 1301o: Hier stand `installDesktopRelayHandler(ws)` — ein ZWEITER
      // `message`-Zuhörer an genau dieser Leitung, der an `handleMessage` und
      // damit am Riegel aus 1301a vorbeilief. Er ist ausgebaut, samt seinen vier
      // `desktop_relay_*`-Zweigen; es gab keinen Sender mehr (der server-seitige
      // Auslöser fiel mit 958c weg). Begründung am Ende von `tauri-bridge.ts`.
      //
      // `client_type: 'aregoland-desktop'` oben BLEIBT: daran erkennt der Server
      // ein Desktop-Gerät, und das braucht der lebende Weg (`desktop_cloud_relay`
      // über den Geräte-Kanal) weiterhin.

      // Inbox-Room joinen nach Auth
      ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${identity.deviceId}` }));
      // 3329az: a request of my own child that came over the guardian path while
      // I was offline is taken in now — only when I have children at all.
      if (loadLinkedChildren().length > 0 && !requiresTouchToSign(identity)) {
        void approveOwnChildrenJoinRequests(identity);
      }

      // 454cx (Hold-und-Pull, Kind-Seite): Kommt das Kind online, fragt es seine
      // Verwalter aktiv nach offenen Kontakt-Widerrufen. Der Verwalter relayed dann
      // seine gehaltenen Widerrufe für dieses Kind erneut — so greift ein Entzug,
      // den das Kind im Offline-Fenster verpasst hat, beim nächsten Online-Sein,
      // OHNE dass der Server etwas hält. Wirkt VOR dem Durchlassen eines Anrufs des
      // ggf. widerrufenen Kontakts (das Empfänger-Gate verwirft ihn, sobald das
      // child_contact_revoked verarbeitet ist). Reine Relay-Vermittlung.
      if (isChildAccount()) {
        // 483h (Hold-und-Pull, Kind-Seite): Auch nach offenen Verwalter→Kind-
        // Zustellungen fragen (Einstellungen/Kontakte/Kalender), die das Kind im
        // Offline-Fenster verpasst hat. Der Verwalter relayed seine gehaltene
        // Outbox für dieses Kind erneut — ganz ohne Server-Speicher.
        // 3329l: an JEDES bekannte Gerät der Verwalter, nicht nur an das
        // verankerte — ein Ja vom Zweitgerät (PC) wartet sonst bis zu 17 min
        // auf dessen eigenen Takt (`pullFromGuardians`, guardian-relay-outbox.ts).
        pullFromGuardians(identity.deviceId);
        // 1707: Und umgekehrt melden, was die Verwalter an diesem Gerät gesetzt
        // haben — ein Verwalter, der die letzte Meldung verpasst hat, weil er
        // nicht erreichbar war, bekommt sie so, sobald beide da sind.
        scheduleChildGuardianStateSend('connect');
        // 6682: people released before their answer was kept are asked once.
        void askOpenReleases(identity);
        // 1979f: Was ein Verwalter geschickt hat und diese Fassung nicht lesen
        // konnte, läuft noch einmal durch dieselbe Tür — nach einem Update wird
        // es so übernommen, auch wenn der Verwalter gerade nicht online ist.
        replayUnreadableGuardianSettings((frame) => child.handleChildSettingsUpdate(frame));
      }

      // 3791: Kalender-Abos in der App gibt es nicht mehr — der Haus-Kalender
      // liegt als `calendar.ics` am Knoten des Hauses. Was ein Gerät von davor
      // noch hält, wird hier geräumt (einmal wirksam, danach ein leerer Blick).
      // 4027: the end runs in the core's cards module — after it stands.
      void whenCards().then(() => { try { endInAppCalendarSubscriptions(); } catch { /* ignore */ } }, () => undefined);

      // Invite-Registry Heartbeat (alle 2 Tage)
      try {
        // Ueber `readLocal` (1409w): denselben Schluessel schreibt `writeLocal` zwei
        // Zeilen weiter — eine Sicht auf den Bestand, nicht zwei.
        const lastHb = readLocal('aregoland_invite_heartbeat');
        // 3359: below the level that makes invite codes (`space:create`) there
        // is nothing to keep alive — the server refused it at every start.
        if (hasFskFor('space:create') && (!lastHb || Date.now() - new Date(lastHb).getTime() > 2 * 24 * 60 * 60 * 1000)) {
          // 1137: signiert — der Server frischt nur noch die Codes auf, deren
          // Aussteller sich ausweist. Der Merker wird nur bei einer Antwort
          // gesetzt (Erfolg, oder 3359: der Server kennt eine niedrigere Stufe),
          // sonst verschliefe ein fehlgeschlagener Versuch die nächsten 2 Tage.
          sendInviteHeartbeat(identity.deviceId, { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk })
            .then(outcome => {
              if (outcome !== 'failed') writeLocal(INVITE_HEARTBEAT_KEY, new Date().toISOString());
              // 4007ag: the codes follow each own house's current join requirement
              // — also a change made while the server could not be reached.
              if (outcome === 'ok') {
                const auth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
                for (const s of loadSpaces()) {
                  if (s.founderId !== identity.deviceId) continue;
                  void setInviteJoinIdentity(s.id, s.joinIdentityRequirement ?? 'displayName', identity.deviceId, auth);
                }
              }
            })
            .catch(() => {});
        }
      } catch { /* ignore */ }

      // 1220 (Abholen): Beitritts-Antworten holen, die beim Haus auf dieses
      // Gerät gewartet haben. Bis 1220 wurde eine Zusage GENAU EINMAL zugestellt
      // — war das Gerät in dem Moment aus, war sie für immer weg. Jetzt bleibt
      // sie beim Server liegen, und hier wird sie abgeholt: „wenn ein Nutzer
      // vorbei kommt, sieht sein Gerät das und aktualisiert alles" (Aras).
      //
      // Genau hier und nicht im Haus-Bildschirm: Vorbeikommen heißt, dass die
      // App läuft und verbunden ist — nicht, dass jemand zufällig die Haus-Suche
      // öffnet. Dieselbe Stelle, an der schon die Kind-Seite ihre verpassten
      // Verwalter-Zustellungen nachzieht (454cx/483h).
      //
      // Seit 1297 ist das der EINZIGE Weg ins Haus: auch eine live gemeldete
      // Antwort wird nur noch abgeholt (`pullJoinResponses`), weil der Rahmen
      // im offenen Relay von jedem kommen kann. Der 1157-Riegel greift
      // unverändert: ohne eigene Marke wird auch eine abgeholte Antwort nicht
      // angewendet. Quittiert wird erst nach dem Anwenden.
      pullJoinResponses();
    };

    /**
     * 1536: `auth` ist die vom Umschlag BEGLAUBIGTE Absender-Kennung — und sie
     * reist bewusst AUSSERHALB der Nachricht. Ein Feld im Rumpf wäre kein
     * Nachweis: der Server stellt einen Klartext-`space_sync` als
     * `{type:'space_sync', ...payload}` zu, ein Absender könnte sich also jedes
     * Rumpf-Feld selbst geben (**S17**). Ein Parameter dieser lokalen Funktion
     * ist von der Leitung aus nicht erreichbar. Wer hier nichts mitgibt —
     * `ws.onmessage` und die zwei Beitritts-Antworten — hat keinen beglaubigten
     * Absender, und das heißt „keinen", nicht „unbekannt".
     */
    /**
     * 1301b: Der eine Weg, auf dem dieses Gerät ein Konto-Ende ANNIMMT — und er
     * führt über den Server, nicht über die Leitung. Beide Lösch-Rahmen laufen
     * hier zusammen, damit es genau eine Stelle gibt, an der `wipeLocalAccount`
     * von außen angestoßen werden kann.
     */
    const bestaetigeKontoEnde = async () => {
      const id = identity;
      if (!id) return;
      const wahrheit = await askAccountTruth(id);
      if (wahrheit.status !== 'deleted') {
        console.warn('[1301b] Lösch-Rahmen verworfen — der Server führt dieses Konto weiter', wahrheit.status);
        return;
      }
      triggerAccountAutoReset();
    };

    /**
     * 3301 (H3): ONE inbox, several identities. Everything from here to the end
     * of `handleMessage` acts as one identity — `identity` below is the
     * factory's parameter. The line's own identity (the page's) gets the
     * instance that runs every branch; each further identity of this device
     * (a profile in a Haus) gets an instance of its own, fed by
     * `registerIdentityInbox` with the frames the server tags for it, and it
     * runs only the Haus branches ({@link IDENTITY_INBOX_TYPES}) — child,
     * guardian, contact, device and account frames are the page's alone.
     * Every Haus branch thereby signs, decrypts, pulls and answers as the
     * identity the Haus knows the person as.
     */
    const makeIdentityInbox = (identity: UserIdentity, furtherId: string | null) => {
    const lineOwner = furtherId === null;
    /**
     * 1301e: Bin ich der Gründer dieses Hauses? Gefragt wird der eigene
     * Hausstand — die einzige Quelle, die ein Fremder nicht beschreiben kann.
     * Fehlt das Haus lokal, lautet die Antwort nein: über ein Haus, das dieses
     * Gerät nicht kennt, hat es auch nichts zu entscheiden.
     */
    const istEigenesHausAlsGruender = (spaceId: unknown, myId: string | undefined): boolean => {
      if (typeof spaceId !== 'string' || !spaceId || !myId) return false;
      try {
        const alle: unknown = JSON.parse(readLocal('aregoland_spaces') ?? '[]');
        if (!Array.isArray(alle)) return false;
        // 3510ab: any device of the founder (the server wakes all of them).
        return alle.some((sp: any) => sp?.id === spaceId && isFounderDevice(sp, { deviceId: myId }));
      } catch {
        return false;
      }
    };

    /**
     * 343a: An incoming contact request, shown to the human — or, on a locked
     * child account, handed to the guardians. 1859: one place for the two ways a
     * request arrives: a `contact_request`, and a pairing without evidence that
     * the server would have let through as a request.
     */
    /**
     * 5734/4936bn — do I still hold this sender as a contact (page or this
     * profile)? A held entry counts; if it carries a key, that key must be the
     * sender's. 4936bn on dev: B held A (mutual) with an entry WITHOUT a stored
     * key (a pair made by redeeming A's code), and the old test — a stored key
     * equal to the sender's — read that as „not held", so neither the heal ask
     * nor the 5734 request was ever answered. The sender id is self-certifying
     * and was checked against `key` before this is asked, so the entry's id is
     * proof enough; a stored key is a second lock where there is one.
     */
    const holdsContact = (deviceId: string, key: JsonWebKey, profile: string | null): boolean => {
      if (profile) {
        const c = findIdentityContact(profile, deviceId);
        return !!c && (!c.publicKeyJwk || sameDeviceKey(c.publicKeyJwk, key));
      }
      if (getContactStatus(deviceId) === 'removed') return false;
      const c = loadContacts().find((x) => x.deviceId === deviceId);
      return !!c && (!c.publicKeyJwk || sameDeviceKey(c.publicKeyJwk, key));
    };

    /**
     * 6805: a sender whose identity key opens no seal (hardware, passkey) names
     * in its sealed part the key that does. Learned (checked against its
     * identity key) where I answer or keep it, never for one that is dropped —
     * else my name in the answer reached it unreadable.
     */
    const learnSenderSeal = async (p: ContactSharePayload): Promise<void> => {
      if (p.sealCert) await learnSealCert(p.deviceId, p.publicKeyJwk, p.sealCert).catch(() => false);
    };

    const showContactRequest = async (p: ContactSharePayload, displayName: string, alId: string | undefined, houseId: string | null = null): Promise<void> => {
      // 437: Bereits gegenseitiger Kontakt → keine (Rück-)Anfrage nötig.
      // Muss VOR dem FSK-Bridge-Zweig stehen, sonst meldet ein gelocktes
      // Kind das Echo (die Gegenseite schickt nach dem beidseitigen
      // Verbinden ihrerseits eine Kontakt-Anfrage zurück) erneut an seine
      // Verwalter — eine Doppel-Anfrage in der Verwalter-Inbox.
      // 3301 (H4d): a request to a profile is judged by the profile's contacts.
      // 5734: …but not dropped. The sender asks because HIS app does not list
      // me any more — dropped, the pair stayed one-sided for good. A sender I
      // hold with the same key gets the answer an acceptance gives (a pairing
      // back, at most once an hour). The id is self-certifying (checked before
      // this call), so the key comparison is a second lock, not a branch.
      // 7091: so is a request from another device of a person I hold — their
      // devices share the waiting job, and the one I accepted may not be this one.
      if (holdsContact(p.deviceId, p.publicKeyJwk, furtherId) || contactRequestKin(p, furtherId ?? undefined).held) {
        await learnSenderSeal(p);
        removeContactRequest(p.deviceId, furtherId ?? undefined);
        if (await answerKnownContactRequest(identity, p.deviceId, p.publicKeyJwk, furtherId ?? undefined, Date.now(), !!houseId)) {
          console.warn('[5734] request from a held contact — one-sided pair, pairing sent back');
        }
        return;
      }
      // 5734: a „mutual" mark with no contact entry behind it is the other
      // broken half (the entry went, the mark stayed) — that request is shown,
      // not dropped: dropping it was the second way a pair never healed.
      if (furtherId && findIdentityContact(furtherId, p.deviceId)) return;
      const anfrageId = contactRequestEntryId({ deviceId: p.deviceId, ...(furtherId ? { identityId: furtherId } : {}) });
      // 1377f: Ohne Grund für das Paar hält die App des Absenders eine
      // Anfrage bis zu 30 Tage und schickt sie einmal am Tag wieder — sie
      // erfährt ja nicht, ob sie ankam (und soll auch nicht erfahren, ob sie
      // abgelehnt wurde, P9). Eine hier abgelehnte Anfrage wird darum still
      // übergangen, und eine schon wartende nicht noch einmal gemeldet.
      if (isBlockedPersonAsking(alId)) return;
      const accountKey = provenAccountKey(p);
      if (isContactRequestDeclined(anfrageId, Date.now(), accountKey)) return;
      const anfrageWartetSchon = !!getContactRequest(anfrageId);

      // FSK-Treppe (343d / 437i): Auf Kind-Konten richtet sich die eingehende
      // Anfrage nach der FSK-Stufe.
      // • FSK 0/6 (isChildLocked): Die Anfrage wird dem Kind NICHT angezeigt,
      //   sondern an die Verwalter weitergereicht (Bridge, 302 — Verwalter
      //   entscheidet Ja/Nein).
      // • FSK 12: nicht mehr gelockt (437i) — das Kind entscheidet selbst
      //   (fällt durch zur normalen Anzeige unten); der Verwalter erfährt
      //   davon nichts (3023, Aras 3022 Q27).
      // • FSK 16+: kein Hardlock — normale Anzeige, Verwalter nicht involviert.
      if (isChildLocked()) {
        // 3404i: „Nachrichten von Unbekannten" vom Verwalter aus → die Anfrage
        // geht nirgends hin, weder an den Verwalter noch auf dieses Gerät.
        if (isChildStrangersOff()) return;
        // 6660w: out of a house a child below 12 gets no requests, and neither
        // do the guardians — the sender read the same refusal as from anyone.
        if (houseId && shouldDropContactRequestFrom(p.deviceId, houseId)) return;
        // 437: 'connect' — eine Kontakt-Anfrage ist „möchte sich verbinden",
        // nicht „hat versucht zu erreichen". Die Verwalter-Inbox zeigt damit
        // die treffende Formulierung; angenommen wird über denselben
        // signierten approve-contact-Pfad.
        // 6660: the guardian's yes is the answer to this — nothing is asked back then.
        if (!furtherId) noteAskedMe(p.deviceId);
        await learnSenderSeal(p);
        forwardStrangerRequestToGuardians({
          fromDeviceId: p.deviceId,
          fromDisplayName: wireName(displayName),
          ...(alId ? { fromAlId: alId } : {}),
          fromPublicKeyJwk: p.publicKeyJwk,
          kind: 'connect',
        }, Date.now(), accountKey);
        return;
      }

      // 2952jn: der Schalter für Kontakt-Anfragen aus → eine Anfrage von einem Nicht-Kontakt
      // (Empfehlung, Haus-Mitgliederliste, …) fällt still weg, wie bei einem
      // Block. Gilt für beide Wege hierher (`contact_request` und die Kopplung
      // ohne Nachweis). Der Server hat vorher schon offen abgesagt (6660w).
      // 6660 (rule 277): somebody who stands in a group with me is no stranger —
      // by my own member lists, not by anything the frame says.
      // 3481: on a test device, another role's request is no stranger's.
      // 6660w: `houseId` — the house the request came out of decides, else the
      // switch for recommendation and link.
      if (shouldDropContactRequestFrom(p.deviceId, houseId)
        && !(identity && sharesGroupWith(p.deviceId, identity.deviceId))
        && !(await isTestPartnerDevice(p.deviceId))) return;

      // Before the request can be answered: „Annehmen" seals my name at once.
      await learnSenderSeal(p);
      // 7091: the person's other device asked already — its row stands for the
      // person. Read right before the write: both copies arrive within milliseconds.
      if (contactRequestKin(p, furtherId ?? undefined).waiting.length) return;
      addContactRequest({
        deviceId: p.deviceId,
        displayName: wireName(displayName),
        publicKeyJwk: p.publicKeyJwk,
        receivedAt: Date.now(),
        ...(alId ? { alId } : {}),
        // 454k: das Bundle des Anfragenden mit der Anfrage aufheben; beim
        // ANNEHMEN wird daraus die geprüfte Signal-Linie aufgebaut.
        ...(p.signalBundle ? { signalBundle: p.signalBundle } : {}),
        // 635 (Schicht 2): Konto-Schlüssel mit aufheben; beim ANNEHMEN per
        // TOFU an den Kontakt binden (stabiler Identitäts-Anker).
        // 1559: die NACHWEISE reisen mit, sonst wäre der Anker beim
        // Annehmen nicht mehr prüfbar. Geprüft wird dort, wo gebunden wird
        // (App.tsx, `handleAcceptContactRequest`) — hier liegt er nur.
        // Aufgezählt wird in `carriedAccountAnchor` und nicht hier: von
        // Hand aufgezählt sieht ein halber Nachweis vollständig aus.
        ...carriedAccountAnchor(p),
        // 3301 (H4d): asked of a profile — answered as it.
        ...(furtherId ? { identityId: furtherId } : {}),
        // 6682bp: the answer to a request out of a house may wait on the relay.
        ...(houseId ? { fromHouse: true } : {}),
      });
      setContactsVersion((v) => v + 1);
      setChatListVersion((v) => v + 1);
      if (anfrageWartetSchon) return; // 1377f: dieselbe Anfrage — kein zweiter Hinweis

      // 363z: Echten Namen zeigen (nie die nackte ID) und den Toast
      // antippbar machen — Tap öffnet den Antwort-Dialog (vorher passierte
      // beim Antippen nichts).
      const reqName = resolveContactRequestName({ deviceId: p.deviceId, displayName, alId });
      const reqText = i18n.t('contactRequest.incomingToast', { name: reqName });
      // 3328k: with „Anfragen in der Meldung beantworten" on, the toast carries
      // Annehmen/Ablehnen (the host adds „Öffnen" for onClick, 0.1.20); off, a
      // tap opens the request as before. Blockieren stays in the request sheet.
      setToast({
        text: reqText,
        type: 'info',
        onClick: () => openContactRequest(anfrageId),
        ...(requestActionsOn() ? {
          actions: [
            { label: i18n.t('common.accept'), onAction: () => answerContactRequest(anfrageId, 'accept') },
            { label: i18n.t('common.reject'), onAction: () => answerContactRequest(anfrageId, 'reject') },
          ],
        } : {}),
      });
      if (readNotifSettings().push) void postContactRequestNotice(anfrageId, reqText);
    };

    /**
     * 6682bj (4.132): a request that waited on the relay mailbox. Its author's
     * signature and their place in the house are checked before
     * (`contact-request-mail.ts`); from here on it passes the same gates as one
     * from the line.
     */
    const showMailedRequest = async (r: MailedRequest): Promise<void> => {
      const p = decodePayload(r.payload);
      if (!p || p.exp < Date.now() || isBlocked(p.deviceId)) return;
      if (!(await isKeySelfCertifying(p.deviceId, p.publicKeyJwk))) return;
      if (r.seal_cert) p.sealCert = r.seal_cert as SealCert;
      await showContactRequest(p, p.displayName, normalizeAlId(p.al_id) ?? undefined, r.space_id);
    };

    /**
     * A pairing taken in: the frame `sym_pairing` from the line, or one that
     * waited on the relay mailbox (`mailed`, 6682bp: the answer to a request of
     * mine out of a house; its author's signature is checked before,
     * `contact-request-mail.ts`). Up to its first await it runs at once.
     */
    const takePairing = async (msg: { payload: string; sealed?: unknown; request_allowed?: unknown; seal_cert?: unknown }, mailed = false): Promise<void> => {
      // FSK hard lock (4.9): a pairing never connects a locked child by
      // itself — except with a person the guardian approved (or a guardian
      // itself, 5734): the approval stands, only the contact entry went;
      // the pairing is that person's answer to the child's own request and
      // still needs the evidence below. Without it a locked child that
      // lost an approved contact could never get it back.
      // 7124: anyone else's goes to the guardians (`forGuardians` below).
      const p = decodePayload(msg.payload);
      // 4936bm: every exit of this branch is a „Zustellung" line — the
      // production build drops console.*, and P244 stayed red with no way
      // to see where a pairing ended on the receiving side.
      const pairDiag = (ev: string, detail = '') =>
        logDiag('delivery', `pairing ${ev}`, `from=${shortId(p?.deviceId ?? '-')}${detail ? ' ' + detail : ''}`);
      if (!p || p.exp < Date.now()) { pairDiag('dropped', 'why=expired'); return; }
      const forGuardians = !lockedChildTakesPairingFrom(p.deviceId);
      if (isBlocked(p.deviceId)) { pairDiag('dropped', 'why=blocked'); return; }
      if (isNonceUsed(p.n)) { pairDiag('dropped', 'why=nonce-used'); return; }
      if (!mailed) markNonceUsed(p.n); // a mailed one only once it is through: its parcel comes again after a failure
      // 3328: is this person new to me? Asked NOW, before the awaits below —
      // resent copies arrive while the first is still being decrypted.
      const noticeDue = !forGuardians && claimContactAddedNotice(p.deviceId, furtherId);

      // 366x: Name + AL-ID des Absenders stecken im für mich verschlüsselten
      // `sealed`-Blob (Server sah nur Ciphertext, der Payload trägt keinen
      // Namen mehr). Entschlüsseln; fällt auf den Payload-Klartext zurück
      // (Alt-Client ohne Blob oder fehlender Private-Key).
      const symSealedRaw = msg.sealed;
      const symSealed = typeof symSealedRaw === 'string' ? symSealedRaw : null;
      // 454r: ID↔Schlüssel-Bindung nachrechnen, bevor der Kontakt
      // gespeichert wird. Ein bösartiger Server könnte sonst ein
      // Sym-Pairing mit echter ID, aber fremdem Schlüssel ausliefern.
      if (!(await isKeySelfCertifying(p.deviceId, p.publicKeyJwk))) {
        console.warn('[454r] sym_pairing: Kontakt-Schlüssel passt nicht zur Arego-ID — verworfen');
        pairDiag('dropped', 'why=key-not-self-certifying');
        return;
      }
      if (mailed && msg.seal_cert) p.sealCert = msg.seal_cert as SealCert; // sealed whole: it stands beside the payload
      let displayName = p.displayName;
      let alId = normalizeAlId(p.al_id) ?? undefined;
      // 1859: the proof of a redeemed code travels in the same sealed part.
      let pairingProofRaw: unknown = null;
      // 4936ax: a heal ask (`sendHealAsk`) — answered only by a side that still holds the sender.
      let healAsk = false;
      const openingKey = getOpeningKey(identity);
      if (symSealed && openingKey) {
        try {
          const json = await decryptStringFromSender(
            openingKey, identity.deviceId, symSealed,
          );
          const parsed = JSON.parse(json) as { displayName?: unknown; al_id?: unknown; pairing_proof?: unknown; heal_ask?: unknown; seal_cert?: unknown };
          if (typeof parsed.displayName === 'string' && parsed.displayName) displayName = parsed.displayName;
          alId = normalizeAlId(parsed.al_id) ?? alId;
          pairingProofRaw = parsed.pairing_proof;
          healAsk = parsed.heal_ask === true;
          if (parsed.seal_cert) p.sealCert = parsed.seal_cert as SealCert;
        } catch { pairDiag('seal unreadable'); }
      }

      // 1859: WHY may this sender become a mutual contact? Either he proves
      // the secret of one of my codes, or I asked exactly him — the frame
      // itself is the server's (the gate let only an attested one in).
      // Neither: no connection. A sender who is already a contact changes
      // nothing here (his name and anchor are not the frame's to rewrite);
      // anybody else becomes at most a REQUEST — the one way a pairing
      // from an older app still arrives visibly instead of connecting one
      // side only — and only if the server says a request would have got
      // through (block, "no requests from strangers").
      const evidence = identity ? await judgePairing(p.deviceId, identity.deviceId, pairingProofRaw, Date.now(),
        furtherId ? identityContactRemovedAt(furtherId, p.deviceId) : contactRemovedAt(p.deviceId)) : 'none';
      pairDiag('in', `evidence=${evidence} heal=${healAsk ? 1 : 0} sealed=${symSealed ? 1 : 0} key=${openingKey ? 1 : 0} allowed=${msg.request_allowed === true ? 1 : 0}`);
      if (healAsk) {
        // 4936ax (P244): the sender asked me (its request may have been
        // dropped at my switch) and has lost me. Held with the same key
        // → answered as 5734 answers a request, a pairing back, at most
        // once an hour — whatever the evidence says: 4936bc, a pair made
        // by MY redeeming his code leaves an „asked" note here for 8 days
        // (`EVIDENCE_MS`), and the normal path below then only re-saved
        // him and answered nothing. Not held: dropped unseen (never a
        // request row, so the request switches still
        // holds), unless it proves one of my codes. 6853: my own earlier
        // ask is no such proof — it made a contact on this side only.
        // 6660 (rule 277): from a co-member of a group it is the contact
        // request my switch kept back at the server — shown like any other.
        const outcome = healAskOutcome(
          holdsContact(p.deviceId, p.publicKeyJwk, furtherId) || !!contactRequestKin(p, furtherId ?? undefined).held, evidence,
          !!identity && sharesGroupWith(p.deviceId, identity.deviceId),
        );
        if (outcome === 'answer') {

          await learnSenderSeal(p);
          removeContactRequest(p.deviceId, furtherId ?? undefined);
          const answered = await answerKnownContactRequest(identity, p.deviceId, p.publicKeyJwk, furtherId ?? undefined);
          pairDiag('heal', answered ? 'answered' : 'not-answered (hour gap or send failed)');
          return;
        }
        pairDiag('heal', `not-held status=${getContactStatus(p.deviceId) ?? '-'} entry=${loadContacts().some((c) => c.deviceId === p.deviceId) ? 1 : 0}`);
        if (outcome === 'request') {
          await showContactRequest(p, displayName, alId);
          return;
        }
        if (outcome === 'drop') return;
      }
      if (evidence === 'none') {
        const known = furtherId
          ? !!findIdentityContact(furtherId, p.deviceId)
          : loadContacts().some((c) => c.deviceId === p.deviceId) && getContactStatus(p.deviceId) !== 'removed';
        if (known) {
          console.warn('[1859] sym_pairing ohne Nachweis von einem Kontakt — nichts geändert');
          pairDiag('kept', 'why=no-evidence-known');
          // 6682: a pairing without the heal mark comes from a side that has stored me.
          if (!furtherId && holdsContact(p.deviceId, p.publicKeyJwk, furtherId)) noteReleaseAnswer(p.deviceId, 'accepted');
          return;
        }
        if (msg.request_allowed !== true) {
          console.warn('[1859] sym_pairing ohne Nachweis verworfen');
          pairDiag('dropped', 'why=no-evidence-switch');
          return;
        }
        await showContactRequest(p, displayName, alId);
        return;
      }
      // 7124: the sender redeemed this child's code. It was dropped here
      // unsaid: the other side read „Kontakt wurde hinzugefügt", the
      // guardian heard nothing. Now it is the contact request it amounts
      // to — `showContactRequest` hands it to the guardians, whose yes
      // connects both sides (4.31).
      if (forGuardians) {
        pairDiag('to guardians', `evidence=${evidence}`);
        await showContactRequest(p, displayName, alId);
        return;
      }
      await learnSenderSeal(p);

      // 343a: Eine etwaige offene Kontakt-Anfrage von dieser Person ist mit
      // dem Sym-Pairing erledigt (z.B. beide haben sich gegenseitig angefragt).
      removeContactRequest(p.deviceId, furtherId ?? undefined);

      // 3301 (H4d): the pairing answers a PROFILE — the peer becomes the
      // profile's contact and conversation, never the page's.
      if (furtherId) {
        saveIdentityContact({
          identityId: furtherId,
          deviceId: p.deviceId,
          displayName,
          publicKeyJwk: p.publicKeyJwk,
          addedAt: new Date().toISOString(),
          ...(alId ? { alId } : {}),
          ...(await provenAccountAnchor(p)),
        }, [identity.deviceId]);
        onPairingAnswered(p.deviceId, furtherId);
        void learnPairedSignalBundle(p);
        const ridP = deriveRoomId(identity.deviceId, p.deviceId);
        const rowP = identityChatRowFor(ridP, displayName);
        if (rowP && !loadPersistedChats().some((c) => c.id === rowP.id)) {
          savePersistedChat({ ...rowP, time: clockStamp(), sortKey: Date.now() });
        }
        manager.ensureFreshConnection(ridP);
        setContactsVersion((v) => v + 1);
        setChatListVersion((v) => v + 1);
        if (noticeDue) showContactAddedNotice(p.deviceId, displayName, setToast, { systemNotification: false, furtherId, alId });
        return;
      }
      // 343b: Ebenso eine offene Empfehlung dieser Person — wer jetzt verbunden
      // ist, braucht die „Empfehlung"-Karte in der Liste nicht mehr.
      removeContactShare(p.deviceId);

      const pairSaved = saveContact({
        deviceId: p.deviceId,
        displayName,
        publicKeyJwk: p.publicKeyJwk,
        addedAt: new Date().toISOString(),
        ...(alId ? { alId } : {}),
        // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
        // 1559: nur den BEWIESENEN — siehe `provenAccountAnchor`.
        ...(await provenAccountAnchor(p)),
      });
      pairDiag(pairSaved ? 'saved' : 'save refused', `evidence=${evidence}`);
      updateContactStatus(p.deviceId, 'mutual');
      // 1377f: Das ist die Antwort des Ziels — es trägt mich als Kontakt.
      // Meine Kopplung und meine Anfrage an es sind damit erledigt, auch
      // wenn der Server nie gesagt hat, ob sie ankamen.
      onPairingAnswered(p.deviceId);
      if (pairSaved) noteReleaseAnswer(p.deviceId, 'accepted');
      // 454k: geprüfte Signal-Linie aus dem mitgereisten Bundle lernen,
      // sobald der Kontakt gegenseitig ist (rein lokal; sichtbare 454g-
      // Ausnahme, falls kein/ungültiges Bundle).
      void learnPairedSignalBundle(p);

      const rid = identity ? deriveRoomId(identity.deviceId, p.deviceId) : null;
      if (rid) {
        const existing = loadPersistedChats().find((c) => c.id === p.deviceId);
        if (!existing) {
          savePersistedChat({
            id: p.deviceId, name: displayName, avatarUrl: '',
            isGroup: false, lastMessage: '', roomId: rid,
            time: clockStamp(),
            sortKey: Date.now(), unreadCount: 0,
          });
        }
        manager.ensureFreshConnection(rid);
      }

      setContactsVersion((v) => v + 1);
      setChatListVersion((v) => v + 1);

      // 3328: once per person — see contact-added-notice.ts.
      if (noticeDue) showContactAddedNotice(p.deviceId, displayName, setToast, { alId });
      if (mailed) markNonceUsed(p.n);
    };

    /**
     * 1297: Eine Beitritts-Antwort ANWENDEN — und das tut allein, was der Server
     * auf die EIGENE, signierte Frage hin herausgibt (`fetchOwnJoinRequests`,
     * `GET /join-requests/mine`). Keine Leitung erreicht diese Funktion: der
     * `join_response`-Rahmen im Inbox-Zweig ist nur noch ein Weckruf
     * (`pullJoinResponses`), sein Inhalt wird nicht gelesen.
     *
     * DER BEFUND (1293b, gemessen). Jeder Fremde kann ohne Anmeldung
     * `inbox:<Kennung>` beitreten und einen beliebigen Rahmen schicken, den der
     * Relay wörtlich durchreicht — an der Adressaten-Prüfung von
     * `/join-request/respond` (1157) vorbei. Bis hierher entschied darum der
     * Rahmen, ob die Marke fällt (`reject`), wer als Gründer im Haus steht und
     * wie es heißt (`approve`) — wer die Geräte-Kennung und ein gerade
     * angefragtes Haus kannte, kam durch (**S13**).
     *
     * WARUM DIE SERVER-ZEILE TRÄGT. Seit 1220 bleibt die Antwort in
     * `join_requests` liegen, bis der Antragsteller quittiert, und hineingeschrieben
     * hat sie nur, wer als Gründer signiert hat UND Adressat der offenen Anfrage
     * ist. Nach einer Gründer-Übergabe wandert die Zeile mit (`UPDATE
     * join_requests SET gruender_id`) — die Antwort des Erben steht also genauso
     * dort, mit SEINER Kennung. Beides gilt damit zugleich: der Erbe darf
     * antworten, ein Fremder kann weder Gründer noch Namen setzen noch die Marke
     * fällen. Name, Beschreibung und Gründer-Name kommen nur noch aus dem für
     * dieses Gerät versiegelten Blob der Zeile oder aus der eigenen Marke; die
     * Klartext-Felder des Live-Rahmens gibt es hier nicht mehr. Die Vorlage ist
     * bis zum Voll-Sync des Gründers die Voreinstellung. Gegen einen
     * übernommenen Server schützt das nicht (**S9**).
     */
    const applyServerJoinResponse = (msg: WaitingJoinResponse) => {
      // Aufgabe 1157: Eine Zusage zählt nur, wenn wir selbst gefragt haben. Der
      // Beleg liegt auf diesem Gerät: die offene Anfrage, die wir beim Absenden
      // hinterlegt haben (`savePendingRequest` — der eigene Weg wie auch der
      // über den Verwalter). Gibt es sie nicht, war es nie unsere Anfrage:
      // still verwerfen, kein Haus, keine Meldung.
      //
      // 1211: Beim Kind unter FSK 12 entsteht die Marke erst mit der
      // signierten Verwalter-Zustimmung — beim Server steht seine Anfrage
      // aber schon, seit der Verwalter zugestimmt hat. In diesem Fenster
      // kann eine ECHTE Zusage ein Gerät ohne Marke treffen. Sie bleibt beim
      // Server liegen (1220, nicht quittiert); gehalten wird hier, DASS eine
      // wartet, und die Zustimmung holt sie dann ab (`pullJoinResponses`).
      // Gehalten wird nur, was zu einem eigenen Beitritts-Wunsch dieses Geräts
      // passt — und der Wunsch schaltet nichts frei, er begrenzt nur, was
      // liegen bleibt.
      if (!loadPendingRequests().some(r => r.space_id === msg.space_id)) {
        if (hasSpaceJoinWish(msg.space_id)) holdJoinResponse(msg.space_id, { ...msg });
        return;
      }
      // 1220: Quittieren, dass diese Antwort verarbeitet ist — dann räumt der
      // Server seine Zeile weg („abgeholt heißt weg"). Seit 1297 gibt es nur
      // noch den abgeholten Weg — auch eine live gemeldete Antwort wird erst
      // abgeholt (`pullJoinResponses`). Bewusst erst NACH dem Anwenden (unten, an jedem Ausgang) — quittierten wir vorher,
      // wäre die Antwort bei einem Absturz dazwischen wieder für immer weg,
      // also genau der Fehler, den 1220 zumacht. Ein fehlgeschlagenes
      // Quittieren ist folgenlos: die Zeile bleibt bis zur Frist liegen und
      // die Antwort kommt noch einmal — das Anlegen des Hauses prüft ohnehin,
      // ob es schon da ist.
      // 1291: Das Pre-Key-Bündel des Antwortenden lernen — die Gegenrichtung
      // zu dem, das mit der Anfrage hinausging. Erst mit beiden kann
      // zwischen den zweien überhaupt etwas reisen, und weil BEIDE Zeilen
      // beim Server liegen bleiben, bis sie abgeholt sind (1220), braucht es
      // dafür keinen Moment, in dem beide gleichzeitig offen sind.
      //
      // ERWARTET WIRD DIE KENNUNG AUS DER EIGENEN MARKE, nicht die aus der
      // Antwort: die Marke hat dieses Gerät selbst gesetzt, als es fragte
      // (**S17**). Beide auseinander fallen können sie nach einer
      // Gründer-Übergabe — dann lernt dieses Gerät das Bündel des Erben hier
      // NICHT. Verloren ist nichts: der Erbe hat die Anfrage-Zeile samt
      // unserem Bündel geerbt, kann also versiegeln, und sein eigenes Bündel
      // reist im ersten Hausstand mit (`memberBundleField`).
      {
        const ownMark = loadPendingRequests().find(r => r.space_id === msg.space_id);
        const offer = (msg as { gruender_bundle?: unknown }).gruender_bundle;
        if (ownMark?.gruender_id && offer) {
          void learnPeerBundleOffer(ownMark.gruender_id, offer);
        }
      }
      const ackThisResponse = () => {
        if (!identity) return;
        void ackJoinResponse(identity.deviceId, msg.space_id as string, {
          signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk,
        });
      };
      // 366u: Haus-Name, Beschreibung und Gründer-Name stecken im für mich
      // verschlüsselten `sealed`-Blob (Server sah nur Ciphertext). Entsiegeln.
      // Klartext-Felder gibt es auf dem abgeholten Weg nicht (1297) — was
      // fehlt, kommt aus der eigenen Marke oder dem Voll-Sync.
      const respSealedRaw = (msg as { sealed?: unknown }).sealed;
      const respSealed = typeof respSealedRaw === 'string' ? respSealedRaw : null;
      void (async () => {
      let rSpaceName = '';
      let rSpaceDescription = '';
      let rGruenderName = '';
      const openingKey = getOpeningKey(identity);
      if (respSealed && openingKey) {
        try {
          const json = await decryptStringFromSender(
            openingKey, identity.deviceId, respSealed,
          );
          const parsed = JSON.parse(json) as { space_name?: unknown; space_description?: unknown; gruender_name?: unknown };
          if (typeof parsed.space_name === 'string' && parsed.space_name) rSpaceName = parsed.space_name;
          if (typeof parsed.space_description === 'string') rSpaceDescription = parsed.space_description;
          if (typeof parsed.gruender_name === 'string' && parsed.gruender_name) rGruenderName = parsed.gruender_name;
        } catch { /* kein Name aus dem Blob — er kommt mit dem Voll-Sync */ }
      }
      // 374 (Punkt 1): Namenlose Antwort (kein `sealed`) — den Gründer-Namen
      // gibt es nur noch aus dem versiegelten Blob; fehlt er, füllt ihn der
      // verschlüsselte Voll-Sync (das öffentliche Verzeichnis, aus dem er bis
      // dahin nachgeschlagen wurde, ist entfallen). Den Haus-Namen kennt der
      // Anfragende ohnehin lokal (er hat die Anfrage gestellt).
      // 1291k: Der Name des Hauses — und NIE mehr das Wort „Space".
      //
      // DER BEFUND (Tester, 18.09.2026): kam die Zusage an, während der
      // Gründer schon zu war, stand hier ein hart verdrahtetes englisches
      // Wort auf einem deutschen Schirm — ein Oberflächen-Text ausserhalb
      // der Sprachdateien, also in den übrigen 26 Sprachen nicht einmal
      // übersetzbar (`CC Contents.md`).
      //
      // Und schlimmer als kein Name ist ein Name, der nicht der des Hauses
      // ist. Der Beitretende HAT ihn: er hat die Anfrage gestellt und ihn
      // dabei gesehen, und seine eigene Marke trägt ihn seitdem
      // (`savePendingRequest({ space_name })`). Also erst der versiegelte
      // Blob, dann die eigene Marke, und erst wenn beides fehlt der
      // übersetzte Platzhalter.
      const ownMarkForName = loadPendingRequests().find(r => r.space_id === msg.space_id);
      const spaceName = rSpaceName || ownMarkForName?.space_name || i18n.t('spaces.unnamedHouse');
      // 1097: Eine Zusage für ein Haus, das inzwischen geschlossen ist, legt
      // es hier nicht wieder an — sonst käme ein totes Haus über die
      // Beitritts-Antwort frisch aufs Gerät zurück.
      if (isSpaceDead(msg.space_id)) { removePendingRequest(msg.space_id); ackThisResponse(); return; }
      if (msg.action === 'approve') {
        // Card 6.99: Ein Rauswurf ist kein Tod — wer wieder aufgenommen wird,
        // kommt wieder herein. Der Wiederanlege-Schutz, den das Räumen nach
        // dem Rauswurf gesetzt hat, muss darum hier fallen: sonst bliebe das
        // Haus für ihn für immer unsichtbar, obwohl er drin ist.
        allowSpaceAgain(msg.space_id);
        // 2117: the house has to lie here before anything is settled — see
        // `storeApprovedSpace`. If it lies nowhere, the mark stays, the
        // answer is not acknowledged (the server keeps it and it comes
        // again), and no „angenommen“ is shown.
        // Starts at `false`: a throw anywhere below means the house lies
        // nowhere, so nothing is settled (mark stays, no ack, no toast).
        let held = false;
        const answeredAt = Date.now();
        // 3510do: the house's node carried a founder's invite out — its grant,
        // checked against the founder this device asked, goes into the house
        // laid down here, so the node's line and first house state are taken.
        const nodeGrants3510do = await nodeGrantsForJoinAnswer(msg, ownMarkForName).catch(() => []);
        try {
          held = storeApprovedSpace(msg.space_id, () => {
            if (!identity) return null;
            const members: any[] = [];
            if (msg.gruender_id && rGruenderName) {
              members.push({
                deviceId: msg.gruender_id,
                displayName: rGruenderName,
                role: 'founder',
                joinedAt: new Date().toISOString(),
              });
            }
            // 2943 (Aras 2943t #2): my name in this house list only if the
            // members in it (the founder) may see „Persönliche Daten"; else no
            // name — the house resolves me like anybody without one.
            const mayName = memberListMayCarryMyName(members.map((m) => m.deviceId))
              && !isDeviceId(identity.displayName ?? '');
            members.push({
              deviceId: identity.deviceId,
              displayName: mayName ? identity.displayName : '',
              role: 'guest',
              joinedAt: new Date().toISOString(),
            });
            const newSpace = {
              id: msg.space_id,
              name: spaceName,
              description: rSpaceDescription,
              // 1297: keine Vorlage aus einem Rahmen — der Voll-Sync bringt die echte.
              template: 'community',
              color: 'from-purple-600 to-fuchsia-500',
              founderId: msg.gruender_id ?? '',
              members,
              posts: [], channels: [], rooms: [], customRoles: [],
              tags: [],
              createdAt: new Date().toISOString(),
              visibility: 'public',
              // Aufgabe 1170a: Beitrittsanfrage angenommen — bis der erste
              // Sync-Payload vom Gründer kommt, sieht der neue Joiner alle
              // Features (keine Regression). LWW-Sync überschreibt später.
              // 235b: ALL_FEATURES_ON statt ausgeschriebenem Literal, damit ein
              // neues Feature nicht still aus der Reihe fällt.
              features: { ...ALL_FEATURES_ON },
              ...(nodeGrants3510do.length ? { nodeGrants: nodeGrants3510do } : {}),
            };
            return newSpace;
          });
          if (held) notifySpacesChanged();
        } catch (err) {
          console.warn('[2945] approved house could not be stored — answer stays with the server', err);
          held = false;
        }
        if (!held) return;
        removePendingRequest(msg.space_id);
        ackThisResponse();
        const approvedSpaceId = msg.space_id;
        // 5530ip: a house that lay here while its server refused me — its line may wait half an hour.
        void import('@/app/lib/house-line').then((m) => m.knockAgain(approvedSpaceId)).catch(() => {});
        // 3510do: the name and AL-ID sealed for the founder, to the node that let me in.
        if (nodeGrants3510do.length && identity && typeof msg.node_id === 'string') {
          void sendJoinNameToNode({
            spaceId: approvedSpaceId, nodeId: msg.node_id, myDeviceId: identity.deviceId,
            joinName: ownMarkForName?.join_name, alId: ownAlIdAs(identity.deviceId) ?? undefined,
          }).catch(() => {});
        }
        // 2957cl: The founder's own send after the approval is live only and
        // can miss (it may arrive before his bundle was learned above, or
        // while this line was down). Ask him once a moment later if no house
        // state came since; an open house keeps asking (SpacesScreen).
        // 6525dd: „no state came“, not `spaceAwaitsFounder`: the answer's
        // sealed name puts the founder into the stump's list, so that rule
        // read the stump as complete and this ask never went out.
        setTimeout(() => {
          try {
            const all: unknown = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
            const stored = Array.isArray(all) ? all.find((s: any) => s?.id === approvedSpaceId) : undefined;
            if (stored?.founderId && identity && stored.founderId !== identity.deviceId && !houseStateArrivedSince(approvedSpaceId, answeredAt)) {
              void requestSpaceSyncFromFounder(approvedSpaceId, stored.founderId);
            }
          } catch { /* the open house asks again */ }
        }, JOIN_FOUNDER_ASK_DELAY_MS);
        setToast({
          text: i18n.t('spaceInbox.joinApproved', { name: spaceName }),
          type: 'info',
          onClick: () => {
            setSpaceDeepLink({ spaceId: approvedSpaceId, tab: 'overview' });
            setCurrentScreen('spaces');
          },
        });
      } else {
        removePendingRequest(msg.space_id);
        ackThisResponse();
        setToast({
          text: i18n.t('spaceInbox.joinRejected', { name: spaceName }),
          type: 'warning',
          onClick: () => {
            setCurrentScreen('spaces');
          },
        });
      }
      })();
    };

    /**
     * 1297: Den eigenen Anfrage-Stand beim Server abholen und jede wartende
     * Antwort anwenden (`applyServerJoinResponse`). Der eine Weg, auf dem eine
     * Beitritts-Antwort dieses Gerät erreicht — beim Verbinden, auf einen
     * `join_response`-Weckruf hin und wenn die Verwalter-Zustimmung eine
     * gehaltene Antwort freigibt.
     *
     * Zusammengefasst statt je Anlass: läuft schon ein Abruf, merkt sich ein
     * zweiter Anlass nur, dass danach noch einer fällig ist, und der folgt mit
     * Abstand. So kann ein Fremder, der Weckrufe in den offenen Relay legt,
     * höchstens einen Abruf alle `JOIN_PULL_GAP_MS` auslösen — und derselbe
     * Anlass wendet dieselbe Antwort nie zweimal parallel an.
     */
    let joinPull: 'idle' | 'running' | 'again' = 'idle';
    const pullJoinResponses = () => {
      if (!identity || unmounted) return;
      if (joinPull !== 'idle') { joinPull = 'again'; return; }
      joinPull = 'running';
      void fetchOwnJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk)
        .then(stand => {
          if (unmounted) return;
          for (const r of stand?.responses ?? []) applyServerJoinResponse(r);
        })
        // nichts erfahren → die Antwort bleibt beim Server liegen und kommt beim nächsten Mal
        .catch(() => {})
        .finally(() => {
          if (joinPull !== 'again') { joinPull = 'idle'; return; }
          setTimeout(() => { joinPull = 'idle'; pullJoinResponses(); }, JOIN_PULL_GAP_MS);
        });
    };

    const handleMessage = (ws: WebSocket, e: MessageEvent, auth?: InboxProofContext) => {
      try {
        const msg = JSON.parse(e.data as string);

        // ── 1301: DER EINGANGS-RIEGEL — vor dem ersten Zweig ────────────────
        //
        // Was ein Typ an Absender-Nachweis verlangt, steht in
        // `inbox-sender-proof.ts` und nicht verteilt ueber die 55 Zweige
        // darunter. Hier wird die Tabelle gelesen, und zwar bevor irgendein
        // Zweig etwas anfasst.
        //
        // EIN TYP OHNE EINTRAG LAEUFT NICHT (**S12**). Wer unten einen
        // `msg.type` dazuschreibt und den Eintrag vergisst, baut kein stilles
        // Tor, sondern einen Zweig, der gar nicht erst feuert — das faellt beim
        // ersten Versuch auf, statt jahrelang offen zu stehen. Fuer alles, was
        // dieser Listener ohnehin nicht behandelt (WebRTC-, Chat-Rahmen), aendert
        // die Zeile nichts: das fiel vorher durch die ganze Kette und tut jetzt
        // dasselbe, nur frueher.
        //
        // STILL ABWEISEN (**S10**) — dem Absender geht nichts zurueck, eine
        // Absage waere selbst eine Auskunft.
        //
        // `auth` ist die vom Umschlag BEGLAUBIGTE Absender-Kennung und reist als
        // Parameter, nie als Feld im Rumpf (1536, **S17**). Ebenso
        // `auth.serverFrame` (1859): gesetzt allein von `ws.onmessage`, nach
        // gerechneter Beglaubigung — ein weitergereichter innerer Rahmen hat sie nie.
        if (!admitInboxMessage(msg?.type, auth).pass) return;
        inboxFrameAdmitted(msg);
        // 3301 (F6): a frame for ANOTHER own identity on this line (tagged by
        // the server with its room or `for_identity`) never reaches the
        // branches below as the line's — it goes to that identity's instance
        // of this handler, or nowhere (`identities/inbox-identities.ts`).
        if (lineOwner && routeIdentityFrame(ws, msg, identity.deviceId, auth)) return;
        // 3301 (H3): a further identity runs the Haus branches only; its AL-ID
        // and its end are asked of the server as that identity.
        if (!lineOwner) {
          if (msg?.type === 'al_id_changed' || msg?.type === 'account_deleted') {
            void askAccountTruth(identity).then((wahrheit) => {
              if (wahrheit.status === 'ok' && wahrheit.alId) updateIdentity(furtherId!, { alId: wahrheit.alId });
              else if (wahrheit.status === 'deleted') void import('@/app/lib/profiles').then((m) => m.forgetProfileHere(furtherId!));
            });
            return;
          }
          if (!IDENTITY_INBOX_TYPES.has(msg?.type)) return;
        }

        // Auth-Handshake Antwort
        if (msg.type === 'auth_ok') {
          nativeDeviceLog(`signal: auth_ok proven=${msg.proven !== false ? 1 : 0}`);
          // 1247: Zuerst den Zustand DIESER Sitzung verbuchen. `proven:false`
          // heißt: der Server hat die ID nur als Behauptung genommen und stellt
          // an diese Verbindung nichts zu (Riegel vor `onlineUsers`, S17). Das
          // ist ein vorgesehener Fall — wir melden uns absichtlich ohne Nachweis
          // an, wenn das Signieren scheitert (abgebrochener Touch, siehe
          // handleOpen) —, aber er darf nicht still bleiben (P14): der Hinweis
          // steht app-weit, bis ein Handshake wieder mit Nachweis durchgeht.
          // Gelesen statt geraten: ein Nachweis kann auch scheitern, obwohl wir
          // ihn geschickt haben (Uhr-Versatz), und dann wüssten wir es hier
          // sonst nicht. Ein `auth_ok` eines alten Servers ohne das Feld gilt
          // als nachgewiesen — der kennt den Riegel nicht und stellt weiter zu.
          // 2998: the cause decides what the notice asks for — a touch only
          // when none was given on a key that needs one.
          noteAuthProven(msg.proven !== false,
            !authSentProof.has(ws) && requiresTouchToSign(identity) ? 'touch' : 'other');
          // 5207h: a proven line carries the wake-ups of a locked phone (line-wake.ts).
          noteProvenLine(ws, msg.proven !== false);
          // 3644: our own side sent no proof on a key that signs without a
          // touch — the next login comes on a timer (identity-proof-state.ts).
          if (lineOwner) {
            if (msg.proven !== false) unprovenRelogins = 0;
            else planUnprovenRelogin(ws, authSentProof.has(ws), requiresTouchToSign(identity));
          }
          // 240e: Session-Token sichern — Träger-Nachweis für HTTP-Endpoints,
          // die unsere Identität unfälschbar brauchen (z.B. /space-sync für
          // Soft-Block-/Bann-Durchsetzung). Wird bei jedem (Re-)Auth erneuert.
          if (typeof msg.session_token === 'string' && msg.session_token) {
            setSessionToken(msg.session_token, msg.session_token_ttl_ms);
            // 2729x: an answer from the support may have waited for this login.
            void checkSupportAnswers();
            // 7240: something new in the wishes for Aregoland.
            void checkPublicWishNews();
          }
          // 3301 (F6): the further identities of this device on the same line.
          if (msg.proven !== false) void proveIdentitiesOnLine(ws, identity.deviceId).catch(() => 0);
          // Aufgabe 376q: öffentliche AL-ID aus dem auth_ok lokal spiegeln. Deckt
          // den Erst-Start eines frischen Kontos ab, bei dem der Boot-`/whoami`
          // noch vor der Server-Registrierung feuerte (404) und die AL-ID daher
          // nicht früh genug lokal lag — der Nutzer sah seine Geräte-ID. saveAlId
          // feuert `aregoland-al-id-updated`, ein offenes Profil zieht live nach.
          //
          // 1301b: `saveAlId(msg.al_id)` steht hier NICHT mehr — die AL-ID kommt
          // zusammen mit der Stufe aus der nachgewiesenen `/whoami`-Antwort weiter
          // unten. Der Grund ist der Rahmen selbst: er ist relayfähig, ein Fremder
          // konnte diesem Gerät damit eine beliebige AL-ID unterschieben, und die
          // steht danach im eigenen Profil und im QR-Code. Der Erst-Start-Fall von
          // 376q bleibt gedeckt — die Antwort kommt aus derselben Sitzung, nur
          // eben aus der nachgewiesenen Richtung.
          // 1094b/2941h: Der Grund eines Zwangstauschs (2.1.19) wird NICHT mehr
          // aus diesem Rahmen gelesen — er ist relayfähig, und ein Fremder legte
          // sonst Wort, Begründung und „deine neue AL-ID" frei in den Dialog. Er
          // kommt unten aus derselben nachgewiesenen `/whoami`-Antwort wie die
          // AL-ID (`askAccountTruth`).
          // 371c / 456: Beim (Re-)Auth einmal die Kontakt-Sender-Outbox
          // abarbeiten (Drain) — für ALLE Konten. Software-Schlüssel signieren
          // touch-frei; Touch-Konten lösen hier den einen Fingerabdruck-Touch in
          // diesem vom Nutzer selbst angestoßenen Moment aus (kein Präsenz-Leak,
          // 456). Für Software-Konten kommen online Ziele ohnehin über die
          // unmittelbar folgende presence_update-Antwort; das hier fängt den
          // Fall „Ziel schon online beim Reconnect" zusätzlich ab.
          flushContactOutbox(identity);
          // While the app stays open, unanswered contact requests go out again
          // on a backoff (software-key accounts only) — a target that comes
          // online in between gets them without waiting for our next connect.
          startContactRequestResends(identity);
          // 3386: parked leave requests go out again once the line stands.
          startSpaceLeaveResends();
          // 5999: sent reports not yet answered by their recipient go out again.
          startSpaceReportResends();
          // 6575: house files waiting for a member are offered again.
          startCrossOwnerResends();
          // Kind-Status vom Server synchronisieren (Server = Wahrheitsquelle).
          // Aufgabe 287: nur wenn der Server die sensiblen Felder mitgeschickt hat
          // (is_child vorhanden = Eigentümer-Nachweis akzeptiert). Fehlt das Feld
          // (Nachweis schlug fehl), den lokalen Kind-Status NICHT aus einem
          // unvollständigen auth_ok überschreiben — sonst würde ein Kind fälschlich
          // ent-kindet. Der signierte /whoami-Pfad bleibt die Wahrheitsquelle.
          if (msg.is_child !== undefined) {
            try {
              // 4478u: the rule is the core's (card 2 `identity` `serverChild`),
              // shared with the native app: 834 (a server-claimed guardian only
              // when anchored out of band; on „no child" the guardians that
              // stood are anchored first, so a transient false heals with the
              // next auth_ok), 605b (a loss only when it WAS a child) and 441l
              // (back into the silent state on a real loss).
              const r = applyServerChildStatus(!!msg.is_child, Array.isArray(msg.guardians) ? msg.guardians : []);
              for (const g of r.grandfather) addGuardianAnchor(g);
              if (r.lost) relockAfterGuardianLoss();
            } catch {}
          }

          // 1346: Trägt die Verwalterschaft? Ein unbestätigter Verwalter (FSK
          // unter 18) bleibt eingetragen, kann aber nichts freigeben — die App
          // bietet dem Kind dann keinen Weg an, der am Server endet. Steht im
          // selben Nachweis-Zweig wie is_child/guardians: fehlt das Feld, hat der
          // Server die sensiblen Felder gar nicht mitgeschickt, und dann wird
          // hier nichts überschrieben.
          if (typeof msg.guardian_confirmed === 'boolean') {
            setVerwalterConfirmed(msg.guardian_confirmed);
          }

          // 1079: Die FSK-Stufe aus DIESER Anmelde-Antwort übernehmen. Der Server
          // trug sie im `auth_ok` immer schon mit, gelesen hat sie niemand.
          //
          // Warum das nötig ist: Die Hand-Freischaltung wendet der Server erst IM
          // Handshake an (`applyManualAccountFsk`, nach dem `user_auth`-INSERT).
          // Der Boot-`/whoami` in `App.tsx` läuft VOR dem Handshake und liest darum
          // noch die alte Stufe — auf einem Ein-Gerät-Konto wurde eine Freischaltung
          // deshalb erst beim Start DANACH sichtbar. Die anderen Geräte desselben
          // Kontos haben sie längst (`account_fsk_synced`); genau das auslösende
          // Gerät überspringt jener Push (`propagateFskToAccount`), es ging leer aus.
          //
          // `applyAccountFsk` ist derselbe Anwender wie bei jenem Push — gleicher
          // Wert, gleiche Semantik, also NUR HOCH. Das ist keine offene Flanke nach
          // unten: dieser Handshake kann gar nicht senken (sein einziger FSK-
          // Schreiber ist `setVerifiedAccountFsk`, der bei `newFsk <= currentFsk`
          // abbricht), und eine echte Herabstufung steht schon vor dem App-Start in
          // der Server-Zeile — dort holt sie der Boot-`/whoami` 1:1 ab, auch nach
          // unten, und zwar noch vor diesem Handshake.
          //
          // Steht NACH dem is_child-Block, nicht davor: eine Freischaltung auf 18
          // löst das Konto server-seitig vom Verwalter (555c), das `auth_ok` meldet
          // dann is_child=false, und `relockAfterGuardianLoss()` weiter oben setzt
          // auf FSK 0 zurück. Vorher übernommen, wäre die neue Stufe ausgerechnet im
          // Moment ihres Entstehens wieder weg.
          //
          // 1301b: DER WERT KOMMT NICHT MEHR AUS DEM RAHMEN. `auth_ok` ist eine
          // Server-Nachricht, aber auf der Leitung nicht als solche zu belegen:
          // dieselbe Inbox trägt relayte Fremd-Rahmen, und jeder kann einen
          // `{type:'auth_ok', fsk_stufe:18, al_id:'…'}` hineinlegen (**S17**).
          // Gefragt wird darum der Server über den zweiten Kanal — EINE Anfrage
          // für BEIDE Teilwege, Stufe und AL-ID (`askAccountTruth` → `/whoami`
          // mit Eigentümer-Nachweis). Der Rest dieses Zweigs bleibt unberührt:
          // `is_child`/`guardians` tragen über den 834-Anker, die
          // `family_contacts`-Schlüssel über `isKeySelfCertifying`.
          //
          // Alles oben Gesagte gilt weiter — derselbe Anwender, dieselbe Semantik
          // (nur hoch), weiter NACH dem is_child-Block. Nur die Herkunft der Zahl
          // hat sich geändert.
          void (async () => {
            const id = identity;
            if (!id) return;
            const askedAt = Date.now();
            const wahrheit = await askAccountTruth(id);
            if (wahrheit.status !== 'ok') return;
            // 2943 D8: asked AFTER this login with owner proof — the server's
            // level now also LOWERS a locally raised one (edited storage).
            applyAccountFsk(wahrheit.fsk, { askedAt });
            // 376q/1245: Die AL-ID aus derselben, nachgewiesenen Antwort. Fehlt
            // sie (Signieren fehlgeschlagen), bleibt der bestehende Wert stehen —
            // lieber der alte als ein behaupteter.
            if (wahrheit.alId) saveAlId(wahrheit.alId);
            // 2941h: Zwangstausch-Grund aus derselben Antwort. Nur abgelegt;
            // gezeigt wird er vom Dialog (AlIdForcedNoticeDialog), der auf das
            // Ereignis hört und beim Rendern selbst nachsieht.
            noteForcedAlIdNotice(wahrheit.alIdForced, wahrheit.alId);
          })();

          // 469: Online-Status entfernt — die Presence-Daten aus dem auth_ok
          // werden nicht mehr für eine Anzeige ausgewertet. Die mitgelieferten
          // Identitäts-Schlüssel (msg.keys, 374) verarbeitet der Block unten weiter.

          // 374 (Punkt 2): Identitäts-Schlüssel der sichtbar-online beobachteten
          // Ziele live lernen (self-zertifizierend, deriveDeviceIdFromJwk == ID).
          // Danach offene Erstkontakt-Outbox-Aufträge an bereits online Ziele
          // erneut zustellen — der Name ist jetzt mit dem gelernten Schlüssel
          // sealbar (ersetzt den entfallenden Verzeichnis-Schlüssel).
          // Familien-Kontakte anlegen (Verwalter <-> Kind). 374: Der Server liefert
          // KEINEN Schlüssel mit; den self-zertifizierenden Identitäts-Schlüssel
          // lernt dieses Gerät live aus dem Anwesenheits-Signal. Ist er bekannt,
          // wird der Kontakt angelegt. 417d: Diese Routine läuft ZWEIMAL — einmal
          // synchron (Schlüssel aus früheren Sitzungen) und einmal NACH dem Lernen
          // der live mitgelieferten `msg.keys` (vorher lief der Anlage-Block synchron
          // VOR der async Schlüssel-Lernroutine, ein im selben auth_ok gelieferter
          // Verwalter-Schlüssel erschien dadurch erst beim nächsten Reconnect).
          // Idempotent: über `loadContacts()` werden bereits angelegte Kontakte
          // übersprungen, ein Doppellauf legt nichts doppelt an.
          const familyContactsList = (Array.isArray(msg.family_contacts) ? msg.family_contacts : []) as Array<{
            deviceId?: string; displayName?: string; publicKeyJwk?: JsonWebKey; al_id?: string;
          }>;
          const syncFamilyContacts = async () => {
            if (!identity || familyContactsList.length === 0) return;
            const existingContacts = loadContacts();
            let changed = false;
            for (const fc of familyContactsList) {
              if (!fc.deviceId || fc.deviceId === identity.deviceId) continue;
              // FSK-Hardlock: jeder Familie-Kontakt aus dem auth_ok-Sync gilt als guardians-genehmigt (Aufgabe 1021k).
              // markVerwalterApproved hängt an der Arego-ID (nicht am Schlüssel) und
              // bleibt unberührt — die FSK-Berechtigung ist die ID-basierte Server-Linie.
              markVerwalterApproved(fc.deviceId);
              // 454ax: Der vom Server gelieferte Verwalter-/Familien-Schlüssel wird
              // NICHT mehr ungeprüft übernommen. Da die Arego-ID der Fingerabdruck des
              // Identitäts-Schlüssels ist, lokal nachrechnen (isKeySelfCertifying) —
              // sonst könnte ein gekaperter Server unter der echten ID des Verwalters
              // seinen EIGENEN Schlüssel unterschieben und damit die Wurzel der
              // Kind-Vertrauenskette fälschen (454af prüft den freigegebenen Kontakt
              // gegen die Verwalter-Signatur; ein gefälschter Verwalter-Schlüssel
              // höhlte das aus). fail-closed wie 454af: ein server-gelieferter
              // Schlüssel zählt nur, wenn er self-zertifiziert; sonst greift der beim
              // Lernen bereits geprüfte gelernte Schlüssel, und fehlt auch der, wird
              // KEIN Kontakt/Chat angelegt (Legacy-48-Bit fällt hier ebenfalls durch).
              const serverKeyOk = fc.publicKeyJwk
                ? await isKeySelfCertifying(fc.deviceId, fc.publicKeyJwk)
                : false;
              const familyKey = serverKeyOk
                ? fc.publicKeyJwk
                : getLearnedIdentityKey(fc.deviceId);
              // 417k: Anzeige-Name → echter Name, sonst öffentliche AL-ID. So
              // sieht das Kind seinen Verwalter als „AL-…", bis der echte Name
              // über den profile_share-Kanal nachgereicht wird.
              //
              // 1187: die Geräte-Kennung ist kein dritter Rückfall mehr — und die
              // Reihenfolge kippte: ist `fc.displayName` SELBST die Kennung (Konto
              // ohne Namen vor 961), gewann sie gegen ein danebenstehendes
              // `fc.al_id`. Ist nichts bekannt, bleibt der Name LEER statt einen
              // Platzhalter-Text festzuschreiben (der schlüge später einen echten
              // Namen aus dem geteilten Profil); die Anzeige-Kaskade setzt dann
              // beim Rendern AL-ID bzw. „Unbekannt" ein. Der Wert landet nicht nur
              // im Kontakt (den reinigt `saveContact` ohnehin), sondern auch roh
              // im Chat-Eintrag — die eine Stelle deckt beides ab.
              const familyName = fc.displayName && !isDeviceId(fc.displayName)
                ? fc.displayName
                : (fc.al_id ?? '');
              const existing = existingContacts.find(c => c.deviceId === fc.deviceId);
              if (!existing && familyKey) {
                saveContact({
                  deviceId: fc.deviceId,
                  displayName: familyName,
                  publicKeyJwk: familyKey,
                  addedAt: new Date().toISOString(),
                  // Aufgabe 359: AL-ID mitführen, falls der Server sie mitschickt.
                  ...(fc.al_id ? { alId: fc.al_id } : {}),
                });
                updateContactStatus(fc.deviceId, 'mutual');
                const rid = deriveRoomId(identity.deviceId, fc.deviceId);
                const existingChat = loadPersistedChats().find(c => c.id === fc.deviceId);
                if (!existingChat) {
                  savePersistedChat({
                    id: fc.deviceId, name: familyName, avatarUrl: '',
                    isGroup: false, lastMessage: '', roomId: rid,
                    time: clockStamp(),
                    sortKey: Date.now(), unreadCount: 0,
                  });
                }
                manager.ensureFreshConnection(rid);
                changed = true;
              } else if (existing && (!existing.displayName?.trim() || existing.displayName === fc.deviceId) && !!familyName) {
                // 417k: Bestands-Kontakt nachbessern. Ein zuvor (z.B. über
                // contact_reverse beim Verknüpfen) ohne Namen bzw. mit der rohen
                // Geräte-ID als Name angelegter Verwalter wird auf Name bzw. AL-ID
                // korrigiert — sonst bliebe die hässliche Hex-ID dauerhaft stehen.
                updateContactDisplayName(fc.deviceId, familyName);
                const existingChat = loadPersistedChats().find(c => c.id === fc.deviceId);
                if (existingChat) {
                  savePersistedChat({ ...existingChat, name: familyName });
                }
                changed = true;
              }
            }
            if (changed) {
              setContactsVersion(v => v + 1);
              setChatListVersion(v => v + 1);
            }
          };

          // 726: Familien-Verbünde in den Personen-Index speisen — damit doppelte
          // Kontakt-Einträge derselben Person (z.B. Verwalter mit zwei nur
          // server-seitig verbundenen Geräten) zu EINER Menschen-Zeile falten.
          //
          // 1606: DER RAHMEN IST HIER DER ANLASS, NICHT MEHR DIE ANTWORT. Bis
          // dahin stand `msg.family_verbuende` im Paket und wurde als fertige
          // Gruppen-Liste in den Beweis-Index gelegt — über einen exportierten
          // Setzer, dem jeder Aufrufer eine beliebige Gruppe hätte reichen können
          // (gemessen: ein Fremder stand danach in allen fünf Sende-Mengen). Jetzt
          // wird für jede Familien-Person die Auflösung GEFRAGT: der Server
          // antwortet für eine Beziehung, die es nicht gibt, mit 403, und dann
          // wird nichts eingetragen. Die Kennungen aus dem Rahmen sind damit eine
          // Frage, keine Behauptung.
          //
          // `auth_ok` ist dabei der frühere und bessere Anlass als der App-Start:
          // beim allerersten Anmelden steht die Familie nur hier, die lokalen
          // Caches sind noch leer. Der Merker in `resolveFamilyVerbuende` sorgt
          // dafür, dass ein Reconnect die Arbeit nicht wiederholt.
          if (identity && (Array.isArray(msg.guardians) || Array.isArray(msg.linked_children))) {
            const familyIds = [
              ...(Array.isArray(msg.guardians) ? msg.guardians : []),
              ...(Array.isArray(msg.linked_children)
                ? (msg.linked_children as Array<{ child_id?: unknown }>).map(c => c?.child_id)
                : []),
            ].filter((id): id is string => typeof id === 'string' && id.length > 0);
            if (familyIds.length) {
              void resolveFamilyVerbuende(
                identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, familyIds,
              );
            }
          }

          // 374 (Punkt 2): Identitäts-Schlüssel der sichtbar-online beobachteten
          // Ziele live lernen (self-zertifizierend, deriveDeviceIdFromJwk == ID).
          // Danach offene Erstkontakt-Outbox-Aufträge an bereits online Ziele
          // erneut zustellen — der Name ist jetzt mit dem gelernten Schlüssel
          // sealbar (ersetzt den entfallenden Verzeichnis-Schlüssel).
          //
          // 1377f: läuft bei JEDEM auth_ok, nicht nur wenn Schlüssel dabei sind.
          // Kommt keiner, ist auch kein Verwalter-Gerät gerade erreichbar — und
          // das muss die Bridge-Warteschlange hören (`noteGuardianPresence([])`),
          // sonst hielte sie den Stand der VORIGEN Sitzung und gäbe eine Meldung
          // an ein Gerät als zugestellt aus, das gar nicht da ist (P16). Ohne
          // Nachweis fehlen `statuses`/`keys` ganz: dann ist nichts bestätigt,
          // derselbe sichere Stand.
          if (identity) {
            const presenceKeys = (msg.keys && typeof msg.keys === 'object')
              ? (msg.keys as Record<string, JsonWebKey>) : {};
            // 2952c: seal certificates beside the keys (same ids), checked on learning.
            const presenceSealCerts = (msg.sealCerts && typeof msg.sealCerts === 'object')
              ? (msg.sealCerts as Record<string, unknown>) : null;
            const hasPresenceKeys = Object.keys(presenceKeys).length > 0;
            const onlineStatuses = msg.statuses ?? {};
            void (async () => {
              for (const [id, jwk] of Object.entries(presenceKeys)) {
                await learnPresenceKeyAndSealCert(id, jwk, presenceSealCerts);
              }
              const outboxTargets = new Set(contactOutboxTargets());
              // 467b: Unter 469 ist der sichtbare Status IMMER null (alle versteckt).
              // Ein mitgelieferter Identitäts-Schlüssel ist der Beleg, dass das Ziel
              // JETZT online ist — daran (statt am verborgenen Status) die Outbox-
              // Wiederholung auslösen. Alt-Pfad (explizit online) bleibt Fallback.
              const onlineIds = new Set<string>(Object.keys(presenceKeys));
              for (const [id, online] of Object.entries(onlineStatuses)) {
                if (online === true) onlineIds.add(id);
              }
              for (const id of onlineIds) {
                if (outboxTargets.has(id)) onContactTargetOnline(identity, id);
              }
              // 812d: Kind-Seite — voller Anwesenheits-Stand an die Bridge-
              // Warteschlange. Der Server puffert nichts (372), darum zählt der
              // Online-Beleg: eine wartende Meldung gilt für ein Verwalter-Gerät
              // erst dann als raus, wenn sie gesendet wurde, WÄHREND es online war.
              // 1824i: `reconnected` — das hier ist eine NEUE Leitung. Was über
              // die alte als „Quittung unterwegs" galt, kann nicht mehr kommen
              // (der Server puffert nichts); sonst gilt ein Gerät weiter als
              // bedient, das die Meldung nie bekam.
              noteGuardianPresence([...onlineIds], { reconnected: true });
              // 417d: Nach dem Lernen einen zweiten Familien-Kontakt-Lauf — ein
              // Verwalter, dessen Schlüssel erst in diesem auth_ok kam, erscheint
              // jetzt sofort statt erst beim nächsten Reconnect.
              if (hasPresenceKeys) await syncFamilyContacts();
            })();
          }

          // 1158f: Verknüpfte Kinder lokal cachen — Quelle für Eltern-Sicht auf
          // Kind-RoomTasks (Aggregator, Räume-Tab, Kalender-Bridge).
          // Aufgabe 287: nur wenn der Server die Liste mitgeschickt hat (Eigentümer-
          // Nachweis akzeptiert). Fehlt das Feld, den lokalen Cache NICHT leeren.
          // 368i: Fehlt der Server-Name (ab A3/368j), fällt die Anzeige intern auf
          // den geräte-synchron gepflegten Kind-Profil-Speicher zurück.
          if (msg.linked_children !== undefined) {
            saveLinkedChildrenFromServer(msg.linked_children);
            // 1375w: Direkt hinter dem frischen Cache die Umhaeng-Auftraege aus
            // dem ZUSTAND ableiten. Der `child_linked`-Push, an dem sie bisher
            // allein hingen, ist live-only und wird nicht gepuffert — verpasst
            // ihn das Geraet, das die Notiz haelt, entstuende sonst nie ein
            // Merker. Dieselbe Kur wie 448ax eine Person weiter: nicht dem
            // Ereignis nachlaufen, sondern den Zustand lesen.
            syncAuditRebindFromState();
            // 1375ao: … und im selben Zug die Waisen wegwerfen, zu denen es kein
            // verknuepftes Kind mehr gibt. Sie wurden bisher NUR beim Abschied
            // verworfen, und der haengt am `child_unlinked`-Push — live-only,
            // nicht gepuffert. Geht er verloren, laeuft der Abschied nie und der
            // Satz bleibt bis zur Konto-Loeschung liegen, ohne dass ihn je
            // wieder jemand ansieht (**R6**).
            //
            // NUR HIER, und zwar nach `saveLinkedChildrenFromServer`: Das ist die
            // einzige Stelle, an der die Liste frisch und server-autoritaer ist.
            // Fehlt das Feld, laeuft dieser ganze Zweig nicht — der Server
            // liefert es nur an den nachgewiesenen Eigentuemer (287). Erst
            // zustellen, dann raeumen: die Ableitung oben steht bewusst davor.
            //
            // Die Zahl vom Server reicht mit: ein leerer CACHE ist nicht dasselbe
            // wie keine Kinder (jeder Lesefehler sieht so aus), und fuer einen
            // Wegwerf-Weg ist das die gefaehrliche Richtung.
            dropUnreachableAuditOrphans(
              Array.isArray(msg.linked_children) ? msg.linked_children.length : 0,
            );
            // 1707: Jedes eigene Kind fragen, was seine Verwalter gesetzt haben —
            // auch der andere Verwalter. Nach dem frischen Cache, weil gefragt
            // wird, wer JETZT in der server-gelieferten Kind-Liste steht.
            // 1824i: einmal je LEITUNG — die Leitung selbst ist der Schlüssel.
            pullChildGuardianStates(ws);
            // … und aus den Spiegeln nehmen, was zu keinem dieser Kinder mehr
            // gehört — der Rest eines Verwalters, der entfernt wurde, während
            // dieses Gerät den Push nicht bekam.
            dropMirrorsOfUnlinkedChildren(
              Array.isArray(msg.linked_children) ? msg.linked_children.length : 0,
            );
          }

          // 448ax: Verwalter-Liste (guardians) aus dem auth_ok server-autoritativ
          // lokal nachziehen. Bisher wurde der Verwalter NUR beim live empfangenen
          // `child_linked`-Event gesetzt (setKindStatus). Verpasste das Kind dieses
          // Event (WebSocket-Reconnect-Fenster direkt nach Konto-Reset/Verknüpfen),
          // blieb getVerwalter() leer → der contact_reverse des Elternteils wurde
          // dauerhaft verworfen (Zeile 1829) → kein P2P → Anruf verschwindet beim
          // Anrufer. Der Server liefert die guardians ownership-geprüft in JEDEM
          // auth_ok; wir spiegeln sie, damit das Kind seinen Verwalter auch ohne das
          // Live-Event kennt. Ein gelöster Link liefert serverseitig leere guardians
          // → kein fälschliches Re-Locken (setKindStatus läuft dann nicht).
          // 834: Nur mit einer OUT-OF-BAND bezeugten Verwalter-ID (Anker-Satz)
          // reparieren — der Server ist Bote, nicht Autoritäts-Quelle. Eine nie
          // gescannte ID (z.B. vom bösartigen Server in den freien Zweit-Platz
          // eingeschoben) wird verworfen und still geloggt.
          if (msg.is_child && Array.isArray(msg.guardians)) {
            for (const parentId of msg.guardians as string[]) {
              if (typeof parentId === 'string' && parentId && !getVerwalter().includes(parentId)) {
                if (isGuardianAnchored(parentId)) setKindStatus(parentId);
                else console.warn('[834] auth_ok-Verwalter ohne bezeugten Anker verworfen:', parentId);
              }
              // 1353d: Steht dieser Verwalter, ist eine noch wartende Bitte an ihn
              // erledigt — auch wenn das Gerät den `child_linked`-Push verpasst hat
              // (offline im Moment der Bestätigung). Ohne diesen Satz schickt die
              // Outbox sie weiter im Minuten-Takt an jemanden, der längst zugestimmt
              // hat, und der Verwalter bekommt sie immer wieder vorgelegt.
              if (typeof parentId === 'string' && parentId) clearPendingChildLink(parentId);
            }
          }
          // 1725 (Karte 0.1.91): Festhalten, WELCHE der genannten Verwalter dieses
          // Gerät mangels Anker nicht übernommen hat — die Karte „Deine Familie"
          // sagt es dem Kind statt „Noch keine Verwalter verknüpft.". Diese
          // bewiesene Antwort ersetzt den Vermerk ganz: was jetzt bezeugt ist oder
          // nicht mehr genannt wird, ist damit weg. Fehlt `is_child` (Nachweis
          // fehlgeschlagen), bleibt er unberührt — wie alles andere hier.
          if (msg.is_child === true && Array.isArray(msg.guardians)) noteClaimedGuardians(msg.guardians);
          else if (msg.is_child === false) clearDroppedGuardians();

          // Synchroner Erst-Lauf der Familien-Kontakt-Anlage (Schlüssel aus
          // früheren Sitzungen). Der zweite Lauf nach dem `msg.keys`-Lernen oben
          // fängt Schlüssel ab, die erst in diesem auth_ok kamen (417d).
          void syncFamilyContacts();

          // 483h: Der Server-Offline-Puffer (GET /child-settings/pending) ist WEG —
          // er verstieß gegen die eiserne Regel „Server speichert nichts". Verpasste
          // Verwalter→Kind-Zustellungen (Einstellungen/Kontakte/Kalender) holt das
          // Kind jetzt rein P2P nach: der Kind-Pull oben (child_pull_guardian_settings)
          // lässt den Verwalter seine lokal gehaltene Outbox erneut zustellen.

          // 1617: Hier stand die Auffrischung des Erben-Übergabe-Stands beim
          // Wiederverbinden. Der Endpunkt `/spaces/founder-deletion-status` ist
          // mit dem ganzen Erbfolge-System ausgebaut.

          return;
        }

        // 997a/1094b: Ein anderes Gerät desselben Kontos hat die AL-ID gewechselt —
        // oder wir haben sie zwangsgetauscht (2.1.19). Der Server schickt den neuen
        // Wert an alle online Geschwister-Geräte; ohne diese Zeile stünde dort bis
        // zum nächsten Start die alte ID (`saveAlId` feuert das Update-Event, ein
        // offenes Profil zieht live nach). Reine Zustands-Meldung, kein Inhalt.
        // 1301e: Die eigene AL-ID kommt vom Server, nicht aus dem Rahmen — genau
        // wie der gleichlautende Teilweg im `auth_ok` (1301b). Ein Fremder konnte
        // diesem Gerät sonst eine beliebige AL-ID unterschieben; sie steht danach
        // im eigenen Profil und im QR-Code, und der Mensch gibt sie weiter.
        // `askAccountTruth` fragt `/whoami` mit Eigentümer-Nachweis; der Server
        // gibt die eigene AL-ID seit 1245 nur gegen Signatur heraus.
        // 2729x: the support has an answer for this person. The frame is only a
        // knock — its content is never taken; the answer is fetched with this
        // device's own session (support-tickets.ts), like `al_id_changed` below.
        if (msg.type === 'support_reply') {
          void checkSupportAnswers();
          return;
        }
        // 7240: something new in a wish for Aregoland — a knock like the one above.
        if (msg.type === 'public_wish_news') {
          void checkPublicWishNews();
          return;
        }

        // 2826m: someone waits in the pair room with this identity that this
        // device has not opened (a removed contact, a stranger). Opened for a
        // moment; the channel's gate decides about every packet (pair-knock.ts).
        if (msg.type === 'pair_knock') {
          if (!identity?.deviceId || answerPairKnock(manager, identity.deviceId, msg.peer) === 'ignored') return;
          // 7197ak: the sender may be gone again; what it laid on the relay is here at once.
          void import('@/app/lib/relay-mailbox').then((m) => m.takeRelayMailOnWake()).catch(() => { /* next open */ });
          return;
        }

        // 4220cl: a contact's Nest brings what that contact's own device sealed
        // and signed for me while all their devices are off — checked, filed
        // through the line's own handlers, receipt to the Nest (nest-carry-receive.ts).
        // 4895: a further identity's instance takes only a carried house leave.
        // 4353c: a contact's Nest knocks for the direct line (it has something
        // for me). The room opens only for a Nest whose card I hold, under
        // that card's line key (nest-contact-line.ts).
        if (msg.type === 'nest_line_knock') {
          if (identity?.deviceId && (!msg.room || msg.room === `inbox:${identity.deviceId}`)) {
            void import('@/app/lib/nest/nest-contact-line').then((m) => m.answerNestLineKnock(msg)).catch(() => { /* next knock */ });
          }
          return;
        }

        if (msg.type === 'nest_carry') {
          if (identity?.deviceId && (!msg.room || msg.room === `inbox:${identity.deviceId}`)) {
            // 4895: as the identity whose inbox it is — a further one takes only a carried house leave.
            void import('@/app/lib/nest/nest-carry-receive').then((m) => m.handleNestCarry(msg, { identity })).catch(() => { /* next carry */ });
          }
          return;
        }

        if (msg.type === 'al_id_changed' && typeof msg.al_id === 'string' && msg.al_id) {
          const idAl = identity;
          if (!idAl) return;
          void askAccountTruth(idAl).then((wahrheit) => {
            if (wahrheit.status !== 'ok' || !wahrheit.alId) return;
            saveAlId(wahrheit.alId);
          });
          return;
        }

        // 1301b: Beide Lösch-Wege — `auth_error {error:'account_deleted'}` und der
        // Lösch-Ping `account_deleted` — sind jetzt REINE WECKRUFE. Der Rahmen
        // selbst löst nichts mehr aus; gefragt wird der Server über den zweiten
        // Kanal, mit Eigentümer-Nachweis (`askAccountTruth` → `/whoami`, 410).
        //
        // DER BEFUND (gemessen, 1298 Schritt C): beide führten ohne jede Prüfung
        // auf `triggerAccountAutoReset()` → `wipeLocalAccount()`. Eine rohe
        // Verbindung ohne Anmeldung löschte damit ein fremdes Konto
        // unwiederbringlich — der Privatschlüssel ist danach weg, und es gibt kein
        // Zurück (**S4**). Aras' Maßstab aus 1131q: ein Gerät löscht sich nie auf
        // Zuruf von außen. Nach dieser Änderung tut es das auch nicht mehr — es
        // löscht sich auf seine EIGENE, nachgewiesene Feststellung hin.
        //
        // Der „kein zweiter Roundtrip nötig" von 1137a war genau der Fehler: der
        // gesparte Roundtrip WAR der Nachweis. Er kostet eine HTTPS-Anfrage, und
        // zwar nur in dem Moment, in dem ohnehin gerade ein Konto endet.
        //
        // Unsicherheit löscht nie: Netz weg, Server schweigt, 404 → `unknown`, und
        // hier passiert nichts. Ein Angreifer, der den zweiten Kanal stört,
        // erreicht damit nur, dass gar nichts geschieht.
        if (msg.type === 'auth_error') {
          console.error('Auth fehlgeschlagen:', msg.error, msg.message);
          if (msg.error === 'account_deleted') void bestaetigeKontoEnde();
          return;
        }

        if (msg.type === 'account_deleted') {
          void bestaetigeKontoEnde();
          return;
        }

        // 685: Live-Anstoß des Servers — für DIESES Gerät liegt ein Geräte-
        // Widerruf-Flag (es wurde aus dem Konto entfernt / als verloren gemeldet).
        // Reiner Weckruf ohne Inhalt: die Wahrheit holt und verifiziert
        // maybeCheckRevocation selbst (signiertes Flag gegen das lokale Roster);
        // erst bei gültigem Signal säubert sich das Gerät. `force` umgeht nur
        // die Drossel, nie die Prüfung.
        if (msg.type === 'device_revoked') {
          void maybeCheckRevocation({ force: true });
          return;
        }

        // 1159: Derselbe Weckruf für die Fern-Stilllegung — ein anderes eigenes
        // Gerät hat dieses hier zugemacht. Ebenfalls inhaltslos: die Wahrheit
        // holt und verifiziert `maybeCheckSuspension` selbst (signiertes Flag
        // gegen das lokale Roster), `force` umgeht nur die Drossel.
        if (msg.type === 'device_suspended') {
          void maybeCheckSuspension({ force: true });
          return;
        }

        // 5356bf: someone asked for the account's recovery copy — content-free;
        // the requests themselves are read from the server (the „warst du das?" notice).
        if (msg.type === 'recovery_copy_requested') {
          void checkRecoveryCopyRequests();
          return;
        }

        // Aufgabe 36: FSK ist kontoweit. Ein anderes Gerät desselben Kontos hat
        // die Stufe geändert — der Server pusht den neuen Wert. saveFsk feuert
        // `aregoland-fsk-updated`, worauf App/Dashboard live neu rendern und das
        // Feature-Gating sofort auf- bzw. zugeht.
        //
        // 1714: ZWEI Anwender, und der Unterschied ist die Richtung. Eine
        // VERBÜRGTE Stufe hebt nur an (`applyAccountFsk`) — der `>=`-Riegel dort
        // ist der Schutz gegen das Antwort-Rennen aus 1079. Eine frei GEWÄHLTE
        // (`self_set`) darf auch senken, sonst käme eine Herabstufung auf den
        // anderen Geräten des Kontos nie an: sie stünden weiter auf der alten,
        // höheren Stufe, und `getAccountFsk` (es nimmt das Maximum) läse genau
        // die. Die Senkung wäre wirkungslos, und zwar still.
        //
        // Die Weiche liegt am Feld, nicht am Vergleich der Zahlen: „kleiner als
        // meine" heißt nicht „frei gewählt", und wer danach entschiede, ließe
        // jede fremde Senkung durch, die der Server nie geschickt hat.
        // 1301b: Die STUFE kommt nicht mehr aus dem Rahmen, sondern vom Server.
        //
        // DER BEFUND (gemessen, 1298 Schritt C): `applyAccountFsk(msg.fsk_stufe)`
        // hob die Konto-Stufe auf jeden beliebigen Wert und setzte `verified:true`.
        // Bei einem Kind fällt damit der Kind-Lock, und es gilt als
        // selbstbestimmt (**R1**, **R2**) — geschickt von einer rohen Verbindung
        // ohne jede Anmeldung.
        //
        // Der Rahmen ist jetzt ein Weckruf; die Zahl liest `askAccountTruth` über
        // `/whoami` mit Eigentümer-Nachweis. Kein Rennen: der Server schreibt die
        // Zeile dieses Geräts (`UPDATE user_auth SET fsk_stufe`) unmittelbar VOR
        // dem Push an dieses Gerät, die Antwort trägt den neuen Wert also schon.
        //
        // `self_set` bleibt als WEICHE stehen, und nur als die: es entscheidet, ob
        // gesenkt werden darf (`applySelfChosenFsk`) oder nur gehoben
        // (`applyAccountFsk` mit seinem `>=`-Riegel gegen das Antwort-Rennen aus
        // 1079). Der WERT kommt in beiden Fällen vom Server. Wer das Feld fälscht,
        // erreicht damit höchstens, dass das Gerät die WAHRE Server-Stufe über den
        // Senk-Pfad übernimmt — das ist kein Angriff, das ist die Wahrheit.
        //
        // Die Warnung von 1714 („die Weiche liegt am Feld, nicht am Vergleich der
        // Zahlen") gilt unverändert und wird hier eingehalten: entschieden wird
        // weiter am Feld. Ihr zweiter Halbsatz — „wer danach entschiede, ließe jede
        // fremde Senkung durch, die der Server nie geschickt hat" — kann nach
        // dieser Änderung gar nicht mehr eintreten: es gibt keine Zahl mehr, die
        // der Server nicht geschickt hat.
        if (msg.type === 'account_fsk_synced' && typeof msg.fsk_stufe === 'number') {
          const senkenErlaubt = msg.self_set === true;
          const id = identity;
          if (!id) return;
          void askAccountTruth(id).then((wahrheit) => {
            if (wahrheit.status !== 'ok') return;
            // 2941h: gleiche Stufe → kein neues Etikett (`applySyncedAccountFsk`).
            applySyncedAccountFsk(wahrheit.fsk, senkenErlaubt);
          });
          return;
        }

        // Aufgabe 1226a: Wolke-Speicher-Modus eines verknüpften Geräts wurde
        // umgestellt. Lokale UI (CloudDeviceBackupTab) refresht über den CustomEvent.
        // 1301e: Reiner Weckruf, ohne einen einzigen Wert aus dem Rahmen.
        // Nachgesehen statt angenommen: der Empfänger (`CloudDeviceBackupTab`)
        // hängt ein `() => { refresh(); }` an dieses Ereignis — er liest das
        // `detail` gar nicht und holt beim Server neu. Die drei Felder wanderten
        // also nur deshalb in die App, weil sie im Rahmen standen. Ein gefälschter
        // Rahmen kostet damit eine Anfrage und zeigt danach die Server-Wahrheit.
        if (msg.type === 'cloud_device_mode_changed') {
          window.dispatchEvent(new CustomEvent('aregoland-cloud-device-mode-changed'));
          return;
        }

        // Aufgabe 503e: Gerät-per-QR-Pairing — ein bestehendes Gerät hat den
        // verschlüsselten Account-Anker an dieses (neue) Gerät zugestellt. Reines
        // Durchreichen per CustomEvent an den Onboarding-Screen, der mit dem
        // eigenen Private-Key entschlüsselt und sich verknüpft. Der Anker ist
        // Ende-zu-Ende verschlüsselt (PWCv1) — der Server sah nur Ciphertext.
        // Entschlüsseln ist kein Ja: beigetreten wird erst mit dem Kurzcode, den
        // nur der Koppler zeigt (1301ab, `AnchorInbox.pick` in pairing-code-gate.ts).
        if (msg.type === 'device_add_anchor' && typeof msg.sealed === 'string') {
          nativeDeviceLog('pairing: anchor arrived');
          window.dispatchEvent(new CustomEvent('aregoland-device-add-anchor', {
            detail: { sealed: msg.sealed, from: typeof msg.from === 'string' ? msg.from : null },
          }));
          return;
        }

        // 1951b: Ein Kind-Gerät unter 12 hat den Code dieses Geräts gelesen und
        // wartet auf den Verwalter; hier kommen dessen Namen an. Übernommen wird
        // erst nach der eigenen Frage beim Server (`acceptDeviceHoldNotice`).
        if (msg.type === 'device_hold_notice' && typeof msg.sealed === 'string') {
          void acceptDeviceHoldNotice(msg.sealed);
          return;
        }
        // 1951b: Weckrufe ohne Inhalt — die Seiten fragen selbst nach.
        if (msg.type === 'device_hold_changed') {
          onDeviceHoldChanged();
          return;
        }
        if (msg.type === 'child_device_hold_changed') {
          window.dispatchEvent(new Event(CHILD_DEVICE_HOLDS_CHANGED_EVENT));
          return;
        }

        // 582i: Empfangs-Bestätigung vom neuen Gerät — der Anker kam an und die
        // Kopplung ist dort vollzogen. Reines Durchreichen per CustomEvent an das
        // scannende Gerät (QRCodeScreen / AddDeviceByQrCard), das damit echten
        // Erfolg statt nur „abgeschickt" anzeigt.
        if (msg.type === 'device_add_anchor_ack') {
          // 1301u: `proof` reist mit — das Urteil fällt im Warter
          // (`waitForAccountAnchorAck` → `judgeAck`), der die Zahl kennt.
          //
          // 1989y: WELCHE Felder mitreisen, steht nicht mehr hier. Hier stand
          // eine Weiss-Liste mit zwei Schlüsseln, und das dritte Feld aus 1989s
          // fiel genau an dieser Zeile heraus — der Sender schickte es, der
          // Warter brauchte es, und dazwischen warf es diese Stelle weg, ohne
          // dass irgendetwas rot wurde. Die Abbildung liegt jetzt neben dem
          // Sender und dem Verbraucher ({@link deviceAddAckDetail}).
          window.dispatchEvent(new CustomEvent(DEVICE_ADD_ACK_EVENT, {
            detail: deviceAddAckDetail(msg as Record<string, unknown>),
          }));
          return;
        }

        // 598b: Erfolgs-Bestätigung des Nest-Knotens — er hat Code A geprüft und
        // sich verknüpft. Reines Durchreichen per CustomEvent an die „Nest
        // hinzufügen"-Karte (AddNestCard), die damit echten Erfolg statt nur
        // „abgeschickt" anzeigt.
        if (msg.type === 'nest_pair_anchor_ack') {
          window.dispatchEvent(new CustomEvent('aregoland-nest-pair-ack', {
            detail: {
              from: typeof msg.from === 'string' ? msg.from : null,
              proof: typeof msg.proof === 'string' ? msg.proof : null,
              // 6264: the Nest's home-network address, sealed (nest-pairing.ts openPairAddr).
              addr: typeof msg.addr === 'string' && msg.addr.length <= 512 ? msg.addr : null,
            },
          }));
          return;
        }

        // 1175c: Sender-Key-Share von einem anderen Raum-Mitglied empfangen.
        // Server hat den Envelope unverändert relayt — wir entschlüsseln mit
        // unserer 1:1-libsignal-Session und persistieren den AES-Sender-Key.
        if (msg.type === 'space_sender_key_share' && msg.payload && identity) {
          // 5644a: the same key also comes over the house's node line
          // (house-sync-line.ts); the copy of the other way is dropped before
          // it is opened — an Olm message opens once.
          if (!houseSyncPasses(isFromHouseLine(e) ? 'house' : 'server', msg.payload)) return;
          handleIncomingSenderKeyShare(msg.payload, identity.deviceId).catch(err => {
            console.warn('[sender-keys] incoming share handler failed', err);
          });
          return;
        }

        if (msg.type === 'presence_update' && msg.statuses) {
          // 1301d: Hier stand `recordContact()` — der Stempel der Verlust-Sperre.
          // Der Kommentar von 574f begründete ihn mit „der Server hat
          // geantwortet"; über den offenen Relay stimmt das nicht — geantwortet
          // haben kann auch ein Fremder, und der hielt damit die Sperre eines
          // verlorenen Geräts offen, ohne dass je ein Server-Kontakt stattfand.
          //
          // Der Stempel ist nicht weg, er steht jetzt dort, wo der Satz WAHR ist:
          // in `maybeCheckRevocation`/`maybeCheckSuspension`, gleich hinter der
          // HTTPS-Antwort des Servers. Die beiden stößt die Zeile darunter
          // ohnehin an — die Taktung bleibt also dieselbe, die Begründung wird
          // erst jetzt eine.
          // 574g/685: derselbe natürliche Kontakt-Moment → prüfen, ob ein
          // signiertes Geräte-Widerruf-Flag vorliegt (seit 685 immer aktiv;
          // selbst-gedrosselt, keine eigene Polling-Schleife).
          void maybeCheckRevocation().then(() => maybeCheckSuspension());
          // 469: Online-Status entfernt — keine Anzeige mehr. Der presence_update
          // dient nur noch dem Schlüssel-Lernen (374) und der Outbox-Zustellung (371c).
          // 374 + 371c + 456: Ein beobachtetes Ziel ist online → ERST den live
          // mitgeschickten Identitäts-Schlüssel lernen (self-zertifizierend),
          // DANN offene Erstkontakt-Outbox-Aufträge an dieses Ziel erneut
          // zustellen — aber NUR für Software-Schlüssel-Konten (still im
          // Hintergrund). Touch-Konten stellen NICHT durch das Online-Gehen des
          // Ziels zu (`onContactTargetOnline` no-op für sie): das vermeidet eine
          // präsenz-getriggerte Biometrie-Abfrage; ihr Auftrag wartet auf den
          // App-Start-Drain. Der gelernte Schlüssel ist trotzdem nützlich — er
          // macht den Namen beim späteren Drain sealbar. Outbox-Ziele vorab
          // laden, damit normale Kontakt-Präsenz (leere Outbox) nichts kostet.
          const outboxTargets = new Set(contactOutboxTargets());
          const presenceKeys = (msg.keys && typeof msg.keys === 'object')
            ? (msg.keys as Record<string, JsonWebKey>) : null;
          // 2952c: seal certificates beside the keys (same ids), checked on learning.
          const presenceSealCerts = (msg.sealCerts && typeof msg.sealCerts === 'object')
            ? (msg.sealCerts as Record<string, unknown>) : null;
          // 1377f: auch ohne Schlüssel und ohne Outbox — der Stand an die
          // Bridge-Warteschlange ist sonst veraltet (siehe auth_ok). Seit 1377f
          // ist jede `presence_update` die Antwort auf ein eigenes
          // `update_presence` mit der VOLLEN Beobachtungs-Liste (`presenceWatchList`),
          // also ein ganzer Stand und kein Teilstand.
          if (identity) {
            void (async () => {
              if (presenceKeys) {
                for (const [id, jwk] of Object.entries(presenceKeys)) {
                  await learnPresenceKeyAndSealCert(id, jwk, presenceSealCerts);
                }
              }
              // 548l: Ein Haus-Mitglied geht online → offene Cross-Owner-Sendungen
              // an genau dieses Gerät erneut zustellen (lokale Outbox, kein Server-
              // Puffer). Die online-Belege sind die mitgelieferten Schlüssel bzw.
              // die wahren statuses-Einträge.
              {
                const onlineNow = new Set<string>(presenceKeys ? Object.keys(presenceKeys) : []);
                for (const [id, online] of Object.entries(msg.statuses)) if (online === true) onlineNow.add(id);
                for (const id of onlineNow) void flushCrossOwnerOutbox(id);
                // 812d: gleiches Muster für die Kind→Verwalter-Bridge — voller
                // Stand, damit ein inzwischen offline gegangenes Verwalter-Gerät
                // nicht weiter als erreichbar gilt.
                noteGuardianPresence([...onlineNow]);
              }
              if (outboxTargets.size > 0) {
                // 467b: Unter 469 ist der sichtbare Status IMMER null (alle
                // versteckt). Ein mitgelieferter Identitäts-Schlüssel ist der Beleg,
                // dass das Ziel JETZT online ist — daran (statt am verborgenen
                // Status) die Wiederholung auslösen. Alt-Pfad bleibt Fallback.
                const onlineIds = new Set<string>(presenceKeys ? Object.keys(presenceKeys) : []);
                for (const [id, online] of Object.entries(msg.statuses)) {
                  if (online === true) onlineIds.add(id);
                }
                for (const id of onlineIds) {
                  if (outboxTargets.has(id)) onContactTargetOnline(identity, id);
                }
              }
            })();
          }
          return;
        }

        // Kind-Eltern-Verknuepfung — Toast anzeigen (Dedup: nur einmal pro child_id/parent_id)
        //
        // 2941g: Die KIND-Seite (`role: 'child'`) trägt danach einen Verwalter ein
        // und senkt die Stufe auf 0. Der Rahmen kommt über den offenen Inbox-Raum,
        // und der bezeugte Anker (834) ist wachstums-only — ein Ex-Verwalter
        // bleibt darin. Darum fragt das Kind zuerst den Server (eigenes Konto,
        // Eigentümer-Nachweis), ob dieser Verwalter wirklich eingetragen ist; nur
        // ein klares Ja lässt den Zweig laufen. Die Verwalter-Seite bleibt, wie
        // sie ist (sie prüft gegen die eigene Kind-Liste, `isMyChild`).
        if (msg.type === 'child_linked') {
          const id = identity;
          if (msg.role === 'child' && typeof msg.parent_id === 'string' && msg.parent_id) {
            const parentId = msg.parent_id;
            void (async () => {
              if (!id) return;
              // 2955fa: a `null` (429, network) is asked again, not taken as a no.
              const linked = await askUntilAnswered(() => askGuardianStillLinked(id, parentId));
              if (linked !== true) {
                console.warn('[2941g] child_linked verworfen — der Server führt diesen Verwalter nicht, oder es war nichts zu erfahren');
                logGuardianAnswerIn('child_linked', linked === null ? 'no_answer' : 'not_listed');
                return;
              }
              child.handleChildLinked(msg);
            })();
            return;
          }
          // 2955cf: the guardian side right after its own „Bestätigen". The
          // linked-children cache fills only from the next owner-proven
          // /whoami (2958bt) — this frame comes before it, so `isMyChild` still
          // said no and the guardian's card never went to the child: the child
          // had no contact for its guardian and read „Verknüpft mit Unbekannt".
          // Asked here the same way as on the child side: my OWN account, with
          // owner proof, must list the child.
          if (msg.role === 'parent' && typeof msg.child_id === 'string' && msg.child_id && !isMyChild(msg.child_id)) {
            const childId = msg.child_id;
            void (async () => {
              if (!id) return;
              const linked = (await askUntilAnswered(() => askChildStillLinked(id, childId))) === true;
              child.handleChildLinked(msg, linked ? { serverConfirmedChild: true } : undefined);
            })();
            return;
          }
          child.handleChildLinked(msg);
          return;
        }

        // 1353d: Ein Kind bittet darum, sich mit MIR als Verwalter zu verknüpfen.
        // Der Rahmen kommt über den BLINDEN Inbox-Relay — in einen Inbox-Raum kann
        // jeder schreiben. `acceptIncomingChildLinkRequest` rechnet darum nach, ob
        // er an mich gerichtet ist, der mitgeschickte Schlüssel die behauptete
        // Kind-ID ergibt und die Unterschrift dazu passt; sonst fliegt er stumm weg
        // (fail-closed). Angelegt wird nichts — die Bitte wartet im Familien-Tab,
        // bis der Mensch sie bestätigt.
        if (msg.type === 'child_link_request') {
          const me = identity?.deviceId;
          if (me) void acceptIncomingChildLinkRequest(me, msg as Record<string, unknown>);
          return;
        }

        // 7105: the guardian's device asks who asks — the request goes again, with
        // my name sealed to the key that certifies the id from his code.
        if (msg.type === 'child_link_name_ask') {
          void answerChildLinkNameAsk(msg as Record<string, unknown>);
          return;
        }

        // 1353d: Gegenstück — der Verwalter hat abgelehnt. Der wartende Eintrag auf
        // dem Kind-Gerät bleibt sichtbar stehen und trägt jetzt den Grund, statt
        // dass das Kind endlos wartet (**P14**). Auch hier gilt die Unterschrift,
        // nicht der Absender-Rahmen.
        if (msg.type === 'child_link_declined') {
          const me = identity?.deviceId;
          if (me) {
            void (async () => {
              const parentId = await verifyChildLinkDecline(me, msg as Record<string, unknown>);
              if (parentId) markPendingChildLinkDeclined(parentId);
            })();
          }
          return;
        }

        // ── 1586: Der VORHANDENE Verwalter wird um Zustimmung gefragt ─────────
        //
        // Sitzt schon jemand auf dem Kind-Konto, entsteht ein zweiter Platz nur
        // mit seiner Zustimmung (`/child-link`). Das Kind fragt ihn hierüber; der
        // Rahmen kommt über denselben blinden Relay wie die Bitte oben, also
        // rechnet `acceptIncomingConsentRequest` nach — an mich gerichtet, für
        // eines MEINER Kinder, Schlüssel und Unterschrift passen. Sonst fliegt er
        // stumm weg (fail-closed). Entschieden wird nichts, die Frage wartet im
        // Familien-Tab.
        if (msg.type === 'child_link_consent_request') {
          const me = identity?.deviceId;
          if (me) void acceptIncomingConsentRequest(me, msg as Record<string, unknown>);
          return;
        }

        // 1586: Die Antwort darauf, zurück beim KIND. Zugestimmt — die
        // Unterschrift hängt sich an die wartende Bitte und reist ab jetzt zum
        // neuen Verwalter mit. Auch hier gilt die Unterschrift, nicht der Rahmen.
        if (msg.type === 'child_link_consent') {
          const me = identity?.deviceId;
          if (me) void applyIncomingChildLinkConsent(me, msg as Record<string, unknown>);
          return;
        }

        // 1586: Abgelehnt — es entsteht kein zweiter Platz. Der wartende Eintrag
        // bleibt sichtbar stehen und trägt den Grund, statt dass das Kind rät,
        // warum nichts passiert (**P14**).
        if (msg.type === 'child_link_consent_declined') {
          const me = identity?.deviceId;
          if (me) void applyIncomingChildLinkConsentDecline(me, msg as Record<string, unknown>);
          return;
        }

        // 417k: Verwalter hat die Verknüpfung zu einem Kind gelöst.
        //
        // 2941g: Beide Seiten räumen danach etwas weg — der Verwalter das Kind
        // samt Kontakt-Zeilen, das Kind seinen Verwalter (und fällt ohne letzten
        // Verwalter auf Stufe 0 zurück). Der Rahmen kommt über den offenen
        // Inbox-Raum; die lokale Schranke (`isMyChild`) nahm einem Fälscher nur
        // die freie Wahl des Betreffs. Jetzt gilt dieselbe Bauform wie bei
        // `child_detached`: gefragt wird das EIGENE Konto mit Nachweis, und nur
        // ein klares „steht nicht mehr da" lässt den Zweig laufen (**S10**).
        if (msg.type === 'child_unlinked') {
          const id = identity;
          const me = id?.deviceId ?? '';
          const kindId = typeof msg.child_id === 'string' ? msg.child_id : '';
          const verwalterId = typeof msg.parent_id === 'string' ? msg.parent_id : '';
          void (async () => {
            if (!id) return;
            if (kindId && kindId !== me) {
              if ((await askChildStillLinked(id, kindId)) !== false) {
                console.warn('[2941g] child_unlinked verworfen — die Verknüpfung steht beim Server noch, oder es war nichts zu erfahren');
                return;
              }
              child.handleChildUnlinked(msg);
              return;
            }
            // 2943 D8: the child side asks its own guardian slots — the same
            // answer says whether the server still holds this account as a child.
            if (!verwalterId) return;
            const slots = await askOwnGuardianSlots(id);
            if (!slots || slots.guardians.includes(verwalterId)) {
              console.warn('[2941g] child_unlinked verworfen — der Server führt diesen Verwalter noch, oder es war nichts zu erfahren');
              return;
            }
            child.handleChildUnlinked(msg, { serverStillChild: slots.isChild });
          })();
          return;
        }

        // Verwalter: Kind hat FSK hochgestuft
        if (msg.type === 'child_fsk_upgraded' && msg.child_id) {
          child.handleChildFskUpgraded(msg);
          return;
        }

        // Kind/Verwalter: Vollständiges Profil-Sync vom Verwalter. 368h: läuft
        // Ende-zu-Ende (PWCv1) über `encrypted_profile`; `profile` (Klartext)
        // bleibt nur als Übergang für evtl. in-flight Alt-Nachrichten zugelassen.
        if (msg.type === 'child_profile_sync' && msg.child_id && (msg.encrypted_profile || msg.profile)) {
          child.handleChildProfileSync(msg, ws);
          return;
        }

        // 1617: Hier standen drei Erben-Rufe — `space_founder_deleted`,
        // `space_heir_advanced` und `space_heir_accepted`. Der Server sendet sie
        // nicht mehr; das Erbfolge-System ist ersatzlos ausgebaut (Aras, 1617c).
        // `space_grace_expired` bleibt: das Haus fällt weiterhin, wenn nach dem
        // Wegfall des Gründer-Kontos in der Frist niemand übernimmt.
        // 1301d: Erst beim Server nachfragen, dann löschen.
        //
        // DER BEFUND (1298 Schritt C): Dieser Zweig löschte das Haus lokal UND
        // schrieb es nach `aregoland_deleted_spaces`. An diesem Grabstein prallt
        // jeder künftige `space_sync` ab — der Mensch ist dauerhaft aus einem
        // Haus draußen, bis er von Hand neu beitritt. Ausgelöst von einem Rahmen,
        // den jeder in den offenen Relay legen kann.
        //
        // Der Rahmen ist jetzt ein Weckruf; die Wahrheit holt `askSpaceStanding`
        // über `GET /spaces/<id>/subscription` mit Sitzungs-Token. Nur ein
        // eindeutiges `gone` räumt hier etwas weg; ohne Sitzung, bei Netz-Fehler
        // oder wenn das Haus steht, passiert NICHTS (**S10**).
        //
        // Kein Rennen: der Server schickt diesen Rahmen erst NACH
        // `deleteSpaceCompletely` (`finalDeleteSpaceAfterGrace`) — die Abo-Zeile
        // ist dann schon weg, die Nachfrage sieht also 404.
        if (msg.type === 'space_grace_expired' && msg.space_id) {
          const graceSpaceId = String(msg.space_id);
          void askSpaceStanding(graceSpaceId).then((stand) => {
            if (stand.status !== 'gone') {
              console.warn('[1301d] space_grace_expired verworfen — der Server führt dieses Haus weiter', stand.status);
              return;
            }
          try {
            // Fresh read after the await, one synchronous read-modify-write.
            const parsedGrace: unknown = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
            const existing: any[] = Array.isArray(parsedGrace) ? parsedGrace : [];
            const filtered = existing.filter((s: any) => s?.id !== msg.space_id);
            if (filtered.length !== existing.length) {
              const spaceName = existing.find((s: any) => s?.id === msg.space_id)?.name || 'Aregoland';
              writeLocal(SPACES_KEY, JSON.stringify(filtered));
              const deletedRaw: unknown = (() => { try { return JSON.parse(readLocal(DELETED_KEY) ?? '[]'); } catch { return []; } })();
              const deletedList: string[] = Array.isArray(deletedRaw) ? deletedRaw.filter((x): x is string => typeof x === 'string') : [];
              if (!deletedList.includes(msg.space_id)) deletedList.push(msg.space_id);
              writeLocal(DELETED_KEY, JSON.stringify(deletedList));
              notifySpacesChanged();
              try {
                const d = spaceDecision(msg.space_id);
                if (d.show) {
                  postAppNotification(spaceName, {
                    body: i18n.t('spaceInbox.graceExpiredBody', { name: spaceName }),
                    tag: `space-grace-expired-${msg.space_id}`,
                    silent: !d.sound,
                  }, targetForSpace());
                }
              } catch (err) { console.warn('[2945] space_grace_expired: notice failed', err); }
            }
          } catch (err) { console.warn('[2945] space_grace_expired: local removal failed', graceSpaceId, err); }
          });
          return;
        }

        // 1617 Schritt AJ: Das Gründer-Konto ist weggefallen — das Haus läuft
        // noch bis `grace_ends_at` und wird dann gelöscht.
        //
        // Der Zustand wird HIER abgelegt und nicht bloß als Ereignis
        // weitergereicht: ein Rundruf erreicht nur den, der gerade angemeldet
        // ist. Wer in dem Augenblick offline war, holt denselben Stand beim
        // nächsten Öffnen des Hauses über `GET /spaces/:id/subscription` nach —
        // zwei Quellen, ein Topf (`space-founder-gone-status.ts`).
        //
        // Das Datum kommt vom Server, hier wird nichts gerechnet: eine Frist,
        // die das Gerät sich selbst ausrechnet, weicht bei falsch gestellter Uhr
        // von dem Tag ab, an dem wirklich abgebaut wird (**P16**).
        // 1301d: Die Standzeit kommt vom Server, nicht aus dem Rahmen. Ein
        // Fremder konnte sonst einem Mitglied „dein Gründer ist weg, in 60 Tagen
        // ist Schluss" in die App schreiben — samt Datum, samt Meldung. Und die
        // Marke, die er damit pflanzt, trägt weiter: `space_heir_accepted`
        // verlässt sich darauf, dass sie echt ist.
        //
        // Beide Richtungen kommen aus derselben Antwort, wie im Haus-Bildschirm
        // (1617 Schritt AJ): steht eine Frist, wird sie gesetzt; steht keine, wird
        // die Marke WEGGENOMMEN. Ein Zustand, der sich nur setzen und nie
        // zurücknehmen lässt, trüge den Hinweis irgendwann gegen die Wirklichkeit.
        if (msg.type === 'space_founder_gone' && msg.space_id) {
          const goneSpaceId = String(msg.space_id);
          void askSpaceStanding(goneSpaceId).then((stand) => {
            if (stand.status !== 'alive') {
              console.warn('[1301d] space_founder_gone verworfen — kein verlässlicher Stand', stand.status);
              return;
            }
            try {
              if (stand.founderGoneAt) markFounderGone(goneSpaceId, stand.founderGoneAt, stand.graceEndsAt);
              else clearFounderGone(goneSpaceId);
            } catch (err) { console.warn('[2945] space_founder_gone: state not stored', goneSpaceId, err); }
          });
          return;
        }

        // 1617 Schritt D: Bewegung an einer Gründer-Übertragung — freigegeben,
        // abgelehnt, zurückgezogen, vollzogen. SpacesScreen lauscht auf das
        // CustomEvent und liest den Stand neu.
        //
        // Die Meldung trägt bewusst KEINE Geräte-Kennung und keinen Grund-Text
        // an den künftigen Gründer: sie sagt nur, dass sich etwas bewegt hat.
        // Was ihn angeht, gibt der Server ihm am Antrag heraus — dort steht der
        // Riegel, wer was sehen darf, und zwei Fassungen davon liefen
        // auseinander.
        if (msg.type === 'space_founder_transfer' && msg.space_id) {
          try {
            window.dispatchEvent(new CustomEvent('aregoland-space-founder-transfer', {
              detail: { space_id: msg.space_id, status: msg.status ?? null },
            }));
          } catch {}
          return;
        }

        // 1217c: Haus-Knoten — neue Registrierung / Widerruf. Server schickt
        // den Event nur an den Setzer/Widerrufer. SpacesScreen hört auf die
        // CustomEvents und refresht seine Knoten-Liste live.
        // 1301e: Beide Knoten-Zweige sind reine Weckrufe — GEMESSEN, nicht
        // angenommen. Das Deckblatt hielt für offen, ob der Haus-Bildschirm
        // `msg.node` übernimmt; er tut es nicht: beide Zuhörer prüfen allein, ob
        // das Ereignis das gerade offene Haus betrifft, und rufen dann `load()`
        // — die Knoten-Liste kommt vom Server. Darum reist jetzt nur noch die
        // Haus-Kennung mit, und ein Riegel braucht es hier gar nicht.
        if (msg.type === 'space_node_registered' && msg.node) {
          window.dispatchEvent(new CustomEvent('aregoland-space-node-registered', {
            detail: { node: { space_id: (msg.node as { space_id?: unknown }).space_id } },
          }));
          return;
        }
        if (msg.type === 'space_node_revoked' && msg.id && msg.space_id) {
          window.dispatchEvent(new CustomEvent('aregoland-space-node-revoked', {
            detail: { space_id: msg.space_id },
          }));
          return;
        }

        // 5725: a house set or lifted a time block on this identity. A wake-up
        // only, like the node frames above: the house screen asks its own
        // blocks again with the signed list (`/soft-blocks`), so the input
        // closes and frees itself without a reload. Nothing of the frame is
        // taken but the house id it names, to skip houses not open.
        if (msg.type === 'soft_block_set' || msg.type === 'soft_block_revoked') {
          window.dispatchEvent(new CustomEvent('aregoland-soft-blocks-changed', {
            detail: { space_id: typeof msg.scope_target === 'string' ? msg.scope_target : null, identity: identity.deviceId },
          }));
          return;
        }

        // 7197x: a house set or lifted a ban on somebody. A wake-up only: who it
        // is, is asked of the server (`house-closed.ts`).
        if (msg.type === 'house_doors_changed') {
          window.dispatchEvent(new CustomEvent('aregoland-house-doors-changed', {
            detail: { space_id: typeof msg.space_id === 'string' ? msg.space_id : null },
          }));
          return;
        }

        // 1197: Der Live-Hinweis „du wurdest gesperrt/entsperrt" ist weg. Er
        // versorgte allein den Bildschirm „Aktive Sperren", und der ist genau
        // die Anzeige, die es nicht mehr geben soll: wer dauerhaft ausgesperrt
        // ist, sieht das Haus gar nicht mehr, statt es gesperrt zu sehen (P14 —
        // darf der Grund nicht heraus, ist die Sache nicht da). Der Server
        // schickt die beiden Nachrichten seit 1197 nicht mehr.

        // Verwalter: der AL-ID-Hinweis des Servers über ein Kind (`notifyGuardiansOfAlIdChange`).
        // 2941cl: den Klartext-Rahmen des Kindes leitet der Server nicht mehr weiter.
        if (msg.type === 'child_profile_self_edit' && msg.child_id && msg.profile) {
          child.handleChildProfileSelfEdit(msg);
          return;
        }

        // Kind: FSK 18 — Loslösung vom Verwalter
        // 1301b: Die Lösung von den Verwaltern wird beim Server nachgefragt.
        //
        // DER BEFUND (gemessen, 1298 Schritt C): einzige Schranke war `isMe`. Der
        // Zweig löschte `is_child`, setzte `accountType:'adult'`, leerte
        // `guardians` und rief `clearGuardianLocks()` — auf einen Rahmen hin, den
        // jeder in den offenen Relay legen kann (**R2**). Dass das nächste
        // `auth_ok` einen Teil davon heilt, war Zufall, keine Absicherung.
        //
        // WORAN DER NACHWEIS HÄNGT: an der Stufe, denn daran hängt die Lösung auch
        // beim Server. Er löst ein Konto von seinen Verwaltern, sobald es 18
        // erreicht (`setAccountGuardians(null, null)`), ohne dass jemand darum
        // bittet — die Lösung ist also keine Anweisung, sondern eine Folge. Steht
        // beim Server keine 18, hat es die Lösung nicht gegeben.
        //
        // Zwei Seiten, zwei Fragen — beide nach dem EIGENEN Konto, mit
        // Eigentümer-Nachweis. Bin ICH das gelöste Kind, frage ich nach meiner
        // Stufe. Bin ich der Verwalter, frage ich, ob das Kind noch in MEINER
        // Liste steht (1276): die Stufe eines fremden Kontos gibt der Server
        // nicht mehr ohne Nachweis heraus (**R4**), und ich brauche sie auch
        // nicht — fehlt das Kind, ist die Verknüpfung beim Server beendet, und
        // das Profil vom Gerät zu nehmen ist nach jedem Ende richtig. Steht es
        // noch da, war der Rahmen falsch; ist nichts zu erfahren, bleibt alles
        // (**S10**).
        if (msg.type === 'child_detached') {
          const id = identity;
          const kindId = typeof msg.child_id === 'string' ? msg.child_id : '';
          const binIchDasKind = !!id && kindId === id.deviceId;
          void (async () => {
            if (!id) return;
            if (binIchDasKind) {
              const stufe = await askAccountTruth(id).then(w => (w.status === 'ok' ? w.fsk : null));
              if (stufe === null || stufe < 18) {
                console.warn('[1301b] child_detached verworfen — der Server führt dieses Konto nicht auf 18');
                return;
              }
            } else if ((await askChildStillLinked(id, kindId)) !== false) {
              console.warn('[1276] child_detached verworfen — das Kind steht beim Server noch unter mir, oder es war nichts zu erfahren');
              return;
            }
            child.handleChildDetached(msg);
          })();
          return;
        }

        // Kind: Verwalter hat fremden Kontakt genehmigt (1186e — Verwalter-Inbox-Approve-Flow)
        if (msg.type === 'child_contact_approved' && typeof msg.contact_device_id === 'string') {
          // 467: belegen, dass der Live-WS-Push hier ankommt (trennt „Push nie
          // empfangen" von „empfangen, aber in applyApprovedContact verworfen").
          console.info('[467] child_contact_approved WS-Push empfangen', { contact: msg.contact_device_id, child: msg.child_id });
          child.handleChildContactApproved(msg);
          return;
        }

        // Kind: Verwalter hat einen Kontakt zurückgenommen/entfernt/blockiert (454z, Weg B).
        // Kind prüft die Verwalter-Signatur und entfernt den Kontakt sofort → das
        // Empfänger-Gate verwirft danach jeden Anruf/jede Nachricht dieses Kontakts.
        if (msg.type === 'child_contact_revoked' && typeof msg.contact_device_id === 'string') {
          child.handleChildContactRevoked(msg);
          return;
        }

        // Verwalter (454cx, Hold-und-Pull): Das Kind quittiert einen empfangenen
        // Widerruf → der gehaltene Eintrag fällt weg, das Gerät stellt ihn nicht
        // mehr erneut zu. 454dc: die Quittung wird VERIFIZIERT (signiert + ID↔
        // Schlüssel-Bindung), sonst könnte ein fremder Absender den Widerruf
        // unterdrücken (fail-OPEN). Nur der echt vom Kind quittierte child+contact-
        // Eintrag wird entfernt.
        if (msg.type === 'child_contact_revoked_ack'
            && typeof msg.child_id === 'string' && typeof msg.contact_device_id === 'string') {
          void handleContactRevokedAck(msg);
          return;
        }

        // Verwalter (454cx, Hold-und-Pull): Ein Kind ist online gegangen und fragt
        // nach offenen Widerrufen → seine gehaltenen Widerrufe für genau dieses Kind
        // erneut zustellen (Pull). Kein Server-Speicher.
        if (msg.type === 'child_pull_contact_revokes' && typeof msg.child_id === 'string') {
          void flushPendingContactRevokes(msg.child_id);
          return;
        }

        // Verwalter (483h, Hold-und-Pull): Ein Kind ist online gegangen und fragt
        // nach offenen Verwalter→Kind-Zustellungen → gehaltene Outbox für genau
        // dieses Kind erneut zustellen (Pull). Kein Server-Speicher.
        if (msg.type === 'child_pull_guardian_settings' && typeof msg.child_id === 'string') {
          // 1375w: Der Pull ist der Weg, der ganz OHNE Push auskommt — das Kind
          // stoesst ihn selbst an. Vorher pruefen, ob fuer dieses Geraet noch
          // Notizen eines toten Geschwister-Geraets umzuhaengen sind; die Outbox
          // filtert hart auf die Ziel-Kennung und fasst sie sonst nie an.
          syncAuditRebindFromState();
          void flushGuardianDeliveries(msg.child_id);
          // 1979c: The child is online right now — the moment its key is most
          // likely known. A setting held for want of that key goes out now,
          // not only at the next backoff tick (up to 17 minutes later).
          void flushChildSettingsResend();
          return;
        }

        // Verwalter (483h): Das Kind quittiert den Empfang einer Zustellung
        // (signiert) → gehaltenen Outbox-Eintrag prüfen und löschen.
        if (msg.type === 'guardian_delivery_ack' && typeof msg.child_id === 'string') {
          void handleGuardianDeliveryAck(msg);
          return;
        }

        // Verwalter (3356b): Das Kind lehnt ein Paket endgültig ab (signiert) →
        // nicht mehr nachstellen; die Zeile zeigt „Nicht zugestellt".
        if (msg.type === 'guardian_delivery_refused' && typeof msg.child_id === 'string') {
          void handleGuardianDeliveryRefusal(msg);
          return;
        }

        // Kind (3791): Ja oder Rücknahme eines Kalender-Abos von einer älteren
        // Verwalter-App — nichts wird übernommen, nur quittiert.
        if (msg.type === 'child_calendar_sub_approved' || msg.type === 'child_calendar_sub_revoked') {
          child.handleRetiredCalendarSubAnswer(msg);
          return;
        }

        // Kind (1730): Verwalter hat eine Gruppen-Einladung angenommen. Das
        // Kind prüft die Verwalter-Signatur und nimmt erst dann die gehaltene
        // Einladung auf — ein Server steht bei einer Gruppe nicht dazwischen.
        if (msg.type === 'child_group_join_approved' && typeof msg.group_id === 'string') {
          void child.handleChildGroupJoinApproved(msg);
          return;
        }

        // Child under 12 (4175i): the guardian accepted a held appointment
        // invitation. The child checks the guardian signature and the digest
        // before it files the held invitation as accepted.
        if (msg.type === 'child_calendar_invite_approved' && typeof msg.event_id === 'string') {
          void child.handleChildCalendarInviteApproved(msg);
          return;
        }

        // Kind (1730o): Verwalter hat einem Anlege-Wunsch zugestimmt. Das Kind
        // prüft Unterschrift und Liste und legt erst dann die Gruppe an.
        if (msg.type === 'child_group_create_approved' && typeof msg.request_id === 'string') {
          void child.handleChildGroupCreateApproved(msg);
          return;
        }

        // Kind: Verwalter hat dem Haus-Beitritt zugestimmt (1129a). Die
        // Beitrittsanfrage hat der Server beim Zustimmen schon angelegt — das
        // Kind prüft hier nur die Verwalter-Signatur und stellt seine Anzeige um.
        if (msg.type === 'child_space_join_approved' && typeof msg.space_id === 'string') {
          const approvedSpaceId = msg.space_id;
          void child.handleChildSpaceJoinApproved(msg).then(() => {
            // 1211, erster Fall: Die Outbox stellt zu, bis das Kind quittiert
            // (483h) — eine erneut zugestellte Zustimmung kann also ein Haus
            // betreffen, in dem das Kind längst drin ist. `savePendingRequest`
            // legte darauf eben eine Marke für eine Anfrage an, die niemand
            // mehr beantwortet: eine Anzeige, die nie auflöst. Marke und
            // gehaltene Zusage sind dann beide überholt.
            let alreadyMember = false;
            try {
              const spaces: unknown = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
              alreadyMember = Array.isArray(spaces) && spaces.some((sp: any) => sp?.id === approvedSpaceId);
            } catch { /* unlesbar → wie „nicht drin" behandeln */ }
            if (alreadyMember) {
              removePendingRequest(approvedSpaceId);
              takeHeldJoinResponse(approvedSpaceId);
              return;
            }
            // 1211, zweiter Fall: Kam die Zusage des Gründers vor der
            // Zustimmung an, liegt sie gehalten (siehe `join_response` unten).
            // Erst jetzt steht die Marke, die sie aufschließt — die Zustimmung
            // ist signatur- und replay-geprüft, ihr Ergebnis
            // (`savePendingRequest`) ist also genau der Beleg, den 1157
            // verlangt. Fehlt die Marke, hat die Zustimmung nicht gegriffen (ab
            // FSK 12 wird sie verworfen, 987): dann bleibt die Zusage liegen
            // und verfällt.
            const held = loadPendingRequests().some(r => r.space_id === approvedSpaceId)
              ? takeHeldJoinResponse(approvedSpaceId)
              : null;
            if (!held) return;
            // Abholen statt den gehaltenen Wortlaut anwenden (1297): die Antwort
            // liegt beim Server, bis sie quittiert ist (1220), und nur was er auf
            // die eigene Frage herausgibt, zählt. Ein vor 1297 gehaltener Rahmen
            // kann aus dem offenen Relay stammen — er entscheidet hier nichts
            // mehr, er sagt nur, DASS eine Antwort wartet.
            pullJoinResponses();
          }).catch(() => { /* Zusage bleibt liegen, bis sie verfällt */ });
          return;
        }

        // Verwalter: verschlossene Kind→Verwalter-Bridge (812). EIN Wire-Typ für alle
        // Meldungen eines Kind-Geräts (fremde Kontaktanfrage 302, eigene Entscheidung
        // 343d, Haus-Beitritts-Bitte 1129a, eigene Cloud 590b) — was drin steht, sagt erst der geöffnete Umschlag.
        // Der Server sieht nur den Umschlag.
        if (msg.type === 'child_guardian_relay' && typeof msg.child_id === 'string') {
          child.handleGuardianRelay(msg);
          return;
        }

        // 1707: Verwalter — ein Kind-Gerät meldet, was seine Verwalter gesetzt
        // haben (Profil, Einstellungen, Kalender-Layer, Freigaben). Geprüft an
        // der Unterschrift des Kindes, übernommen je Eintrag nach dem späteren
        // Setz-Zeitpunkt (`child-guardian-state.ts`).
        if (msg.type === 'child_guardian_state' && typeof msg.child_id === 'string') {
          void handleChildGuardianState(msg);
          return;
        }

        // 1707: Kind — ein Verwalter-Gerät fragt beim Verbinden nach diesem Stand.
        if (msg.type === 'guardian_pull_child_state' && typeof msg.child_id === 'string') {
          handleGuardianPullChildState(msg);
          void takeReleaseSealCerts(identity, (msg as { contact_seal_certs?: unknown }).contact_seal_certs);
          // 1824: Ein Verwalter-Gerät ist zurück — der einzige Anlass, an dem das
          // versteckte Kind das erfährt. Wartende eigene Meldungen gehen jetzt raus.
          noteGuardianReturned(msg);
          return;
        }

        // 1824: Kind — ein Verwalter-Gerät quittiert eine Meldung aus der
        // Warteschlange. Erst das macht sie für dieses Gerät zugestellt; geprüft
        // wird im Handler (eigenes Verwalter-Gerät, Unterschrift, wartender Stand).
        if (msg.type === 'guardian_relay_ack' && typeof msg.child_id === 'string') {
          void handleGuardianRelayAck(msg);
          return;
        }

        // 550a: call_permit_granted / call_permit_revoked entfallen — es gibt keine
        // Anruf-Erlaubnis-Scheine mehr. Das Anruf-Gate liegt allein auf dem
        // Empfänger-Gerät (Kontaktliste). Ein Kontakt-Entzug läuft weiterhin über
        // child_contact_revoked (Kind entfernt den Kontakt → Gate verwirft künftige
        // Anrufe), nur ohne den überflüssigen Schein-Cleanup beim Anrufer.

        // Kind: Verwalter hat Einstellung geaendert (child_settings_update)
        if (msg.type === 'child_settings_update' && msg.child_id && msg.kategorie) {
          child.handleChildSettingsUpdate(msg);
          return;
        }

        // 1375h: Kind — Verlaufs-Notiz zu einer Verwalter-Handlung, die sonst
        // kein Paket ans Kind schickt (Anker holen, Verknüpfung lösen, Daten
        // herunterladen). Die Echtheit prüft der Handler; hier wird nur verteilt.
        if (msg.type === 'guardian_audit_note' && msg.child_id && msg.aktion) {
          void child.handleGuardianAuditNote(msg);
          return;
        }

        // 1375r: Kind — Notizen, die an ein verlorenes Gerät dieses Kindes
        // gingen, neu gebunden an dieses Gerät. Echtheit prüft der Handler.
        if (msg.type === 'guardian_audit_rebind' && msg.child_id && Array.isArray(msg.entries)) {
          void child.handleGuardianAuditRebind(msg);
          return;
        }

        // 1301w: Hier stand ein `contact_removed`-Zweig. Er ist AUSGEBAUT, weil
        // er nichts tat: er rief `handleContactRemovedByPeer` — und das ist in
        // `App.tsx` mit Absicht eine LEERE Funktion (454az: Entfernen wirkt still,
        // der Entfernte bekommt keinerlei Rückmeldung). Der Zweig rechnete also
        // einen Paar-Raum aus und warf ihn weg. Ein Rahmen dieses Typs landet
        // jetzt am Eingangs-Riegel ohne Tabellen-Eintrag und bewirkt dasselbe
        // wie vorher: nichts — nur eben ohne einen Zweig, der so aussieht, als
        // täte er etwas. Sender ist `POST /sym-removal` (server.js), der ohne
        // Aufrufer in der App ist (1374a).

        // Beitrittsanfrage empfangen (Gründer)
        if (msg.type === 'join_request' && typeof msg.user_name === 'string') {
          const reqSpaceId = msg.space_id;
          const reqUserId = msg.user_id;
          // 1097: In ein totes Haus tritt niemand mehr ein — die Anfrage wird
          // gar nicht erst angezeigt (der Toast trägt sonst einen
          // „Annehmen"-Knopf, der Mitglieder in ein geschlossenes Haus holte).
          if (isSpaceDead(reqSpaceId)) return;
          // 1301e: Eine Beitritts-Anfrage bekommt NUR der Gründer — der Server
          // schickt sie an `onlineUsers.get(gruenderId)` und an sonst niemanden.
          // Geprüft wird das gegen den eigenen Hausstand, nicht gegen den Rahmen:
          // kenne ich dieses Haus, und stehe ich dort als Gründer? Sonst ist die
          // Anfrage nicht für mich, und die Karte mit frei gewähltem Namen bleibt
          // weg. Das Handeln dahinter (`respondJoinRequest`) ist ohnehin
          // server-signatur-gated; hier geht es um die Anzeige.
          if (!istEigenesHausAlsGruender(reqSpaceId, identity?.deviceId)) {
            console.warn('[1301e] join_request für ein Haus, dessen Gründer ich nicht bin — verworfen');
            return;
          }
          // The frame is only a wake-up: the request must be one the SERVER
          // holds as pending for this founder (signed read of the own list,
          // `fetchJoinRequests`). Name, name kind and AL-ID come from that row
          // (its `sealed` blob is decrypted for me there), never from the frame — a stranger who
          // knows a founder's device id and a space id no longer gets a card
          // with a chosen name. No row (offline, unknown, already answered) →
          // no card; the members tab lists the open requests.
          void (async () => {
          if (!identity) return;
          const serverRows = await fetchJoinRequests(
            identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, getOpeningKey(identity) ?? undefined,
          );
          // `null` = the list could not be read (offline, refused) → no card.
          const reqRow = (serverRows ?? []).find(r => r.user_id === reqUserId && r.space_id === reqSpaceId && r.status === 'pending');
          if (!reqRow) {
            console.warn('[2945] join_request without a pending server row — no card');
            return;
          }
          // 3329az: my own child, over the guardian path (my consent or my own
          // invite code) — taken in without the tap; I only hear that it is in.
          if (mayAutoApproveOwnChild(reqRow, identity.deviceId)) {
            if (await approveJoinRequestFromStore(identity, reqRow, (msg as { user_bundle?: unknown }).user_bundle)) {
              setToast({ text: i18n.t('spaceInbox.ownChildJoined', { name: getChildDisplayName(reqUserId) }), type: 'success' });
              return;
            }
          }
          const reqUserName = typeof reqRow.user_name === 'string' ? reqRow.user_name : '';
          // Aufgabe 415: Art des Namens (Anzeigename vs. selbst angegebener voller Name).
          const reqNameKind: 'displayName' | 'fullName' = reqRow.name_kind === 'fullName' ? 'fullName' : 'displayName';
          // 1101a: Die AL-ID des Anfragenden — die einzige Kennung, die angezeigt werden darf.
          const reqAlId = typeof reqRow.al_id === 'string' ? reqRow.al_id : '';
          // Was der Toast anzeigt (echter Name → AL-ID → „Unbekannt"). Getrennt
          // von `reqUserName`: was in den Roster geschrieben wird, muss ein
          // ECHTER Name sein oder leer bleiben (Support #89) — ein Platzhalter
          // oder eine Kennung im Namens-Feld reiste sonst per Sync an alle.
          const reqDisplay = reqUserName || reqAlId || i18n.t('menschen.unknownLabel');
          // 873i: Beitrittsanfrage ist ein Moderator-Ereignis („important") — sie
          // kommt im Modus „Nur Erwähnungen" durch, bei „Stumm"/Kategorie-aus nicht.
          if (!spaceDecision(reqSpaceId).show) return;
          setToast({
            text: reqNameKind === 'fullName'
              ? i18n.t('spaceInbox.joinRequestFromFullName', { name: reqDisplay })
              : i18n.t('spaceInbox.joinRequestFrom', { name: reqDisplay }),
            type: 'info',
            onClick: () => {
              setSpaceDeepLink({ spaceId: reqSpaceId, tab: 'members' });
              setCurrentScreen('spaces');
            },
            actionLabel: i18n.t('spaceInbox.joinRequestAccept'),
            onAction: async () => {
              if (!identity) return;
              try {
                // 3329az: the approval itself lives in `space-join-approve.ts`
                // (the same steps as before), so the guardian's own child can go
                // in without this tap.
                let refused = false; // 5530gp: the server itself said no — „try again" would lead nowhere
                const approved = await approveJoinRequestFromStore(identity, reqRow, (msg as { user_bundle?: unknown }).user_bundle, () => { refused = true; });
                if (!approved) setToast({ text: i18n.t(refused ? 'spaces.joinRespondRefused' : 'spaceInbox.joinAcceptFailed'), type: 'danger' });
              } catch (err) {
                console.warn('[2945] join_request accept failed', err);
              }
            },
          });
          })().catch((err) => console.warn('[2945] join_request card failed', err));
          return;
        }

        // Beitrittsantwort empfangen (Antragsteller)
        if (msg.type === 'join_response' && typeof msg.space_id === 'string') {
          // 1297: NUR EIN WECKRUF. Dieser Rahmen kommt über den offenen Relay —
          // ob vom Server nach einer echten Antwort oder von einem Fremden,
          // der `inbox:<Kennung>` beigetreten ist, lässt sich an ihm nicht
          // unterscheiden (1293b). Gelesen wird darum nichts aus ihm außer der
          // Haus-Kennung, und die entscheidet nur, OB abgeholt wird: für ein
          // Haus, das dieses Gerät selbst angefragt hat oder beim Verwalter
          // angefragt hat. Angewendet wird allein, was der Server auf die
          // eigene, signierte Frage herausgibt (`applyServerJoinResponse`).
          // Keine Marke fällt, kein Haus entsteht, keine Meldung erscheint
          // hier — auch keine Absage an einen Fremden (1157, **S10**).
          if (loadPendingRequests().some(r => r.space_id === msg.space_id) || hasSpaceJoinWish(msg.space_id)) {
            pullJoinResponses();
          }
          return;
        }

        // Space-Sync-Request von Mitglied — Founder antwortet mit vollständigen Daten
        if (msg.type === 'space_sync_request' && typeof msg.requester_id === 'string' && typeof msg.space_id === 'string') {
          // 5644a: the ask also comes over the house's node line; answered once.
          if (!houseSyncPasses(isFromHouseLine(e) ? 'house' : 'server', { space_sync_request: msg.requester_id, space_id: msg.space_id })) return;
          // 1097: Aus einem toten Haus wird nichts mehr herausgegeben. Der
          // Anfrager bekommt stattdessen die Todesnachricht — er kommt gerade
          // zurück und weiß es noch nicht. (Dieser Weg läuft NICHT über den
          // `space_sync_enc`-Trichter, er braucht seine eigene Sperre.)
          if (isSpaceDead(msg.space_id)) {
            answerWithSpaceDeath(msg.requester_id, msg.space_id);
            return;
          }
          // Card 6.99: Ebenso bekommt ein Rausgeworfener nichts mehr — sondern
          // seine unterschriebene Rauswurf-Mitteilung, sofern wir sie halten. Er
          // kommt gerade zurück und weiß es noch nicht; danach räumt sein Gerät
          // das Haus selbst. Ohne Nachweis fällt der Zweig durch und die
          // Mitgliedschafts-Prüfung weiter unten entscheidet wie bisher.
          if (currentSpaceRemoval(msg.space_id, msg.requester_id)) {
            answerWithSpaceRemoval(msg.requester_id, msg.space_id);
            return;
          }
          // Gossip: Jedes Mitglied kann antworten (nicht nur Founder).
          // 3901u: with the one builder of every house sync (`buildSyncPayload`,
          // through `answerSpaceSyncRequest`) — the hand-built copy that stood
          // here had lost `roleGrant`, so a role given while the member was
          // offline never reached it.
          try {
            answerSpaceSyncRequest(msg.requester_id, msg.space_id);
          } catch { /* ignore */ }
          return;
        }

        // 379c: Buchungs-Sync (Modul 6.12) läuft nicht mehr über den Server-
        // Relay, sondern rein P2P über den DataChannel (Empfang in
        // use-p2p-handlers.ts → onBookingRelay). Hier kein `booking_relay`-Pfad
        // mehr.

        // 379d: Abwesenheits-Sync (Modul 6.11) läuft nicht mehr über den Server-
        // Relay, sondern rein P2P über den DataChannel (Empfang in
        // use-p2p-handlers.ts → onAbsenceRelay). Hier kein `absence_relay`-Pfad
        // mehr.

        // 2702x: a house node the founder let moderate the Wünsche answers —
        // sealed to this device, node and house stamped by the server. Taken
        // only while the founder's grant for that node is on; every record
        // inside is checked against its own signer (`space-wishes.ts`).
        if (msg.type === 'node_wishes') {
          // 5645a: the same frame also comes over the house's node line (house-node-line.ts); the copy over the other way is dropped before it is opened.
          if (!nodeFramePasses('server', msg as { type?: unknown; enc?: unknown; olm_message?: unknown })) return;
          applyIncomingNodeWishes(msg as { space_id?: unknown; node_id?: unknown; enc?: unknown }).catch(() => {});
          return;
        }

        // 3510cy: the house's node writes to this device over its Olm line —
        // opened only through the house's current grant for that node, then
        // handed to the handler of its kind (`node-member-line.ts`).
        if (msg.type === 'node_olm_from') {
          // 5645a: the same frame also comes over the house's node line (house-node-line.ts); the copy over the other way is dropped before it is opened.
          if (!nodeFramePasses('server', msg as { type?: unknown; enc?: unknown; olm_message?: unknown })) return;
          void import('@/app/lib/node-member-line').then((m) => m.applyIncomingNodeOlm(msg as Record<string, unknown>)).catch(() => {});
          return;
        }

        // 3400: a visitor reported the house's public page — its node sealed the
        // report to this (founder) device; node and house stamped by the server.
        if (msg.type === 'node_report') {
          // 5645a: the same frame also comes over the house's node line (house-node-line.ts); the copy over the other way is dropped before it is opened.
          if (!nodeFramePasses('server', msg as { type?: unknown; enc?: unknown; olm_message?: unknown })) return;
          applyIncomingPageReport(msg as { space_id?: unknown; node_id?: unknown; enc?: unknown }).catch(() => {});
          return;
        }

        // Space-Sync empfangen (von jedem Mitglied, nicht nur Gründer)
        // 366c: E2E-verschlüsselter Voll-Sync. Der Server reicht nur den opaken
        // Envelope durch; hier entschlüsseln und als Klartext-`space_sync` erneut
        // durch denselben Handler schicken (gleiche Merge-/Filter-/Notify-Logik).
        // 3404: no child status is asked of the server afterwards any more.
        if (msg.type === 'space_sync_enc' && typeof msg.space_id === 'string' && msg.enc) {
          // 5643a: the same envelope also comes over the house's node line
          // (house-sync-line.ts); the copy over the other way is dropped here,
          // before it is opened — an Olm message opens once.
          if (!houseSyncPasses(isFromHouseLine(e) ? 'house' : 'server', msg.enc)) return;
          const id = identity;
          if (!id?.deviceId) return;
          const myId = id.deviceId;
          const encSpaceId = msg.space_id;
          // 524ca: Die libsignal-AUTHENTIFIZIERTE Absender-ID des Envelopes
          // (entschlüsselt nur mit passender 1:1-Session → nicht fälschbar). Die
          // Brücke braucht sie als das anfragende Mitglied für die Rechte-Prüfung.
          const encSender = typeof (msg.enc as { sender_device_id?: unknown }).sender_device_id === 'string'
            ? (msg.enc as { sender_device_id: string }).sender_device_id
            : '';
          // 5135: a packet marked as REPORT carries only a report, a sender-key
          // ask or a leave — its arrival is said in the `sync` probe, so a red
          // leave tells whether the founder's line got it at all.
          if ((msg as { report?: unknown }).report === true) {
            logDiag('sync', 'house leave or report arrived', `space=${shortId(encSpaceId)} peer=${shortId(encSender || '-')}`);
          }
          decryptSpaceSync<SpaceSyncPayload | CloudFolderKeySyncMessage | CloudDelegationSyncMessage | SpaceCloudIndexMessage | SpaceDownloadGrantSyncMessage | SpaceFolderProviderSecretMessage | RoomRightsMessage | SpaceCloudRelayMessage | CrossOwnerDeliveryMessage | SpaceMemberAlIdMessage | SpaceWakePrefMessage | SpaceDeathMessage | SpaceDeathAckMessage | SpaceRemovalMessage>(msg.enc, myId).then((payload) => {
            if (!payload) return;
            // 1924i: Ein Haus-Umschlag kommt nur LIVE an (379a, der Server puffert
            // nichts) und sein Absender ist beglaubigt — er ist gerade wach. Das
            // Lebenszeichen setzt das Nachlassen der Weckrufe an ihn zurück, auch
            // wenn wir keine Paar-Leitung zu ihm haben; was eine Pause zurückhielt,
            // klopft sofort. Liefert ein Haus-Knoten (6.73) einen alten Umschlag
            // nach, setzt das zu Unrecht zurück — das kostet Verkehr, nie Wartezeit.
            if (encSender && encSender !== myId) clearMessageWakeupThrottle(encSender, { wakeHeld: true });
            // 6575: a member who is there gets the house files waiting for it.
            // Not on the delivery's own messages: a refusal would bring the next offer.
            if (encSender && encSender !== myId && !isCrossOwnerDeliveryMessage(payload)) noteHouseMemberHere(encSender);
            // 2961an: A packet marked as NOTICE passed a house ban on the server
            // (`/space-sync`). Out of it this device takes the removal and the
            // death notice — the two that must reach the banned person — and
            // nothing else: a full sync, a key or a grant smuggled under the mark
            // would hand the banned person what the ban cuts off.
            if ((msg as { notice?: unknown }).notice === true
              && !isSpaceDeathMessage(payload) && !isSpaceRemovalMessage(payload)) {
              return;
            }
            // 2961ax: a packet marked as REPORT passed a soft block on the
            // server. Out of it this device takes the report message and
            // nothing else — a full sync under the mark would carry the very
            // posts the block cuts off. 4012ce: a reader's sender-key ask
            // rides the same mark (`reportMarkCarries`) — the blocked member
            // must still read, and the ask carries no post. 4015ah: so does a
            // leave — a blocked member may still leave the house.
            if ((msg as { report?: unknown }).report === true && !reportMarkCarries(payload)) {
              return;
            }
            // 1097: Die Todesnachricht ZUERST — sie ist das Einzige, was ein
            // totes Haus noch erreichen darf, und sie muss auch bei einem
            // lebenden ankommen (dort tötet sie es). Geprüft wird sie gegen den
            // lokal bekannten Gründer, nicht gegen etwas Mitgereistes.
            if (isSpaceDeathMessage(payload)) {
              // 1213: `encSender` ist die vom Umschlag BEGLAUBIGTE Absender-ID —
              // an sie geht die Empfangs-Quittung, die den Sender aufhören lässt.
              applyIncomingSpaceDeath(payload, encSpaceId, myId, encSender).then((died) => {
                if (died) notifySpacesChanged();
              }).catch(() => {});
              // 4195: the founder's answer to my leave of a house it closed —
              // the parked request ends (the house is cleared here already).
              void endLeaveByDeath(payload, encSpaceId).catch(() => false);
              return;
            }
            // 1213: Die Quittung zum Tod — gleich hinter der Todesnachricht und
            // VOR der Sperre unten. Beim Gründer ist das Haus ja tot; liefe die
            // Quittung in die Sperre, bekäme der Quittierende die Todesnachricht
            // zurück und beide schöben sie im Kreis. Gestrichen wird gegen
            // `encSender`, nie gegen eine ID aus dem Rumpf (S17).
            if (isSpaceDeathAckMessage(payload)) {
              if (encSender) applyIncomingSpaceDeathAck(payload, encSpaceId, encSender);
              return;
            }
            // 1097: DIE Empfangs-Sperre für ein totes Haus — an EINER Stelle,
            // weil hier ALLES ankommt, was ein Haus P2P erreicht: Voll-Sync,
            // Rollen-/Rechte-Nachweise, Weck-Wunsch, Lebenszeichen, Wolke-
            // Schlüssel/Index/Relay, Vollmachten, Cross-Owner-Zustellung. Nichts
            // davon wandert noch ein.
            //
            // Dem Absender wird geantwortet: er weiß es offenbar noch nicht (war
            // beim Schließen offline), und diese Antwort ist der Weg, auf dem der
            // Tod ihn auch Wochen später noch erreicht. Sie geht nur auf
            // Nicht-Todes-Pakete und ist gebremst — eine Schleife kann daraus
            // nicht werden (Begründung am Modul-Kopf von `space-death-sync.ts`).
            // Card 6.99: Die Rauswurf-Mitteilung gleich hinter der Todesnachricht
            // — auch sie muss ankommen, bevor irgendein Merge läuft. Betrifft sie
            // MICH und geht die Unterschrift gegen den lokal bekannten Gründer
            // auf, räumt dieses Gerät das Haus als eigene Folgerung (kein
            // Fern-Löschbefehl, Aras 1131q). Betrifft sie jemand anderen, wandert
            // sie ins Nachweis-Buch, damit wir IHM später antworten können.
            if (isSpaceRemovalMessage(payload)) {
              applyIncomingSpaceRemoval(payload, encSpaceId, myId, encSender).then((outcome) => {
                if (outcome === "purged") notifySpacesChanged();
              }).catch(() => {});
              return;
            }
            // 3386: a member leaves — applied here only by a device that may
            // remove members (founder, admin). Before the removal-proof gate
            // below: once applied, the leaver's repeat must get its answer and
            // not the removal proof. And the answer to my own leave arrives for
            // a house this device has already cleared, so it comes before
            // anything that asks for the house. Both against `encSender`.
            if (isSpaceLeaveMessage(payload)) {
              // 4195: a leave of a house closed here is answered with its death
              // — nobody applies it any more, and the member would otherwise
              // send it again every few minutes for seven days.
              if (encSender && isSpaceDead(encSpaceId)) answerWithSpaceDeath(encSender, encSpaceId);
              else if (encSender) void applyIncomingSpaceLeave(payload, encSpaceId, encSender).catch(() => undefined);
              return;
            }
            if (isSpaceLeaveDoneMessage(payload)) {
              if (encSender) applyIncomingSpaceLeaveDone(payload, encSpaceId, encSender);
              return;
            }
            if (isSpaceDead(encSpaceId)) {
              if (encSender) answerWithSpaceDeath(encSender, encSpaceId);
              return;
            }
            // Card 6.99: Ein Paket von jemandem, den wir als hinausgeworfen
            // BELEGEN können, wird nicht verarbeitet — er bekommt stattdessen den
            // Nachweis. Genau wie beim toten Haus ist das der Weg, auf dem ein
            // lange offline gewesener Betroffener es noch erfährt. Ohne Nachweis
            // im Buch ändert sich nichts (der bloße Grabstein ist unbeglaubigt
            // und taugt nicht als Grund, jemanden abzuweisen).
            if (encSender && currentSpaceRemoval(encSpaceId, encSender)) {
              answerWithSpaceRemoval(encSender, encSpaceId);
              return;
            }
            // 2961ax: a report on its own (`space-report-send.ts`) — against the
            // authenticated sender and the local roster, only for my roles.
            if (isSpaceReportMessage(payload)) {
              if (!encSender) return;
              const added = applyIncomingSpaceReport(payload, encSpaceId, encSender, myId);
              if (added.length > 0) {
                try {
                  const sp = (JSON.parse(readLocal(SPACES_KEY) ?? '[]') as any[]).find((x: any) => x?.id === encSpaceId);
                  if (sp) announceNewReports(sp, added);
                } catch { /* ignore */ }
              }
              // 5999: the sender learns it arrived — new or a resend of one
              // held here; until then it sends again (`space-report-send.ts`).
              answerSpaceReport(payload, encSpaceId, encSender);
              return;
            }
            // 5999: a recipient's answer to my report — it ends the resends to that device.
            if (isSpaceReportAckMessage(payload)) {
              if (encSender) applyIncomingSpaceReportAck(payload, encSpaceId, encSender);
              return;
            }
            // 2114d: A member asks this device for its own chat sender key of
            // a channel. Who asks is `encSender` (the envelope's authenticated
            // sender) and the house is the envelope's — never fields of the
            // ask (S17). Whether the asker may read the channel is decided in
            // the module against the local roster; the answer is the normal
            // key push to that one device. Nothing goes back on a refusal.
            if (isSenderKeyAskMessage(payload)) {
              if (encSender) {
                answerSenderKeyAsk(payload, {
                  envelopeSpaceId: encSpaceId, askerDeviceId: encSender, myDeviceId: myId,
                }).catch(() => {});
              }
              return;
            }
            // 418f: Über denselben Envelope reist auch der gewrappte Ordner-
            // Schlüssel. Diskriminiert per `kind` — entpacken + lokal cachen
            // statt durch den Voll-Sync-Merge zu laufen. Eine Catch-up-Anfrage
            // (`op:'request'`, Ersatz der Server-Blob-Ablage) beantwortet der
            // Verteiler im selben Handler (Gating im Sync-Modul).
            if (isCloudFolderKeyMessage(payload)) {
              const openingKey = getOpeningKey(id);
              if (openingKey) {
                applyIncomingCloudFolderKey(payload, myId, openingKey, { spaceId: encSpaceId, senderDeviceId: encSender }).catch(() => {});
              }
              return;
            }
            // 418w: Ebenso reist der gewrappte Delegations-Nachweis über denselben
            // Envelope — entpacken + lokal cachen (Verwalter-Recht), kein Merge.
            // Eine Nachweis-Anfrage (`op:'request'`) beantwortet der Gründer im
            // selben Handler (Gating gegen seinen Rechte-Merker im Sync-Modul).
            if (isCloudDelegationMessage(payload)) {
              const openingKey = getOpeningKey(id);
              if (openingKey) {
                applyIncomingCloudDelegation(payload, myId, openingKey, { spaceId: encSpaceId, senderDeviceId: encSender }).catch(() => {});
              }
              return;
            }
            // 524a A5: Ebenso reist der Haus-Wolke-Metadaten-Index (Ordner/Dateien/
            // Versionen/Tags/Einstellungen) über denselben Envelope — LWW-Merge in
            // die lokale Ablage bzw. Schnappschuss-Austausch, kein Voll-Sync-Merge.
            // 1051a: mit dem Umschlag — Haus aus `space_id` (nie aus dem
            // Datensatz) und die authentifizierte Absender-Id. Nur ein Mitglied
            // dieses Hauses ändert damit etwas.
            if (isSpaceCloudIndexMessage(payload)) {
              applyIncomingSpaceCloudIndex(payload, { spaceId: encSpaceId, senderDeviceId: encSender })
                .catch(() => {});
              return;
            }
            // 2702: the house's Wünsche travel in the same envelope — every
            // record checked against its own signer, house and sender from the
            // envelope, no full-sync merge.
            if (isSpaceWishesMessage(payload)) {
              applyIncomingSpaceWishes(payload, { spaceId: encSpaceId, senderDeviceId: encSender })
                .catch(() => {});
              return;
            }
            // Card 6.94: Ebenso reist die Berechtigung für einen GEBUNDENEN
            // Download-Eintrag über denselben Envelope — sie geht 1:1 an ihr
            // Konto (nicht in den Index-Schnappschuss, der jedem Mitglied die
            // Liste zeigte, wer was hat). Prüfen + ablegen, bzw. als Aussteller
            // auf eine Catch-up-Anfrage antworten (Gating im Modul).
            if (isSpaceDownloadGrantMessage(payload)) {
              applyIncomingSpaceDownloadGrant(payload, { spaceId: encSpaceId, senderDeviceId: encSender })
                .catch(() => {});
              return;
            }
            // 524bi: Ebenso reist das gewrappte Haus-Anbieter-Geheimnis über denselben
            // Envelope — NUR an Brücken-Geräte (Gründer + CAP_MANAGE-Verwalter), ECIES
            // für genau den Empfänger verpackt. Entpacken + lokal ablegen, kein Merge.
            if (isSpaceFolderProviderSecretMessage(payload)) {
              const openingKey = getOpeningKey(id);
              if (openingKey) {
                applyIncomingSpaceFolderProviderSecret(payload, myId, openingKey, { spaceId: encSpaceId, senderDeviceId: encSender }).catch(() => {});
              }
              return;
            }
            // 524bx: Ebenso reisen die raum-gebundenen Wolke-Rechte (pro Raum,
            // pro Mitglied: sehen/hochladen/löschen) über denselben Envelope —
            // LWW-Merge bzw. Schnappschuss-Austausch, kein Voll-Sync-Merge.
            // 1529: mit dem Umschlag — Haus aus `space_id` (nie aus dem Rumpf)
            // und die authentifizierte Absender-Id. Nur ein Mitglied dieses
            // Hauses ändert damit etwas oder bekommt einen Schnappschuss.
            if (isRoomRightsMessage(payload)) {
              applyIncomingRoomRights(payload, { spaceId: encSpaceId, senderDeviceId: encSender })
                .catch(() => {});
              return;
            }
            // 524ca: Ebenso reist das Mitglied→Brücke-Relay (Bytes-Transfer der
            // Haus-Wolke) über denselben Envelope — die Brücke bedient Anfragen,
            // das Mitglied empfängt die Antworten. Gegen die authentifizierte
            // Absender-ID (Rechte-Prüfung), KEIN Voll-Sync-Merge.
            if (isSpaceCloudRelayMessage(payload)) {
              applyIncomingSpaceCloudRelay(payload, { spaceId: encSpaceId, senderDeviceId: encSender }).catch(() => {});
              return;
            }
            // 548l: Ebenso reist die Cross-Owner-Zustellung (Patienten-Kopie Haus
            // → eigene Wolke des Mitglieds, Option A) über denselben Envelope —
            // Angebot/Annahme/Chunks/Bestätigung. Gegen die authentifizierte
            // Absender-ID, KEIN Voll-Sync-Merge.
            if (isCrossOwnerDeliveryMessage(payload)) {
              applyIncomingCrossOwnerDelivery(payload, encSender, { spaceId: encSpaceId }).catch(() => {});
              return;
            }
            // 6177: the sign of life („zuletzt hier") is gone (Aras). An older
            // device may still send one; it is dropped unread, never merged.
            if ((payload as { kind?: unknown } | null)?.kind === 'space-member-seen') {
              return;
            }
            // 880: Und ebenso der Weck-Wunsch („weck mich aus diesem Haus bei
            // allem / nur bei Wichtigem / gar nicht"). Auch das ist eine
            // Randnotiz am Roster-Eintrag des Absenders, KEIN Voll-Sync-Merge,
            // und ebenfalls gegen die authentifizierte Absender-ID: jeder darf
            // nur seinen eigenen setzen.
            if (isSpaceWakePrefMessage(payload)) {
              applyIncomingWakePref(payload, encSender);
              return;
            }
            // 1101a: Und ebenso die öffentliche Kennung (AL-ID) des Absenders —
            // die einzige Kennung, die in der Mitgliederliste stehen darf. Sie
            // muss P2P mitreisen: den Server danach zu fragen verriete ihm, wer
            // sich für wen interessiert (S2). Wieder eine Randnotiz am
            // Roster-Eintrag, KEIN Voll-Sync-Merge, und gegen die
            // authentifizierte Absender-ID — jeder setzt nur seine eigene.
            if (isSpaceMemberAlIdMessage(payload)) {
              applyIncomingMemberAlId(payload, encSender);
              return;
            }
            // 3301 (U1c): a profile's changed nickname — same kind of note at
            // the roster, only from the authenticated sender for itself.
            if (isSpaceMemberNameMessage(payload)) {
              applyIncomingMemberName(payload, encSender);
              return;
            }
            // 3301 (U1b): a member continues under another of its identities
            // (founder side), and the founder's answer to it (member side).
            // Both checked against the authenticated sender inside.
            if (isSpaceMemberContinueMessage(payload)) {
              void applyIncomingSpaceContinuation(payload, encSender).catch(() => undefined);
              return;
            }
            if (isSpaceMemberContinuedMessage(payload)) {
              void applyIncomingSpaceContinued(payload, encSender).catch(() => undefined);
              return;
            }
            // 1536: Die beglaubigte Absender-Kennung reist als eigener Parameter
            // mit, statt hier — wie bis 1536 — fallen gelassen zu werden. Der
            // Merge-Zweig unten hatte danach überhaupt keine Absender-Kennung
            // mehr, die er hätte prüfen können.
            handleMessage(ws, {
              data: JSON.stringify({ ...payload, type: 'space_sync', space_id: encSpaceId }),
            } as unknown as MessageEvent, encSender ? { senderDeviceId: encSender } : undefined);
          }).catch(() => {});
          return;
        }

        if (msg.type === 'space_sync' && typeof msg.space_id === 'string') {
          // 5976: a house state arrived — the return ask (SpacesScreen) stops retrying.
          if (typeof msg.founderId === 'string' && typeof msg.name === 'string') noteHouseStateArrived(msg.space_id);
          spaceSyncApplyChain = spaceSyncApplyChain.then(async () => {
           try {
            // 863: Autorisierungs-Prelude (async) auf einem frischen Schnappschuss —
            // löst den berechtigten `founderId` auf (lokal behalten, außer gültige
            // Übergabe ODER re-derivierte Nachfolge) und prüft die Rollen-Grants.
            // Die eigentliche Read-Modify-Write unten läuft DANACH synchron (kein
            // await), gegen den erneut frisch gelesenen `existing`-Stand — so
            // überschreibt der lange Krypto-Weg keinen zwischenzeitlichen Fremd-
            // Schreiber (z.B. `space_heir_accepted`).
            const snapAll863: any[] = (() => { try { return JSON.parse(readLocal('aregoland_spaces') ?? '[]'); } catch { return []; } })();
            const snap863 = snapAll863.find((s: any) => s.id === msg.space_id);
            // 1536: DER EINGANGS-RIEGEL — vor jeder Krypto und vor jedem
            // Schreiben. Ein Sync ändert diesen Hausstand nur, wenn der
            // BEGLAUBIGTE Absender bei mir zu diesem Haus gehört; der Erstbezug
            // hängt an meiner eigenen Beitritts-Absicht bzw. daran, dass mein
            // eigenes Konto schon Mitglied ist. Begründung und Abgrenzung
            // stehen am Modul-Kopf von `space-sync-admission.ts`.
            //
            // Hier oben und nicht weiter unten, aus drei Gründen: (1) es deckt
            // ALLES ab, was dieser Zweig anfasst — Roster-Merge, den
            // Alt-Sender-Pfad, der die Mitgliederliste ERSETZT, den
            // Versions-Anker (`SpaceVersionStore.set`), das Aussehen; (2) ein
            // Fremder kostet damit keine einzige Signatur-Prüfung; (3) es läuft
            // VOR den await-Punkten, es kann also nichts dazwischen schreiben.
            //
            // Abgewiesen wird STILL (**S10**) — dem Absender geht nichts zurück,
            // eine Absage wäre selbst eine Auskunft.
            // Der Anker aus 1157: die offene Anfrage, die dieses Gerät beim
            // Absenden hinterlegt hat — plus der Wunsch, der beim Kind unter
            // FSK 12 auf die Verwalter-Zustimmung wartet (1211). The intent is
            // bound to the founder that was asked: the mark's `gruender_id`,
            // or for a wish the founder of the server-held answer row. A wish
            // without such a row anchors nothing (fail-closed); the founder's
            // answer then creates the house and the next sync is admitted as
            // a member sync.
            // 5282: every house state that reaches the merge says so — with the
            // sender's and this device's version (newer → merge, else bypass).
            logDiag('sync', 'house sync arrived', `space=${shortId(msg.space_id)} from=${shortId(auth?.senderDeviceId ?? '-')} v=${typeof msg.versionMeta?.version === 'number' ? msg.versionMeta.version : '-'} mine=${SpaceVersionStore.get(msg.space_id).version}`);
            const ownMark2945 = loadPendingRequests().find(r => r.space_id === msg.space_id);
            const ownWish2945 = !ownMark2945 && hasSpaceJoinWish(msg.space_id);
            const admission1536 = await admitSpaceSync({
              spaceId: msg.space_id,
              senderDeviceId: auth?.senderDeviceId ?? '',
              myDeviceId: identity?.deviceId ?? '',
              myAccountKeyJwk: getAccountPublicKeyJwk(identity?.deviceId),
              localSpace: snap863 ? { members: snap863.members, founderId: snap863.founderId, nodeGrants: snap863.nodeGrants } : undefined,
              incomingMembers: Array.isArray(msg.members) ? msg.members : undefined,
              // 3510dm: on a first sync from the house's node, its grant in the packet.
              incomingNodeGrants: (msg as any).nodeGrants,
              hasOwnJoinIntent: !!ownMark2945 || ownWish2945,
              ownJoinFounderId: ownMark2945?.gruender_id
                || (ownWish2945 ? peekHeldJoinResponseFounder(msg.space_id) : ''),
              // 3301 (U1b): a founder that continues under another identity
              // sends as it before we know it — admitted by the hand-over.
              incomingTransfer: (msg as any).founderTransfer,
              incomingChain: (msg as any).founderTransferChain,
              localTransfer: snap863?.founderTransfer,
              localChain: snap863?.founderTransferChain,
              now: Date.now(),
            });
            if (!admission1536.ok) {
              // 5282: a refused house state was silent here (S10 towards the sender stays).
              logDiag('sync', 'house sync refused', `space=${shortId(msg.space_id)} from=${shortId(auth?.senderDeviceId ?? '-')} why=admission`);
              return;
            }
            // 3278e: the device this copy pinned as founder (the one asked, e.g.
            // the issuer of the invite code) may be the founder's second device —
            // then its founder device's signed device list names it, and the
            // copy moves its founder there (`space-founder-sibling.ts`).
            const siblingOf3278 = await founderBehindPinnedSibling({
              spaceId: msg.space_id,
              pinnedFounderId: snap863?.founderId || admission1536.anchoredFounderId,
              incomingFounderId: msg.founderId,
              incomingMembers: msg.members,
              now: Date.now(),
            });
            const founderRes863 = await resolveIncomingFounderId({
              spaceId: msg.space_id,
              localFounderId: siblingOf3278 ?? snap863?.founderId,
              // First sync on my own join intent: the founder is the one this
              // device asked, never the `founderId` the body names.
              incomingFounderId: siblingOf3278 ?? admission1536.anchoredFounderId ?? msg.founderId,
              incomingTransfer: (msg as any).founderTransfer,
              // 2957: the sender's hand-over chain — lets this device follow
              // later hand-overs even when it missed one in between.
              incomingChain: (msg as any).founderTransferChain,
              // Only a hand-over newer than the one this device last accepted counts.
              localTransfer: snap863?.founderTransfer,
              localChain: snap863?.founderTransferChain,
              now: Date.now(),
            });
            const resolvedFounderId863 = founderRes863.founderId;
            const oldFounderId863 = founderRes863.changed ? founderRes863.oldFounderId : undefined;
            // 863f: Rollen-Vollmachten verifiziert mergen (lokal + eingehend, neueste
            // je Bevollmächtigtem). Sie entscheiden mit, ob ein von einem
            // Bevollmächtigten signierter Rollen-Nachweis zählt — und sie tragen den
            // WIDERRUF, der auch dann greifen muss, wenn der Sender ihn weglässt.
            const delegations863 = await mergeRoleDelegations(
              msg.space_id, resolvedFounderId863, snap863?.roleDelegations, (msg as any).roleDelegations,
            );
            // 1221: Die Geräte-Beweise der Mitglieder im selben Zug prüfen. Wie
            // die Rollen-Grants: der Roster-Merge schneidet jeden ungeprüften
            // Beweis ab, hier kommt der GEPRÜFTE zurück (neuester gültiger je
            // Mitglied, LWW über `issuedAt`). Ohne das erreichte ein Haus die
            // eigenen Geschwister-Geräte nie.
            const bestDevices1221 = await computeBestMemberDevices(
              msg.space_id, snap863?.members, msg.members as any[], Date.now(),
              // 1843s: die Nachfolge-Ketten zählen unter dem BEGLAUBIGTEN Absender.
              auth?.senderDeviceId ?? '',
            );
            // 1291: Die Pre-Key-Bündel der Mitglieder im selben Zug — und hier
            // wird nicht nur GEPRÜFT, sondern GELERNT: nach diesem Aufruf kann
            // `sendSpaceSync` an jedes dieser Mitglieder versiegeln. Genau das
            // fehlte, und deshalb ging von einer Roster-Änderung kein einziges
            // `POST /space-sync` hinaus. Erwartet wird je Eintrag die
            // Mitglieds-Kennung des Rosters, nie etwas aus dem Bündel daneben
            // (**S17**). Der Merge schneidet jedes eingehende Bündel ab; hier
            // kommt das geprüfte zurück.
            const bestBundles1291 = await computeBestMemberBundles(
              snap863?.members, msg.members as any[],
            );
            // 3510bh: the bundles of each member's other devices, for the
            // devices its verified proof lists — so the first message from the
            // founder's second device opens here too.
            const bestDeviceBundles3510 = await computeBestDeviceBundles(
              snap863?.members, msg.members as any[], bestDevices1221,
            );
            // 925: Rechte-Matrix (`customRoles` samt Häkchen) — bis hierher wurde
            // sie ROH aus dem Paket übernommen, wer eine echte eigene Rolle trug,
            // konnte ihr also per manipuliertem Sync beliebige Rechte anhängen.
            // Jetzt löst das Gate auf: nur eine gültig unterschriebene Matrix
            // (Gründer oder Bevollmächtigter, neuer als die lokale) löst die
            // lokale ab; sonst bleibt die lokale stehen (Bestandsschutz).
            const matrix925 = await resolveIncomingRoleMatrix({
              spaceId: msg.space_id,
              founderId: resolvedFounderId863,
              localCustomRoles: snap863?.customRoles,
              localGrant: snap863?.roleMatrix,
              incomingCustomRoles: msg.customRoles,
              incomingGrant: (msg as any).roleMatrix,
              knownDelegations: delegations863,
              now: Date.now(),
            });
            // 3005d: roles that carry a founder-only right — in the local matrix
            // OR the one this sync brings (whichever is stricter). A delegate-
            // signed role grant that puts a member into one is refused below.
            const founderOnlyRoles3005 = [...new Set([
              ...founderOnlyRoleNames({ founderId: resolvedFounderId863, customRoles: snap863?.customRoles, roleMatrix: snap863?.roleMatrix }),
              ...founderOnlyRoleNames({ founderId: resolvedFounderId863, customRoles: matrix925.customRoles, roleMatrix: matrix925.roleMatrix }),
            ])];
            const bestGrants863 = await computeBestGrants(
              msg.space_id, resolvedFounderId863, snap863?.members, msg.members as any[], delegations863,
              undefined, founderOnlyRoles3005,
            );
            // 5282: per member whose incoming role proof is newer than the held
            // one — taken or refused, and why (probe „Geräte-Abgleich", 6:P31).
            logIncomingRoleGrants({
              spaceId: msg.space_id, sender: auth?.senderDeviceId ?? '', founderId: resolvedFounderId863,
              localMembers: snap863?.members, incomingMembers: Array.isArray(msg.members) ? msg.members as any[] : undefined,
              best: bestGrants863, delegations: delegations863, founderOnlyRoles: founderOnlyRoles3005,
            });
            // Kanonische Form des Schnappschuss-Stands — der Nebenläufigkeits-
            // Guard unten vergleicht damit, ob ein Fremd-Schreiber die Matrix
            // während der Krypto-Prüfung geändert hat.
            const matrixSnapCanon925 = canonicalRoleMatrix(snap863?.customRoles);
            // 1107: Die AL-H-ID des Hauses. Sie reist NUR als unterschriebener
            // Nachweis — ein blankes Feld gibt es im Payload nicht. Das Gate
            // nimmt einen eingehenden Nachweis nur an, wenn er gegen den
            // aufgelösten Gründer aufgeht und ECHT neuer ist als der lokale
            // (Zwangstausch sticht, Replay eines alten prallt ab); sonst bleibt
            // der lokale stehen. Ohne gültigen Nachweis zeigt das Gerät gar
            // keine Kennung (fail-closed, `spaceAlIdForDisplay`).
            const alIdRes1107 = await resolveIncomingSpaceAlIdGrant({
              spaceId: msg.space_id,
              founderId: resolvedFounderId863,
              localGrant: snap863?.alIdGrant,
              incomingGrant: (msg as any).alIdGrant,
              now: Date.now(),
            });
            // 1151: Die FSK-Stufe des Hauses. Bis hierher wurde sie ROH aus dem
            // Paket übernommen (`msg.fsk ?? …`) — ohne Wert-Check und ohne jede
            // Autorität, obwohl die Nachbarfelder an genau dieser Stelle längst
            // Gates haben. Jetzt gilt dasselbe Muster wie bei der Kennung: nur
            // ein vom aufgelösten Gründer unterschriebener, ECHT neuerer Nachweis
            // ändert die Stufe; sonst bleibt der lokale Stand stehen. Die Menge
            // im Nachweis ist kanonisch geprüft (`[0,6,12,16,18]`), es kann also
            // nichts anderes als eine gültige Stufe im Speicher landen.
            const fskRes1151 = await resolveIncomingSpaceFskGrant({
              spaceId: msg.space_id,
              founderId: resolvedFounderId863,
              localGrant: snap863?.fskGrant,
              incomingGrant: (msg as any).fskGrant,
              now: Date.now(),
            });
            // 2957: founder-signed folder restrictions of the house cloud —
            // only signed by the resolved founder and newer per folder than
            // the local entry. Applied below on the freshly read state.
            const folderPolicies2957 = await verifyIncomingFolderSharePolicies({
              spaceId: msg.space_id,
              founderId: resolvedFounderId863,
              local: snap863?.folderSharePolicies,
              incoming: (msg as any).folderSharePolicies,
              now: Date.now(),
            });
            // 3510am: the founder's house grants for its nodes — signed by the
            // resolved founder, newer per node than the local one.
            const nodeGrants3510 = await verifyIncomingNodeGrants({
              spaceId: msg.space_id,
              founderId: resolvedFounderId863,
              local: snap863?.nodeGrants,
              incoming: (msg as any).nodeGrants,
              now: Date.now(),
            });

            const deletedSpaces: string[] = JSON.parse(readLocal('aregoland_deleted_spaces') ?? '[]');
            if (deletedSpaces.includes(msg.space_id)) return;
            // 1097: Zweiter Riegel neben der Sperre im `space_sync_enc`-Trichter.
            // Er kostet nichts und deckt den Fall ab, dass dieser Apply anders
            // als über den Trichter angestoßen wird — ein toter Haus-Stand darf
            // nie mehr durch einen Merge auferstehen.
            if (isSpaceDead(msg.space_id)) return;
            const existing: any[] = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
            const idx = existing.findIndex((s: any) => s.id === msg.space_id);
            // 200b: Versions-LWW auch auf dem Vollsync-Pfad. Greift nur, wenn wir den
            // Space bereits kennen (idx >= 0) — sonst würde die Erst-Befüllung eines
            // nie editierten Spaces (Version 0 == lokale Default-0) abgelehnt und das
            // neue Mitglied bekäme nie Daten. Beim Update schützt sie vor Stale-
            // Overwrite (alter Stand überschreibt frischeren).
            // What the authenticated sender may change, judged against MY
            // roster (founder / admin / own devices / custom-role rights) —
            // `spaceSyncSenderAuthority`. On a first sync there is no local
            // roster yet; that case is judged below against the merged roster,
            // whose roles come from verified grants only (`applyRosterRoles`).
            const sender2945: string = auth?.senderDeviceId ?? '';
            const localAuth2945 = idx >= 0
              ? spaceSyncSenderAuthority({
                  members: existing[idx]?.members,
                  customRoles: existing[idx]?.customRoles,
                  founderId: existing[idx]?.founderId,
                  senderDeviceId: sender2945,
                  myDeviceId: identity?.deviceId,
                  // 3510dm: the house's node with an active grant writes as the founder's side.
                  // 3510gg: a grant this very packet brings (checked above against
                  // the resolved founder, newer than the local one) counts too —
                  // the node's word is taken as soon as the node is admitted.
                  houseNodeIds: houseNodeReaders(nodeGrants3510.length && existing[idx]?.founderId === resolvedFounderId863
                    ? { ...existing[idx], nodeGrants: combineNodeGrants(existing[idx]?.nodeGrants, nodeGrants3510, msg.space_id) }
                    : existing[idx]),
                })
              : null;
            // 5921: the sender holds an OLDER role matrix than this device —
            // show it mine. The matrix travels only inside the house sync, and
            // that goes out only to whoever asks for a newer version. A member
            // whose counter stands level with or ahead of the founder's (its own
            // changes: a report, a post) never asks; the founder instead pulls
            // ITS state and adopts its version — and nobody ever hands the
            // founder's newer matrix back. An Admin + „Helfer“ holder kept a
            // switched-off right for minutes and then showed the switch-off
            // after it had been switched on again (4011ao, card 6 P1). Signed
            // and LWW over `updated_at` on the receiving side (5730 takes it on
            // the stale path too), so sending it back can never turn anything
            // back; throttled per house and sender, sent after this handler's
            // own write (the rest of the handler runs without an await).
            {
              const senderBehind5921 = idx >= 0
                && existing[idx]?.founderId === resolvedFounderId863
                && roleMatrixSenderBehind(matrix925, (msg as any).roleMatrix, resolvedFounderId863)
                && !!sender2945 && sender2945 !== identity?.deviceId
                && !!findSpaceMember(existing[idx]?.members, sender2945)
                && !!findSpaceMember(existing[idx]?.members, identity?.deviceId ?? '');
              if (senderBehind5921 && matrixShown5921().tryAcquire(`${msg.space_id}|${sender2945}`, Date.now())) {
                const to5921 = sender2945;
                const spaceId5921 = msg.space_id;
                setTimeout(() => {
                  let house: any;
                  try { house = (JSON.parse(readLocal(SPACES_KEY) ?? '[]') as any[]).find((s: any) => s?.id === spaceId5921); } catch { house = undefined; }
                  if (!house) { matrixShown5921().release(); return; }
                  void sendSpaceSyncTo(to5921, house).finally(() => matrixShown5921().release());
                }, 0);
              }
            }
            // The version meta is the sender's claim: checked for shape, and
            // its role/author replaced by what the local roster says about the
            // authenticated sender (`sanitizeIncomingVersionMeta`). A malformed
            // meta counts as stale — the roster bypass below still runs.
            const versionIn2945 = msg.versionMeta == null ? null : sanitizeIncomingVersionMeta(msg.versionMeta);
            const versionGate2945 = versionIn2945
              ? { ...versionIn2945, lastChangedBy: sender2945, lastChangedRole: localAuth2945?.role ?? versionIn2945.lastChangedRole }
              : null;
            if (idx >= 0 && msg.versionMeta != null && (!versionGate2945 || !SpaceVersionStore.shouldAccept(msg.space_id, versionGate2945))) {
              // 4012ax: a not-newer sync says nothing about deletions — the probe says it came.
              noteListAbsence({
                path: 'stale', spaceId: msg.space_id, sender: sender2945,
                senderMay: !!localAuth2945 && (spaceSyncSenderMay(localAuth2945, 'channels') || spaceSyncSenderMay(localAuth2945, 'rooms')),
                incomingVersion: versionIn2945?.version, localVersion: SpaceVersionStore.get(msg.space_id).version,
                seen: existing[idx]?.listAuthorityVersion,
                heldChannels: existing[idx]?.channels, heldRooms: existing[idx]?.rooms ?? existing[idx]?.subrooms,
                incomingChannels: msg.channels, incomingRooms: msg.rooms ?? (msg as any).subrooms,
              });
              // 5922 (6:P10): the ids a sender with the list right NAMES as
              // deleted count whatever the version gate (4012ax) — here too. A
              // member back online asks the founder; when its version stood
              // level with or ahead of his (it had taken an admin's state about
              // the chat), the answer came this way and its deletion was
              // dropped: the chat stayed listed until another member happened
              // to send a newer state (dev 5922f run 2: still there after 290 s).
              if (localAuth2945 && (spaceSyncSenderMay(localAuth2945, 'channels') || spaceSyncSenderMay(localAuth2945, 'rooms'))) {
                const local = existing[idx] ?? {};
                const named5922 = deletedBySender(
                  { channelIds: [], roomIds: [] }, (msg as any).listDeletedIds,
                  spaceSyncSenderMay(localAuth2945, 'channels'), spaceSyncSenderMay(localAuth2945, 'rooms'),
                  local.channels, local.rooms ?? local.subrooms,
                );
                const drop5922 = dropNamedDeletions({ localChannels: local.channels, localRooms: local.rooms ?? local.subrooms, named: named5922 });
                if (drop5922) {
                  const next5922: any = { ...local, channels: drop5922.channels, rooms: drop5922.rooms };
                  delete next5922.subrooms;
                  const deletedNext5922 = noteListDeleted(local.listDeletedIds, [...named5922.roomIds, ...named5922.channelIds]);
                  if (deletedNext5922) next5922.listDeletedIds = deletedNext5922;
                  existing[idx] = next5922;
                  if (writeLocal(SPACES_KEY, JSON.stringify(existing))) {
                    notifySpacesChanged();
                    for (const channelId of drop5922.purge) void purgeChannelData(channelId);
                  }
                }
              }
              // 2957cx: a not-newer sync from a sender with the list right
              // still brings channels / rooms this device never held (and did
              // not delete) — a chat made while the founder was offline lost
              // the version tie-break here for good (`space-list-deleted.ts`).
              // Before the 3004b record below, so it records them as shown.
              let gained2957cx = false;
              let gainedIds2957cx: string[] = [];
              if (localAuth2945 && (spaceSyncSenderMay(localAuth2945, 'channels') || spaceSyncSenderMay(localAuth2945, 'rooms'))) {
                const local = existing[idx] ?? {};
                const localRooms = (local.rooms ?? local.subrooms) ?? [];
                // 6306: a stale copy brings back neither a deleted entry nor
                // one this device lost sight of (`noteListUnseen`).
                const deleted = new Set([...listDeletedSet(local.listDeletedIds), ...listDeletedSet(local.listUnseenIds)]);
                const fresh = listEntriesNewToDevice({
                  localChannels: local.channels ?? [],
                  localRooms,
                  incomingChannels: spaceSyncSenderMay(localAuth2945, 'channels')
                    ? filterChannelsForRecipient(withoutDeleted((msg.channels as any[]) ?? [], deleted), identity?.deviceId, local.members ?? [])
                    : [],
                  incomingRooms: spaceSyncSenderMay(localAuth2945, 'rooms')
                    ? filterRoomsForRecipient(roomsWithoutDeleted(((msg.rooms ?? (msg as any).subrooms) as any[]) ?? [], deleted), identity?.deviceId, local.members ?? [], local.founderId)
                    : [],
                  deleted,
                });
                if (fresh.added) {
                  gainedIds2957cx = gainedIdsOf(listIdsOf(local.channels, localRooms), listIdsOf(fresh.channels, fresh.rooms));
                  const next = { ...local, channels: fresh.channels, rooms: fresh.rooms };
                  delete (next as any).subrooms;
                  existing[idx] = next;
                  // 6024: a write the catch-up shelf took is what this device reads — it gained the lists.
                  gained2957cx = placeLocal(SPACES_KEY, JSON.stringify(existing)) !== "nowhere";
                  notifySpacesChanged();
                }
              }
              // 2957cx: as after a newer merge (3004b, `listGained`): a device
              // with the list right shows what it gained, so the others record
              // it as known here and later take its deletion. Read fresh after
              // this handler's own writes (roster bypass below). 4012an: not
              // once — on the ladder of `showGainedList` (one lost POST left a
              // guest with the founder's deleted chat for good).
              if (gained2957cx && identity?.deviceId) {
                const myId2957cx = identity.deviceId;
                const spaceId2957cx = msg.space_id;
                setTimeout(() => {
                  try { showGainedList(spaceId2957cx, myId2957cx, gainedIds2957cx); } catch { /* the next own change shows it */ }
                }, 0);
              }
              // 3004b: a stale / equal sync still SHOWS which list ids its
              // sender holds — the re-send after a merge (below) usually comes
              // with exactly the version taken over. Strictly local record.
              {
                const known3004b = recordListKnownBy(
                  existing[idx]?.listKnownBy,
                  sender2945,
                  !!localAuth2945 && (spaceSyncSenderMay(localAuth2945, 'channels') || spaceSyncSenderMay(localAuth2945, 'rooms')),
                  listIdsOf(msg.channels, msg.rooms ?? (msg as any).subrooms),
                  listIdsOf(existing[idx]?.channels, existing[idx]?.rooms ?? existing[idx]?.subrooms),
                );
                if (listKnownByChanged(existing[idx]?.listKnownBy, known3004b)) {
                  const next3004b = { ...existing[idx] };
                  if (known3004b) next3004b.listKnownBy = known3004b;
                  else delete next3004b.listKnownBy;
                  existing[idx] = next3004b;
                  writeLocal(SPACES_KEY, JSON.stringify(existing));
                }
              }
              // 5937 (6:P27): a plain field whose edit here is older than the
              // one the sender carries comes in from a not-newer sync too (its
              // own stamp, `space-field-stamps.ts`) — the founder's offline edit
              // shown to a member whose version stood level or ahead. Only what
              // the sender may change; the version stays.
              if (localAuth2945) {
                const local5937 = existing[idx] ?? {};
                const pick5937 = plainFieldsPick({
                  local: local5937, incoming: msg,
                  may: (field) => spaceSyncSenderMay(localAuth2945, field), fallbackTake: false,
                });
                if (pick5937.take.size > 0) {
                  const next5937: any = { ...local5937 };
                  for (const field of pick5937.take) {
                    const v = (msg as any)[field];
                    if (v === undefined || v === null) continue;
                    next5937[field] = field === 'features' ? normalizeFeatures(v, ALL_FEATURES_ON)
                      : field === 'founderGoneAction' ? normalizeFounderGoneAction(v) : v;
                  }
                  if (pick5937.stamps) next5937.fieldStamps = pick5937.stamps;
                  existing[idx] = next5937;
                  if (writeLocal(SPACES_KEY, JSON.stringify(existing))) notifySpacesChanged();
                }
              }
              // Spricht der Sender Tombstones (Feld vorhanden), läuft der KOMPLETTE
              // Roster-Merge am Versions-Gate vorbei: Union + LWW + Tombstones sind
              // kommutativ/idempotent — ein „alter" Sync kann den Roster nicht
              // beschädigen, wohl aber Beitritte, Rollen-Stände oder Entfernungen
              // tragen, die uns fehlen. Ohne den Bypass strandete ein per Union
              // gerettetes Mitglied auf dem Gerät, das es gerettet hat (der Stand
              // trägt dieselbe versionMeta wie der Sender und würde von Dritten
              // mit identischer Meta abgelehnt), und ein Kick vom Gerät mit der
              // niedrigeren Rolle erreichte das Gründer-Gerät erst beim nächsten
              // Versions-Sprung. Die Space-Version selbst bleibt unangetastet.
              // 2961at: reports pass the version gate — an add-only union
              // (`mergeIncomingReports`), so a not-newer sync cannot harm them,
              // but it may carry one: a guest's counter often stands level with
              // or behind the founder's, and its report was dropped right here.
              // Only from a sender my roster knows, only for my roles.
              if (findSpaceMember(existing[idx]?.members, sender2945) && findSpaceMember(existing[idx]?.members, identity?.deviceId ?? '')) {
                const rep2961 = mergeIncomingReports(existing[idx]?.reports, msg.reports, identity?.deviceId, existing[idx]?.members);
                if (rep2961.added.length > 0) {
                  existing[idx] = { ...existing[idx], reports: rep2961.reports };
                  if (writeLocal(SPACES_KEY, JSON.stringify(existing))) {
                    notifySpacesChanged();
                    try { announceNewReports(existing[idx], rep2961.added); } catch { /* ignore */ }
                  }
                }
                // 4009bc: and posts — the founder's counter usually stands
                // ahead, so a member's post came only on this path and was
                // dropped here: add-only, like the reports (`space-posts-stale.ts`).
                const gain4009 = postsGainedFromStaleSync(existing[idx]?.posts, (msg as any).posts, existing[idx]?.listDeletedIds);
                if (gain4009.grew) {
                  const me4009 = identity?.deviceId ?? '';
                  const mine4009 = findSpaceMember(existing[idx]?.members, me4009);
                  const posts4009 = mine4009 ? keepPostsForMe(gain4009.posts, me4009, existing[idx]?.members ?? []) : gain4009.posts;
                  existing[idx] = { ...existing[idx], posts: posts4009 };
                  if (writeLocal(SPACES_KEY, JSON.stringify(existing))) {
                    // The house now differs from the version it holds: one step
                    // up, so the next probe takes the post on to the others.
                    SpaceVersionStore.increment(msg.space_id, me4009, (mine4009 as { role?: string } | undefined)?.role ?? 'guest');
                    notifySpacesChanged();
                  }
                }
              }
              if (Array.isArray(msg.removedMembers)) {
                const localSpace = existing[idx] ?? {};
                // Guards VERTRAUENSWÜRDIG (lokal): Gründer + eigenes Gerät nie
                // per fremdem Tombstone entfernen.
                // 863: the grants checked in the prelude only when they belong to
                // exactly this founder (else empty → grandfather, never elevate).
                const bypassGrants863 = resolvedFounderId863 === localSpace.founderId ? bestGrants863 : new Map();
                const roster = mergeSpaceRoster(
                  { members: localSpace.members, removedMembers: localSpace.removedMembers },
                  { members: msg.members, removedMembers: msg.removedMembers },
                  localSpace.founderId,
                  identity?.deviceId,
                  // 2957: a member's wake choice only from that member or the founder.
                  // 5947: a tombstone on another member only from who may remove here.
                  // 5948: a new member only from who may add here, or with its own verified grant.
                  {
                    wakeSenderDeviceId: sender2945, removalSenderDeviceId: sender2945, removalSenderMay: !!localAuth2945 && spaceSyncSenderMay(localAuth2945, 'removals'),
                    addSenderDeviceId: sender2945, addSenderMay: !!localAuth2945 && spaceSyncSenderMay(localAuth2945, 'adds'),
                    grantedAt: Object.fromEntries([...bypassGrants863].map(([id, g]) => [id, g.granted_at])),
                  },
                );
                // 1246: Kennungen aus dem angekommenen Roster in die Kontakte
                // nachtragen. Bewusst HIER und nicht erst beim Speichern des
                // Hauses: die Substanz-Signatur unten kennt `alId` nicht, ein
                // Sync, der NUR eine neue Kennung bringt, wird also gar nicht
                // gespeichert — angekommen ist sie trotzdem, und für den
                // Kontakt zählt genau das. Füllt nur Lücken (Begründung im
                // Modul), legt nie einen Kontakt an.
                // 2945 (2943 L13l): first hand only — the authenticated
                // sender's own entry (`space-roster-contact-al-id.ts`).
                adoptRosterAlIdsIntoContacts(roster.members, { authenticatedSender: sender2945 });
                // 863: Auch dieser Bypass darf Rollen nicht ungeprüft übernehmen.
                // Der Gründer bleibt hier unverändert (kein founderId-Wechsel über
                // den Reject-Pfad), also gegen den LOKALEN Gründer autorisieren. Die
                // im Prelude geprüften Grants nur nutzen, wenn sie zu genau diesem
                // Gründer gehören (sonst leer → grandfather, nie fälschlich elevieren).
                const bypassFounderId863 = localSpace.founderId;
                const bypassLocalById863 = new Map<string, any>((localSpace.members ?? []).map((m: any) => [m.deviceId, m]));
                const authedMembers863 = dropFounderSiblingEntries(applyMemberBundles(applyMemberDevices(
                  applyRosterRoles(roster.members, { founderId: bypassFounderId863, bestGrants: bypassGrants863, localById: bypassLocalById863 }),
                  bestDevices1221,
                  new Set(roster.removedMembers.map(t => t.deviceId)),
                ), bestBundles1291, bestDeviceBundles3510), bypassFounderId863);
                // Substanz-Signatur: entscheidet, ob der Bypass speichert. Erfasst
                // alle rettens-werten Änderungen — Mitglieder-Menge, Rollen, Name,
                // `joinedAt` (Re-Join-Anker), Reward-IDs, Tombstone-Menge UND deren
                // `removedAt` (ein neuerer Kick-Stempel muss durch). RAUS bleibt
                // allein `updatedAt`: der reine LWW-Timestamp trägt keine eigene
                // Substanz und wandert bei jeder Zukunfts-Kappung gegen die lokale
                // Uhr — nur er erzeugte den Stale-Resend-Churn. `joinedAt`/`removedAt`
                // sind bei ehrlichen Geräten stabil (nur echte (Re-)Beitritte/Kicks
                // bewegen sie), bringen den Churn also nicht zurück.
                // 1221: Die Geräte-Liste je Mitglied gehört in die Substanz —
                // sie läuft aus demselben Grund am Versions-Gate vorbei wie die
                // Grants (geprüft, eigene LWW-Bahn über `issuedAt`) und MUSS es:
                // der Beweis entsteht ohne Versions-Bump (kein Sync-Churn), ohne
                // den Bypass käme ein neu verknüpftes Gerät nie an.
                const rosterSig = (members: any[], removed: any[]) => JSON.stringify([
                  members.map((m: any) => [m.deviceId, m.role, memberRoleList(m).join('|'), m.displayName ?? '', m.joinedAt ?? '', (m.rewardAwards ?? []).map((a: any) => a.id).sort().join('|'), [...(m.memberDevices?.devices ?? [])].map((d: any) => d?.deviceId ?? '').sort().join('|'), m.signalBundle?.bundle?.accountSig ?? '']).sort(),
                  removed.map((t: any) => [t.deviceId, t.removedAt]).sort(),
                ]);
                // 863f: Die Vollmachten laufen aus demselben Grund am Versions-Gate
                // vorbei wie der Roster — ihr Merge ist verifiziert, kommutativ und
                // idempotent (neueste je Bevollmächtigtem), ein „alter" Sync kann sie
                // also nicht beschädigen, wohl aber einen WIDERRUF tragen, der uns
                // fehlt. Ohne den Bypass erreichte ein Entzug ein Gerät erst beim
                // nächsten Versions-Sprung.
                const delSig863 = (ds: any[]) => JSON.stringify(
                  (ds ?? []).map((d: any) => [d.delegate_device_id, d.issued_at, [...(d.capabilities ?? [])].sort().join('|')]).sort(),
                );
                const delChanged863 = bypassFounderId863 === resolvedFounderId863
                  && delSig863(delegations863) !== delSig863(localSpace.roleDelegations ?? []);
                // 1107: Der Kennungs-Nachweis läuft aus DEMSELBEN Grund am
                // Versions-Gate vorbei — sein Merge ist verifiziert und LWW über
                // ein signiertes `issued_at`, ein „alter" Sync kann ihn also
                // nicht beschädigen. Er muss es sogar: der Gründer beglaubigt
                // still im Hintergrund und bumpt dabei bewusst KEINE Version
                // (kein Sync-Churn), der Nachweis fährt im nächsten ohnehin
                // fahrenden Sync mit. Ohne den Bypass käme er nie an — und ein
                // Zwangstausch bliebe auf dem Gründer-Gerät liegen.
                //
                // Übernommen wird NUR ein eingehender Nachweis, und nur wenn er
                // auch gegen den FRISCH gelesenen lokalen Stand noch der neuere
                // ist: hat der Gründer während der Krypto-Prüfung selbst neu
                // beglaubigt (Zwangstausch), darf unser älteres Ergebnis seinen
                // frischen nicht zurückdrehen. Das Wegräumen eines nicht mehr
                // passenden lokalen Nachweises bleibt dem Voll-Pfad — hier
                // wechselt der Gründer ohnehin nie.
                const freshAlIdStamp1107 = typeof localSpace.alIdGrant?.issued_at === 'number'
                  ? localSpace.alIdGrant.issued_at
                  : null;
                const alIdChanged1107 = bypassFounderId863 === resolvedFounderId863
                  && alIdRes1107.via === 'incoming'
                  && !!alIdRes1107.alIdGrant
                  && (freshAlIdStamp1107 === null || alIdRes1107.alIdGrant.issued_at > freshAlIdStamp1107);
                // 1151: Der Stufen-Nachweis läuft aus DEMSELBEN Grund am
                // Versions-Gate vorbei wie der Kennungs-Nachweis — er ist
                // verifiziert und LWW über ein signiertes `issued_at`, ein
                // „alter" Sync kann ihn also nicht beschädigen. Er muss es
                // sogar: der Gründer beglaubigt eine neue Freigabe still im
                // Hintergrund und bumpt dabei bewusst KEINE Version, der
                // Nachweis fährt im nächsten ohnehin fahrenden Sync mit. Ohne
                // den Bypass käme eine Freigabe nie bei den Mitgliedern an.
                // Gleiche Frisch-Prüfung wie dort: hat der Gründer während der
                // Krypto-Prüfung selbst neu beglaubigt, darf unser älteres
                // Ergebnis seinen frischen nicht zurückdrehen.
                const freshFskStamp1151 = typeof localSpace.fskGrant?.issued_at === 'number'
                  ? localSpace.fskGrant.issued_at
                  : null;
                const fskChanged1151 = bypassFounderId863 === resolvedFounderId863
                  && fskRes1151.via === 'incoming'
                  && !!fskRes1151.fskGrant
                  && (freshFskStamp1151 === null || fskRes1151.fskGrant.issued_at > freshFskStamp1151);
                // 2957: signed folder restrictions pass the version gate for the
                // same reason as the FSK grant (verified, LWW over a signed
                // stamp, published without a version bump).
                const folderPoliciesNext2957 = bypassFounderId863 === resolvedFounderId863 && folderPolicies2957.length
                  ? combineFolderSharePolicies(localSpace.folderSharePolicies, folderPolicies2957, msg.space_id)
                  : null;
                const folderPoliciesSig2957 = (ps: any[] | undefined) => JSON.stringify((ps ?? []).map((p: any) => [p.folder_id, p.issued_at]).sort());
                const folderPoliciesChanged2957 = !!folderPoliciesNext2957
                  && folderPoliciesSig2957(folderPoliciesNext2957) !== folderPoliciesSig2957(localSpace.folderSharePolicies);
                // 3510am: node grants pass the version gate the same way.
                const nodeGrantsNext3510 = bypassFounderId863 === resolvedFounderId863 && nodeGrants3510.length
                  ? combineNodeGrants(localSpace.nodeGrants, nodeGrants3510, msg.space_id)
                  : null;
                const nodeGrantsSig3510 = (gs: any[] | undefined) => JSON.stringify((gs ?? []).map((g: any) => [g.node_id, g.issued_at]).sort());
                const nodeGrantsChanged3510 = !!nodeGrantsNext3510
                  && nodeGrantsSig3510(nodeGrantsNext3510) !== nodeGrantsSig3510(localSpace.nodeGrants);
                // 5730: the role matrix passes the version gate like the
                // grants above — it is verified and LWW over its signed
                // `updated_at` (`resolveIncomingRoleMatrix` takes only a
                // strictly newer one), so a not-newer sync cannot harm it. It
                // must: a member whose counter stood level with or ahead of the
                // founder's (its own changes, the stale-post step 4009bc) lost
                // the founder's role edit here for good, and the silent re-sign
                // (`maintainRoleMatrix`) bumps no version at all. A right
                // switched off and on again never came back to its holder.
                // Same guards as the full path: the founder it was resolved
                // against, and no local edit since the snapshot.
                const matrixChanged5730 = bypassFounderId863 === resolvedFounderId863
                  && matrix925.via === 'incoming'
                  && canonicalRoleMatrix(localSpace.customRoles) === matrixSnapCanon925
                  && (localSpace.roleMatrix?.updated_at ?? null) === (snap863?.roleMatrix?.updated_at ?? null);
                // 6553: the house's MLS mark passes the version gate too — it
                // only ever turns on, and only from the founder's side (the
                // house's node included); a node's catch-up after a join is
                // mostly not newer than what the member holds.
                const mlsMarked6553 = localSpace.encryptionProtocol !== 'mls'
                  && msg.encryptionProtocol === 'mls'
                  && !!localAuth2945 && spaceSyncSenderMay(localAuth2945, 'founderGoneAction');
                const changed = rosterSig(authedMembers863, roster.removedMembers) !== rosterSig(localSpace.members ?? [], localSpace.removedMembers ?? []);
                if (changed || delChanged863 || alIdChanged1107 || fskChanged1151 || folderPoliciesChanged2957 || nodeGrantsChanged3510 || matrixChanged5730 || mlsMarked6553) {
                  existing[idx] = {
                    ...localSpace,
                    members: authedMembers863,
                    removedMembers: roster.removedMembers,
                    ...(delChanged863 ? { roleDelegations: delegations863 } : {}),
                    ...(matrixChanged5730 ? { customRoles: matrix925.customRoles, roleMatrix: matrix925.roleMatrix } : {}),
                    ...(alIdChanged1107 ? { alIdGrant: alIdRes1107.alIdGrant } : {}),
                    // Menge und Untergrenze zusammen setzen — sonst zeigten
                    // Anzeige (`fsk`) und Filter (`fskLevels`) auf verschiedene
                    // Stände.
                    ...(fskChanged1151 ? {
                      fskGrant: fskRes1151.fskGrant,
                      fskLevels: fskRes1151.fskGrant!.levels,
                      fsk: fskLevelsFloor(fskRes1151.fskGrant!.levels),
                    } : {}),
                    ...(folderPoliciesChanged2957 ? { folderSharePolicies: folderPoliciesNext2957! } : {}),
                    ...(nodeGrantsChanged3510 ? { nodeGrants: nodeGrantsNext3510! } : {}),
                    ...(mlsMarked6553 ? { encryptionProtocol: 'mls' as const } : {}),
                  };
                  if (writeLocal(SPACES_KEY, JSON.stringify(existing))) {
                    noteMembersDropped(msg.space_id, localSpace.members, authedMembers863, localSpace.founderId, sender2945, 'gossip');
                    if (mlsMarked6553) logDiag('connection', 'mls:house-marked', `house=${shortId(msg.space_id)}`);
                  }
                  notifySpacesChanged();
                }
                return;
              }
              // 1172c (Alt-Sender ohne Tombstone-Feld): nur den Belohnungs-Ledger
              // einsammeln. Er wird vereinigt statt ersetzt, kann von einem
              // abgelehnten Sync also nicht beschädigt werden — wohl aber Awards
              // enthalten, die uns fehlen. Ohne diese Ausnahme bliebe genau der
              // Nebenläufigkeits-Fall stecken, für den der Ledger gebaut ist
              // (Begründung an `mergeRewardAwardsOnly`).
              const rescue = mergeRewardAwardsOnly(existing[idx]?.members, msg.members);
              if (rescue.changed) {
                existing[idx] = { ...existing[idx], members: rescue.members };
                writeLocal(SPACES_KEY, JSON.stringify(existing));
                notifySpacesChanged();
              }
              return;
            }
            // Roster mergen (`mergeSpaceRoster`): Union + LWW pro Mitglied +
            // Entfernungs-Tombstones bei neuen Sendern, Voll-Ersetzung bei
            // Alt-Payloads ohne `removedMembers`-Feld. Normalisiert dabei die
            // Rollen-Liste. 238b: vor das Literal gezogen, damit der
            // reports-Merge die eigene Rolle kennt.
            const roster = mergeSpaceRoster(
              { members: existing[idx]?.members, removedMembers: existing[idx]?.removedMembers },
              { members: msg.members, removedMembers: msg.removedMembers },
              // 863: den AUFGELÖSTEN (berechtigten) Gründer als Guard nutzen —
              // nie den roh eingehenden `msg.founderId`. Beim Erst-Sync (kein
              // lokaler Stand) ist der aufgelöste = der eingehende (TOFU).
              // Zusätzlich das eigene Gerät schützen.
              resolvedFounderId863 || (existing[idx]?.founderId ?? msg.founderId),
              identity?.deviceId,
              // 2957: a member's wake choice only from that member or the
              // (resolved) founder — the authenticated envelope sender decides.
              // 3301 (U1b): founders a verified change passed lose the
              // founder-role shield (a continued founder's old id goes).
              // 5947: a tombstone on ANOTHER member only from a sender who may
              // remove members by MY roster and rights table (founder side,
              // admin, `removeMembers`, my own devices); anyone else lays only
              // its own farewell. On a first sync (no local roster) only the
              // resolved founder's — later founder/admin syncs bring the rest.
              {
                wakeSenderDeviceId: sender2945, releasedFounderIds: founderRes863.changed ? founderRes863.formerFounderIds : undefined,
                removalSenderDeviceId: sender2945, removalSenderMay: !!localAuth2945 && spaceSyncSenderMay(localAuth2945, 'removals'),
                // 5948: a member unknown here only from a sender who may add
                // members by MY roster and rights table (founder side, admin,
                // `inviteMembers`, my own devices) or with its own verified
                // grant; a plain sender's `joinedAt` counts up to that grant.
                // On a first sync (no local roster) the admission gate decided.
                addSenderDeviceId: sender2945, addSenderMay: !!localAuth2945 && spaceSyncSenderMay(localAuth2945, 'adds'),
                grantedAt: Object.fromEntries([...bestGrants863].map(([id, g]) => [id, g.granted_at])),
              },
            );
            // 1246: Der Regelweg, auf dem ein Roster hereinkommt — hier trägt
            // sich die AL-ID eines Kontakts nach, mit dem man ein Haus teilt,
            // ohne dass seine Seite dafür etwas tun muss (1187f brauchte ihn als
            // Absender). Nur Lücken werden gefüllt; Begründung im Modul.
            // 2945 (2943 L13l): first hand only — the authenticated sender's
            // own entry (`space-roster-contact-al-id.ts`).
            adoptRosterAlIdsIntoContacts(roster.members, { authenticatedSender: sender2945 });
            // 863: Rollen autoritativ setzen — NICHT per LWW. Der `founderId`-
            // Wechsel wurde oben (`resolveIncomingFounderId`) berechtigt geprüft;
            // hier trägt das `founderId`-Mitglied die `founder`-Rolle, der
            // abgelöste Gründer wird zu `admin`, und jede andere Rolle kommt aus
            // dem geprüften Grant (sonst grandfather der lokal bekannten Rollen,
            // Unbekannte → guest). So kann kein Gerät sich ungeprüft elevieren.
            const localById863 = new Map<string, any>((existing[idx]?.members ?? []).map((m: any) => [m.deviceId, m]));
            // 863: Nebenläufigkeits-Guard. `resolvedFounderId863` wurde im Prelude
            // gegen den Schnappschuss VOR den await-Punkten berechnet. Hat in der
            // Zwischenzeit ein Fremd-Schreiber (z.B. `space_heir_accepted`) den
            // lokalen `founderId` geändert, würde ein Sync OHNE berechtigten Wechsel
            // (via unchanged/rejected) diesen Fremd-Wechsel zurücksetzen. Darum nur
            // bei einem BERECHTIGTEN Wechsel (transfer/succession) den aufgelösten
            // Gründer durchsetzen; sonst den frisch gelesenen lokalen behalten.
            const founderIdToStore863 = founderRes863.changed || siblingOf3278
              ? resolvedFounderId863
              : (existing[idx]?.founderId ?? resolvedFounderId863);
            // 3278e: no member entry for a device of the founder's own list.
            const mergedMembers = dropFounderSiblingEntries(applyMemberBundles(applyMemberDevices(
              applyRosterRoles(roster.members, {
                founderId: founderIdToStore863,
                oldFounderId: oldFounderId863,
                // 2957: founders a hand-over chain passed in between.
                formerFounderIds: founderRes863.changed ? founderRes863.formerFounderIds : undefined,
                bestGrants: bestGrants863,
                localById: localById863,
              }),
              // 1221: Geprüfte Geräte-Listen setzen (Spiegel von `applyRosterRoles`
              // — dort die Rollen, hier die Zustell-Menge). Ein rausgeworfenes
              // Gerät kommt dabei nicht als Geschwister zurück.
              bestDevices1221,
              new Set(roster.removedMembers.map(t => t.deviceId)),
              // 1291: und die geprüften Bündel — der Erstkontakt-Schlüssel, mit
              // dem dieses Gerät den anderen Mitgliedern überhaupt antworten kann.
            ), bestBundles1291, bestDeviceBundles3510), founderIdToStore863);
            // Field authority (see `spaceSyncSenderMay`): a field the sender
            // may not change keeps its LOCAL value; posts, reports and the
            // roster union still apply from every member.
            const auth2945 = localAuth2945 ?? spaceSyncSenderAuthority({
              members: mergedMembers,
              // The verified matrix (signature gate above), shape-checked by
              // `canonicalRoleMatrix` — never the raw `msg.customRoles`.
              customRoles: matrix925.customRoles as readonly CustomRole[] | undefined,
              founderId: founderIdToStore863,
              senderDeviceId: sender2945,
              myDeviceId: identity?.deviceId,
              // 3510dm: on a first sync, by the grants this very packet carries (checked above).
              houseNodeIds: houseNodeReaders({ id: msg.space_id, founderId: founderIdToStore863, nodeGrants: nodeGrants3510 }),
            });
            const may2945 = (field: SpaceSyncGatedField): boolean => spaceSyncSenderMay(auth2945, field);
            const local2945: any = idx >= 0 ? existing[idx] : undefined;
            // 2957cx: what this device deleted never comes back by a sync.
            const deleted2957cx = listDeletedSet(local2945?.listDeletedIds);
            // 2957: Deletions of channels/rooms. The merges below are unions
            // (a partial payload must never delete), so a deletion elsewhere
            // never left this device — the history of a deleted channel stayed
            // here for good. Read only from a sync that is authoritative for
            // the list: the sender may change it (`spaceSyncSenderMay`) AND its
            // house version is strictly newer than ours (an equal or stale
            // state says nothing about deletions). The remaining guards (member
            // payload, sender's own recipient filter, created before the
            // sender's change) sit in `channelsRemovedBySync`.
            // 2957bk: "newer" is measured against the last version an
            // authorised sender showed for that list (`listDeletionGate`), not
            // the house version a plain member's sync also moves.
            const localVersion2957 = idx >= 0 ? SpaceVersionStore.get(msg.space_id).version : null;
            const listGate2957 = listDeletionGate({
              seen: local2945?.listAuthorityVersion,
              localVersion: localVersion2957,
              incomingVersion: versionIn2945?.version,
              mayChannels: may2945('channels'),
              mayRooms: may2945('rooms'),
            });
            // 3004: only what this sender showed here before — an id it never
            // showed was created concurrently / after its view, not deleted
            // (`space-list-known-by.ts`; the version is no causal clock).
            const absent2957 = listGate2957.channels || listGate2957.rooms
              ? removalsKnownToSender(channelsRemovedBySync({
                  localChannels: local2945?.channels,
                  localRooms: local2945?.rooms ?? local2945?.subrooms,
                  incomingChannels: msg.channels,
                  incomingRooms: msg.rooms ?? (msg as any).subrooms,
                  incomingMembers: msg.members,
                  myDeviceId: identity?.deviceId,
                  founderId: founderIdToStore863,
                  senderChangedAt: versionIn2945?.lastChangedAt,
                  channelsAuthoritative: listGate2957.channels,
                  roomsAuthoritative: listGate2957.rooms,
                }), local2945?.listKnownBy, sender2945, local2945?.rooms ?? local2945?.subrooms)
              : { channelIds: [] as string[], roomIds: [] as string[] };
            // 4012ax: and what the sender names as deleted. A deletion that hung
            // on the sender's earlier showing stayed for good wherever that
            // showing had not arrived (6:P27, the guest kept the founder's
            // deleted chat through every later sync and reload).
            const removed2957 = deletedBySender(
              absent2957, (msg as any).listDeletedIds,
              may2945('channels'), may2945('rooms'),
              local2945?.channels, local2945?.rooms ?? local2945?.subrooms,
            );
            // 2957bu: a newer state from a sender without the list right that
            // lacks entries held here — do not take its version (see helper).
            const holdVersion2957 = syncLeavesDeletionsOpen({
              localChannels: local2945?.channels,
              localRooms: local2945?.rooms ?? local2945?.subrooms,
              incomingChannels: msg.channels,
              incomingRooms: msg.rooms ?? (msg as any).subrooms,
              incomingMembers: msg.members,
              myDeviceId: identity?.deviceId,
              founderId: founderIdToStore863,
              senderChangedAt: versionIn2945?.lastChangedAt,
              mayChannels: may2945('channels'),
              mayRooms: may2945('rooms'),
              strictlyNewer: localVersion2957 !== null && !!versionIn2945 && versionIn2945.version > localVersion2957,
            })
              // 3004: likewise a founder-only field it carries differently but
              // may not set here (`space-sync-gated-hold.ts`).
              || syncLeavesGatedFieldsOpen({
                local: local2945,
                incoming: msg as any,
                may: may2945,
                strictlyNewer: localVersion2957 !== null && !!versionIn2945 && versionIn2945.version > localVersion2957,
              });
            // 4012ax: what this sync did with held entries it lacks (the deletion's trace).
            noteListAbsence({
              path: 'newer', spaceId: msg.space_id, sender: sender2945,
              senderMay: may2945('channels') || may2945('rooms'),
              incomingVersion: versionIn2945?.version, localVersion: localVersion2957,
              seen: local2945?.listAuthorityVersion, gate: listGate2957,
              heldChannels: local2945?.channels, heldRooms: local2945?.rooms ?? local2945?.subrooms,
              incomingChannels: msg.channels, incomingRooms: msg.rooms ?? (msg as any).subrooms,
              removed: removed2957, knownBy: local2945?.listKnownBy,
            });
            const removedChannels2957 = new Set(removed2957.channelIds);
            const removedRooms2957 = new Set(removed2957.roomIds);
            // 4713e: posts (Termine among them) the sender deleted and may
            // delete — before, a deletion never left the deleting device
            // (`space-posts-deleted.ts`).
            const removedPosts4713 = new Set(postsDeletedBySender(
              local2945?.posts, (msg as any).listDeletedIds, auth2945, sender2945, mergedMembers,
            ));
            // 5937 (6:P27): the plain fields by their own edit stamps, not by
            // the whole state's version — the founder's offline description
            // edit lost against an admin's newer state (a chat made meanwhile).
            const pick5937 = plainFieldsPick({ local: local2945, incoming: msg, may: may2945, fallbackTake: true });
            const take5937 = (field: string): boolean => pick5937.take.has(field);
            const reportMerge2961 = mergeIncomingReports(existing[idx]?.reports, msg.reports, identity?.deviceId, mergedMembers);
            // 4009bc: my posts this newer sync lacks (read before the merge).
            const ownMissing4009 = ownPostsMissingIn(local2945?.posts, (msg as any).posts, identity?.deviceId, local2945?.listDeletedIds);
            // 6553: the check aid for P186 — the moment this device learns its house is on MLS.
            if (msg.encryptionProtocol === 'mls' && may2945('founderGoneAction') && (idx < 0 || existing[idx]?.encryptionProtocol !== 'mls')) {
              logDiag('connection', 'mls:house-marked', `house=${shortId(msg.space_id)}`);
            }
            const mergedSpace = {
              ...(idx >= 0 ? existing[idx] : {}),
              id: msg.space_id,
              // 2957bk: strictly local, see `listDeletionGate`.
              ...(listGate2957.seen ? { listAuthorityVersion: listGate2957.seen } : {}),
              name: take5937('name') ? (msg.name ?? local2945?.name ?? '') : (local2945?.name ?? ''),
              description: take5937('description') ? (msg.description ?? '') : (local2945?.description ?? ''),
              template: take5937('template') ? (msg.template ?? 'community') : (local2945?.template ?? 'community'),
              color: (take5937('color') ? msg.color : undefined) ?? local2945?.color ?? 'from-purple-600 to-fuchsia-500',
              fieldStamps: pick5937.stamps,
              // 6553: the house's MLS mark, from the founder's side (the house's
              // node included); kept once set — the spread above holds it.
              ...(msg.encryptionProtocol === 'mls' && may2945('founderGoneAction') ? { encryptionProtocol: 'mls' as const } : {}),
              // 863: den aufgelösten/geguardeten Gründer speichern, nicht den roh eingehenden.
              founderId: founderIdToStore863,
              members: mergedMembers,
              removedMembers: roster.removedMembers,
              // Aufgabe 213b: Eingehende Posts mit den lokalen vereinigen statt
              // zu verwerfen — vorher gingen alle fremden Beiträge verloren.
              // 237e: Defense-in-depth — nach dem Union nur die Beiträge behalten,
              // die ICH (der Empfänger) laut Rolle sehen darf. Spiegelt den Sende-
              // Filter (filterPostsForRecipient); ein alter/manipulierter Voll-Sync
              // kann so keine nicht-öffentlichen Beiträge auf meinem Gerät ablegen.
              // Nur filtern, wenn die eigene Rolle bekannt ist — sonst Bestand
              // unangetastet lassen statt ihn zu leeren.
              posts: (() => {
                // 4713e: what this device deleted never comes back, and what the sender deleted goes.
                const merged = mergeSpacePosts(existing[idx]?.posts, withoutDeleted((msg as any).posts ?? [], deleted2957cx))
                  .filter((p) => !removedPosts4713.has(p.id));
                const myMemberForPosts = identity?.deviceId ? mergedMembers.find(m => memberHasDevice(m, identity.deviceId)) : undefined;
                // 4699x: the same sight as the sender's filter — a stub and a
                // hidden house appointment not mine go (`keepPostsForMe`).
                return myMemberForPosts ? keepPostsForMe(merged, identity?.deviceId, mergedMembers) : merged;
              })(),
              // 237g: Kanäle per Union mergen (statt voll ersetzen) — ein
              // lückenhafter Sync kann so nie fremde Kanäle löschen. Den
              // eingehenden Stand vorab auf das filtern, was ICH laut Rolle sehen
              // darf (Defense-in-depth gegen alte/manipulierte Sender); der lokale
              // Bestand bleibt unangetastet (nur Eingehendes wird gefiltert).
              // Channel structure carries the ACL (`readRoles`, `writeRoles`,
              // `public`, `excludedMemberIds`) — only from a sender who may
              // manage channels; otherwise the local list stays as it is.
              channels: (may2945('channels')
                ? mergeSpaceChannels(existing[idx]?.channels, filterChannelsForRecipient(withoutDeleted((msg.channels as any[]) ?? [], deleted2957cx), identity?.deviceId, mergedMembers))
                // Without that right only the unread stamp (`lastMessageTime`)
                // of channels already held here moves forward.
                : mergeChannelActivityOnly(existing[idx]?.channels, (msg.channels as any[]) ?? []))
                // 2957: channels the authoritative sync deleted (see above).
                .filter((ch: any) => !removedChannels2957.has(ch.id)),
              // 237g: Räume analog — eingehenden Stand rollen-gefiltert (gleiche
              // Sicht wie das Organigramm), dann per Union mergen (`mergeSpaceRooms`).
              // Rooms carry the privacy mask (`memberIds`, `visibleRoles`,
              // `orgVisibility`): founder/admin only, like the organigram editor.
              rooms: (may2945('rooms')
                ? mergeSpaceRooms((existing[idx]?.rooms ?? existing[idx]?.subrooms) ?? [], filterRoomsForRecipient(roomsWithoutDeleted(((msg.rooms ?? (msg as any).subrooms) as any[]) ?? [], deleted2957cx), identity?.deviceId, mergedMembers, founderIdToStore863))
                : mergeRoomChannelActivityOnly((existing[idx]?.rooms ?? existing[idx]?.subrooms) ?? [], filterRoomsForRecipient(((msg.rooms ?? (msg as any).subrooms) as any[]) ?? [], identity?.deviceId, mergedMembers, founderIdToStore863)))
                // 2957: rooms the authoritative sync deleted, and deleted
                // channels inside rooms that stay (see above).
                .filter((r: any) => !removedRooms2957.has(r.id))
                .map((r: any) => (r.channels ?? []).some((ch: any) => removedChannels2957.has(ch?.id))
                  ? { ...r, channels: r.channels.filter((ch: any) => !removedChannels2957.has(ch?.id)) }
                  : r),
              // 925: Rechte-Matrix aus dem Empfangs-Gate (oben). Zwei Guards, beide
              // wie beim Gründer/den Vollmachten: (a) das Ergebnis gilt nur, wenn am
              // Ende auch der Gründer gespeichert wird, gegen den es aufgelöst wurde
              // — sonst bliebe die lokale Matrix; (b) hat ein Fremd-Schreiber die
              // Matrix seit dem Schnappschuss geändert (lokale Bearbeitung während
              // der Krypto-Prüfung), gilt SEINE Fassung, nicht die überholte.
              ...(() => {
                const local = existing[idx];
                const sameFounder = founderIdToStore863 === resolvedFounderId863;
                const untouched = canonicalRoleMatrix(local?.customRoles) === matrixSnapCanon925
                  && (local?.roleMatrix?.updated_at ?? null) === (snap863?.roleMatrix?.updated_at ?? null);
                if (sameFounder && untouched) {
                  return { customRoles: matrix925.customRoles, roleMatrix: matrix925.roleMatrix };
                }
                return { customRoles: local?.customRoles ?? [], roleMatrix: local?.roleMatrix };
              })(),
              // 1107: Kennungs-Nachweis aus dem Empfangs-Gate (oben) — dieselben
              // zwei Guards wie bei der Matrix. (a) Das Ergebnis gilt nur, wenn
              // am Ende auch der Gründer gespeichert wird, gegen den es aufgelöst
              // wurde. (b) Hat ein Fremd-Schreiber den Nachweis seit dem
              // Schnappschuss ausgetauscht (der Gründer beglaubigt einen
              // Zwangstausch nebenher), gilt SEINE Fassung, nicht die überholte.
              ...(() => {
                const local = existing[idx];
                const sameFounder = founderIdToStore863 === resolvedFounderId863;
                const untouched = (local?.alIdGrant?.issued_at ?? null) === (snap863?.alIdGrant?.issued_at ?? null);
                if (sameFounder && untouched) return { alIdGrant: alIdRes1107.alIdGrant };
                return { alIdGrant: local?.alIdGrant };
              })(),
              tags: take5937('tags') ? (msg.tags ?? []) : (local2945?.tags ?? []),
              // 1274: FEHLT das Feld, ist das KEINE Aussage — der lokale Wert
              // bleibt. Seit ein Nicht-Mitglied `visibility` gar nicht mehr
              // bekommt (`guestSyncPayload`), kann eine solche Antwort auch bei
              // einem echten Mitglied ankommen: nämlich von einem Peer, dessen
              // Roster mich noch nicht kennt, der aber schon eine höhere Version
              // trägt und darum am LWW-Gate vorbeikommt. Mit dem alten
              // `?? 'private'` hätte genau das ein öffentliches Haus auf dem
              // Gerät seines Gründers still auf privat gestellt und den
              // Verzeichnis-Heartbeat abgewürgt. Kennt dieses Gerät das Haus
              // noch gar nicht, bleibt `private` die sichere Antwort.
              visibility: (take5937('visibility') ? msg.visibility : undefined) ?? existing[idx]?.visibility ?? 'private',
              // 1151: FSK-Stufe aus dem Empfangs-Gate (oben) — dieselben zwei
              // Guards wie bei Matrix und Kennung. (a) Das Ergebnis gilt nur,
              // wenn am Ende auch der Gründer gespeichert wird, gegen den es
              // aufgelöst wurde. (b) Hat ein Fremd-Schreiber die Stufe seit dem
              // Schnappschuss geändert (der Gründer holt sie nebenher vom
              // Server), gilt SEINE Fassung, nicht die überholte.
              //
              // `msg.fsk`/`msg.fskLevels` werden NICHT mehr gelesen: sie reisen
              // ungedeckt (jedes Mitglied kann sie setzen), und die Stufe eines
              // Hauses ist eine Kinderschutz-Angabe. Ohne gültigen Nachweis
              // bleibt der lokale Stand stehen (Bestandsschutz — ein stilles
              // Zurücksetzen wäre selbst ein Hebel); ein Haus, das dieses Gerät
              // noch nicht kennt, startet auf der strengsten Stufe 18.
              ...(() => {
                const local = existing[idx];
                const sameFounder = founderIdToStore863 === resolvedFounderId863;
                const untouched = (local?.fskGrant?.issued_at ?? null) === (snap863?.fskGrant?.issued_at ?? null)
                  && (local?.fsk ?? null) === (snap863?.fsk ?? null);
                // Der lokale Stand wird beim Weiterreichen normalisiert: liegt
                // hier noch ein Unsinns-Wert (Rest aus der Zeit, in der der Sync
                // ihn roh übernahm), fällt er auf die strengste Stufe, statt
                // sich von Sync zu Sync weiterzuschreiben.
                const keptLevels = canonicalFskLevels(local?.fskLevels);
                const keepLocal = {
                  fsk: keptLevels ? fskLevelsFloor(keptLevels) : (canonicalFskLevels(local?.fsk)?.[0] ?? 18),
                  fskLevels: keptLevels ?? undefined,
                  fskGrant: local?.fskGrant,
                };
                if (!sameFounder || !untouched) return keepLocal;
                const grant = fskRes1151.fskGrant;
                // Menge und Untergrenze zusammen setzen — sonst zeigten Anzeige
                // (`fsk`) und Filter (`fskLevels`) auf verschiedene Stände.
                if (fskRes1151.via === 'incoming' && grant) {
                  return { fsk: fskLevelsFloor(grant.levels), fskLevels: grant.levels, fskGrant: grant };
                }
                // Der lokale Nachweis bleibt — samt der Stufe, die zu ihm
                // gehört. Passt er nicht mehr zum Gründer (Übergabe), fällt er
                // weg; die zuletzt bekannte Stufe bleibt trotzdem stehen, bis
                // der neue Gründer beglaubigt.
                return { ...keepLocal, fskGrant: fskRes1151.fskGrant };
              })(),
              createdAt: existing[idx]?.createdAt ?? new Date().toISOString(),
              // 235b: Eingehendes Feature-Set wie loadSpaces normalisieren —
              // unvollständige/alte Objekte (z.B. subrooms statt rooms) werden
              // aufgefüllt statt roh übernommen, sonst kann der rooms-Schalter
              // für einen Render-Durchlauf falsch stehen.
              features: normalizeFeatures((take5937('features') ? msg.features : undefined) ?? existing[idx]?.features, ALL_FEATURES_ON),
              // 213g: Reagieren-Beschränkung übernehmen; fehlend → lokalen Stand
              // behalten (Alt-Sender ohne Feld setzen die Beschränkung nicht zurück).
              restrictReactions: (take5937('restrictReactions') ? msg.restrictReactions : undefined) ?? existing[idx]?.restrictReactions ?? false,
              // Aufgabe 415: Beitritts-Anforderung übernehmen; fehlend → lokalen
              // Stand behalten, sonst 'displayName' (heutiges Verhalten).
              joinIdentityRequirement: (take5937('joinIdentityRequirement') ? msg.joinIdentityRequirement : undefined) ?? existing[idx]?.joinIdentityRequirement ?? 'displayName',
              // 238b/187j: union, then only what my roles may see — the helper
              // (`mergeIncomingReports`). Its `added` is announced below.
              reports: reportMerge2961.reports,
              // Die Wahl „weitergeben oder auflösen": was mitkommt gewinnt, sonst
              // der lokale Stand. Ein unbekannter Wert fällt in der Normalisierung
              // auf den Standard — ein Alt-Client ohne das Feld ändert nichts.
              founderGoneAction: normalizeFounderGoneAction((take5937('founderGoneAction') ? msg.founderGoneAction : undefined) ?? existing[idx]?.founderGoneAction),
              // Attachment-storage pointer: only founder/admin set it (no own
              // timestamp, so the privileged sender's state wins). Field
              // missing = no statement; `null` = cleared.
              attachmentCloudFolder: may2945('attachmentCloudFolder') && Object.prototype.hasOwnProperty.call(msg, 'attachmentCloudFolder')
                ? sanitizeAttachmentCloudFolder((msg as any).attachmentCloudFolder)
                : existing[idx]?.attachmentCloudFolder,
              // 863: Signierte Übergabe nur behalten/propagieren, wenn sie den
              // aktuellen Wechsel begründet hat; eine Nachfolge (oder ein anderer
              // Wechsel) räumt eine veraltete Übergabe ab.
              // 2957: the LAST verified link taken (single hand-over or chain).
              founderTransfer: founderRes863.transfers?.length
                ? founderRes863.transfers[founderRes863.transfers.length - 1]
                : (founderRes863.changed ? undefined : existing[idx]?.founderTransfer),
              // 2957: the chain this device holds — its own links plus every
              // verified link it just took (deduplicated, ordered, capped). The
              // local `founderTransfer` joins it, so a house accepted before
              // 2957 carries its last hand-over in the chain as well.
              founderTransferChain: founderRes863.transfers?.length
                ? appendFounderTransferChain(
                    founderRes863.changed && founderRes863.via === 'first-sync' ? [] : existing[idx]?.founderTransferChain,
                    [...(founderRes863.changed && founderRes863.via === 'first-sync' ? [] : [existing[idx]?.founderTransfer]), ...founderRes863.transfers],
                    msg.space_id,
                  )
                : (founderRes863.changed ? undefined : existing[idx]?.founderTransferChain),
              // 2957: founder-signed folder restrictions — only when the
              // founder they were checked against is the one stored.
              folderSharePolicies: founderIdToStore863 === resolvedFounderId863 && folderPolicies2957.length
                ? combineFolderSharePolicies(existing[idx]?.folderSharePolicies, folderPolicies2957, msg.space_id)
                : existing[idx]?.folderSharePolicies,
              // 3510am: node grants the same way.
              nodeGrants: founderIdToStore863 === resolvedFounderId863 && nodeGrants3510.length
                ? combineNodeGrants(existing[idx]?.nodeGrants, nodeGrants3510, msg.space_id)
                : existing[idx]?.nodeGrants,
              // 863f: Gemergte Vollmachten übernehmen — aber nur, wenn sie zu dem
              // Gründer gehören, der am Ende auch gespeichert wird. Wechselt der
              // Gründer (Übergabe/Nachfolge), sind die alten Vollmachten wertlos
              // (sie tragen den alten `founder_id`) und werden fallen gelassen; der
              // neue Gründer stellt seine eigenen aus.
              roleDelegations: founderIdToStore863 === resolvedFounderId863 ? delegations863 : [],
            };
            // 1617, Bedingung 3 des Ausbaus: Ein ALT-CLIENT schickt `heirOrder`,
            // `heirEligibility`, `inactivitySuccessionDays` und einen laufenden
            // `founderDeletion`-Stand weiter mit. Keine Zeile oben übernimmt sie
            // noch — aber `...existing[idx]` ganz oben spreizt den lokalen Stand
            // hinein, und der kann sie von früher tragen. Hier fallen sie weg,
            // damit die Erbfolge nicht über den Sync zurückkommt: sie WEGLASSEN
            // genügt nicht, sie müssen ENTFERNT werden. Dieselbe Funktion räumt
            // beim Start den Bestand weg (`migrateErbfolgeRausV1`).
            stripErbfolgeAltfelder(mergedSpace);
            // 3004: strictly local — which ids this sender has shown here.
            const knownBy3004 = recordListKnownBy(
              local2945?.listKnownBy,
              sender2945,
              may2945('channels') || may2945('rooms'),
              listIdsOf(msg.channels, msg.rooms ?? (msg as any).subrooms),
              listIdsOf(mergedSpace.channels, mergedSpace.rooms),
            );
            if (knownBy3004) (mergedSpace as any).listKnownBy = knownBy3004;
            else delete (mergedSpace as any).listKnownBy;
            // 2957cx: what the authoritative sync deleted here stays deleted.
            // 6306: only what the sender NAMES as deleted. An entry it merely
            // no longer sends to me (I lost sight of it) goes into the local
            // `listUnseenIds` instead — that one holds back only a stale copy,
            // so the entry comes back once the sender shows it again (the
            // chat made visible to guests again never reached the guest).
            {
              const split6306 = splitSyncRemovals(removed2957, deletedBySender(
                { channelIds: [], roomIds: [] }, (msg as any).listDeletedIds,
                may2945('channels'), may2945('rooms'),
                local2945?.channels, local2945?.rooms ?? local2945?.subrooms,
              ));
              if (split6306.deleted.length) {
                const deletedNext = noteListDeleted(local2945?.listDeletedIds, split6306.deleted);
                if (deletedNext) (mergedSpace as any).listDeletedIds = deletedNext;
              }
              const unseenNext = noteListUnseen(local2945?.listUnseenIds, split6306.unseen, listIdsOf(mergedSpace.channels, mergedSpace.rooms));
              if (unseenNext) (mergedSpace as any).listUnseenIds = unseenNext;
              else delete (mergedSpace as any).listUnseenIds;
            }
            // 4713e: and the posts it deleted — no stale copy brings them back.
            if (removedPosts4713.size) {
              const deletedNext = noteListDeleted((mergedSpace as any).listDeletedIds ?? local2945?.listDeletedIds, [...removedPosts4713]);
              if (deletedNext) (mergedSpace as any).listDeletedIds = deletedNext;
            }
            // 814: Refs auf die verschlüsselten Haus-Bilder übernehmen (Bild-Icon
            // + Emoji-Bündel im Objekt-Speicher). Nachgeladen wird am Ende des
            // Handlers (ensureSpaceImagesLoaded) — hier nur den Soll-Stand merken.
            applyIncomingImageRefs(msg.space_id, msg.spaceImages);
            // 681 (Parität zum früheren Meta-WS-Merge, 1172a/239c): Custom-Emojis
            // komplett ersetzen (LWW über versionMeta). Vor dem Übernehmen
            // sanitizen (Shortcode/Mime/Bildgröße prüfen, Anzahl kappen), sonst
            // könnte ein manipuliertes Mitglied beliebig große/viele Bilder in
            // den Speicher der anderen drücken (Speicher-Flutung).
            // 814: Drei Fälle — (a) Bündel-Ref im Sync: Bilder kommen aus dem
            // Objekt-Speicher, den lokalen Stand NICHT anfassen (kein Leeren bis
            // das Bündel da ist — ensure ersetzt ihn atomar); (b) Inline-Feld
            // (Alt-Client): wie bisher komplett ersetzen; (c) weder noch: der
            // Sender hat keine Emojis — leeren (Bestands-Verhalten).
            if (!loadSpaceImageRefs(msg.space_id).emojiBundle) {
              replaceCustomEmojis(msg.space_id, sanitizeCustomEmojis(msg.customEmojis, msg.space_id));
            }
            // Aufgabe 1177: Aufgaben-Vorlagen komplett ersetzen (LWW über versionMeta).
            //
            // 1274 — ANWESENHEIT IST DIE AUSSAGE, nicht der Inhalt. Bis hierher
            // hieß ein FEHLENDES Feld dasselbe wie ein leeres: alles löschen.
            // Seit ein Nicht-Mitglied diese vier Listen gar nicht mehr bekommt
            // (`guestSyncPayload`), ist das ein Datenverlust-Hebel: ein Peer,
            // dessen Roster mich noch nicht kennt, der aber schon eine höhere
            // Version trägt, kommt am LWW-Gate vorbei und räumt mir Vorlagen,
            // Stundenplan, Ferien und Kind-Zeiten ab. Jetzt gilt: Feld da (auch
            // leer) = „so sieht es aus", ersetzen; Feld weg = „keine Aussage",
            // lokalen Stand stehen lassen. Ein Mitglied, das wirklich leert,
            // schickt weiterhin `[]` — beide Payload-Bauer senden diese Felder
            // immer als Array —, das Leeren funktioniert also unverändert.
            // Dieselbe Feld-Anwesenheits-Semantik wie bei `removedMembers`.
            if (Array.isArray(msg.taskTemplates) && may2945('taskTemplates')) {
              replaceTaskTemplates(msg.space_id, msg.taskTemplates as any[]);
            }
            // Aufgabe 214b: Stundenplan-Einträge komplett ersetzen (LWW über
            // versionMeta). Neu auf 'entfällt'/'Vertretung' gewechselte Stunden
            // lösen hier — auf dem EMPFÄNGER-Gerät — die Benachrichtigung aus
            // (Befund 3: vorher feuerte sie nur beim Ersteller selbst).
            // 1274: nur wenn das Feld da ist — Begründung bei den Vorlagen oben.
            // Timetable, holidays and child schedules (bus/OGS times of a
            // child) only from a sender who may manage the schedule.
            if (Array.isArray((msg as any).timetableEntries) && may2945('schedule')) {
              const disrupted = replaceTimetableForSpace(
                msg.space_id,
                (msg as any).timetableEntries,
              );
              for (const e of disrupted) {
                notifyCancellation({
                  entryId: e.id,
                  spaceId: e.spaceId,
                  subject: e.subject,
                  startTime: e.startTime,
                  newStatus: e.status as 'cancelled' | 'substitution',
                  substituteTeacherName: e.substituteTeacherName,
                }).catch(() => {});
              }
            }
            // Aufgabe 218c: Ferien/Schließtage + Kind-Konfigs (6.43/6.44/6.45)
            // komplett ersetzen (LWW über versionMeta) — sonst bleiben sie bei
            // Eltern/Kindern unsichtbar.
            // 1274: beide nur bei anwesendem Feld — Begründung bei den Vorlagen
            // oben. Die Kind-Konfigs sind der Grund, warum dieser Befund vom
            // Datenschutz zum Kinderschutz reicht: darin stehen Bus-Ankunft und
            // OGS-Zeiten eines bestimmten Kindes.
            if (Array.isArray((msg as any).schoolHolidays) && may2945('schedule')) {
              replaceHolidaysForSpace(msg.space_id, (msg as any).schoolHolidays);
            }
            if (Array.isArray((msg as any).childScheduleConfigs)) {
              // 3404: a child's config is the child's and its guardians' — not
              // the house's. So it is not gated on `manageSchedule` (a guardian
              // has none, and his config never reached the child that way),
              // but per config: the SENDER must be one this device would hand
              // it to (my own device, the child itself, a guardian I know), and
              // I must be one who may hold it. A sync from anyone else — an old
              // device still sending every child's config to every member —
              // changes nothing; my own child's config is never wiped by it.
              const audience3404 = { members: mergedMembers, guardiansOf: localGuardiansOfChild };
              const fromSender3404 = ((msg as any).childScheduleConfigs as ChildScheduleConfig[]).filter((c) =>
                auth2945.self || (!!c && typeof c.childId === 'string' && mayReceiveChildData(c.childId, sender2945, audience3404)));
              replaceConfigsForSpace(
                msg.space_id,
                filterChildConfigsForRecipient(fromSender3404, identity?.deviceId, audience3404),
                (c) => isOwnChildData(c.childId),
              );
            }
            // Aufgabe 1173a: Erbfolge-Detection (Founder-Wechsel-Notice idempotent pro Space+founderId).
            try {
              const oldFounderId: string | undefined = existing[idx]?.founderId;
              // The founder actually stored (resolved transfer/succession), not
              // the body's claim — otherwise any member could show "you are the
              // new founder" with a forged `founderId`.
              const newFounderId: string | undefined = mergedSpace.founderId;
              if (oldFounderId && newFounderId && oldFounderId !== newFounderId && identity?.deviceId) {
                const noticeRaw: Record<string, string> = (() => {
                  try { return JSON.parse(readLocal(SUCCESSION_NOTICE_KEY) ?? '{}'); } catch { return {}; }
                })();
                const noticeKey = `${msg.space_id}:${newFounderId}`;
                if (!noticeRaw[noticeKey]) {
                  const newFounderMember = (msg.members ?? []).find((m: any) => m.deviceId === newFounderId);
                  const newFounderName = newFounderMember?.displayName ?? newFounderId;
                  // 873i: Gründer-Wechsel ist „important" (betrifft mich direkt).
                  const succD = spaceDecision(msg.space_id);
                  // 873i: Der Einmal-Merker wird nur verbraucht, wenn die Meldung
                  // WIRKLICH erschienen ist. Sonst hätte eine Ruhezeit (oder ein
                  // stummes Haus) den Gründer-Wechsel für immer verschluckt — er hat
                  // sonst keine andere Anzeige. Die Melde-Erlaubnis gehört mit in
                  // diese Bedingung: `postAppNotification` schluckt eine fehlende
                  // Erlaubnis lautlos, und ohne die Prüfung hier würde der Merker
                  // verbraucht, ohne dass je etwas zu sehen war.
                  const canShow =
                    succD.show && typeof Notification !== 'undefined' && Notification.permission === 'granted';
                  const consumeNotice = () => {
                    noticeRaw[noticeKey] = new Date().toISOString();
                    writeLocal(SUCCESSION_NOTICE_KEY, JSON.stringify(noticeRaw));
                  };
                  if (identity.deviceId === newFounderId) {
                    if (canShow) {
                      postAppNotification(mergedSpace.name || 'Aregoland', {
                        body: i18n.t('spaceInbox.successionYou', { name: mergedSpace.name }),
                        tag: `space-succession-${msg.space_id}`,
                        silent: !succD.sound,
                      }, targetForSpace(msg.space_id));
                      consumeNotice();
                    }
                  } else if (identity.deviceId === oldFounderId) {
                    if (canShow) {
                      postAppNotification(mergedSpace.name || 'Aregoland', {
                        body: i18n.t('spaceInbox.successionOther', { name: newFounderName }),
                        tag: `space-succession-${msg.space_id}`,
                        silent: !succD.sound,
                      }, targetForSpace(msg.space_id));
                      consumeNotice();
                    }
                  }
                }
              }
            } catch { /* ignore */ }

            // 1171b: new reports aimed at my role → notice (all my roles, 2961at).
            try { announceNewReports(mergedSpace, reportMerge2961.added); } catch { /* ignore */ }

            // Aufgabe 213b (Zusatz): Neue Event-Posts, die per Voll-Sync
            // ankommen, lösen jetzt auch auf dem Empfänger-Gerät eine
            // Browser-Notification aus — vorher feuerte sie nur auf dem
            // erstellenden Gerät, fremde Mitglieder wurden nie benachrichtigt.
            // Nur wenn der Raum schon bekannt war (idx >= 0), sonst würde ein
            // frischer Beitritt für jeden Bestands-Termin spammen. Eigene Posts,
            // vergangene Termine und für die eigene Rolle unsichtbare Posts
            // werden übersprungen.
            try {
              if (idx >= 0 && Array.isArray((msg as any).posts) && identity?.deviceId) {
                const oldPostIds = new Set<string>((existing[idx]?.posts ?? []).map((p: any) => p.id));
                const myRole = (mergedSpace.members ?? []).find((m: any) => m.deviceId === identity.deviceId)?.role;
                const todayIso = new Date().toISOString().slice(0, 10);
                const newEventPosts = ((msg as any).posts as any[]).filter(p =>
                  p.badge === 'event'
                  && !oldPostIds.has(p.id)
                  && p.authorId !== identity.deviceId
                  && (!p.eventDate || p.eventDate >= todayIso)
                  && canSeeContent(myRole, p)
                  // 4699x: a stub or a hidden house appointment not mine was not kept — no notice.
                  && p.hide !== true
                  && (mergedSpace.posts ?? []).some((q: any) => q.id === p.id));
                // 873i: News/Termin-Post ist „important" — kommt im Modus „Nur
                // Erwähnungen" durch, nicht bei „Stumm"/aus.
                const postD = spaceDecision(mergedSpace.id);
                if (newEventPosts.length > 0 && postD.show) {
                  const title = mergedSpace.name || 'Aregoland';
                  for (const p of newEventPosts) {
                    postAppNotification(title, { body: i18n.t('spaceInbox.eventNew', { title: p.title }), tag: `aregoland-event-${p.id}`, silent: !postD.sound }, targetForSpace(mergedSpace.id));
                  }
                }
              }
            } catch { /* ignore */ }

            // 187l: Rollen-/Sichtbarkeits-Änderung — die BETROFFENE Person (= ich,
            // der Empfänger dieses Sync) sofort benachrichtigen. Vorher bekam nur
            // der Einstellende einen Hinweis; die freigeschaltete/zugewiesene Person
            // erfuhr nichts. Erkennung über den Vorher/Nachher-Vergleich (gleiches
            // Muster wie die Erbfolge-/Meldungs-/Termin-Hinweise oben), gekapselt in
            // computeAccessChangeNotices. Leeres Ergebnis beim Erst-Sync (kein alter
            // Stand). Sichtbarer In-App-Toast (nicht nur Ton → EAA: Hinweis bleibt
            // visuell auf jedem Screen) plus optionale Browser-Notification.
            try {
              if (identity?.deviceId) {
                const notices = computeAccessChangeNotices(existing[idx], mergedSpace, identity.deviceId);
                // 873i: Zugangs-/Rollen-Änderung betrifft mich direkt → „important".
                const accessD = spaceDecision(mergedSpace.id);
                if (notices.length > 0 && accessD.show) {
                  const spaceName = mergedSpace.name || 'Aregoland';
                  const head = accessNoticeHeadline(notices);
                  setToast({
                    text: `${spaceName}: ${head}`,
                    type: 'info',
                    onClick: () => {
                      setSpaceDeepLink({ spaceId: mergedSpace.id, tab: 'myRooms' });
                      setCurrentScreen('spaces');
                    },
                  });
                  postAppNotification(spaceName, { body: notices.join('\n'), tag: `space-access-${mergedSpace.id}`, silent: !accessD.sound }, targetForSpace(mergedSpace.id));
                }
              }
            } catch { /* ignore */ }

            // 5933: the roster as it stood here, for the probe line below.
            const before5933 = idx >= 0 ? existing[idx]?.members : undefined;
            const founderBefore5933 = idx >= 0 ? existing[idx]?.founderId : undefined;
            if (idx >= 0) {
              existing[idx] = mergedSpace;
            } else {
              existing.push(mergedSpace);
            }
            const stored2957 = writeLocal(SPACES_KEY, JSON.stringify(existing));
            notifySpacesChanged();
            if (stored2957) noteMembersDropped(msg.space_id, before5933, mergedSpace.members, founderBefore5933, sender2945, 'full');
            // 4009bc: a newer sync that lacks a post this device wrote — its
            // sender never got it; show it my state (as 2957dd), once a minute.
            if (stored2957 && sender2945 && sender2945 !== identity?.deviceId && ownMissing4009.length > 0
              && ownPostsShown4009().tryAcquire(`${msg.space_id}|${sender2945}`, Date.now())) {
              const to4009 = sender2945;
              void sendSpaceSyncTo(to4009, mergedSpace as any).finally(() => ownPostsShown4009().release());
            }
            // 2957: clear what this device holds for the deleted channels
            // (history, media, sender keys, markers) — as on the device that
            // deleted them. Only once the house without them is stored.
            if (stored2957) {
              for (const channelId of removedChannels2957) void purgeChannelData(channelId);
            }

            if (msg.appearance || msg.spaceImages) {
              // 681/194b: fremde Appearance vor dem Übernehmen prüfen und
              // überdimensionierte Bilder verwerfen (sonst könnte ein Mitglied
              // ein beliebig großes Base64-Bild in den Speicher der anderen
              // drücken) — wie bisher schon auf dem Meta-WS-Pfad; hier fehlte
              // die Prüfung.
              const cleanAppearance = sanitizeAppearance(msg.appearance) ?? {};
              // 814: Trägt der Sync eine Icon-Ref, reist das Bild NICHT inline —
              // der Inline-Teil hält dann nur Banner-Farbe/Emoji-Icon. Das lokal
              // (nach-)geladene Bild-Icon darf davon nicht verdrängt werden;
              // ensureSpaceImagesLoaded bringt es auf den Ref-Stand.
              if (!cleanAppearance.icon && loadSpaceImageRefs(msg.space_id).icon) {
                const localIcon = (JSON.parse(readLocal(APPEARANCE_KEY) ?? '{}')[msg.space_id] ?? {}).icon;
                if (localIcon?.type === 'image') cleanAppearance.icon = localIcon;
              }
              if (cleanAppearance.icon || cleanAppearance.banner || cleanAppearance.textColor || cleanAppearance.look) {
                const allApp = JSON.parse(readLocal(APPEARANCE_KEY) ?? '{}');
                allApp[msg.space_id] = cleanAppearance;
                writeLocal(APPEARANCE_KEY, JSON.stringify(allApp));
              }
            }
            // Store a bounded meta (see `boundedVersionMeta`): the counter
            // moves by at most one step for an ordinary member and by a fixed
            // bound for founder/admin/own devices, with the role taken from
            // the local roster — a forged huge version can no longer lock out
            // every later sync.
            if (versionIn2945 && !holdVersion2957) {
              SpaceVersionStore.set(msg.space_id, boundedVersionMeta(
                SpaceVersionStore.get(msg.space_id),
                versionIn2945,
                { deviceId: sender2945, role: auth2945.role, privileged: auth2945.founder || auth2945.admin || auth2945.self },
              ));
            }
            // 5937 (6:P27): the sender's winning state carried an older value
            // of a field this device edited later (the founder's description,
            // edited offline). Kept here by its stamp — but the sender and the
            // others never saw the edit, and this device just took their
            // version, so nobody would ask for it. Count one own change (after
            // the version is stored) and show the state to every member, like
            // a local edit; their sync takes the field by its newer stamp. At
            // most once per house in 20 s; a lost showing comes again with the
            // sender's next (still older) sync.
            if (stored2957 && pick5937.ownNewer && identity?.deviceId
              && Date.now() - (ownFieldsShown5937.get(msg.space_id) ?? 0) >= OWN_FIELDS_SHOW_GAP_MS) {
              ownFieldsShown5937.set(msg.space_id, Date.now());
              const me5937 = identity.deviceId;
              const mine5937 = mergedMembers.find(m => memberHasDevice(m, me5937));
              SpaceVersionStore.increment(msg.space_id, me5937, (mine5937 as { role?: string } | undefined)?.role ?? 'guest');
              logDiag('sync', 'house own field kept', `space=${shortId(msg.space_id)} from=${shortId(sender2945)}`);
              for (const m of mergedMembers) {
                if (m.deviceId && !memberHasDevice(m, me5937)) void sendSpaceSyncTo(m.deviceId, mergedSpace as any);
              }
            }
            // 3004b: this device holds list entries now that it has shown to
            // nobody. With the list right, show them once (after the version
            // is stored) — else its own later deletion of such an entry counts
            // as "never known" everywhere and is ignored for good
            // (`listGained` in `space-list-known-by.ts`). Ends by itself: a
            // device that gains nothing sends nothing.
            if (stored2957 && identity?.deviceId && listGained(
              listIdsOf(local2945?.channels, local2945?.rooms ?? local2945?.subrooms),
              listIdsOf(mergedSpace.channels, mergedSpace.rooms),
            )) {
              const mine3004b = spaceSyncSenderAuthority({
                members: mergedMembers,
                customRoles: (mergedSpace as any).customRoles,
                founderId: founderIdToStore863,
                senderDeviceId: identity.deviceId,
                // judged as the others judge me: by role, not as "own device"
                myDeviceId: undefined,
              });
              if (spaceSyncSenderMay(mine3004b, 'channels') || spaceSyncSenderMay(mine3004b, 'rooms')) {
                // 4012an: on the ladder, not once (`showGainedList`).
                showGainedList(msg.space_id, identity.deviceId, gainedIdsOf(
                  listIdsOf(local2945?.channels, local2945?.rooms ?? local2945?.subrooms),
                  listIdsOf(mergedSpace.channels, mergedSpace.rooms),
                ));
              }
            }
            // 4007ap (6:P27): the sender's NEWER state lacks chats or rooms this
            // device holds and the sender may see — made here while it was away.
            // The union kept them here, but nothing told the sender: its
            // version is the newer one, and this device took it over, so its
            // own later syncs only tie. Show them to the sender once (its
            // not-newer path takes what it never held, 2957cx, and it shows
            // them on, 3004b). Only with the list right, only to the sender,
            // only for entries it may see — ends once its sync carries them.
            if (stored2957 && identity?.deviceId && sender2945 && sender2945 !== identity.deviceId) {
              const visibleToSender = listIdsOf(
                filterChannelsForRecipient((mergedSpace as any).channels ?? [], sender2945, mergedMembers),
                filterRoomsForRecipient((mergedSpace as any).rooms ?? [], sender2945, mergedMembers, founderIdToStore863),
              );
              const shownBySender = listIdsOf((msg.channels as any[]) ?? [], ((msg.rooms ?? (msg as any).subrooms) as any[]) ?? []);
              if (listGained(shownBySender, visibleToSender)) {
                const mineP27 = spaceSyncSenderAuthority({
                  members: mergedMembers,
                  customRoles: (mergedSpace as any).customRoles,
                  founderId: founderIdToStore863,
                  senderDeviceId: identity.deviceId,
                  myDeviceId: undefined,
                });
                if (spaceSyncSenderMay(mineP27, 'channels') || spaceSyncSenderMay(mineP27, 'rooms')) {
                  // 4012ad: not once — again on a short ladder until the
                  // sender's own sync shows the entries (`space-list-show.ts`);
                  // one lost POST left the founder without the chat for good.
                  showListToSender(msg.space_id, sender2945, identity.deviceId);
                }
              }
            }
            // 814: Fehlende/veränderte Bild-Stände aus dem Objekt-Speicher
            // nachladen (einmal pro Stand; still bei „keine Brücke online" —
            // der nächste Sync oder Haus-Listen-Mount versucht erneut).
            if (identity?.deviceId) {
              void ensureSpaceImagesLoaded(msg.space_id, identity.deviceId);
            }
           } catch (err) {
            // Not silent any more: a throw here means this house state was
            // NOT applied (corrupt store, quota, bad payload). The chain goes
            // on with the next sync; the line makes the loss visible.
            console.warn('[2945] space_sync apply failed', msg.space_id, err);
           }
          });
          return;
        }

        // Sym-Pairing-Handshake (Aufgabe 1146a): A hat B's QR/Kurzcode
        // eingelesen → B speichert A direkt als mutual-Kontakt, ohne zweiten
        // Scan. Der eingelesene Code ist die wechselseitige Einwilligung.
        if (msg.type === 'sym_pairing' && typeof msg.payload === 'string') {
          inboxWork(takePairing(msg));
          return;
        }

        // 343a: Eingehende Kontakt-Anfrage. Anders als sym_pairing wird hier
        // NICHT automatisch verbunden — die Anfrage erscheint in der Menschen-
        // Liste als „Kontakt-Anfrage"; der Empfänger entscheidet Ja/Nein/Block.
        if (msg.type === 'contact_request' && typeof msg.payload === 'string') {
          const p = decodePayload(msg.payload);
          if (!p || p.exp < Date.now()) return;
          if (isBlocked(p.deviceId)) return;

          // 366x: Absender-Name im für mich verschlüsselten `sealed`-Blob (Server
          // sah nur Ciphertext). Entschlüsseln; Klartext-Payload als Rückfall
          // (Alt-Client / Ziel nicht im Verzeichnis → Sender konnte nicht sealen).
          const reqSealedRaw = (msg as { sealed?: unknown }).sealed;
          const reqSealed = typeof reqSealedRaw === 'string' ? reqSealedRaw : null;
          inboxWork((async () => {
            // 454r: ID↔Schlüssel-Bindung nachrechnen, bevor die Anfrage gezeigt
            // ODER (bei gelocktem Kind) an die Verwalter weitergereicht wird —
            // ein fremder Schlüssel unter echter ID wird so verworfen.
            if (!(await isKeySelfCertifying(p.deviceId, p.publicKeyJwk))) {
              console.warn('[454r] contact_request: Anfrage-Schlüssel passt nicht zur Arego-ID — verworfen');
              return;
            }
            let displayName = p.displayName;
            let alId = normalizeAlId(p.al_id) ?? undefined;
            const openingKey = getOpeningKey(identity);
            if (reqSealed && openingKey) {
              try {
                const json = await decryptStringFromSender(
                  openingKey, identity.deviceId, reqSealed,
                );
                const parsed = JSON.parse(json) as { displayName?: unknown; al_id?: unknown; seal_cert?: unknown };
                if (typeof parsed.displayName === 'string' && parsed.displayName) displayName = parsed.displayName;
                alId = normalizeAlId(parsed.al_id) ?? alId;
                if (parsed.seal_cert) p.sealCert = parsed.seal_cert as SealCert;
              } catch { /* Klartext-Fallback */ }
            }

            const house = (msg as { space_id?: unknown }).space_id;
            await showContactRequest(p, displayName, alId, typeof house === 'string' && house ? house : null);
          })());
          return;
        }

        // 343b: Eingehende Kontakt-Empfehlung („Teilen", Weg A). Ein Kontakt von
        // dir (X) tippt dir eine andere Person (A) an. KEINE automatische
        // Verbindung — die Empfehlung erscheint in der Menschen-Liste; du kannst
        // daraus selbst eine Anfrage an A starten.
        if (msg.type === 'contact_share' && typeof msg.payload === 'string') {
          const from = decodePayload(msg.payload);
          if (!from || from.exp < Date.now()) return;
          // Empfehlung von einem blockierten Absender ignorieren.
          if (isBlocked(from.deviceId)) return;
          // FSK-Hardlock (4.9): Auf einem gelockten Kind-Konto werden Empfehlungen
          // nicht angezeigt — Kontakte gewinnt ein Kind nur über die Verwalter-
          // Freigabe. Still verwerfen (kein Bridge-Weiterreichen wie bei Anfragen).
          if (isChildLocked()) return;
          // 1301e: Eine Empfehlung kommt von einem KONTAKT — so ist der Zweig
          // beschrieben („Ein Kontakt von dir (X) tippt dir eine andere Person
          // (A) an", 343b), nur geprüft wurde es nie. Ohne diese Zeile konnte
          // jeder, der die Geräte-Kennung kannte, eine Karte mit frei gewähltem
          // Namen in die Menschen-Liste legen — und der Mensch sieht dort etwas,
          // das aussieht, als käme es von jemandem, den er kennt.
          //
          // Gefragt wird die eigene Kontaktliste, nicht der Rahmen. Wer nicht
          // drinsteht, kann auch nichts empfehlen; still verworfen (**S10**).
          //
          // Gefragt wird die MITGLIEDSCHAFT in der eigenen Kontaktliste, nicht der
          // Status: `getContactStatus` gibt `null` für jeden zurück, für den nie
          // ausdrücklich ein Status geschrieben wurde — ein ganz normaler Kontakt
          // also. Ein `=== 'mutual'` hätte damit echte Empfehlungen verworfen, und
          // ein Riegel, der die eigene App abriegelt, ist schlimmer als das Loch.
          // Ein ausdrücklich ENTFERNTER Kontakt zählt nicht mehr mit.
          const teilerBekannt = loadContacts().some((c) => c.deviceId === from.deviceId)
            && getContactStatus(from.deviceId) !== 'removed';
          if (!teilerBekannt) {
            console.warn('[1301e] contact_share von Nicht-Kontakt verworfen');
            return;
          }

          // 366d/M: Namen + empfohlene Karte stecken im für mich verschlüsselten
          // `sealed`-Blob (Server sah nur Ciphertext). Entschlüsseln; fällt auf
          // den alten Klartext-Weg (`recommended` + payload.displayName) zurück,
          // wenn kein Blob da ist (Alt-Client) oder mein Private-Key fehlt.
          const sealedRaw = (msg as { sealed?: unknown }).sealed;
          const sealed = typeof sealedRaw === 'string' ? sealedRaw : null;
          inboxWork((async () => {
            let fromDisplayName = from.displayName;
            let recId: string | null = null;
            let recName: string | null = null;
            // 1377f: der Schlüssel der empfohlenen Person reist mit (s. unten).
            let recKey: unknown = null;
            let recAlId: string | null = null;
            // 6473n: the recommended person's seal cert, as the recommender keeps it.
            let recSealCert: unknown = null;

            const openingKey = getOpeningKey(identity);
            if (sealed && openingKey) {
              try {
                const json = await decryptStringFromSender(
                  openingKey, identity.deviceId, sealed,
                );
                const parsed = JSON.parse(json) as {
                  fromDisplayName?: unknown; recId?: unknown; recName?: unknown; recKey?: unknown; recAlId?: unknown; recSealCert?: unknown;
                };
                if (typeof parsed.fromDisplayName === 'string' && parsed.fromDisplayName) {
                  fromDisplayName = parsed.fromDisplayName;
                }
                recId = typeof parsed.recId === 'string' ? parsed.recId : null;
                recName = typeof parsed.recName === 'string' ? parsed.recName : null;
                recKey = parsed.recKey ?? null;
                recSealCert = parsed.recSealCert ?? null;
                // Display only — kept when it looks like an AL-ID, else dropped.
                recAlId = typeof parsed.recAlId === 'string' && /^AL-[A-Za-z0-9-]{1,40}$/.test(parsed.recAlId.trim())
                  ? parsed.recAlId.trim() : null;
              } catch {
                return; // Blob unlesbar → Empfehlung verwerfen (kein Klartext-Fallback bei sealed).
              }
            } else {
              const rec = (msg as { recommended?: { deviceId?: unknown; displayName?: unknown; publicKeyJwk?: unknown } }).recommended;
              recId = rec && typeof rec.deviceId === 'string' ? rec.deviceId : null;
              recName = rec && typeof rec.displayName === 'string' ? rec.displayName : null;
              recKey = rec ? rec.publicKeyJwk ?? null : null;
            }
            if (!recId || !recName) return;

            // Empfohlene Person blockiert, man selbst, oder schon verbunden → ignorieren.
            if (isBlocked(recId)) return;
            if (identity?.deviceId && recId === identity.deviceId) return;
            if (getContactStatus(recId) === 'mutual') return;

            // 1377f: Den Schlüssel nur übernehmen, wenn er zur Kennung passt —
            // er kommt von einem Kontakt, gerechnet wird trotzdem nach (454r):
            // ein falscher Schlüssel hieße, die Anfrage für jemand anderen zu
            // versiegeln.
            const recKeyOk = recKey && typeof recKey === 'object'
              && await isKeySelfCertifying(recId, recKey as JsonWebKey);
            // 6473n: the seal cert learned only when the core verifies it against
            // that key — then my request to the person is sealed to its seal key,
            // which a native app (hardware identity key) can open.
            if (recKeyOk && recSealCert) {
              try { await learnSealCert(recId, recKey as JsonWebKey, recSealCert); } catch { /* not learned: sealed to the identity key as before */ }
            }
            addContactShare({
              recommendedDeviceId: recId,
              recommendedDisplayName: wireName(recName),
              fromDeviceId: from.deviceId,
              fromDisplayName: wireName(fromDisplayName),
              receivedAt: Date.now(),
              ...(recKeyOk ? { recommendedPublicKeyJwk: recKey as JsonWebKey } : {}),
              ...(recAlId ? { recommendedAlId: recAlId } : {}),
            });
            setContactsVersion((v) => v + 1);
            setChatListVersion((v) => v + 1);

            // 6958: neither name may stand empty — the labels the dialog uses.
            const shareText = i18n.t('contactShare.incomingToast', {
              from: resolvePeerLabel(from.deviceId, fromDisplayName),
              name: resolveContactRequestName({ deviceId: recId, displayName: recName, alId: recAlId }),
            });
            setToast({ text: shareText, type: 'info' });
            if (readNotifSettings().push) {
              postAppNotification(i18n.t('contactShare.notificationTitle'), {
                body: shareText,
                icon: '/favicon.ico',
                tag: `aregoland-contact-share-${recId}`,
              }, { screen: 'contacts' });
            }
          })());
          return;
        }

        if (msg.type !== 'contact_reverse' || typeof msg.payload !== 'string') return;
        console.log('[App] contact_reverse empfangen via Inbox-WS');
        const p = decodePayload(msg.payload);
        if (!p || p.exp < Date.now()) { console.warn('[App] contact_reverse ungültig oder abgelaufen'); return; }

        // FSK-Hardlock (4.9 / 297): contact_reverse an ein Kind-Konto wird
        // grundsätzlich verworfen. Ein gelocktes Kind gewinnt Kontakte sonst nur
        // über den signaturgeprüften Verwalter-Freigabe-Pfad (child_contact_approved)
        // bzw. den Familien-Sync beim auth_ok — nie über eine vom offenen
        // Inbox-WS-Relay eingespielte Peer-Nachricht.
        //
        // Ausnahme (417d): die EIGENE Verwalter-Verknüpfung. Direkt nach dem
        // Verknüpfen fehlt dem Kind der Identitäts-Schlüssel des Verwalters — der
        // Server liefert seit 374 keinen mehr, und der Presence-Lernweg greift erst,
        // wenn der Verwalter zufällig beobachtet-online ist. Ohne den Schlüssel
        // erscheint der Verwalter nicht in der Kontaktliste (family_contacts beim
        // auth_ok legt ohne Schlüssel keinen Kontakt an) und kann auch keine
        // sichere Verwalter-Aktion senden (FSK erhöhen → „kein Schlüssel"). Der
        // Verwalter schickt seinen self-zertifizierenden Schlüssel hier per
        // family-contact_reverse mit. Wir nehmen ihn NUR an, wenn (a) das
        // family-Flag gesetzt ist, (b) der Absender ein eingetragener Verwalter
        // dieses Kindes ist und (c) sein Schlüssel sich self-zertifiziert
        // (learnIdentityKeyFromPresence prüft den Fingerabdruck gegen die
        // Geräte-ID und legt den Schlüssel zugleich ab). Damit kann kein Fremder
        // über den offenen Relay einen Schlüssel unterschieben. Der Verwalter wird
        // als genehmigt markiert, damit der Hardlock-Filter ihn anzeigt.
        if (isChildLocked()) {
          if (!msg.family || !getVerwalter().includes(p.deviceId)) {
            console.warn('[297] contact_reverse an Kind-Konto verworfen'); return;
          }
          if (isNonceUsed(p.n) || isBlocked(p.deviceId)) return;
          const reverse = p;
          // 3328: once per person, asked before the awaits (contact-added-notice.ts).
          const noticeDue = claimContactAddedNotice(reverse.deviceId);
          void (async () => {
            const learned = await learnIdentityKeyFromPresence(reverse.deviceId, reverse.publicKeyJwk, reverse.displayName);
            if (!learned) { console.warn('[297] Verwalter-contact_reverse nicht self-zertifiziert — verworfen'); return; }
            markNonceUsed(reverse.n);
            markVerwalterApproved(reverse.deviceId);
            // 417n: Verwalter ohne gesetzten Namen trägt seine Geräte-ID als
            // displayName — als Anzeige-Name die AL-ID statt der rohen Hex-ID nehmen.
            const reverseName = shareDisplayName(reverse);
            const existingReverse = loadContacts().find((c) => c.deviceId === reverse.deviceId);
            if (!existingReverse) {
              saveContact({
                deviceId: reverse.deviceId,
                displayName: reverseName,
                publicKeyJwk: reverse.publicKeyJwk,
                addedAt: new Date().toISOString(),
                ...(reverse.al_id ? { alId: reverse.al_id } : {}),
                // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
                // 1559: nur den BEWIESENEN — siehe `provenAccountAnchor`.
                ...(await provenAccountAnchor(reverse)),
              });
            } else if ((!existingReverse.displayName?.trim() || existingReverse.displayName === reverse.deviceId) && reverseName !== reverse.deviceId) {
              // 417n: Bestands-Verwalter mit roher Geräte-ID als Name nachbessern.
              updateContactDisplayName(reverse.deviceId, reverseName);
            }
            updateContactStatus(reverse.deviceId, 'mutual');
            // 454k: geprüfte Signal-Linie zum Verwalter aus dem Bundle des
            // family-contact_reverse lernen (rein lokal, self-zertifizierend).
            void learnPairedSignalBundle(reverse);
            if (identity) {
              const rid = deriveRoomId(identity.deviceId, reverse.deviceId);
              if (!loadPersistedChats().some((c) => c.id === reverse.deviceId)) {
                savePersistedChat({
                  id: reverse.deviceId, name: reverseName, avatarUrl: '',
                  isGroup: false, lastMessage: '', roomId: rid,
                  time: clockStamp(),
                  sortKey: Date.now(), unreadCount: 0,
                });
              }
              manager.ensureFreshConnection(rid);
            }
            setContactsVersion((v) => v + 1);
            setChatListVersion((v) => v + 1);
            // Support #64: Nur beim ERSTMALIGEN Anlegen toasten. Der Verwalter
            // sendet family-contact_reverse bei jedem Sync/Reconnect neu (mit
            // frischer Nonce, also nicht vom Nonce-Schutz oben gefiltert) — ohne
            // dieses Gate bekam das Kind bei jedem Durchlauf erneut „… wurde als
            // Familienkontakt hinzugefügt" und damit eine Toast-Flut für längst
            // bekannte Kontakte. 3328: the claim taken before the awaits also
            // keeps resends that overlap the first one silent.
            if (noticeDue) showContactAddedNotice(reverse.deviceId, reverseName, setToast);
          })();
          return;
        }

        // 1859: Only the family handover exists. The server builds this frame
        // solely for a pair it knows as guardian and child, and the gate let
        // only an attested one in. The form without `family` has no sender any
        // more — it was the stranger's way to become a contact.
        if (!msg.family) { console.warn('[1859] contact_reverse ohne Familie verworfen'); return; }
        if (isNonceUsed(p.n)) return;
        if (isBlocked(p.deviceId)) return;
        // 3328: once per person, asked before the awaits (contact-added-notice.ts).
        const noticeDue = claimContactAddedNotice(p.deviceId);
        // 454r: ID↔Schlüssel-Bindung (async) prüfen, BEVOR der Kontakt aus dem
        // contact_reverse gespeichert wird — ein manipulierter Relay könnte sonst
        // unter echter ID einen fremden Schlüssel ausliefern. Der (synchrone) Rest
        // läuft gated in der IIFE; der innere try/catch spiegelt das „ignorieren"
        // des Handlers, damit ein Fehler im gated Teil keine offene Rejection wird.
        void (async () => {
        if (!(await isKeySelfCertifying(p.deviceId, p.publicKeyJwk))) {
          console.warn('[454r] contact_reverse: Kontakt-Schlüssel passt nicht zur Arego-ID — verworfen');
          return;
        }
        try {
        markNonceUsed(p.n);

        const rid = identity ? deriveRoomId(identity.deviceId, p.deviceId) : null;
        // 417n: rohe Geräte-ID als „Name" → AL-ID statt langer Hex-ID anzeigen.
        // 448bd: saveContact ist Last-Write-Wins über addedAt — jeder
        // contact_reverse trägt „jetzt" und gewinnt damit IMMER, und der volle
        // Record-Ersatz verlöre auch eine bereits bekannte AL-ID. Ein eintreffender
        // Payload OHNE echten Namen (z.B. Verwalter/Kind ohne gesetzten Namen, der
        // seine Geräte-ID als displayName trägt) darf einen schon gesetzten echten
        // Namen NICHT überschreiben (Aras: „eine weile vorher war der Name dran,
        // dann wurde er zur Geräte-ID"). Bekannte AL-ID erhalten.
        const existingReverseContact = loadContacts().find((c) => c.deviceId === p.deviceId);
        const mergedAlId = p.al_id?.trim() || existingReverseContact?.alId;
        const incomingName = shareDisplayName(p);
        const existingRealName =
          existingReverseContact?.displayName?.trim() &&
          existingReverseContact.displayName !== p.deviceId
            ? existingReverseContact.displayName
            : '';
        const pName =
          incomingName !== p.deviceId
            ? incomingName
            : existingRealName || mergedAlId || p.deviceId;

        saveContact({
          deviceId: p.deviceId,
          displayName: pName,
          publicKeyJwk: p.publicKeyJwk,
          addedAt: new Date().toISOString(),
          ...(mergedAlId ? { alId: mergedAlId } : {}),
          // 635 (Schicht 2): an den Konto-Schlüssel binden (TOFU, stabiler Anker).
          // 1559: nur den BEWIESENEN — siehe `provenAccountAnchor`.
          ...(await provenAccountAnchor(p)),
        });
        // 454k: geprüfte Signal-Linie aus dem contact_reverse-Bundle lernen
        // (rein lokal, self-zertifizierend) — gilt für Familien-Sync wie für den
        // Wieder-Verbinden-Pfad, damit der erste Chat/Anruf über Signal läuft.
        void learnPairedSignalBundle(p);

        // 1859: only the family handover reaches this point (see above).
        updateContactStatus(p.deviceId, 'mutual');
        // 2958ij: the guardian's side of a fresh link — the child's name stands
        // in its contact entry only from now on; the child list was fetched
        // right after „Bestätigen" and still carries the AL-ID.
        reapplyChildOwnNamesToCache();

        if (rid) {
          const existing = loadPersistedChats().find((c) => c.id === p.deviceId);
          if (!existing) {
            savePersistedChat({
              id: p.deviceId, name: pName, avatarUrl: '',
              isGroup: false, lastMessage: '', roomId: rid,
              time: clockStamp(),
              sortKey: Date.now(), unreadCount: 0,
            });
          }
          manager.ensureFreshConnection(rid);
        }

        setContactsVersion((v) => v + 1);
        setChatListVersion((v) => v + 1);

        if (noticeDue) showContactAddedNotice(p.deviceId, pName, setToast);
        } catch { /* 454r: wie der Handler — Fehler im gated Rest ignorieren */ }
        })();
      } catch { /* ignorieren */ }
    };
    const mailed = { show: showMailedRequest, pair: (a: MailedAnswer) => takePairing(a, true) };
    return { handleMessage, pullJoinResponses, mailed };
    };
    const pageInbox = makeIdentityInbox(identity, null);
    const handleMessage = pageInbox.handleMessage;
    const pullJoinResponses = pageInbox.pullJoinResponses;

    // 3505: a house state from another own device (device sync or Nest) runs
    // the same receive path as a house sync from that sibling — admission,
    // founder anchor and proofs are checked there (`own-house-mirror.ts`).
    const ownHouseApplier = (inbox: { handleMessage: typeof handleMessage }): OwnHouseApplier =>
      (payload, spaceId, senderDeviceId) => inbox.handleMessage(
        currentWs as WebSocket,
        { data: JSON.stringify({ ...payload, type: 'space_sync', space_id: spaceId }) } as MessageEvent,
        { senderDeviceId },
      );
    // 5643a: a house sync over a house's node line runs the same inbox branch
    // as the server's copy, marked so the duplicate of the other way is dropped.
    const houseLineSync = (inbox: { handleMessage: typeof handleMessage }) =>
      (text: string) => inbox.handleMessage(currentWs as WebSocket, markFromHouseLine({ data: text } as MessageEvent));
    // 5645a: the node's own frames (Wünsche, Olm, page reports) over its house line.
    wireHouseNodeLine();
    const ownHouseAppliers: Array<() => void> = [
      registerOwnHouseApplier(identity.deviceId, ownHouseApplier(pageInbox)),
      registerHouseSyncReceiver(identity.deviceId, houseLineSync(pageInbox)),
      registerMailedRequests(identity, pageInbox.mailed),
    ];

    // 3301 (H3): the further identities of this device, each with its own
    // instance, registered for its tagged frames. A proven identity pulls its
    // waiting join answers like the line does after its own login.
    const identityInboxes = new Map<string, () => void>();
    const registerFurtherIdentities = () => {
      if (unmounted) return;
      const active = activeSignalIdentityId();
      const wanted = new Set(listIdentityKeyIds().filter((id) => id !== active));
      for (const [id, unregister] of identityInboxes) {
        if (!wanted.has(id)) { unregister(); identityInboxes.delete(id); }
      }
      for (const id of wanted) {
        if (identityInboxes.has(id)) continue;
        const keys = readIdentityKeys(id);
        const me = keys ? ownIdentityForDevice(keys.deviceId) : null;
        if (!me) continue;
        const inbox = makeIdentityInbox(me, id);
        const unregisterInbox = registerIdentityInbox(
          id,
          (frame, ctx) => inbox.handleMessage(ctx.ws, { data: JSON.stringify(frame) } as MessageEvent, ctx.auth),
          () => inbox.pullJoinResponses(),
        );
        const unregisterOwnHouse = registerOwnHouseApplier(me.deviceId, ownHouseApplier(inbox));
        const unregisterHouseSync = registerHouseSyncReceiver(me.deviceId, houseLineSync(inbox));
        const unregisterMailed = registerMailedRequests(me, inbox.mailed);
        identityInboxes.set(id, () => { unregisterInbox(); unregisterOwnHouse(); unregisterHouseSync(); unregisterMailed(); });
      }
    };
    registerFurtherIdentities();
    window.addEventListener(IDENTITIES_CHANGED_EVENT, registerFurtherIdentities);
    // 2702fo: an identity made or bound after the line's login (a new Haus
    // profile from the join dialog) is proven on the open line at once — before,
    // it had no token and no routing until the next login.
    const proveNewIdentities = () => { void proveMissingIdentitiesOnLine().catch(() => 0); };
    window.addEventListener(IDENTITIES_CHANGED_EVENT, proveNewIdentities);

    const scheduleReconnect = () => {
      if (unmounted) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
      reconnectAttempt++;
      reconnectTimer = setTimeout(() => connect('backoff'), delay);
    };

    const stopBeat = () => {
      if (beatTimer !== null) { clearInterval(beatTimer); beatTimer = null; }
      if (pongTimer !== null) { clearTimeout(pongTimer); pongTimer = null; }
      pongPending = false;
    };
    // 5346: no answer to the ping in time → the line is dead though it looks
    // open. Said in the `sync` probe, then a fresh line without backoff.
    const killDeadLine = (ws: WebSocket, why: string) => {
      if (unmounted || currentWs !== ws) return;
      logDiag('sync', 'inbox line dead, reconnect', why);
      reconnectAttempt = 0;
      connect('watchdog');
    };
    const startBeat = (ws: WebSocket) => {
      stopBeat();
      beatTimer = setInterval(() => {
        if (unmounted || currentWs !== ws) { stopBeat(); return; }
        // 7184: the house's lines ping in this same moment — one radio wake-up for all.
        lineBeat();
        // 6674: WebKit (iPhone) left the line CLOSED without its close event —
        // nothing planned a reconnect and the beat skipped it as „not open":
        // elternteil's inbox line stood shut for 15 h (20.–21.12), every live
        // house frame to it lost. A closed socket that is still ours is dead.
        if (ws.readyState === WebSocket.CLOSED) { killDeadLine(ws, 'closed without close event'); return; }
        if (ws.readyState !== WebSocket.OPEN || pongPending) return;
        pongPending = true;
        pongTimer = setTimeout(() => {
          pongTimer = null;
          if (pongPending) killDeadLine(ws, `no pong in ${INBOX_PONG_TIMEOUT_MS / 1000}s`);
        }, INBOX_PONG_TIMEOUT_MS);
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch { killDeadLine(ws, 'ping send failed'); }
      }, INBOX_PING_INTERVAL_MS);
    };
    const notePong = () => {
      pongPending = false;
      if (pongTimer !== null) { clearTimeout(pongTimer); pongTimer = null; }
    };

    // 6322: every path that replaces the line names itself in the `sync`
    // probe — a line replaced by another cause than the watchdog was silent,
    // and the watchdog's own line then looked missing.
    const connect = (why: string) => {
      if (unmounted) return;
      stopBeat();
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }

      // Aufgabe 310: Vor jedem neuen Connect die bestehende Verbindung sauber
      // schließen, damit nie zwei Inbox-Sockets parallel offen sind. Beim
      // Sichtbar-Werden kann currentWs noch im CONNECTING-Zustand hängen
      // (der OPEN-Guard in onVisibilityChange greift dann nicht) — ohne dieses
      // Abklemmen liefe der alte Socket weiter, joint die Inbox und stellt jede
      // Nachricht doppelt zu. Handler abklemmen, damit der Alt-Socket keinen
      // weiteren Reconnect plant.
      if (currentWs) {
        const stale = currentWs;
        currentWs = null;
        logDiag('sync', 'inbox line replaced', `why=${why} state=${stale.readyState}`);
        try {
          stale.onopen = null;
          stale.onmessage = null;
          stale.onerror = null;
          stale.onclose = null;
        } catch { /* ignore */ }
        try { stale.close(); } catch { /* ignore */ }
      }

      const ws = new WebSocket(signalingWsUrl());
      currentWs = ws;
      (window as any).__aregolandWs = ws;
      // 6674: the beat runs from the connect on — a socket that closes before
      // it opens without its close event is replaced too (onopen starts it anew).
      startBeat(ws);
      const frameHex = createFrameKey();
      frameKeys.set(ws, { hex: frameHex, key: importFrameKey(frameHex) });

      ws.onopen = () => {
        nativeDeviceLog('signal: line open');
        if (currentWs === ws) startBeat(ws);
        void handleOpen(ws).catch(() => {});
        // 5976: an open house asks for its state again — what was answered while this line was down is lost.
        if (currentWs === ws) { try { window.dispatchEvent(new Event(INBOX_LINE_OPEN_EVENT)); } catch { /* ignore */ } }
      };
      // 1859: A frame that ends in the server's attestation is checked before it
      // is handled — the check is asynchronous (WebCrypto). Frames behind it wait
      // in `inOrder`, so the order in which frames arrive stays the order in
      // which they are handled; with nothing to check, nothing waits.
      let inOrder: Promise<void> | null = null;
      ws.onmessage = (e) => {
        // 5346: any frame proves the line alive; the pong itself goes no further.
        if (currentWs === ws) notePong();
        if (typeof e.data === 'string' && e.data === '{"type":"pong"}') return;
        const attestedLooking = splitServerFrame(e.data) !== null;
        if (!attestedLooking && !inOrder) { handleMessage(ws, e); return; }
        const step = async () => {
          const serverFrame = attestedLooking && await isServerFrame(e.data, frameKeys.get(ws)?.key ?? null);
          // 7101: a contact frame is answered once it is dealt with (`inbox-taken.ts`).
          answerInboxTaken(ws, () => handleMessage(ws, e, serverFrame ? { serverFrame: true } : undefined));
        };
        const next: Promise<void> = (inOrder ?? Promise.resolve()).then(step).catch(() => {});
        inOrder = next;
        void next.then(() => { if (inOrder === next) inOrder = null; });
      };
      ws.onerror = () => {};
      ws.onclose = (ev) => {
        nativeDeviceLog(`signal: line closed code=${typeof ev?.code === 'number' ? ev.code : '?'}`);
        // Aufgabe 310: Reconnect nur planen, wenn der aktive Socket gekappt wird.
        // Ein verwaister Alt-Socket (currentWs zeigt bereits auf einen neueren)
        // darf beim Schließen KEINEN Reconnect planen — sonst kaskadieren die
        // Verbindungen und es entstehen doppelte Inbox-Sockets.
        if (currentWs === ws) {
          logDiag('sync', 'inbox line closed', `code=${typeof ev?.code === 'number' ? ev.code : '?'}`);
          stopBeat();
          currentWs = null;
          (window as any).__aregolandWs = null;
          scheduleReconnect();
        }
      };
    };

    planUnprovenRelogin = (ws, sentProof, needsTouch) => {
      if (unprovenReloginTimer !== null) return;
      const delay = unprovenReloginDelay({ proven: false, sentProof, needsTouch, attempt: unprovenRelogins });
      if (delay === null) return;
      unprovenRelogins++;
      unprovenReloginTimer = setTimeout(() => {
        unprovenReloginTimer = null;
        // Only the same line, and only while it still runs without a proof.
        if (unmounted || currentWs !== ws || !proofRetryDueOnForeground()) return;
        reconnectAttempt = 0;
        connect('unproven relogin');
      }, delay);
    };

    // Beim App-Foreground sofort prüfen — wartet nicht auf den nächsten
    // Backoff-Tick. Mobile-Browsers schließen die WS oft direkt beim Backgrounding;
    // der Tab kommt nach Sekunden bis Minuten wieder, aber Backoff wäre schon
    // hochgelaufen.
    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState !== 'visible') return;
      if (currentWs && currentWs.readyState === WebSocket.OPEN && !proofRetryDueOnForeground()) {
        // 2943 D8: back in the foreground on a live line — no auth_ok follows,
        // so the account truth (level, child state) is asked here, at most once
        // a minute. A reconnect below gets it through its auth_ok instead.
        void syncAccountFromServer(identity);
        return;
      }
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      // 3577: an open line that logged in without a proof (a push woke the
      // locked phone, nothing could sign) logs in again here, now that the
      // human holds the phone — the same occasion the shared line uses (3536e).
      reconnectAttempt = 0;
      connect('visible');
    };
    if (typeof document !== 'undefined') {
      listenEarly(document, 'visibilitychange', onVisibilityChange, 'use-inbox-listener');
    }

    // 5976: back on the net — a line that is not open comes up at once instead
    // of after its backoff (up to 60 s after minutes offline). Meanwhile every
    // live frame to this device was lost — the founder's answer to the house's
    // return ask too (6:P10: a deleted chat stayed listed until a reload).
    const onOnline = () => {
      if (unmounted) return;
      if (currentWs && (currentWs.readyState === WebSocket.OPEN || currentWs.readyState === WebSocket.CONNECTING)) return;
      if (reconnectTimer !== null) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      reconnectAttempt = 0;
      connect('online');
    };
    window.addEventListener('online', onOnline);

    // 448bv: Handy entsperrt (native ACTION_USER_PRESENT → 'aregolandnative:user-unlocked').
    // Anders als der Foreground (onVisibilityChange) bleibt die App dabei evtl. im
    // Hintergrund — visibilityState bleibt 'hidden', der Foreground-Reconnect greift
    // also nicht. Trotzdem die (im eingefrorenen Hintergrund oft tote, aber als 'offen'
    // erscheinende) WS frisch hochziehen: connect() schließt den alten Socket sauber
    // (310) und ein neues auth_ok zieht alle Kontakt-P2P-Verbindungen frisch
    // (ensureFreshConnection) — der Absender sieht den Empfänger wieder und sendet die
    // wartende Nachricht nach, die dann die generische Sperrbildschirm-Meldung mit
    // Name/Text nachfüllt (use-p2p-handlers onMessage). Greift nur, wenn die Hülle
    // weckt (es hängt eine ungelesene Nachrichten-Meldung) — also selten, kein Akku-Dauerlauf.
    const onUserUnlocked = () => {
      reconnectAttempt = 0;
      connect('unlocked');
    };
    listenEarly(window, 'aregolandnative:user-unlocked', onUserUnlocked, 'use-inbox-listener');

    // 1247: „Jetzt ausweisen" aus dem stehenden Hinweis (ProofMissingBanner).
    // Der zwischengespeicherte Nachweis wird verworfen — sonst liefe der neue
    // Anlauf in denselben alten (oder gar keinen) und der Touch käme nie —, dann
    // die Verbindung frisch aufgebaut. handleOpen signiert daraufhin neu und
    // fragt die Bestätigung erneut ab; gelingt sie, meldet das nächste `auth_ok`
    // `proven:true` und der Hinweis verschwindet von selbst. Bricht der Mensch
    // wieder ab, bleibt er stehen — das ist der wahre Zustand.
    const onReprove = () => {
      resetOwnershipProof();
      reconnectAttempt = 0;
      connect('reprove');
    };
    listenEarly(window, IDENTITY_REPROVE_EVENT, onReprove, 'use-inbox-listener');

    // 3359: the server refused this run's token on a token-only call (expired
    // after its 12 h, or revoked) while the line stayed open — no `auth_ok`
    // would come by itself. A fresh login brings a new one. At most once in
    // five minutes: a server that keeps refusing must not make the line spin.
    let lastTokenRelogin = 0;
    // 6729: the line names which — „token ended" is the planned 12 h renewal,
    // only „token refused" is the server saying no.
    const onTokenRefused = (ev: Event) => {
      if (Date.now() - lastTokenRelogin < TOKEN_RELOGIN_GAP_MS) return;
      lastTokenRelogin = Date.now();
      reconnectAttempt = 0;
      connect((ev as CustomEvent<unknown>).detail === 'ended' ? 'token ended' : 'token refused');
    };
    listenEarly(window, SESSION_TOKEN_REFUSED_EVENT, onTokenRefused, 'use-inbox-listener');

    // 371c: Wird ein neuer Kontakt-Sender-Outbox-Auftrag eingereiht (Ziel war
    // offline), muss der Server dieses Ziel ab sofort mit-beobachten — sonst
    // bliebe der Presence-Weckruf aus. Wir schicken die volle Watch-Liste
    // (Kontakte + Outbox-Ziele) als update_presence nach. Bei verstecktem
    // Online-Status verzichtet der Server bewusst aufs Beobachten (Gegenseitig-
    // keit) — dann greift beim nächsten App-Start der Drain (flushContactOutbox).
    const onOutboxChanged = () => {
      const ws = currentWs;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      // 469: immer „versteckt" — kein Online-Status mehr; watchIds bleiben für
      // das Schlüssel-Lernen (374) gesetzt. 1377f: die VOLLE Liste (Regel 5).
      ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: true, ...presenceWatchList() }));
    };
    listenEarly(window, CONTACT_OUTBOX_CHANGED, onOutboxChanged, 'use-inbox-listener');
    // 2802i: a house member to watch (house cloud open, cross-owner copy held)
    // — same full list, the house named as the reason.
    listenEarly(window, HOUSE_MEMBER_WATCH_CHANGED, onOutboxChanged, 'use-inbox-listener');
    // 4014t: a report to the guardians was queued — ask the same full list
    // again, so its answer (`noteGuardianPresence`) judges who is online now
    // and not as at the last sign-on.
    listenEarly(window, GUARDIAN_RELAY_QUEUED, onOutboxChanged, 'use-inbox-listener');

    // 1377f/7101: the target sits in the pair room with me → it is there; what
    // waits for it goes out again now (`onPairPeerPresent`).
    const onPairPeer = (e: Event) => {
      const roomId = (e as CustomEvent<{ roomId?: unknown }>).detail?.roomId;
      if (!identity || typeof roomId !== 'string') return;
      const teile = roomId.split(':');
      if (teile.length !== 2) return;
      const peer = teile[0] === identity.deviceId ? teile[1] : teile[1] === identity.deviceId ? teile[0] : null;
      if (peer) onPairPeerPresent(identity, peer);
    };
    listenEarly(window, PAIR_PEER_PRESENT_EVENT, onPairPeer, 'use-inbox-listener');

    // 1831: Der Server hat beim Beitritt gesagt, dass dieser Paar-Raum durch
    // eine Sperre getrennt ist — über ihn kommt nichts hinüber. Das Versuchen
    // endet hier sofort, für alles, was zu diesem Raum wartet (**S2**). Die
    // Sendungen bleiben liegen, samt Datei-Bytes, und stehen beim Absender als
    // „nicht zugestellt" (**P16**).
    const onPairRefused = (e: Event) => {
      const roomId = (e as CustomEvent<{ roomId?: unknown }>).detail?.roomId;
      if (typeof roomId !== 'string') return;
      void endTryingForRoom(roomId);
    };
    listenEarly(window, PAIR_REFUSED_EVENT, onPairRefused, 'use-inbox-listener');

    // 2943 (I MED 4): a file the receiver refused for good (no storage, too
    // large for its device, invalid). Trying ends for THIS file in THIS room
    // (**S2**); it stays with the sender as „nicht zugestellt" (**P16**), and
    // „erneut senden" starts it again. Before, nobody listened: the entry
    // tried on for seven days without a byte on the wire.
    const onFileRefused = (e: Event) => {
      const d = (e as CustomEvent<{ roomId?: unknown; msgId?: unknown }>).detail;
      if (typeof d?.roomId !== 'string' || typeof d?.msgId !== 'string') return;
      void endPendingFileTrying(d.roomId, d.msgId);
    };
    listenEarly(window, FILE_REFUSED_EVENT, onFileRefused, 'use-inbox-listener');

    // 1377f: Aufträge, die das Ziel in 30 Tagen nicht abgeschlossen hat, enden —
    // und das wird gesagt, nicht verschwiegen (P16, P14). Die Wortwahl sagt
    // nichts über die andere Person (angekommen? abgelehnt? — das bleibt ihre
    // Sache, P9), nur über den eigenen Auftrag.
    const onOutboxExpired = (e: Event) => {
      const ended = (e as CustomEvent<ContactOutboxItem[]>).detail;
      if (!Array.isArray(ended)) return;
      // 6682x: a person a guardian released to this child — the child asked nothing itself; the guardian reads it at the release.
      const items = ended.filter((i) => i.kind === 'contact-share' || !!i.fromIdentityId || releaseAnswerHere(i.targetDeviceId) === null);
      if (items.length === 0) return;
      if (items.length > 1) {
        setToast({ text: i18n.t('contactOutbox.expiredMany', { count: items.length }), type: 'info' });
        return;
      }
      const item = items[0];
      const name = item.targetDisplayName || i18n.t('contactOutbox.unnamed');
      const key = item.kind === 'sym-pairing' ? 'contactOutbox.expiredPairing'
        : item.kind === 'contact-share' ? 'contactOutbox.expiredShare'
          : 'contactOutbox.expiredRequest';
      setToast({ text: i18n.t(key, { name }), type: 'info' });
    };
    listenEarly(window, CONTACT_OUTBOX_EXPIRED, onOutboxExpired, 'use-inbox-listener');
    // 1377f: … und dasselbe für Aufträge, die die Obergrenze verdrängt hat.
    const onOutboxDropped = (e: Event) => {
      const items = (e as CustomEvent<ContactOutboxItem[]>).detail;
      if (!Array.isArray(items) || items.length === 0) return;
      setToast({ text: i18n.t('contactOutbox.droppedMany', { count: items.length }), type: 'info' });
    };
    listenEarly(window, CONTACT_OUTBOX_DROPPED, onOutboxDropped, 'use-inbox-listener');

    connect('start');

    return () => {
      unmounted = true;
      window.removeEventListener(IDENTITIES_CHANGED_EVENT, registerFurtherIdentities);
      window.removeEventListener(IDENTITIES_CHANGED_EVENT, proveNewIdentities);
      for (const unregister of identityInboxes.values()) unregister();
      identityInboxes.clear();
      for (const unregister of ownHouseAppliers) unregister();
      clearTimeout(sendingSweepTimer);
      stopPersonChatFold();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      window.removeEventListener('online', onOnline);
      window.removeEventListener('aregolandnative:user-unlocked', onUserUnlocked);
      window.removeEventListener(IDENTITY_REPROVE_EVENT, onReprove);
      window.removeEventListener(SESSION_TOKEN_REFUSED_EVENT, onTokenRefused);
      window.removeEventListener(CONTACT_OUTBOX_CHANGED, onOutboxChanged);
      window.removeEventListener(HOUSE_MEMBER_WATCH_CHANGED, onOutboxChanged);
      window.removeEventListener(GUARDIAN_RELAY_QUEUED, onOutboxChanged);
      window.removeEventListener(PAIR_PEER_PRESENT_EVENT, onPairPeer);
      window.removeEventListener(PAIR_REFUSED_EVENT, onPairRefused);
      window.removeEventListener(FILE_REFUSED_EVENT, onFileRefused);
      window.removeEventListener(CONTACT_OUTBOX_EXPIRED, onOutboxExpired);
      window.removeEventListener(CONTACT_OUTBOX_DROPPED, onOutboxDropped);
      // 1247: Der Hinweis gehört zur laufenden Verbindung dieses Kontos. Beim
      // Abmelden/Identitätswechsel stünde er sonst über dem nächsten Konto,
      // das noch gar nicht angemeldet ist.
      resetIdentityProofState();
      stopContactRequestResends();
      stopSpaceLeaveResends();
      stopSpaceReportResends();
      stopCrossOwnerResends();
      if (unprovenReloginTimer !== null) {
        clearTimeout(unprovenReloginTimer);
        unprovenReloginTimer = null;
      }
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      stopBeat();
      if (currentWs) {
        try { currentWs.onclose = null; } catch { /* ignore */ }
        try { currentWs.close(); } catch { /* ignore */ }
        currentWs = null;
      }
      (window as any).__aregolandWs = null;
    };
  }, [identity?.deviceId]);
}
