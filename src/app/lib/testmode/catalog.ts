/**
 * The scenarios themselves (3461e). One list for every device; what a device
 * runs of it decides `runnableScenarios` (scenarios.ts). A new function adds
 * its scenario here (plan 3461a point 6).
 *
 * 3642bl: what a scenario needs, its card sections and its steps are its row
 * in the core's table (`core/src/testmode/table.rs`, one table for every
 * platform's test app); here stands what it DOES on the web — its body, keyed
 * by the id (`scenarioOf`). A new scenario brings both;
 * tests/testmode-core.smoke.mjs holds that they name the same ids in the
 * same order.
 */

import { groupMemberShareAnswer } from '@/app/lib/share-consent';
import { NOTIF_TEXT_DEFAULTS, NOTIF_TEXT_TABLE, type NotifTextKey } from '@/app/lib/notif-text-table';
import { computeNotifTexts, mergeNotifTexts, notifTextMax } from '@/app/lib/notif-texts';
import { decryptFromSender, decryptStringFromSender, encryptForRecipient, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { crossOwnerRules, takeCarriedCrossOwnerCopy } from '@/app/lib/cross-owner-delivery';
import { buildNestDoor } from '@/app/lib/nest/nest-carry-send';
import { nestDoorSignedData } from '@/app/lib/nest/nest-carry-receive';
import { holdListenLatchWatch, isListening, listenLatchFailure, listenLatchReasonKeys } from '@/app/lib/listen-latch';
import { acceptedFolderProviders } from '@/app/lib/cloud-api';
import { getRootFolder } from '@/app/lib/tauri-bridge';
import { isDesktopShell } from '@/app/lib/desktop-updater';
import { coMemberFramePasses, groupAreaFrameTypes, type CallSignal } from '@/app/lib/p2p-manager';
import { loadGroupMembers } from '@/app/lib/menschen-group-members';
import { safePinboardLink } from '@/app/lib/pinboard';
import { isBringSenderMember } from '@/app/lib/bring-list';
import { isPollSenderMember, loadPollPending, writePollPending } from '@/app/lib/poll';
import { isFoodSenderMember } from '@/app/lib/food-offers';
import { isBudgetItemMalformed, isBudgetSenderMember } from '@/app/lib/group-budget';
import { scenarioOf, type Scenario } from '@/app/lib/testmode/scenarios';
import { topOverlayForBack } from '@/app/components/ui/overlay';
import { columnCount, columnLayout, COLUMN_MEMORY_KEY, EMPTY_MEMORY, loadColumnMemory, resizePair, saveColumnMemory, withEqualWidths, withHidden } from '@/app/lib/column-frame';
import { audienceOf, audienceRecipients } from '@/app/lib/item-audience';
import { pickCatchUp } from '@/app/lib/group-catch-up';
import { groupEventKey } from '@/app/lib/group-event-pending';
import { groupAudience } from '@/app/lib/own-name-gate';
import { COMPACT_WIRE_VERSION, OLM_FRAME_TYPE_NORMAL, OLM_FRAME_TYPE_PRE_KEY, binaryStringToBytes, bytesToBase64, decodeFrame, encodeFrame, olmFrameType, olmTypeOfFrame, packPlaintext, packPlaintextChecked, unpackPlaintext } from '@/app/lib/wire-frame';
import { decryptMessage, deriveSessionKey, encryptMessage, exportECDHPublicKey, generateEphemeralKeyPair, importECDHPublicKey, sealEcdhFrame } from '@/app/lib/p2p-crypto';
import { apiUrl, rewriteForBackend, serverHttpBase, signalingWsUrl } from '@/app/lib/server-base';
import { loadLicences } from '@/app/lib/licences';
import { sealMessage, solveWork } from '@/app/lib/support-outside';
import { reportsLoaded, reportsReady } from '@/app/lib/reports-core';
import { checkSupportFiles } from '@/app/lib/support-message';
import { loadSupportTickets, mergeAnswers, supportTicketStatus, supportWaitingSince, type SupportAnswer, type SupportTicket } from '@/app/lib/support-tickets';
import { fetchOutsideChallenge, sendOutsideMessage } from '@/app/lib/support-outside-net';
import { getTestBridge, type TestCalls } from '@/app/lib/testmode/app-bridge';
import { isScreenShareSupported, streamFromFrames } from '@/app/lib/screen-capture';
import { callAudioControl, legacyCallAudioRoutes, videoCallWantsSpeaker } from '@/app/lib/call-audio-route';
import { sendContactRequest, lockedChildTakesPairingFrom } from '@/app/lib/contact-pairing';
import { isGuardianAnchored } from '@/app/lib/guardian-anchors';
import { isAccountUnverified } from '@/app/lib/child-lock';
import { loadContacts } from '@/app/auth/contacts';
import { getContactOutboxForTarget } from '@/app/lib/contact-outbox';
import { loadContactRequests } from '@/app/lib/contact-requests';
import { loadCalendarEvents, saveCalendarEvents } from '@/app/lib/calendar-events-store';
import { buildCalendarInviteMessage, invitationsToEvents, inviteTargets, loadCalendarPending, loadInvitations, type ReceivedInvitation } from '@/app/lib/calendar-invitations';
import { stampUpdatedAt } from '@/app/lib/calendar-sync';
import { mergeTaskReplicas } from '@/app/lib/tasks-sync';
import { buildCalendarResync, chunkCalendarResync } from '@/app/lib/calendar-resync';
import { callSync } from '@/app/lib/day-core';
import { TASKS_KEY, addTask, addTaskList, askInTaskSession, expandTaskOccurrences, isContentLockedFor, isMultiTapTask, loadTaskLists, markTaskDone, removeTask, removeTaskList, taskDeadlinePassed, taskTicksNeeded, taskTurn, unmarkTaskDone, updateTaskList } from '@/app/lib/tasks';
import { renderReminderText } from '@/app/lib/reminder-text';
import { buildSnapshot } from '@/app/lib/day-widget';
import { loadDayWidgetFilter } from '@/app/lib/day-preferences';
import { birthdayAges, birthdayDateInYear, birthdayReminderDate, daysInMonth, parseBirthdayDE } from '@/app/lib/calendar-birthdays';
import { isContactBirthday, shownBirthdays } from '@/app/lib/calendar-birthday-sources';
import { calendarSubsEndedNoticePending, endInAppCalendarSubscriptions, SUBS_ENDED_EVENT } from '@/app/lib/calendar-subscriptions';
import { BIRTHDAY_REMINDER_MAX, loadDayLayout } from '@/app/lib/day-layout';
import { loadRewardConfig, REWARD_MAX_WEEKLY_BONUS, REWARD_PRESETS } from '@/app/lib/task-rewards';
import { definePot, potTravels, snapshotPots, SYNC_HISTORY_KEY } from '@/app/lib/sync-engine';
import { alwaysGroupIds, groupForPot } from '@/app/lib/restore-choice';
import { loadLabels, removeLabel, saveLabels } from '@/app/lib/calendar-labels';
import { formatDurationClock, formatDurationWords } from '@/app/lib/duration-presets';
import type { CalendarEvent, Task, TimeBlock } from '@/app/types';
import { ownShareableName, resolveContactDetailName, resolvePeerName } from '@/app/lib/app-helpers';
import { loadCallLog } from '@/app/lib/calls';
import { CHAT_CALL_PIECE_WAIT_MS, chunkPhase } from '@/app/lib/chunk-phase';
import { callDiagnosticsTrail, callKeyLinesSince, getCallDiagnosticsText, iceTallySince, isCallDiagnosticsEnabled, logCallDiag, setCallDiagnosticsEnabled, trailTail } from '@/app/lib/call-diagnostics';
import { announceGaveUpText, callErrorText, houseInviteText, type AnnounceWaits, isTestHouseName, readTrailText, testHouseName } from '@/app/lib/testmode/test-text';
import { answerOrder, fetchOrder, type Partner } from '@/app/lib/testmode/roles-api';
import { orderStands } from '@/app/lib/testmode/order';
import { isLinkedChildSelfDetermined, isMyChild, loadLinkedChildren, saveLinkedChildrenFromServer } from '@/app/lib/guardian-children';
import { issueChildLinkTicket } from '@/app/lib/child-link-tickets';
import { confirmChildLinkRequest, loadIncomingChildLinkRequests } from '@/app/lib/child-link-requests';
import { sendGuardianSettingToChildDevices } from '@/app/lib/guardian-settings-send';
import { writeGuardianSettingsMirror } from '@/app/lib/guardian-mirror';
import { childLinkText } from '@/app/lib/testmode/child-link-partner';
import { publishFounderAcls } from '@/app/lib/space-acl';
import { androidFolderCommand, isAndroidFolderShell } from '@/app/lib/nest/folder-shell-android';
import { buildSendTargets } from '@/app/lib/send-targets';
import { handOffFilesToChat, takeHandedOffFiles } from '@/app/lib/chat-file-handoff';
import { isDeviceGalleryAvailable, listDeviceMedia, listSharedFiles } from '@/app/lib/native/device-gallery-bridge';
import { EMPTY_CALL_QUESTIONS, type CallQuestionsView } from '@/app/lib/call-questions';
import { ERROR_MAX } from '@/app/lib/testmode/runner';
import { armedForIncomingCall, busyNonce, GROUP_ALONE_MS, GROUP_CALL_RELEASED, groupJoinedNonce, groupMediaCheck, groupMediaNonce, pageHidden, pausedNonce, servingPartnerCall, setOwnCall, NEST_ACCEPT_MARK } from '@/app/lib/testmode/partner-half';
import { holdLeaveProbe, houseLeaveLines } from '@/app/lib/testmode/house-partner';
import { SpaceCallManager, type SpaceCallE2EE } from '@/app/lib/space-call-manager';
import { loadOwnSenderKey, loadReceivedSenderKey, subscribeSenderKeysChanged } from '@/app/lib/sender-keys';
import { distributeOwnSenderKey, freshOwnSenderKey, rotateAndDistributeOwnSenderKey } from '@/app/lib/sender-key-distribution';
import { houseCallChannelId } from '@/app/lib/house-call-guest';
import { getSessionToken } from '@/app/auth/session-token';
import { isTauri } from '@/app/lib/tauri-bridge';
import { isDesktopFolderShell } from '@/app/lib/nest/folder-shell-desktop';
import { folderLevel } from '@/app/lib/nest/folder-tree';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch, nestSignature2, openEnvelope, sealEnvelope } from '@/app/lib/nest/nest-auth';
import { inviteToNest, loadNestInvitePending, NEST_INVITES_SENT_EVENT, sentNestInvites, nestInviteId } from '@/app/lib/nest/nest-invite';
import { CIRCLE_PENDING_CHANGED } from '@/app/lib/circle-receipts';
import { matchesOrder } from '@/app/lib/file-order-fetch';
import { getChatMediaBlob } from '@/app/lib/chat-media';
import { nestRestKeys, nestRestNewSecret, nestRestOpenBlob, nestRestOpenMeta, nestRestOpenObject, nestRestSealMeta, nestRestSealObject, nestRestSealPiece, nestRestUnwrap, nestRestWrap } from '@/app/lib/nest/nest-rest-crypto';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial, openPiece, sealPiece } from '@/app/lib/nest/nest-byte-crypto';
import { forgetFolderState, newFolderId, syncFolderOnce, type FolderShell, type SyncedFolder } from '@/app/lib/nest/folder-sync';
import { readCallAudioRoutes, nativeSetCallAudioMode, nativeCallSourcesActive, hasTauriAndroidShell, getShellInfo, getTauriPushWakeKey, hasNativeHardwareKeyApi, invokeNativePlugin, isMissingNativeCommand, nativeDeleteHardwareKey, nativeGenerateHardwareKey, nativeNotificationPermissionState, nativeReverseGeocode, nativeSignWithHardwareKey } from '@/app/lib/native/bridge';
import { notifCapability, refreshShellNotifPermission } from '@/app/lib/notif-capability';
import { decideNotif, type NotifCategory } from '@/app/lib/notif-gate';
import { loadNotifSettings } from '@/app/lib/notif-settings';
import { CHILD_ALLOWED_TRIGGERS, PUSH_TRIGGER_KEYS, loadPushTriggerSettings, pushTriggerShownText } from '@/app/lib/push-triggers';
import { effectiveChatPreviewLevel } from '@/app/lib/notif-content';
import { deriveDeviceIdFromJwk, signData, verifyAnyIdentitySignature, verifyData } from '@/app/auth/crypto';
import { linkVaultDevice, unlinkVaultDevice } from '@/app/lib/passwords/vault-device-api';
import { encryptStringWithCode } from '@/app/lib/short-code-crypto';
import { generateCodeA, nestKeyHalf, nestTakeoverFor, takeoverDeviceIds } from '@/app/lib/nest-pairing';
import { redeemNodePairCode, sendNodePairAnchor } from '@/app/lib/node-pairing';
import { claimSpaceNode, isNodeOnline, readSpaceNodes } from '@/app/lib/space-nodes';
import { maintainNodeGrants } from '@/app/lib/node-grant-duty';
import { houseNodeReadersOf } from '@/app/lib/node-sender-keys';
import { houseLineOpen, houseLineStates, reconcileHouseLines } from '@/app/lib/house-line';
import { buildWhoamiUrl, createChildLinkPayload, electMainDeviceId, ensureEudiHashRegistered, EUDI_ANCHOR_CONFIRMED_KEY, getEudiHash, getOwnDeviceOrder, getSigningKey, getVerwalter, hasConfirmedVerwalter, isVerwalterConfirmedByServer, loadAlId, loadIdentity, ownDeviceOrder, readOwnClusterDevices, requiresTouchToSign, signStorageVoucher, type LinkedDevice, type UserIdentity } from '@/app/auth/identity';
import { buildMyDeviceRosterMessage } from '@/app/lib/device-roster-share';
import { checkChildNotice, signChildNotice } from '@/app/lib/child-notice-signing';
import { getAccountPublicKeyJwk } from '@/app/lib/account-key';
import { ensureAccountKeyCert } from '@/app/lib/account-key-cert';
import { deviceCertHintCase } from '@/app/lib/device-cert-hint';
import { actsForFounder, isFounderDevice } from '@/app/lib/founder-acting';
import { proofHeaders } from '@/app/lib/proof-headers';
import { fetchChildAccountAnchor, type ChildAccountAnchorResult } from '@/app/lib/child-account-anchor';
import { isSelfDeterminedLevel, canSelfUnlockReachability } from '@/app/lib/child-lock';
import { isCallContact, loadUnknownCallPolicy, loadUnknownPolicy, readUnknownCallPolicySetting, readUnknownPolicySetting, shouldDropFromUnknown, shouldDropIncomingFrom, strangerCallsAllowed } from '@/app/lib/menschen-unknown';
import { DEFAULT_COLOR_ROW, readyColors, colorOfToned, eventColorPaint, eventColorTint, inkFor, shortColorName, toEventColor, toneAndColor } from '@/app/lib/event-colors';
import { spaceSurfacePaint } from '@/app/lib/space-text-color';
import { sanitizeSpaceLook } from '@/app/lib/space-look';
import { hasPrivacyConsent } from '@/app/lib/privacy-consent';
import { askAccountTruth, askLinkedChildren, askUntilAnswered, type AccountTruth } from '@/app/lib/account-truth';
import { cancelReminder, previewTaskReminders, scheduleReminder } from '@/app/lib/reminder-scheduler';
import { blocksOnDate, resolveBlockOnDate } from '@/app/lib/block-substitute';
import { reconcileEventPauses } from '@/app/lib/block-pause';
import { blockTypeLocksPriority, getBlockTypeDef, resolveBlockTypes } from '@/app/lib/block-types';
import { blockAtMinute } from '@/app/lib/block-dnd';
import { inRound, splitRoundRows } from '@/app/lib/kreis-round';
import { claimedSettlements, claimSettlement, computeDebts, confirmSettlement, costCount, costStoredName, createExpense, isCostSenderMember, splitByWeight, type Expense, type Settlement } from '@/app/lib/cost-split';
import { readAllReminders } from '@/app/lib/reminder-store';
import { includesTask, splitAtCap } from '@/app/lib/day-task-cap';
import { repeatFollowAnchor, repeatFromRRule, repeatToRRule, repeatUntilError } from '@/app/components/RepeatPart';
import { newReminderRow, ruleToRow, rowToRule, savedTaskReminders } from '@/app/components/task-reminder-rows';
import { expandRecurrence } from '@/app/lib/rrule';
import { splitSeriesAt } from '@/app/lib/rrule-split';
import { eventSegments, MAX_SPAN_DAYS } from '@/app/lib/event-span';
import { extractSlug } from '@/public-root';
import { verifyNodeProof, type PageData } from '@/app/lib/page-report';
import { parseText } from '@/app/lib/text-format';
import { BEST_PRICE_PLAN, DEFAULT_PRICE_PLAN, PRICE_PLANS, centsPerMonth, discountPercent, formatEuro } from '@/app/lib/money-prices';
import { buildEpcPayload, isOwnDonationIban, parseEpcPayload } from '@/app/lib/epc-code';
import { DONATION_IBAN, DONATION_RECIPIENT } from '@/app/lib/donation';
import { applyFormat, setBoxTone } from '@/app/lib/diary-format';
import { htmlToNotation } from '@/app/lib/paste-notation';
import i18n, { knowsLanguage, localeSize } from '@/i18n/i18n';
import { endTransfer, isTransferStalled, progressTransfer, startTransfer, transferKind, transferLabel, transferNumbers, transferPercent, transferredBytes, transfersFor } from '@/app/lib/incoming-transfers';
import { getSpaceAttachmentFolder, spaceHasAttachmentStorage } from '@/app/lib/space-attachment-transfer';
import { getSpaceFolderName } from '@/app/lib/space-cloud-api';
import { askCircle } from '@/app/lib/core/pocket-money-core';
import { applyPocketMoneyEntryFromPeer, type PocketMoneyEntry } from '@/app/lib/pocket-money';
import { openVoiceRecorder, VOICE_AUDIO_CONSTRAINTS, voiceRecorderMime } from '@/app/lib/voice-recorder';
import { momentPickKind, pickedFileMime } from '@/app/lib/picked-file-type';
import { cameraConstraints, cameraRecorderMime, cameraRefusalKey, grabPhotoFrame, hasVideoInput } from '@/app/lib/camera-capture';
import { PHOTO_MAX_EDGE } from '@/app/lib/moments';
import { stripMediaMetadata } from '@/app/lib/media-metadata';
import { resolveMediaDuration } from '@/app/lib/media-duration';
import { TEST_OPUS_PLACE, TEST_OPUS_SOUND, testOpusWithPlace, testWavDataUrl } from '@/app/lib/testmode/audio-samples';
import { LANGUAGES } from '@/app/lib/languages';
import { computeStoragePressure, loadStorageLimit, measureKeyStore } from '@/app/lib/storage-limit';
import { AUTO_FETCH_NONE, AUTO_FETCH_UNLIMITED, loadAutoFetchLimit, mayAutoFetch } from '@/app/lib/auto-fetch-limit';
import { getTransferPriority, getTransferRateLimit } from '@/app/lib/transfer-gate';
import { getRoomFloatingSettings } from '@/app/lib/menschen-rooms';
import { getHelperConfig } from '@/app/lib/space-helper';
import { hausDeviceId } from '@/app/lib/identities/haus-identity';
import { loadLocale, loadLocaleFromBundle } from '@/i18n/locale-loader';
import { getLineProof } from '@/app/auth/ownership-proof';
import { appStorageGet, appStorageList, isAppStorageAvailable } from '@/app/lib/native/app-storage';
import { IDB_MIRROR_PREFIX, MIRROR_PLUGIN, isMirrorSealUnavailable } from '@/app/lib/native/idb-mirror';
import { MIRROR_PREFIX } from '@/app/lib/native/storage-mirror';
import { HANDOVER_FORMAT, HANDOVER_INDEX_FILE, HANDOVER_PREFIX, checkHandover, flushHandover } from '@/app/lib/native/handover';
import { isIdentityProofMissing } from '@/app/lib/identity-proof-state';
import { enabledTestKinds, onTestNotificationArrived, sendTestNotification } from '@/app/lib/test-notification';
import { CALL_PUSH_FETCH_TIMEOUT_MS, CALL_PUSH_NETWORK_ERROR, CALL_PUSH_NO_ANSWER, PUSH_SIG_V2, TEST_WAKEUP_FETCH_TIMEOUT_MS, WAKEUP_SENT_EVENT, pushSignedStringV2 } from '@/app/lib/signal/push-wakeup';
import { signalingBaseUrl } from '@/app/lib/signal/base-url';
import { loadFskLevel } from '@/app/lib/child-lock';
import { isChildLocked, isInPersonContactOnly } from '@/app/lib/child-lock';
import { loadMenschenEntries, type MenschenEntry } from '@/app/lib/menschen';
import { DEFAULT_TAB_ID, TABS_KEY, categoryLabel, emptyFilter, entryMatchesFilter, loadActiveTabId, loadOwnTabs, loadTabs, sortByMode, tabRowFilter, type MenschenTab } from '@/app/lib/menschen-tabs';
import { CATEGORIES_AT_KEY, CATEGORIES_KEY, loadContactCategories } from '@/app/lib/contact-categories';
import { peopleAct } from '@/app/lib/core/people-core';
import { searchMenschen } from '@/app/lib/menschen-search';
import { NEW_CONTACT_CATEGORIES, PRIVACY_VISIBILITY_KEY, PROFILE_VIS_FIELDS, VISIBILITY_FIELDS_SENT, isFieldVisibleTo, loadPrivacyVisibility } from '@/app/lib/privacy-visibility';
import { SHARED_KEY as SHARED_PROFILES_KEY, buildMyProfileShare, getSharedContactProfile, saveSharedContactProfile } from '@/app/lib/shared-contact-profiles';
import { setOwnFskLevel } from '@/app/lib/fsk-actions';
import { eudiSandboxReady, readEudiSandboxStatus, startEudiSandbox } from '@/app/lib/eudi-sandbox';
import { FSK_LEVELS, fskLevelAllowed, fskLevelsFloor, isOnboardingDone, loadFsk, type SpaceFskLevel } from '@/app/auth/fsk';
import { chatPeerId, clearChatUnread, getGroupUnread, loadPendingMessages, loadPersistedChats, loadHistory, type StoredMessage } from '@/app/lib/chats';
import { openCallbacks, unansweredLastCallId } from '@/app/lib/callback-request';
import { bootTimes, nextScreenTime } from '@/app/lib/load-times';
import { testNavigator, type TestScreen } from '@/app/lib/testmode/navigator';
import { useNearView } from '@/app/hooks/use-near-view';
import { useTailWindow } from '@/app/hooks/use-tail-window';
import { useReadPhase, READ_LATE_AFTER_MS } from '@/app/hooks/use-read-phase';
import ReadingPlaceholder from '@/app/components/ReadingPlaceholder';
import LiveRegion from '@/app/components/LiveRegion';
import InlineError from '@/app/components/InlineError';
import { chatReadTravels, readMarkOf } from '@/app/lib/chat-read-sync';
import { housesNotMirrored, ownHouseTravels, scanOwnHouses } from '@/app/lib/own-house-mirror';
import { deriveRoomId, createSharePayload, encodePayload, decodePayload, registerShortCode, redeemShortCode, contactQrBody, isShortCode, ShortCodeRegisterError } from '@/app/auth/share';
import { classifyScanAsync } from '@/app/lib/scan-classify';
import { stampAregoCode } from '@/app/lib/arego-code';
import { shareLinkUrl } from '@/app/lib/share-link';
import { computeCallContactsPayload, syncCallContactsToNative } from '@/app/lib/native-call-gate';
import { callRoomAllowed, readCallContacts, type CallContactsLite } from '@/sw-call-gate';
import { buildCarry } from '@/app/lib/nest/nest-carry-send';
import { fetchTransitBytes, reconcileTransit, TRANSIT_FOLDER_ID, type TransitNest } from '@/app/lib/nest/nest-transit';
import { enqueueOrder, loadOrders, removeOrders, type DeliveryOrder } from '@/app/lib/delivery-queue';
import { endedOrderKeepMs } from '@/app/lib/ended-orders';
import { deliveryAsk } from '@/app/lib/core/delivery-core';
import { nestCarrySignedData } from '@/app/lib/nest/nest-carry-receive';
import { getOwnNestCard, sameDeviceId } from '@/app/lib/nest/nest-card';
import { nestMailAnswerKind, nestMailAnswerSignedData, nestMailAskFrame, nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { getNestMailProbeLine, NEST_MAIL_PROBE_TAG } from '@/app/lib/nest/nest-mail-sink';
import { takeNestMailOnWake } from '@/app/lib/nest/nest-sync-bridge';
import { WEEK_PLAN_HANDLED_KEY, WEEK_PLAN_STEP_COUNT, isWeekHandled, isWeekPlanImpulseDue, markWeekHandled, previousWeekDayIsos, weekDayIsos, weekStartIso } from '@/app/lib/week-plan';
import { dropLocal, lastLocalWriteRejection, localKey, localKeyReach, measureLocalStore, readLocal, writeLocal } from '@/app/lib/local-store';
import { callStart, hasRelay, loadRelayStart, setRelayStart } from '@/app/lib/call-path';
import { buildIceServers } from '@/app/lib/turn-credentials';
import type { LocalKey } from '@/app/lib/local-store';
import { receivedGroupId } from '@/app/lib/received-group';
import { calendarEventToHouseInput, houseEventToCalendarEvent, houseWebFields } from '@/app/components/house-event-post';
import { houseTaskFields, houseTaskOwn } from '@/app/components/house-task-split';
import type { TaskEditorPatch } from '@/app/components/TaskEditorModal';
import { loadRoomTaskOwn, setRoomTaskOwn } from '@/app/lib/room-tasks';
import { alltagTasksAtOnce, comingFilterOf, eventShownInAlltag, filterComing, groupEventPlace, groupTaskPlace, setGroupComingFilter, houseTaskStage, loadTaskPlaces, setAlltagTasksAtOnce, setGroupEventPlace, setGroupTaskPlace, setHouseTaskStage, TASK_PLACES_EVENT, TASK_PLACES_KEY, TASKS_AT_ONCE } from '@/app/lib/task-places';
import { MAX_RAW_CHARS, isVaultOpen, isVaultPartKey, isVaultRawKey, localStoreCost, rawStoreSize, rawStoreView } from '@/app/lib/vault/local-vault';
import { ACCENT_L, FREE_ACCENT_L, accentPaint, accentPatch, loadTheme, saveTheme, themesEqual } from '@/app/lib/theme';
import { actCard, appCoreStarted, cardsReady, CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';
import { CallMachine, RING_TIMEOUT_MS, type CallCommand } from '@/app/lib/call-machine';
import { ringAcceptMaxMs } from '@/app/lib/call-care';
import { reportAbsence } from '@/app/lib/absence-sync';
import { findAbsenceStatus, getAbsencesBySpace, placeAbsencesForSpace, shownAbsenceType } from '@/app/lib/member-absence';
import { devicesAwaitingResend } from '@/app/lib/child-settings-resend';
import { calendarInviteDigest, heldCalendarInvite, holdCalendarInviteForGuardian, withdrawHeldCalendarInvite } from '@/app/lib/calendar-guardian-hold';
import { calendarInviteWhen } from '@/app/lib/calendar-invite-when';
import {
  childRoomTaskToCalendarEvent, isRoomTaskChildEventId, isRoomTaskEventId, makeRoomTaskChildEventId, makeRoomTaskEventId,
  mapRoomGradientToCalendarColor, parseRoomTaskChildEventId, parseRoomTaskEventId, roomTaskToCalendarEvent,
} from '@/app/lib/calendar-room-tasks-bridge';
import { addAttachmentPending, isAttachmentSenderAdmitted, listAttachmentPendingRooms, loadAttachmentPending, removeAttachmentPending } from '@/app/lib/group-attachments';
import { parseAttachmentStart, parseCalendarInvite, parseResyncOwnEvent } from '@/app/lib/day-wire-guard';
import { askDay } from '@/app/lib/day-core';
import { deliveryKindOfPendingTask, isTaskInviteConsistent, pendingItemKey, type PendingTaskItem } from '@/app/lib/task-invitations';
import { setTimetableEditors as setEditors5017 } from '@/app/lib/group-timetable';
import { dayCells as dayCells5182, defaultTimetableDay, nextSchoolDay, schoolDayFrom } from '@/app/lib/group-timetable';
import { timetableMonth as timetableMonth5184 } from '@/app/lib/group-timetable';
import { setTimetableSchoolBreak as schoolBreak5185 } from '@/app/lib/group-timetable';
import { schoolBreaks as schoolBreaks5185 } from '@/app/data/german-school-holidays';
import { newTimetablePieceId as newTimetablePieceId5186, timetableEntriesFromText as fromText5186 } from '@/app/lib/group-timetable';
import { readPdfText as readPdf5186 } from '@/app/lib/pdf-text';
import { SUBJECT_PHOTOS_MAX as photosMax5265, timetableSubjects as subjects5265 } from '@/app/lib/group-timetable';
import { anchoredWeek, applySyncedTimetablePlan, bringForDay, createTimetablePlan, createTimetablePlan as createPlan4123, loadTimetablePlans as loadPlans4123, setTimetableLesson as setLesson4123, setTimetableSubject, setTimetableView, subjectOf, timetableView, heutigerTag, heutigerTag as day4123, loadTimetablePlans, packedToday, setPacked, setTimetableLesson, type TimetablePlan } from '@/app/lib/group-timetable';
import { createTimetableFromDraft as fromDraft4938, timetableCopyDraft as copyDraft4938 } from '@/app/lib/group-timetable';
import { chainSuggestion as chain4234, dayCells as dayCells4234, freeOn as freeOn4234, layChain as layChain4234, lessonAt as lessonAt4234, setTimetableFreeDay as freeDay4234, setTimetableHolidays as holidays4234, setTimetableLink as link4234, setTimetableSchoolDay as schoolDay4234, setTimetableSick as sick4234, setTimetableSlots as slots4234, sickOn as sickOn4234, subjectOf as subjectOf4234 } from '@/app/lib/group-timetable';
import { eraseTimePlace, formatIsoDateIn, typeTimeDigits } from '@/app/lib/date-field-format';
import { addTemplate as addBookingTemplate, getRequestsByTemplate, getTemplate as getBookingTemplate, removeTemplate as removeBookingTemplate, updateRequestStatus as setBookingRequest } from '@/app/lib/booking';
import { applyBookSlot, applyCancelSlot, cancelRequestOfSlot, changedMembers, filterTemplateForMember, settleCounterRequest, upsertRequest } from '@/app/lib/booking-sync';
import { circleAct, circleAct as circleAct4123 } from '@/app/lib/core/circle-core';
import { reminderZoneTable } from '@/app/lib/local-zone';
import { mergeReimportedEvent, parseIcsDetailed } from '@/app/lib/ics-import';
import { generateIcs, PERSONAL_LAYER_ID } from '@/app/lib/ics-export';
import { isTileReachable, tileForScreen } from '@/app/lib/tile-gate';
import { AUTO_LOCK_MAX_IDLE_MS, AUTO_LOCK_MIN_IDLE_MS, getAutoLockSettings, isValidPinFormat, setAutoLockSettings, unlockWaitMs } from '@/app/auth/app-lock';
import { getSecurityLockSettings } from '@/app/auth/security-lock';
import { deviceKeyProtection } from '@/app/auth/device-key-protection';
import { areLinksAllowed, isLinksLockedByGuardian } from '@/app/lib/allow-links';
import { diagHostLabel, getProbeText, isProbeEnabled, logDiag, maskDiagPath, probeCount, setProbeEnabled, shortId } from '@/app/lib/diagnostics';
import { isDiagnosticsAutoSendOn, setDiagnosticsAutoSend } from '@/app/lib/diagnostics-auto-send';
import {
  VIRTUAL_HOST_ROLE, bringOnline, loadVirtualWorld, checkGuardianTargets, checkStrangerTargets,
  checkApprove, checkStrangerApprove, checkContactShare, checkForgedContactShare, checkHouseHeartbeat, checkStrangerHeartbeat, checkFskHeartbeat,
  checkDiscoverListed, checkDiscoverFounderKey,
  checkParentKnocks, checkStrangerAnswers, checkChildAlone, checkGuardianConsents, checkAdmitted, checkCodeDead, httpProbe, openLine,
  WHOAMI_BRAKE_WAIT_MS, POST_RESEND_PAUSES_MS,
  type OnlineWorld, type VirtualServer, type HouseSigner, type CodedHouse,
} from '@/app/lib/testmode/virtual-accounts';
import { closeHouse, issueHouseInvite, newHouseRecord, tryOwnerAuth } from '@/app/lib/house-actions';
import { canSeeChannel, canSeeContent, filterChannelsForRecipient, filterReportsForRecipient, getTemplate, isEventOnWeb, loadSpaces, memberHasDevice, memberRoleList, mergeIncomingReports, mergeSpaceChannels, mergeSpaceRoster, removeRoleFromSpace, renameRoleInSpace, saveSpaces, spaceSyncSenderAuthority, spaceSyncSenderMay, syncPayloadForRecipient, memberCanModerateBlocks, computeModerateAcl, type CustomRole, type Space, type SpaceChannel, type SpaceMember } from '@/app/lib/spaces-domain';
import { canonicalRoleMatrix, resolveIncomingRoleMatrix, roleMatrixSenderBehind } from '@/app/lib/space-role-matrix-signature';
import { boundedVersionMeta, MAX_PRIVILEGED_VERSION_JUMP, sanitizeIncomingVersionMeta, SPACE_VERSIONS_KEY, SpaceVersionStore, type SpaceVersionMeta } from '@/app/lib/gossip';
import { selectSpaceWakeTargets } from '@/app/lib/space-wake';
import { findActiveBlock, isSelfBlockTarget, loadBlocksSetFromReports, saveBlocksSetFromReports, type SoftBlock } from '@/app/lib/soft-blocks';
import { reportMarkCarries } from '@/app/lib/sender-key-ask';
import { isSpaceReportMessage, spaceReportMessage } from '@/app/lib/space-report-send';
import { admitSpaceSync } from '@/app/lib/space-sync-admission';
import { syncLeavesGatedFieldsOpen } from '@/app/lib/space-sync-gated-hold';
import { askHouseStateOnOpen, askHouseStateOnReturn, fetchJoinRequests, initSpaceSubscription, noteHouseStateArrived, RETURN_ANSWER_WAIT_MS, RETURN_ASK_GAP_MS, setSpaceFskLevels, type JoinRequest, type SpaceReport, type SpaceSyncPayload } from '@/app/lib/spaces-api';
import { deletedBySender } from '@/app/lib/space-list-known-by';
import { approveJoinRequestFromStore } from '@/app/lib/space-join-approve';
import { decideMomentMediaReceive, loadVideoOnCellular, loadOriginalAlways, loadTakeTags, loadKeepSmallDefault, loadGiveTags, loadSendPlaceDefault } from '@/app/lib/moment-media-receive';
import { loadMomentKeepRule, MOMENT_KEEP_AGES, MOMENT_KEEP_FREE_GB, MOMENT_KEEP_GROUP_CHOICES } from '@/app/lib/moment-keep';
import { loadOnThisDayOn, loadOnThisDayHidden } from '@/app/lib/moment-on-this-day';
import { loadMomentsHidden } from '@/app/lib/moment-hidden';
import { isChildAccount } from '@/app/lib/child-lock';
import { clearDeathPending, isSpaceDead } from '@/app/lib/space-death';
import { tidyTestDeaths } from '@/app/lib/testmode/death-tidy';
import { getDeviceSync } from '@/app/lib/device-sync';
import { dropFramePieces, framePieces, takeFramePiece } from '@/app/lib/device-sync-mesh';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { ensureSealCert, getOpeningKey, getOwnSealCert, getOwnSealingKey, verifySealCert } from '@/app/lib/device-seal-key';
import { SEAL_PATHS, sealAndOpen, sealTarget } from '@/app/lib/testmode/seal-key-open';
import { isScriptRole, SCRIPT_CHILD_ROLE } from '@/app/lib/testmode/script-roles';
import { GUARDIAN_RELAY_ACK_WAIT_MS, GUARDIAN_RELAY_SCENARIO } from '@/app/lib/testmode/guardian-relay-partner';
import { CHAT_EVENTS, hasReceipt, historyWith, isContact, newNonce, partnerContact, partners, pictureArrivalNote, RECEIPT_RELOAD_WAIT_MS, RECEIPT_WAIT_MS, receiptText, sendTestPicture, sendText, sendTextWithId, testFileName, testText, waitFor, waitForReceipt } from '@/app/lib/testmode/peer';
import { createElement, useRef, useState, type ReactElement } from 'react';
import MultiSelect from '@/app/components/MultiSelect';
import { flushSync } from 'react-dom';
import { SwipeArea } from '@/app/components/ui/Swipe';
import Tabs from '@/app/components/Tabs';
import { Calendar as CalendarGlyph, Columns3, Sun } from 'lucide-react';
import { barDay, barLadder, barMonth, barSteps, barWeek } from '@/app/lib/calendar-bar-date';
import { planMonthCell, weekPillShape } from '@/app/lib/calendar-pill-layout';
import { loadDaysConfig, saveDaysConfig } from '@/app/lib/days-config';
import { computeRollingDates, computeRollingDatesBefore, toDateStr } from '@/app/lib/calendar-grid';
import { collectCleanupCandidates, applyMemberCleanup } from '@/app/lib/space-member-cleanup';
import {
  chatSignalAckGate, chatSignalClearMay, chatSignalKeep, chatSignalMove, chatSignalQueues, chatSignalWrite,
} from '@/app/lib/chat-signals';
import { buildRestorePackets, canAskForHistory, RESTORE_LIMITS } from '@/app/lib/history-restore';
import { buildDoneTaskCalendarEvents, isDoneTaskEventId, parseDoneTaskEventId } from '@/app/lib/calendar-done-tasks-bridge';
import { DatePickerSheet, PICKER_WEEK_ROWS } from '@/app/components/DateTimePickers';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { deviceLockedHint } from '@/app/auth/device-trust';
import KeyRotationPendingCard from '@/app/components/settings/KeyRotationPendingCard';
import { EntityManagerRow, ROW_DELETE_KEY } from '@/app/components/EntityManagerSheet';
import CustomEmojiDeleteDialog from '@/app/components/CustomEmojiDeleteDialog';
import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import { createTemplate, loadTemplatesForSpace, saveTemplates } from '@/app/lib/room-task-templates';
import { AdaptiveSheet, CenteredDialog, DialogTitle } from '@/app/components/ui/AppDialog';
import type { ModuleGearId } from '@/app/components/AppHeader';
import { Smile } from 'lucide-react';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import Button from '@/app/components/Button';
import { UpdateReadyEntry, UpdateReadyGate } from '@/app/components/UpdateReadyBanner';
import { SILENT_RESTART_HIDDEN_MS, silentRestartDue, pageHoldsTypedText } from '@/app/lib/version-sync';
import SelectField from '@/app/components/SelectField';
import ProfileAvatar from '@/app/components/ProfileAvatar';
import { TextFieldPlain } from '@/app/components/TextFieldCore';
import { commitCarriesPath, groupOfThree, mlsEngine, readAfter, removeOne, send, type MlsEngine } from '@/app/lib/testmode/mls-lifecycle';
import { addPasswordEntry, countPasswordEntries, entryNameFor, getPasswordEntry, hasOtpSecret, loadPasswordEntries, removePasswordEntry, updatePasswordEntry } from '@/app/lib/passwords/entries';
import { otpCode } from '@/app/lib/passwords/otp-code';
import { buildOtpauthUri, parseOtpauthUri, type OtpAccount } from '@/app/lib/passwords/otpauth';
import { totp } from '@/app/lib/passwords/totp';
import { entryMatches, registrableDomain } from '@/app/lib/passwords/domain-match';
import { rpIdAllowed } from '@/app/lib/passwords/webauthn';
import { base32Decode } from '@/app/lib/passwords/base32';
import { GENERATOR_DEFAULTS, generatePassword } from '@/app/lib/passwords/generator';
import { addVaultCard, getVaultCard, normalizeCode, removeVaultCard } from '@/app/lib/passwords/cards';
import { MAX_DIARY_QUESTIONS, addDiaryQuestion, deleteDiaryEntry, entriesOnThisDay, loadDiaryEntries, loadDiarySettings, moodWeek, removeDiaryQuestion, saveDiaryEntry, setDiaryQuestionsEnabled, todayYmd, type DiaryEntry, type DiaryMood } from '@/app/lib/diary';
import { isHiddenConversation } from '@/app/lib/identities/hidden-identities';
import { isKreisNewsArea, kreisNewsKeys, noteKreisNews, takeKreisNews } from '@/app/lib/kreis-news';
import { circleQueueLive, circleQueueLiveRooms, pollReceipts } from '@/app/lib/circle-receipt-queues';
import { stampReceipt } from '@/app/lib/circle-receipts';
import { readChatSendingStates, readCircleGroupStates } from '@/app/lib/sending-read';
import { buildContactDelta } from '@/app/lib/contact-delivery';
import { sendingSignOf } from '@/app/components/SendingSign';
import type { SendingState } from '@/app/lib/sending-state';
import { lastNestWakeTake, lastWakeDelivery } from '@/app/lib/wake-marks';
import { giveUpCircleGroup } from '@/app/lib/sending-resend';
import { addRecipe, findRecipeByName, getRecipe, loadRecipes, removeRecipe, updateRecipe } from '@/app/lib/recipes';
import { joinAmount, scaleAmount, splitAmount } from '@/app/lib/cooking';
import { addMeal, getMealsForDay, mealDisplayName, removeMeal, updateMeal } from '@/app/lib/meal-plan';
import { loadCookingSettings, normalizeCookingSettings, updateCookingSettings } from '@/app/lib/cooking-settings';
import { cleanMeals, suggestionBlocksPlan, type MealSuggestion } from '@/app/lib/meal-suggestions';
import {
  todayIso, mergeShoppingMembers, mergeBought, isShoppingSenderMember, applyReceivedShoppingList,
  loadShoppingItems, loadShoppingMembers,
} from '@/app/lib/shopping-list';
import { wireName } from '@/app/lib/shareable-name';
import { addItemToList, buildExampleFilters, buildForLaterList, isSeen, listFilters, listLists, loadWorldSettings, markSeen, removeFilter, removeItemFromList, removeList, saveFilter, saveList, unmarkSeen } from '@/app/lib/world-storage';
import { accountWorldFskCap, createContentSource, effectiveFskCap } from '@/app/lib/world-content-source';
import { createLinkListBuilder, getLinkSafetyStatus, hostOfUrl, indexHasHost, isLinkListed, linkSafetyAgeDays, normalizeHost, parseHostLine } from '@/app/lib/link-safety-lists';
import { DISCOVER_CATEGORIES_EVENT, isDefaultDiscoverCategoryPrefs, loadDiscoverCategoryPrefs, resetDiscoverCategoryPrefs, saveDiscoverCategoryPrefs, shownDiscoverCategories } from '@/app/lib/discover-categories';
import { isScreenFskBlocked, hasFskFor } from '@/app/lib/fsk-catalog';
import { DASHBOARD_COLUMNS_EVENT, DASHBOARD_COLUMNS_PREFIX, DASHBOARD_TILES_EVENT, DASHBOARD_TILES_PREFIX, loadDashboardColumns, loadDashboardTilePrefs, resetDashboardTilePrefs, saveDashboardColumns, saveDashboardTilePrefs } from '@/app/lib/dashboard-tiles';
import { START_SCREEN_KEY, savedStartScreen, saveStartScreen, startScreenAtBoot, storedStartScreen } from '@/app/lib/start-screen';
import { RUN_MARK_KEY, SPOT_KEY, forgetSpot, readSpot, rememberScreen } from '@/app/lib/ui-restore';
import { DEVICE_ADD_ACK_DOMAIN, ackProof, forgetAckNonce, judgeAck, newAckNonce, rememberAckNonce } from '@/app/lib/pairing-ack-proof';
import { AnchorInbox, PAIR_CODE_LENGTH, newPairCode, normalizePairCode } from '@/app/lib/pairing-code-gate';
import { buildDeviceAddQrPayload, parseDeviceAddQrPayload } from '@/app/lib/device-pairing';
import { recoveryVaultFingerprint, type RecoveryVault, type VaultIdentity } from '@/app/auth/eudi-recovery';
import { ensureAccountRecoveryKey } from '@/app/lib/identities/identity-recovery';
import { buildRecoveryVault } from '@/app/lib/nest/nest-recovery';
import { applyCategory, isRestorableBackupKey } from '@/app/lib/cloud-backup-engine';
import { parseListObjectsXml } from '@/app/lib/cloud-backup-transfer';
import { chunkObjectId, chunkPartKey, decodeChunkPart, encodeChunkPart } from '@/app/lib/cloud-backup-chunks';
import { normalizeOffloadFilter, fileMatchesOffloadFilter, planOffloadCleanup } from '@/app/lib/cloud-offload';
import { cloudRestoreAnswer } from '@/app/lib/cloud-restore-answer';
import { planChunks } from '@/app/lib/cloud-transfer-engine';
import { desktopRelayPieces } from '@/app/lib/desktop-cloud-relay';
import { mediaHolderBucketOf, mediaHolderReconcilePlan, MEDIA_HOLDER_BUCKETS } from '@/app/lib/media-holders';
import { detectFolderMode, resolveFolderMode, topFolderBookmarkMode, type CloudFolderMode } from '@/app/lib/cloud-folder-mode';
import { CLOUD_INDEX_KINDS, readRecords, readRecord } from '@/app/lib/cloud-index-sync';

/**
 * 3926: a network drop („Failed to fetch") is asked again, as the directory
 * read is (3919) — the kind phone lost one ask on 26.10 and was green on the
 * next loop; a second and third miss name themselves with the stall probe.
 */
const serverVersion = scenarioOf({
  id: 'connection.server-version',
  // 3926: three asks of ROOT_SITE_ASK_MS, the pauses and the stall probe.
  timeoutMs: 40_000,
  async run(ctx) {
    const res = await ctx.step('request', () =>
      fetchUntilAnswered(apiUrl('/version'), '/version', { cache: 'no-store' }, ctx.signal),
    );
    await ctx.step('answer', async () => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { buildCommit?: unknown };
      if (typeof body.buildCommit !== 'string' || !body.buildCommit) throw new Error('no buildCommit in the answer');
    });
  },
});

/**
 * 3479: a partner is asked at most once in this time — the request's own
 * resend carries it on, and every round asking anew filled the target's
 * hourly pot on the server until the request itself came back refused.
 */
export const CONTACT_ASK_GAP_MS = 10 * 60_000;
const askedAt = new Map<string, number>();

/**
 * 3461g: the test devices know each other — every partner role's account is a
 * contact. Sends a request where one is missing; the partner's device accepts
 * it by itself (partner-half.ts).
 */
const contacts = scenarioOf({
  id: 'connection.contacts',
  timeoutMs: 120_000,
  async run(ctx) {
    const list = await ctx.step('partners', () => partners());
    const missing = list.filter((p) => !isContact(p.deviceId));
    await ctx.step('request', async () => {
      // 3461ec: a level-0 account asks nobody (441i) — say so instead of a bare „failed".
      if (missing.length && isAccountUnverified()) {
        throw new Error('das Testkonto steht auf Stufe 0 und darf niemanden um Kontakt bitten (Einstellungen → FSK-Stufe → Deine Stufe)');
      }
      const { identity } = getTestBridge();
      const now = Date.now();
      for (const p of missing) {
        if (now - (askedAt.get(p.deviceId) ?? 0) < CONTACT_ASK_GAP_MS) continue;
        const r = await sendContactRequest(identity, p.deviceId);
        if (!r.ok) throw new Error(`Anfrage an ${p.role}: ${r.reason ?? 'failed'}`);
        askedAt.set(p.deviceId, now);
      }
    });
    // 5346e: a script role is asked, but not waited for — its browser is off
    // between device checks (`connection.pair-rooms`, `partnerContact` leave it
    // out too); the request waits in the outbox until its script runs, and the
    // script's own `setup` waits for the contact. elternteil sat red 13 days on
    // skript-kind's silence here.
    const awaited = list.filter((p) => !isScriptRole(p.role));
    await ctx.step('mutual', async () => {
      try {
        await waitFor(
          () => awaited.every((p) => isContact(p.deviceId)),
          ['aregoland-contacts-changed', ...CHAT_EVENTS],
          90_000,
          ctx.signal,
          'kein Kontakt',
        );
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        // 3461eu: which half of each pair is missing, read when the wait ends.
        const open = awaited.filter((p) => !loadContacts().some((c) => c.deviceId === p.deviceId));
        throw new Error(`kein Kontakt mit ${open.map((p) => `${p.role} (${pairHalf(p.deviceId)})`).join(', ')} (90 s gewartet)`);
      }
    });
  },
});

/**
 * 3461eu: where a pair stands that did not become a contact — the request
 * still lies in this device's outbox (no key learned, or not delivered), the
 * partner's own request lies here unanswered, or it went out and nothing came back.
 */
export function pairHalf(deviceId: string): string {
  if (getContactOutboxForTarget(deviceId).some((i) => i.kind === 'contact-request')) {
    return 'Anfrage liegt noch im eigenen Ausgang: kein Schlüssel gelernt oder nicht zugestellt';
  }
  if (loadContactRequests().some((r) => r.deviceId === deviceId)) {
    return 'seine Anfrage liegt hier unbeantwortet';
  }
  return 'Anfrage zugestellt, keine Antwort';
}

/** 3461g: a text to a partner device, which answers it — sent and arrived. */
const chatText = scenarioOf({
  id: 'chat.text',
  timeoutMs: 120_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const msgId = await ctx.step('send', () => sendTextWithId(p.deviceId, testText('chat.text', nonce)));
    await ctx.step('receipt', async () => {
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat nicht geantwortet`);
      // 4892d/j: the partner's device confirmed it holds the text (its
      // receipt, not the wake-up) — the receipt that clears the queue. It is
      // never shown (no sign behind an own message, 4892i), only read here.
      const until = Date.now() + 20_000;
      let state: string | null = null;
      while (Date.now() < until && !ctx.signal.aborted) {
        state = (await readChatSendingStates([msgId])).states.get(msgId) ?? null;
        if (state === 'delivered') return;
        await new Promise((r) => setTimeout(r, 1_000));
      }
      throw new Error(`die Antwort kam, die Quittung nicht (Zustand ${state ?? 'unbekannt'})`);
    });
  },
});

/**
 * 5984ba (card 4.77): outbox-first between people. The text is put into its
 * queue before it goes out, and only the partner's receipt takes it out again
 * — out of the text queue and out of the send history the „was kam seit X?"
 * answer reads. Before the receipt the message is either still queued or
 * already cleared by it, never neither: a delivered state without a receipt
 * would mean „sent = out", the rule 4.77 replaced.
 */
const receiptQueue = scenarioOf({
  id: 'chat.receipt-queue',
  timeoutMs: 150_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const { identity } = getTestBridge();
    const room = deriveRoomId(identity.deviceId, p.deviceId);
    const queued = () => loadPendingMessages(room).some((m) => m.msgId === msgId);
    const inHistory = () => buildContactDelta(room, 0).entries.some((e) => e.kind === 'msg' && e.domKey === msgId);
    let msgId = '';
    await ctx.step('send', async () => {
      msgId = await sendTextWithId(p.deviceId, testText('chat.receipt-queue', nonce));
      const state = (await readChatSendingStates([msgId])).states.get(msgId) ?? null;
      if (!queued() && state !== 'delivered') throw new Error(`die Nachricht steht nicht in der Warteschlange (Zustand ${state ?? 'unbekannt'})`);
    });
    await ctx.step('receipt', async () => {
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 120_000, ctx.signal, `${p.role} hat nicht geantwortet`);
      const until = Date.now() + 20_000;
      let state: string | null = null;
      while (Date.now() < until && !ctx.signal.aborted) {
        state = (await readChatSendingStates([msgId])).states.get(msgId) ?? null;
        if (state === 'delivered') return;
        await new Promise((r) => setTimeout(r, 1_000));
      }
      throw new Error(`die Antwort kam, die Quittung nicht (Zustand ${state ?? 'unbekannt'})`);
    });
    await ctx.step('cleared', async () => {
      if (queued()) throw new Error('die Quittung kam, die Nachricht steht noch in der Warteschlange');
      if (inHistory()) throw new Error('die Quittung kam, die Nachricht steht noch in der Sende-Historie');
    });
  },
});

/**
 * 3495j: read here — read on the own devices. The partner's answer comes in,
 * opening the chat writes the read mark with the answer's id and hands it on.
 * The other half (a sibling of the same account lowers its count, its notice
 * goes) needs a second device of this account; the test world has none —
 * card 4.129 P97 runs it on two linked devices.
 */
const readMark = scenarioOf({
  id: 'chat.read-mark',
  timeoutMs: 150_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    await ctx.step('answer', async () => {
      await sendText(p.deviceId, testText('chat.read-mark', nonce));
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 120_000, ctx.signal, `${p.role} hat nicht geantwortet`);
    });
    const chatId = await ctx.step('read', async () => {
      const row = loadPersistedChats().find((c) => !c.isGroup && !c.identityId && chatPeerId(c) === p.deviceId);
      if (!row) throw new Error(`kein Chat mit ${p.role}`);
      clearChatUnread(row.id);
      return row.id;
    });
    await ctx.step('mark', async () => {
      const answer = historyWith(p.deviceId).find((m) => m.sender === 'them' && m.text.trim() === receiptText(nonce));
      if (!answer) throw new Error('die Antwort steht nicht im Verlauf');
      await waitFor(() => !!readMarkOf(chatId)?.ids.includes(answer.id), [], 10_000, ctx.signal, 'keine Lese-Marke mit der Antwort');
      if (!chatReadTravels()) throw new Error('die Lese-Marke bleibt auf diesem Gerät (Topf chat_read reist nicht)');
    });
  },
});

/**
 * 4892ag (card 4.132, 0.1.68): the background fetch, as far as one device can
 * show it. The sender's sign rule: nothing by default, the no-network sign only
 * while it waits offline, the X when not delivered. Then a wake-up as the shell
 * hands it in (the same window event FCM/APNs end in) must reach the page's
 * handler, and a message wake-up must ask the Nest for its mail. The shell half
 * (the Android thaw and short foreground service, the iPhone background push)
 * is not in reach of a page; it is proven on the phones (card 4 P120). Nothing
 * is sent: the wake-ups carry no room, so nobody is woken back.
 */
const backgroundFetch = scenarioOf({
  id: 'chat.background-fetch',
  timeoutMs: 45_000,
  async run(ctx) {
    await ctx.step('sign', async () => {
      const cases: Array<[SendingState | null, boolean, string | null]> = [
        ['in-delivery', false, null], ['delivered', false, null], [null, false, null], ['delivered', true, null],
        ['in-delivery', true, 'offline'], ['not-delivered', false, 'not-delivered'], ['not-delivered', true, 'not-delivered'],
      ];
      for (const [state, offline, want] of cases) {
        const got = sendingSignOf(state, offline);
        if (got !== want) throw new Error(`Zustand ${state ?? 'unbekannt'}${offline ? ' offline' : ''}: Zeichen ${got ?? 'keins'}, erwartet ${want ?? 'keins'}`);
      }
    });
    const wake = (kind: string) => window.dispatchEvent(new CustomEvent('aregolandnative:push-wakeup', { detail: { _t: 'wakeup', kind } }));
    const reached = async (kind: string, since: number, ms: number) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !ctx.signal.aborted) {
        const m = lastWakeDelivery();
        if (m && m.kind === kind && m.at >= since) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    };
    await ctx.step('wake', async () => {
      // `deliver` has the short beat (3 s): a second try after it covers a real back-wake a moment ago.
      for (let i = 0; i < 2; i++) {
        const since = Date.now();
        wake('deliver');
        if (await reached('deliver', since, 3_500)) return;
      }
      throw new Error('der Weckruf kam nicht beim Hörer der Seite an (aregolandnative:push-wakeup)');
    });
    await ctx.step('nest', async () => {
      // a message wake-up has the 15 s beat: a real one a moment ago may hold it once.
      for (let i = 0; i < 2; i++) {
        const since = Date.now();
        wake('message');
        if (await reached('message', since, 3_000)) {
          const until = Date.now() + 5_000;
          while (Date.now() < until && !ctx.signal.aborted) {
            const n = lastNestWakeTake();
            if (n && n.at >= since) return;
            await new Promise((r) => setTimeout(r, 250));
          }
          throw new Error('der Nachrichten-Weckruf fragte die Box nicht nach ihrer Post');
        }
        await new Promise((r) => setTimeout(r, 15_500));
      }
      throw new Error('der Nachrichten-Weckruf kam nicht beim Hörer der Seite an');
    });
  },
});

/**
 * 5984ci (card 4 4.89, 4.85): the waiting chat signals and the history restore,
 * as the core on this device decides them. A correction and a deletion wait
 * once per message, with only the newest correction kept; „delete for both“
 * of a whole chat goes only on a 1:1 chat, and an old mark is moved into the
 * travelling queue once. A receipt clears a signal only on a line with a
 * target. The six queues are swept in their fixed order. A history restore is
 * asked only in an empty 1:1 chat, carries at most 200 messages and stands
 * for 7 days. Only made-up rooms (`testlauf-…`) are asked about; nothing is
 * stored or sent.
 */
const signalQueues = scenarioOf({
  id: 'chat.signal-queues',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const n = `testlauf-${newNonce()}`;
    const pair = `${n}-a:${n}-b`;
    await ctx.step('edit', async () => {
      if (chatSignalKeep('edit') !== 'message') throw new Error('a correction does not wait once per message');
      if (chatSignalWrite(1, 1)) throw new Error('a removal that took nothing away still writes');
      if (!chatSignalWrite(2, 1)) throw new Error('a removal that took a correction away does not write');
    });
    await ctx.step('delete', async () => {
      if (chatSignalKeep('delete') !== 'message') throw new Error('a deletion does not wait once per message');
      const order = chatSignalQueues().join(',');
      if (order !== 'edit,delete,clear,restore-ask,restore-grant,resync') throw new Error(`the queues are swept as ${order}`);
      if (chatSignalAckGate({ ids: 1, target: false })) throw new Error('a receipt clears on a line without a target');
      if (!chatSignalAckGate({ ids: 1, target: true }) || chatSignalAckGate({ ids: 0, target: true })) throw new Error('the receipt gate is wrong');
    });
    await ctx.step('clear', async () => {
      if (!chatSignalClearMay(pair)) throw new Error('„delete for both“ is refused in a 1:1 chat');
      if (chatSignalClearMay(`${n}-group`)) throw new Error('„delete for both“ of a whole chat goes in a group');
      if (chatSignalKeep('clear') !== 'line') throw new Error('a second „delete for both“ does not replace the first');
      if (chatSignalMove({ target: true, marked: true, pending: false }) !== 'lay') throw new Error('an old mark is not laid into the queue');
      if (chatSignalMove({ target: true, marked: true, pending: true }) !== 'unmark') throw new Error('an old mark already in the queue is laid twice');
      if (chatSignalMove({ target: false, marked: true, pending: false }) !== 'skip') throw new Error('an old mark of an unknown room is moved');
    });
    await ctx.step('restore', async () => {
      if (RESTORE_LIMITS.maxMessages !== 200) throw new Error(`a restore carries ${RESTORE_LIMITS.maxMessages} messages, not 200`);
      if (RESTORE_LIMITS.ttlMs !== 7 * 24 * 60 * 60 * 1000) throw new Error('a restore request does not stand 7 days');
      if (!canAskForHistory(pair)) throw new Error('an empty 1:1 chat may not ask for its history');
      if (canAskForHistory(`${n}-group`)) throw new Error('a group may ask for a history');
      if (buildRestorePackets(pair).length) throw new Error('an empty chat gives restore packets');
      if (chatSignalKeep('restore-ask') !== 'line' || chatSignalKeep('restore-grant') !== 'line') throw new Error('a newer ask or yes does not replace the older');
    });
  },
});

/**
 * 5595d (card 0 0.1.111): a file on its way into a chat, as the receiving
 * device keeps it — its kind, the bar running and stopped after 20 s without a
 * piece, a piece never running back, a second head (another of the sender's
 * devices) staying one bubble at the furthest point, and the bubble going
 * when the file is handed over. The rules are the core's (card App part
 * `incoming`); this runs them in the build the device carries. Only a made-up
 * chat (`testlauf-…`) gets bubbles — no real chat shows them — and they are
 * ended in every case. Nothing is sent.
 */
const incomingTransfer = scenarioOf({
  id: 'chat.incoming-transfer',
  timeoutMs: 10_000,
  async run(ctx) {
    const room = `testlauf-${newNonce()}`;
    const lineA = `${room}|a`;
    const lineB = `${room}|b`;
    const t0 = 1_600_000_000_000;
    const MB = 1024 * 1024;
    const tr = (k: string, o?: Record<string, unknown>) => `${k}:${JSON.stringify(o ?? {})}`;
    try {
      await ctx.step('kind', async () => {
        const seen = [
          transferKind('image/png', 'a.png'), transferKind('audio/ogg', 'x'), transferKind(undefined, 'Voice.webm'),
          transferKind('video/mp4', 'v.mp4'), transferKind('application/pdf', 'b.pdf'), transferKind('İmage/png', 'c.png'),
        ].join(',');
        if (seen !== 'image,voice,voice,video,file,file') throw new Error(`die Arten lauten ${seen}`);
        if (transferNumbers().stallMs !== 20_000) throw new Error(`angehalten nach ${transferNumbers().stallMs} ms statt 20 s`);
      });
      await ctx.step('running', async () => {
        startTransfer({ chatRoomId: room, msgId: 'm1', lineKey: lineA, kind: 'file', fileName: 'b.pdf', senderName: 'Test', size: 10 * MB, totalChunks: 10 }, t0);
        progressTransfer(lineA, 4, t0 + 1_000);
        progressTransfer(lineA, 2, t0 + 2_000);
        const [b] = transfersFor(room);
        if (!b) throw new Error('nach dem Kopf der Datei steht keine Blase');
        if (b.received !== 4) throw new Error(`ein späteres Stück setzte den Stand auf ${b.received} zurück`);
        if (transferPercent(b) !== 40 || transferredBytes(b) !== 4 * MB) throw new Error(`der Stand liest ${transferPercent(b)} % / ${transferredBytes(b)} B statt 40 % / 4 MB`);
        const label = transferLabel(tr, b, t0 + 2_000);
        if (!label.startsWith('kreis.momentMediaTransferring:')) throw new Error(`die laufende Blase sagt ${label}`);
      });
      await ctx.step('stalled', async () => {
        const [b] = transfersFor(room);
        if (isTransferStalled(b, t0 + 2_000 + 19_999)) throw new Error('nach knapp 20 s ohne Stück steht schon „Angehalten"');
        if (!isTransferStalled(b, t0 + 2_000 + 20_000)) throw new Error('nach 20 s ohne Stück steht nicht „Angehalten"');
        const label = transferLabel(tr, b, t0 + 25_000);
        if (!label.startsWith('chat.transit.stalled:')) throw new Error(`die angehaltene Blase sagt ${label}`);
        progressTransfer(lineA, 5, t0 + 26_000);
        if (isTransferStalled(transfersFor(room)[0], t0 + 26_000)) throw new Error('ein neues Stück bringt „Wird übertragen" nicht zurück');
      });
      await ctx.step('second-head', async () => {
        startTransfer({ chatRoomId: room, msgId: 'm1', lineKey: lineB, kind: 'file', fileName: 'b.pdf', senderName: 'Test', size: 10 * MB, totalChunks: 10, received: 3 }, t0 + 27_000);
        const list = transfersFor(room);
        if (list.length !== 1) throw new Error(`dieselbe Datei von einem zweiten Gerät steht ${list.length}-mal da`);
        if (list[0].received !== 5) throw new Error(`der zweite Kopf setzte den Stand auf ${list[0].received} statt beim weitesten Punkt 5 zu bleiben`);
      });
      await ctx.step('end', async () => {
        endTransfer(lineB);
        if (transfersFor(room).length) throw new Error('nach der Übergabe steht die Blase noch');
      });
    } finally {
      endTransfer(lineA);
      endTransfer(lineB);
    }
  },
});

/**
 * 3505: every house on this device is offered to the own devices — the pot
 * `own_house` travels (device sync and Nest), and after a scan each house's
 * current state stands in it. The other half (a sibling takes it, a leave
 * clears the house there) needs a second device of this account; the test
 * world has none — card 6.140 P151–P154 runs it on two linked devices.
 */
const houseMirror = scenarioOf({
  id: 'connection.house-mirror',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('travels', async () => {
      if (!ownHouseTravels()) throw new Error('die Häuser bleiben auf diesem Gerät (Topf own_house reist nicht)');
    });
    await ctx.step('entries', async () => {
      scanOwnHouses();
      const missing = housesNotMirrored();
      if (missing.length) throw new Error(`nicht an die eigenen Geräte angeboten: ${missing.join(', ')}`);
    });
  },
});

/**
 * 3510ae: the founder's duties run on the device of the founder's account that
 * is there — the oldest own device present acts, every other founder device
 * leaves it to that one (founder-acting.ts). Checked here on this device with
 * its live election order and the own devices the device sync sees: for each
 * house it founded (or a sibling of it founded) it acts exactly when no older
 * own device is present; for a house of someone else it never acts. The other
 * half — the main device off, the second admits a member who gets the house —
 * needs two linked devices of one account, which the test world has not:
 * `tests/house-second-device.spec.ts` („3510ae") runs it in the rig, card 6.73
 * P160 on two real devices.
 */
const founderDevices = scenarioOf({
  id: 'connection.founder-devices',
  timeoutMs: 20_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const order = getOwnDeviceOrder();
    const present = new Set(getDeviceSync().presentOwnDeviceIds());
    const olderPresent = order.length > 0 && order.includes(identity.deviceId)
      && order.slice(0, order.indexOf(identity.deviceId)).some((id) => present.has(id));
    const houses = loadSpaces().filter((s) => !isSpaceDead(s.id));
    await ctx.step('own-houses', async () => {
      for (const s of houses.filter((h) => isFounderDevice(h, identity))) {
        const acts = actsForFounder(s, identity);
        if (order.length > 0 && acts === olderPresent) {
          throw new Error(`„${s.name}": ${acts ? 'handelt, obwohl ein älteres eigenes Gerät da ist' : 'handelt nicht, obwohl kein älteres eigenes Gerät da ist'}`);
        }
      }
    });
    await ctx.step('other-houses', async () => {
      const wrong = houses.filter((h) => !isFounderDevice(h, identity) && actsForFounder(h, identity));
      if (wrong.length) throw new Error(`handelt für fremde Häuser: ${wrong.map((h) => h.name).join(', ')}`);
    });
  },
});

/**
 * 3461bl: a picture to a partner device, which answers it — sent, carried,
 * arrived. 4073: a partner still on another build gets a second wait (it is
 * reloading for the new code), so the run may last up to 5 minutes.
 */
const picture = scenarioOf({
  id: 'media.picture',
  timeoutMs: 30_000 + RECEIPT_WAIT_MS + RECEIPT_RELOAD_WAIT_MS,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const name = testFileName('media.picture', nonce);
    await ctx.step('send', () => sendTestPicture(p.deviceId, name));
    await ctx.step('receipt', async () => {
      try {
        await waitForReceipt(p, nonce, ctx.signal, `${p.role} hat das Bild nicht bestätigt`);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        throw new Error(`${err instanceof Error ? err.message : String(err)}${await pictureArrivalNote(p.deviceId, [name])}`);
      }
    });
  },
});

/**
 * 3613: „Videos in Momenten auch über mobile Daten laden" — the rule the
 * switch sets, decided as on this device, and the words of the switch and of
 * the bar after „Video laden". The stored switch is only read: turning it
 * here would release held videos on a real device.
 */
const momentVideoCellular = scenarioOf({
  id: 'media.moment-video-cellular',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const MB = 1024 * 1024;
      const off = decideMomentMediaReceive({ kind: 'video', bytes: 5 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: false });
      const on = decideMomentMediaReceive({ kind: 'video', bytes: 5 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: true });
      const big = decideMomentMediaReceive({ kind: 'video', bytes: 300 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: true });
      if (off !== 'cellular' || on !== 'take' || big !== 'size') throw new Error(`off ${off}, on ${on}, above the value ${big}`);
      if (typeof loadVideoOnCellular() !== 'boolean') throw new Error('the stored switch does not read');
    });
    await ctx.step('words', async () => {
      for (const key of ['settings.autoFetch.videoCellular', 'kreis.momentMediaAskedBar']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 5230 (card 11 11.9 „Audio — the third medium", P125): an audio in a moment
 * on this device, without a person. `pick` — a voice file without a type is
 * known by its ending (.opus, .m4a, .mp3) and a moment takes it as audio; a
 * PDF, a ZIP and a file nobody can name are refused, .webm stays video;
 * `strip` — a messenger's Opus voice message loses its place and device in the
 * door every moment goes through, its sound and its pages stay; `length` — a
 * 1.5 s WAV gives its length the way an audio tile reads it („0:02");
 * `receive` — an audio within the value comes on mobile data even when videos
 * may not, above the value it waits like a video; `words` — the sheet's menu,
 * the refusal and the player have their text. Every file is built in memory;
 * nothing is stored or sent.
 */
const momentAudio = scenarioOf({
  id: 'media.moment-audio',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('pick', async () => {
      for (const name of ['Sprachnachricht.opus', 'Oma.m4a', 'Lied.mp3']) {
        const mime = pickedFileMime({ type: '', name });
        if (momentPickKind(mime) !== 'audio') throw new Error(`${name} without a type reads as ${mime || 'nothing'}, a moment does not take it as audio`);
      }
      for (const name of ['Rechnung.pdf', 'Fotos.zip', 'ohne-endung']) {
        const mime = pickedFileMime({ type: '', name });
        if (momentPickKind(mime) !== null) throw new Error(`${name} reads as ${mime} and a moment would take it`);
      }
      if (momentPickKind(pickedFileMime({ type: '', name: 'Clip.webm' })) !== 'video') throw new Error('a .webm is no longer a video');
    });
    await ctx.step('strip', async () => {
      const raw = new File([testOpusWithPlace()], 'Sprachnachricht.opus', { type: 'audio/ogg' });
      const out = new Uint8Array(await (await stripMediaMetadata(raw)).arrayBuffer());
      const text = new TextDecoder('latin1').decode(out);
      if (text.includes(TEST_OPUS_PLACE) || text.includes('DEVICE=Pixel')) throw new Error('the voice message still carries its place and device after the strip');
      if (!text.includes('OpusHead') || !text.includes(TEST_OPUS_SOUND)) throw new Error('the strip took the head or the sound of the voice message');
    });
    await ctx.step('length', async () => {
      const el = new Audio();
      el.preload = 'metadata';
      try {
        const seconds = await new Promise<number>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('the audio element read no length within 8 s (no loadedmetadata)')), 8_000);
          el.onloadedmetadata = () => { clearTimeout(timer); void resolveMediaDuration(el).then(resolve); };
          el.onerror = () => { clearTimeout(timer); reject(new Error(`this device cannot read a WAV (media error ${el.error?.code ?? '?'})`)); };
          el.src = testWavDataUrl(1.5);
        });
        if (!(seconds > 1.3 && seconds < 1.7)) throw new Error(`a 1.5 s audio read as ${seconds} s`);
      } finally {
        el.onloadedmetadata = null;
        el.onerror = null;
        el.removeAttribute('src');
      }
    });
    await ctx.step('receive', async () => {
      const MB = 1024 * 1024;
      const small = decideMomentMediaReceive({ kind: 'audio', bytes: 5 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: false });
      const big = decideMomentMediaReceive({ kind: 'audio', bytes: 300 * MB }, { cellular: false, limit: 200 * MB, videoOnCellular: false });
      if (small !== 'take' || big !== 'size') throw new Error(`a small audio on mobile data: ${small}, one above the value: ${big}`);
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.composePick', 'kreis.composePickPhotoVideo', 'kreis.composePickAudio', 'kreis.composeRemoveAudio', 'kreis.momentFileNotFit', 'kreis.momentAudioFailed', 'kreis.momentAudioAria']) {
        const text = i18n.t(key, { author: 'Test' });
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 4949k (cards 11.8, 11.9): Einstellungen › Kreis as read on this device —
 * nothing is switched, so a real device keeps its own choices. `keep`: the
 * stored rule reads, and its mode is what the page's two switches show
 * (space = space/both, age = age/both; both off = all); `receive`, `sharing`:
 * the switches read, and a child never has „Ort mitschicken" on (3444);
 * `transfer`: the Kreis Vorrang is one of the three; `on-this-day`,
 * `hidden`: the switch and both lists read in their form; `words`: the
 * group heads and rows of Fassung 2 have their text, the dropped sentences
 * are gone.
 */
const kreisSettings = scenarioOf({
  id: 'media.kreis-settings',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('keep', async () => {
      const rule = loadMomentKeepRule();
      if (!['all', 'space', 'age', 'both'].includes(rule.mode)) throw new Error(`the mode reads ${rule.mode}`);
      const space = rule.mode === 'space' || rule.mode === 'both';
      const age = rule.mode === 'age' || rule.mode === 'both';
      const back = space && age ? 'both' : space ? 'space' : age ? 'age' : 'all';
      if (back !== rule.mode) throw new Error(`the two switches give ${back}, the rule says ${rule.mode}`);
      if (!(MOMENT_KEEP_FREE_GB as readonly number[]).includes(rule.freeGb)) throw new Error(`the free space reads ${rule.freeGb}`);
      if (!(MOMENT_KEEP_AGES as readonly string[]).includes(rule.age)) throw new Error(`the age reads ${rule.age}`);
      for (const [id, v] of Object.entries(rule.groups)) {
        if (!(MOMENT_KEEP_GROUP_CHOICES as readonly string[]).includes(v)) throw new Error(`group ${id} reads ${v}`);
      }
    });
    await ctx.step('receive', async () => {
      if (typeof loadOriginalAlways() !== 'boolean') throw new Error('„Original immer holen" does not read');
      if (typeof loadTakeTags() !== 'boolean') throw new Error('„Stichwörter von anderen annehmen" does not read');
    });
    await ctx.step('sharing', async () => {
      if (typeof loadKeepSmallDefault() !== 'boolean') throw new Error('„Bleibt klein" does not read');
      if (typeof loadGiveTags() !== 'boolean') throw new Error('„Meine Stichwörter mitgeben" does not read');
      const place = loadSendPlaceDefault();
      if (typeof place !== 'boolean') throw new Error('„Ort mitschicken" does not read');
      if (isChildAccount() && place) throw new Error('a child has „Ort mitschicken" on');
    });
    await ctx.step('transfer', async () => {
      const kreis = getTransferPriority('kreis');
      if (!['sofort', 'normal', 'hintergrund'].includes(kreis)) throw new Error(`the Kreis priority reads ${kreis}`);
    });
    await ctx.step('on-this-day', async () => {
      if (typeof loadOnThisDayOn() !== 'boolean') throw new Error('„An diesem Tag zeigen" does not read');
      const never = loadOnThisDayHidden();
      if (!Array.isArray(never)) throw new Error('„Nie mehr zeigen" is no list');
      const odd = never.filter((h) => !['moment', 'album', 'day'].includes(h.kind));
      if (odd.length) throw new Error(`${odd.length} entries of „Nie mehr zeigen" have no kind the page shows`);
    });
    await ctx.step('hidden', async () => {
      const list = loadMomentsHidden();
      if (!Array.isArray(list.people) || !Array.isArray(list.periods)) throw new Error('„Ausgeblendet" does not read');
      const bad = list.periods.filter((p) => !/^\d{4}-\d{2}-\d{2}$/.test(p.from) || !/^\d{4}-\d{2}-\d{2}$/.test(p.to));
      if (bad.length) throw new Error(`${bad.length} hidden periods have no date form`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'kreis.settings.keepTitle', 'kreis.settings.keepSpaceSwitch', 'kreis.settings.keepAgeSwitch',
        'kreis.settings.keepNoCloud', 'kreis.settings.groupReceive', 'kreis.settings.takeTags',
        'kreis.settings.sharingTitle', 'kreis.settings.giveTags', 'kreis.settings.groupTransfer',
        'kreis.settings.transferRow', 'kreis.settings.onThisDayTitle', 'kreis.settings.nothing',
        'kreis.settings.hiddenTitle', 'kreis.settings.hiddenPeriodAdd',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      for (const gone of ['kreis.settings.keepWithCloud', 'kreis.settings.hiddenHint', 'kreis.settings.tagsBothOff']) {
        if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} is still there`);
      }
    });
  },
});

/**
 * 4118: the smiley button of the moment comment line opens the chat's emoji
 * picker — the lazily loaded module has to load on this device, and the
 * button and the line need their words. Nothing is written.
 * 4462: the chunk load names itself after EMOJI_PICKER_WAIT_MS together with
 * a plain health GET — a Safari whose line to the server stood still only
 * said „timed out after 15000 ms".
 */
const EMOJI_PICKER_WAIT_MS = 10_000;
const momentCommentEmoji = scenarioOf({
  id: 'media.moment-comment-emoji',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('picker', async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void httpProbe(VIRTUAL_SERVER, 3_000).then((probe) => reject(new Error(`der Emoji-Picker lud nicht (${EMOJI_PICKER_WAIT_MS / 1000} s gewartet); ${probe}`)));
        }, EMOJI_PICKER_WAIT_MS);
      });
      let picker: typeof import('@/app/components/EmojiPicker');
      try {
        picker = await Promise.race([import('@/app/components/EmojiPicker'), late]);
      } finally {
        clearTimeout(timer);
      }
      if (typeof picker.default !== 'function') throw new Error('the emoji picker did not load');
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.emoji.insert', 'kreis.commentPlaceholder', 'kreis.commentSend']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 5196 (card 11 11.9): „Moment teilen" › „Aufnehmen" › Sprachnachricht on this
 * device — the microphone opens, a short recording comes back as an audio the
 * moment takes (`momentPickKind` says `audio`), and the microphone is let go
 * again; a cancelled one keeps nothing. Needs the microphone capability; a
 * refused permission is red with the sentence the sheet shows. Nothing is
 * stored or sent: the recording stays in this step's memory.
 */
const momentCapture = scenarioOf({
  id: 'media.moment-capture',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('record', async () => {
      // 5376: the test benches' microphones are virtual and silent (Linux VM:
      // „KZ Testmikrofon", a null source) — 1.5 s of silence is under the
      // chat's 1000-byte bound there, so this step only asks for bytes at all.
      const recorder = await openVoiceRecorder(1);
      if (!recorder) throw new Error(`the microphone did not open: ${i18n.t('kreis.composeMicError')}`);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const blob = await recorder.stop();
      if (!blob) throw new Error('1.5 s of recording handed back no bytes at all');
      if (momentPickKind(blob.type) !== 'audio') throw new Error(`the recording is ${blob.type || 'without a type'}, a moment does not take it as audio`);
    });
    await ctx.step('cancel', async () => {
      const recorder = await openVoiceRecorder();
      if (!recorder) throw new Error(`the microphone did not open: ${i18n.t('kreis.composeMicError')}`);
      recorder.cancel();
      const after = await recorder.stop();
      if (after) throw new Error('a cancelled recording still handed back an audio');
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.composeCapture', 'kreis.composeCapturePhoto', 'kreis.composeCaptureVideo', 'kreis.composeCaptureVoice', 'kreis.composeStopRecording', 'kreis.composeMicError', 'chat.recording.cancel', 'chat.recording.running']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 5365 (card 11 11.9, card 4 4.74): „Neuer Moment" › „Aufnehmen" › Foto / Video
 * on a device without a camera app, and the chat's camera — the app's own
 * viewfinder (`CameraViewfinder`, `useCameraCapture`). `here` — the device
 * names a camera (`enumerateDevices`), the menu's condition; `photo` — the
 * camera opens with video only, the shown frame comes back at most
 * PHOTO_MAX_EDGE and a moment takes it as a photo, the camera is let go;
 * `video` — camera and microphone open, 1.5 s recorded in this engine's type
 * hand back bytes a moment takes as a video; `refusal` — each refusal name
 * gets its sentence (design 5365f). Nothing is stored or sent.
 */
const momentCamera = scenarioOf({
  id: 'media.moment-camera',
  timeoutMs: 30_000,
  async run(ctx) {
    const live = async (stream: MediaStream): Promise<HTMLVideoElement> => {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const until = Date.now() + 8_000;
      while (!video.videoWidth && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
      return video;
    };
    const open = async (mode: 'photo' | 'video'): Promise<MediaStream> => {
      try {
        return await navigator.mediaDevices.getUserMedia(cameraConstraints(mode));
      } catch (err) {
        throw new Error(`the camera did not open (${err instanceof Error ? err.name : String(err)}): ${i18n.t(cameraRefusalKey(err, mode))}`);
      }
    };
    await ctx.step('here', async () => {
      if (!(await hasVideoInput())) throw new Error('enumerateDevices names no videoinput — the menu would offer no Foto/Video');
    });
    await ctx.step('photo', async () => {
      const stream = await open('photo');
      try {
        if (stream.getAudioTracks().length > 0) throw new Error('the photo camera opened the microphone too');
        const video = await live(stream);
        const canvas = grabPhotoFrame(video);
        if (!canvas) throw new Error('the viewfinder showed no frame in 8 s');
        if (Math.max(canvas.width, canvas.height) > PHOTO_MAX_EDGE) throw new Error(`the photo is ${canvas.width}×${canvas.height}, above ${PHOTO_MAX_EDGE}`);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
        if (!blob || blob.size === 0) throw new Error('the frame gave no JPEG');
        if (momentPickKind(blob.type) !== 'photo') throw new Error(`the photo is ${blob.type}, a moment does not take it as a photo`);
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
      if (stream.getTracks().some((track) => track.readyState !== 'ended')) throw new Error('the camera stayed on after closing');
    });
    await ctx.step('video', async () => {
      if (typeof MediaRecorder === 'undefined') throw new Error('this WebView has no MediaRecorder');
      const stream = await open('video');
      const mime = cameraRecorderMime();
      try {
        if (stream.getAudioTracks().length === 0) throw new Error('the video camera did not open the microphone');
        let recorder: MediaRecorder;
        try { recorder = new MediaRecorder(stream, { mimeType: mime }); } catch { recorder = new MediaRecorder(stream); }
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
        recorder.start(250);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        recorder.stop();
        await stopped;
        const type = (recorder.mimeType || mime).split(';')[0];
        const blob = new Blob(chunks, { type });
        if (blob.size === 0) throw new Error(`1.5 s of video in ${type} handed back no bytes at all`);
        if (momentPickKind(type) !== 'video') throw new Error(`the recording is ${type}, a moment does not take it as a video`);
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
    });
    await ctx.step('refusal', async () => {
      const cases: Array<[string, 'photo' | 'video', string]> = [
        ['NotAllowedError', 'photo', 'kreis.cameraRefusedPhoto'],
        ['NotAllowedError', 'video', 'kreis.cameraRefusedVideo'],
        ['NotReadableError', 'video', 'kreis.cameraBusy'],
        ['NotFoundError', 'photo', 'kreis.cameraNotFound'],
      ];
      for (const [name, mode, key] of cases) {
        const got = cameraRefusalKey(new DOMException('test', name), mode);
        if (got !== key) throw new Error(`${name} (${mode}) gives ${got}, expected ${key}`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.composeCapturePhoto', 'kreis.composeCaptureVideo', 'kreis.composeStopRecording', 'kreis.cameraStartRecording', 'kreis.cameraRefusedPhoto', 'kreis.cameraRefusedVideo', 'kreis.cameraBusy', 'kreis.cameraNotFound', 'chat.camera.capture', 'chat.recording.cancel', 'chat.recording.running', 'common.close']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 5365l (CEO 5365l, card 4 4.74): the chat's camera — Plus › Kamera opens the
 * shared viewfinder (`CameraViewfinder`) on `cameraConstraints('photo')`, the
 * shutter takes the frame with `grabPhotoFrame` and the photo goes to the
 * contact through `fanOutFile`, the 1:1 chat's send path. `open` — video
 * only, no microphone; `shot` — the frame at most PHOTO_MAX_EDGE, a JPEG, the
 * camera let go; `partner`, `send`, `receipt` — the photo goes out and the
 * partner confirms it. What goes out is the frame drawn down to 64 px: the
 * test webcams stand in a home, and a recognisable room is no test datum.
 */
const CHAT_CAMERA_SENT_EDGE = 64;
const chatCamera = scenarioOf({
  id: 'media.chat-camera',
  timeoutMs: 40_000 + RECEIPT_WAIT_MS + RECEIPT_RELOAD_WAIT_MS,
  async run(ctx) {
    let stream: MediaStream | null = null;
    let jpeg = '';
    try {
      await ctx.step('open', async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia(cameraConstraints('photo'));
        } catch (err) {
          throw new Error(`the camera did not open (${err instanceof Error ? err.name : String(err)}): ${i18n.t('chat.camera.openFailed')}`);
        }
        if (stream.getAudioTracks().length > 0) throw new Error('the chat camera opened the microphone too');
      });
      await ctx.step('shot', async () => {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        const until = Date.now() + 8_000;
        while (!video.videoWidth && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
        const frame = grabPhotoFrame(video);
        if (!frame) throw new Error('the viewfinder showed no frame in 8 s');
        if (Math.max(frame.width, frame.height) > PHOTO_MAX_EDGE) throw new Error(`the photo is ${frame.width}×${frame.height}, above ${PHOTO_MAX_EDGE}`);
        const small = document.createElement('canvas');
        const scale = CHAT_CAMERA_SENT_EDGE / Math.max(frame.width, frame.height);
        small.width = Math.max(1, Math.round(frame.width * scale));
        small.height = Math.max(1, Math.round(frame.height * scale));
        small.getContext('2d')?.drawImage(frame, 0, 0, small.width, small.height);
        const url = small.toDataURL('image/jpeg', 0.85);
        if (!url.startsWith('data:image/jpeg;base64,')) throw new Error('the frame gave no JPEG');
        jpeg = url.split(',')[1];
      });
    } finally {
      (stream as MediaStream | null)?.getTracks().forEach((track) => track.stop());
    }
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const name = testFileName('media.chat-camera', nonce);
    await ctx.step('send', () => sendTestPicture(p.deviceId, name, jpeg, 'image/jpeg'));
    await ctx.step('receipt', async () => {
      try {
        await waitForReceipt(p, nonce, ctx.signal, `${p.role} hat das Kamerafoto nicht bestätigt`);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        throw new Error(`${err instanceof Error ? err.message : String(err)}${await pictureArrivalNote(p.deviceId, [name])}`);
      }
    });
  },
});

/**
 * 5438c (card 4 4.63, card 6 6.24, card 12 12.4): the voice recorders of the
 * 1:1 chat (`ChatScreen` `startRecording`), the house chat (`SpacesScreen`
 * `startRecording`) and the diary (`useVoiceRecorder`) open the microphone the
 * same way since 5438 — `getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS })` and
 * `new MediaRecorder(stream, { mimeType: voiceRecorderMime() })`, `start()`
 * without a slice. `type` — this engine records the type they ask for (Linux
 * WebKitGTK offers only MP4; the house chat asked WebM there until 5438);
 * `record` — 1.5 s that way hand back bytes of that type (WebKitGTK gave 0
 * bytes from a microphone without a sample rate before the wish). The test
 * benches' microphones are silent, so only bytes at all are asked, not the
 * 1000-byte bound. Nothing is stored or sent; the microphone is let go.
 */
const voiceRecorders = scenarioOf({
  id: 'media.voice-recorders',
  timeoutMs: 20_000,
  async run(ctx) {
    const mime = voiceRecorderMime();
    await ctx.step('type', async () => {
      if (typeof MediaRecorder === 'undefined') throw new Error('this WebView has no MediaRecorder');
      if (!MediaRecorder.isTypeSupported(mime)) throw new Error(`this engine does not record ${mime}, the type the recorders ask for`);
    });
    await ctx.step('record', async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS });
      } catch (err) {
        throw new Error(`the microphone did not open: ${err instanceof Error ? err.name : String(err)}`);
      }
      try {
        const recorder = new MediaRecorder(stream, { mimeType: mime });
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
        recorder.start();
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        recorder.stop();
        await stopped;
        const blob = new Blob(chunks, { type: mime });
        const rate = stream.getAudioTracks()[0]?.getSettings().sampleRate ?? 0;
        if (blob.size === 0) throw new Error(`1.5 s of recording in ${mime} handed back no bytes at all (microphone rate ${rate})`);
        const took = (recorder.mimeType || mime).split(';')[0];
        if (took !== mime.split(';')[0]) throw new Error(`the recorder took ${took}, asked was ${mime}`);
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.recording.cancel', 'chat.recording.running', 'spaces.recording', 'spaces.recordingNotKept', 'spaces.sendLineDownRecording', 'diary.voiceAria', 'diary.voiceRetry', 'diary.voiceTooShort']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 4006 (card 11 11.20): the group attachments' record half runs in the core —
 * the head of an attachment on the line is read in its form only (a head of
 * four billion pieces or a foreign id lays no buffer), the sender is bound to
 * the line's peer and to the group's members, and a line's queue takes an
 * attachment once and lets it go again. Test ids only: the queue entry goes
 * on a line of its own and leaves with the step, the orphan record is not
 * touched, nothing leaves the device.
 */
const groupAttachment = scenarioOf({
  id: 'media.group-attachment',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const id = 'att-0000000000000000000a';
    const head = { _t: 'attachment_start', senderDeviceId: 'testlauf-a', attachmentId: id, mime: 'image/jpeg', groupId: 'testlauf-gruppe', totalChunks: 3 };
    await ctx.step('head', async () => {
      const read = parseAttachmentStart(head);
      if (read?.attachmentId !== id || read.totalChunks !== 3) throw new Error(`the head reads as ${JSON.stringify(read)}`);
      if (parseAttachmentStart({ ...head, totalChunks: 4e9 }) !== null) throw new Error('a head of four billion pieces was taken');
      if (parseAttachmentStart({ ...head, attachmentId: '../x' }) !== null) throw new Error('a head with a foreign id was taken');
    });
    await ctx.step('binding', async () => {
      if (isAttachmentSenderAdmitted(head, null)) throw new Error('a sender without a line was admitted');
      if (isAttachmentSenderAdmitted(head, 'testlauf-b')) throw new Error('a sender who is not the line\'s peer was admitted');
      if (isAttachmentSenderAdmitted(head, 'testlauf-a')) throw new Error('a sender of a group that is not here was admitted');
    });
    await ctx.step('queue', async () => {
      const room = 'testlauf-a:testlauf-b';
      try {
        if (!addAttachmentPending(room, { attachmentId: id, groupId: 'testlauf-gruppe' })) throw storeNotSaved('der Anhang in der Warteschlange', `aregoland_attachment_pending_${room}`);
        addAttachmentPending(room, { attachmentId: id, groupId: 'testlauf-gruppe' });
        const held = loadAttachmentPending(room).filter((x) => x.attachmentId === id).length;
        if (held !== 1) throw new Error(`the queue holds the attachment ${held} times`);
      } finally {
        removeAttachmentPending(room, id);
      }
      if (listAttachmentPendingRooms().includes(room)) throw new Error('the emptied line still has a queue');
    });
  },
});

/**
 * 4896 (card 10 10.7 „Patienten-Wolke", 10.66 „The Haus file to a member's
 * own cloud is carried since 4896"): a house file copied into a member's own
 * cloud. Made-up member keys only, nothing is sent, parked or filed.
 * `seal` — the copy sealed for a made-up member opens with that member's key
 * and holds exactly the file, and not with this device's key; `limits` — 100
 * MiB pass, one byte more does not; `gate` — a carried copy from a device that
 * shares no house with this one is refused and leaves nothing behind; `door`
 * (an own Nest with its line key entered, an identity that signs without a
 * touch) — the door for a member who holds no card of my Nest opens only with
 * that member's key, names exactly my Nest and its line key, and its signature
 * is this device's and holds for nothing changed.
 */
const memberCopy = scenarioOf({
  id: 'media.member-copy',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const memberJwk = { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y };
    const memberKey = { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, d: priv.d };
    const member = await deriveDeviceIdFromJwk(memberJwk);
    const unb64 = (t: string) => { const bin = atob(t); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
    await ctx.step('seal', async () => {
      const file = new TextEncoder().encode('testlauf 4896 Befund');
      const sealed = await encryptForRecipient(member, memberJwk, file.slice().buffer);
      const opened = new Uint8Array(await decryptFromSender(memberKey, member, sealed));
      if (new TextDecoder().decode(opened) !== 'testlauf 4896 Befund') throw new Error('die Kopie hält nicht genau die Datei');
      let mine = true;
      try { const own = getOpeningKey(me); if (!own) throw new Error('none'); await decryptFromSender(own, me.deviceId, sealed); } catch { mine = false; }
      if (mine) throw new Error('die Kopie für das Mitglied ließ sich mit dem Schlüssel dieses Geräts öffnen');
    });
    await ctx.step('limits', async () => {
      if (!crossOwnerRules.fileFits(100 * 1024 * 1024)) throw new Error('eine Datei von 100 MiB wurde abgelehnt');
      if (crossOwnerRules.fileFits(100 * 1024 * 1024 + 1)) throw new Error('eine Datei über 100 MiB ging durch');
    });
    await ctx.step('gate', async () => {
      const deliveryId = `testlauf-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const copy = new Blob([new Uint8Array(64)]);
      const offer = { kind: 'cross-owner-delivery', op: 'offer', space_id: 'testlauf-haus', deliveryId, sourceSpaceFileId: 'testlauf', encName: '', encSourceSpaceName: '', mimeType: 'application/pdf', plaintextSize: 1, totalBytes: copy.size };
      const got = await takeCarriedCrossOwnerCopy(offer, member, copy);
      if (got !== 'refused') throw new Error(`eine Kopie von einem Gerät ohne gemeinsames Haus wurde nicht abgelehnt (${got})`);
      if (crossOwnerRules.isReceived(deliveryId)) throw new Error('die abgelehnte Kopie steht als abgelegt da');
    });
    const card = getOwnNestCard();
    const notHere = !card?.line?.key ? 'no own Nest with its line key entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : null;
    if (notHere) { ctx.skip('door', notHere); return; }
    await ctx.step('door', async () => {
      const door = await buildNestDoor({ target: member, targetJwk: memberJwk, space: 'testlauf-haus' });
      if (!door) throw new Error('mit eigenem Nest wurde keine Tür gebaut');
      let mine = true;
      try { const own = getOpeningKey(me); if (!own) throw new Error('none'); await decryptFromSender(own, me.deviceId, new Blob([unb64(door)])); } catch { mine = false; }
      if (mine) throw new Error('die Tür ließ sich mit dem Schlüssel dieses Geräts öffnen');
      const f = JSON.parse(new TextDecoder().decode(await decryptFromSender(memberKey, member, new Blob([unb64(door)])))) as Record<string, string>;
      if (f.to !== member || f.nest !== card!.nestId || f.line !== card!.line!.key || f.space !== 'testlauf-haus') throw new Error('die Tür nennt nicht genau mein Nest, seinen Schlüssel und das Mitglied');
      const data = { to: f.to, from: me.deviceId, nest: f.nest, x: f.x, y: f.y, line: f.line, space: f.space, at: f.at };
      if (!(await verifyData(me.publicKeyJwk, f.sig, nestDoorSignedData(data)))) throw new Error('die Unterschrift über die Tür hält nicht');
      if (await verifyData(me.publicKeyJwk, f.sig, nestDoorSignedData({ ...data, space: 'testlauf-anderes-haus' }))) throw new Error('die Unterschrift hielt für ein anderes Haus');
    });
  },
});

/**
 * 4352c (card 0 0.79 „The file queue in the pot"): a sister device fetches the
 * bytes of a waiting file and files them only if they match the ORDER.
 * `match`: made-up bytes against a made-up order — the right size and hash
 * pass, a wrong hash and an order naming neither do not. `ask` (app with the
 * byte mesh running and an own device reachable): the own devices are asked
 * for a made-up medium nobody holds — the answer is „none", within the idle
 * time, and nothing is filed here.
 */
const fileOrders = scenarioOf({
  id: 'media.file-orders',
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('match', async () => {
      const bytes = new TextEncoder().encode('testlauf 4352c');
      const blob = new Blob([bytes]);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      if (!(await matchesOrder({ size: bytes.length, hash }, blob))) throw new Error('die passenden Bytes wurden abgelehnt');
      if (await matchesOrder({ size: bytes.length, hash: '0'.repeat(64) }, blob)) throw new Error('Bytes mit fremder Prüfsumme gingen durch');
      if (await matchesOrder({}, blob)) throw new Error('ein Auftrag ohne Größe und Prüfsumme ging durch');
    });
    const t = getNestByteTransport();
    if (!t.isRunning() || !t.hasReachableOwnDevice()) return;
    await ctx.step('ask', async () => {
      const made = `cm-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const got = await t.fetchHeldMediaBlob(made);
      if (got) throw new Error('ein eigenes Gerät lieferte Bytes für ein erfundenes Medium');
      if (await getChatMediaBlob(made)) throw new Error('hier liegt etwas unter dem erfundenen Medium');
    });
  },
});

/**
 * 4355a (card 0 0.79 „What my Nest carries", card 10 10.66 „The Nest is a
 * device"): the packet a waiting order carries for my Nest. `none`: nothing is
 * carried to this device itself or on a line that is not of my own identity.
 * With an own Nest entered and an identity that signs without a touch:
 * `seal` — a packet for a made-up device (a fresh key, never stored) opens
 * only with that device's key, names that device and holds exactly the packet;
 * the signature over it is this device's; `tamper` — the same signature does
 * not hold for a changed packet or another target. `transit` (4355w, 10.65,
 * on every device): a made-up waiting file of this device goes up to an
 * in-memory Nest once, named under its order's id in the hidden folder; it
 * comes back for its hash and not for another; once its order is gone the
 * entry goes and the Nest frees the bytes — what to put up and take out is
 * this device's core (`transitPlan`). Nothing is sent, nothing is parked.
 */
/** 4355w: one waiting file through a made-up Nest held in memory (the folder door's shape, 10.64/10.65). */
async function transitRound(me: string): Promise<void> {
  const objects = new Map<string, Blob>();
  const folder = new Map<string, { path: string; hash: string; size: number; mtime: number }>();
  const named = (h: string) => [...folder.values()].some((e) => e.hash === h);
  const hex = async (b: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
  const t: TransitNest = {
    getEndpoints: () => [{ url: 'http://testlauf.nest' }] as unknown as ReturnType<TransitNest['getEndpoints']>,
    folderEntries: async (_u, id) => (id === TRANSIT_FOLDER_ID ? [...folder.values()].map((e) => ({ ...e })) : []) as never,
    folderUpload: async (_u, job) => { objects.set(job.hash, job.blob); return true; },
    folderChange: (async (_u: string, _id: string, patch: { put?: { path: string; hash: string; size: number; mtime: number }[]; remove?: string[] }) => {
      let put = 0; let removed = 0;
      for (const e of patch.put ?? []) if (objects.has(e.hash)) { folder.set(e.path, { ...e }); put++; }
      for (const p of patch.remove ?? []) if (folder.delete(p)) removed++;
      for (const h of [...objects.keys()]) if (!named(h)) objects.delete(h); // unnamed, unpinned → freed
      return { put, removed, missing: [], refused: [] };
    }) as unknown as TransitNest['folderChange'],
    folderDownload: async (_u, hash) => {
      const b = objects.get(hash);
      return b && (await hex(new Uint8Array(await b.arrayBuffer()))) === hash ? b : null;
    },
  };
  const bytes = new TextEncoder().encode(`testlauf 4355w ${Date.now()}`);
  const hash = await hex(bytes);
  const orderId = 'testlauf-b|testlauf-4355w';
  const order = { id: orderId, createdBy: me, order: { mediaId: 'testlauf-medium', hash, size: bytes.length, fileMime: 'text/plain' } } as unknown as DeliveryOrder;
  let gone = false;
  const pot = { fileOrders: () => [order], me: () => me, gone: (id: string) => gone && id === orderId, bytes: async () => new Blob([bytes]) };
  const first = await reconcileTransit(t, pot);
  if (first.put !== 1 || !folder.has(orderId)) throw new Error(`die wartende Datei ging nicht genau einmal unter ihrem Auftrag hoch (put ${first.put})`);
  const again = await reconcileTransit(t, pot);
  const sizes = () => ({ entries: folder.size, held: objects.size });
  if (again.put !== 0 || sizes().entries !== 1) throw new Error('eine zweite Runde legte die Datei noch einmal hoch');
  const back = await fetchTransitBytes(t, hash);
  if (!back || (await hex(new Uint8Array(await back.arrayBuffer()))) !== hash) throw new Error('die Bytes kamen für ihre Prüfsumme nicht zurück');
  if (await fetchTransitBytes(t, '0'.repeat(64))) throw new Error('für eine fremde Prüfsumme kamen Bytes');
  gone = true;
  const out = await reconcileTransit(t, pot);
  if (out.removed !== 1 || sizes().entries !== 0 || sizes().held !== 0) throw new Error('nach dem Empfang blieb der Eintrag oder die Datei im Nest');
}

const nestCarry = scenarioOf({
  id: 'connection.nest-carry',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    await ctx.step('none', async () => {
      const self = await buildCarry({ roomId: deriveRoomId(me.deviceId, me.deviceId), target: me.deviceId, tag: 'testlauf', payload: 'x' });
      if (self) throw new Error('ein Paket an dieses Gerät selbst wurde getragen');
      const foreign = await buildCarry({ roomId: 'testlauf-a:testlauf-b', target: 'testlauf-b', tag: 'testlauf', payload: 'x', targetJwk: me.publicKeyJwk });
      if (foreign) throw new Error('ein Paket auf einer fremden Leitung wurde getragen');
    });
    await ctx.step('transit', () => transitRound(me.deviceId));
    // 4355o: say why seal/tamper did not run — a green with only `none` is no proof of the carry.
    const notHere = !getOwnNestCard() ? 'no own Nest entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : null;
    if (notHere) {
      ctx.skip('seal', notHere);
      ctx.skip('tamper', notHere);
      return;
    }
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const targetJwk = { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y };
    const target = await deriveDeviceIdFromJwk(targetJwk);
    const payload = JSON.stringify({ text: 'testlauf 4355a' });
    const hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('');
    let opened: { inner: string; sig: string; to: string } | null = null;
    let id = '';
    await ctx.step('seal', async () => {
      const carry = await buildCarry({ roomId: deriveRoomId(me.deviceId, target), target, tag: 'testlauf', payload, targetJwk });
      if (!carry) throw new Error('mit eigenem Nest wurde kein Paket getragen');
      if (carry.from !== me.deviceId) throw new Error('das Paket nennt nicht dieses Gerät als Absender');
      const bin = atob(carry.sealed);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const plain = await decryptFromSender({ kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, d: priv.d }, target, new Blob([bytes]));
      opened = JSON.parse(new TextDecoder().decode(plain));
      id = carry.id;
      if (!opened || opened.to !== target) throw new Error('das Paket nennt ein anderes Zielgerät');
      if (opened.inner !== JSON.stringify({ tag: 'testlauf', payload })) throw new Error('das Paket hält nicht genau die Sendung');
      if (!(await verifyData(me.publicKeyJwk, opened.sig, nestCarrySignedData(target, me.deviceId, id, await hex(opened.inner))))) throw new Error('die Unterschrift über das Paket hält nicht');
    });
    await ctx.step('tamper', async () => {
      const o = opened as { inner: string; sig: string; to: string } | null;
      if (!o) throw new Error('kein geöffnetes Paket');
      if (await verifyData(me.publicKeyJwk, o.sig, nestCarrySignedData(target, me.deviceId, id, await hex(`${o.inner} `)))) throw new Error('die Unterschrift hielt für ein geändertes Paket');
      if (await verifyData(me.publicKeyJwk, o.sig, nestCarrySignedData(me.deviceId, me.deviceId, id, await hex(o.inner)))) throw new Error('die Unterschrift hielt für ein anderes Zielgerät');
    });
  },
});

/**
 * 5975 C6 (card 10 10.62 „Option C", card 0 0.80): my own Nest holds a mail
 * until one of my devices takes it. This device plays the contact and sends
 * its own Nest one probe mail marked `hold` (tag NEST_MAIL_PROBE_TAG — the
 * pickup files it as taken, no chat sees it), sealed and signed as the Nest
 * route does. `held`: the Nest answers `nest_mail_held`, signed by the Nest
 * for exactly this id and this device — not the receipt (a Nest before 1.69
 * answers the receipt at once: red). `ask`: the light question with the
 * packet's hash gets `held` again, no bytes sent twice. `taken`: this device
 * takes its Nest mail now (the wake path) and the late signed `nest_mail_ack`
 * comes for that id. `undeliverable`: a second probe asks for a 15 s hold
 * (only a probe may, Nest 1.78); untaken, the Nest deletes it and answers
 * `nest_mail_undeliverable`, signed — an older Nest answers `held` again and
 * the step is skipped with that reason. Only my own Nest sees the probes.
 */
const nestMailHeld = scenarioOf({
  id: 'connection.nest-mail-held',
  timeoutMs: 240_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const card = getOwnNestCard();
    const line = getNestMailProbeLine();
    const notHere = !card?.jwk ? 'no own Nest entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : !line ? 'no P2P manager running' : null;
    if (notHere || !card?.jwk || !line) {
      for (const s of ['held', 'ask', 'taken', 'undeliverable']) ctx.skip(s, notHere ?? 'not here');
      return;
    }
    const nestId = card.nestId;
    const hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('');
    const nestJwk = card.jwk;
    /** One probe mail with `hold`, sealed and signed as the Nest route does; `payload` is what the Nest may read of it. */
    const probeMail = async (payload: string) => {
      const pid = `tl-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const pinner = JSON.stringify({ tag: NEST_MAIL_PROBE_TAG, payload });
      const pproof = await hex(pinner);
      const psig = await signData(getSigningKey(me), nestMailSignedData(nestId, me.deviceId, pid, pproof));
      const body = new TextEncoder().encode(JSON.stringify({ inner: pinner, sig: psig, to: me.deviceId, kind: NEST_MAIL_PROBE_TAG, at: new Date().toISOString(), hold: 1 }));
      const bytes = new Uint8Array(await (await encryptForRecipient(nestId, nestJwk, body.slice().buffer)).arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const { kty, crv, x, y } = me.publicKeyJwk;
      return { id: pid, proof: pproof, frame: { type: 'nest_mail', v: 1, id: pid, from: me.deviceId, jwk: { kty, crv, x, y }, sealed: btoa(bin) } };
    };
    const first = await probeMail('held');
    const { id, proof, frame } = first;

    // Every signed answer of my Nest for these ids, in the order it came.
    const answers: Array<{ kind: string; ok: boolean }> = [];
    const late: Array<{ kind: string; ok: boolean }> = [];
    let lateId = '';
    let wake: (() => void) | null = null;
    const check = async (msg: Record<string, unknown>) => {
      const kind = nestMailAnswerKind(msg);
      if (!kind || (msg.id !== id && msg.id !== lateId)) return;
      const aid = msg.id as string;
      const jwk = msg.jwk as JsonWebKey | undefined;
      let ok = false;
      try {
        ok = !!jwk && sameDeviceId(await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }), nestId)
          && await verifyData(jwk, String(msg.sig), nestMailAnswerSignedData(kind, aid, me.deviceId, nestId, String(msg.at)));
      } catch { ok = false; }
      (aid === id ? answers : late).push({ kind, ok });
      wake?.();
    };
    const next = async (count: number, ms: number): Promise<{ kind: string; ok: boolean } | null> => {
      const until = Date.now() + ms;
      while (answers.length < count && Date.now() < until && !ctx.signal.aborted) {
        await new Promise<void>((r) => { wake = r; setTimeout(r, 1_000); });
      }
      return answers[count - 1] ?? null;
    };
    /** The first answer for the second probe of kind `kind` within `ms`. */
    const lateAnswer = async (kind: string, ms: number) => {
      const until = Date.now() + ms;
      const found = () => late.find((a) => a.kind === kind) ?? null;
      while (!found() && Date.now() < until && !ctx.signal.aborted) {
        await new Promise<void>((r) => { wake = r; setTimeout(r, 1_000); });
      }
      return found();
    };
    const stop = await line(nestId, frame, (msg) => { void check(msg); });
    try {
      await ctx.step('held', async () => {
        const a = await next(1, 30_000);
        if (!a) throw new Error('mein Nest antwortete in 30 s nicht');
        if (!a.ok) throw new Error(`die Antwort „${a.kind}" ist nicht von meinem Nest für diese Post unterschrieben`);
        if (a.kind === 'ack') throw new Error('mein Nest quittierte sofort, statt die Post zu halten (Nest älter als 1.69?)');
        if (a.kind !== 'held') throw new Error(`mein Nest antwortete „${a.kind}" statt „held"`);
      });
      await ctx.step('ask', async () => {
        // The Nest answers one ask per sender every 10 s.
        await new Promise((r) => setTimeout(r, 11_000));
        const stopAsk = await line(nestId, nestMailAskFrame(id, me.deviceId, proof), () => {});
        stopAsk();
        const a = await next(2, 30_000);
        if (!a) throw new Error('auf die Nachfrage kam in 30 s keine Antwort');
        if (!a.ok || a.kind !== 'held') throw new Error(`auf die Nachfrage kam „${a.kind}"${a.ok ? '' : ' (nicht unterschrieben)'} statt „held"`);
      });
      await ctx.step('taken', async () => {
        takeNestMailOnWake();
        const a = await next(3, 60_000);
        if (!a) throw new Error('nach dem Abholen kam in 60 s keine späte Quittung');
        if (!a.ok || a.kind !== 'ack') throw new Error(`nach dem Abholen kam „${a.kind}"${a.ok ? '' : ' (nicht unterschrieben)'} statt der Quittung`);
      });
      // A second probe asks for a 15 s hold (Nest 1.78, `probeHoldMs`); untaken, the Nest deletes it and answers „undeliverable".
      const short = await probeMail(JSON.stringify({ holdMs: 15_000 }));
      lateId = short.id;
      const stopShort = await line(nestId, short.frame, () => {});
      const heldShort = await lateAnswer('held', 30_000);
      await new Promise((r) => setTimeout(r, 17_000));
      // An ask makes the Nest look at its deadlines (it also does at every new mail).
      const stopAsk2 = await line(nestId, nestMailAskFrame(short.id, me.deviceId, short.proof), () => {});
      stopAsk2();
      const gone = await lateAnswer('undeliverable', 30_000);
      stopShort();
      if (!gone && heldShort && late.filter((a) => a.kind === 'held').length >= 2) {
        ctx.skip('undeliverable', 'own Nest older than 1.78: it keeps a probe mail the full 7 days');
      } else {
        await ctx.step('undeliverable', async () => {
          if (!heldShort) throw new Error('die zweite Post wurde nicht gehalten');
          if (!gone) throw new Error('nach Ablauf der kurzen Frist kam in 30 s kein „unzustellbar"');
          if (!gone.ok) throw new Error('„unzustellbar" ist nicht von meinem Nest für diese Post unterschrieben');
        });
      }
    } finally {
      stop();
    }
  },
});

/**
 * 4317 (card 10 10.15a/10.15b): how a file reaches a chat from outside it.
 * `targets`: „An wen senden?" offers the chats first and a contact with a chat
 * once (made-up list). `handoff`: files handed to a chat are taken by that
 * chat exactly once, and by no other. In the Android app, read only:
 * `gallery` — the phone gallery answers a page with its access level, every
 * row a MediaStore item; `inbox` — the share inbox answers its list. Nothing
 * is sent, picked or removed.
 */
const phoneGallery = scenarioOf({
  id: 'media.phone-gallery',
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('targets', async () => {
      const list = buildSendTargets(
        [{ id: 'tm-a', name: 'Testlauf A', avatarUrl: '', isGroup: false, roomId: 'r', sortKey: 1 },
          { id: 'tm-g', name: 'Testlauf Gruppe', avatarUrl: '', isGroup: true, roomId: 'g', sortKey: 2 }],
        [{ deviceId: 'tm-a', displayName: 'Testlauf A' }, { deviceId: 'tm-b', displayName: 'Testlauf B' }],
      );
      const names = list.map((t) => t.name).join(', ');
      if (names !== 'Testlauf Gruppe, Testlauf A, Testlauf B') throw new Error(`Reihenfolge: ${names}`);
    });
    await ctx.step('handoff', async () => {
      const file = new File(['testlauf'], 'testlauf.txt', { type: 'text/plain' });
      handOffFilesToChat('tm-chat', [file]);
      if (takeHandedOffFiles('tm-other').length !== 0) throw new Error('ein anderer Chat bekam die Datei');
      if (takeHandedOffFiles('tm-chat').length !== 1) throw new Error('der gewählte Chat bekam die Datei nicht');
      if (takeHandedOffFiles('tm-chat').length !== 0) throw new Error('die Datei ging zweimal');
    });
    if (!isDeviceGalleryAvailable()) return;
    await ctx.step('gallery', async () => {
      const page = await listDeviceMedia('', 5).catch((err) => {
        throw new Error(`Hülle ohne Handy-Galerie (älter als 4317?): ${String(err)}`);
      });
      if (!['none', 'partial', 'full'].includes(page.mode)) throw new Error(`Zugriff „${page.mode}"`);
      if (page.mode === 'none' && page.items.length > 0) throw new Error('ohne Zugriff kamen Fotos');
      const bad = page.items.find((i) => !i.uri.startsWith('content://media/'));
      if (bad) throw new Error(`fremde Adresse ${bad.uri}`);
    });
    await ctx.step('inbox', async () => {
      const list = await listSharedFiles();
      if (!Array.isArray(list)) throw new Error('keine Liste');
    });
  },
});

/**
 * 4071 (card 11 11.31, 11.59): the timetables per group run in the core — a
 * plan with a lesson and what to bring, the merge per grid row where an OLDER
 * row from elsewhere never beats the newer one stored here (the regression of
 * 4071e), a removal from a member who did not create the plan not taken, and
 * this device's ticks for the day. Test ids only: the plan lies in a test
 * group, is dropped locally with its ticks at the end, and nothing leaves the
 * device (no fan-out, no mirror to own devices).
 */
const groupTimetable = scenarioOf({
  id: 'family.group-timetable',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan';
    const later = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
    let plan: TimetablePlan | null = null;
    try {
      await ctx.step('plan', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        const slotId = plan.slots[0]?.id;
        if (!slotId) throw new Error('the plan has no time grid');
        plan = setTimetableLesson(plan.id, { weekday: 0, slotId, subject: 'Sport', bring: ['Turnbeutel'] });
        const lesson = loadTimetablePlans(groupId).find((p) => p.id === plan?.id)?.lessons.find((l) => l.subject === 'Sport');
        if (!lesson || lesson.bring?.[0] !== 'Turnbeutel') throw new Error(`the lesson reads as ${JSON.stringify(lesson)}`);
      });
      await ctx.step('merge', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const row = mine.slots[0];
        const older = { ...mine, slots: [{ ...row, label: 'Älter', updatedAt: later(row.updatedAt, -60_000) }] };
        applySyncedTimetablePlan(older);
        const kept = loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.slots.find((x) => x.id === row.id);
        if (kept?.label === 'Älter') throw new Error('an older grid row beat the newer one stored here');
        const newer = { ...mine, slots: [{ ...row, label: 'Neuer', updatedAt: later(row.updatedAt, 1_000) }] };
        applySyncedTimetablePlan(newer);
        const taken = loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.slots.find((x) => x.id === row.id);
        if (taken?.label !== 'Neuer') throw new Error(`a newer grid row was not taken: ${JSON.stringify(taken)}`);
      });
      await ctx.step('removal', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const removed = { ...mine, deleted: true, deletedAt: new Date().toISOString() };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(removed), sender: 'testlauf-b' });
        if (!loadTimetablePlans(groupId).some((p) => p.id === mine.id)) throw new Error('a member who did not create the plan removed it');
      });
      await ctx.step('rights', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const theirs = () => ({ ...(loadTimetablePlans(groupId).find((p) => p.id === mine.id) ?? mine), name: 'Fremd', nameUpdatedAt: new Date().toISOString() });
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs()), sender: 'testlauf-b' });
        if (loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.name === 'Fremd') throw new Error('a member who may not change the plan changed it');
        const open = setEditors5017(mine.id, 'chosen', ['testlauf-b']);
        if (!open || open.editMode !== 'chosen' || open.editors?.[0] !== 'testlauf-b') throw new Error(`the plan's editors read as ${JSON.stringify(open?.editors)}`);
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs()), sender: 'testlauf-b' });
        if (loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.name !== 'Fremd') throw new Error('a ticked member\'s change was not taken');
      });
      await ctx.step('ticks', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        setPacked(mine.id, 'Turnbeutel', true);
        if (!packedToday(mine.id).includes('Turnbeutel')) throw new Error('the tick was not kept for today');
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
      const id = (plan as TimetablePlan | null)?.id;
      if (id && packedToday(id).length !== 0) throw new Error('the test plan\'s ticks are still stored');
    });
  },
});

/**
 * 5182 (card 11 11.31): which day the group timetable shows. The area opens on
 * today, at the weekend on the coming Monday; after today's last lesson it
 * still shows today (6049 — the clock never moves the day). ‹ › page over school
 * days only (Saturday and Sunday skipped), a picked weekend day shows the
 * Monday after. Fixed dates (Wed 28.10.2026 …), a plan in a test group,
 * dropped locally at the end; nothing leaves the device.
 */
const timetableDay = scenarioOf({
  id: 'family.timetable-day',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-tag';
    let plan: TimetablePlan | null = null;
    try {
      await ctx.step('default', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        const slotId = plan?.slots.find((x) => !x.isBreak)?.id;
        if (!plan || !slotId) throw new Error('the plan or its time grid was not stored');
        setTimetableLesson(plan.id, { weekday: 2, slotId, subject: 'Sport' });
        plan = setTimetableLesson(plan.id, { weekday: 4, slotId, subject: 'Mathe' });
        if (!plan) throw new Error('the lessons were not stored');
        if (!dayCells5182(plan, 2).find((c) => c.slot.id === slotId)?.to) throw new Error('the lesson has no end time');
        const d = defaultTimetableDay('2026-10-28');
        if (d !== '2026-10-28') throw new Error(`during the lesson the area opens on ${d}, not today`);
      });
      await ctx.step('after', async () => {
        // 6049: past the end of the last lesson — Wednesday, Friday, late
        // evening — the area keeps today; nothing advances by the clock.
        for (const day of ['2026-10-28', '2026-10-29', '2026-10-30']) {
          const d = defaultTimetableDay(day);
          if (d !== day) throw new Error(`after the last lesson the area opens on ${d}, not today (${day})`);
        }
      });
      await ctx.step('weekend', async () => {
        for (const sat of ['2026-10-31', '2026-11-01']) {
          const d = defaultTimetableDay(sat);
          if (d !== '2026-11-02') throw new Error(`at the weekend (${sat}) the area opens on ${d}, not Monday`);
        }
      });
      await ctx.step('paging', async () => {
        const pairs: [string, string][] = [
          [nextSchoolDay('2026-10-28', 1), '2026-10-29'],
          [nextSchoolDay('2026-10-30', 1), '2026-11-02'],
          [nextSchoolDay('2026-11-02', -1), '2026-10-30'],
          [schoolDayFrom('2026-10-31'), '2026-11-02'],
          [schoolDayFrom('2026-10-28'), '2026-10-28'],
        ];
        for (const [got, want] of pairs) if (got !== want) throw new Error(`paging gave ${got}, not ${want}`);
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetablePrevDay', 'kreis.timetableNextDay', 'calendar.todayJump', 'calendar.pickDateFor']) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});

/**
 * 5184 (card 11 11.31): „Ferien und Termine" — a Termin with school is its
 * own kind (`event`) and leaves the day's lessons; a school-free Termin and
 * Ferien make the day free; the month sheet marks free days and Termine and
 * lists the month's entries; an edit keeps the id; a member's copy brings a
 * Termin along. A plan in a test group, dropped locally at the end; nothing
 * leaves the device.
 */
const timetableMonth = scenarioOf({
  id: 'family.timetable-month',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-monat';
    let plan: TimetablePlan | null = null;
    try {
      await ctx.step('kinds', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        freeDay4234(plan.id, { id: 'fd-testlauf-frei', kind: 'holiday', name: 'Pädagogischer Tag', from: '2026-11-04', to: '2026-11-04' });
        plan = freeDay4234(plan.id, { id: 'fd-testlauf-termin', kind: 'event', name: 'Weihnachtsbasar', from: '2026-11-11', to: '2026-11-11' });
        if (!plan || !plan.freeDays?.some((d) => d.kind === 'event')) throw new Error('the Termin with school was not stored');
        if (!freeOn4234(plan, '2026-11-04')) throw new Error('a school-free Termin left the day with lessons');
        if (freeOn4234(plan, '2026-11-11')) throw new Error('a Termin with school made the day free');
      });
      await ctx.step('month', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const { days, entries } = timetableMonth5184(mine, '2026-11');
        if (days.length !== 30) throw new Error(`November has ${days.length} days on the sheet`);
        const day = (d: string) => days.find((x) => x.date === d);
        if (!day('2026-11-04')?.free || day('2026-11-04')?.event) throw new Error('the school-free Termin is not a free day on the sheet');
        if (day('2026-11-11')?.free || !day('2026-11-11')?.event) throw new Error('the Termin with school is not a dot on the sheet');
        const names = entries.map((e) => ('own' in e ? e.own.name : 'publicHoliday' in e ? e.publicHoliday.key : e.schoolBreak.key));
        if (names.join('|') !== 'Pädagogischer Tag|Weihnachtsbasar') throw new Error(`the month lists ${JSON.stringify(names)}`);
        if (timetableMonth5184(mine, '2026-12').entries.length !== 0) throw new Error('December lists entries it has not');
      });
      await ctx.step('edit', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const edited = freeDay4234(mine.id, { id: 'fd-testlauf-frei', kind: 'event', name: 'Pädagogischer Tag', from: '2026-11-05', to: '2026-11-05' });
        const same = edited?.freeDays?.filter((d) => d.id === 'fd-testlauf-frei') ?? [];
        if (same.length !== 1 || same[0].kind !== 'event' || same[0].from !== '2026-11-05') throw new Error(`the edit read as ${JSON.stringify(same)}`);
        if (freeOn4234(edited!, '2026-11-05')) throw new Error('the switch turned off left the day free');
        plan = edited;
      });
      await ctx.step('merge', async () => {
        const open = setEditors5017((plan as TimetablePlan | null)?.id ?? '', 'all', []);
        if (!open) throw new Error('the plan was not opened to every member');
        const mine = open;
        const theirs = { ...mine, freeDays: [...(mine.freeDays ?? []), { id: 'fd-testlauf-b', kind: 'event', name: 'Zeugnisausgabe', from: '2026-11-20', to: '2026-11-20', updatedAt: new Date().toISOString() }] };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs), sender: 'testlauf-b' });
        const got = loadTimetablePlans(groupId).find((p) => p.id === mine.id)?.freeDays?.find((d) => d.id === 'fd-testlauf-b');
        if (got?.kind !== 'event') throw new Error('a member\'s Termin was not taken');
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetableCardFreeDays', 'kreis.timetableFreeKindEvent', 'kreis.timetableFreeKindEventFree', 'kreis.timetableEventFree', 'kreis.timetableMonthEmpty', 'common.previousMonth', 'common.nextMonth']) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});

/**
 * 5185 (card 11 11.31): school holidays of the state, shipped with the app —
 * one choice brings public holidays and school holidays; a day of the state's
 * school holidays is free and stands in the month; „Doch Schule" holds for the
 * whole span and leaves a public holiday inside it free; a member's
 * „Doch Schule" is taken; a copy brings it along; „Keine" switches both off.
 * A plan in a test group, dropped locally at the end; nothing is fetched,
 * nothing leaves the device.
 */
const timetableSchoolBreaks = scenarioOf({
  id: 'family.timetable-school-breaks',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-5185';
    const made: string[] = [];
    const mine = () => loadTimetablePlans(groupId).find((p) => p.id === made[0]) ?? null;
    try {
      await ctx.step('data', async () => {
        for (const st of ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH']) {
          const list = schoolBreaks5185(st);
          if (!list.some((b) => b.key === 'Summer' && b.from.startsWith('2027'))) throw new Error(`${st} has no summer holidays 2027`);
          for (let i = 1; i < list.length; i++) if (list[i].from <= list[i - 1].to) throw new Error(`${st}: ${list[i].from} overlaps the span before`);
        }
        if (schoolBreaks5185('XX').length !== 0) throw new Error('an unknown state has school holidays');
      });
      await ctx.step('free', async () => {
        const plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        made.push(plan.id);
        holidays4234(plan.id, 'NI');
        const p = mine()!;
        const f = freeOn4234(p, '2027-03-23');
        if (!f || !('schoolBreak' in f) || f.schoolBreak.key !== 'Easter' || f.schoolBreak.from !== '2027-03-22') throw new Error(`a day of the Easter holidays reads as ${JSON.stringify(f)}`);
        const good = freeOn4234(p, '2027-03-26');
        if (!good || !('publicHoliday' in good)) throw new Error('Good Friday inside the holidays lost its name');
        const { days, entries } = timetableMonth5184(p, '2027-03');
        if (!days.find((d) => d.date === '2027-03-23')?.free) throw new Error('the holiday day is not green in the month');
        if (!entries.some((e) => 'schoolBreak' in e && e.schoolBreak.key === 'Easter')) throw new Error('the Easter holidays are no row of the month');
        if (!timetableMonth5184(p, '2027-04').entries.some((e) => 'schoolBreak' in e && e.schoolBreak.to === '2027-04-03')) throw new Error('a span reaching into April is no row there');
      });
      await ctx.step('school', async () => {
        schoolBreak5185(made[0], '2027-03-22', true);
        const p = mine()!;
        if (freeOn4234(p, '2027-03-23') || freeOn4234(p, '2027-04-02')) throw new Error('„Doch Schule" left the span free');
        const good = freeOn4234(p, '2027-03-26');
        if (!good || !('publicHoliday' in good)) throw new Error('„Doch Schule" on the span took the public holiday');
        if (timetableMonth5184(p, '2027-03').entries.some((e) => 'schoolBreak' in e)) throw new Error('a span on „Doch Schule" still stands in the month');
        if (!freeOn4234(p, '2026-12-28')) throw new Error('„Doch Schule" reached another span');
      });
      await ctx.step('merge', async () => {
        const open = setEditors5017(made[0], 'all', []);
        if (!open) throw new Error('the plan was not opened to every member');
        const theirs = { ...open, schoolBreaks: [...(open.schoolBreaks ?? []), { from: '2026-12-23', school: true, updatedAt: new Date().toISOString() }] };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs), sender: 'testlauf-b' });
        if (freeOn4234(mine()!, '2026-12-28')) throw new Error('a member\'s „Doch Schule" was not taken');
      });
      await ctx.step('copy', async () => {
        const source = mine()!;
        const draft = copyDraft4938(source, groupId, `${source.name} (Kopie)`, 'testlauf-a');
        const copy = fromDraft4938(draft, draft.name, { deviceId: 'testlauf-a' });
        if (!copy) throw new Error('the copy was not stored');
        made.push(copy.id);
        if (freeOn4234(copy, '2027-03-23') || !freeOn4234(copy, '2027-07-20')) throw new Error('the copy did not bring the school holidays with their „Doch Schule"');
      });
      await ctx.step('off', async () => {
        holidays4234(made[0], '');
        const p = mine()!;
        if (freeOn4234(p, '2027-07-20') || freeOn4234(p, '2027-05-06')) throw new Error('„Keine" left a day of the state free');
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetableHolidaysSchoolAuto', 'kreis.timetableSchoolBreaksHint', 'kreis.timetableFreeKindSchoolBreak', 'kreis.schoolBreakAutumn', 'kreis.schoolBreakChristmas', 'kreis.schoolBreakWinter', 'kreis.schoolBreakSpring', 'kreis.schoolBreakEaster', 'kreis.schoolBreakWhitsun', 'kreis.schoolBreakSummer']) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      for (const id of made) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plans are still stored');
    });
  },
});

/**
 * A one-page PDF with a text layer (Helvetica, one line per row), its
 * cross-reference table counted — what a school's „Termine" PDF holds,
 * without a file from outside (5186).
 */
function testPdf5186(lines: string[]): Blob {
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const body = lines.map((l, i) => `BT /F1 12 Tf 50 ${780 - i * 20} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}

/**
 * 5186 (card 11 11.31): „Aus PDF eintragen" — a school's PDF read on the
 * device (pdf.js from our own origin, 0.1.122), the core finds the entries
 * with kind and year, what already stands in the plan counts as present,
 * the ticked ones are written as own entries exactly as the form writes
 * them; a file that is no PDF is refused. A plan in a test group, dropped
 * locally at the end; nothing leaves the device.
 */
const timetablePdfDates = scenarioOf({
  id: 'family.timetable-pdf-dates',
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-5186';
    const made: string[] = [];
    const mine = () => loadTimetablePlans(groupId).find((p) => p.id === made[0]) ?? null;
    let text = '';
    try {
      await ctx.step('read', async () => {
        const pdf = testPdf5186([
          'Termine im Schuljahr 2026/27',
          'Herbstferien 12.10. - 23.10.2026',
          'Mi, 18.11.2026 Buss- und Bettag (unterrichtsfrei)',
          'Do, 26.11.2026 Elternsprechtag 15:00 Uhr',
          'Fr, 12.02.2027 beweglicher Ferientag',
          'Seite 1 von 1',
        ]);
        const r = await readPdf5186(pdf);
        text = r.text;
        if (r.pages !== 1 || r.scanned !== 0) throw new Error(`read ${r.pages} pages, ${r.scanned} scanned`);
        if (!text.includes('Herbstferien 12.10. - 23.10.2026')) throw new Error(`the text layer reads ${JSON.stringify(text)}`);
        if (text.split('\n')[0] !== 'Termine im Schuljahr 2026/27') throw new Error('the lines are not top to bottom');
      });
      await ctx.step('found', async () => {
        const got = fromText5186(text, '2026-10-01', []);
        const want = [
          ['Herbstferien', 'holidays', '2026-10-12', '2026-10-23'],
          ['Buss- und Bettag (unterrichtsfrei)', 'holiday', '2026-11-18', '2026-11-18'],
          ['Elternsprechtag', 'event', '2026-11-26', '2026-11-26'],
          ['beweglicher Ferientag', 'holiday', '2027-02-12', '2027-02-12'],
        ];
        const seen = got.map((e) => [e.name, e.kind, e.from, e.to]);
        if (JSON.stringify(seen) !== JSON.stringify(want)) throw new Error(`found ${JSON.stringify(seen)}`);
        if (got.some((e) => e.present)) throw new Error('an entry of an empty plan reads as present');
      });
      await ctx.step('enter', async () => {
        const plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        made.push(plan.id);
        holidays4234(plan.id, 'NI');
        // Niedersachsen's own Herbstferien 2026 stand in the plan by the state: present.
        const p0 = mine()!;
        const taken = [
          ...schoolBreaks5185('NI').map((b) => ({ from: b.from, to: b.to, free: true })),
        ];
        const first = fromText5186(text, '2026-10-01', taken);
        const autumn = schoolBreaks5185('NI').find((b) => b.from <= '2026-10-12' && '2026-10-23' <= b.to);
        if (Boolean(autumn) !== first.find((e) => e.name === 'Herbstferien')!.present) throw new Error('the state\'s Herbstferien are not read as present');
        for (const e of first.filter((x) => !x.present)) {
          if (!freeDay4234(p0.id, { id: newTimetablePieceId5186('fd'), kind: e.kind, name: e.name, from: e.from, to: e.to })) throw new Error(`${e.name} was not stored`);
        }
        const own = (mine()!.freeDays ?? []).filter((d) => !d.removed);
        if (own.length !== first.filter((x) => !x.present).length) throw new Error(`${own.length} own entries stored`);
        if (!own.some((d) => d.name === 'Elternsprechtag' && d.kind === 'event' && d.updatedAt)) throw new Error('the Termin is not an own entry with its stamp');
        // Read again: now all of it stands in the plan.
        const again = fromText5186(text, '2026-10-01', [...taken, ...own.map((d) => ({ from: d.from, to: d.to, free: d.kind !== 'event' }))]);
        if (!again.every((e) => e.present)) throw new Error(`read again, not present: ${again.filter((e) => !e.present).map((e) => e.name).join(', ')}`);
      });
      await ctx.step('rows', async () => {
        // 0.1.38: the list form's row with a second line and a value — what the
        // check list „Aus dem PDF gelesen" shows (name, kind, date; present grey).
        const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
        let picked: string[] = ['a'];
        try {
          flushSync(() => root.render(createElement(MultiSelect<string>, {
            form: 'list', ariaLabel: i18n.t('kreis.timetablePdfRead'), value: picked, onChange: (v: string[]) => { picked = v; },
            options: [
              { value: 'a', label: 'Elternsprechtag', description: i18n.t('kreis.timetableFreeKindEvent'), trailing: '26.11.2026' },
              { value: 'b', label: 'Herbstferien', description: i18n.t('kreis.timetablePdfPresent'), trailing: '12.10.–23.10.', disabled: true },
            ],
          })));
          const rows = [...probe.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
          if (rows.length !== 2) throw new Error(`${rows.length} Zeilen gezeichnet`);
          if (rows[0].getAttribute('aria-checked') !== 'true' || rows[1].getAttribute('aria-checked') !== 'false') throw new Error('der Haken steht falsch');
          for (const [i, want] of [['Elternsprechtag', i18n.t('kreis.timetableFreeKindEvent'), '26.11.2026'], ['Herbstferien', i18n.t('kreis.timetablePdfPresent'), '12.10.–23.10.']].entries()) {
            const text = rows[i].textContent ?? '';
            for (const w of want) if (!text.includes(w)) throw new Error(`Zeile ${i + 1} ohne „${w}": „${text}"`);
          }
          if (!rows[1].disabled) throw new Error('„Schon im Plan" lässt sich anhaken');
          if (rows[0].getBoundingClientRect().height < 44) throw new Error(`Zeile nur ${rows[0].getBoundingClientRect().height} px hoch`);
          flushSync(() => rows[0].click());
          if (picked.length !== 0) throw new Error('ein Tipp auf die Zeile nimmt den Haken nicht weg');
        } finally { done(); }
      });
      await ctx.step('refused', async () => {
        let reason = '';
        try { await readPdf5186(new Blob(['kein PDF'], { type: 'application/pdf' })); } catch (e) { reason = e instanceof Error ? e.message : String(e); }
        if (reason !== 'pdf_unreadable') throw new Error(`a broken file gave ${JSON.stringify(reason)}`);
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetablePdfAdd', 'kreis.timetablePdfHint', 'kreis.timetablePdfReading', 'kreis.timetablePdfNothing', 'kreis.timetablePdfAllPast', 'kreis.timetablePdfUnreadable', 'kreis.timetablePdfRead', 'kreis.timetablePdfCheckHint', 'kreis.timetablePdfPresent']) {
          const t = i18n.t(key);
          if (!t || t === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      for (const id of made) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plans are still stored');
    });
  },
});

/**
 * 5265 (card 11 11.31): photos at a subject — references only (the blob
 * travels apart, 11.20): at most six, each once; a photo taken off is gone
 * from the subject; a member's subject brings its photos along; a copy into
 * another group takes the subjects without their photos. A plan in a test
 * group, dropped locally at the end; no blob is laid, nothing leaves the
 * device.
 */
const timetablePhotos = scenarioOf({
  id: 'family.timetable-photos',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-foto';
    let plan: TimetablePlan | null = null;
    const ids = (p: TimetablePlan | null) => (p ? subjects5265(p).find((s) => s.id === 'tf-testlauf-de')?.photos.map((ph) => ph.attachmentId) ?? [] : []);
    try {
      await ctx.step('set', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        const photos = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ attachmentId: `att-testlauf-${i}`, mime: 'image/jpeg' }));
        plan = setTimetableSubject(plan.id, { id: 'tf-testlauf-de', name: 'Deutsch', photos: [photos[0], ...photos] });
        const got = ids(plan);
        if (got.length !== photosMax5265 || photosMax5265 !== 6) throw new Error(`the subject keeps ${got.length} photos (cap ${photosMax5265})`);
        if (got.join('|') !== photos.slice(0, 6).map((p) => p.attachmentId).join('|')) throw new Error(`the photos read as ${JSON.stringify(got)}`);
      });
      await ctx.step('remove', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        plan = setTimetableSubject(mine.id, { id: 'tf-testlauf-de', name: 'Deutsch', photos: [{ attachmentId: 'att-testlauf-2', mime: 'image/jpeg' }] });
        if (ids(plan).join('|') !== 'att-testlauf-2') throw new Error(`after taking photos off it reads ${JSON.stringify(ids(plan))}`);
      });
      await ctx.step('merge', async () => {
        const open = setEditors5017((plan as TimetablePlan | null)?.id ?? '', 'all', []);
        if (!open) throw new Error('the plan was not opened to every member');
        const later = new Date(Date.now() + 1000).toISOString();
        const theirs = { ...open, subjects: (open.subjects ?? []).map((s) => (s.id === 'tf-testlauf-de' ? { ...s, photos: [{ attachmentId: 'att-testlauf-b', mime: 'image/png' }], updatedAt: later } : s)) };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs), sender: 'testlauf-b' });
        const got = loadTimetablePlans(groupId).find((p) => p.id === open.id) ?? null;
        if (ids(got).join('|') !== 'att-testlauf-b') throw new Error(`a member's photo was not taken: ${JSON.stringify(ids(got))}`);
        plan = got;
      });
      await ctx.step('copy', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const draft = copyDraft4938(mine, 'testlauf-andere-gruppe', 'Testlauf (Kopie)', 'testlauf-a');
        const de = draft.subjects?.find((s) => s.name === 'Deutsch');
        if (!de) throw new Error('the copy lost the subject');
        if (de.photos) throw new Error('the copy took the photos into another group');
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetableSubjectPhoto', 'kreis.timetableSubjectPhotoTake', 'kreis.timetableSubjectPhotoPick', 'kreis.timetableSubjectPhotoRemove', 'kreis.timetableSubjectPhotoHint', 'kreis.timetableSubjectPhotoShow', 'kreis.timetableSubjectPhotoHide', 'kreis.timetableSubjectPhotoAlt']) {
          const text = i18n.t(key, { subject: 'Deutsch' });
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});

/**
 * 2828f (card 11, 11.22): split costs — the cent split is the same on every
 * device (remainder to the largest fraction, ties by device id), an expense
 * becomes pair debts, a settlement counts only once the creditor confirmed it,
 * and a debtor who is no contact keeps the name the expense brought (2828a:
 * three „Unbekannt" rows). Test ids only: the items lie in a test group, are
 * dropped locally at the end, and nothing leaves the device (no fan-out, no
 * mirror to own devices).
 */
const costSplitScenario = scenarioOf({
  id: 'family.cost-split',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-kosten';
    const [A, B, C] = ['a', 'b', 'c'].map((x) => `testlauf-kosten-${x}`);
    const name = (n: string) => wireName(`Testlauf ${n}`);
    const made: { kind: 'expense' | 'settlement'; id: string }[] = [];
    try {
      await ctx.step('split', async () => {
        const w = (ids: string[], weight = 1) => ids.map((deviceId) => ({ deviceId, weight }));
        const eq = splitByWeight(100, w([A, B, C]));
        if (eq.get(A) !== 34 || eq.get(B) !== 33 || eq.get(C) !== 33) throw new Error(`100 Cent auf drei: ${JSON.stringify([...eq])} statt 34/33/33`);
        const sh = splitByWeight(100, [...w([A], 3), ...w([B])]);
        if (sh.get(A) !== 75 || sh.get(B) !== 25) throw new Error(`100 Cent nach Anteilen 3:1: ${JSON.stringify([...sh])} statt 75/25`);
      });
      await ctx.step('debts', async () => {
        const e: Expense | null = createExpense(groupId, {
          note: 'Testlauf', amountCents: 30, payerDeviceId: A, payerName: name('A'),
          participants: [A, B, C].map((d, i) => ({ deviceId: d, name: name('ABC'[i]) })), splitMode: 'equal',
        }, { deviceId: A });
        if (!e) throw new Error('die Ausgabe wurde nicht abgelegt');
        made.push({ kind: 'expense', id: e.id });
        const debts = computeDebts(groupId);
        const toA = debts.filter((d) => d.toDeviceId === A);
        if (debts.length !== 2 || toA.length !== 2 || !toA.every((d) => d.amountCents === 10)) throw new Error(`Schulden: ${JSON.stringify(debts)} statt B und C je 10 an A`);
      });
      await ctx.step('settle', async () => {
        const st: Settlement | null = claimSettlement(groupId, { deviceId: B, name: name('B') }, { deviceId: A, name: name('A') }, 10, { deviceId: B });
        if (!st) throw new Error('der Ausgleich wurde nicht abgelegt');
        made.push({ kind: 'settlement', id: st.id });
        if (claimedSettlements(groupId).length !== 1) throw new Error('der gemeldete Ausgleich wartet nicht auf die Bestätigung');
        if (!computeDebts(groupId).some((d) => d.fromDeviceId === B)) throw new Error('ein unbestätigter Ausgleich wurde schon verrechnet');
        if (!confirmSettlement(st.id)) throw new Error('der Ausgleich ließ sich nicht bestätigen');
        const left = computeDebts(groupId);
        if (left.some((d) => d.fromDeviceId === B)) throw new Error('ein bestätigter Ausgleich wurde nicht verrechnet');
        if (left.length !== 1 || left[0].fromDeviceId !== C || left[0].amountCents !== 10) throw new Error(`übrig: ${JSON.stringify(left)} statt C → A: 10`);
      });
      await ctx.step('names', async () => {
        if (costStoredName(groupId, C) !== name('C')) throw new Error(`der Schuldner C heißt ${JSON.stringify(costStoredName(groupId, C))} statt „Testlauf C“`);
        if (costStoredName(groupId, A) !== name('A')) throw new Error('der Zahler hat keinen mitgebrachten Namen');
        if (costStoredName(groupId, 'testlauf-kosten-x') !== null) throw new Error('ein Gerät ohne Posten bekommt einen Namen');
      });
    } finally {
      for (const m of made) circleAct('costSplit', { op: 'drop', kind: m.kind, id: JSON.stringify(m.id) });
    }
    await ctx.step('gone', async () => {
      if (costCount(groupId) !== 0 || computeDebts(groupId).length !== 0) throw new Error('die Test-Ausgabe liegt noch da');
    });
  },
});

/**
 * 5489 (card 11 11.14): the guardian's „Einzahlung" — a deposit raises the
 * balance (credits + deposits − expenses − confirmed payouts), a deposit that
 * comes from the CHILD over the line is refused (a child would write itself
 * money), and a deposit is corrected like every booking. A test child only
 * (`testlauf-taschengeld-kind`): booked through the core directly — no mirror
 * to own devices, nothing leaves the device — and dropped at the end.
 */
const pocketDepositScenario = scenarioOf({
  id: 'family.pocket-deposit',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const child = 'testlauf-taschengeld-kind';
    const by = 'testlauf-verwalter';
    const today = heutigerTag();
    const book = (op: 'expense' | 'deposit', amountCents: number, note: string): PocketMoneyEntry | null => {
      const text = askCircle<{ entry: string | null }>('pocketMoney', true, {
        op, args: JSON.stringify({ childId: child, amountCents, note, createdBy: by }), today, at: new Date().toISOString(),
      }).entry;
      return text === null ? null : (JSON.parse(text) as PocketMoneyEntry);
    };
    const balance = () => askCircle<number>('pocketMoney', false, { q: 'balance', child, aliases: [child], today });
    let deposit: PocketMoneyEntry | null = null;
    try {
      await ctx.step('deposit', async () => {
        if (!book('expense', 300, 'Testlauf Ausgabe')) throw new Error('die Ausgabe wurde nicht abgelegt');
        deposit = book('deposit', 1000, 'Testlauf Einzahlung');
        if (!deposit) throw new Error('die Einzahlung wurde nicht abgelegt');
        if (deposit.kind !== 'deposit') throw new Error(`die Einzahlung ist als ${deposit.kind} gebucht`);
        if (balance() !== 700) throw new Error(`Stand ${balance()} statt 700 Cent (10,00 € Einzahlung − 3,00 € Ausgabe)`);
      });
      await ctx.step('child', async () => {
        const fromChild = { id: 'pmd-testlauf-vom-kind', childId: child, kind: 'deposit', amountCents: 5000, date: today, createdBy: child, createdAt: new Date().toISOString() };
        if (applyPocketMoneyEntryFromPeer(fromChild, true)) throw new Error('eine Einzahlung vom Kind über die Leitung wurde angenommen');
        if (balance() !== 700) throw new Error(`das Kind hat sich Geld eingeschrieben: Stand ${balance()}`);
      });
      await ctx.step('correct', async () => {
        const d = deposit as PocketMoneyEntry | null;
        if (!d) throw new Error('keine Einzahlung');
        const corr = askCircle<{ entry: string | null }>('pocketMoney', true, {
          op: 'correction', args: JSON.stringify({ childId: child, refId: d.id, amountCents: 0, createdBy: by }), aliases: [child], today, at: new Date().toISOString(),
        }).entry;
        if (!corr) throw new Error('die Einzahlung ließ sich nicht richtigstellen');
        if (balance() !== -300) throw new Error(`Stand ${balance()} statt −300 Cent nach gestrichener Einzahlung`);
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.pocketDeposit', 'kreis.pocketAction_deposit', 'kreis.pocketActionSave_deposit', 'kreis.pocketDepositPlaceholder', 'kreis.pocketDepositRow']) {
          const text = i18n.t(key, { name: 'Testlauf' });
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      askCircle<{ dropped: number }>('pocketMoney', true, { op: 'dropTest', child });
    }
    await ctx.step('gone', async () => {
      const left = JSON.parse(askCircle<string>('pocketMoney', false, { q: 'ledger', child, aliases: [child], today })) as unknown[];
      if (left.length !== 0) throw new Error(`${left.length} Test-Buchungen liegen noch da`);
    });
  },
});

/**
 * 4136 (card 11 11.18, 11.19, 11.21, 11.22, 11.23, 11.52; card 4.12): the
 * group areas reach a member of the group who is no contact of the sender —
 * the receiver's frame filter lets each area's packet of a co-member through
 * (`coMemberFramePasses`), and the area's own receive check still turns away
 * someone who is no member of the named group. Example ids only: nothing is
 * saved, nothing leaves the device.
 */
const groupAreasScenario = scenarioOf({
  id: 'family.group-areas',
  timeoutMs: 15_000,
  async run(ctx) {
    // The areas' member checks and the filter's group-traffic answer come from the core's cards module.
    await whenCards();
    const groupId = 'testlauf-bereiche';
    const fremd = 'testlauf-fremd';
    const passes = (t: string) => coMemberFramePasses(t, JSON.stringify({ _t: t }));
    const area = (name: string, frame: string, member: (g: string, d: string) => boolean) => ctx.step(name, async () => {
      if (!groupAreaFrameTypes().includes(frame) || !passes(frame)) throw new Error(`${frame} eines Mit-Mitglieds ohne Kontakt wird verworfen`);
      if (member(groupId, fremd)) throw new Error(`${frame}: wer nicht in der Gruppe ist, zählt als Mitglied`);
    });
    await area('pinboard', 'pinboard_post', (g, d) => loadGroupMembers(g).some((m) => m.deviceId === d));
    await ctx.step('pinboardLink', async () => {
      if (safePinboardLink('javascript:alert(1)') !== undefined) throw new Error('ein Skript-Link kommt auf die Pinnwand');
    });
    await area('bring', 'bring_list_post', isBringSenderMember);
    await area('poll', 'poll_post', isPollSenderMember);
    await area('cost', 'cost_item', isCostSenderMember);
    await area('budget', 'budget_item', isBudgetSenderMember);
    await ctx.step('budgetForm', async () => {
      if (!isBudgetItemMalformed('entry', { groupId })) throw new Error('eine Budget-Buchung ohne Betrag wird angenommen');
    });
    await area('food', 'food_offer_post', isFoodSenderMember);
    await ctx.step('household', async () => {
      // The household list and the 1:1 meal suggestion are no group areas — a stranger's stays out.
      for (const t of ['shopping_list_post', 'meal_suggestion_post', 'msg']) {
        if (passes(t)) throw new Error(`${t} eines Fremden kommt durch`);
      }
    });
  },
});

/**
 * 2837h (card 11, 11.2): the group window's round — a shared entry stands in a
 * group only when ALL its people other than me are in it (3382aq: a task for
 * A, B and C not in a group of A and B), my own devices count neither way,
 * and an entry of only mine is in no group; each area shows two rows and
 * „+N weitere", but an appointment set only for the others (5.66) keeps its
 * own row and is not counted. Pure: made-up ids, nothing read or written.
 */
const groupRoundScenario = scenarioOf({
  id: 'family.group-round',
  timeoutMs: 5_000,
  async run(ctx) {
    const [A, B, C, ME, ME2] = ['a', 'b', 'c', 'ich', 'ich-2'].map((x) => `tm-round-${x}`);
    const mine = new Set([ME, ME2]);
    await ctx.step('people', async () => {
      const ab = new Set([A, B]);
      if (inRound([A, B, C], ab, mine)) throw new Error('ein Eintrag für A, B und C steht in der Gruppe von A und B');
      if (!inRound([A, B], ab, mine)) throw new Error('ein Eintrag für genau die Gruppe fehlt in ihr');
      if (!inRound([A], ab, mine)) throw new Error('ein Eintrag für ein Mitglied fehlt in der Gruppe');
    });
    await ctx.step('mine', async () => {
      const ab = new Set([A, B]);
      if (!inRound([ME, A, ME2], ab, mine)) throw new Error('meine eigenen Geräte schließen einen Eintrag aus');
      if (inRound([ME, ME2], ab, mine)) throw new Error('ein Eintrag nur für mich steht in einer Gruppe');
      if (inRound([], ab, mine)) throw new Error('ein Eintrag ohne Menschen steht in einer Gruppe');
    });
    await ctx.step('rows', async () => {
      const day = (d: string, onlyHere = false) => ({ date: d, onlyHere });
      const r = splitRoundRows([day('2026-11-02'), day('2026-11-03'), day('2026-11-04', true), day('2026-11-05'), day('2026-11-06')]);
      if (r.items.length !== 3 || !r.items[2].onlyHere) throw new Error(`gezeigt: ${r.items.length} Zeilen, der nur für andere gestellte Termin fehlt`);
      if (r.more !== 2) throw new Error(`„weitere“ zählt ${r.more} statt 2`);
      if (r.moreDate !== '2026-11-05') throw new Error(`„weitere“ springt auf ${r.moreDate ?? 'nichts'} statt auf den 5.11.`);
      if (splitRoundRows([day('2026-11-02')]).more !== 0) throw new Error('ein einzelner Eintrag hat „weitere“');
    });
  },
});

/**
 * 5092 (card 11 11.4, card 0 0.1.37): creating a group, as read on this
 * device — nothing is created. `menschen`: no group chat of this device
 * stands in the Menschen list (groups live only in Kreis); `words`: the
 * sheet „Neue Gruppe" has its texts; `field`: a text field with the
 * smallest field font (text-xs) reads at least 16 px on a touch screen, so
 * iOS does not zoom in on typing, and keeps its 12 px under a mouse.
 */
const groupCreateScenario = scenarioOf({
  id: 'family.group-create',
  timeoutMs: 5_000,
  async run(ctx) {
    await ctx.step('menschen', async () => {
      const groups = new Set(loadPersistedChats().filter((c) => c.isGroup).map((c) => c.id));
      const inList = loadMenschenEntries().filter((e) => groups.has(e.id));
      if (inList.length) throw new Error(`${inList.length} Gruppen stehen in der Menschen-Liste`);
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.newGroup.title', 'kreis.newGroup.nameLabel', 'kreis.newGroup.membersLabel', 'kreis.newGroup.create']) {
        const text = i18n.t(key, { n: 0 });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
    await ctx.step('field', async () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'text-xs';
      input.setAttribute('aria-hidden', 'true');
      input.tabIndex = -1;
      input.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden';
      document.body.appendChild(input);
      try {
        const px = parseFloat(getComputedStyle(input).fontSize);
        const touch = window.matchMedia('(pointer: coarse)').matches;
        if (touch && !(px >= 16)) throw new Error(`ein Eingabefeld schreibt ${px} px auf einem Touch-Bildschirm — iOS zoomt hinein`);
        if (!touch && px >= 16) throw new Error(`ein kleines Eingabefeld schreibt ${px} px mit der Maus — dort bleibt es klein`);
      } finally {
        input.remove();
      }
    });
  },
});

/**
 * 4219 (0.1.68 „Nicht mehr senden — giving a stuck Sendung up"): the row above
 * the group list stands only at the X, and „Nicht mehr senden" takes exactly
 * the Sendungen whose trying ended — what still tries stays. On this device's
 * own queue, with a made-up group and made-up peers (no ledger record, so
 * nothing travels); both test entries are taken out again at the end.
 */
const groupGiveUpScenario = scenarioOf({
  id: 'family.group-give-up',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId;
    if (!me) throw new Error('kein eigenes Gerät — der Lauf kann keine Leitung bilden');
    const nonce = newNonce();
    const group = `tm-giveup-group-${nonce}`;
    const ended = `${me}:tm-giveup-a-${nonce}`;
    const trying = `${me}:tm-giveup-b-${nonce}`;
    const poll = { id: `tm-giveup-poll-${nonce}`, groupId: group, question: 'Testlauf', options: [], multi: false, votes: [], createdBy: me, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    try {
      await ctx.step('park', async () => {
        if (!writePollPending(ended, [stampReceipt(poll, 'group-area', 'tm-giveup-ack-a')])
          || !writePollPending(trying, [stampReceipt(poll, 'group-area', 'tm-giveup-ack-b')])) throw new Error('die Test-Einträge ließen sich nicht ablegen');
        if (readCircleGroupStates().states.get(group) !== 'in-delivery') throw new Error('zwei laufende Einträge stehen nicht als „In Zustellung“ in der Faltung');
      });
      // One fixed end time, read back one ms after it: a slow device that let a
      // ms pass between here and the call no longer ends the entry after `later`.
      const endAt = Date.now();
      const later = endAt + 1;
      await ctx.step('ended', async () => {
        pollReceipts.endTrying(ended, 'tm-giveup-ack-a', endAt);
        const got = readCircleGroupStates(later).states.get(group);
        if (got !== 'not-delivered') throw new Error(`ein beendeter Eintrag macht kein X in der Zeile (${got ?? 'nichts'})`);
      });
      await ctx.step('giveup', async () => {
        const n = giveUpCircleGroup(group, later);
        if (n !== 1 || loadPollPending(ended).length !== 0) throw new Error(`„Nicht mehr senden“ nahm ${n} statt genau den beendeten Eintrag`);
        if (readCircleGroupStates(later).states.get(group) === 'not-delivered') throw new Error('nach „Nicht mehr senden“ steht das X noch');
      });
      await ctx.step('kept', async () => {
        if (loadPollPending(trying).length !== 1) throw new Error('der Eintrag, der noch versucht wird, ging mit');
        if (giveUpCircleGroup(`tm-giveup-other-${nonce}`, later) !== 0) throw new Error('eine andere Gruppe gab etwas auf');
      });
    } finally {
      writePollPending(ended, []);
      writePollPending(trying, []);
    }
  },
});

/**
 * 4161 (card 11, 11.13): „… zuweisen" for Pinnwand, Abstimmungen, „Wer bringt
 * was" and Essen. The people ticked become the item's audience (with their
 * devices and the author); everybody ticked means the whole group; every send
 * of the item — the first and each later vote, claim, edit or removal — is
 * narrowed to the audience (`audienceRecipients`, the one rule inside the
 * four `announce…`); and only the audience decides whether my name goes
 * along. Pure: made-up ids, nothing is stored or sent.
 */
const groupAudienceScenario = scenarioOf({
  id: 'family.group-audience',
  timeoutMs: 5_000,
  async run(ctx) {
    const devices: Record<string, string[]> = { 'tm-aud-anna': ['tm-aud-anna', 'tm-aud-anna-2'], 'tm-aud-bene': ['tm-aud-bene'], 'tm-aud-caro': ['tm-aud-caro'] };
    const members = Object.keys(devices);
    const of = (m: string) => devices[m] ?? [];
    const me = 'tm-aud-ich';
    let audience: string[] | undefined;
    await ctx.step('chosen', async () => {
      audience = audienceOf(members, new Set(['tm-aud-anna', 'tm-aud-bene']), of, [me]);
      if (!audience) throw new Error('zwei von drei angehakt ergibt keine Zielgruppe');
      for (const id of [me, 'tm-aud-anna', 'tm-aud-anna-2', 'tm-aud-bene']) if (!audience.includes(id)) throw new Error(`${id} fehlt in der Zielgruppe`);
      if (audience.includes('tm-aud-caro')) throw new Error('die abgewählte Person steht in der Zielgruppe');
    });
    await ctx.step('everyone', async () => {
      if (audienceOf(members, new Set(members), of, [me]) !== undefined) throw new Error('alle angehakt ergibt nicht die ganze Gruppe');
    });
    await ctx.step('resend', async () => {
      const group = [me, 'tm-aud-anna', 'tm-aud-anna-2', 'tm-aud-bene', 'tm-aud-caro'];
      const to = audienceRecipients(group, audience);
      if (to.includes('tm-aud-caro')) throw new Error('eine spätere Änderung ginge an die abgewählte Person');
      if (!to.includes('tm-aud-bene')) throw new Error('eine spätere Änderung erreicht eine ausgewählte Person nicht');
      if (audienceRecipients(group, undefined).length !== group.length) throw new Error('ein Eintrag ohne Zielgruppe geht nicht mehr an alle');
    });
    await ctx.step('name', async () => {
      const people = groupAudience(members, [], audience);
      if (people.includes('tm-aud-caro')) throw new Error('die abgewählte Person entscheidet über meinen Namen mit');
      if (groupAudience(members, []).length !== members.length) throw new Error('ohne Zielgruppe entscheidet nicht mehr die ganze Gruppe');
    });
  },
});

/**
 * 5192 (card 11, 11.69): a member who joins later gets what the group already
 * holds. The newcomer asks once (`catch_up`, one per group and line in the
 * timeline queue); each member answers with the items IT made for the whole
 * group — no audience, not deleted. Pure: made-up items and ids, nothing is
 * stored or sent.
 */
const groupCatchUpScenario = scenarioOf({
  id: 'family.group-catch-up',
  timeoutMs: 5_000,
  async run(ctx) {
    const me = 'tm-cu-ich';
    const mine = (a: string) => a === me || a === 'tm-cu-ich-2';
    const items = [
      { id: 'all', author: me },
      { id: 'second', author: 'tm-cu-ich-2' },
      { id: 'chosen', author: me, audience: [me, 'tm-cu-bene'] },
      { id: 'gone', author: me, deleted: true },
      { id: 'theirs', author: 'tm-cu-bene' },
      { id: 'nobody', author: undefined as string | undefined },
    ];
    const picked = () => pickCatchUp(items, (i) => i.author, mine).map((i) => i.id);
    await ctx.step('whole', async () => {
      const got = picked();
      if (!got.includes('all') || !got.includes('second')) throw new Error(`ein Eintrag für die ganze Gruppe fehlt (${got.join(', ')})`);
    });
    await ctx.step('assigned', async () => {
      if (picked().includes('chosen')) throw new Error('ein zugewiesener Eintrag ginge an das neue Mitglied');
      if (!pickCatchUp([{ audience: [] as string[], a: me }], (i) => i.a, mine).length) throw new Error('eine leere Zielgruppe zählt nicht als ganze Gruppe');
    });
    await ctx.step('gone', async () => {
      if (picked().includes('gone')) throw new Error('ein gelöschter Eintrag ginge mit');
    });
    await ctx.step('others', async () => {
      const got = picked();
      if (got.includes('theirs') || got.includes('nobody')) throw new Error('ein Eintrag eines anderen Mitglieds ginge von hier aus');
    });
    await ctx.step('key', async () => {
      await whenCards();
      const key = groupEventKey({ _t: 'group_event', groupId: 'tm-cu-group', action: 'catch_up', senderDeviceId: me, ts: new Date(0).toISOString() } as never);
      if (key !== 'catch_up:tm-cu-group') throw new Error(`die Frage hat keinen eigenen Platz in der Warteschlange (${String(key)})`);
    });
    // 11.7 (5192e): a list of the group for everybody takes a later member as
    // viewer and stays the group's; a made-up group, only stored here, taken
    // out again at the end.
    await ctx.step('list', async () => {
      await whenCards();
      const group = `tm-cu-group-${newNonce()}`;
      // Made the way the app makes it (CalendarScreen `handleCreateList`):
      // the list with its title, then group and viewers as a change.
      const list = addTaskList({ title: 'Testlauf-Liste' });
      try {
        updateTaskList(list.id, { groupId: group, viewers: ['tm-cu-bene'] });
        updateTaskList(list.id, { viewers: ['tm-cu-bene', 'tm-cu-neu'] });
        const got = loadTaskLists().find((l) => l.id === list.id);
        if (!got) throw new Error('die Gruppen-Liste liegt nicht');
        if (got.groupId !== group) throw new Error('die Liste hat ihre Gruppe verloren');
        if (!(got.viewers ?? []).includes('tm-cu-neu')) throw new Error('das neue Mitglied steht nicht bei den Sehenden der Liste');
        const picked = pickCatchUp([{ author: me, audience: null as string[] | null }], (i) => i.author, mine);
        if (picked.length !== 1) throw new Error('eine Liste für alle ginge nicht an das neue Mitglied');
      } finally {
        // 5744: the made-up viewers go first. Deleting a list with viewers
        // sends them a real list revoke, and a made-up device never answers —
        // every round left two orders trying for eight days (~45 a day on
        // every test device).
        updateTaskList(list.id, { viewers: [] });
        removeTaskList(list.id);
      }
      if (loadTaskLists().some((l) => l.id === list.id)) throw new Error('die Testliste ist danach nicht weg');
    });
  },
});

/** 4080: the first wait for all three receipts; a reloading partner gets RECEIPT_RELOAD_WAIT_MS more. */
const PICTURES_WAIT_MS = 180_000;
const PICTURES_WHAT = 'nicht alle Bilder bestätigt';

/**
 * 3522: several pictures in one pick — each its own message, all started
 * together on the same line (as `handleFileSelect` does), each one arrived.
 */
const pictures = scenarioOf({
  id: 'media.pictures',
  timeoutMs: 30_000 + PICTURES_WAIT_MS + RECEIPT_RELOAD_WAIT_MS,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonces = [newNonce(), newNonce(), newNonce()];
    const names = nonces.map((n) => testFileName('media.pictures', n));
    await ctx.step('send', () => Promise.all(names.map((name) => sendTestPicture(p.deviceId, name))));
    await ctx.step('receipt', async () => {
      try {
        await waitForReceipt(p, nonces, ctx.signal, PICTURES_WHAT, PICTURES_WAIT_MS);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        const got = nonces.filter((n) => hasReceipt(p.deviceId, n)).length;
        const text = err instanceof Error ? err.message : String(err);
        const tail = text.startsWith(PICTURES_WHAT) ? text.slice(PICTURES_WHAT.length) : ` (${text})`;
        throw new Error(`${p.role} hat ${got} von ${nonces.length} Bildern bestätigt${tail}${await pictureArrivalNote(p.deviceId, names)}`);
      }
    });
  },
});

/**
 * 3461bm: an appointment with the partner as invitee — the partner's device
 * accepts it, then it is called off and the partner confirms the cancel came.
 * The own test appointment is gone again at the end.
 */
const calendarInvite = scenarioOf({
  id: 'calendar.invite',
  timeoutMs: 240_000,
  async run(ctx) {
    // 3897a: the own appointments are read and written by the core's cards module.
    await whenCards();
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    const nonce = newNonce();
    const id = `testlauf-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev: CalendarEvent = {
      id,
      title: testText('calendar.invite', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: 'none',
      reminders: [],
      color: 'blue',
      organizerDeviceId: identity.deviceId,
      invitees: [{ deviceId: p.deviceId, displayName: resolvePeerName(p.deviceId), status: 'pending' }],
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const removeOwn = () => saveCalendarEvents(loadCalendarEvents().filter((e) => e.id !== id));
    try {
      await ctx.step('invite', async () => {
        saveCalendarEvents([...loadCalendarEvents(), ev]);
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', { detail: { event: ev, inviteeDeviceIds: [p.deviceId] } }));
      });
      await ctx.step('accepted', async () => {
        try {
          await waitFor(
            () => loadCalendarEvents().find((e) => e.id === id)?.invitees?.[0]?.status === 'accepted',
            ['aregoland-calendar-events-changed'],
            90_000,
            ctx.signal,
            `${p.role} hat den Termin nicht angenommen`,
          );
        } catch (err) {
          // 3600: a red names which half failed — the invitation still waiting in
          // the outbox never reached the partner; a cleared one was filed there
          // (the door's receipt) and the acceptance did not come back.
          if (ctx.signal.aborted) throw err;
          const waiting = loadCalendarPending(deriveRoomId(identity.deviceId, p.deviceId))
            .some((item) => item.kind === 'invite' && item.eventId === id);
          const failed = err instanceof Error ? err.message : String(err);
          throw new Error(`${failed} — ${waiting ? 'die Einladung liegt noch im Ausgang (nicht zugestellt)' : 'die Einladung wurde zugestellt, die Zusage kam nicht zurück'}`);
        }
      });
      await ctx.step('cancel', async () => {
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
          detail: { eventId: id, inviteeDeviceIds: [p.deviceId], origin: 'deleted', senderDeviceId: identity.deviceId, deletedAt: new Date().toISOString() },
        }));
        removeOwn();
      });
      await ctx.step('cancelSeen', () =>
        waitFor(() => hasReceipt(p.deviceId, `${nonce}c`), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat die Absage nicht bestätigt`));
    } finally {
      removeOwn();
    }
  },
});

/**
 * 3461bn: a call to a partner, announced by a test text that says the wanted
 * answer. `accept`: the partner takes it and hangs up after 8 s — the caller's
 * call log shows an outgoing call that was talked. `reject`: the partner
 * declines — the caller hears it as `aregoland-call-rejected-by-peer`.
 */
/**
 * 3483: a red call names how far it got — the caller's own call steps since it
 * dialled (call-diagnostics.ts), e.g. whether the other end confirmed ringing.
 * Without that „hat nicht angenommen“ could be a call that never arrived, one
 * not taken, or one taken whose line never came up.
 */
async function withCallTrail(since: number, wait: Promise<void>, peerId: string, signal: AbortSignal): Promise<void> {
  try {
    await wait;
  } catch (e) {
    const failed = e instanceof Error ? e.message : String(e);
    const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
    // 3766: the call's key lines and ICE tally last — the caller's trail keeps its end.
    const withIce = () => {
      const key = callKeyLinesSince(since), ice = iceTallySince(since);
      return [steps, ...(key ? [`Kern: ${key}`] : []), ...(ice ? [`ICE: ${ice}`] : [])].join(' › ');
    };
    if (signal.aborted) throw new Error(callErrorText(failed, withIce(), null, ERROR_MAX));
    // Our own call ends first — it must not ring on while the callee is asked.
    try { getTestBridge().calls.hangup(); } catch { /* nothing runs */ }
    const trail = withIce();
    throw new Error(callErrorText(failed, trail, await askCalleeTrail(peerId, signal), ERROR_MAX));
  }
}

/**
 * 3489: the callee's side of a red call — what its partner half did with the
 * announcement and the incoming call, and its own call steps. Before, only the
 * caller's steps came: „Klingeln bestätigt › Ring-Timeout" said the call rang
 * over there, not why nobody took it. Null when no answer came in 15 s.
 */
const CALLEE_TRAIL_WAIT_MS = 15_000;

async function askCalleeTrail(peerId: string, signal: AbortSignal): Promise<string | null> {
  const nonce = newNonce();
  const answer = () => {
    for (const m of historyWith(peerId)) {
      if (m.sender !== 'them') continue;
      const t = readTrailText(m.text.trim(), nonce);
      if (t !== null) return t;
    }
    return null;
  };
  try {
    await sendText(peerId, testText('calls.trail', nonce));
    await waitFor(() => answer() !== null, CHAT_EVENTS, CALLEE_TRAIL_WAIT_MS, signal, 'keine Spur');
    return answer();
  } catch {
    return null;
  }
}

/**
 * 3483: the call announcement and its wait — the partner arms itself when it
 * reads it (partner-half.ts), and its receipt says it is armed. A partner busy
 * with a call of its own says so (`<nonce>b`), and so does this device while
 * another partner's call is due here — then it asks again later. Answers the
 * nonce the partner armed for (5021: its group call receipts answer it).
 */
async function announceCall(signal: AbortSignal, p: Partner, calls: TestCalls, scenario: string): Promise<string> {
  const giveUp = Date.now() + CALL_BUSY_WAIT_MS;
  // 3592: whose side kept the call back, for the red's error.
  const waits: AnnounceWaits = { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 };
  // 3595: once busy here as a callee, this device holds its place in its own line (`waiting`).
  let placed = false;
  for (;;) {
    // 3483bt: nor while a call still runs here (a partner's, being talked or hung up).
    // 3489: nor while the app is in the background — no microphone there on iOS.
    const armed = armedForIncomingCall(), inCall = calls.inCall(), hidden = pageHidden();
    if (!armed && !inCall && !hidden) {
      const nonce = newNonce();
      setOwnCall('announcing', p.deviceId);
      await sendText(p.deviceId, testText(scenario, nonce));
      try {
        await waitFor(() => hasReceipt(p.deviceId, nonce) || hasReceipt(p.deviceId, busyNonce(nonce)),
          CHAT_EVENTS, 60_000, signal, `${p.role} hat den Anruf-Hinweis nicht bestätigt`);
      } catch (err) {
        // 3603: one announcement lost or late (the partner amid its own call) is
        // asked again inside the same wait, not red at once; silence till the end is red.
        if (signal.aborted) throw err;
        waits.unanswered++;
      }
      // Took the partner's call meanwhile (it announced to us first): ours waits.
      // 5066: taking it clears the arming — the call it took still runs here
      // (`serving`, a group call watched up to 150 s), so that waits ours too.
      const servingHere = servingPartnerCall();
      if (hasReceipt(p.deviceId, nonce) && !servingHere) return nonce;
      if (hasReceipt(p.deviceId, busyNonce(nonce))) {
        waits.partnerBusy++;
        if (hasReceipt(p.deviceId, pausedNonce(nonce))) waits.partnerPaused++;
      }
      else if (hasReceipt(p.deviceId, nonce)) {
        if (armedForIncomingCall()) waits.armedHere++; else waits.inCallHere++;
        placed = true;
      }
      setOwnCall(placed ? 'waiting' : null, p.deviceId);
    } else {
      if (armed) waits.armedHere++;
      if (inCall) waits.inCallHere++;
      if (hidden) waits.hiddenHere++;
      if (armed || inCall) placed = true;
      setOwnCall(placed ? 'waiting' : null, p.deviceId);
    }
    if (Date.now() > giveUp) throw new Error(announceGaveUpText(p.role, Math.round(CALL_BUSY_WAIT_MS / 60_000), waits));
    await pause(15_000 + Math.random() * 30_000, signal);
  }
}

/**
 * 2955iu: what the server answered the ring pushes of a call — red unless it
 * took one. 4279: a ring that got no HTTP answer at all (timeout or thrown
 * request) names the plain health GET with it, like the wake-up (3810, 3939)
 * — so a device whose whole HTTP line stood still (iPhone 02.11., every
 * scenario at once) reads as that, not as a fault of the call.
 */
async function ringsTaken(rings: string[]): Promise<void> {
  if (rings.every((r) => r === CALL_PUSH_NO_ANSWER)) {
    throw new Error(`der Anruf-Push ging los, der Server antwortete nicht (${CALL_PUSH_FETCH_TIMEOUT_MS / 1000} s); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
  if (rings.every((r) => r === CALL_PUSH_NO_ANSWER || r === CALL_PUSH_NETWORK_ERROR)) {
    throw new Error(`der Anruf-Push brach mit einem Netzfehler ab; ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
  if (!rings.includes('200')) throw new Error(`der Server nahm den Anruf-Push nicht an (${rings.join(', ')})`);
}

function callScenario(answer: 'accept' | 'reject', type: 'audio' | 'video'): Scenario {
  const id = type === 'video' ? `calls.video-${answer}` : `calls.${answer}`;
  return scenarioOf({
    id,
    // 3594: the announce wait (CALL_BUSY_WAIT_MS + its last receipt) and the call after it.
    timeoutMs: 540_000,
    async run(ctx) {
      const p = await ctx.step('partner', () => partnerContact());
      const { calls } = getTestBridge();
      try {
        await ctx.step('announce', () => announceCall(ctx.signal, p, calls, answer === 'accept' ? 'calls.accept' : 'calls.reject'));
        setOwnCall('calling', p.deviceId);
        const since = Date.now();
        let rejected = false;
        const onRejected = () => { rejected = true; };
        // 2955iu: what the server answered the ring push (`sendCallPush`).
        const rings: string[] = [];
        const onWakeSent = (e: Event) => {
          const d = (e as CustomEvent<{ kind?: string; result?: string }>).detail;
          if (d?.kind === 'call' && d.result) rings.push(d.result);
        };
        window.addEventListener('aregoland-call-rejected-by-peer', onRejected);
        window.addEventListener(WAKEUP_SENT_EVENT, onWakeSent);
        try {
          let calledAt = Date.now();
          await ctx.step('call', async () => {
            calls.leave();
            await new Promise((r) => setTimeout(r, 500));
            calledAt = Date.now();
            if (!calls.start(p.deviceId, type)) throw new Error(`${p.role} ist kein Kontakt`);
          });
          await ctx.step('rung', async () => {
            // 4135: the 20 s count from when the chat's piece stood — on a cold
            // page it may still be coming, and the call waits for it (App).
            const pieceSince = () => {
              const piece = chunkPhase('chatConversation');
              return piece.phase === 'loading' ? Infinity : piece.phase === 'loaded' ? Math.max(calledAt, piece.at) : calledAt;
            };
            try {
              await waitFor(() => rings.length > 0 || Date.now() - pieceSince() >= 20_000, [WAKEUP_SENT_EVENT], CHAT_CALL_PIECE_WAIT_MS + 20_000, ctx.signal, 'kein Anruf-Push an den Server gegangen');
              if (rings.length === 0) throw new Error('kein Anruf-Push an den Server gegangen');
            } catch (err) {
              if (ctx.signal.aborted) throw err;
              // 3803: the push has its own 15 s limit — silence here means the
              // call never sent it, not a request the network swallowed.
              // 3934: the call trail says which way out kept it back.
              const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
              const failed = `kein Anruf-Push an den Server gegangen (${Math.round((Date.now() - calledAt) / 1000)} s gewartet)`;
              throw new Error(`${failed} — ${trailTail(steps, ERROR_MAX - failed.length - 3)}`);
            }
            await ringsTaken(rings);
          });
          if (answer === 'accept') {
            await ctx.step('talked', () => withCallTrail(since,
              waitFor(
                () => loadCallLog().some((c) => c.contactId === p.deviceId && c.direction === 'outgoing' && c.timestamp >= since - 5_000 && (c.durationSeconds ?? 0) > 0),
                ['aregoland-call-logged'],
                90_000,
                ctx.signal,
                `${p.role} hat nicht angenommen oder das Gespräch kam nicht zustande`,
              ), p.deviceId, ctx.signal));
            // 5285 (card 4.136): the call started on the way the device chose —
            // relay-only with relay credentials — and, over the relay, this end
            // (the caller) looked for the direct way in the running call; it never
            // refused to open its line. Without the recording there is nothing to
            // read — skipped, not passed.
            if (!isCallDiagnosticsEnabled()) ctx.skip('path', 'Anruf-Diagnose aus');
            else await ctx.step('path', async () => {
              const entries = callDiagnosticsTrail(since).split(' › ');
              const started = entries.find((e) => e.startsWith('Anruf-Weg beim Start'));
              if (!started) throw new Error('kein „Anruf-Weg beim Start" aufgezeichnet');
              const refused = entries.find((e) => e.startsWith('Direktweg nicht freigegeben'));
              if (refused) throw new Error(`Leitung nahm keine direkten Wege an: ${refused.slice(0, 200)}`);
              if (!started.includes('über den Relay')) return; // started direct or without relay — nothing to look for
              // 5479: a WebKitGTK caller (the Linux app) keeps its relay-only line —
              // there setConfiguration rebuilds the running line and the audio stops.
              if (entries.some((e) => e.startsWith('Direktweg bleibt beim Relay'))) return;
              const medium = entries.find((e) => e.startsWith('Medienweg:') || e.startsWith('Medienweg '));
              const looked = entries.some((e) => e.startsWith('Direktweg wird im Gespräch gesucht'));
              // A line already direct at the start (rare with relay-only) makes no look.
              if (!looked && !(medium && medium.includes('direkt:'))) {
                throw new Error(`über den Relay gestartet, aber keine Direktweg-Suche (${trailTail(entries.filter((e) => /Medienweg|Direktweg|Anruf-Weg/.test(e)).join(' › ') || 'kein Medienweg', 300)})`);
              }
            });
          } else {
            await ctx.step('declined', () => withCallTrail(since,
              waitFor(() => rejected, ['aregoland-call-rejected-by-peer'], 60_000, ctx.signal, `${p.role} hat nicht abgelehnt`), p.deviceId, ctx.signal));
          }
        } finally {
          window.removeEventListener('aregoland-call-rejected-by-peer', onRejected);
          window.removeEventListener(WAKEUP_SENT_EVENT, onWakeSent);
          try { calls.hangup(); } catch { /* nothing runs */ }
          calls.leave();
        }
      } finally {
        setOwnCall(null);
      }
    },
  });
}

/**
 * 5021 (card 4.134): a group call taken — the same group call a group's call
 * button starts (`startGroupCall`: ring over the pair line, the call push
 * marked `group`, the mesh room), to the partner device. The two test devices
 * are contacts, so the ring needs no group of its own (a co-member who is no
 * contact rings only for a real group, 3509g). The partner takes it on its
 * banner (partner-half.ts `serveGroupCall`); both must see each other in the
 * call, then this side hangs up and the partner says whether its call ended
 * and let go of the shell's ongoing-call service („Anruf läuft").
 */
const GROUP_CALL_SEEN_MS = 60_000;
/** 5021d: how long both sides may take, after seeing each other, until audio flows both ways. */
const GROUP_CALL_MEDIA_MS = 30_000;
/** 5382: how long the path step waits for this end's direct-way look to end (the restart's 8 s answer time and room). */
const GROUP_CALL_PATH_MS = 12_000;
/** 5021: the line stands this long before the caller hangs up. */
const GROUP_CALL_TALK_MS = 10_000;
/** 5021: the partner's report: its alone time, its tick and the way back. */
const GROUP_CALL_REPORT_MS = GROUP_ALONE_MS + 45_000;

const groupCallAccept = scenarioOf({
  id: 'calls.group-accept',
  // 3594: the announce wait, then ring, line, talk, hang-up and the partner's report.
  timeoutMs: 600_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const { calls, groupCall } = getTestBridge();
    if (!groupCall) throw new Error('die App bietet keinen Gruppen-Anruf an');
    try {
      const nonce = await ctx.step('announce', () => announceCall(ctx.signal, p, calls, 'calls.group-accept'));
      setOwnCall('calling', p.deviceId);
      const since = Date.now();
      const rings: string[] = [];
      const onWakeSent = (e: Event) => {
        const d = (e as CustomEvent<{ kind?: string; result?: string }>).detail;
        if (d?.kind === 'call' && d.result) rings.push(d.result);
      };
      window.addEventListener(WAKEUP_SENT_EVENT, onWakeSent);
      try {
        await ctx.step('call', async () => {
          calls.leave();
          const refused = groupCall.start([p.deviceId], 'audio');
          // 5066: what ran here then — the refusal alone („Es läuft schon ein Anruf") does not say.
          if (refused) throw new Error(`der Gruppen-Anruf ging nicht los: ${refused} (hier: ${groupCall.now()?.state ?? 'kein Gruppen-Anruf'}${calls.inCall() ? ', Anruf läuft' : ''}${servingPartnerCall() ? ', Partner-Anruf in Arbeit' : ''})`);
        });
        await ctx.step('rung', async () => {
          await waitFor(() => rings.length > 0, [WAKEUP_SENT_EVENT], 20_000, ctx.signal, 'kein Anruf-Push an den Server gegangen');
          await ringsTaken(rings);
        });
        // Both sides: the partner in this call, and its receipt that it sees this device in its own.
        await ctx.step('joined', () => withCallTrail(since,
          waitFor(
            () => (groupCall.now()?.participants.includes(p.deviceId) ?? false) && hasReceipt(p.deviceId, groupJoinedNonce(nonce)),
            CHAT_EVENTS,
            GROUP_CALL_SEEN_MS,
            ctx.signal,
            groupCall.now()?.participants.includes(p.deviceId)
              ? `${p.role} steht im Anruf, meldet aber dieses Gerät nicht`
              : `${p.role} kam nicht in den Gruppen-Anruf (${groupCall.now()?.state ?? 'kein Anruf mehr'})`,
          ), p.deviceId, ctx.signal));
        // 5021d: seeing each other is not hearing each other (5019: all in the call, nobody heard anybody).
        // This side reads the partner's line, track and rising audio bytes; the partner's receipt says the same of this device.
        await ctx.step('media', () => withCallTrail(since, (async () => {
          const until = Date.now() + GROUP_CALL_MEDIA_MS;
          let mine: { ok: boolean; text: string; sending?: string } = { ok: false, text: 'nicht geprüft' };
          for (;;) {
            if (!mine.ok) mine = await groupMediaCheck(groupCall, p.deviceId);
            const theirs = hasReceipt(p.deviceId, groupMediaNonce(nonce));
            if (mine.ok && theirs) return;
            if (ctx.signal.aborted) throw new Error('abgebrochen');
            if (Date.now() > until) {
              // 5519: freund heard grosseltern, grosseltern heard nothing from freund — a fresh read says whether this side sent to it then.
              const now = theirs || !mine.ok ? mine : await groupMediaCheck(groupCall, p.deviceId);
              throw new Error([
                mine.ok ? null : `hier kein Ton von ${p.role}: ${mine.text}`,
                theirs ? null : `${p.role} meldet keinen Ton von hier${mine.ok && now.sending ? ` (hier ${now.sending})` : ''}`,
              ].filter(Boolean).join('; ') + ` (${Math.round(GROUP_CALL_MEDIA_MS / 1000)} s gewartet)`);
            }
            await pause(1_000, ctx.signal);
          }
        })(), p.deviceId, ctx.signal));
        // 5382 (card 4.137): the line to the partner was built on the way the
        // device's start chose (relay-only with relay credentials, 5286), and —
        // when this end made the line's first offer — its direct-way look ended
        // within the restart's answer time; the line still stands after it.
        // Without the recording there is nothing to read — skipped, not passed.
        if (!isCallDiagnosticsEnabled()) ctx.skip('path', 'Anruf-Diagnose aus');
        else await ctx.step('path', () => withCallTrail(since, (async () => {
          const line = `an=${p.deviceId.slice(0, 12)}…`;
          const entries = () => callDiagnosticsTrail(since).split(' › ').filter((e) => e.includes(line));
          const started = entries().find((e) => e.startsWith('Haus-Anruf Leitungsweg beim Start'));
          if (!started) throw new Error(`kein „Leitungsweg beim Start" für die Leitung zu ${p.role} aufgezeichnet`);
          // Another start (the setting off, no relay credentials) builds it with all types — nothing to look for.
          if (started.includes('über den Relay')) {
            const until = Date.now() + GROUP_CALL_PATH_MS;
            for (;;) {
              const now = entries();
              const looked = now.some((e) => e.startsWith('Haus-Anruf Direktweg wird gesucht'));
              const done = now.some((e) => e.startsWith('Haus-Anruf Leitungsweg nach Direktweg-Suche') || e.startsWith('Haus-Anruf Direktweg-Antwort kam nicht'));
              // Not looked here: the other end made the first offer and looks itself.
              if (!looked || done) break;
              if (Date.now() > until) throw new Error(`Direktweg-Suche zu ${p.role} ohne Ergebnis (${Math.round(GROUP_CALL_PATH_MS / 1000)} s gewartet)`);
              if (ctx.signal.aborted) throw new Error('abgebrochen');
              await pause(1_000, ctx.signal);
            }
          }
          if (!groupCall.now()?.participants.includes(p.deviceId)) throw new Error(`${p.role} fiel nach der Direktweg-Suche aus dem Anruf`);
        })(), p.deviceId, ctx.signal));
        // 5382: the trail says how the partner left (its line's last state here, its own words there).
        await ctx.step('hangup', () => withCallTrail(since, (async () => {
          await pause(GROUP_CALL_TALK_MS, ctx.signal);
          if (!groupCall.now()?.participants.includes(p.deviceId)) throw new Error(`${p.role} fiel vor dem Auflegen aus dem Anruf`);
          groupCall.leave();
          await waitFor(() => groupCall.now() === null, [], 10_000, ctx.signal, 'der eigene Gruppen-Anruf endete nicht');
        })(), p.deviceId, ctx.signal));
        // 5518: no report is a red that says nothing — the partner's own trail says whether its call ended and the report left.
        await ctx.step('released', async () => {
          const report = () => {
            for (const m of historyWith(p.deviceId)) {
              if (m.sender !== 'them') continue;
              const t = readTrailText(m.text.trim(), nonce);
              if (t !== null) return t;
            }
            return null;
          };
          await withCallTrail(since, waitFor(() => report() !== null, CHAT_EVENTS, GROUP_CALL_REPORT_MS, ctx.signal, `${p.role} meldete das Ende seines Anrufs nicht`), p.deviceId, ctx.signal);
          const said = report() ?? '';
          if (!said.startsWith(`${GROUP_CALL_RELEASED};`)) throw new Error(`${p.role}: ${said}`);
          return said;
        });
      } finally {
        window.removeEventListener(WAKEUP_SENT_EVENT, onWakeSent);
        groupCall.leave();
        try { calls.hangup(); } catch { /* nothing runs */ }
      }
    } finally {
      setOwnCall(null);
    }
  },
});

/**
 * 3483: how long a caller asks again while the partner (or this device) is busy with another call.
 * 3594: long enough for four others ahead in the partner's line (`noteWaiting`).
 */
const CALL_BUSY_WAIT_MS = 330_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); signal.removeEventListener('abort', done); resolve(); }
    signal.addEventListener('abort', done);
  });
}

/**
 * 3412 (card 3.1): the account on this device stands — the privacy consent of
 * the current version is stored (the start waits on it before the identity
 * goes into the app), the identity is in the app, and the server knows the
 * account (`/whoami` with the owner's proof answers `ok`).
 */
const account = scenarioOf({
  id: 'connection.account',
  // 3913: three whoami asks (3 × 7 s + pauses) and the health probe of a stall.
  timeoutMs: 40_000,
  async run(ctx) {
    await ctx.step('consent', async () => {
      if (!hasPrivacyConsent()) throw new Error('keine Datenschutz-Zustimmung zur aktuellen Fassung gespeichert');
    });
    const identity = await ctx.step('identity', async () => getTestBridge().identity);
    await ctx.step('whoami', async () => {
      await ownAccountKnown(identity);
    });
  },
});

/**
 * 3412 (card 5.7): a reminder is planned on the device — a test appointment
 * tomorrow with a 10-minute reminder lands in the plan store, and cancelling
 * it takes it out again. The appointment itself is never saved; the
 * notification permission is not asked here (that is the person's tap, P23).
 */
const reminder = scenarioOf({
  id: 'calendar.reminder',
  timeoutMs: 30_000,
  async run(ctx) {
    const nonce = newNonce();
    const id = `testlauf-erinnerung-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev = {
      id,
      title: testText('calendar.reminder', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: '10min',
      reminders: [{ preset: '10min' }],
      color: 'blue',
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const planned = async () => (await readAllReminders()).filter((r) => r.eventId === id || r.eventId.startsWith(`${id}:`));
    try {
      await ctx.step('plan', () => scheduleReminder(ev));
      await ctx.step('stored', async () => {
        const got = await planned();
        if (got.length !== 1) throw new Error(`${got.length} Erinnerungen im Plan statt einer`);
        const due = new Date(`${tomorrow}T11:50:00`).getTime();
        if (Math.abs(got[0].fireAt - due) > 60_000) throw new Error(`falsche Zeit: ${new Date(got[0].fireAt).toISOString()}`);
      });
      await ctx.step('cancel', () => cancelReminder(id));
      await ctx.step('gone', async () => {
        const got = await planned();
        if (got.length) throw new Error(`${got.length} Erinnerungen nach dem Absagen noch im Plan`);
      });
    } finally {
      await cancelReminder(id).catch(() => {});
    }
  },
});

/**
 * 3693 (card 5.4): the appointment page. A saved label is picked on the form's
 * label field and removed in Einstellungen → Alltag — a test label is written
 * to this device, removed through the same door the settings use, and must be
 * gone; the duration field reads like a clock while its list writes it out.
 * The label's removal travels to the own devices like any label removal.
 */
const labelRemove = scenarioOf({
  id: 'calendar.label-remove',
  timeoutMs: 10_000,
  async run(ctx) {
    // 3897a: card 5's store and Settings → Alltag run in the core's cards module.
    await whenCards();
    const id = `testlauf-label-${newNonce()}`;
    try {
      await ctx.step('add', async () => {
        saveLabels([...loadLabels(), { id, name: testText('calendar.label-remove', id.slice(-8)), color: 'blue', updatedAt: new Date().toISOString() }]);
        if (!loadLabels().some((l) => l.id === id)) throw new Error('the test label was not stored');
      });
      await ctx.step('remove', async () => { removeLabel(id); });
      await ctx.step('gone', async () => {
        if (loadLabels().some((l) => l.id === id)) throw new Error('the label is still stored after removing it');
      });
      await ctx.step('duration', async () => {
        const words = (mins: number) => formatDurationWords(
          mins,
          (count) => i18n.t('calendar.durationHoursLong', { count }),
          (count) => i18n.t('calendar.durationMinutesLong', { count }),
        );
        const got = [formatDurationClock(90), formatDurationClock(1440), words(15), words(60)];
        if (got[0] !== '01:30' || got[1] !== '24:00') throw new Error(`clock: ${got[0]} · ${got[1]}`);
        if (got.slice(2).some((w) => w.includes('calendar.'))) throw new Error(`list words: ${got.slice(2).join(' · ')}`);
      });
    } finally {
      if (loadLabels().some((l) => l.id === id)) removeLabel(id);
    }
  },
});

/**
 * 3576 (card 5.59): a task behind the cap of the „Aufgaben" card is reachable —
 * the „+N weitere" row names how many stand behind it, and a task just made
 * that falls behind it is found there, so the row opens by itself (Support
 * #115: a fourth task was saved and showed nowhere). Example tasks only:
 * nothing is saved, nothing leaves the device.
 */
const taskBehindCap = scenarioOf({
  id: 'calendar.task-behind-cap',
  timeoutMs: 10_000,
  async run(ctx) {
    // 3897b: the cap's rule runs in the core's cards module.
    await whenCards();
    const open = ['alt-a', 'alt-b', 'alt-c', 'neu'].map((id) => ({ id }));
    const { shown, behind } = splitAtCap(open, 3);
    await ctx.step('split', async () => {
      if (shown.map((t) => t.id).join() !== 'alt-a,alt-b,alt-c' || behind.map((t) => t.id).join() !== 'neu') {
        throw new Error(`shown ${shown.map((t) => t.id).join()} · behind ${behind.map((t) => t.id).join()}`);
      }
      const row = i18n.t('day.bubbleMoreOpen', { count: behind.length });
      if (row.startsWith('day.') || !row.includes('1')) throw new Error(`row: ${row}`);
    });
    await ctx.step('reveal', async () => {
      if (!includesTask(behind, 'neu')) throw new Error('the new task is not found behind the row');
      if (includesTask(shown, 'neu')) throw new Error('the new task is counted as shown');
      if (!includesTask([{ id: 'serie@2026-10-22' }], 'serie')) throw new Error('a series is not found by its day');
    });
  },
});

/**
 * 4698 (card 0.1.119): where a person sees group and house tasks. A group or
 * house task reaches Alltag only by the stage set for it („Keine" by default ·
 * „Nur meine" · „Alle"); a group's card shows „Sichtbare Aufgaben in der
 * Gruppe" (2–5, default 3) and open ones only (4871 — an old „Erledigte auf
 * der Karte zeigen" is dropped on read); a done task's trash deletes for the
 * whole group only for its creator; the Alltag card has its own number. With a made-up group and house; the stored value is put back as it
 * was at the end (its pot would carry a change to the own devices).
 */
const taskPlaces = scenarioOf({
  id: 'calendar.task-places',
  timeoutMs: 10_000,
  async run(ctx) {
    const before = readLocal(TASK_PLACES_KEY);
    const G = 'tm-places-gruppe';
    const H = 'tm-places-haus';
    try {
      await ctx.step('defaults', async () => {
        const g = groupTaskPlace(G);
        if (g.stage !== 'none' || g.atOnce !== 3) throw new Error(`a new group starts at ${JSON.stringify(g)}`);
        if (houseTaskStage(H) !== 'none') throw new Error('a new house starts in Alltag');
      });
      await ctx.step('group', async () => {
        setGroupTaskPlace(G, { stage: 'mine' });
        setGroupTaskPlace(G, { atOnce: 5 });
        const g = groupTaskPlace(G);
        if (g.stage !== 'mine' || g.atOnce !== 5) throw new Error(`stored ${JSON.stringify(g)}`);
        // 4871: a value written by an older app with „showDone" loses it on read.
        writeLocal(TASK_PLACES_KEY, JSON.stringify({ groups: { [G]: { stage: 'mine', atOnce: 5, showDone: true } }, houses: {} }));
        if ('showDone' in (loadTaskPlaces().groups[G] ?? {})) throw new Error('an old „Erledigte auf der Karte zeigen" was kept');
        setGroupTaskPlace(G, { atOnce: 9 });
        if (groupTaskPlace(G).atOnce !== 3) throw new Error('a number outside 2–5 was kept');
        // 5310: the filter of „Kommend" — defaults, kept per group, any number ≥ 1 or „Alle".
        const f0 = comingFilterOf(loadTaskPlaces().groups[G]);
        if (f0.range !== 'all' || f0.who !== 'all' || f0.atOnce !== 3) throw new Error(`„Kommend" starts at ${JSON.stringify(f0)}`);
        setGroupComingFilter(G, { range: 'w1' });
        setGroupComingFilter(G, { who: 'mine' });
        setGroupComingFilter(G, { atOnce: 12 });
        const f1 = comingFilterOf(loadTaskPlaces().groups[G]);
        if (f1.range !== 'w1' || f1.who !== 'mine' || f1.atOnce !== 12) throw new Error(`„Kommend" stored ${JSON.stringify(f1)}`);
        if (setGroupComingFilter(G, { atOnce: 0 }) || comingFilterOf(loadTaskPlaces().groups[G]).atOnce !== 12) throw new Error('„Sichtbare Aufgaben" 0 was kept');
        setGroupComingFilter(G, { atOnce: 'all' });
        if (comingFilterOf(loadTaskPlaces().groups[G]).atOnce !== 'all') throw new Error('„Alle" was not kept');
        if (groupTaskPlace(G).stage !== 'mine') throw new Error('the „Kommend" filter changed the stage');
        // Zeitraum counts from today; a waiting one always stays; „Nur meine" drops the others'.
        const today = '2026-01-10';
        const rows = [
          { id: 'a', day: '2026-01-11', waiting: false, mine: true },
          { id: 'b', day: '2026-01-17', waiting: false, mine: false },
          { id: 'c', day: '2026-01-18', waiting: false, mine: true },
          { id: 'd', day: '2026-02-20', waiting: false, mine: true },
          { id: 'e', waiting: true, mine: true },
        ];
        const ids = (range: 'all' | 'w1' | 'w2' | 'm1', who: 'all' | 'mine') => filterComing(rows, { range, who, atOnce: 3 }, today).map((r) => r.id).join('');
        if (ids('all', 'all') !== 'abcde') throw new Error(`„Alles" let through ${ids('all', 'all')}`);
        if (ids('w1', 'all') !== 'abe') throw new Error(`„1 Woche" let through ${ids('w1', 'all')}`);
        if (ids('w2', 'all') !== 'abce') throw new Error(`„2 Wochen" let through ${ids('w2', 'all')}`);
        if (ids('m1', 'mine') !== 'ace') throw new Error(`„1 Monat", „Nur meine" let through ${ids('m1', 'mine')}`);
      });
      // 4871: a done group task's trash — who made it decides the question
      // („bei allen in der Gruppe" / „nur bei dir") and whether the pencil shows.
      await ctx.step('delete-who', async () => {
        const me = loadIdentity()?.deviceId ?? '';
        if (isContentLockedFor({}, me)) throw new Error('a task I made counts as somebody else\'s');
        if (me && isContentLockedFor({ invitedBy: me }, me)) throw new Error('a task sent by me counts as somebody else\'s');
        if (!isContentLockedFor({ invitedBy: 'tm-places-fremd' }, me)) throw new Error('a task from somebody else counts as mine (would delete it for all)');
      });
      await ctx.step('house', async () => {
        setHouseTaskStage(H, 'all');
        if (houseTaskStage(H) !== 'all') throw new Error('the house stage was not kept');
        if (groupTaskPlace(G).stage !== 'mine') throw new Error('the house stage changed the group');
      });
      await ctx.step('alltag', async () => {
        setAlltagTasksAtOnce(4);
        if (alltagTasksAtOnce() !== 4) throw new Error('the Alltag number was not kept');
        for (const key of ['kreis.areaGroupTasks', 'kreis.tasksInAlltag', 'kreis.stageMine', 'kreis.tasksAtOnce', 'day.ownTasksHeading', 'kreis.tasksVisibleInGroup', 'kreis.tasksShowInAlltag', 'kreis.tasksNoneOpen', 'kreis.tasksNoneDone', 'kreis.tasksDeleteDone', 'kreis.taskDeleteForAll', 'kreis.taskDeleteForMe', 'kreis.tasksPageComing', 'kreis.tasksNoneComing', 'kreis.tasksFilterAria', 'kreis.tasksFilterRange', 'kreis.tasksRangeAll', 'kreis.tasksRangeWeek', 'kreis.tasksRangeTwoWeeks', 'kreis.tasksRangeMonth', 'kreis.tasksFilterWho', 'kreis.tasksFilterShow', 'kreis.tasksVisibleCount', 'kreis.tasksShowAll']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
      });
    } finally {
      if (before === null) dropLocal(TASK_PLACES_KEY);
      else writeLocal(TASK_PLACES_KEY, before);
      window.dispatchEvent(new Event(TASK_PLACES_EVENT));
    }
  },
});

/**
 * 4894u (card 0.1.119, P160): a house task's Liste, Zeitblock and „Wartet auf
 * …" are the viewer's own. Saving the editor splits them off: the house task
 * (what goes to the house and its members) gets none of them, they lie in
 * this device's map only (reach „stays: device"), and another member's device
 * — which reads its own map — shows none of mine. With a made-up house; the
 * own map is put back as it was at the end.
 */
const houseTaskOwnScenario = scenarioOf({
  id: 'house.task-own',
  timeoutMs: 10_000,
  async run(ctx) {
    const nonce = newNonce();
    const H = `testlauf-${nonce}`;
    const other = `testlauf-${nonce}-anderes`;
    const T = 'tm-aufgabe';
    const patch = {
      title: 'Testlauf: Müll rausbringen', listId: 'tm-liste', timeBlockId: 'tm-block',
      dependsOn: [{ sourceTaskId: 'tm-eigene' }], priority: 7, color: 'teal', visibleToAll: true,
    } as unknown as TaskEditorPatch;
    try {
      await ctx.step('fields', async () => {
        const fields = houseTaskFields(patch) as Record<string, unknown>;
        for (const k of ['listId', 'timeBlockId', 'dependsOn']) {
          if (k in fields) throw new Error(`the house task carries ${k}`);
        }
        if (fields.priority !== 7 || fields.color !== 'teal') throw new Error(`the house task lost its own fields: ${JSON.stringify(fields)}`);
      });
      await ctx.step('own', async () => {
        setRoomTaskOwn(H, T, houseTaskOwn(patch));
        const own = loadRoomTaskOwn(H)[T];
        if (own?.listId !== 'tm-liste' || own?.timeBlockId !== 'tm-block' || own?.dependsOn?.[0]?.sourceTaskId !== 'tm-eigene') throw new Error(`kept here: ${JSON.stringify(own)}`);
        const reach = localKeyReach(`aregoland_room_task_own_${H}`);
        if (!reach || !('stays' in reach) || reach.stays !== 'device') throw new Error(`the own choices would travel: ${JSON.stringify(reach)}`);
      });
      await ctx.step('other', async () => {
        if (loadRoomTaskOwn(other)[T]) throw new Error('another device shows my choices');
        setRoomTaskOwn(H, T, houseTaskOwn({ ...patch, listId: undefined, timeBlockId: undefined, dependsOn: null }));
        if (loadRoomTaskOwn(H)[T]) throw new Error('„Keine Liste" and no block kept the choices');
      });
    } finally {
      setRoomTaskOwn(H, T, {});
    }
  },
});

/**
 * 4699 (card 0.1.121): group appointments. A group's appointment reaches
 * Alltag only by the stage set for that group („Nur meine" = I attend it,
 * the default since 5004 · „Keine" · „Alle"); one without a group stands as before (an
 * appointment only for the others stays out); the group card's number is its
 * own, beside the tasks'; the window's new texts are there and the dropped
 * ones gone. With a made-up group; the stored value is put back at the end.
 */
const eventPlaces = scenarioOf({
  id: 'calendar.event-places',
  timeoutMs: 10_000,
  async run(ctx) {
    const before = readLocal(TASK_PLACES_KEY);
    const G = 'tm-event-places-gruppe';
    try {
      await ctx.step('defaults', async () => {
        const g = groupEventPlace(G);
        if (g.stage !== 'mine' || g.atOnce !== 3) throw new Error(`a new group starts at ${JSON.stringify(g)}`);
        let places = loadTaskPlaces();
        // 5004: without a chosen stage a group's appointment reads as „Nur meine".
        if (!eventShownInAlltag({ groupId: G }, places)) throw new Error('a group appointment I attend stays out of Alltag without a stage');
        if (eventShownInAlltag({ groupId: G, organizerAttending: false }, places)) throw new Error('a group appointment I do not attend came into Alltag without a stage');
        setGroupEventPlace(G, { stage: 'none' });
        places = loadTaskPlaces();
        if (eventShownInAlltag({ groupId: G }, places)) throw new Error('a chosen „Keine" was not kept');
        if (!eventShownInAlltag({}, places)) throw new Error('an own appointment left Alltag');
        if (eventShownInAlltag({ organizerAttending: false }, places)) throw new Error('an appointment only for the others came into Alltag');
      });
      await ctx.step('stage', async () => {
        setGroupEventPlace(G, { stage: 'mine' });
        let places = loadTaskPlaces();
        if (!eventShownInAlltag({ groupId: G }, places)) throw new Error('„Nur meine" hid one I attend');
        if (eventShownInAlltag({ groupId: G, organizerAttending: false }, places)) throw new Error('„Nur meine" showed one I do not attend');
        setGroupEventPlace(G, { stage: 'all' });
        places = loadTaskPlaces();
        if (!eventShownInAlltag({ groupId: G, organizerAttending: false }, places)) throw new Error('„Alle" hid one of the group');
        // 5004: another group without a stage reads as „Nur meine" — one there I
        // do not attend must stay out, even with „Alle" set here.
        if (eventShownInAlltag({ groupId: 'tm-event-places-andere', organizerAttending: false }, places)) throw new Error('the stage of one group opened another');
      });
      await ctx.step('beside', async () => {
        setGroupEventPlace(G, { atOnce: 5 });
        if (groupEventPlace(G).atOnce !== 5) throw new Error('the number was not kept');
        if (groupTaskPlace(G).atOnce !== 3 || groupTaskPlace(G).stage !== 'none') throw new Error('the appointments changed the tasks of the group');
        setGroupEventPlace(G, { atOnce: 9 });
        if (groupEventPlace(G).atOnce !== 3) throw new Error('a number outside 2–5 was kept');
      });
      // 4699n: a received item keeps its group only where it means something
      // here; one I only look at is not „Nur meine".
      // 4699y: a house appointment in the one window and back — an older post
      // without a duration (time = one hour, none = all day), its people with
      // me = I attend, every field a group appointment holds kept.
      await ctx.step('house', async () => {
        const me = new Set(['tm-house-ich']);
        const name = () => undefined;
        const timed = houseEventToCalendarEvent({ id: 'p1', authorId: 'tm-house-ich', authorName: 'Ich', authorRole: 'founder', title: 'Fest', text: '', badge: 'event', pinned: false, upvotes: [], comments: [], createdAt: '', eventDate: '2026-12-24', eventTime: '18:00' }, me, name);
        if (timed.duration !== '1h' || timed.startTime !== '18:00' || timed.organizerAttending === false) throw new Error(`an older timed post read as ${JSON.stringify(timed)}`);
        const allday = houseEventToCalendarEvent({ id: 'p2', authorId: 'x', authorName: 'X', authorRole: 'admin', title: 'Tag', text: '', badge: 'event', pinned: false, upvotes: [], comments: [], createdAt: '', eventDate: '2026-12-25', people: ['tm-house-du'] }, me, name);
        if (allday.duration !== 'allday' || allday.organizerAttending !== false || allday.invitees?.[0]?.deviceId !== 'tm-house-du') throw new Error(`an all-day post for somebody else read as ${JSON.stringify(allday)}`);
        const back = calendarEventToHouseInput({ ...timed, duration: 'custom', customDurationMinutes: 90, endDate: '2026-12-26', rrule: 'FREQ=WEEKLY', color: 'teal', invitees: [{ deviceId: 'tm-house-du', displayName: allday.invitees![0].displayName, status: 'accepted' }] }, 'tm-house-ich', false);
        if (back.eventTime !== '18:00' || back.customDurationMinutes !== 90 || back.endDate !== '2026-12-26' || back.rrule !== 'FREQ=WEEKLY' || back.color !== 'teal') throw new Error(`fields lost on the way back: ${JSON.stringify(back)}`);
        if (back.people.join() !== 'tm-house-ich,tm-house-du' || back.visibleToAll !== false) throw new Error(`people or the switch lost: ${JSON.stringify(back)}`);
        if (calendarEventToHouseInput({ ...allday }, 'tm-house-ich', true).people.includes('tm-house-ich')) throw new Error('one I do not attend named me');
      });
      // 4009bl: „Auf der Webseite zeigen" — on puts the appointment onto the
      // house page and feed, never for the guests of the app; off takes it off;
      // without the switch (no page) nothing changes.
      await ctx.step('house-web', async () => {
        const on = { badge: 'event', ...houseWebFields(true) };
        if (!isEventOnWeb(on as never)) throw new Error(`switched on, not on the web: ${JSON.stringify(on)}`);
        if (canSeeContent('guest', on as never)) throw new Error('switched on, a guest of the app sees it');
        const off = { ...on, ...houseWebFields(false) };
        if (isEventOnWeb(off as never)) throw new Error(`switched off, still on the web: ${JSON.stringify(off)}`);
        if (Object.keys(houseWebFields(undefined)).length !== 0) throw new Error('without a page the window changed the flag');
        for (const key of ['calendar.form.webTitle', 'calendar.form.webOn', 'calendar.form.webOff']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
      });
      await ctx.step('received', async () => {
        if (receivedGroupId(G, 'tm-event-places-fremd') !== undefined) throw new Error('a group not on this device was kept');
        if (receivedGroupId(42, 'tm-event-places-fremd') !== undefined) throw new Error('a group id that is none was kept');
        setGroupEventPlace(G, { stage: 'mine' });
        if (eventShownInAlltag({ groupId: G, viewOnly: true }, loadTaskPlaces())) throw new Error('„Nur meine" showed one I only look at');
        if (!eventShownInAlltag({ groupId: G }, loadTaskPlaces())) throw new Error('„Nur meine" hid an invitation I got');
      });
      await ctx.step('texts', async () => {
        for (const key of ['kreis.areaGroupEvents', 'kreis.eventsPageComing', 'kreis.eventsPagePast', 'kreis.eventsVisibleInGroup', 'kreis.eventsNoneComing', 'kreis.eventsNonePast', 'calendar.form.groupWhereWhat', 'calendar.form.visibleOn', 'calendar.form.visibleOff', 'day.ownEventsHeading', 'day.taskGroupFor', 'day.taskVisibleGroup']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
        for (const key of ['calendar.form.viewersTitle', 'calendar.form.groupWhoWhere', 'calendar.inviteeRemove', 'kreis.assignKind_event', 'calendar.includeSelf']) {
          if (i18n.exists(key)) throw new Error(`text ${key} is still there`);
        }
      });
    } finally {
      if (before === null) dropLocal(TASK_PLACES_KEY);
      else writeLocal(TASK_PLACES_KEY, before);
      window.dispatchEvent(new Event(TASK_PLACES_EVENT));
    }
  },
});

/**
 * 4894 (card 0.1.119 „Aras 4894 (Fassung 2 …)"): the one task window's
 * reminders are rows as the appointment's — on the due date, 1 day / 1 week
 * before, „Eigene" (n days or weeks), or one day of their own that needs no
 * due date; each row read back as the rule it was, an old single reminder as
 * one row; what is saved without a due date; the window's new texts there and
 * the dropped ones gone. Pure: nothing is written.
 */
const taskWindow = scenarioOf({
  id: 'calendar.task-window',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('rows', async () => {
      const rules = [
        { atMinutes: 540, channel: 'push' as const },
        { atMinutes: 1080, channel: 'push' as const, leadDays: 1 },
        { atMinutes: 480, channel: 'push' as const, leadDays: 7 },
        { atMinutes: 600, channel: 'push' as const, leadDays: 3 },
        { atMinutes: 600, channel: 'push' as const, leadDays: 14 },
        { atMinutes: 660, channel: 'push' as const, onDate: '2026-12-24' },
      ];
      const choices = rules.map((r) => ruleToRow(r).choice).join();
      if (choices !== 'due,day1,week1,custom,custom,date') throw new Error(`rows read as ${choices}`);
      const back = rules.map((r) => JSON.stringify(rowToRule(ruleToRow(r))));
      const want = rules.map((r) => JSON.stringify(r));
      if (back.join() !== want.join()) throw new Error(`a row did not read back: ${back.join(' | ')}`);
      const weeks = ruleToRow(rules[4]);
      if (weeks.customUnit !== 'weeks' || weeks.customN !== 2) throw new Error(`14 days read as ${weeks.customN} ${weeks.customUnit}`);
      if (ruleToRow({ offsetMinutes: 60 }).minutes !== 480) throw new Error('an old reminder lost its time');
    });
    await ctx.step('saved', async () => {
      const rows = [newReminderRow(), { ...newReminderRow(), choice: 'date' as const, date: '2026-12-24' }, { ...newReminderRow(), choice: 'day1' as const }];
      const withDue = savedTaskReminders(rows, true);
      if (withDue.reminders?.length !== 3 || withDue.reminder?.atMinutes !== 540 || withDue.reminder.leadDays) throw new Error(`with a due date ${JSON.stringify(withDue)}`);
      const without = savedTaskReminders(rows, false);
      if (without.reminders?.length !== 1 || !without.reminders[0].onDate || without.reminder) throw new Error(`without a due date ${JSON.stringify(without)}`);
      if (savedTaskReminders([], true).reminders !== undefined) throw new Error('no row saved a reminder');
    });
    await ctx.step('texts', async () => {
      for (const key of ['day.taskGroupFor', 'day.taskGroupWhat', 'day.peopleAll', 'day.peopleOnlyYou', 'day.peopleSelfRow', 'day.peopleSearch', 'day.peopleSearchNone', 'day.taskVisibleGroup', 'day.taskVisibleHouse', 'day.approvalReportSubmit', 'day.approvalWithdraw', 'day.approvalApprove', 'day.approvalReject', 'day.approvalPendingPill', 'day.taskVisibleOn', 'day.taskVisibleOff', 'day.reminderOnDue', 'day.reminderWeekBefore', 'day.reminderOnDate', 'day.blockerSearch', 'day.blockerSearchNone', 'calendar.duplicate', 'calendar.copySuffix', 'calendar.bdAddReminder']) {
        if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
      }
      // 4900: a missing key never comes back raw (humanizeMissingKey), so ask the store.
      for (const key of ['day.taskGroupWhoWhat', 'day.taskViewersTitle', 'day.editorReminderEnable', 'day.editorReminderTime']) {
        if (i18n.exists(key)) throw new Error(`text ${key} is still there`);
      }
    });
  },
});

/**
 * 4390 (card 5.39, 0.1.113 „Neue Aufgabe“, second round): a task repeats the
 * way an appointment does — „Wiederholen“, „Alle [n] [Einheit]“, the weekdays
 * with the due date's day preset, „Endet“. Reads the fields into a rule and the
 * rule back into the fields, the preset following a moved due date, and the
 * page's new texts. Nothing is written.
 */
const taskFormRepeat = scenarioOf({
  id: 'calendar.task-form-repeat',
  timeoutMs: 10_000,
  async run(ctx) {
    // 3897a: the rules run in the core's cards module.
    await whenCards();
    // 2026-11-04 is a Wednesday.
    const fresh = repeatFromRRule(undefined, '2026-11-04');
    await ctx.step('off', async () => {
      if (fresh.on || repeatToRRule(fresh) !== undefined) throw new Error('a new task repeats without the switch');
      if (fresh.weekdays.join() !== 'WE') throw new Error(`the preset weekday is ${fresh.weekdays.join()}`);
    });
    await ctx.step('weekdays', async () => {
      const rule = repeatToRRule({ ...fresh, on: true, n: 2, weekdays: ['WE', 'MO'] }) ?? '';
      if (!/FREQ=WEEKLY/.test(rule) || !/INTERVAL=2/.test(rule) || !/BYDAY=MO,WE/.test(rule)) throw new Error(`rule ${rule}`);
      const back = repeatFromRRule(rule, '2026-11-04');
      if (!back.on || back.n !== 2 || back.unit !== 'weeks' || back.weekdays.join() !== 'MO,WE') throw new Error(`read back ${JSON.stringify(back)}`);
    });
    await ctx.step('end', async () => {
      const count = repeatFromRRule(repeatToRRule({ ...fresh, on: true, unit: 'days', end: 'count', count: 3 }), '2026-11-04');
      if (count.end !== 'count' || count.count !== 3 || count.unit !== 'days') throw new Error(`count ${JSON.stringify(count)}`);
      const until = repeatFromRRule(repeatToRRule({ ...fresh, on: true, unit: 'months', end: 'until', until: '2027-03-01' }), '2026-11-04');
      if (until.end !== 'until' || until.until !== '2027-03-01') throw new Error(`until ${JSON.stringify(until)}`);
      const t = (k: string) => k;
      if (repeatUntilError({ ...fresh, on: true, end: 'until', until: '2026-11-01' }, '2026-11-04', t, 'before') !== 'before') throw new Error('an end before the due date passes');
    });
    await ctx.step('follow', async () => {
      const moved = repeatFollowAnchor(fresh, '2026-11-04', '2026-11-06');
      if (moved.weekdays.join() !== 'FR') throw new Error(`the preset stays ${moved.weekdays.join()}`);
      const chosen = repeatFollowAnchor({ ...fresh, weekdays: ['MO', 'WE'] }, '2026-11-04', '2026-11-06');
      if (chosen.weekdays.join() !== 'MO,WE') throw new Error('a chosen set of days moved with the date');
    });
    await ctx.step('names', async () => {
      const keys = ['day.taskGroupWhat', 'day.descriptionOptional', 'day.taskCreate', 'day.taskUntitled', 'day.recurEndUntilBeforeDue'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});

/**
 * 5267v (card 5 5.34/5.49, 0.1.119): „Mehrmals am Tag erledigen" with „Wie
 * oft am Tag" — a day counts as done once it was ticked that many times, on a
 * series and on a one-off task; without a count a multi-tap series is done
 * from its first tick. The series part reads example tasks only; the one-off
 * part makes one own test task „Testlauf: Mehrmals", ticks it and removes it
 * at the end (it is nobody else's, so nothing is sent to anybody).
 */
const timesPerDay = scenarioOf({
  id: 'calendar.times-per-day',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const day = '2026-11-04';
    const series = (count: number, extra: Partial<Task>): string =>
      expandTaskOccurrences([{
        id: 'tm-mehrmals-serie', title: 'Serie', status: 'open', createdAt: `${day}T06:00:00.000Z`,
        dueDate: '2026-11-01', recurrence: 'FREQ=DAILY', allowMultiTap: true, completedDates: { [day]: count }, ...extra,
      } as Task], day, day)[0]?.status ?? 'none';
    await ctx.step('rule', async () => {
      if (taskTicksNeeded({ allowMultiTap: true, timesPerDay: 3 }) !== 3) throw new Error('a count of 3 does not need 3 ticks');
      if (taskTicksNeeded({ allowMultiTap: false, timesPerDay: 3 }) !== 1) throw new Error('a count without the switch counts');
      if (taskTicksNeeded({ allowMultiTap: true }) !== 1) throw new Error('the switch without a count needs more than one tick');
      if (!isMultiTapTask({ id: 'x', title: 'x', status: 'open', allowMultiTap: true, timesPerDay: 2 } as Task)) throw new Error('a one-off task with a count does not count on the card');
    });
    await ctx.step('series', async () => {
      if (series(1, { timesPerDay: 2 }) !== 'open') throw new Error('1 of 2 ticks already done');
      if (series(2, { timesPerDay: 2 }) !== 'done') throw new Error('2 of 2 ticks not done');
      if (series(1, {}) !== 'done') throw new Error('a multi-tap series without a count is not done at its first tick');
    });
    let id: string | null = null;
    try {
      await ctx.step('one-off', async () => {
        id = addTask({ title: 'Testlauf: Mehrmals', allowMultiTap: true, timesPerDay: 2 } as Omit<Task, 'id' | 'createdAt' | 'status' | 'updatedAt'>).id;
        const first = markTaskDone(id);
        if (first?.status !== 'open') throw new Error(`after 1 of 2 ticks the task is ${first?.status}`);
        const second = markTaskDone(id);
        if (second?.status !== 'done') throw new Error(`after 2 of 2 ticks the task is ${second?.status}`);
        const back = unmarkTaskDone(id);
        if (back?.status !== 'open') throw new Error(`one tick back leaves it ${back?.status}`);
      });
    } finally {
      if (id) removeTask(id);
    }
    await ctx.step('names', async () => {
      const keys = ['day.editorMultiDay', 'day.editorMultiDayHint', 'day.editorTimesPerDay', 'day.editorSumTimesPerDay'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});

/**
 * 5267w (card 5 5.36, 0.1.119): „Muss bis zu einer Uhrzeit erledigt sein" —
 * when the due day + „Bis" passed undone, the creator's card says „Nicht bis
 * {Uhrzeit} erledigt" and the creator gets one notice at that time; nothing
 * ends by itself, a series gets the notice only. Example tasks only: the
 * planner is asked what it would put, nothing is scheduled or saved.
 */
const taskDeadline = scenarioOf({
  id: 'calendar.task-deadline',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const base = { id: 'tm-bis', title: 'Testlauf: Bis', status: 'open', createdAt: '2026-11-01T08:00:00.000Z', dueTime: '18:00' } as Task;
    await ctx.step('line', async () => {
      const at = new Date(2026, 10, 4, 18, 1);
      if (!taskDeadlinePassed({ ...base, dueDate: '2026-11-04' }, at)) throw new Error('18:01 on its day: no line');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04' }, new Date(2026, 10, 4, 17, 59))) throw new Error('17:59: a line already');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04', status: 'done' }, at)) throw new Error('done: still a line');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04', recurrence: 'FREQ=DAILY' }, at)) throw new Error('a series got the line');
      if (taskDeadlinePassed({ ...base, dueDate: '2026-11-04', status: 'snoozed', snoozedUntil: '2026-11-05' }, at)) throw new Error('moved to the next day: still a line');
    });
    await ctx.step('notice', async () => {
      const tomorrow = new Date(Date.now() + 86_400_000);
      const day = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
      const put = await previewTaskReminders([{ ...base, dueDate: day }]);
      const due = put.filter((p) => p.eventId.endsWith(':due'));
      if (due.length !== 1 || due[0].eventId !== `task-rem:tm-bis:${day}:due`) throw new Error(`notices ${JSON.stringify(due.map((p) => p.eventId))}`);
      const want = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 18, 0).getTime();
      if (due[0].fireAt !== want) throw new Error(`fires at ${new Date(due[0].fireAt).toISOString()}`);
      const text = renderReminderText(due[0].msg).title;
      if (!text.includes('Testlauf: Bis') || !text.includes('18:00')) throw new Error(`text „${text}“`);
      const none = await previewTaskReminders([{ ...base, dueDate: day, status: 'done' }]);
      if (none.some((p) => p.eventId.endsWith(':due'))) throw new Error('a done task still notices');
    });
    await ctx.step('names', async () => {
      const keys = ['day.taskDeadlineMissed', 'day.reminderText.taskDueTitle', 'day.editorDueTimeSwitch', 'day.editorDueTimeField'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});

/**
 * 5267x (card 0.1.119, Aras Q1097/Q1141/Q1142): „Abwechselnd erledigen" — who
 * is up follows from the done marks: the turn passes on only once the one up
 * did their day, a missed day keeps it with them, the creator's tick (an
 * approval mark) counts for the one up. Example tasks only: nothing is saved.
 */
const taskTurns = scenarioOf({
  id: 'calendar.task-turns',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const A = 'tm-turn-emma';
    const B = 'tm-turn-mia';
    const task = (marks: Record<string, Record<string, unknown>>): Task => ({
      id: 'tm-turns', title: 'Testlauf: Bad', status: 'open', createdAt: '2026-11-01T08:00:00.000Z',
      dueDate: '2026-11-07', recurrence: 'FREQ=WEEKLY;BYDAY=SA', invitedBy: 'tm-turn-creator', turns: { order: [A, B] },
      invitedMembers: [A, B].map((id) => ({ deviceId: id, name: id, status: 'open', updatedAt: '2026-11-01T08:00:00.000Z', ...(marks[id] ?? {}) })),
    } as unknown as Task);
    await ctx.step('first', async () => {
      const t = taskTurn(task({}), '2026-11-07');
      if (t?.up !== A || t.next !== B || t.done) throw new Error(`the first day: ${JSON.stringify(t)}`);
      if (taskTurn(task({}), '2026-11-21')?.up !== A) throw new Error('a missed day passed the turn on');
    });
    await ctx.step('passes', async () => {
      const done = task({ [A]: { occurrences: { '2026-11-07': { status: 'done' } } } });
      if (taskTurn(done, '2026-11-07')?.done !== true) throw new Error('the done day does not read done');
      if (taskTurn(done, '2026-11-14')?.up !== B) throw new Error('the turn did not pass on after the done day');
    });
    await ctx.step('creator', async () => {
      const ticked = task({ [A]: { approvedDates: { '2026-11-07': '2026-11-07T18:00:00.000Z' } } });
      if (taskTurn(ticked, '2026-11-14')?.up !== B) throw new Error('the creator\'s tick did not count for the one up');
      const wrong = task({ [B]: { occurrences: { '2026-11-07': { status: 'done' } } } });
      if (taskTurn(wrong, '2026-11-14')?.up !== A) throw new Error('a tick by the one not up passed the turn');
    });
    await ctx.step('names', async () => {
      const keys = ['day.turnsSwitch', 'day.turnsSwitchHint', 'day.turnsFirst', 'day.turnsAfter', 'day.turnsNeedRepeat', 'day.turnUp', 'day.turnNext'];
      const missing = keys.filter((k) => i18n.t(k) === k);
      if (missing.length) throw new Error(`texts missing: ${missing.join()}`);
    });
  },
});

/**
 * 4115 (card 5, 5.4/5.27; 0.1.42 „Free colour for appointments“): the colour
 * of an appointment is not limited to the eight tones. The eight tones stay
 * tone names and are the „Kräftig“ ready colours; a hex colour keeps its value;
 * a free colour is named after the nearest ready one; the lettering on it is
 * black or white by contrast. Pure: the person's own colour row is neither
 * read nor written.
 */
const freeColour = scenarioOf({
  id: 'calendar.free-colour',
  timeoutMs: 10_000,
  async run(ctx) {
    const t = (key: string, opts?: Record<string, unknown>) => String(i18n.t(key, opts));
    await ctx.step('ready', async () => {
      if (readyColors().length !== 41) throw new Error(`${readyColors().length} ready colours`);
      const strong = readyColors().filter((c) => c.shade === 'strong').map((c) => c.value);
      const missing = DEFAULT_COLOR_ROW.filter((tone) => !strong.includes(tone));
      if (missing.length) throw new Error(`tones not among the ready colours: ${missing.join()}`);
      if (toEventColor('#d55c13') !== '#D55C13' || toEventColor('blue') !== 'blue') throw new Error('a stored colour changed on reading');
    });
    await ctx.step('names', async () => {
      const near = shortColorName('#FCA0A8', t);
      if (!near.startsWith('≈ ') || near.includes('calendar.')) throw new Error(`a free colour is named ${near}`);
      const ready = shortColorName('#FCA0A7', t);
      if (ready.startsWith('≈') || ready.includes('calendar.')) throw new Error(`a ready colour is named ${ready}`);
    });
    await ctx.step('ink', async () => {
      if (inkFor('#FCA0A7') !== '#000000' || inkFor('#17559B') !== '#FFFFFF') throw new Error('the lettering ignores the contrast');
    });
    await ctx.step('paint', async () => {
      const free = eventColorPaint('#FCA0A7');
      if (free.style?.backgroundColor !== '#FCA0A7' || free.style.color !== '#000000') throw new Error(`a free colour paints ${JSON.stringify(free)}`);
      const tone = eventColorPaint('blue');
      if (tone.style || !tone.className.includes('bg-icon-blue-solid')) throw new Error(`a tone paints ${JSON.stringify(tone)}`);
    });
  },
});

/**
 * 4319 (card 0, 0.1.42 „Since 4319“): the free colour is the colour choice of
 * the whole app. A House surface on a free colour letters black or white by
 * contrast unless the House chose; a World tile keeps its nearest tone beside
 * the free colour; a time block tints 30 % of it; a free accent takes only its
 * hue on the safe lightness pair and keeps its nearest tone for older readers;
 * a House look passes a free accent only as #RRGGBB. Pure: nothing of the
 * person's is read or written (no theme is saved or applied).
 */
const colourEverywhere = scenarioOf({
  id: 'calendar.colour-everywhere',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('house', async () => {
      const light = spaceSurfacePaint('#FFF3B0', undefined);
      if (light.style?.backgroundColor !== '#FFF3B0' || !light.className.includes('text-black')) throw new Error(`a light House colour paints ${JSON.stringify(light)}`);
      const chosen = spaceSurfacePaint('#FFF3B0', 'light');
      if (!chosen.className.includes('text-white')) throw new Error('the lettering the House chose was overruled');
      const tone = spaceSurfacePaint('blue', undefined);
      if (tone.style || !tone.className.includes('bg-icon-blue-solid') || !tone.className.includes('text-white')) throw new Error(`a tone House paints ${JSON.stringify(tone)}`);
    });
    await ctx.step('world', async () => {
      const free = toneAndColor('#E8590C');
      if (free.color !== '#E8590C' || !DEFAULT_COLOR_ROW.includes(free.tone)) throw new Error(`a free tile colour stores ${JSON.stringify(free)}`);
      const tone = toneAndColor('teal');
      if (tone.color !== undefined || tone.tone !== 'teal') throw new Error(`a tone tile stores ${JSON.stringify(tone)}`);
      if (colorOfToned({ tone: 'teal', color: 'url(evil)' }) !== 'teal') throw new Error('a broken free tile colour was drawn');
    });
    await ctx.step('tint', async () => {
      const tint = eventColorTint('#E8590C');
      if (tint.style?.backgroundColor !== '#E8590C4D' || tint.style.borderColor !== '#E8590C' || tint.textClass !== 'text-fg') throw new Error(`a free tint paints ${JSON.stringify(tint)}`);
    });
    await ctx.step('accent', async () => {
      const patch = accentPatch('#E8590C');
      if (patch.accentColor !== '#E8590C' || !(DEFAULT_COLOR_ROW as readonly string[]).includes(patch.accent)) throw new Error(`a free accent stores ${JSON.stringify(patch)}`);
      if (accentPatch('pink').accentColor !== undefined) throw new Error('a tone accent kept a free colour');
      const paint = accentPaint({ accent: patch.accent, accentColor: '#E8590C' });
      if (paint.l !== FREE_ACCENT_L || paint.hue < 0 || paint.hue > 359) throw new Error(`a free accent paints ${JSON.stringify(paint)}`);
      if (FREE_ACCENT_L.light > Math.min(...Object.values(ACCENT_L).map((p) => p.light))) throw new Error('the free pair is not the safe end');
      const grey = accentPaint({ accent: 'blue', accentColor: '#8A8A8A' });
      if (grey.l !== ACCENT_L.blue) throw new Error('a grey accent did not fall back to its tone');
    });
    await ctx.step('look', async () => {
      const look = sanitizeSpaceLook({ accent: 'pink', background: 'neutral', accentColor: '#e8590c' });
      if (look?.accentColor !== '#E8590C') throw new Error(`a free House accent arrives as ${JSON.stringify(look)}`);
      const bad = sanitizeSpaceLook({ accent: 'pink', background: 'neutral', accentColor: 'url(evil)' });
      if (!bad || 'accentColor' in bad) throw new Error(`a broken House accent arrives as ${JSON.stringify(bad)}`);
    });
  },
});

/**
 * 4115r (card 5, 5.4/5.6): the viewers of a group entry. A member who is not
 * invited but ticked under „Sichtbarkeit“ gets the entry too, once, marked
 * view-only; an invitee who is also a viewer stays an invitee; the shield
 * still blocks a viewer outside its release list, and then there is no viewer
 * mark; a received viewer invitation shows without answer buttons. Pure:
 * made-up ids and entries, nothing of the person's is written (no answer is
 * given — `answerInvitation` would store it). The viewer rules run in the
 * core's cards module (4148), so the run waits for it first.
 */
const groupViewers = scenarioOf({
  id: 'calendar.viewers',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const name = (n: string) => wireName(n);
    const me = 'tm-viewers-me';
    const k = 'tm-viewers-invitee';
    const e = 'tm-viewers-viewer';
    const entry = (extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
      id: 'tm-viewers-entry',
      title: 'Elternabend',
      date: '2030-03-04',
      startTime: '19:00',
      duration: '1h',
      color: 'blue',
      organizerDeviceId: me,
      invitees: [{ deviceId: k, displayName: name('K'), status: 'pending' }],
      ...extra,
    } as CalendarEvent);
    await ctx.step('targets', async () => {
      const both = inviteTargets(entry({ viewers: [e, k] }), me);
      if (both.length !== 2 || !both.includes(e) || !both.includes(k)) throw new Error(`with viewers the entry goes to ${JSON.stringify(both)}`);
      const only = inviteTargets(entry(), me);
      if (only.length !== 1 || only[0] !== k) throw new Error(`without viewers the entry goes to ${JSON.stringify(only)}`);
    });
    await ctx.step('mark', async () => {
      const ev = entry({ viewers: [e, k] });
      const toViewer = buildCalendarInviteMessage(ev, e, name('Organizer'), me);
      if (toViewer.viewer !== true || toViewer.title !== 'Elternabend') throw new Error(`a viewer gets ${JSON.stringify(toViewer)}`);
      const toInvitee = buildCalendarInviteMessage(ev, k, name('Organizer'), me);
      if (toInvitee.viewer) throw new Error('an invitee is marked as a viewer');
      const shielded = buildCalendarInviteMessage(entry({ viewers: [e], shielded: true, shieldedRecipients: [k] }), e, name('Organizer'), me);
      if (shielded.blocked !== true || shielded.viewer || shielded.title) throw new Error(`a shielded entry reaches a viewer as ${JSON.stringify(shielded)}`);
    });
    await ctx.step('answer', async () => {
      const received: ReceivedInvitation = {
        eventId: 'tm-viewers-received',
        title: 'Elternabend',
        date: '2030-03-04',
        startTime: '19:00',
        duration: '1h',
        organizerDeviceId: 'tm-viewers-organizer',
        organizerName: name('Organizer'),
        viewer: true,
        myStatus: 'pending',
        receivedAt: '2030-03-01T10:00:00.000Z',
      } as ReceivedInvitation;
      const [shown] = invitationsToEvents([received]);
      if (!shown || shown.viewOnly !== true) throw new Error(`a viewer invitation shows as ${JSON.stringify(shown)}`);
      const [plain] = invitationsToEvents([{ ...received, viewer: undefined }]);
      if (!plain || plain.viewOnly) throw new Error('an invitation is shown view-only');
    });
  },
});

/**
 * 4927 (card 5 5.1, 5.2): how Alltag lays out an appointment pill, in this
 * device's engine and font. `month` — a Monat cell with room shows the start
 * time with the name, on its own line above it in a narrow cell and before it
 * in a wide one, the name wrapping up to three lines; an all-day appointment
 * shows no time; a withdrawn one stays one line; a full cell or one without
 * room falls back to the old one line with „+N weitere" (`null`). `week` — a
 * Woche pill shows the time from 72 px width in every mode (the multi-day mode
 * too), the 📍 place from 42 px height, and the name over the lines the height
 * leaves. Pure: nothing of the person's is read or written.
 */
const alltagPills = scenarioOf({
  id: 'calendar.pills',
  timeoutMs: 10_000,
  async run(ctx) {
    // 5015: the pill layout asks card 5 (room/done task ids), which lives in
    // the cards module — a run right after a build reload must wait for it.
    await whenCards();
    await ctx.step('month', async () => {
      const font = `600 11px ${getComputedStyle(document.documentElement).fontFamily || 'sans-serif'}`;
      const ev = (id: string, title: string, duration = '1h', withdrawal?: string) => ({ id, title, duration, withdrawal });
      const pizza = ev('testlauf-pizza', 'Pizza-Abend mit allen Nachbarn');
      const narrow = planMonthCell([pizza], 0, 120, 40, font);
      if (!narrow || narrow[0].time !== 'above' || narrow[0].lines < 2 || narrow[0].lines > 4) {
        throw new Error(`schmale Zelle: ${JSON.stringify(narrow)} statt Uhrzeit über dem Namen, 2–4 Zeilen`);
      }
      const wide = planMonthCell([pizza], 0, 120, 150, font);
      if (!wide || wide[0].time !== 'before' || wide[0].lines > 3) throw new Error(`breite Zelle: ${JSON.stringify(wide)} statt Uhrzeit vor dem Namen`);
      const short = planMonthCell([ev('testlauf-kurz', 'Kurz')], 0, 30, 150, font);
      if (!short || short[0].lines !== 1 || short[0].time !== 'before') throw new Error(`kurzer Name breit: ${JSON.stringify(short)} statt eine Zeile mit Uhrzeit`);
      const allDay = planMonthCell([ev('testlauf-tag', 'Ausflug ans Meer mit allen', 'allday')], 0, 120, 40, font);
      if (allDay && allDay[0].time !== 'none') throw new Error('ein ganztägiger Termin zeigt eine Uhrzeit');
      const mixed = planMonthCell([pizza, ev('testlauf-weg', 'Abgesagter Termin mit langem Namen', '1h', 'in-delivery')], 0, 200, 40, font);
      if (!mixed || mixed[1].lines !== 1 || mixed[1].time !== 'none') throw new Error(`ein zurückgezogener Termin: ${JSON.stringify(mixed?.[1])} statt eine Zeile`);
      const full = planMonthCell([1, 2, 3, 4, 5, 6].map((n) => ev(`testlauf-${n}`, `Kurz ${n}`)), 0, 100, 40, font);
      if (full !== null) throw new Error('eine volle Zelle fällt nicht auf eine Zeile mit „+N weitere“ zurück');
      if (planMonthCell([pizza], 0, 0, 40, font) !== null) throw new Error('eine Zelle ohne Platz zeigt mehr als eine Zeile');
    });
    await ctx.step('week', async () => {
      const big = weekPillShape({ heightPx: 60, widthPx: 120, hasAddr: true, compact: true });
      if (!big.showTime || !big.showAddr || big.titleLines < 1) throw new Error(`große Pille (mehrere Tage): ${JSON.stringify(big)} statt Uhrzeit, Ort und Name`);
      if (weekPillShape({ heightPx: 60, widthPx: 50, hasAddr: true, compact: true }).showTime) throw new Error('eine schmale Pille zeigt die Uhrzeit');
      if (weekPillShape({ heightPx: 30, widthPx: 120, hasAddr: true, compact: false }).showAddr) throw new Error('eine niedrige Pille zeigt den Ort');
      if (weekPillShape({ heightPx: 60, widthPx: 120, hasAddr: false, compact: false }).showAddr) throw new Error('eine Pille ohne Ort zeigt eine Ortszeile');
      const tall = weekPillShape({ heightPx: 100, widthPx: 120, hasAddr: false, compact: true });
      if (tall.titleLines < 3) throw new Error(`eine hohe Pille bricht den Namen nur über ${tall.titleLines} Zeilen um`);
    });
  },
});

/**
 * 5006 (card 5 5.2, 5.71): „Woche" shows 1 to 7 days side by side. `count` —
 * 6 and 7 are kept as set, more than 7 comes back as 7 and less than 1 as 1.
 * `rolling` — with 7 every day the view starts on the chosen day (not on
 * Monday) and shows 7 days in a row; with only Mo–Fr picked the seven are
 * workdays. `paging` — „Weiter" goes on behind the last shown day and
 * „Zurück" ends on the day before the first, by the set count. The stored
 * setting is put back at the end.
 */
const weekDays = scenarioOf({
  id: 'calendar.week-days',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const before = loadDaysConfig();
    const every = [0, 1, 2, 3, 4, 5, 6];
    try {
      await ctx.step('count', async () => {
        for (const [set, read] of [[6, 6], [7, 7], [9, 7], [0, 1]] as const) {
          saveDaysConfig({ ...before, count: set, selectedDays: every });
          const got = loadDaysConfig().count;
          if (got !== read) throw new Error(`eingestellt ${set} Tage, gelesen ${got} statt ${read}`);
        }
      });
      // A Wednesday, so a start on Monday would show.
      const wed = new Date(2026, 10, 18);
      await ctx.step('rolling', async () => {
        const days = computeRollingDates(wed, 7, every).map(toDateStr);
        const want = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'];
        if (days.join() !== want.join()) throw new Error(`7 Tage ab Mittwoch: ${days.join(', ')} statt ab dem gewählten Tag`);
        const work = computeRollingDates(wed, 7, [0, 1, 2, 3, 4]).map(toDateStr);
        if (work.length !== 7 || work.some((d) => { const w = new Date(`${d}T12:00:00`).getDay(); return w === 0 || w === 6; })) {
          throw new Error(`7 Tage nur Mo–Fr: ${work.join(', ')}`);
        }
        if (work[0] !== '2026-11-18') throw new Error(`7 Tage nur Mo–Fr beginnen am ${work[0]} statt am gewählten Mittwoch`);
      });
      await ctx.step('paging', async () => {
        const shown = computeRollingDates(wed, 7, every);
        const next = new Date(shown[shown.length - 1]);
        next.setDate(next.getDate() + 1);
        const after = computeRollingDates(next, 7, every).map(toDateStr);
        if (after[0] !== '2026-11-25' || after.length !== 7) throw new Error(`„Weiter“ zeigt ${after.join(', ')} statt ab 25.11.`);
        const back = computeRollingDatesBefore(wed, 7, every).map(toDateStr);
        if (back.length !== 7 || back[0] !== '2026-11-11' || back[6] !== '2026-11-17') throw new Error(`„Zurück“ zeigt ${back.join(', ')} statt 11.–17.11.`);
        const six = computeRollingDates(wed, 6, every).map(toDateStr);
        if (six.length !== 6 || six[0] !== '2026-11-18') throw new Error(`6 Tage: ${six.join(', ')}`);
      });
    } finally {
      saveDaysConfig(before);
    }
  },
});

/**
 * 4947j (card 5 5.71, 5.60): Einstellungen › Alltag as read on this device —
 * since 4947f seven groups without accordion. `tasks`: „Aufgaben auf einmal"
 * is one of its pills; `reward`: the reward reads as „Wochenziel" + „Wochen-
 * Bonus" (a stored example shows its values, „Nur Punkte" = bonus 0); `layout`:
 * the Tagesansicht rows and „Wochenplanung vorschlagen" (now the last row of
 * Wochenansicht) read; `week`: the Wochenansicht values are in range; `widget`:
 * the three switches read; `words`: the group heads and renamed rows have their
 * text, and the dropped explanations are gone. Nothing is set.
 */
const alltagSettings = scenarioOf({
  id: 'calendar.alltag-settings',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('tasks', async () => {
      const n = alltagTasksAtOnce();
      if (!TASKS_AT_ONCE.includes(n)) throw new Error(`„Aufgaben auf einmal“ liest ${n}, keine der Pillen ${TASKS_AT_ONCE.join(', ')}`);
    });
    await ctx.step('reward', async () => {
      const c = loadRewardConfig();
      if (typeof c.enabled !== 'boolean') throw new Error('„Belohnung anzeigen“ liest keinen Schalter');
      const { weeklyGoalDays: goal, weeklyBonus: bonus } = c.scheme;
      if (!Number.isInteger(goal) || goal < 1 || goal > 7) throw new Error(`Wochenziel ${goal} liegt nicht in 1–7`);
      if (!Number.isInteger(bonus) || bonus < 0 || bonus > REWARD_MAX_WEEKLY_BONUS) throw new Error(`Wochen-Bonus ${bonus} liegt nicht in 0–${REWARD_MAX_WEEKLY_BONUS}`);
      if (c.preset !== 'custom') {
        const p = REWARD_PRESETS[c.preset];
        if (p.weeklyGoalDays !== goal || p.weeklyBonus !== bonus) throw new Error(`das Beispiel ${c.preset} zeigt ${goal}/${bonus} statt seiner Werte ${p.weeklyGoalDays}/${p.weeklyBonus}`);
      }
      if (REWARD_PRESETS.pointsOnly.weeklyBonus !== 0) throw new Error('„Nur Punkte“ zeigt sich nicht als Bonus 0');
    });
    await ctx.step('layout', async () => {
      const l = loadDayLayout();
      const states = ['off', 'closed', 'open'];
      const bad = l.order.filter((k) => !states.includes(l.cards[k]));
      if (bad.length) throw new Error(`Karten ohne Aus · Zu · Offen: ${bad.join(', ')}`);
      if (typeof l.weekPlan !== 'boolean') throw new Error('„Wochenplanung vorschlagen“ liest keinen Schalter');
      if (typeof l.birthdays.show !== 'boolean') throw new Error('„Geburtstage in Alltag zeigen“ liest keinen Schalter');
      if (l.birthdays.reminders.length > BIRTHDAY_REMINDER_MAX) throw new Error(`${l.birthdays.reminders.length} Erinnerungen, mehr als ${BIRTHDAY_REMINDER_MAX}`);
    });
    await ctx.step('week', async () => {
      const d = loadDaysConfig();
      if (!(d.count >= 1 && d.count <= 7)) throw new Error(`„Tage nebeneinander“ liest ${d.count}`);
      if (d.selectedDays.length === 0) throw new Error('„Wochentage“ ist leer');
      if (!(d.startHour >= 0 && d.startHour < d.endHour && d.endHour <= 24)) throw new Error(`„Sichtbare Stunden“ ${d.startHour}–${d.endHour}`);
    });
    await ctx.step('widget', async () => {
      const w = loadDayWidgetFilter();
      for (const k of ['events', 'tasks', 'lists'] as const) {
        if (typeof w[k] !== 'boolean') throw new Error(`Widget-Schalter ${k} liest ${String(w[k])}`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of [
        'calendarSettings.groupTasks', 'calendarSettings.groupEvents', 'daySettings.layoutTitle', 'daySettings.weekTitle',
        'daySettings.birthdaysTitle', 'daySettings.cookingTitle', 'calendarSettings.widgetTitle', 'kreis.tasksAtOnce',
        'calendarSettings.rewardEnable', 'calendarSettings.rewardGoalLabel', 'calendarSettings.rewardBonusLabel',
        'daySettings.daysCount', 'daySettings.weekdays', 'daySettings.weekPlanTitle', 'calendar.icsImportMenu', 'calendar.icsExportMenu',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
      for (const key of ['daySettings.weekPlanSection', 'calendarSettings.widgetAndroidNote', 'daySettings.contactsHint', 'calendarSettings.rewardDesc', 'daySettings.ownAdd']) {
        if (i18n.exists(key)) throw new Error(`der weggefallene Text ${key} steht noch`);
      }
    });
  },
});

/**
 * 5812 (card 0.1.61 „Settings per page", 2.4.30, 5.3, 5.4): Einstellungen ›
 * Alltag is a list of pages, each gear opens only its page's settings. Renders
 * `CalendarSettingsTab` off-screen in this device's bundle. `list`: one card,
 * five rows in order — Tagesansicht, Wochenansicht, Monatsansicht, Neuer
 * Termin, Homescreen-Widget. `pages`: each page (as its gear opens it) carries
 * its title in the head and exactly its group heads. `back`: a row opens its
 * page, the back arrow returns to the list. `gear`: the page gear of „Neuer
 * Termin" is named „Neuer Termin einstellen", the Monat gear „Monatsansicht
 * einstellen", „Alltag einstellen" is gone. Nothing is set (the pages only read).
 */
const alltagSettingsPages = scenarioOf({
  id: 'calendar.settings-pages',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { default: CalendarSettingsTab } = await import('@/app/components/settings/CalendarSettingsTab');
    const noop = () => {};
    const nav = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop };
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const title = (host: HTMLElement) => [...host.querySelectorAll('header h1')].map((h) => (h.textContent ?? '').trim()).pop() ?? '';
    const rows = (host: HTMLElement) => [...host.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => (b.textContent ?? '').trim());
    const heads = (host: HTMLElement) => [...host.querySelectorAll('section h3')].map((h) => (h.textContent ?? '').trim());
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const listWant = ['Tagesansicht', 'Wochenansicht', 'Monatsansicht', 'Neuer Termin', 'Homescreen-Widget'];
    await ctx.step('list', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(CalendarSettingsTab, nav)));
        const got = rows(host);
        if (got.join(' · ') !== listWant.join(' · ')) throw new Error(`Zeilen „${got.join('“, „')}“ statt „${listWant.join('“, „')}“`);
        if (heads(host).length) throw new Error(`die Liste trägt Gruppen-Köpfe: ${heads(host).join(', ')}`);
        if (title(host) !== i18n.t('dashboard.calendar')) throw new Error(`Titel „${title(host)}“`);
      } finally { done(); }
    });
    await ctx.step('pages', async () => {
      const want: Array<[('day' | 'week' | 'month' | 'newEvent' | 'widget'), string, string[]]> = [
        ['day', 'Tagesansicht', ['groupTasks', 'groupEvents', 'layoutTitle', 'cookingTitle']],
        ['week', 'Wochenansicht', ['weekTitle']],
        ['month', 'Monatsansicht', ['birthdaysTitle']],
        ['newEvent', 'Neuer Termin', ['groupEvents']],
        ['widget', 'Homescreen-Widget', ['widgetTitle']],
      ];
      const headText = (k: string) => i18n.t(k.startsWith('group') || k === 'widgetTitle' ? `calendarSettings.${k}` : `daySettings.${k}`);
      for (const [page, name, groups] of want) {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          flushSync(() => root.render(createElement(CalendarSettingsTab, { ...nav, page })));
          if (title(host) !== name) throw new Error(`${page}: Titel „${title(host)}“ statt „${name}“`);
          const got = heads(host).map((h) => h.toLowerCase());
          const soll = groups.map((g) => headText(g).toLowerCase());
          if (got.join(' · ') !== soll.join(' · ')) throw new Error(`„${name}“: Gruppen „${got.join('“, „')}“ statt „${soll.join('“, „')}“`);
          const text = host.textContent ?? '';
          const has = (k: string) => text.includes(i18n.t(k));
          if (page === 'day' && (has('settings.durationPresets') || has('calendar.savedLabels'))) throw new Error('„Tagesansicht“ trägt Dauer-Vorschläge oder Labels');
          if (page === 'day' && !(has('calendarSettings.spaceLayersTitle') && has('calendar.icsImportMenu'))) throw new Error('„Tagesansicht“ ohne Haus-Termine oder .ics');
          if (page === 'newEvent' && !(has('settings.durationPresets') && has('calendar.savedLabels'))) throw new Error('„Neuer Termin“ ohne Dauer-Vorschläge oder Labels');
          if (page === 'newEvent' && (has('calendarSettings.spaceLayersTitle') || has('calendar.icsImportMenu'))) throw new Error('„Neuer Termin“ trägt Haus-Termine oder .ics');
        } finally { done(); }
      }
    });
    await ctx.step('back', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(CalendarSettingsTab, nav)));
        const row = [...host.querySelectorAll('button')].find((b) => !b.closest('header') && (b.textContent ?? '').trim() === 'Wochenansicht');
        if (!row) throw new Error('keine Zeile „Wochenansicht“');
        flushSync(() => row.click());
        await tick();
        if (title(host) !== 'Wochenansicht') throw new Error(`die Zeile öffnet „${title(host)}“`);
        const back = host.querySelector<HTMLElement>('header [data-device-back]');
        if (!back) throw new Error('kein Zurück-Pfeil auf „Wochenansicht“');
        flushSync(() => back.click());
        await tick();
        if (rows(host).join(' · ') !== listWant.join(' · ')) throw new Error(`Zurück zeigt „${rows(host).join('“, „')}“ statt der Liste`);
      } finally { done(); }
    });
    await ctx.step('gear', async () => {
      const { default: AppHeader } = await import('@/app/components/AppHeader');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(AppHeader, { title: i18n.t('calendar.newEvent'), ...nav, pageGear: { label: i18n.t('calendar.gearNewEvent'), onSettings: noop } })));
        if (!host.querySelector('header [aria-label="Neuer Termin einstellen"]')) throw new Error('kein Zahnrad „Neuer Termin einstellen“ im Kopf');
      } finally { done(); }
      if (i18n.t('calendar.gearMonth') !== 'Monatsansicht einstellen') throw new Error(`Monat-Zahnrad heißt „${i18n.t('calendar.gearMonth')}“`);
      if (i18n.exists('calendar.gearModule')) throw new Error('„Alltag einstellen“ steht noch');
    });
  },
});

/**
 * 5812bx (card 0 App Module 0.1.124 „The page pattern", 0.1.61 „Settings per
 * page"; card 4 4.3, 4.55): Menschen after the page pattern. Renders off-screen
 * in this device's bundle; nothing of the person's is written.
 * `list`: Einstellungen › Menschen is one card of five rows in order — Liste,
 * Chat, Kontakte, Profil-Sichtbarkeit, Anrufe — and no group head of its own.
 * `pages`: each page (as a gear opens it) carries its title in the head and
 * only its own group (Kontakte may add „Schutz" on a child account).
 * `back`: a row opens its page, the back arrow returns to the list.
 * `gear`: the chat head's gear is named „Chat einstellen".
 * `delete` (4.55): a made-up contact's page — „Löschen" in the bar asks there
 * („Kontakt „…“ löschen?"), Abbrechen keeps it, the second „Löschen" asks
 * „Bist du sicher?", „Ja, löschen" removes once (a stand-in, nothing deleted).
 * `relic` (4.55): a made-up call whose name is a bare device id stands in the
 * list under the resolved name, never the device id (the list's rules only).
 */
const menschenPages = scenarioOf({
  id: 'connection.menschen-pages',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { default: MenschenSettingsTab } = await import('@/app/components/settings/MenschenSettingsTab');
    const noop = () => {};
    const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
    const nav = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, t };
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const title = (host: HTMLElement) => [...host.querySelectorAll('header h1')].map((h) => (h.textContent ?? '').trim()).pop() ?? '';
    const rows = (host: HTMLElement) => [...host.querySelectorAll('button')].filter((b) => !b.closest('header')).map((b) => (b.textContent ?? '').trim());
    const heads = (host: HTMLElement) => [...host.querySelectorAll('section h3')].map((h) => (h.textContent ?? '').trim().toLowerCase());
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const listWant = ['Liste', 'Chat', 'Kontakte', 'Profil-Sichtbarkeit', 'Anrufe'];
    await ctx.step('list', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(MenschenSettingsTab, nav)));
        const got = rows(host);
        if (got.join(' · ') !== listWant.join(' · ')) throw new Error(`Zeilen „${got.join('“, „')}“ statt „${listWant.join('“, „')}“`);
        if (heads(host).length) throw new Error(`die Liste trägt Gruppen-Köpfe: ${heads(host).join(', ')}`);
        if (title(host) !== i18n.t('dashboard.menschen')) throw new Error(`Titel „${title(host)}“`);
      } finally { done(); }
    });
    await ctx.step('pages', async () => {
      const want: Array<['liste' | 'chat' | 'kontakte' | 'sichtbarkeit' | 'anrufe', string, string]> = [
        ['liste', 'Liste', 'settings.menschenPage.groupList'],
        ['chat', 'Chat', 'settings.menschenPage.groupTransfer'],
        ['kontakte', 'Kontakte', 'settings.menschenPage.groupContacts'],
        ['sichtbarkeit', 'Profil-Sichtbarkeit', 'settings.profileVisibility'],
        ['anrufe', 'Anrufe', 'settings.menschenPage.groupCalls'],
      ];
      const schutz = i18n.t('settings.menschenPage.groupProtection').toLowerCase();
      for (const [page, name, group] of want) {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          flushSync(() => root.render(createElement(MenschenSettingsTab, { ...nav, page })));
          if (title(host) !== name) throw new Error(`${page}: Titel „${title(host)}“ statt „${name}“`);
          const got = heads(host).filter((h) => !(page === 'kontakte' && h === schutz));
          const soll = i18n.t(group).toLowerCase();
          if (got.join(' · ') !== soll) throw new Error(`„${name}“: Gruppen „${got.join('“, „')}“ statt „${soll}“`);
        } finally { done(); }
      }
    });
    await ctx.step('back', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(MenschenSettingsTab, nav)));
        const row = [...host.querySelectorAll('button')].find((b) => !b.closest('header') && (b.textContent ?? '').trim() === 'Anrufe');
        if (!row) throw new Error('keine Zeile „Anrufe“');
        flushSync(() => row.click());
        await tick();
        if (title(host) !== 'Anrufe') throw new Error(`die Zeile öffnet „${title(host)}“`);
        const back = host.querySelector<HTMLElement>('header [data-device-back]');
        if (!back) throw new Error('kein Zurück-Pfeil auf „Anrufe“');
        flushSync(() => back.click());
        await tick();
        if (rows(host).join(' · ') !== listWant.join(' · ')) throw new Error(`Zurück zeigt „${rows(host).join('“, „')}“ statt der Liste`);
      } finally { done(); }
    });
    await ctx.step('gear', async () => {
      const { default: AppHeader } = await import('@/app/components/AppHeader');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(AppHeader, { title: 'Chat', ...nav, pageGear: { label: i18n.t('chat.settingsGear'), onSettings: noop } })));
        if (!host.querySelector('header [aria-label="Chat einstellen"]')) throw new Error('kein Zahnrad „Chat einstellen“ im Kopf');
      } finally { done(); }
    });
    await ctx.step('delete', async () => {
      const { ContactDetailModal } = await import('@/app/components/ContactDetailModal');
      // A made-up contact (device-id shaped, in no store); the remove is a stand-in.
      const id = 'a5812b0de1e7';
      const removed: string[] = [];
      const contact = { id, name: 'Testkontakt Löschen', type: 'individual' as const, categories: [], avatar: '' };
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(ContactDetailModal, {
          contact, inFrame: true, onClose: noop, onUpdateContact: noop,
          onRemoveContact: (cid: string) => { removed.push(cid); },
          onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
        })));
        const btn = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => !b.closest('header') && (b.textContent ?? '').trim() === label);
        const del = i18n.t('common.delete');
        const first = btn(del);
        if (!first) throw new Error('kein „Löschen“ in der Leiste');
        flushSync(() => first.click());
        await tick();
        const ask = i18n.t('contactDetail.deleteTitle', { name: contact.name });
        if (!(host.textContent ?? '').includes(ask)) throw new Error(`Stufe 1 fragt nicht „${ask}“`);
        if (document.querySelector('[role="alertdialog"]')) throw new Error('es öffnet ein Fenster statt der Frage in der Leiste');
        const keep = btn(i18n.t('common.cancel'));
        if (!keep) throw new Error('kein „Abbrechen“ in Stufe 1');
        flushSync(() => keep.click());
        await tick();
        if (removed.length) throw new Error('„Abbrechen“ hat gelöscht');
        const again = btn(del);
        if (!again) throw new Error('nach „Abbrechen“ steht „Löschen“ nicht wieder');
        flushSync(() => again.click());
        await tick();
        const second = btn(del);
        if (!second) throw new Error('Stufe 1 ohne „Löschen“');
        flushSync(() => second.click());
        await tick();
        if (!(host.textContent ?? '').includes(i18n.t('common.confirmSureTitle'))) throw new Error('Stufe 2 fragt nicht „Bist du sicher?“');
        const yes = btn(i18n.t('common.confirmYesDelete'));
        if (!yes) throw new Error('kein „Ja, löschen“');
        flushSync(() => yes.click());
        await tick();
        if (removed.join(',') !== id) throw new Error(`„Ja, löschen“ löschte ${removed.length}× (${removed.join(', ') || 'nichts'})`);
      } finally { done(); }
    });
    await ctx.step('relic', async () => {
      const { buildMenschenFrom, gatherMenschen } = await import('@/app/lib/menschen');
      // A made-up call whose stored name is another bare device id (old call logs).
      const id = 'a5812b0de1e8';
      const g = gatherMenschen();
      g.calls = [...g.calls, { id: 'tm-5812bx-relic', contactId: id, contactName: 'b5812b0de1e9', callType: 'audio', direction: 'incoming', timestamp: Date.now(), durationSeconds: 12 }];
      const resolved = 'Aufgelöster Name';
      const entries = buildMenschenFrom(g, {
        name: (rid) => (rid === id ? resolved : rid),
        requestName: (r) => r.displayName ?? r.deviceId,
        sharePreview: (n) => n,
        hidden: () => false,
      });
      const row = entries.find((e) => e.id === id);
      if (!row) throw new Error('der Anruf steht nicht in der Liste');
      if (row.name !== resolved) throw new Error(`die Zeile heißt „${row.name}“ statt des aufgelösten Namens`);
    });
  },
});

/**
 * 6051k (card 2 My Account 2.1.20, 2.4.27, 2.4.28; card 10 CloudSettingsTab):
 * the card „Daten löschen" stands at the very bottom of the profile, below
 * „Speichern", and no longer in the Wolke. Renders off-screen in this device's
 * bundle; nothing is deleted — every question is answered with „Abbrechen",
 * and the account deletion is a stand-in that only counts.
 * `place`: ProfileScreen — the group „Daten löschen" comes after the
 * „Speichern" button, is the last group of the page, and carries „Profildaten
 * löschen", „Konto löschen", „Lokal löschen" in this order.
 * `wolke`: CloudSettingsTab — no „Daten löschen"; „Datenexport (DSGVO)" is the
 * last group.
 * `ask`: each row asks first (the question stands, the dialog stands for a
 * moment only); „Abbrechen" closes it, the profile stays as it was and the
 * account deletion never ran. „Konto löschen" on a device that is offline or
 * not confirmed is greyed out instead — then its hint stands and no question.
 */
const dataDeletionProfile = scenarioOf({
  id: 'connection.data-deletion-profile',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const noop = () => {};
    const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
    const nav = { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop };
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const settle = () => new Promise<void>((r) => setTimeout(r, 80));
    const groupTitle = i18n.t('settings.deleteData');
    const heads = (host: HTMLElement) => [...host.querySelectorAll('section h3')];
    const rowsWant = [i18n.t('settings.deleteProfile'), i18n.t('settings.resetAccount'), i18n.t('settings.localDeleteAction')];
    const dialogText = () => openDialogs().map((d) => d.textContent ?? '').join(' ');
    const dialogButton = (text: string): HTMLButtonElement | undefined => {
      for (const d of openDialogs()) {
        const hit = [...d.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === text);
        if (hit) return hit;
      }
      return undefined;
    };
    const waitClosed = async () => {
      const until = Date.now() + 2_000;
      while (openDialogs().length && Date.now() < until) await settle();
      if (openDialogs().length) throw new Error('nach „Abbrechen“ steht die Frage noch');
    };
    await ctx.step('place', async () => {
      const { default: ProfileScreen } = await import('@/app/components/ProfileScreen');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(ProfileScreen, { ...nav, onResetAccount: async () => ({ ok: true }) as never })));
        await settle();
        const all = heads(host);
        const head = all.find((h) => (h.textContent ?? '').trim() === groupTitle);
        if (!head) throw new Error(`keine Gruppe „${groupTitle}“ im Profil`);
        if (all[all.length - 1] !== head) throw new Error(`nach „${groupTitle}“ steht noch „${(all[all.length - 1].textContent ?? '').trim()}“`);
        const save = [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('common.save'));
        if (!save) throw new Error('kein „Speichern“ im Profil');
        if (!(save.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error(`„${groupTitle}“ steht über „Speichern“`);
        const text = head.closest('section')?.textContent ?? '';
        const at = rowsWant.map((r) => text.indexOf(r));
        if (at.some((i) => i < 0)) throw new Error(`es fehlt „${rowsWant.filter((_, i) => at[i] < 0).join('“, „')}“`);
        if (!(at[0] < at[1] && at[1] < at[2])) throw new Error(`Reihenfolge nicht „${rowsWant.join('“, „')}“`);
      } finally { done(); }
    });
    await ctx.step('wolke', async () => {
      const { default: CloudSettingsTab } = await import('@/app/components/settings/CloudSettingsTab');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(CloudSettingsTab, { ...nav, onOpenSearch: noop })));
        await settle();
        const all = heads(host).map((h) => (h.textContent ?? '').trim());
        if (all.includes(groupTitle)) throw new Error(`„${groupTitle}“ steht noch in der Wolke`);
        const last = all[all.length - 1];
        if (last !== i18n.t('settings.gdprExport')) throw new Error(`letzte Gruppe der Wolke „${last ?? '—'}“ statt „${i18n.t('settings.gdprExport')}“`);
      } finally { done(); }
    });
    await ctx.step('ask', async () => {
      const { default: DataDeletionSection } = await import('@/app/components/settings/DataDeletionSection');
      const { PROFILE_KEY } = await import('@/app/lib/own-profile-sync');
      let resets = 0;
      const profileBefore = readLocal(PROFILE_KEY);
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;');
      try {
        flushSync(() => root.render(createElement(DataDeletionSection, { t, onResetAccount: async () => { resets += 1; return { ok: false, error: 'testlauf' } as never; } })));
        const ask = async (row: string, titleKey: string) => {
          const btn = host.querySelector<HTMLButtonElement>(`button[aria-label="${row}"]`);
          if (!btn) throw new Error(`kein Knopf an „${row}“`);
          if (btn.disabled) return false;
          flushSync(() => btn.click());
          await settle();
          const want = i18n.t(titleKey);
          if (!dialogText().includes(want)) throw new Error(`„${row}“ fragt nicht „${want}“`);
          const cancel = dialogButton(i18n.t('common.cancel'));
          if (!cancel) throw new Error(`kein „Abbrechen“ an der Frage von „${row}“`);
          flushSync(() => cancel.click());
          await waitClosed();
          return true;
        };
        await ask(rowsWant[0], 'settings.deleteProfileConfirmTitle');
        if (!(await ask(rowsWant[1], 'settings.resetConfirmTitle'))) {
          // offline or not confirmed: greyed out, and it says why
          const text = host.textContent ?? '';
          if (!text.includes(deviceLockedHint(t)) && !text.includes(i18n.t('settings.resetOfflineHint'))) throw new Error('„Konto löschen“ ist gesperrt, ohne zu sagen warum');
        }
        await ask(rowsWant[2], 'settings.localDeleteConfirmTitle');
        if (resets) throw new Error(`die Konto-Löschung lief ${resets}×`);
        if (readLocal(PROFILE_KEY) !== profileBefore) throw new Error('das Profil hat sich geändert');
      } finally { done(); }
    });
  },
});

/**
 * 5812 (card 0 App Module 0.1.124 „The page pattern", 0.1.8): every former
 * window in Alltag is a page — the one header, the content in cards with a
 * heading over each, the actions fixed in a bottom bar, deleting asks in that
 * bar. Renders the appointment's page (`EventDetailModal`, a made-up own
 * appointment of a weekly series, one invitee) and „Farbe wählen" off-screen
 * in this device's bundle. `detail`: the header's h1 is the title, the card
 * heads TERMIN and EINGELADENE stand, the bar holds Löschen · Duplizieren in
 * one row and „Bearbeiten" last. `delete`: „Löschen" turns the bar into the
 * question (stage 1 with the three series choices), no dialog opens, the
 * second tap gives stage 2 „Bist du sicher?" with „Ja, löschen"; „Abbrechen"
 * brings the bar back and nothing was deleted. `color`: „Mehr Farben" opens
 * the page „Farbe wählen" (header, heads FARBEN AUSWAHL, EIGENE FARBE,
 * VORSCHAU, bar „Übernehmen"); back closes it. Nothing of the person's is
 * read or written.
 */
const pagePattern = scenarioOf({
  id: 'calendar.page-pattern',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const { EventDetailModal } = await import('@/app/components/CalendarScreen');
    const noop = () => {};
    const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const heads = (el: ParentNode) => [...el.querySelectorAll('section h3')].map((h) => (h.textContent ?? '').trim().toLowerCase());
    const label = (b: Element) => (b.textContent ?? '').trim();
    const event = {
      id: 'tm-page-pattern-5812', title: 'Prüf-Termin', date: '2026-12-07', startTime: '15:30', duration: '1h',
      reminder: 'none', color: 'blue', rrule: 'FREQ=WEEKLY',
      invitees: [{ deviceId: 'AL-TM-PAGE-5812', displayName: 'Prüf-Gast', status: 'accepted' }],
    } as unknown as Parameters<typeof EventDetailModal>[0]['event'];
    let deleted = 0;
    const page = () => createElement(EventDetailModal, {
      event, instanceDate: '2026-12-14', onClose: noop, onEdit: noop, onDuplicate: noop,
      onDelete: () => { deleted += 1; },
      onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
    });
    const delWord = i18n.t('common.delete');
    await ctx.step('detail', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(page()));
        const h1 = (host.querySelector('header h1')?.textContent ?? '').trim();
        if (h1 !== 'Prüf-Termin') throw new Error(`Kopf „${h1}“ statt des Termintitels`);
        const got = heads(host);
        for (const k of ['calendar.detailCardEvent', 'calendar.invitees']) {
          if (!got.includes(i18n.t(k).toLowerCase())) throw new Error(`keine Überschrift „${i18n.t(k)}“ (stehen: ${got.join(', ')})`);
        }
        const bar = host.querySelector('[data-page-bar]');
        if (!bar) throw new Error('kein Balken unten');
        const buttons = [...bar.querySelectorAll('button')].map(label);
        const want = [delWord, i18n.t('calendar.duplicate'), i18n.t('common.edit')];
        if (buttons.join(' · ') !== want.join(' · ')) throw new Error(`Balken „${buttons.join('“, „')}“ statt „${want.join('“, „')}“`);
        if (host.querySelector('[role="dialog"], [role="alertdialog"]')) throw new Error('die Seite steht in einem Fenster');
      } finally { done(); }
    });
    await ctx.step('delete', async () => {
      const { host, root, done } = probeRoot(ctx.signal, css);
      deleted = 0;
      try {
        flushSync(() => root.render(page()));
        const del = [...host.querySelectorAll('[data-page-bar] button')].find((b) => label(b) === delWord) as HTMLElement | undefined;
        if (!del) throw new Error(`kein „${delWord}“ im Balken`);
        flushSync(() => del.click());
        await tick();
        const q = () => host.querySelector('[data-page-delete-stage]');
        if (q()?.getAttribute('data-page-delete-stage') !== '1') throw new Error('der Balken wird nicht zur Frage');
        if (document.querySelector('[role="alertdialog"]')) throw new Error('ein Fenster geht auf');
        if (!(q()?.textContent ?? '').includes('„Prüf-Termin“')) throw new Error('die Frage nennt den Termin nicht');
        if ((q()?.querySelectorAll('[role="radio"]').length ?? 0) !== 3) throw new Error('keine drei Serien-Wahlen');
        const again = [...(q()?.querySelectorAll('button') ?? [])].find((b) => label(b) === delWord) as HTMLElement | undefined;
        if (!again) throw new Error(`kein zweites „${delWord}“ in der Frage`);
        flushSync(() => again.click());
        await tick();
        if (q()?.getAttribute('data-page-delete-stage') !== '2') throw new Error('keine zweite Stufe');
        const text = q()?.textContent ?? '';
        if (!text.includes(i18n.t('common.confirmSureTitle')) || !text.includes(i18n.t('common.confirmYesDelete'))) throw new Error('Stufe 2 ohne „Bist du sicher?“ oder „Ja, löschen“');
        const cancel = [...(q()?.querySelectorAll('button') ?? [])].find((b) => label(b) === i18n.t('common.cancel')) as HTMLElement | undefined;
        if (!cancel) throw new Error('kein „Abbrechen“');
        flushSync(() => cancel.click());
        await tick();
        if (q()) throw new Error('„Abbrechen“ lässt die Frage stehen');
        if (deleted !== 0) throw new Error('es wurde gelöscht');
      } finally { done(); }
    });
    await ctx.step('color', async () => {
      const { default: EventColorField } = await import('@/app/components/EventColorField');
      const { host, root, done } = probeRoot(ctx.signal, css);
      try {
        flushSync(() => root.render(createElement(EventColorField, { value: 'blue', onChange: noop, previewTitle: 'Prüf-Termin', ariaLabel: 'Farbe' })));
        const more = host.querySelector<HTMLElement>(`[aria-label="${i18n.t('common.colors.more')}"]`);
        if (!more) throw new Error('kein „Mehr Farben“');
        flushSync(() => more.click());
        const colorPage = document.querySelector<HTMLElement>('[data-color-page]');
        if (!colorPage) throw new Error('„Farbe wählen“ ist keine Seite');
        colorPage.style.visibility = 'hidden';
        if (colorPage.closest('[role="dialog"]')) throw new Error('„Farbe wählen“ steht in einem Fenster');
        const h1 = (colorPage.querySelector('header h1')?.textContent ?? '').trim();
        if (h1 !== i18n.t('common.colors.sheetTitle')) throw new Error(`Kopf „${h1}“`);
        const got = heads(colorPage);
        for (const k of ['common.colors.selection', 'common.colors.own', 'common.colors.preview']) {
          if (!got.includes(i18n.t(k).toLowerCase())) throw new Error(`keine Überschrift „${i18n.t(k)}“`);
        }
        const take = [...colorPage.querySelectorAll('[data-page-bar] button')].map(label);
        if (take.join() !== i18n.t('common.colors.take')) throw new Error(`Balken „${take.join('“, „')}“`);
        const back = colorPage.querySelector<HTMLElement>('header [data-device-back]');
        if (!back) throw new Error('kein Zurück-Pfeil');
        flushSync(() => back.click());
        await tick();
        if (document.querySelector('[data-color-page]')) throw new Error('Zurück schließt „Farbe wählen“ nicht');
      } finally { done(); }
    });
  },
});

/**
 * 4111 (card 5.3, 0.1.35, 0.1.108): the Alltag bar in one row. Renders the
 * view tabs as the bar draws them — narrow form, symbols only — off-screen in
 * this device's bundle and reads them: three tabs, each with its symbol and no
 * visible word, named „Monat", „Woche", „Tag" for the speech output, one
 * selected. Then the bar's short dates in this device's engine: Tag „30.10.",
 * Woche „30.10.–01.11." and the first day alone, Monat „Okt. 26". Since 4927
 * (same step): the steps the date grows through, longest first, in this
 * device's engine — Tag „Freitag, 30. Oktober 2026" … „30. Okt." … „30.10.",
 * Woche the span in the language's form down to the first day, Monat „Oktober
 * 2026" … „Okt. 26", no step twice; and the date picker keeps six week rows.
 * Since 4927o: the ‹ › arrows stand on the first rungs (every growth step), the
 * numeric forms never with arrows; the month picker shows twelve tiles in the
 * group „Monat wählen", the shown month pressed, ‹ › „Voriges/Nächstes Jahr".
 * Pure: nothing of the person's is read or written.
 */
const alltagBar = scenarioOf({
  id: 'calendar.bar',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('tabs', async () => {
      const names = [i18n.t('calendar.month'), i18n.t('calendar.viewWeek'), i18n.t('calendar.viewDay')];
      if (names[1] !== 'Woche' || names[2] !== 'Tag') throw new Error(`die Reiter heißen „${names.join('", „')}"`);
      const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
      try {
        flushSync(() => root.render(createElement(Tabs<string>, {
          size: 'compact', symbolsOnly: true, ariaLabel: i18n.t('calendar.viewTabs'), value: 'day', onChange: () => {},
          options: [
            { value: 'month', label: names[0], icon: CalendarGlyph },
            { value: 'week', label: names[1], icon: Columns3 },
            { value: 'day', label: names[2], icon: Sun },
          ],
        })));
        const tabs = [...probe.querySelectorAll('[role="tab"]')];
        if (tabs.length !== 3) throw new Error(`${tabs.length} Reiter gezeichnet`);
        tabs.forEach((tab, i) => {
          if (tab.getAttribute('aria-label') !== names[i]) throw new Error(`Reiter ${i + 1} heißt „${tab.getAttribute('aria-label')}"`);
          if (!tab.querySelector('svg')) throw new Error(`„${names[i]}" ohne Symbol`);
          if ((tab.textContent ?? '').trim()) throw new Error(`„${names[i]}" zeigt Text „${tab.textContent?.trim()}"`);
        });
        if (tabs[2].getAttribute('aria-selected') !== 'true') throw new Error('„Tag" ist nicht gewählt');
      } finally { done(); }
    });
    await ctx.step('date', async () => {
      const a = new Date(2026, 9, 30);
      const b = new Date(2026, 10, 1);
      const want = (got: string, soll: string, was: string) => { if (got !== soll) throw new Error(`${was}: „${got}" statt „${soll}"`); };
      want(barDay('de', a), '30.10.', 'Tag');
      want(barMonth('de', a), 'Okt. 26', 'Monat');
      const week = barWeek('de', [a, new Date(2026, 9, 31), b]);
      want(week.span, '30.10.–01.11.', 'Woche');
      want(week.first, '30.10.', 'Woche, erster Tag');
      want(barWeek('de', [a]).span, '30.10.', 'Woche mit einem Tag');
      // 4927: the steps the date grows through, longest first.
      // Engines differ in the spaces of a date (Chromium's `formatRange` puts thin
      // spaces around „–", Node plain ones): compare with every space as one.
      const flat = (x: string) => x.replace(/\s+/gu, ' ');
      const same = (got: readonly string[], soll: readonly string[], was: string) => {
        if (got.map(flat).join(' | ') !== soll.map(flat).join(' | ')) throw new Error(`${was}: „${got.join('" · „')}" statt „${soll.join('" · „')}"`);
      };
      const at = { day: a, shown: [a, new Date(2026, 9, 31), b], month: a };
      same(barSteps('de', 'day', at), [
        'Freitag, 30. Oktober 2026', 'Fr., 30. Oktober 2026', '30. Oktober 2026', '30. Oktober 26', '30. Okt. 26', '30. Okt.', '30.10.',
      ], 'Tag');
      same(barSteps('de', 'month', at), ['Oktober 2026', 'Oktober 26', 'Okt. 26'], 'Monat');
      const ladder = barSteps('de', 'week', at);
      if (flat(ladder[0]) !== 'Freitag, 30. Oktober – Sonntag, 1. November 2026') throw new Error(`Woche, längste Stufe: „${ladder[0]}"`);
      same(ladder.slice(-3), ['30.10.–01.11.', '30. Okt.', '30.10.'], 'Woche, letzte Stufen');
      same(barSteps('de', 'week', { ...at, shown: [a] }), barSteps('de', 'day', at), 'Woche mit einem Tag');
      for (const [was, steps] of [['Tag', barSteps('en', 'day', at)], ['Woche', ladder]] as const) {
        if (new Set(steps).size !== steps.length) throw new Error(`${was}: eine Stufe doppelt`);
      }
      if (flat(barSteps('en', 'day', at)[0]) !== 'Friday, October 30, 2026') throw new Error(`English, Tag: „${barSteps('en', 'day', at)[0]}"`);
      if (PICKER_WEEK_ROWS !== 6) throw new Error(`Datum wählen hält ${PICKER_WEEK_ROWS} Wochen-Zeilen statt 6`);
      // 4927o: the ‹ › arrows are the first rungs — with every growth step —,
      // then the same dates without arrows down to the numeric form.
      const rungs = barLadder('de', 'month', at);
      const mit = rungs.filter((r) => r.arrows).map((r) => r.label);
      const ohne = rungs.filter((r) => !r.arrows).map((r) => r.label);
      same(mit, ['Oktober 2026', 'Oktober 26', 'Okt. 26'], 'Monat mit Pfeilen');
      same(ohne, barSteps('de', 'month', at), 'Monat ohne Pfeile');
      if (rungs.findIndex((r) => !r.arrows) !== mit.length) throw new Error('Monat: eine Stufe ohne Pfeile steht vor einer mit');
      const tagMit = barLadder('de', 'day', at).filter((r) => r.arrows).map((r) => r.label);
      if (tagMit.includes('30.10.')) throw new Error('Tag: die Zahlenform steht mit Pfeilen');
      // 4927o: in Monat the date opens twelve month tiles of the year.
      const { root: sheetRoot, done: sheetDone } = probeRoot(ctx.signal);
      try {
        flushSync(() => sheetRoot.render(createElement(DatePickerSheet, {
          open: true, onClose: () => {}, value: '2026-10-30', onPick: () => {}, ariaLabel: 'Prüf-Monatswahl', pickMonth: true,
        })));
        await new Promise((r) => setTimeout(r, 50));
        const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute('aria-label') === 'Prüf-Monatswahl' || d.textContent?.includes('Prüf-Monatswahl'));
        if (!dialog) throw new Error('die Monatswahl öffnet nicht');
        const group = dialog.querySelector(`[role="group"][aria-label="${i18n.t('common.pickMonth')}"]`);
        if (!group) throw new Error(`keine Gruppe „${i18n.t('common.pickMonth')}"`);
        const tiles = [...group.querySelectorAll('button')];
        if (tiles.length !== 12) throw new Error(`${tiles.length} Monats-Kacheln statt 12`);
        if (tiles[9].getAttribute('aria-pressed') !== 'true') throw new Error('Oktober ist nicht gewählt');
        if (dialog.querySelector('[role="grid"]')) throw new Error('die Monatswahl zeigt Tage');
        for (const name of [i18n.t('common.previousYear'), i18n.t('common.nextYear')]) {
          if (!dialog.querySelector(`button[aria-label="${name}"]`)) throw new Error(`kein Knopf „${name}"`);
        }
      } finally { sheetDone(); }
    });
  },
});

/**
 * 4935 (card 0.1.55 „Mouse wheel", 5.70): the mouse wheel pages where only a
 * swipe did. Renders the swipe area (`SwipeArea`) off-screen in this device's
 * bundle and turns the wheel over it: the plain wheel pages when nothing
 * scrolls (down forward, up back), a burst of wheel events is one step, over a
 * list that scrolls the plain wheel stays the list's while Umschalt + Rad and
 * the wheel across still page, an input field keeps its wheel. Pure: nothing
 * of the person's is read or written.
 */
const alltagWheel = scenarioOf({
  id: 'calendar.wheel',
  timeoutMs: 15_000,
  async run(ctx) {
    const quiet = () => new Promise((r) => setTimeout(r, 320));
    const mount = (rolls: boolean) => {
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;height:400px;visibility:hidden');
      const got: number[] = [];
      flushSync(() => root.render(createElement(SwipeArea, {
        style: { height: '400px', display: 'flex', flexDirection: 'column' },
        onSwipe: (d: -1 | 1) => { got.push(d); },
      }, createElement('div', { 'data-wheel': 'list', style: { flex: 1, minHeight: 0, overflowY: 'auto' } },
        createElement('div', { 'data-wheel': 'spot', style: { height: '100px' } }),
        createElement('input', { 'data-wheel': 'field' }),
        rolls ? createElement('div', { style: { height: '2000px' } }) : null,
      ))));
      const at = (name: string) => host.querySelector(`[data-wheel="${name}"]`)!;
      const turn = (name: string, init: WheelEventInit) => {
        const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
        at(name).dispatchEvent(e);
        return e.defaultPrevented;
      };
      return { got, turn, done };
    };
    await ctx.step('plain', async () => {
      const m = mount(false);
      try {
        m.turn('spot', { deltaY: 100 });
        await quiet();
        m.turn('spot', { deltaY: -100 });
        if (m.got.join() !== '1,-1') throw new Error(`Rad runter, hoch blätterte ${JSON.stringify(m.got)}`);
      } finally { m.done(); }
    });
    await ctx.step('burst', async () => {
      const m = mount(false);
      try {
        for (let i = 0; i < 8; i++) m.turn('spot', { deltaY: 30 });
        await quiet();
        if (m.got.length !== 1) throw new Error(`ein Schwall blätterte ${m.got.length}-mal`);
        m.turn('spot', { deltaY: 10 });
        await quiet();
        if (m.got.length !== 1) throw new Error('ein Zucken blätterte');
      } finally { m.done(); }
    });
    await ctx.step('held', async () => {
      const m = mount(true);
      try {
        if (m.turn('spot', { deltaY: 100 }) || m.got.length) throw new Error('das Rad über einer rollenden Liste blätterte');
        m.turn('spot', { deltaY: 100, shiftKey: true });
        await quiet();
        if (m.got.join() !== '1') throw new Error(`Umschalt + Rad blätterte ${JSON.stringify(m.got)}`);
      } finally { m.done(); }
    });
    await ctx.step('across', async () => {
      const m = mount(true);
      try {
        m.turn('spot', { deltaX: -100 });
        await quiet();
        if (m.got.join() !== '-1') throw new Error(`das Rad quer blätterte ${JSON.stringify(m.got)}`);
        m.turn('field', { deltaX: 100 });
        await quiet();
        if (m.got.length !== 1) throw new Error('das Rad über dem Eingabefeld blätterte');
      } finally { m.done(); }
    });
  },
});

/**
 * 4024e (card 5, 5.53/5.79): a room task with a due date as a read-only entry
 * of the own and of a guardian's calendar, on this device's core (cards
 * module, part `rooms`). The entry stands all day on the due date in the
 * house's colour, a task without a due date makes none; the ids of both kinds
 * go there and back (a task id may hold `:`), a child's id is never an own
 * one; a house colour that only names a prototype is `teal`. Pure: made-up
 * tasks and houses, nothing of the person's is read or written.
 */
const roomTasksCalendar = scenarioOf({
  id: 'calendar.room-tasks',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const task = { id: `testlauf-${nonce}:t`, title: 'Testlauf: Müll rausbringen', dueDate: '2026-11-03', status: 'open', assignedTo: ['ich'] };
    const space = { id: `testlauf-${nonce}`, name: 'Testlauf-Haus', color: 'from-emerald-600 to-teal-500' };
    await ctx.step('entry', async () => {
      const ev = roomTaskToCalendarEvent({ task, space } as never);
      if (!ev || ev.date !== '2026-11-03' || ev.duration !== 'allday' || ev.color !== 'green') throw new Error(`the entry is ${JSON.stringify(ev)}`);
      if (roomTaskToCalendarEvent({ task: { ...task, dueDate: '' }, space } as never) !== null) throw new Error('a task without a due date shows');
    });
    await ctx.step('ids', async () => {
      const id = makeRoomTaskEventId(space.id, task.id);
      const p = parseRoomTaskEventId(id);
      if (p?.spaceId !== space.id || p?.taskId !== task.id) throw new Error(`the id came back as ${JSON.stringify(p)}`);
      const cid = makeRoomTaskChildEventId('kind', space.id, task.id);
      if (isRoomTaskEventId(cid) || parseRoomTaskChildEventId(cid)?.childId !== 'kind') throw new Error('a child’s id is read as an own one');
    });
    await ctx.step('child', async () => {
      const ev = childRoomTaskToCalendarEvent({ task, space, child: { childId: 'kind' } } as never);
      if (!ev || !isRoomTaskChildEventId(ev.id)) throw new Error(`the child’s entry is ${JSON.stringify(ev)}`);
    });
    await ctx.step('colour', async () => {
      if (mapRoomGradientToCalendarColor('from-constructor-500') !== 'teal') throw new Error('a prototype name became a colour');
      if (mapRoomGradientToCalendarColor('#123456') !== '#123456') throw new Error('a hex colour was changed');
    });
  },
});

/**
 * 3770 (card 5.5 / 5.5.1 / 5.25 / 5.26): card 5's occurrence model runs in the
 * core's cards module — on which days a series shows, how „Diesen und alle
 * zukünftigen" cuts it, and an appointment's pieces per day, with the cap that
 * keeps an endless „Eigene" duration from running the page out of memory.
 * Example appointments only: nothing is saved, nothing leaves the device.
 */
const series = scenarioOf({
  id: 'calendar.series',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const days = (from: string, rrule: string) => expandRecurrence(from, rrule, '2026-11-01', '2026-12-31').join();
    await ctx.step('expand', async () => {
      const got = days('2026-11-02', 'FREQ=WEEKLY;UNTIL=20261130');
      if (got !== '2026-11-02,2026-11-09,2026-11-16,2026-11-23,2026-11-30') throw new Error(`weekly series shows on ${got}`);
    });
    await ctx.step('split', async () => {
      const master = {
        id: 'testlauf-serie', title: 'Serie', date: '2026-11-02', startTime: '10:00', duration: '1h',
        reminder: 'none', reminders: [], color: 'blue', rrule: 'FREQ=WEEKLY;COUNT=5',
      } as CalendarEvent;
      const { head, tail } = splitSeriesAt(master, '2026-11-16', { ...master, title: 'Serie neu', date: '2026-11-16' }, 'testlauf-serie-2');
      if (!head?.rrule || !tail.rrule) throw new Error('the cut series lost a part');
      const before = days(head.date, head.rrule);
      const after = days(tail.date, tail.rrule);
      if (before !== '2026-11-02,2026-11-09') throw new Error(`the old part shows on ${before}`);
      if (after !== '2026-11-16,2026-11-23,2026-11-30' || tail.id !== 'testlauf-serie-2' || tail.title !== 'Serie neu') {
        throw new Error(`the new part (${tail.id}, ${tail.title}) shows on ${after}`);
      }
    });
    await ctx.step('span', async () => {
      const got = eventSegments({ date: '2026-11-02', startTime: '20:00', duration: 'custom', customDurationMinutes: 2880 })
        .map((s) => `${s.date} ${s.startMin}-${s.endMin}`).join();
      if (got !== '2026-11-02 1200-1440,2026-11-03 0-1440,2026-11-04 0-1200') throw new Error(`48 hours from 20:00 give ${got}`);
    });
    await ctx.step('cap', async () => {
      const pieces = eventSegments({ date: '2026-11-02', startTime: '20:00', duration: 'custom', customDurationMinutes: Infinity });
      if (pieces.length !== MAX_SPAN_DAYS) throw new Error(`an endless duration gives ${pieces.length} pieces, not ${MAX_SPAN_DAYS}`);
    });
  },
});

/**
 * 4023 (card 5 5.6, 5.73, 5.78): the receive check of the day packets runs in
 * the core's cards module — a well-formed invitation comes back fresh, a
 * shielded one without its title, a broken date refuses the packet, a sender's
 * forged border mark (`{"\u0000u":1}`, the core's word for „undefined") stays
 * a foreign object and refuses it, and a series spans at most 62 days. Example
 * packets only: nothing is saved, nothing leaves the device.
 */
const wireGuard = scenarioOf({
  id: 'calendar.wire-guard',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const invite = {
      _t: 'calendar_invite', eventId: 'testlauf-einladung', title: 'Probe', date: '2026-11-10', startTime: '20:00',
      duration: '1h', organizerDeviceId: 'testlauf-org', organizerName: 'Ola', note: 'Notiz',
    };
    await ctx.step('accept', async () => {
      const got = parseCalendarInvite(invite);
      if (!got || got.title !== 'Probe' || got.date !== '2026-11-10' || got.note !== 'Notiz') throw new Error(`a good invitation reads as ${JSON.stringify(got)}`);
    });
    await ctx.step('shield', async () => {
      const got = parseCalendarInvite({ ...invite, blocked: true });
      if (!got || got.title !== '' || got.note !== undefined || got.blocked !== true) throw new Error(`a shielded invitation reads as ${JSON.stringify(got)}`);
    });
    await ctx.step('refuse', async () => {
      if (parseCalendarInvite({ ...invite, date: '2026-02-31' }) !== null) throw new Error('31 February was taken as a date');
      if (parseCalendarInvite({ ...invite, startTime: 24 }) !== null) throw new Error('a time as a number was taken');
    });
    await ctx.step('forged', async () => {
      if (parseCalendarInvite({ ...invite, title: { '\u0000u': 1 } }) !== null) throw new Error('a forged undefined mark was read as no title');
      const own = parseResyncOwnEvent({ eventId: 'testlauf-eigen', date: '2026-11-10', startTime: '08:00', duration: '15min', myStatus: { s: 'accepted' } });
      if ((own?.myStatus as { s?: string } | undefined)?.s !== 'accepted') throw new Error('the resync lost the carried status');
    });
    await ctx.step('span', async () => {
      const weekly = { ...invite, rrule: 'FREQ=WEEKLY', date: '2026-07-01' };
      if (!parseCalendarInvite({ ...weekly, endDate: '2026-08-31' })) throw new Error('a 62-day series span was refused');
      if (parseCalendarInvite({ ...weekly, endDate: '2026-09-01' }) !== null) throw new Error('a 63-day series span was taken');
    });
  },
});

/**
 * 4099c (card 5 5.41, 5.82): what an invited task brings in runs in the core's
 * cards module (part `taskinvites`) — an invite from the line's own device is
 * taken with its sender as the owner, a sender the line does not prove and an
 * envelope that names another task are refused, a member's status comes in
 * only from its own line, and the send queue keys an approval by its day, rows
 * a status and lifts an old counter once and as a count. Example packets only:
 * the core is asked what it WOULD write — nothing is saved, nothing leaves the
 * device.
 */
const taskInvites = scenarioOf({
  id: 'calendar.task-invites',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const P = 'testlauf-partner';
    const Q = 'testlauf-fremd';
    type Handled = { ret?: boolean; held?: unknown; call?: { q: string; args: Record<string, unknown> }; need?: Array<{ k: string; t: string }> };
    /** The receivers' check as the adapter asks it, the line's proof given; the store's own questions answered. */
    const handle = (type: string, msg: unknown, provens: Record<string, boolean>): Handled => {
      const facts = { provens: { ...provens }, parses: {} as Record<string, number | null>, walls: {} as Record<string, number | null>, days: {} as Record<string, string | null> };
      for (let i = 0; i < 20; i++) {
        const a = askDay<Handled>('taskinvites', 'handle', { type, msg, line: P, me: 'testlauf-ich', facts });
        if (!a.need) return a;
        for (const n of a.need) {
          if (n.k === 'proven') facts.provens[n.t] = false;
          else if (n.k === 'day') { const d = new Date(n.t); facts.days[n.t] = Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); }
          else { const ms = Date.parse(n.t); (n.k === 'wall' ? facts.walls : facts.parses)[n.t] = Number.isNaN(ms) ? null : ms; }
        }
      }
      throw new Error('the core kept asking');
    };
    const invite = (sender: string, envelope = 'testlauf-aufgabe', task = 'testlauf-aufgabe') => ({
      _t: 'task_invite', taskId: envelope, senderDeviceId: sender, members: [],
      task: { id: task, title: 'Probe', status: 'open', invitedBy: sender, invitedMembers: [{ deviceId: sender, name: 'P', status: 'open' }] },
    });
    await ctx.step('accept', async () => {
      const a = handle('task_invite', invite(P), { [P]: true });
      if (a.call?.q !== 'receivedInvite' || a.call.args.senderIsOwner !== true) throw new Error(`an invite from the line's own device reads as ${JSON.stringify(a)}`);
    });
    await ctx.step('forged', async () => {
      const a = handle('task_invite', invite(Q), { [Q]: false });
      if (a.ret !== false || a.call) throw new Error(`a sender the line does not prove was taken: ${JSON.stringify(a)}`);
      const b = handle('task_invite', invite(P, 'testlauf-aufgabe', 'testlauf-andere'), { [P]: true });
      if (b.ret !== false || b.call) throw new Error(`an envelope naming another task was taken: ${JSON.stringify(b)}`);
      if (isTaskInviteConsistent(invite(P, 'testlauf-aufgabe', 'testlauf-andere'))) throw new Error('the consistency check let two ids through');
    });
    await ctx.step('status', async () => {
      const msg = { _t: 'task_status_update', taskId: 'testlauf-aufgabe', deviceId: P, name: 'P', status: 'done', updatedAt: '2026-11-10T08:00:00.000Z' };
      const a = handle('task_status_update', msg, { [P]: true });
      if (a.call?.q !== 'remoteStatus' || (a.call.args.member as { deviceId?: string } | undefined)?.deviceId !== P) throw new Error(`a member's own status reads as ${JSON.stringify(a)}`);
      const b = handle('task_status_update', { ...msg, deviceId: Q }, { [Q]: false });
      if (b.ret !== false || b.call) throw new Error(`a status for another member was taken: ${JSON.stringify(b)}`);
    });
    await ctx.step('queue', async () => {
      const report = { kind: 'task_approval_report', taskId: 'testlauf-aufgabe', msg: { date: '2026-11-10' } } as unknown as PendingTaskItem;
      if (pendingItemKey(report) !== 'testlauf-aufgabe@2026-11-10') throw new Error(`an approval's key is ${JSON.stringify(pendingItemKey(report))}`);
      if (deliveryKindOfPendingTask('task_status_update') !== 'task-status') throw new Error('a status has no row of its own');
      const lifted = askDay<Array<{ item: { attempts?: unknown } }>>('taskinvites', 'legacy', {
        text: JSON.stringify([{ kind: 'task_invite', taskId: 'a', attempts: 3 }, { kind: 'task_invite', taskId: 'b', attempts: '2' }, null]),
      });
      if (lifted.length !== 2 || lifted[0].item.attempts !== 3 || lifted[1].item.attempts !== undefined) throw new Error(`an old queue lifts as ${JSON.stringify(lifted)}`);
    });
  },
});

/**
 * 4979f (card 5 5.61): Alltag's „Essen" card as this device keeps its meals.
 * `free` — a meal without a recipe lies on its day only and shows its own
 * name; `link` — a typed recipe name finds the recipe (case and spaces
 * aside), the meal shows the recipe's name and keeps its own as soon as the
 * recipe is gone; `slot` — a meal slot (time block) is kept on the meal;
 * `words` — the card's bin asks with the week plan's words (4979d), the old
 * own texts are gone; `delete` — a removed meal leaves its day. What it writes
 * is gone at the end (meals and recipe travel to the own devices, their
 * deletes follow, as in connection.cooking).
 */
const calendarMeals = scenarioOf({
  id: 'calendar.meals',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const today = todayIso();
    const next = new Date(`${today}T12:00:00`);
    next.setDate(next.getDate() + 1);
    const tomorrow = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    const made: string[] = [];
    let recipeId = '';
    try {
      await ctx.step('free', async () => {
        const title = `Testlauf frei ${nonce}`;
        const meal = addMeal({ date: today, title });
        if (!meal) throw storeNotSaved('das Essen', 'aregoland_meal_plan');
        made.push(meal.id);
        const mine = getMealsForDay(today).find((m) => m.id === meal.id);
        if (!mine) throw new Error(`the meal is not on ${today}`);
        if (getMealsForDay(tomorrow).some((m) => m.id === meal.id)) throw new Error(`the meal also stands on ${tomorrow}`);
        const shown = mealDisplayName(mine, loadRecipes());
        if (shown !== title) throw new Error(`a meal without recipe shows ${JSON.stringify(shown)}`);
      });
      await ctx.step('link', async () => {
        const name = `Testlauf Rezept ${nonce}`;
        const recipe = addRecipe({ name, ingredients: [] });
        if (!recipe) throw storeNotSaved('das Rezept', 'aregoland_recipes');
        recipeId = recipe.id;
        const found = findRecipeByName(loadRecipes(), `  ${name.toLowerCase()} `);
        if (found?.id !== recipeId) throw new Error(`the typed name found ${found ? JSON.stringify(found.name) : 'nothing'}`);
        const meal = addMeal({ date: today, title: 'alter Name', recipeId: found.id });
        if (!meal) throw storeNotSaved('das Essen', 'aregoland_meal_plan');
        made.push(meal.id);
        const shown = mealDisplayName(meal, loadRecipes());
        if (shown !== name) throw new Error(`a linked meal shows ${JSON.stringify(shown)}, not the recipe's name`);
        if (!removeRecipe(recipeId)) throw new Error('the recipe delete lies nowhere');
        recipeId = '';
        const kept = getMealsForDay(today).find((m) => m.id === meal.id);
        if (!kept) throw new Error('the meal went with its recipe');
        const after = mealDisplayName(kept, loadRecipes());
        if (after !== 'alter Name') throw new Error(`after the recipe is gone the meal shows ${JSON.stringify(after)}`);
      });
      await ctx.step('slot', async () => {
        const slot = `testlauf-block-${nonce}`;
        const changed = updateMeal(made[0], { timeBlockId: slot });
        if (!changed) throw storeNotSaved('der Essens-Platz', 'aregoland_meal_plan');
        const back = getMealsForDay(today).find((m) => m.id === made[0]);
        if (back?.timeBlockId !== slot) throw new Error(`the meal keeps the slot ${JSON.stringify(back?.timeBlockId)}`);
      });
      await ctx.step('words', async () => {
        for (const key of ['cooking.week.removeConfirm', 'cooking.week.remove', 'cooking.week.removeFinal', 'cooking.week.removeYes']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
        for (const gone of ['day.mealDeleteTitle', 'day.mealDeleteFinal']) {
          if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} is still there`);
        }
      });
      await ctx.step('delete', async () => {
        for (const id of [...made]) {
          if (!removeMeal(id)) throw new Error('the meal delete lies nowhere');
          made.splice(made.indexOf(id), 1);
          if (getMealsForDay(today).some((m) => m.id === id)) throw new Error('a removed meal still stands on its day');
        }
      });
    } finally {
      for (const id of made) removeMeal(id);
      if (recipeId) removeRecipe(recipeId);
    }
  },
});

/**
 * 4020 (card 5 5.62, 5.75): the shopping list's household side runs in the
 * core's cards module — two rosters merge per device (the newer entry wins, a
 * leave stays a leave), two people's „gekauft" ticks both stay, a stranger's
 * list is refused and a packet out of shape changes nothing. Example rosters
 * only: nothing is saved, nothing leaves the device.
 */
const shoppingHousehold = scenarioOf({
  id: 'calendar.shopping-household',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const name = (n: string) => wireName(n);
    await ctx.step('roster', async () => {
      const mine = [
        { deviceId: 'testlauf-a', name: name('A'), updatedAt: '2026-11-02T10:00:00.000Z' },
        { deviceId: 'testlauf-b', name: name('B'), updatedAt: '2026-11-02T10:00:00.000Z' },
      ];
      const theirs = [
        { deviceId: 'testlauf-b', name: name('B'), updatedAt: '2026-11-02T11:00:00.000Z', removed: true },
        { deviceId: 'testlauf-a', name: name('A'), updatedAt: '2026-11-02T09:00:00.000Z', removed: true },
      ];
      const got = mergeShoppingMembers(mine, theirs).map((m) => `${m.deviceId}:${m.removed ? 'left' : 'in'}`).join();
      if (got !== 'testlauf-a:in,testlauf-b:left') throw new Error(`the merged roster is ${got}`);
    });
    await ctx.step('ticks', async () => {
      const got = mergeBought(
        [{ deviceId: 'testlauf-a', name: name('A'), at: '2026-11-02T10:00:00.000Z', bought: true }],
        [{ deviceId: 'testlauf-b', name: name('B'), at: '2026-11-02T10:05:00.000Z', bought: true }],
      ).filter((b) => b.bought).map((b) => b.deviceId).sort().join();
      if (got !== 'testlauf-a,testlauf-b') throw new Error(`bought marks after the merge: ${got}`);
    });
    await ctx.step('stranger', async () => {
      const roster = [{ deviceId: 'testlauf-fremd', name: name('F'), updatedAt: '2026-11-02T10:00:00.000Z' }];
      if (isShoppingSenderMember('testlauf-fremd', roster)) throw new Error('a stranger counts as a household member');
    });
    await ctx.step('refused', async () => {
      const before = JSON.stringify([loadShoppingItems(), loadShoppingMembers()]);
      for (const packet of ['kein Paket', null, { items: 'x', members: 'y' }]) {
        if (applyReceivedShoppingList(packet)) throw new Error(`a packet out of shape was taken: ${JSON.stringify(packet)}`);
      }
      if (JSON.stringify([loadShoppingItems(), loadShoppingMembers()]) !== before) throw new Error('a refused packet changed the list');
    });
  },
});

/**
 * 4022 (card 5 5.19, 5.42, 5.77): .ics import and export on the core's cards
 * module — a foreign file's series keeps its rule beside a changed occurrence,
 * a cancelled series stays out, a UTC time lands on this device's clock; a
 * re-import keeps the person's colour and reminders; the export shows a
 * shielded series only as busy blocks, lets no title inject a line and folds
 * at 75 octets. Pure: made-up files and appointments, nothing is imported,
 * nothing downloaded, nothing of the person's read or written.
 */
const icsCore = scenarioOf({
  id: 'calendar.ics-core',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const uid = `testlauf-${newNonce()}`;
    const lines = (...l: string[]) => l.join('\r\n') + '\r\n';
    await ctx.step('import', async () => {
      const text = lines(
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT', `UID:${uid}`, 'DTSTART:20261005T180000', 'DTEND:20261005T190000', 'RRULE:FREQ=WEEKLY;BYDAY=MO', 'SUMMARY:Training', 'END:VEVENT',
        'BEGIN:VEVENT', `UID:${uid}`, 'RECURRENCE-ID:20261012T180000', 'DTSTART:20261013T190000', 'SUMMARY:Training verschoben', 'END:VEVENT',
        'BEGIN:VEVENT', `UID:${uid}`, 'RECURRENCE-ID:20261019T180000', 'STATUS:CANCELLED', 'DTSTART:20261019T180000', 'END:VEVENT',
        'BEGIN:VEVENT', `UID:${uid}-weg`, 'STATUS:CANCELLED', 'DTSTART:20261006T100000', 'SUMMARY:Abgesagt', 'END:VEVENT',
        'BEGIN:VEVENT', 'DTSTART:20260803T070000Z', 'DTEND:20260803T073000Z', 'SUMMARY:Ohne UID', 'END:VEVENT',
        'END:VCALENDAR',
      );
      const { events } = parseIcsDetailed(text, { untitled: 'Ohne Titel' });
      const byId = new Map(events.map((e) => [e.id, e]));
      const series = byId.get(`ics:${uid}`);
      if (!series || series.rrule !== 'FREQ=WEEKLY;BYDAY=MO') throw new Error('the series lost its rule');
      if ((series.exdates ?? []).join(',') !== '2026-10-12,2026-10-19') throw new Error(`the series leaves out ${(series.exdates ?? []).join(',') || 'nothing'}`);
      const moved = byId.get(`ics:${uid}@20261012`);
      if (!moved || moved.date !== '2026-10-13' || moved.rrule) throw new Error('the changed occurrence is missing or carries a rule');
      if (events.some((e) => e.title === 'Abgesagt')) throw new Error('a cancelled series was imported');
      const loose = events.find((e) => e.title === 'Ohne UID');
      if (!loose || loose.id === 'ics:' || !loose.id.startsWith('ics:')) throw new Error('an event without UID got no fresh id');
      const local = new Date(Date.UTC(2026, 7, 3, 7, 0));
      const want = `${String(local.getHours()).padStart(2, '0')}:${String(local.getMinutes()).padStart(2, '0')}`;
      if (loose.startTime !== want) throw new Error(`a UTC time reads ${loose.startTime}, not ${want}`);
      if (events.length !== 3) throw new Error(`${events.length} entries instead of 3`);
    });
    await ctx.step('reimport', async () => {
      const mine = { id: `ics:${uid}`, title: 'Alt', date: '2026-10-05', startTime: '18:00', duration: '1h', endDate: '2026-10-06', color: 'purple', reminder: 'none', reminders: [{ preset: '10min' }] } as never;
      const file = { id: `ics:${uid}`, title: 'Neu', date: '2026-10-05', startTime: '18:00', duration: '1h', color: 'blue', reminder: 'none', reminders: [] } as never;
      const merged = mergeReimportedEvent(mine, file) as unknown as Record<string, unknown>;
      if (merged.title !== 'Neu') throw new Error('the re-import kept the old title');
      if (merged.color !== 'purple') throw new Error(`the colour became ${String(merged.color)}`);
      if (JSON.stringify(merged.reminders) !== '[{"preset":"10min"}]') throw new Error('the reminders were replaced');
      if ('endDate' in merged) throw new Error('a field the file no longer has stayed');
    });
    await ctx.step('export', async () => {
      const text = generateIcs({
        ownEvents: [
          { id: `${uid}-geheim`, title: 'Therapie', address: 'Praxis', date: '2026-10-05', startTime: '18:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue', rrule: 'FREQ=WEEKLY;BYDAY=MO', shielded: true },
          { id: `${uid}-titel`, title: 'A\r\nATTENDEE:mailto:x@y', date: '2026-10-07', startTime: '09:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue', note: 'ä'.repeat(80) },
        ] as never,
        spaceEvents: [], birthdays: [], blocks: [],
        contentTypes: new Set(['events']), selectedLayerIds: new Set([PERSONAL_LAYER_ID]),
        rangeStart: '2026-10-01', rangeEnd: '2026-10-31',
      });
      const rows = text.split('\r\n');
      if (text.includes('Therapie') || text.includes('Praxis')) throw new Error('a shielded appointment showed its content');
      if (rows.some((r) => r.startsWith('RRULE:FREQ=WEEKLY'))) throw new Error('a shielded series showed its pattern');
      if (text.split('BEGIN:VEVENT').length - 1 !== 5) throw new Error(`${text.split('BEGIN:VEVENT').length - 1} entries instead of 5`);
      if (rows.some((r) => r.startsWith('ATTENDEE'))) throw new Error('a title injected a line');
      if (rows.some((r) => new TextEncoder().encode(r).length > 75)) throw new Error('a line is longer than 75 octets');
      const birthday = generateIcs({
        ownEvents: [], spaceEvents: [], birthdays: [{ id: uid, name: 'Leo', date: '02-29', year: 2003 }] as never, blocks: [],
        contentTypes: new Set(['birthdays']), selectedLayerIds: new Set([PERSONAL_LAYER_ID]),
        rangeStart: '2027-01-01', rangeEnd: '2027-03-31',
      }).split('\r\n');
      if (!birthday.includes('RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1')) throw new Error('the 29 February birthday has no rule for common years');
    });
  },
});

/**
 * 4025 (card 5 5.10, 5.58, 5.80): the time blocks' rules on the core's cards
 * module — a pause with a substitute puts the substitute into the original's
 * window, one without leaves a hole; a pause made from an appointment goes
 * when the appointment goes and passes to another one in the window; the type
 * a task's block shows (built-in, override, tombstone, unknown id → the
 * neutral default, the priority lock); overlapping blocks — the first in rank
 * wins. Pure: made-up blocks and appointments, nothing of the person's read
 * or written.
 */
const timeBlocks = scenarioOf({
  id: 'calendar.time-blocks',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const n = `testlauf-${newNonce()}`;
    const blk = (id: string, o: Partial<TimeBlock> = {}): TimeBlock => ({
      id: `${n}-${id}`, name: id, daysOfWeek: [0, 1, 2, 3, 4], startTime: '09:00', endTime: '12:00', isInterruptible: false, priority: 0, ...o,
    });
    await ctx.step('substitute', async () => {
      const sub = blk('Ersatz', { daysOfWeek: [5], startTime: '15:00', endTime: '16:00', color: 'pink' });
      const work = blk('Arbeit', { exceptions: [
        { id: `${n}-e1`, startDate: '2026-11-02', endDate: '2026-11-02', substituteBlockId: sub.id },
        { id: `${n}-e2`, startDate: '2026-11-03', endDate: '2026-11-03' },
      ] });
      const all = [work, sub];
      const monday = blocksOnDate(all, '2026-11-02', 0);
      if (monday.length !== 1 || monday[0].name !== 'Ersatz' || monday[0].startTime !== '09:00' || monday[0].endTime !== '12:00') throw new Error('der Ersatz steht nicht im Fenster des Originals');
      if (blocksOnDate(all, '2026-11-03', 1).length !== 0) throw new Error('eine Pause ohne Ersatz lässt den Block stehen');
      if (resolveBlockOnDate(work, '2026-11-04', all) !== work) throw new Error('an einem Tag ohne Pause gilt nicht der Block selbst');
    });
    await ctx.step('pause', async () => {
      const ev = { id: `${n}-arzt`, title: 'Arzt', date: '2026-11-02', startTime: '10:00', duration: '1h', reminder: 'none', reminders: [], color: 'blue' } as unknown as CalendarEvent;
      const other = { ...ev, id: `${n}-zweit`, title: 'Zweiter', startTime: '11:00' } as CalendarEvent;
      const block = blk('Arbeit', { exceptions: [{ id: `${n}-p`, startDate: '2026-11-02', endDate: '2026-11-02', eventId: ev.id }] });
      const gone = reconcileEventPauses([block], [ev], []);
      if (!gone || gone[0].exceptions !== undefined) throw new Error('die Pause bleibt, obwohl der Termin gelöscht ist');
      const passed = reconcileEventPauses([block], [ev, other], [other]);
      if (!passed || passed[0].exceptions?.[0]?.eventId !== other.id) throw new Error('die Pause geht nicht an den anderen Termin im Fenster über');
      if (reconcileEventPauses([block], [ev], [ev]) !== null) throw new Error('ein unveränderter Termin ändert die Pause');
    });
    await ctx.step('types', async () => {
      const stored = [{ id: 'work', name: 'Büro', icon: 'briefcase' }, { id: 'sleep', icon: 'moon', deleted: true }, { id: `${n}-chor`, name: 'Chor', icon: 'music', locksPriority: true }];
      const types = resolveBlockTypes(stored);
      if (types.some((t) => t.id === 'sleep')) throw new Error('ein gelöschter Typ wird angeboten');
      if (types.find((t) => t.id === 'work')?.name !== 'Büro') throw new Error('die Änderung am eingebauten Typ fehlt');
      if (getBlockTypeDef('toString', stored).i18nKey !== 'calendar.blockTypeBuffer') throw new Error('eine unbekannte Typ-Kennung zeigt keinen neutralen Typ');
      if (!blockTypeLocksPriority(`${n}-chor`, stored) || !blockTypeLocksPriority('fixed_meeting', stored)) throw new Error('der Vorrang eines Typs fehlt');
    });
    await ctx.step('rank', async () => {
      const ranked = [blk('Oben', { startTime: '09:00', endTime: '10:00' }), blk('Unten', { startTime: '09:30', endTime: '11:00', priority: 1 })];
      if (blockAtMinute(ranked, 9 * 60 + 45)?.name !== 'Oben') throw new Error('bei Überschneidung gewinnt nicht der erste in der Rangfolge');
      if (blockAtMinute(ranked, 10 * 60 + 30)?.name !== 'Unten') throw new Error('der zweite Block gilt nicht, wo er allein steht');
      if (blockAtMinute(ranked, 11 * 60) !== undefined) throw new Error('das Ende eines Blocks zählt noch zum Block');
    });
  },
});

/**
 * 4098 (card 5 5.32, 5.81): the calendar on the own devices — the seven
 * calendar pots are registered here and travel (not held back by the Nest
 * choice „Bleibt nur auf diesem Gerät"); what the device sync offers the own
 * devices is what is stored here — the appointments, and the received
 * invitations read through the core's cards module (part `invitations`); a
 * change carries its stamp, the anchor of last write wins. The other half (a
 * sibling takes it) needs a second device of this account; the test world has
 * none. Reads only, nothing of the person's is written.
 */
const calendarOwnDevices = scenarioOf({
  id: 'calendar.own-devices',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('pots', async () => {
      const names = ['cal_event', 'cal_block', 'cal_block_type', 'cal_birthday', 'cal_layer', 'cal_label', 'cal_invitation'];
      const held = names.filter((n) => !potTravels(definePot(n)));
      if (held.length) throw new Error(`bleibt auf diesem Gerät: ${held.join(', ')}`);
    });
    await ctx.step('state', async () => {
      const snap = snapshotPots();
      const offered = (pot: string) => new Set(snap.get(pot)?.keys() ?? []);
      const events = offered('cal_event');
      const missingEvents = loadCalendarEvents().map((e) => e.id).filter((id) => id && !events.has(id));
      if (missingEvents.length) throw new Error(`${missingEvents.length} Termin(e) nicht angeboten`);
      const invitations = offered('cal_invitation');
      const stored = loadInvitations().map((i) => i.eventId);
      if (stored.some((id) => !invitations.has(id)) || invitations.size !== new Set(stored).size) {
        throw new Error(`angebotene Einladungen (${invitations.size}) ≠ gespeicherte (${stored.length})`);
      }
    });
    await ctx.step('stamp', async () => {
      const before = Date.now();
      const stamped = stampUpdatedAt<{ updatedAt?: string }>({});
      const at = Date.parse(stamped.updatedAt ?? '');
      if (!Number.isFinite(at) || at < before - 1000) throw new Error('eine Änderung trägt keinen frischen Zeitstempel');
    });
  },
});

/**
 * 4170c (card 5 5.56, 5.84): the home screen widget's days and month grids
 * run in the core's cards module (part `widget`, asked in the tasks'
 * session) — the rolling days start today and carry one day more than shown,
 * the month grids are whole weeks with every day of the month, a name only
 * leaves with the switch on (else the neutral word), and the snapshot the
 * shell gets is JSON with its sentences. Example birthdays handed in only:
 * nothing is saved, nothing leaves the device.
 */
const dayWidget = scenarioOf({
  id: 'calendar.widget',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const secret = 'Testlauf-Geheimname';
    const texts = { events: 'Termine', tasks: 'Aufgaben', lists: 'Listen', neutralEvent: 'Termin', neutralBirthday: 'Geburtstag', neutralTask: 'Aufgabe', neutralList: 'Liste' };
    const birthdays = [{ id: 'testlauf-geburtstag', name: secret, date: today.slice(5), reminders: [] }];
    type Item = { kind: string; title: string };
    type Month = { year: number; month: number; cells: Array<{ day: number; iso?: string; title?: string }> };
    type Days = { showDays: number; days: Array<{ date: string; items: Item[] }>; month: Month; nextMonth: Month };
    const ask = (named: boolean) => askInTaskSession<Days>('widget', 'snapshot', {
      today, nowMin: now.getHours() * 60 + now.getMinutes(), year: now.getFullYear(), month: now.getMonth(), named, texts, birthdays,
    });
    const eventsOn = loadDayWidgetFilter().events;
    await ctx.step('days', async () => {
      const w = ask(true);
      if (!(w.showDays >= 1 && w.showDays <= 7)) throw new Error(`das Widget zeigt ${w.showDays} Tage`);
      if (w.days.length !== w.showDays + 1) throw new Error(`${w.showDays} Tage gezeigt, aber ${w.days.length} mitgegeben`);
      if (w.days[0]?.date !== today) throw new Error(`der erste Tag ist ${w.days[0]?.date}, nicht heute`);
    });
    await ctx.step('month', async () => {
      const w = ask(true);
      for (const m of [w.month, w.nextMonth]) {
        const len = new Date(m.year, m.month + 1, 0).getDate();
        const days = m.cells.filter((c) => c.day > 0).length;
        if (m.cells.length % 7 !== 0) throw new Error(`das Raster ${m.month + 1}/${m.year} hat keine ganzen Wochen`);
        if (days !== len) throw new Error(`das Raster ${m.month + 1}/${m.year} zeigt ${days} von ${len} Tagen`);
      }
      const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      if (w.nextMonth.month !== next.getMonth() || w.nextMonth.year !== next.getFullYear()) throw new Error('das zweite Raster ist nicht der nächste Monat');
    });
    await ctx.step('names', async () => {
      const w = ask(false);
      const titles = [...w.days.flatMap((d) => d.items.map((i) => i.title)), ...[w.month, w.nextMonth].flatMap((m) => m.cells.map((c) => c.title ?? ''))];
      if (titles.some((t) => t.includes(secret))) throw new Error('ohne Erlaubnis verlässt ein Name das Gerät');
      const bday = w.days[0].items.find((i) => i.kind === 'birthday');
      if (eventsOn && bday?.title !== 'Geburtstag') throw new Error(`ohne Namen steht beim Geburtstag „${bday?.title ?? 'nichts'}"`);
      const named = ask(true).days[0].items.find((i) => i.kind === 'birthday');
      if (eventsOn && named?.title !== secret) throw new Error('mit Erlaubnis fehlt der Name des Geburtstags');
      if (!eventsOn && (bday || named)) throw new Error('bei ausgeschalteten Terminen steht ein Geburtstag im Widget');
    });
    await ctx.step('snapshot', async () => {
      const snap = JSON.parse(buildSnapshot()) as { updatedAt?: number; days?: unknown[]; texts?: { title?: string } };
      if (typeof snap.updatedAt !== 'number' || !Array.isArray(snap.days) || !snap.texts?.title) throw new Error('der Schnappschuss für die Hülle ist unvollständig');
    });
  },
});

/**
 * 4460do (card 5 5.57): done tasks stand in the calendar on the day they were
 * done — a one-off task on the local day of `completedAt` (else `updatedAt`),
 * never on its due date; a series once per ticked occurrence; sub-tasks, list
 * tasks, open tasks and a done task without any stamp not at all. The id the
 * core builds reads back in the views. Example tasks in March 2020 only: the
 * stored task list is swapped for them and put back within one synchronous
 * turn, so nothing is rendered, saved or sent in between.
 */
const doneTasks = scenarioOf({
  id: 'calendar.done-tasks',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const n = `testlauf-${newNonce()}`;
    const noon = (d: number) => new Date(2020, 2, d, 12, 0).toISOString();
    const day = (d: number) => toDateStr(new Date(2020, 2, d));
    const OLD = new Date(2020, 0, 1, 12, 0).toISOString();
    /** The bridge's answer over these tasks; the stored list comes back before anything else runs. */
    const doneOver = (tasks: Record<string, unknown>[]) => {
      const before = readLocal(TASKS_KEY);
      try {
        writeLocal(TASKS_KEY, JSON.stringify(tasks));
        return buildDoneTaskCalendarEvents(day(1), day(31));
      } finally {
        if (before === null) dropLocal(TASKS_KEY);
        else writeLocal(TASKS_KEY, before);
      }
    };
    await ctx.step('day', async () => {
      const evs = doneOver([
        { id: `${n}-a`, title: 'Steuer', status: 'done', dueDate: day(3), completedAt: noon(10), createdAt: OLD, updatedAt: OLD },
        { id: `${n}-b`, title: 'Alt', status: 'done', createdAt: OLD, updatedAt: noon(12) },
      ]);
      const a = evs.find((e) => e.id.endsWith(`:${n}-a`));
      const b = evs.find((e) => e.id.endsWith(`:${n}-b`));
      if (!a || a.date !== day(10)) throw new Error(`a done task stands on ${a?.date ?? 'no day'}, not on the day it was done (${day(10)})`);
      if (!b || b.date !== day(12)) throw new Error('without completedAt the task does not stand on its last change');
      if (a.duration !== 'allday' || a.reminder !== 'none') throw new Error('the done task is no all-day entry without reminder');
      const back = parseDoneTaskEventId(a.id);
      if (!isDoneTaskEventId(a.id) || back?.taskId !== `${n}-a` || back.date !== day(10)) throw new Error(`the id ${a.id} does not read back`);
      if (parseDoneTaskEventId(`room-task:${n}:x`) !== null) throw new Error('a foreign id was read as a done task');
    });
    await ctx.step('series', async () => {
      const evs = doneOver([
        { id: `${n}-s`, title: 'Tabletten', status: 'open', dueDate: day(1), recurrence: 'FREQ=DAILY', createdAt: OLD, updatedAt: OLD, completedDates: { [day(5)]: 1, [day(6)]: 0, [day(9)]: 2 } },
      ]);
      const days = evs.map((e) => e.date).sort().join(',');
      if (days !== `${day(5)},${day(9)}`) throw new Error(`a series stands on ${days || 'no day'}, not once per ticked occurrence`);
    });
    await ctx.step('left-out', async () => {
      const evs = doneOver([
        { id: `${n}-sub`, title: 'Sub', status: 'done', parentTaskId: `${n}-p`, completedAt: noon(10), createdAt: OLD, updatedAt: OLD },
        { id: `${n}-list`, title: 'Milch', status: 'done', listId: `${n}-l`, completedAt: noon(10), createdAt: OLD, updatedAt: OLD },
        { id: `${n}-open`, title: 'Offen', status: 'open', createdAt: OLD, updatedAt: noon(10) },
        { id: `${n}-none`, title: 'Ohne', status: 'done', dueDate: day(10) },
        { id: `${n}-out`, title: 'Draußen', status: 'done', completedAt: new Date(2020, 4, 2, 12, 0).toISOString(), createdAt: OLD, updatedAt: OLD },
      ]);
      if (evs.length) throw new Error(`${evs.map((e) => e.title).join(', ')} stood in the calendar`);
    });
  },
});

/**
 * 5808 (card 5 5.63): the week-plan help. The week's Monday and its seven
 * days come from the core; the „handled" marker hides the impulse for its
 * week only, and the impulse is due for the current and the next week alone;
 * the dialog's intro names the dialog's real step count and its empty-time-
 * block hint points to where time blocks live (Einstellungen › Alltag), not
 * to a ➕ the Alltag header does not have. Example weeks in March 2020 only:
 * the stored marker list is swapped for an empty one and put back within one
 * synchronous turn, so the real banner never changes.
 */
const weekPlan = scenarioOf({
  id: 'calendar.week-plan',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('week', async () => {
      const mon = weekStartIso('2020-03-15');
      if (mon !== '2020-03-09') throw new Error(`Sunday 2020-03-15 belongs to the week of ${mon}, not of Monday 2020-03-09`);
      const days = weekDayIsos('2020-03-11');
      if (days.length !== 7 || days[0] !== '2020-03-09' || days[6] !== '2020-03-15') throw new Error(`the week reads ${days.join(',')}`);
      const prev = previousWeekDayIsos('2020-03-11');
      if (prev[0] !== '2020-03-02' || prev[6] !== '2020-03-08') throw new Error(`last week reads ${prev.join(',')}`);
    });
    await ctx.step('impulse', async () => {
      const before = readLocal(WEEK_PLAN_HANDLED_KEY);
      let found: string | null = null;
      try {
        writeLocal(WEEK_PLAN_HANDLED_KEY, '[]');
        const today = '2020-03-11';
        if (!isWeekPlanImpulseDue(today, today)) found = 'an unhandled current week asks no impulse';
        else if (!isWeekPlanImpulseDue('2020-03-18', today)) found = 'an unhandled next week asks no impulse';
        else if (isWeekPlanImpulseDue('2020-03-25', today)) found = 'the week after next already asks';
        else if (isWeekPlanImpulseDue('2020-03-04', today)) found = 'a past week still asks';
        else {
          markWeekHandled('2020-03-12', today);
          if (!isWeekHandled('2020-03-09')) found = 'after „Los geht\'s"/„Später" the week is not handled';
          else if (isWeekPlanImpulseDue(today, today)) found = 'a handled week still asks';
          else if (!isWeekPlanImpulseDue('2020-03-18', today)) found = 'handling this week hid next week too';
        }
      } finally {
        if (before === null) dropLocal(WEEK_PLAN_HANDLED_KEY);
        else writeLocal(WEEK_PLAN_HANDLED_KEY, before);
      }
      if (found) throw new Error(found);
    });
    await ctx.step('texts', async () => {
      const lang = (i18n.language || '').slice(0, 2);
      const intro = i18n.t('day.weekPlanIntro');
      const none = i18n.t('day.weekPlanBlocksNone');
      const words: Record<number, Record<string, string>> = { 2: { de: 'zwei', en: 'two' }, 3: { de: 'drei', en: 'three' } };
      const word = words[WEEK_PLAN_STEP_COUNT]?.[lang];
      if (word && !intro.toLowerCase().includes(word)) throw new Error(`the intro „${intro}" does not name the dialog's ${WEEK_PLAN_STEP_COUNT} steps`);
      if (none.includes('➕')) throw new Error(`the hint „${none}" points at a ➕ the Alltag header does not have`);
      const settings = i18n.t('settings.title');
      const day = i18n.t('dashboard.calendar');
      if (!none.includes(settings) || !none.includes(day)) throw new Error(`the hint „${none}" does not name ${settings} › ${day}`);
    });
  },
});

/**
 * 4169f (card 5 5.11, 5.31, 5.84): the birthdays and the one-time end of the
 * in-app calendar subscriptions run in the core's cards module (parts
 * `birthdays` and `subs`) — impossible days are refused and 29 February
 * stands on 28 February in a common year, the new age counts on the day
 * itself, a reminder a month before 31 March falls on the last day of
 * February at the same time, what the Alltag shows follows the switch and
 * holds only readable dates (whole numbers in range), and ending the old
 * subscriptions a second time ends nothing more. Example dates only: no
 * birthday is saved or sent; the end runs as on every start.
 */
const dayBirthdays = scenarioOf({
  id: 'calendar.birthdays',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('dates', async () => {
      if (parseBirthdayDE('29.02.2023') !== null) throw new Error('den 29.02.2023 gibt es nicht, er wird aber angenommen');
      const leap = parseBirthdayDE('29.02.2024');
      if (leap?.day !== 29 || leap.month !== 2 || leap.year !== 2024) throw new Error(`„29.02.2024" wird als ${JSON.stringify(leap)} gelesen`);
      if (parseBirthdayDE('31.04.') !== null) throw new Error('den 31. April gibt es nicht, er wird aber angenommen');
      if (daysInMonth(2, 2024) !== 29 || daysInMonth(2, 2025) !== 28) throw new Error('der Februar hat die falsche Zahl Tage');
      const moved = birthdayDateInYear('02-29', 2025);
      if (moved !== '2025-02-28') throw new Error(`ein Geburtstag am 29.02. steht 2025 auf ${moved ?? 'keinem Tag'} statt am 28.02.`);
    });
    await ctx.step('ages', async () => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const mmdd = `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const a = birthdayAges(mmdd, now.getFullYear() - 30, now);
      if (a?.current !== 30 || a.next !== 31) throw new Error(`am Geburtstag selbst gilt ${a?.current ?? 'kein'} Jahre statt 30`);
      if (birthdayAges(mmdd, now.getFullYear() + 1, now) !== null) throw new Error('ein Geburtsjahr in der Zukunft ergibt ein Alter');
    });
    await ctx.step('reminder', async () => {
      // Fixed day.month. hour:minute, not toLocaleString — same text under every app language (6018).
      const pad = (n: number) => String(n).padStart(2, '0');
      const day = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
      const at = birthdayReminderDate(new Date(2027, 2, 31, 9, 30), { count: 1, unit: 'months' });
      if (at.getFullYear() !== 2027 || at.getMonth() !== 1 || at.getDate() !== 28 || at.getHours() !== 9 || at.getMinutes() !== 30) {
        throw new Error(`einen Monat vor dem 31.03. erinnert es am ${day(at)} ${at.getHours()}:${pad(at.getMinutes())} statt am 28.02. um 9:30`);
      }
      const week = birthdayReminderDate(new Date(2027, 2, 31, 9, 30), { count: 1, unit: 'weeks' });
      if (week.getMonth() !== 2 || week.getDate() !== 24) throw new Error(`eine Woche vor dem 31.03. erinnert es am ${day(week)}`);
    });
    await ctx.step('shown', async () => {
      const shown = shownBirthdays();
      if (!loadDayLayout().birthdays.show && shown.length) throw new Error(`Geburtstage sind ausgeschaltet, aber ${shown.length} stehen im Alltag`);
      for (const bd of shown) {
        if (!/^\d{2}-\d{2}$/.test(bd.date) || birthdayDateInYear(bd.date, 2028) === null) throw new Error(`ein gezeigter Geburtstag hat das Datum „${String(bd.date)}"`);
        if (bd.year !== undefined && !(Number.isInteger(bd.year) && bd.year >= 1 && bd.year <= 9999)) throw new Error(`ein Geburtstag ${isContactBirthday(bd) ? 'eines Kontakts ' : ''}hat das Jahr „${String(bd.year)}"`);
      }
    });
    await ctx.step('subs', async () => {
      endInAppCalendarSubscriptions();
      let fired = 0;
      const on = () => { fired += 1; };
      window.addEventListener(SUBS_ENDED_EVENT, on);
      try {
        endInAppCalendarSubscriptions();
      } finally {
        window.removeEventListener(SUBS_ENDED_EVENT, on);
      }
      if (fired) throw new Error('die alten Kalender-Abos wurden ein zweites Mal beendet');
      if (typeof calendarSubsEndedNoticePending() !== 'boolean') throw new Error('ob der Hinweis „Abos beendet" noch steht, ist unklar');
    });
  },
});

/**
 * 4100c (card 5 5.32, 5.38, 5.85): what card 5 decides when its records
 * travel between the own devices and come back after a device loss runs in
 * the core's cards module (part `sync`) — two devices that ticked different
 * days of one series keep both ticks, a record a deletion note is at least as
 * young as stays out, a resync gives a stranger nothing and is cut 25 to a
 * packet, and a stamp text like `__proto__` is answered once, not asked for
 * ever. Example records only: nothing is saved, nothing leaves the device.
 */
const daySync = scenarioOf({
  id: 'calendar.day-sync',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const T0 = '2026-10-10T08:00:00.000Z';
    const LATER = '2026-10-20T08:00:00.000Z';
    await ctx.step('merge', async () => {
      const base = { id: 'testlauf-aufgabe', title: 'Probe', status: 'open', recurrence: 'FREQ=DAILY', createdAt: T0 };
      const a = { ...base, updatedAt: T0, completedDates: { '2026-10-19': 1 }, occStamps: { '2026-10-19': T0 } };
      const b = { ...base, updatedAt: LATER, completedDates: { '2026-10-20': 1 }, occStamps: { '2026-10-20': LATER } };
      const merged = mergeTaskReplicas(a as never, b as never) as unknown as { completedDates?: Record<string, number> };
      const days = Object.keys(merged.completedDates ?? {}).sort().join(',');
      if (days !== '2026-10-19,2026-10-20') throw new Error(`zwei Geräte, zwei Tage — übrig bleibt ${days || 'nichts'}`);
    });
    await ctx.step('deleted', async () => {
      // A note at least as young as the record keeps it out — the core answers before it reads the store.
      const rec = { id: 'testlauf-termin', title: 'Probe', date: '2026-10-25', startTime: '10:00', duration: '1h', updatedAt: T0 };
      const { ret } = callSync<boolean>(true, 'save', { pot: 'cal_event', rec, tomb: Date.parse(T0) });
      if (ret !== false) throw new Error('ein gelöschter Termin kommt vom anderen Gerät zurück');
    });
    await ctx.step('resync', async () => {
      const packet = buildCalendarResync({ peerId: 'testlauf-fremd', myDeviceId: 'testlauf-ich', myName: 'Testlauf' as never });
      if (packet.invites.length || packet.own.length) throw new Error(`ein Fremder bekäme ${packet.invites.length + packet.own.length} Termin(e)`);
      const many = { invites: Array.from({ length: 26 }, (_, i) => ({ _t: 'calendar_invite', eventId: `testlauf-${i}` })), own: [] };
      const cut = chunkCalendarResync(many as never);
      if (cut.length !== 2 || cut[0].invites.length !== 25) throw new Error(`26 Termine werden in ${cut.length} Paket(e) geschnitten`);
    });
    await ctx.step('proto', async () => {
      const t = { id: 'testlauf-aufgabe', title: 'Probe', status: 'open', updatedAt: '__proto__' };
      const merged = mergeTaskReplicas(t as never, { ...t, title: 'Neu' } as never) as unknown as { title?: string };
      if (merged.title !== 'Probe') throw new Error(`ein unlesbarer Zeitstempel entscheidet: ${merged.title}`);
    });
  },
});

/**
 * 4175 (card 4.81, 11.5; was 4113): a Termin invitation from a fellow member
 * of one of my groups waits for „Annehmen" like anybody's — at every age; the
 * rule the receiving gate asks (`groupMemberShareAnswer`): a member's Termin
 * asks, a stranger's asks, and only a member's group area goes straight in
 * (a group I am no longer in vouches for nothing); and
 * (4113j) the frame filter lets a co-member's Termin frames through even when
 * the member is no contact (`coMemberFramePasses`), and since 4136 the group
 * areas' own packets as well (card 4.12). Nothing is saved, nothing
 * leaves the device.
 */
const groupInvite = scenarioOf({
  id: 'calendar.group-invite',
  timeoutMs: 15_000,
  async run(ctx) {
    // 4113j: the frame filter's group-traffic answer comes from the core's cards module.
    await whenCards();
    await ctx.step('member', async () => {
      if (groupMemberShareAnswer('calendar', true) !== 'ask') throw new Error('der Termin eines Gruppenmitglieds kommt ohne Zustimmung in den Kalender');
    });
    await ctx.step('stranger', async () => {
      if (groupMemberShareAnswer('calendar', false) !== 'ask') throw new Error('der Termin eines Fremden kommt ohne Zustimmung in den Kalender');
    });
    await ctx.step('ended', async () => {
      if (groupMemberShareAnswer('pinboard', true) !== 'apply') throw new Error('ein Pinnwand-Eintrag eines Mitglieds wird erst gefragt');
      if (groupMemberShareAnswer('pinboard', false) !== 'ask') throw new Error('ein Pinnwand-Eintrag von jemandem außerhalb der Gruppe kommt ohne Frage');
    });
    // 4113j: the invitation reaches a member who is no contact — the frame
    // filter lets a co-member's Termin frames through, and still no plain message.
    await ctx.step('noncontact', async () => {
      for (const t of ['calendar_invite', 'calendar_invite_cancel', 'calendar_rsvp']) {
        if (!coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines Mit-Mitglieds ohne Kontakt wird verworfen`);
      }
      if (coMemberFramePasses('msg', JSON.stringify({ _t: 'msg' }))) throw new Error('eine Einzel-Nachricht eines Fremden kommt durch');
      // 4136: the group areas' own packets reach such a member too — and the
      // household shopping list and the 1:1 meal suggestion stay out.
      for (const t of groupAreaFrameTypes()) {
        if (!coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines Mit-Mitglieds ohne Kontakt wird verworfen`);
      }
      for (const t of ['shopping_list_post', 'meal_suggestion_post']) {
        if (coMemberFramePasses(t, JSON.stringify({ _t: t }))) throw new Error(`${t} eines Fremden kommt durch`);
      }
    });
  },
});

/**
 * 4021 (card 5 5.36, 5.76): a task's daily nudge is planned by the core's
 * cards module — an open task once a day at 11:00 on this device's clock,
 * nothing before a snooze ends, nothing for a shared task without me and
 * nothing with the switch off. The plan is only asked, never written: the
 * person's reminders stay as they are.
 */
const taskNudge = scenarioOf({
  id: 'calendar.task-nudge',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const me = 'testlauf-ich';
    const task = (over: Record<string, unknown> = {}) => ({ id: `testlauf-anstupser-${newNonce()}`, title: 'Testaufgabe', status: 'open', priority: 5, createdAt: new Date().toISOString(), ...over });
    const nudges = (t: Record<string, unknown>, on = true, parses: Record<string, number> = {}) =>
      askDay<{ put: Array<{ eventId: string; fireAt: number }> }>('reminders', 'planNudge', { task: t, on, me, own: [me], parses, zone: reminderZoneTable(Date.now()) }).put;
    await ctx.step('daily', async () => {
      const got = nudges(task());
      if (got.length < 6 || got.length > 7) throw new Error(`${got.length} Anstupser statt 6–7`);
      for (const n of got) {
        const d = new Date(n.fireAt);
        if (n.fireAt <= Date.now() || d.getHours() !== 11 || d.getMinutes() !== 0) throw new Error(`Anstupser zur falschen Zeit: ${d.toString()}`);
      }
      if (new Set(got.map((n) => new Date(n.fireAt).toDateString())).size !== got.length) throw new Error('zwei Anstupser an einem Tag');
    });
    await ctx.step('snooze', async () => {
      const until = new Date();
      until.setDate(until.getDate() + 3);
      until.setHours(12, 0, 0, 0);
      const stamp = until.toISOString();
      const got = nudges(task({ snoozedUntil: stamp }), true, { [stamp]: until.getTime() });
      if (got.some((n) => n.fireAt < until.getTime())) throw new Error('ein Anstupser vor dem Ende der Verschiebung');
    });
    await ctx.step('stranger', async () => {
      const got = nudges(task({ invitedMembers: [{ deviceId: 'testlauf-fremd', name: 'F', status: 'open' }] }));
      if (got.length) throw new Error(`${got.length} Anstupser für eine Aufgabe ohne mich`);
    });
    await ctx.step('off', async () => {
      const got = nudges(task(), false);
      if (got.length) throw new Error(`${got.length} Anstupser bei ausgeschaltetem Schalter`);
    });
  },
});

/**
 * 4943m (card 2 2.4.12, 2.4.31): the switches of Einstellungen › Benachrichtigungen
 * as the gate reads them, on this device's own stored settings — the sound
 * plays only where the gate shows a normal notice with „Töne" on, and a muted
 * place never sounds; the task and list trigger switches are all there, a
 * child's own subset among them, and with the master off no task or list
 * notice shows; a trigger notice says only what the preview level allows.
 * Read only: nothing is set, nothing is posted, nothing leaves the device.
 */
const NOTIF_GATE_CATEGORIES: readonly NotifCategory[] = ['messages', 'calls', 'contact', 'calendar', 'task', 'list', 'files', 'moments', 'family', 'spaces', 'reminders'];
const notifSwitches = scenarioOf({
  id: 'connection.notif-switches',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const settings = loadNotifSettings();
    await ctx.step('sound', async () => {
      for (const cat of NOTIF_GATE_CATEGORIES) {
        const d = decideNotif(cat);
        const want = d.enabled && d.dnd === 'normal' && settings.sounds;
        if (d.sound !== want) throw new Error(`${cat}: sound ${d.sound} with Töne ${settings.sounds ? 'on' : 'off'}, mode ${d.dnd}, ${d.enabled ? 'enabled' : 'off'}`);
        const muted = decideNotif(cat, { muted: true });
        if (muted.sound || (cat !== 'calls' && muted.show)) throw new Error(`${cat}: a muted place still ${muted.sound ? 'sounds' : 'shows'}`);
      }
    });
    await ctx.step('switches', async () => {
      const triggers = loadPushTriggerSettings() as unknown as Record<string, unknown>;
      for (const key of PUSH_TRIGGER_KEYS) {
        if (typeof triggers[key] !== 'boolean') throw new Error(`trigger ${key} reads ${String(triggers[key])}`);
      }
      const stray = CHILD_ALLOWED_TRIGGERS.filter((k) => !PUSH_TRIGGER_KEYS.includes(k));
      if (stray.length) throw new Error(`child triggers outside the list: ${stray.join(',')}`);
      for (const cat of ['task', 'list'] as const) {
        const d = decideNotif(cat);
        if (!settings.push && d.show) throw new Error(`master off, but a ${cat} notice shows`);
        if (!settings[cat] && d.show) throw new Error(`„${cat}" off, but a ${cat} notice shows`);
      }
    });
    await ctx.step('texts', async () => {
      const level = effectiveChatPreviewLevel();
      const title = `Testaufgabe ${newNonce()}`;
      const body = `Testlauf hat erledigt ${newNonce()}`;
      for (const key of PUSH_TRIGGER_KEYS) {
        const shown = pushTriggerShownText(key, { title, body }, (k) => i18n.t(k));
        if (level !== 'full' && shown.title.includes(title)) throw new Error(`${key}: the task title stands in the notice at level ${level}`);
        if (level === 'none' && shown.body.includes(body)) throw new Error(`${key}: who did what stands in the notice at level none`);
        if (level === 'full' && shown.title !== title) throw new Error(`${key}: level full drops the title`);
      }
    });
  },
});

/**
 * 3547 (card 2 2.4.9): on a phone the notification permission is the shell's
 * own — without it nothing shows, not even a ringing call (3509AR). Reads it
 * without asking (the dialog is the person's tap, P161), checks that the
 * notification page would say the same, and is red while it is missing, so a
 * silent test phone names why. In the browser nothing to check; a shell from
 * before 3547 lacks the command: green.
 */
const notifPermission = scenarioOf({
  id: 'calls.notif-permission',
  timeoutMs: 15_000,
  async run(ctx) {
    if (!getShellInfo()) return;
    const state = await ctx.step('state', () => nativeNotificationPermissionState());
    if (state === null) return;
    await ctx.step('notice', async () => {
      await refreshShellNotifPermission();
      const reason = notifCapability().reason;
      const want = state === 'granted' ? 'ok' : state === 'denied' ? 'permission-denied' : 'permission-default';
      if (reason !== want) throw new Error(`Hülle meldet ${state}, die Benachrichtigungs-Seite sagt ${reason}`);
    });
    await ctx.step('allowed', async () => {
      if (state !== 'granted') throw new Error(`Benachrichtigungen auf diesem Handy nicht erlaubt (${state}) — Anrufe klingeln hier nicht`);
    });
  },
});

/**
 * 4470 (card 4 4.131): the call's sound output. Everywhere: the rule which
 * control the call bar shows (none / one-tap toggle / menu) and how the
 * shell's answer is read. In the Android app, outside a call: the shell routes
 * into the phone-call mode on the best route there (never the loudspeaker by
 * itself while an earpiece or headset is there), takes a pick, and releases
 * the route again. A shell from before 4470 answers nothing: the device steps
 * stay out. A connected Bluetooth headset is a person's check (P114).
 */
/**
 * 5102i (card 4 4.59): the caller's ring window as this device's call machine
 * holds it — a made-up call between two made-up ids, no media, nothing sent.
 * `ring`: the offer arms the 30-s ring window; `pending`: the callee's
 * „accepted, my line comes" (callaccept, from a lock screen) arms it again and
 * pulls the offer once more; `capped`: past 120 s from the first such signal
 * nothing stretches it any more; `accepted`: the in-call 'accepted' arms a
 * fresh window and stops the offer resend; `timeout`: without either, the ring
 * window ends the call with a hang-up to the callee.
 */
let ringArmed: CallCommand[] = [];
function ringingCaller(): CallMachine {
  const m = new CallMachine();
  m.setDeviceIds('test-caller-5102', 'test-callee-5102');
  m.act({ e: 'start', callType: 'audio' });
  const gen = m.read().gen;
  m.act({ e: 'outgoingPc', gen });
  ringArmed = m.act({ e: 'offerMade', gen, sdp: 'v=0' });
  return m;
}
const armsRing = (cmds: CallCommand[]) => cmds.some((c) => c.c === 'arm' && c.timer === 'ring' && c.ms === RING_TIMEOUT_MS);
const acceptWindow = scenarioOf({
  id: 'calls.accept-window',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const m = ringingCaller();
    await ctx.step('ring', async () => {
      if (m.read().state !== 'ringing') throw new Error(`Anrufer steht auf ${m.read().state}, nicht „klingelt“`);
      if (!armsRing(ringArmed)) throw new Error('das Angebot startet kein 30-s-Klingelfenster');
    });
    await ctx.step('pending', async () => {
      const cmds = m.act({ e: 'acceptPending', now: 1_000 });
      if (!armsRing(cmds)) throw new Error('„angenommen, Leitung kommt“ verlängert das Klingelfenster nicht');
      if (!cmds.some((c) => c.c === 'resendOffer')) throw new Error('„angenommen, Leitung kommt“ schickt das Angebot nicht noch einmal');
      if (!armsRing(m.act({ e: 'acceptPending', now: 60_000 }))) throw new Error('die zweite Meldung nach 59 s verlängert nicht mehr');
    });
    await ctx.step('capped', async () => {
      const cmds = m.act({ e: 'acceptPending', now: 1_000 + ringAcceptMaxMs() + 1 });
      if (armsRing(cmds)) throw new Error('nach 120 s verlängert die Meldung das Klingeln immer noch');
      if (!cmds.some((c) => c.c === 'acceptPendingCapped')) throw new Error('der Deckel nach 120 s sagt nichts');
      if (m.read().state !== 'ringing') throw new Error('der Deckel beendet den Anruf, statt ihn klingeln zu lassen');
    });
    await ctx.step('accepted', async () => {
      const n = ringingCaller();
      const cmds = n.act({ e: 'signal', signal: { action: 'accepted', callType: 'audio' } });
      if (!armsRing(cmds)) throw new Error('„angenommen“ der Gegenseite öffnet kein neues Klingelfenster');
      if (!cmds.some((c) => c.c === 'remoteAccepted')) throw new Error('„angenommen“ der Gegenseite kommt beim Anrufer nicht an');
      if (!cmds.some((c) => c.c === 'clear' && c.timer === 'resend')) throw new Error('nach „angenommen“ geht das Angebot weiter hinaus');
      if (!n.read().remoteAccepted) throw new Error('der Anrufer merkt sich das Annehmen nicht');
    });
    await ctx.step('timeout', async () => {
      const n = ringingCaller();
      const cmds = n.act({ e: 'timer', timer: 'ring' });
      if (!cmds.some((c) => c.c === 'send' && c.signal.action === 'hangup')) throw new Error('das abgelaufene Klingeln legt nicht auf');
      if (n.read().state !== 'idle') throw new Error(`nach dem Klingel-Ende steht der Anruf auf ${n.read().state}`);
    });
  },
});

/**
 * 5287 (card 4 4.136): „Anrufe über den Server starten" (Einstellungen ›
 * Menschen › Anrufe) on this device. `default`: the stored switch reads as a
 * yes/no, and a never-set switch reads on. `off`: switched off it reads off,
 * and a call with this device's ICE servers starts with every candidate type
 * („direkt (Relay-Start in den Einstellungen aus)"). `on`: switched on again a
 * call starts relay-only when this device holds relay credentials, otherwise
 * with every type „ohne Relay". `words`: the switch has its text. The stored
 * value is put back afterwards; nothing is sent but the TURN credential fetch.
 */
const relayStartSwitch = scenarioOf({
  id: 'calls.relay-start',
  timeoutMs: 20_000,
  async run(ctx) {
    const before = loadRelayStart();
    try {
      await ctx.step('default', async () => {
        if (typeof before !== 'boolean') throw new Error(`der Schalter liest ${String(before)}`);
        if (readLocal('aregoland_call_relay_start') === null && !before) throw new Error('nie gesetzt, liest der Schalter aus');
      });
      const servers = await buildIceServers();
      await ctx.step('off', async () => {
        if (!setRelayStart(false)) throw new Error('der Speicher nahm „aus“ nicht an');
        if (loadRelayStart()) throw new Error('ausgeschaltet liest der Schalter an');
        const start = callStart(servers, false, loadRelayStart());
        if (start.policy !== 'all') throw new Error(`aus, aber der Anruf startet mit ${start.policy} (${start.why})`);
        if (!start.why.includes('Relay-Start in den Einstellungen aus')) throw new Error(`falscher Grund im Anruf-Protokoll: ${start.why}`);
      });
      await ctx.step('on', async () => {
        if (!setRelayStart(true)) throw new Error('der Speicher nahm „an“ nicht an');
        if (!loadRelayStart()) throw new Error('eingeschaltet liest der Schalter aus');
        const start = callStart(servers, false, loadRelayStart());
        const want = hasRelay(servers) ? 'relay' : 'all';
        if (start.policy !== want) throw new Error(`an, aber der Anruf startet mit ${start.policy} statt ${want} (${start.why})`);
      });
      await ctx.step('words', async () => {
        const key = 'settings.menschenPage.relayStartSwitch';
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      });
    } finally {
      setRelayStart(before);
    }
  },
});

/**
 * 5586 (card 4 4.136/4.137, card 10 10.74): the own Nest as the call relay on
 * this device. `probe`: the relay-only probe stays red against a TURN nobody
 * answers (192.0.2.1, a documentation address) and turns green against our
 * own TURN — so a green probe means a relay candidate came. `source`: asked
 * now, the Nest is probed again; green, a call's ICE servers are the Nest's
 * only, else ours exactly as without a Nest. `nest`: a device with an own
 * Nest that relays (through) must come out green — skipped on a device
 * without an own Nest. `fallback`: our servers are added behind the Nest's.
 * Nothing but the credential fetches and the probes' TURN allocations leaves
 * the device; no call is made.
 */
const nestCallRelay = scenarioOf({
  id: 'calls.nest-relay',
  timeoutMs: 30_000,
  async run(ctx) {
    const relay = await import('@/app/lib/nest/nest-call-relay');
    const ours = await buildIceServers();
    const ourTurn = ours.find((s) => !!s.username && !!s.credential);
    await ctx.step('probe', async () => {
      if (await relay.probeRelay({ urls: ['turn:192.0.2.1:3478?transport=udp'], username: 'x', credential: 'y' }, 1_500)) {
        throw new Error('the probe is green against a TURN nobody answers');
      }
      if (!ourTurn) throw new Error('no TURN credentials of ours to probe against');
      const p = await relay.probeRelayDetail(ourTurn);
      if (!p.ok) throw new Error(`the probe stays red against our own TURN (${relay.relayProbeText(p)})`);
    });
    await relay.refreshNestRelay();
    const state = relay.nestRelayState();
    await ctx.step('source', async () => {
      const ice = await relay.callIceServers();
      if (ice.nest !== state.green) throw new Error(`probe ${state.green ? 'green' : 'red'}, but the call takes ${ice.nest ? 'the Nest' : 'ours'}`);
      if (!ice.nest && JSON.stringify(ice.servers) !== JSON.stringify(await buildIceServers())) throw new Error('red, but the servers differ from ours');
      if (ice.nest && JSON.stringify(ice.servers).includes(JSON.stringify(ourTurn?.urls ?? []))) throw new Error('green, but our TURN is in the list');
    });
    // A step skipped is named before it would run (the runner keeps no skip of a step that ran).
    const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
    const own = getNestByteTransport().getEndpoints().filter((e) => !e.guest);
    const answer = own.length ? await getNestByteTransport().fetchNestTurn(own[0].url) : null;
    if (!answer) ctx.skip('nest', 'kein eigenes Nest auf diesem Gerät');
    else if (answer.kind !== 'ok') ctx.skip('nest', `das Nest gibt keinen Relay-Zugang (${answer.kind === 'no' ? answer.reason : 'nicht erreichbar'})`);
    else {
      await ctx.step('nest', async () => {
        if (!state.green) throw new Error(`the Nest gives credentials, but the probe is red (${state.why})`);
      });
    }
    await ctx.step('fallback', async () => {
      const nest: RTCIceServer[] = [{ urls: ['turn:192.0.2.1:3478'], username: 'n', credential: 'n' }];
      const merged = await relay.nestFallbackServers(nest);
      if (JSON.stringify(merged[0]) !== JSON.stringify(nest[0])) throw new Error('the Nest\'s servers are not first');
      if (ourTurn && !merged.some((s) => JSON.stringify(s) === JSON.stringify(ourTurn))) throw new Error('our TURN is not added');
    });
  },
});

/**
 * 5335 (card 4 4.139): a 1:1 call to someone not in my contacts asks first
 * (`ChatScreen` `initiateCall`). `stranger`: a made-up device id is no call
 * contact. `contact`: each of my contacts is one (none = nothing to check).
 * `family`: my guardian and my linked children are, even when not in the
 * contacts. `words`: the dialog has its title and text. Nothing is sent or
 * stored; the judgment reads my own data only.
 */
/**
 * 5335g (card 4 4.128): „Um Rückruf bitten" on this device's core (`callsmall`
 * via `callback-request.ts`), over made-up histories — nothing is stored or
 * sent. `open`: my request and theirs stand open. `closed`: the asker is
 * closed by an incoming or missed call after it, the asked one by an outgoing
 * call after it; a call of the wrong direction or one before the request
 * closes nothing. `no-answer`: an unanswered latest call offers the request,
 * an answered one or an older one does not. `words`: the dialog button, both
 * pills, „Zurücknehmen“ and „Zurückrufen“ have their texts.
 */
const callbackRequest = scenarioOf({
  id: 'calls.callback-request',
  timeoutMs: 20_000,
  async run(ctx) {
    const req = (id: string, sender: 'me' | 'them') =>
      ({ id, text: 'Bitte um Rückruf', sender, timestamp: '', status: 'sent', type: 'text', callbackRequest: true }) as unknown as StoredMessage;
    const call = (id: string, dir: 'outgoing' | 'incoming' | 'missed', dur: number | null = null) =>
      ({ id, text: '', sender: dir === 'outgoing' ? 'me' : 'them', timestamp: '', status: 'sent', type: 'call', callDirection: dir, callDurationSeconds: dur }) as unknown as StoredMessage;
    await ctx.step('open', async () => {
      if (openCallbacks([req('m', 'me')]).mine?.id !== 'm') throw new Error('meine Bitte steht nicht offen');
      if (openCallbacks([req('t', 'them')]).theirs?.id !== 't') throw new Error('seine Bitte steht nicht offen');
    });
    await ctx.step('closed', async () => {
      if (openCallbacks([req('m', 'me'), call('c', 'incoming', 30)]).mine !== null) throw new Error('zurückgerufen, aber meine Bitte blieb offen');
      if (openCallbacks([req('m', 'me'), call('c', 'missed')]).mine !== null) throw new Error('verpasster Rückruf schloss meine Bitte nicht');
      if (openCallbacks([req('m', 'me'), call('c', 'outgoing')]).mine?.id !== 'm') throw new Error('mein eigener Anruf schloss meine Bitte');
      if (openCallbacks([req('t', 'them'), call('c', 'outgoing')]).theirs !== null) throw new Error('ich rief zurück, aber seine Bitte blieb offen');
      if (openCallbacks([req('t', 'them'), call('c', 'incoming')]).theirs?.id !== 't') throw new Error('sein eigener Anruf schloss seine Bitte');
      if (openCallbacks([call('c', 'incoming'), req('m', 'me')]).mine?.id !== 'm') throw new Error('ein Anruf VOR der Bitte schloss sie');
    });
    await ctx.step('no-answer', async () => {
      if (unansweredLastCallId([call('c1', 'outgoing')]) !== 'c1') throw new Error('„Keine Antwort“ bietet die Bitte nicht an');
      if (unansweredLastCallId([call('c1', 'outgoing'), call('c2', 'incoming', 12)]) !== null) throw new Error('ein älterer Anruf bietet die Bitte an');
      if (unansweredLastCallId([call('c1', 'outgoing', 40)]) !== null) throw new Error('ein angenommener Anruf bietet die Bitte an');
    });
    await ctx.step('words', async () => {
      for (const key of ['absence.callAskBack', 'absence.callbackMine', 'absence.callbackTheirs', 'absence.callbackWithdraw', 'absence.callbackCallBack']) {
        const text = i18n.t(key, { name: 'X' });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});

const noContactAsk = scenarioOf({
  id: 'calls.no-contact-ask',
  timeoutMs: 20_000,
  async run(ctx) {
    const me = loadIdentity()?.deviceId ?? null;
    await ctx.step('stranger', async () => {
      const stranger = `testlauf-fremd-${Math.random().toString(36).slice(2, 10)}`;
      if (isCallContact(stranger, me)) throw new Error('ein Fremder zählt als Kontakt — der Anruf fragte nicht');
    });
    await ctx.step('contact', async () => {
      const wrong = loadContacts().filter((c) => c.deviceId && !isCallContact(c.deviceId, me));
      if (wrong.length) throw new Error(`${wrong.length} Kontakt(e) gelten als fremd, erster ${wrong[0].deviceId.slice(0, 8)}`);
    });
    await ctx.step('family', async () => {
      const family = [...getVerwalter(), ...loadLinkedChildren().map((c) => c.childId).filter((x): x is string => !!x)];
      const wrong = family.filter((id) => !isCallContact(id, me));
      if (wrong.length) throw new Error(`Verwalter/Kind gilt als fremd: ${wrong[0].slice(0, 8)}`);
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.call.noContactTitle', 'chat.call.noContactText', 'absence.callWrite', 'absence.callAnyway']) {
        const text = i18n.t(key, { name: 'X' });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});

const audioRoute = scenarioOf({
  id: 'calls.audio-route',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const kind = (raw: unknown) => callAudioControl(readCallAudioRoutes(raw)).kind;
      if (kind(null) !== 'none') throw new Error('ohne Hülle stand ein Knopf');
      if (kind({ active: true, current: 'speaker', routes: [{ id: 'speaker' }] }) !== 'none') throw new Error('ein Knopf für nur einen Weg');
      const pair = callAudioControl(readCallAudioRoutes({ active: true, current: 'earpiece', routes: [{ id: 'earpiece' }, { id: 'speaker' }] }));
      if (pair.kind !== 'toggle' || pair.to !== 'speaker') throw new Error(`Hörer + Lautsprecher: ${JSON.stringify(pair)}`);
      const back = callAudioControl(legacyCallAudioRoutes('speaker'));
      if (back.kind !== 'toggle' || back.to !== 'earpiece') throw new Error(`alte Hülle: ${JSON.stringify(back)}`);
      if (kind({ active: true, current: 'bluetooth', routes: [{ id: 'bluetooth', name: 'X' }, { id: 'earpiece' }, { id: 'speaker' }] }) !== 'menu') throw new Error('mit Kopfhörer kein Menü');
      const read = readCallAudioRoutes({ active: true, current: 'radio', routes: [{ id: 'radio' }, { id: 'speaker' }, { id: 'speaker' }] });
      if (!read || read.current !== null || read.routes.length !== 1) throw new Error(`fremde Wege gelesen: ${JSON.stringify(read)}`);
      // 4893: a video call goes to the loudspeaker only where the earpiece would play.
      const ear = readCallAudioRoutes({ active: true, current: 'earpiece', routes: [{ id: 'earpiece' }, { id: 'speaker' }] });
      const headset = readCallAudioRoutes({ active: true, current: 'bluetooth', routes: [{ id: 'bluetooth' }, { id: 'earpiece' }, { id: 'speaker' }] });
      if (!videoCallWantsSpeaker(ear, true, false)) throw new Error('Videoanruf blieb auf dem Hörer');
      if (videoCallWantsSpeaker(ear, false, false)) throw new Error('Sprachanruf ging von selbst auf Lautsprecher');
      if (videoCallWantsSpeaker(headset, true, false)) throw new Error('Videoanruf nahm dem Kopfhörer den Ton');
      if (videoCallWantsSpeaker(ear, true, true)) throw new Error('Videoanruf überging die eigene Wahl (Hörer)');
    });
    if (!hasTauriAndroidShell()) return;
    if (servingPartnerCall()) return; // a call runs here — its route is not ours to move
    const first = await ctx.step('route', async () => {
      const s = await nativeSetCallAudioMode(true);
      if (!s) return null; // shell before 4470
      if (!s.active || !s.current) throw new Error(`keine Route gesetzt: ${JSON.stringify(s)}`);
      if (!s.routes.some((r) => r.id === 'speaker')) throw new Error('kein Lautsprecher gemeldet');
      if (s.current === 'speaker' && s.routes.length > 1) throw new Error(`von selbst auf Lautsprecher (da: ${s.routes.map((r) => r.id).join(',')})`);
      return s;
    });
    try {
      if (!first) return;
      await ctx.step('pick', async () => {
        const s = await nativeSetCallAudioMode(true, 'speaker');
        if (s?.current !== 'speaker') throw new Error(`Lautsprecher gewählt, gesetzt: ${s?.current ?? 'nichts'}`);
        const again = await nativeSetCallAudioMode(true);
        if (again?.current !== 'speaker') throw new Error(`die Wahl hielt nicht: ${again?.current ?? 'nichts'}`);
      });
    } finally {
      const end = await nativeSetCallAudioMode(false);
      if (first) await ctx.step('release', async () => {
        if (end?.active !== false || end.routes.length !== 0) throw new Error(`Route nicht freigegeben: ${JSON.stringify(end)}`);
      });
    }
  },
});

/**
 * 4893 (card 4 4.133): the camera switches in a running 1:1 call — a voice
 * call becomes a video call and back, without hanging up. Two calls of this
 * page talk to each other: the same `CallManager` as between two devices, its
 * signals handed across in memory. A voice call is answered; side A turns its
 * camera on, and B gets A's picture through the call's own renegotiation;
 * A turns it off again, A's camera is free and B's picture track goes mute
 * (its window goes back to the voice call). The call runs on through both. A
 * device without a camera runs the voice call and stops there; the speaker
 * rule of a video call is held in `calls.audio-route` („rule").
 */
const CAMERA_SWITCH_WAIT_MS = 15_000;
/** 4911 — how long the camera may be busy with another role's run on the same computer. */
const CAMERA_BUSY_WAIT_MS = 60_000;

/** 4911 — why the camera refuses, by the browser's own error name. */
async function cameraRefusal(): Promise<string> {
  try {
    const got = await navigator.mediaDevices.getUserMedia({ video: true });
    got.getTracks().forEach((t) => t.stop());
    return 'jetzt frei';
  } catch (err) {
    return (err as Error)?.name || String(err);
  }
}

/** 4912 — how long the device list may take before the camera itself is asked. */
const CAMERA_LIST_WAIT_MS = 5_000;

/**
 * 4912 — is there a camera? Firefox answers `enumerateDevices` only once its
 * window has the focus (the spec's „device enumeration can proceed"); on the
 * Windows PC four roles share one desktop and only one of them has it, so the
 * list never came and the run hung until its time limit. Without an answer in
 * time the camera itself is asked: only „none there" (NotFoundError /
 * OverconstrainedError) means no camera — busy or refused is a camera.
 */
async function hasCamera(): Promise<boolean> {
  const listed = await Promise.race([
    navigator.mediaDevices.enumerateDevices().then((l) => l.some((d) => d.kind === 'videoinput')),
    new Promise<null>((r) => setTimeout(() => r(null), CAMERA_LIST_WAIT_MS)),
  ]);
  if (listed !== null) return listed;
  try {
    const got = await navigator.mediaDevices.getUserMedia({ video: true });
    got.getTracks().forEach((t) => t.stop());
    return true;
  } catch (err) {
    const name = (err as Error)?.name;
    return name !== 'NotFoundError' && name !== 'OverconstrainedError';
  }
}

/**
 * 6150: the call piece is fetched over the network on a fresh test-app page. A fetch
 * that stalled left `calls.screen-share` (kind) on a bare „timed out after 240000 ms"
 * between steps, with the own call already marked. Now it is loaded inside step
 * `free`, before that mark, bounded and named.
 */
const CALL_PIECE_WAIT_MS = 45_000;
async function loadCallPiece(): Promise<typeof import('@/app/lib/call-manager')> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      import('@/app/lib/call-manager'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`der Anruf-Teil (call-manager) lud nicht (${CALL_PIECE_WAIT_MS / 1000} s gewartet)`)), CALL_PIECE_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const cameraSwitch = scenarioOf({
  id: 'calls.camera-switch',
  // 5225: 80 s more for a camera that gave no frame and is asked again.
  timeoutMs: 320_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const { CallManager } = await ctx.step('free', async () => {
      const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
      while (servingPartnerCall() || calls.inCall() || pageHidden()) {
        if (Date.now() >= giveUp || ctx.signal.aborted) {
          throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      const piece = await loadCallPiece();
      setOwnCall('calling', null);
      return piece;
    });
    const a = new CallManager();
    const b = new CallManager();
    a.setDeviceIds('testlauf-a', 'testlauf-b');
    b.setDeviceIds('testlauf-b', 'testlauf-a');
    // Across as over a line: later, never in the sender's own breath.
    const across = (to: typeof a, back: () => (s: CallSignal) => Promise<boolean>) => async (s: CallSignal) => {
      const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
      setTimeout(() => { void to.handleSignal(copy, back()); }, 0);
      return true;
    };
    const sendA: (s: CallSignal) => Promise<boolean> = across(b, () => sendB);
    const sendB: (s: CallSignal) => Promise<boolean> = across(a, () => sendA);
    const bothActive = () => a.getState() === 'active' && b.getState() === 'active';
    const remoteVideo = () => b.getRemoteStream()?.getVideoTracks() ?? [];
    try {
      await ctx.step('voice', async () => {
        void a.startCall('audio', sendA);
        if (!await pollFor(async () => b.getState() === 'incoming', CAMERA_SWITCH_WAIT_MS, ctx.signal)) {
          throw new Error(`der Sprachanruf klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
        }
        await b.acceptCall();
        if (!await pollFor(async () => bothActive(), CAMERA_SWITCH_WAIT_MS, ctx.signal)) {
          // 4910: safari-mac stayed at „connecting" on both sides — the text
          // carries each side's network path (candidates, pairs) to say why.
          throw new Error(`der Sprachanruf kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
        }
        if (a.getLocalStream()?.getVideoTracks().length) throw new Error('der Sprachanruf nahm die Kamera');
      });
      const camera = await ctx.step('camera', hasCamera);
      if (!camera) {
        ctx.skip('on', 'no camera on this device');
        ctx.skip('off', 'no camera on this device');
        return;
      }
      await ctx.step('on', async () => {
        // 4911: a computer carrying several roles (the Windows PC: chrome, edge,
        // firefox, freund) runs this at once on each after a build — its camera
        // serves one of them at a time. A camera that is not there yet is asked
        // again until the other role's run gave it back.
        const giveUp = Date.now() + CAMERA_BUSY_WAIT_MS;
        let on = await a.setCamera(true);
        while (!on && a.isCameraUnavailable() && bothActive() && Date.now() < giveUp && !ctx.signal.aborted) {
          await new Promise((r) => setTimeout(r, 3000));
          on = await a.setCamera(true);
        }
        if (!on) {
          throw new Error(`die Kamera ging im Sprachanruf nicht an${a.isCameraUnavailable() ? ` (Kamera nicht verfügbar: ${await cameraRefusal()}, ${Math.round(CAMERA_BUSY_WAIT_MS / 1000)} s gewartet)` : ''}`);
        }
        const pictureAtB = () => pollFor(async () => remoteVideo().some((t) => t.readyState === 'live' && !t.muted), CAMERA_SWITCH_WAIT_MS, ctx.signal);
        let live = await pictureAtB();
        // 5225: on the shared Windows PC Firefox hands out a live camera track
        // that gives no frame while another role's run holds the camera (A
        // encoded 0 frames, B saw nothing). Such a camera is turned off and
        // asked again until the other run gave it back, as a refused one is.
        const framesGiveUp = Date.now() + CAMERA_BUSY_WAIT_MS;
        while (!live && bothActive() && (await a.videoFramesOut()) === 0 && Date.now() < framesGiveUp && !ctx.signal.aborted) {
          await a.setCamera(false);
          await new Promise((r) => setTimeout(r, 3000));
          if (!await a.setCamera(true)) break;
          live = await pictureAtB();
        }
        if (!bothActive()) throw new Error(`der Anruf endete beim Einschalten (A ${a.getState()}, B ${b.getState()})`);
        // 5188: a lone firefox-laptop red gave only the track count — the text
        // now says whether the camera gave frames, they went out, and came in.
        if (!live) throw new Error(`das Bild kam bei der Gegenseite nicht an (${remoteVideo().length} Bildspur(en); A: ${await a.videoReport()}; B: ${await b.videoReport()})`);
      });
      await ctx.step('off', async () => {
        if (!await a.setCamera(false)) throw new Error('die Kamera ging nicht aus');
        if (a.getLocalStream()?.getVideoTracks().length) throw new Error('die Kamera blieb an');
        const gone = await pollFor(async () => remoteVideo().every((t) => t.muted || t.readyState === 'ended'), CAMERA_SWITCH_WAIT_MS, ctx.signal);
        if (!bothActive()) throw new Error(`der Anruf endete beim Ausschalten (A ${a.getState()}, B ${b.getState()})`);
        if (!gone) throw new Error('bei der Gegenseite blieb das Bild stehen');
        if (!a.getLocalStream()?.getAudioTracks().some((t) => t.readyState === 'live')) throw new Error('mit der Kamera ging das Mikrofon');
      });
    } finally {
      try { a.hangup(); } catch { /* nothing runs */ }
      try { b.hangup(); } catch { /* nothing runs */ }
      await new Promise((r) => setTimeout(r, 300));
      a.destroy();
      b.destroy();
      setOwnCall(null);
    }
  },
});

/**
 * 5043 (card 4 4.61, 6.25/11.12): the own screen in a running 1:1 call —
 * shared, seen by the other side as its own picture (not mixed into the
 * call's sound/camera stream), ended by „Teilen beenden" — and the call runs
 * on. Two calls of this page talk to each other as in `calls.camera-switch`.
 * A test device cannot pick in the system's picker, so a drawn picture
 * stands in for the screen; the line, the renegotiation and the other side's
 * view are the real ones. Under FSK 16 the share must be refused.
 */
const SCREEN_SHARE_WAIT_MS = 15_000;

/**
 * 5043 — a moving drawn picture as the test's „screen" (a picker needs a
 * person). 5059: it goes the Android app's way — JPEG pictures one by one
 * through `streamFromFrames`, the door's own turn of pictures into a track —
 * so every device checks that path too; `sourceEnded` says whether stopping
 * the track reached the source (in the app: the shell's capture).
 */
function drawnScreen(): { stream: MediaStream; stop: () => void; sourceEnded: () => boolean } {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const g = canvas.getContext('2d');
  let ended = false;
  const stream = streamFromFrames({
    width: canvas.width,
    height: canvas.height,
    async next(after) {
      if (ended) return 'ended';
      await new Promise((r) => setTimeout(r, 100));
      if (!g) return null;
      g.fillStyle = `hsl(${(after * 7) % 360}, 60%, 50%)`;
      g.fillRect(0, 0, canvas.width, canvas.height);
      const picture = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.7));
      return picture ? { n: after + 1, picture } : null;
    },
    end() { ended = true; },
  });
  return {
    stream,
    stop: () => { stream.getTracks().forEach((t) => t.stop()); },
    sourceEnded: () => ended,
  };
}

const screenShare = scenarioOf({
  id: 'calls.screen-share',
  timeoutMs: 240_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const { CallManager } = await ctx.step('free', async () => {
      const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
      while (servingPartnerCall() || calls.inCall() || pageHidden()) {
        if (Date.now() >= giveUp || ctx.signal.aborted) {
          throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      const piece = await loadCallPiece();
      setOwnCall('calling', null);
      return piece;
    });
    const a = new CallManager();
    const b = new CallManager();
    a.setDeviceIds('testlauf-a', 'testlauf-b');
    b.setDeviceIds('testlauf-b', 'testlauf-a');
    const across = (to: typeof a, back: () => (s: CallSignal) => Promise<boolean>) => async (s: CallSignal) => {
      const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
      setTimeout(() => { void to.handleSignal(copy, back()); }, 0);
      return true;
    };
    const sendA: (s: CallSignal) => Promise<boolean> = across(b, () => sendB);
    const sendB: (s: CallSignal) => Promise<boolean> = across(a, () => sendA);
    const bothActive = () => a.getState() === 'active' && b.getState() === 'active';
    const drawn = drawnScreen();
    try {
      await ctx.step('voice', async () => {
        void a.startCall('audio', sendA);
        if (!await pollFor(async () => b.getState() === 'incoming', SCREEN_SHARE_WAIT_MS, ctx.signal)) {
          throw new Error(`der Sprachanruf klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
        }
        await b.acceptCall();
        if (!await pollFor(async () => bothActive(), SCREEN_SHARE_WAIT_MS, ctx.signal)) {
          throw new Error(`der Sprachanruf kam nicht zustande (A ${a.getState()}, B ${b.getState()}; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
        }
      });
      await ctx.step('share', async () => {
        // 5061: whether this device shows the button at all — the door's answer and the web
        // view's own getDisplayMedia — as figures, so the desktop apps (WebView2, WebKitGTK,
        // the Mac shell) report it without a hand at the system's picker.
        ctx.figures?.({
          screenShareDoor: isScreenShareSupported() ? 1 : 0,
          displayMedia: typeof navigator.mediaDevices?.getDisplayMedia === 'function' ? 1 : 0,
        });
        // 5059: a shell that captures the screen itself offers the button (the door says yes).
        if (getShellInfo()?.screenCapture && !isScreenShareSupported()) throw new Error('die App kann den Bildschirm aufnehmen, die Tür sagt aber „nicht möglich"');
        const on = await a.startScreenShare(async () => drawn.stream);
        if (loadFskLevel() < 16) {
          if (on || a.isScreenSharing()) throw new Error(`unter FSK 16 (Stufe ${loadFskLevel()}) ging das Teilen an`);
          return;
        }
        if (!on || !a.isScreenSharing()) throw new Error('das Teilen ging nicht an');
        if (!bothActive()) throw new Error(`der Anruf endete beim Teilen (A ${a.getState()}, B ${b.getState()})`);
      });
      if (!a.isScreenSharing()) {
        ctx.skip('seen', 'no screen share under FSK 16');
        ctx.skip('stop', 'no screen share under FSK 16');
        return;
      }
      await ctx.step('seen', async () => {
        const seen = await pollFor(async () => {
          const t = b.getRemoteScreenStream()?.getVideoTracks()[0];
          return !!t && t.readyState === 'live' && !t.muted;
        }, SCREEN_SHARE_WAIT_MS, ctx.signal);
        if (!seen) throw new Error('der geteilte Bildschirm kam bei der Gegenseite nicht an');
        const mixed = (b.getRemoteStream()?.getVideoTracks() ?? []).some((t) => b.getRemoteScreenStream()?.getVideoTracks().includes(t));
        if (mixed) throw new Error('der Bildschirm lief im Ton-/Kamera-Strom der Gegenseite mit');
        if (!b.getRemoteStream()?.getAudioTracks().some((t) => t.readyState === 'live')) throw new Error('mit dem Bildschirm ging der Ton der Gegenseite');
      });
      await ctx.step('stop', async () => {
        await a.stopScreenShare();
        if (a.isScreenSharing()) throw new Error('das Teilen ging nicht aus');
        if (drawn.stream.getVideoTracks().some((t) => t.readyState === 'live')) throw new Error('die Aufnahme lief nach „Teilen beenden" weiter');
        if (!drawn.sourceEnded()) throw new Error('die Bildquelle lief nach „Teilen beenden" weiter (in der App: die Aufnahme der Hülle)');
        const gone = await pollFor(async () => !b.getRemoteScreenStream(), SCREEN_SHARE_WAIT_MS, ctx.signal);
        if (!bothActive()) throw new Error(`der Anruf endete beim Beenden (A ${a.getState()}, B ${b.getState()})`);
        if (!gone) throw new Error('bei der Gegenseite blieb der Bildschirm stehen');
      });
    } finally {
      drawn.stop();
      try { a.hangup(); } catch { /* nothing runs */ }
      try { b.hangup(); } catch { /* nothing runs */ }
      await new Promise((r) => setTimeout(r, 300));
      a.destroy();
      b.destroy();
      setOwnCall(null);
    }
  },
});

/**
 * 5042 (card 11 11.12, 11.1, 11.2): a running group call seen by the
 * members not in it. One page plays both sides of the notice: a
 * `group_call_live` as the receive handler files it, the card's reading of it
 * (who is in it, full at eight), my own call hiding it, my leaving forgetting
 * it (5092o), the last one's end and a record nobody repeated. A test group id of its own — the real cards never
 * show it; every record it filed goes again with its end.
 */
const groupLive = scenarioOf({
  id: 'calls.group-live',
  timeoutMs: 30_000,
  async run(ctx) {
    const live = await import('@/app/lib/group-call-live');
    const groupId = `testlauf-gruppe-${Date.now().toString(36)}`;
    const callSpaceId = 'group:5042aaaabbbbccccddddeeee';
    const ME = 'testlauf-ich';
    const notice = (over: Record<string, unknown> = {}) => ({
      _t: 'group_call_live', groupId, callSpaceId, callType: 'video', senderDeviceId: 'testlauf-b',
      participantDeviceIds: ['testlauf-b', 'testlauf-c'], memberDeviceIds: ['testlauf-b', 'testlauf-c', ME],
      ts: new Date().toISOString(), ...over,
    });
    const end = () => {
      const rec = live.readGroupCallLive(notice({ ended: true, participantDeviceIds: [] }), ME);
      if (rec) live.fileGroupCallLive(rec);
    };
    try {
      await ctx.step('notice', async () => {
        const rec = live.readGroupCallLive(notice(), ME);
        if (!rec) throw new Error('die Meldung wurde nicht aufgenommen');
        live.fileGroupCallLive(rec);
        const shown = live.groupCallLiveOf(groupId);
        if (shown?.callSpaceId !== callSpaceId || shown.callType !== 'video') throw new Error('die Gruppe zeigt den Anruf nicht');
        if (live.readGroupCallLive(notice({ memberDeviceIds: ['testlauf-b'] }), ME)) throw new Error('eine Meldung für ein Gerät außerhalb der Liste wurde aufgenommen');
        if (live.readGroupCallLive(notice({ senderDeviceId: 'testlauf-x' }), ME)) throw new Error('eine Meldung von einem, der nicht drin ist, wurde aufgenommen');
        if (live.readGroupCallLive(notice({ ts: new Date(Date.now() - 60_000).toISOString() }), ME)) throw new Error('eine alte Meldung wurde aufgenommen');
      });
      await ctx.step('names', async () => {
        const one = live.groupCallLiveWho(['Karin']);
        const two = live.groupCallLiveWho(['Emma', 'Karin']);
        const more = live.groupCallLiveWho(['Emma', 'Karin', 'Jan', 'Ole', 'Mia']);
        if (one.key !== 'one' || two.key !== 'two' || more.key !== 'more' || more.count !== 3) {
          throw new Error(`falsche Sätze: ${JSON.stringify([one, two, more])}`);
        }
      });
      await ctx.step('full', async () => {
        if (!live.groupCallLiveFull(8)) throw new Error('acht im Anruf gilt nicht als voll');
        if (live.groupCallLiveFull(7)) throw new Error('sieben im Anruf gilt schon als voll');
      });
      await ctx.step('mine', async () => {
        const before = live.ownGroupCallSpace();
        live.setOwnGroupCallSpace(callSpaceId);
        const hidden = live.groupCallLiveOf(groupId) === null;
        live.setOwnGroupCallSpace(before);
        if (!hidden) throw new Error('im eigenen Anruf stand die Karte trotzdem');
      });
      await ctx.step('left', async () => {
        // 5092o: leaving the call forgets what I knew of it — the last one out
        // gets no `ended`, the old card must not come back; the next notice
        // of those still inside files it anew.
        if (live.groupCallLiveOf(groupId) !== null) throw new Error('nach meinem Auflegen stand die alte Karte wieder da');
        const rec = live.readGroupCallLive(notice(), ME);
        if (!rec) throw new Error('die neue Meldung wurde nicht aufgenommen');
        live.fileGroupCallLive(rec);
        if (live.groupCallLiveOf(groupId)?.callSpaceId !== callSpaceId) throw new Error('die neue Meldung der anderen zeigt den Anruf nicht');
        if (live.groupCallLiveOf(groupId, new Set(['testlauf-c'])) !== null) throw new Error('mein anderes Gerät ist drin, und die Karte stand trotzdem');
      });
      await ctx.step('ended', async () => {
        end();
        if (live.groupCallLiveOf(groupId) !== null) throw new Error('nach dem Auflegen des Letzten stand die Karte noch');
      });
      await ctx.step('stale', async () => {
        const then = Date.now() - 61_000;
        const rec = live.readGroupCallLive(notice({ ts: new Date(then).toISOString() }), ME, then);
        if (!rec) throw new Error('die Meldung wurde nicht aufgenommen');
        live.fileGroupCallLive(rec);
        if (live.groupCallLiveOf(groupId) !== null) throw new Error('eine Meldung ohne Wiederholung seit 61 s stand noch');
      });
    } finally {
      end();
    }
  },
});

/**
 * 5087 (card 11 11.12, card 6 6.25): the group call's split for 3 and 4
 * people with the own tile (5058). `split` asks the one pure function
 * `groupCallSplit` every case of the design sheet: 3 shown = two columns with
 * the first other on top, 4 shown = four equal fields, me hidden with 2 others
 * = one column, with 3 others = the first on top; no split with 2, from 5 on,
 * under a big shared screen and in the house call (`ownTile` off).
 * `remembered` writes the device's choice both ways, reads it back and puts
 * the old value back.
 */
const groupSplit = scenarioOf({
  id: 'calls.group-split',
  timeoutMs: 15_000,
  async run(ctx) {
    const view = await import('@/app/lib/group-call-self-view');
    await ctx.step('split', async () => {
      const of = (totalParticipants: number, over: { ownTile?: boolean; bigScreenShare?: boolean; selfHidden?: boolean } = {}) =>
        view.groupCallSplit({ ownTile: true, bigScreenShare: false, selfHidden: false, totalParticipants, ...over });
      const want = (name: string, got: ReturnType<typeof of>, split: boolean, showOwnTile: boolean, cols: 1 | 2, firstSpans: boolean) => {
        if (got.split !== split || got.showOwnTile !== showOwnTile || got.cols !== cols || got.firstSpans !== firstSpans) {
          throw new Error(`${name}: ${JSON.stringify(got)}`);
        }
      };
      want('drei mit mir', of(3), true, true, 2, true);
      want('vier mit mir', of(4), true, true, 2, false);
      want('drei, ich ausgeblendet', of(3, { selfHidden: true }), true, false, 1, false);
      want('vier, ich ausgeblendet', of(4, { selfHidden: true }), true, false, 2, true);
      for (const [name, got] of [
        ['zwei', of(2)],
        ['fünf', of(5)],
        ['acht', of(8)],
        ['großer geteilter Bildschirm', of(3, { bigScreenShare: true })],
        ['Hausanruf ohne eigene Kachel', of(4, { ownTile: false })],
      ] as const) {
        if (got.split || got.showOwnTile) throw new Error(`${name} wurde aufgeteilt: ${JSON.stringify(got)}`);
      }
    });
    await ctx.step('remembered', async () => {
      const before = view.loadGroupCallSelfHidden();
      try {
        if (!view.saveGroupCallSelfHidden(true)) throw new Error('„ausgeblendet" wurde nicht gespeichert');
        if (!view.loadGroupCallSelfHidden()) throw new Error('„ausgeblendet" kam nicht zurück');
        if (!view.saveGroupCallSelfHidden(false)) throw new Error('„eingeblendet" wurde nicht gespeichert');
        if (view.loadGroupCallSelfHidden()) throw new Error('„eingeblendet" kam nicht zurück');
      } finally {
        view.saveGroupCallSelfHidden(before);
      }
    });
  },
});

/**
 * 3461cq: in an app shell, the test world's page reaches the shell's own app
 * store (the IPC through the test-world capability). Reports the boot
 * restore's failure text and the command's own error, so a refusal is read
 * in the KZ, not guessed. In the browser there is no shell store: green.
 */
const nativeStore = scenarioOf({
  id: 'connection.native-store',
  timeoutMs: 30_000,
  async run(ctx) {
    if (!isTauri()) return;
    await ctx.step('boot', async () => {
      const w = window as unknown as { __aregolandRestoreFailed?: boolean; __aregolandRestoreError?: string };
      if (w.__aregolandRestoreFailed) throw new Error(`Rückholung beim Start: ${w.__aregolandRestoreError ?? 'ohne Text'}`);
    });
    const { invoke } = await import('@tauri-apps/api/core');
    await ctx.step('list', () => invoke('app_storage_list', { prefix: '' }));
    const probe = `testlauf/probe-${Date.now()}`;
    await ctx.step('write', () => invoke('app_storage_write', { storageKey: probe, dataB64: btoa('ok'), append: false }));
    await ctx.step('read', async () => {
      const got = await invoke<string | null>('app_storage_read', { storageKey: probe, offset: 0, maxLen: 16 });
      await invoke('app_storage_delete', { storageKey: probe }).catch(() => {});
      if (got !== btoa('ok')) throw new Error(`gelesen: ${String(got)}`);
    });
  },
});

/**
 * 4237 (card 10 10.61): the folder hands of the Windows/Linux shell and —
 * 4239 — of the Android app (the same commands as plugin commands, roots are
 * the tree URIs of the system's folder picker). The shell knows folder sync
 * (`folder_roots`), it refuses a folder the person did not pick in its own
 * picker (the guard: the page cannot reach the disk), and every folder that IS
 * picked lists and measures. Picking needs a person, so on a device without a
 * picked folder only the first two run. Elsewhere (the browser) green.
 */
const folderHands = scenarioOf({
  id: 'connection.folder-hands',
  timeoutMs: 60_000,
  async run(ctx) {
    const android = isAndroidFolderShell();
    if (!android && !isDesktopFolderShell()) return;
    const { invoke: hostInvoke } = await import('@tauri-apps/api/core');
    const invoke = android ? androidFolderCommand : hostInvoke;
    let roots: string[] = [];
    await ctx.step('known', async () => {
      roots = await invoke<string[]>('folder_roots').catch((err) => {
        throw new Error(`Hülle ohne Ordner-Abgleich (älter als ${android ? '4239' : '4237'}?): ${String(err)}`);
      });
    });
    await ctx.step('guard', async () => {
      const foreign = android
        ? 'content://com.android.externalstorage.documents/tree/primary%3AAndroid'
        : navigator.userAgent.includes('Windows') ? 'C:\\Windows' : '/etc';
      const got = await invoke('folder_list', { root: foreign }).then(() => 'gelistet', (err) => String(err));
      if (!got.includes('root_not_picked')) throw new Error(`nicht gewählter Ordner ${foreign}: ${got}`);
    });
    await ctx.step('picked', async () => {
      for (const root of roots) {
        await invoke('folder_list', { root });
        await invoke('folder_stamp', { root });
        const free = await invoke<number | null>('folder_free_space', { root });
        if (!(typeof free === 'number' && free > 0)) throw new Error(`kein freier Platz gemessen für ${root}: ${String(free)}`);
      }
    });
  },
});

/**
 * 4237g (card 10 10.61): the Nest's Dokumente page shows synced folders as
 * folders and files. `level`: one level of a made-up list holds exactly what
 * lies there (a sibling „Schule Emma" never leaks into „Schule"). `nest`: on a
 * device with a Nest entered, every folder the Nest lists answers with its
 * entries, and its top level accounts for every one of them. No Nest: only
 * `level`.
 */
const nestFolders = scenarioOf({
  id: 'connection.nest-folders',
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('level', async () => {
      const e = (path: string) => ({ path, hash: 'a'.repeat(64), size: 1, mtime: 1 });
      const list = [e('a.pdf'), e('Schule/z.pdf'), e('Schule Emma/b.pdf'), e('Schule Emma/2026/c.pdf')];
      const top = folderLevel(list, []);
      if (top.files.length !== 1 || top.dirs.map((d) => `${d.name}:${d.count}`).join('|') !== 'Schule:1|Schule Emma:2') {
        throw new Error(`oberste Ebene falsch: ${JSON.stringify(top)}`);
      }
      const school = folderLevel(list, ['Schule']);
      if (school.files.map((f) => f.path).join('|') !== 'Schule/z.pdf' || school.dirs.length) {
        throw new Error(`„Schule" zeigt fremdes: ${JSON.stringify(school)}`);
      }
    });
    const t = getNestByteTransport();
    const endpoints = t.getEndpoints();
    if (!endpoints.length) return;
    await ctx.step('nest', async () => {
      for (const ep of endpoints) {
        const folders = await t.folderList(ep.url);
        if (!folders) continue; // this Nest is not reachable now — not this scenario's finding
        for (const f of folders) {
          const entries = await t.folderEntries(ep.url, f.id);
          if (!entries) throw new Error(`Ordner ${f.id} gelistet, aber ohne Einträge (${ep.url})`);
          const top = folderLevel(entries, []);
          const shown = top.files.length + top.dirs.reduce((n, d) => n + d.count, 0);
          if (shown !== entries.length) throw new Error(`Ordner ${f.id}: ${shown} von ${entries.length} Dateien gezeigt`);
        }
      }
    });
  },
});

/**
 * 4236 (card 10 10.61, 10.13): the folder sync itself. `plan`: this device's
 * own core answers the CEO's rules (4225af) — under „Nur im Nest" a local copy
 * goes only after the Nest's proof, a file missing here deletes nothing; under
 * „Behalten" a file deleted here leaves the Nest's list. `round`: on a device
 * with a Nest entered, a real round against it with a folder in memory (no
 * file of this device is touched): a file goes up into the Nest's area
 * `folders` and is listed, deleted here it leaves the list. `drop`: the test
 * folder leaves the Nest and its state this device. No Nest, or a Nest not
 * reachable now: only `plan`.
 */
const folderSyncRound = scenarioOf({
  id: 'connection.folder-sync-round',
  timeoutMs: 90_000,
  async run(ctx) {
    await ctx.step('plan', async () => {
      await whenCards();
      const h = (c: string) => c.repeat(64);
      const plan = (input: unknown) => JSON.parse(queryCard<string>(CoreCard.Cloud, { folderSync: { q: 'plan', input: JSON.stringify(input) } })) as Record<string, unknown[]>;
      const f = (path: string, hash: string) => ({ path, hash, size: 1, mtime: 1 });
      const unproved = plan({ mode: 'nestOnly', local: [f('v.mp4', h('a'))], nest: [f('v.mp4', h('a'))], state: [], proved: [] });
      if (unproved.dropLocal.length) throw new Error(`Kopie ging ohne Beweis des Nests: ${JSON.stringify(unproved)}`);
      const proved = plan({ mode: 'nestOnly', local: [f('v.mp4', h('a'))], nest: [f('v.mp4', h('a'))], state: [], proved: [h('a')] });
      if (proved.dropLocal.join('|') !== 'v.mp4') throw new Error(`Kopie blieb trotz Beweis: ${JSON.stringify(proved)}`);
      const missing = plan({ mode: 'nestOnly', local: [], nest: [f('v.mp4', h('a'))], state: [f('v.mp4', h('a'))], proved: [] });
      if (missing.deleteNest.length || missing.download.length) throw new Error(`„Nur im Nest" löschte oder holte: ${JSON.stringify(missing)}`);
      const kept = plan({ mode: 'keep', local: [], nest: [f('a.txt', h('b'))], state: [f('a.txt', h('b'))], proved: [] });
      if (kept.deleteNest.join('|') !== 'a.txt') throw new Error(`„Behalten" spiegelte das Löschen nicht: ${JSON.stringify(kept)}`);
    });
    const t = getNestByteTransport();
    const ep = t.getEndpoints()[0];
    if (!ep) return;
    const files = new Map<string, { blob: Blob; mtime: number }>();
    let clock = Date.now();
    const shell: FolderShell = {
      async list() { return [...files].map(([path, x]) => ({ path, size: x.blob.size, mtime: x.mtime })); },
      async read(_root, path) { const x = files.get(path); if (!x) throw new Error('gone'); return x.blob; },
      async write(_root, path, blob) { files.set(path, { blob, mtime: ++clock }); },
      async remove(_root, path) { files.delete(path); },
      async freeSpace() { return 1e9; },
      async pick() { return null; },
    };
    const folder: SyncedFolder = { id: newFolderId(), name: '[Testlauf] Ordner-Abgleich', root: 'testmode://memory', mode: 'keep', on: true, nestUrl: ep.url };
    try {
      const reached = await ctx.step('round', async () => {
        files.set('Testlauf.txt', { blob: new Blob([`Testlauf ${folder.id} ${clock}`]), mtime: ++clock });
        const up = await syncFolderOnce(folder, shell, 'Testlauf');
        if (up.unreachable) return false; // this Nest is not reachable now — not this scenario's finding
        if (!up.ok || up.uploaded !== 1) throw new Error(`hochladen: ${JSON.stringify(up)}`);
        const listed = await t.folderEntries(ep.url, folder.id);
        if (listed?.map((e) => e.path).join('|') !== 'Testlauf.txt') throw new Error(`Nest listet: ${JSON.stringify(listed)}`);
        files.delete('Testlauf.txt');
        const gone = await syncFolderOnce(folder, shell, 'Testlauf');
        if (!gone.ok || gone.deletedInNest !== 1) throw new Error(`hier gelöscht, im Nest: ${JSON.stringify(gone)}`);
        const after = await t.folderEntries(ep.url, folder.id);
        if (!after || after.length) throw new Error(`Nest listet nach dem Löschen: ${JSON.stringify(after)}`);
        return true;
      });
      if (reached) {
        await ctx.step('drop', async () => {
          if (!(await t.folderDrop(ep.url, folder.id))) throw new Error('Der Test-Ordner ließ sich im Nest nicht entfernen');
        });
      }
    } finally {
      forgetFolderState(folder.id);
    }
  },
});

/**
 * 5124 (card 10 10.34, 10.63): the sign-in to the own Nest on the wire, against
 * a stand-in Nest at an address this device never met before (a `.invalid`
 * origin; only calls to it are answered here, every other call goes out as
 * usual, and `fetch` is put back at the end). `sign`: its health says nothing
 * of `sig` — as a spoofed answer on the home network would — and still no
 * request carries the account token, only a signature or the sealed envelope.
 * `seal`: a second stand-in says `sig: 1, seal: 1`; the request goes as
 * `POST /nest/sealed` with no route and no `Authorization` line. `kept`: the
 * same Nest now answers its health without `seal` — the request still goes
 * sealed (remembered for good; the health is not even asked).
 * `sign2` (6116d, 10.90): the request also carries the v2 line
 * `X-Nest-Sig2: Nest-Sig2 t=<ms>,s=<128 hex>` (inside the envelope's head,
 * opened here with the test token), its time now, another path a different
 * signature. `verified`: the own Nest (Nest 1.74 or newer, reachable
 * now) takes a request inside the envelope that carries ONLY the v2 line, and
 * refuses one whose v2 line comes from another token. No own Nest, an older
 * one or none reachable: `verified` is left out.
 */
const nestSignIn = scenarioOf({
  id: 'connection.nest-sign-in',
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const run = Math.random().toString(36).slice(2, 10);
    const token = `testlauf-token-${run}`;
    const plainNest = `https://nest-testlauf-${run}.invalid`;
    // The sealing one is fixed: remembered for good, it must not grow the list each round.
    const sealNest = 'https://nest-testlauf-sealed.invalid';
    type Seen = { url: string; method: string; auth: string; sig2: string; body: string; raw: Uint8Array | null };
    const seen: Seen[] = [];
    let sealHealth = '{"ok":true,"sig":1,"seal":1}';
    const realFetch = globalThis.fetch;
    const standIn: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const origin = (() => { try { return new URL(url).origin; } catch { return ''; } })();
      if (origin !== plainNest && origin !== sealNest) return realFetch(input, init);
      const headers = new Headers(init?.headers);
      const raw = init?.body;
      const body = typeof raw === 'string' ? raw : raw instanceof Uint8Array ? new TextDecoder('latin1').decode(raw) : '';
      seen.push({ url, method: (init?.method ?? 'GET').toUpperCase(), auth: headers.get('authorization') ?? '', sig2: headers.get('x-nest-sig2') ?? '', body, raw: raw instanceof Uint8Array ? raw : null });
      if (url.endsWith('/nest/health')) return new Response(origin === sealNest ? sealHealth : '{"ok":true}', { status: 200 });
      // 401 without a known error: no clock repeat, no hand-over — the answer is enough.
      if (url.endsWith('/nest/sealed')) return new Response('{}', { status: 401 });
      return new Response('{}', { status: 200 });
    };
    const leaks = (list: Seen[]) => list.filter((c) => c.auth.includes(token) || c.auth.startsWith('Bearer') || c.url.includes(token) || c.body.includes(token));
    globalThis.fetch = standIn;
    try {
      await ctx.step('sign', async () => {
        seen.length = 0;
        await nestFetch(`${plainNest}/nest/settings`, {}, token);
        const asked = seen.filter((c) => !c.url.endsWith('/nest/health'));
        if (asked.length === 0) throw new Error('die Anfrage ging nicht hinaus');
        if (leaks(seen).length > 0) throw new Error(`das Konto-Token ging hinaus: ${JSON.stringify(leaks(seen).map((c) => c.url))}`);
        for (const c of asked) {
          if (!c.url.endsWith('/nest/sealed') && !c.auth.startsWith('Nest-Sig ')) throw new Error(`weder unterschrieben noch versiegelt: ${c.url} (${c.auth || 'ohne Anmeldung'})`);
        }
      });
      const sealedOnly = (label: string) => {
        const asked = seen.filter((c) => !c.url.endsWith('/nest/health'));
        if (asked.length === 0) throw new Error(`${label}: die Anfrage ging nicht hinaus`);
        if (leaks(seen).length > 0) throw new Error(`${label}: das Konto-Token ging hinaus`);
        for (const c of asked) {
          if (!c.url.endsWith('/nest/sealed') || c.method !== 'POST') throw new Error(`${label}: offen gesendet: ${c.method} ${c.url}`);
          if (c.auth) throw new Error(`${label}: der Umschlag trägt eine Anmeldung`);
          if (c.body.includes('/nest/settings')) throw new Error(`${label}: der Weg steht lesbar im Umschlag`);
        }
      };
      await ctx.step('seal', async () => {
        seen.length = 0;
        await nestFetch(`${sealNest}/nest/settings`, {}, token);
        sealedOnly('versiegeln');
      });
      await ctx.step('kept', async () => {
        seen.length = 0;
        sealHealth = '{"ok":true}';
        await nestFetch(`${sealNest}/nest/settings`, {}, token);
        sealedOnly('später ohne seal');
      });
      await ctx.step('sign2', async () => {
        // 6151: since 5130 every request goes sealed — the v2 line rides in the envelope's head.
        const sigOf = async (path: string) => {
          seen.length = 0;
          await nestFetch(`${plainNest}${path}`, {}, token);
          for (const c of seen) {
            if (c.url.endsWith(path)) return c.sig2;
            if (!c.url.endsWith('/nest/sealed') || !c.raw) continue;
            const opened = await openEnvelope(token, c.raw);
            if (!opened || opened.head.path !== path) continue;
            const h = (opened.head.headers ?? {}) as Record<string, unknown>;
            return typeof h['x-nest-sig2'] === 'string' ? h['x-nest-sig2'] : '';
          }
          throw new Error(`die Anfrage ${path} ging nicht hinaus`);
        };
        const a = await sigOf('/nest/settings');
        const m = /^Nest-Sig2 t=(\d+),s=([0-9a-f]{128})$/.exec(a);
        if (!m) throw new Error(`keine v2-Unterschrift: „${a}“`);
        if (Math.abs(Number(m[1]) - Date.now()) > 60_000) throw new Error(`die v2-Zeit ${m[1]} ist nicht jetzt`);
        const b = await sigOf('/nest/places');
        if (b.split('s=')[1] === m[2]) throw new Error('ein anderer Weg trägt dieselbe v2-Unterschrift');
      });
    } finally {
      if (globalThis.fetch === standIn) globalThis.fetch = realFetch;
    }
    // 10.90: the own Nest takes the v2 line alone.
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const own = getNestByteTransport().getEndpoints().filter((e) => !e.guest);
    if (!secret || !eudiHash || !own.length) return;
    const mat = await deriveNestByteMaterial(eudiHash, secret);
    const inner = async (base: string, sig2: string): Promise<number | null> => {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
      const envelope = await sealEnvelope(mat.authToken, { v: 1, id, method: 'GET', path: '/nest/settings', headers: { 'x-nest-sig2': sig2 } }, new Uint8Array(0));
      let res: Response;
      try {
        res = await fetch(`${base}/nest/sealed`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: envelope as BlobPart as BodyInit, signal: AbortSignal.timeout(15_000) });
      } catch { return null; }
      if (res.status !== 200) throw new Error(`der Umschlag öffnete nicht (${res.status})`);
      const opened = await openEnvelope(mat.authToken, new Uint8Array(await res.arrayBuffer()));
      if (!opened) throw new Error('die Antwort des Nests öffnet nicht');
      return Number(opened.head.status);
    };
    let base = '';
    for (const ep of own) {
      const b = ep.url.replace(/\/+$/, '');
      const health = await fetch(`${b}/nest/health`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json() as Promise<{ version?: string }>).catch(() => null);
      const [maj, min] = String(health?.version ?? '').split('.').map(Number);
      if (maj > 1 || (maj === 1 && min >= 74)) { base = b; break; }
    }
    if (!base) return;
    await ctx.step('verified', async () => {
      const good = await inner(base, await nestSignature2(mat.authToken, 'GET', `${base}/nest/settings`));
      if (good === null) throw new Error('das eigene Nest ist nicht erreichbar');
      if (good !== 200) throw new Error(`das Nest nahm die v2-Unterschrift allein nicht an (${good})`);
      const bad = await inner(base, await nestSignature2(`${mat.authToken}-fremd`, 'GET', `${base}/nest/settings`));
      if (bad !== 401) throw new Error(`eine v2-Unterschrift unter fremdem Token kam durch (${bad})`);
    });
  },
});

/**
 * 4307h (card 10 10.64, 10.13): Nest content sealed at rest. `seal`: this
 * device's own at-rest keys seal a test file and its meta and open them again
 * — the sealed bytes hold no run of the plaintext, a meta under another
 * account's keys does not open. `round`: on a device with a Nest that keeps
 * content sealed (`rest: 1`), a file goes up in a folder round in memory (no
 * file of this device is touched), comes back whole (its hash checked) and as
 * a range across a sealed piece border, and its folder entry opens to its
 * path; deleted here it leaves the Nest. `drop`: the test folder leaves the
 * Nest. No Nest, a Nest from before (no `rest: 1`) or one not reachable now:
 * only `seal`.
 */
const nestAtRest = scenarioOf({
  id: 'connection.nest-at-rest',
  timeoutMs: 120_000,
  async run(ctx) {
    await ctx.step('seal', async () => {
      await whenCards();
      const secret = getAccountSecret();
      if (!secret) throw new Error('kein Konto-Geheimnis auf diesem Gerät');
      // 4307p: the keys come from a Nest's rest secret R, which lies on the
      // Nest wrapped under the account secret — a test R here, never laid down.
      const r = await nestRestNewSecret();
      const keys = await nestRestKeys(r);
      const w = await nestRestWrap(secret, r);
      if ((await nestRestUnwrap(secret, w.kid, w.wrapped)) !== r) throw new Error('die eigene Hülle des Ruheschlüssels öffnet nicht');
      if ((await nestRestUnwrap(`${secret}-gedreht`, w.kid, w.wrapped)) !== null) throw new Error('ein anderes Konto-Geheimnis öffnete die Hülle');
      const plain = new Uint8Array(1024 * 1024 + 4096);
      crypto.getRandomValues(plain.subarray(0, 65_536));
      for (let o = 65_536; o < plain.length; o += 65_536) plain.copyWithin(o, 0, Math.min(65_536, plain.length - o));
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', plain)), (b) => b.toString(16).padStart(2, '0')).join('');
      const { sealed } = await nestRestSealObject(keys, hash, plain);
      const probe = plain.subarray(100, 164);
      for (let i = 0; i + probe.length <= sealed.length; i += 1) {
        if (sealed[i] === probe[0] && sealed.subarray(i, i + probe.length).every((b, j) => b === probe[j])) {
          throw new Error(`versiegelte Bytes enthalten Klartext bei ${i}`);
        }
      }
      const back = await nestRestOpenObject(keys, hash, sealed);
      if (!back || back.length !== plain.length || back.some((b, i) => b !== plain[i])) throw new Error('versiegelt → geöffnet: nicht dieselben Bytes');
      const meta = await nestRestSealMeta(keys, { name: '[Testlauf] Foto.jpg', mime: 'image/jpeg' });
      if (meta.includes('Testlauf') || meta.includes('image/jpeg')) throw new Error('die Meta liegt lesbar');
      if (!(await nestRestOpenMeta(keys, meta))) throw new Error('die eigene Meta öffnet nicht');
      if (await nestRestOpenMeta(await nestRestKeys(await nestRestNewSecret()), meta)) throw new Error('eine fremde Meta öffnete');
    });
    const t = getNestByteTransport();
    const ep = t.getEndpoints()[0];
    if (!ep) return;
    const files = new Map<string, { blob: Blob; mtime: number }>();
    let clock = Date.now();
    const shell: FolderShell = {
      async list() { return [...files].map(([path, x]) => ({ path, size: x.blob.size, mtime: x.mtime })); },
      async read(_root, path) { const x = files.get(path); if (!x) throw new Error('gone'); return x.blob; },
      async write(_root, path, blob) { files.set(path, { blob, mtime: ++clock }); },
      async remove(_root, path) { files.delete(path); },
      async freeSpace() { return 1e9; },
      async pick() { return null; },
    };
    const folder: SyncedFolder = { id: newFolderId(), name: '[Testlauf] Versiegelt', root: 'testmode://memory', mode: 'keep', on: true, nestUrl: ep.url };
    const path = `Testlauf/${folder.id}.bin`;
    try {
      const reached = await ctx.step('round', async () => {
        const settings = await t.fetchNestSettings(ep.url);
        if (!settings || settings.rest !== 1) return false; // not reachable, or a Nest from before — the card says „Nest bitte aktualisieren"
        const bytes = new Uint8Array(1024 * 1024 + 50_000);
        crypto.getRandomValues(bytes.subarray(0, 65_536));
        for (let o = 65_536; o < bytes.length; o += 65_536) bytes.copyWithin(o, 0, Math.min(65_536, bytes.length - o));
        bytes.set(new TextEncoder().encode(`Testlauf ${folder.id} ${clock}`), 0);
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
        files.set(path, { blob: new Blob([bytes]), mtime: ++clock });
        const up = await syncFolderOnce(folder, shell, 'Testlauf');
        if (up.unreachable) return false;
        if (!up.ok || up.uploaded !== 1) throw new Error(`hochladen: ${JSON.stringify(up)}`);
        const listed = await t.folderEntries(ep.url, folder.id);
        if (listed?.map((e) => e.path).join('|') !== path) throw new Error(`Nest listet: ${JSON.stringify(listed)}`);
        const whole = await t.folderDownload(ep.url, hash);
        if (!whole || whole.size !== bytes.length) throw new Error('ganz zurückgeholt: nicht dieselbe Datei');
        const off = 1024 * 1024 - 300;
        const range = await t.loadNestObjectRange(hash, off, 1000, bytes.length);
        if (!range || range.length !== 1000 || range.some((b, i) => b !== bytes[off + i])) throw new Error('Bereich über die Stückgrenze: nicht dieselben Bytes');
        files.delete(path);
        const gone = await syncFolderOnce(folder, shell, 'Testlauf');
        if (!gone.ok || gone.deletedInNest !== 1) throw new Error(`hier gelöscht, im Nest: ${JSON.stringify(gone)}`);
        return true;
      });
      if (reached) {
        await ctx.step('drop', async () => {
          if (!(await t.folderDrop(ep.url, folder.id))) throw new Error('Der Test-Ordner ließ sich im Nest nicht entfernen');
        });
      }
    } finally {
      forgetFolderState(folder.id);
    }
  },
});

/**
 * 5672 (card 10 10.79): the Nest pads every kept mail row and body to a size
 * bucket (1, 4, 16, 64 KiB, then multiples of 64 KiB) so its host learns no
 * exact size; this device must read them as before. In memory only — no Nest.
 * `row`: a row sealed to a mail key with the Nest's padding (spaces after the
 * JSON, the sealed text exactly 1 KiB) opens with this device's own opener to
 * exactly the item. `plan`: the core's fetch plan of a body whose file lies
 * padded asks only the sealed bytes the row names, not the bucket. `open`: the
 * padded body cut at its sealed end opens to the very bytes; read to the end
 * of the file it does not open (so reading only that far is what holds).
 */
/**
 * 5670 (card 10 10.77, 10.75): a guest place on a Nest. `voucher`: this
 * device's voucher for a storage link (5670b) — signed over
 * `<this id>identity_link_storage<place id><hash><ts>`, it holds for that place
 * id and no other (in memory; a key that asks for a touch signs nothing here).
 * `open`: on a Nest entered here and reachable now (1.48 or newer), the owner's
 * door opens a place — the answer opens only with this account's byte key and
 * names a tag, a one-time claim and the place's OWN device id that its key
 * makes. `withdraw`: the invitation, not claimed, is withdrawn at once (gone:
 * a second withdraw finds nothing). No Nest, an older one, or one with no
 * room for a guest now: only `voucher`.
 */
const nestGuestPlace = scenarioOf({
  id: 'connection.nest-guest-place',
  timeoutMs: 60_000,
  async run(ctx) {
    const self = loadIdentity();
    const eudiHash = getEudiHash();
    await ctx.step('voucher', async () => {
      if (!self || !eudiHash) throw new Error('dieses Gerät hat keine Identität oder keinen Konto-Anker');
      if (requiresTouchToSign(self)) return;
      const placeKey = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      const placeId = await deriveDeviceIdFromJwk(await crypto.subtle.exportKey('jwk', placeKey.publicKey));
      const v = await signStorageVoucher(self, placeId, eudiHash);
      if (v.device_id !== self.deviceId) throw new Error(`der Gutschein nennt ${v.device_id} statt dieses Geräts`);
      const said = (id: string) => self.deviceId + 'identity_link_storage' + id + eudiHash + v.timestamp;
      if (!(await verifyAnyIdentitySignature(v.public_key_jwk, v.signature, said(placeId)))) throw new Error('der Gutschein prüft nicht gegen den eigenen Schlüssel');
      if (await verifyAnyIdentitySignature(v.public_key_jwk, v.signature, said(`${placeId}X`))) throw new Error('der Gutschein gilt auch für ein anderes Gerät');
    });
    const secret = getAccountSecret();
    const endpoints = getNestByteTransport().getEndpoints();
    if (!secret || !eudiHash || !endpoints.length) return;
    const mat = await deriveNestByteMaterial(eudiHash, secret);
    const call = (url: string, method: string, body: unknown = null) => (async () => nestFetch(url, {
      method,
      headers: body == null ? {} : { 'Content-Type': 'application/octet-stream' },
      body: body == null ? undefined : await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify(body))) as BodyInit,
      signal: AbortSignal.timeout(15_000),
    }, mat.authToken))();
    let opened: { base: string; id: string } | null = null;
    await ctx.step('open', async () => {
      for (const ep of endpoints) {
        const base = ep.url.replace(/\/+$/, '');
        let res: Response;
        try { res = await call(`${base}/nest/places`, 'POST', { name: 'Testlauf' }); } catch { continue; } // not reachable now
        if (res.status === 404 || res.status === 405) continue; // a Nest before 1.48
        if (res.status === 409) {
          const e = await res.json().catch(() => null) as { error?: string } | null;
          if (e?.error === 'full' || e?.error === 'no_limit' || e?.error === 'no_own_disk') continue; // no room for a guest now
          throw new Error(`das Nest verweigert den Platz: ${e?.error ?? res.status}`);
        }
        if (!res.ok) throw new Error(`das Nest antwortet ${res.status} auf „Platz öffnen" (${base})`);
        const plain = await openPiece(mat.key, new Uint8Array(await res.arrayBuffer()));
        if (!plain) throw new Error('die Antwort öffnet nicht mit dem eigenen Byte-Schlüssel');
        const p = (JSON.parse(new TextDecoder().decode(plain)) as { place?: { id?: string; tag?: string; claim?: string; deviceId?: string; publicKeyJwk?: JsonWebKey; until?: number } }).place;
        if (!p?.id) throw new Error('die Antwort nennt keinen Platz');
        opened = { base, id: p.id };
        if (!/^[A-Za-z0-9_-]{24}$/.test(p.tag ?? '')) throw new Error(`die Marke des Platzes sieht falsch aus: ${p.tag}`);
        if (!/^[A-Za-z0-9_-]{43}$/.test(p.claim ?? '')) throw new Error('das Einmal-Geheimnis sieht falsch aus');
        if (!p.publicKeyJwk || (await deriveDeviceIdFromJwk(p.publicKeyJwk)) !== p.deviceId) throw new Error('die Geräte-ID des Platzes kommt nicht aus seinem Schlüssel');
        if (p.deviceId === ep.deviceId) throw new Error('der Platz trägt die Identität des Nests selbst');
        const left = (p.until ?? 0) - Date.now();
        // 5736: 7 days from Nest 1.58; a Nest not yet updated still answers 24 h.
        const near = (h: number) => Math.abs(left - h * 3600_000) <= 3600_000;
        if (!near(7 * 24) && !near(24)) throw new Error(`die Einladung gilt ${Math.round(left / 60_000)} min statt 7 Tagen`);
        return;
      }
    });
    if (!opened) return;
    const { base, id } = opened;
    await ctx.step('withdraw', async () => {
      const first = await call(`${base}/nest/places/${encodeURIComponent(id)}`, 'DELETE');
      if (first.status !== 200) throw new Error(`Zurückziehen antwortet ${first.status}`);
      const again = await call(`${base}/nest/places/${encodeURIComponent(id)}`, 'DELETE');
      if (again.status !== 404) throw new Error(`der Platz steht nach dem Zurückziehen noch (${again.status})`);
    });
  },
});

/**
 * 5671 (card 10 10.78, 10.22): the account recovery found per place. `state`:
 * on a Nest entered here and reachable now that holds this account's rescue,
 * its state door (account bearer) names the mark. `fetch`: with ONLY that mark
 * as the bearer and no `X-Nest-Place` — as a device that lost everything asks
 * (Nest 1.49 looks across all places) — the sealed vault comes back. `foreign`:
 * a mark no place holds is refused (401). No Nest, none reachable or no rescue
 * held there: only what could run.
 */
const nestPlaceRecovery = scenarioOf({
  id: 'connection.nest-place-recovery',
  timeoutMs: 60_000,
  async run(ctx) {
    const transport = getNestByteTransport();
    const endpoints = transport.getEndpoints();
    let held: { base: string; recoveryId: string } | null = null;
    await ctx.step('state', async () => {
      for (const ep of endpoints) {
        const s = await transport.fetchRecoveryState(ep.url);
        if (!s || !s.hasVault) continue; // not reachable now, or no rescue held there
        if (!s.recoveryId || !/^[A-Za-z0-9_-]{22,86}$/.test(s.recoveryId)) throw new Error(`das Nest nennt eine Rettung ohne gültige Marke (${ep.url})`);
        held = { base: ep.url.replace(/\/+$/, ''), recoveryId: s.recoveryId };
        return;
      }
    });
    if (!held) return;
    const { base, recoveryId } = held;
    const ask = (mark: string) => fetch(`${base}/nest/recovery`, {
      headers: { Authorization: `Bearer ${mark}` },
      signal: AbortSignal.timeout(15_000),
    });
    await ctx.step('fetch', async () => {
      const res = await ask(recoveryId);
      if (res.status !== 200) throw new Error(`das Nest gibt die Rettung zur eigenen Marke nicht heraus (${res.status})`);
      const body = await res.json().catch(() => null) as { sealed?: unknown } | null;
      if (typeof body?.sealed !== 'string' || !/^[A-Za-z0-9+/=]{40,}$/.test(body.sealed)) throw new Error('die Antwort trägt keinen versiegelten Tresor');
    });
    await ctx.step('foreign', async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const mark = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const res = await ask(mark);
      if (res.status !== 401) throw new Error(`eine fremde Marke bekommt ${res.status} statt 401`);
    });
  },
});

/**
 * 5713 (card 2 2.7.22): a further person device is vouched for. `key`: this
 * device's account recovery key stands at the server (`ensureAccountRecoveryKey`
 * sets it when it does not yet). `vault`: the recovery vault this device would
 * deposit carries the key's private half, and its fingerprint counts it (so a
 * vault with the key is deposited anew). `refused`: ONLY with the key standing —
 * a throwaway identity made in memory posts an unvouched `/identity/link` under
 * this device's own anchor and is refused with `person_proof_required`; a
 * refusal writes nothing (no row, no hold). Without the key the account would
 * still be in the transition and the link would go through, so nothing is sent
 * then and the step fails. Nothing is stored.
 */
const personVoucher = scenarioOf({
  id: 'connection.person-voucher',
  timeoutMs: 60_000,
  async run(ctx) {
    const self = loadIdentity();
    const eudiHash = getEudiHash();
    let keyStands = false;
    await ctx.step('key', async () => {
      if (!self || !eudiHash) throw new Error('dieses Gerät hat keine Identität oder keinen Konto-Anker');
      keyStands = await ensureAccountRecoveryKey();
      if (!keyStands) throw new Error('der Konto-Rettungsschlüssel steht nicht beim Server');
    });
    await ctx.step('vault', async () => {
      const vault = buildRecoveryVault();
      if (!vault) return; // no account secret here: this device deposits no vault
      const jwk = vault.account_recovery_jwk;
      if (!jwk?.d || jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Error('der Tresor trägt keinen Konto-Rettungsschlüssel');
      const without: RecoveryVault = { ...vault };
      delete without.account_recovery_jwk;
      if ((await recoveryVaultFingerprint(vault)) === (await recoveryVaultFingerprint(without))) throw new Error('der Fingerabdruck des Tresors zählt den Schlüssel nicht');
    });
    await ctx.step('refused', async () => {
      if (!keyStands || !eudiHash) throw new Error('ohne gemeldeten Schlüssel wird nichts gesendet (der Link ginge im Übergang durch)');
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
      const timestamp = new Date().toISOString();
      const signature = await signData({ keyType: 'jwk', privateKeyJwk }, deviceId + 'identity_link' + eudiHash + timestamp);
      const res = await fetch(apiUrl('/identity/link'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eudi_hash: eudiHash, device_id: deviceId, public_key_jwk: publicKeyJwk, signature, timestamp, key_material: 'software' }),
        signal: ctx.signal,
      });
      const body = await res.json().catch(() => null) as { error?: string } | null;
      if (res.status !== 403 || body?.error !== 'person_proof_required') {
        throw new Error(`ein Gerät ohne Nachweis bekam ${res.status} ${body?.error ?? ''} statt 403 person_proof_required (Kennung ${deviceId})`);
      }
    });
  },
});

/**
 * 5673 (card 10 10.80, 10.75): a child's place on a Nest. On a Nest entered
 * here and reachable now, the owner's door opens a place marked `child`
 * (`open`); the owner's guest list then shows it as a child's place with its
 * share ONLY — no used figure, nothing counted (`list`); the invitation is
 * withdrawn at once (`withdraw`). No Nest, an older one (before 1.48), or
 * one with no room for a guest now: nothing to check.
 */
const nestChildPlace = scenarioOf({
  id: 'connection.nest-child-place',
  timeoutMs: 60_000,
  async run(ctx) {
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const endpoints = getNestByteTransport().getEndpoints();
    if (!secret || !eudiHash || !endpoints.length) return;
    const mat = await deriveNestByteMaterial(eudiHash, secret);
    const call = (url: string, method: string, body: unknown = null) => (async () => nestFetch(url, {
      method,
      headers: body == null ? {} : { 'Content-Type': 'application/octet-stream' },
      body: body == null ? undefined : await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify(body))) as BodyInit,
      signal: AbortSignal.timeout(15_000),
    }, mat.authToken))();
    let opened: { base: string; id: string } | null = null;
    await ctx.step('open', async () => {
      for (const ep of endpoints) {
        const base = ep.url.replace(/\/+$/, '');
        let res: Response;
        try { res = await call(`${base}/nest/places`, 'POST', { name: 'Testlauf Kind', child: true }); } catch { continue; } // not reachable now
        if (res.status === 404 || res.status === 405) continue; // a Nest before 1.48
        if (res.status === 409) {
          const e = await res.json().catch(() => null) as { error?: string } | null;
          if (e?.error === 'full' || e?.error === 'no_limit' || e?.error === 'no_own_disk') continue; // no room for a guest now
          throw new Error(`das Nest verweigert den Kinder-Platz: ${e?.error ?? res.status}`);
        }
        if (!res.ok) throw new Error(`das Nest antwortet ${res.status} auf „Kinder-Platz öffnen" (${base})`);
        const plain = await openPiece(mat.key, new Uint8Array(await res.arrayBuffer()));
        if (!plain) throw new Error('die Antwort öffnet nicht mit dem eigenen Byte-Schlüssel');
        const p = (JSON.parse(new TextDecoder().decode(plain)) as { place?: { id?: string } }).place;
        if (!p?.id) throw new Error('die Antwort nennt keinen Platz');
        opened = { base, id: p.id };
        return;
      }
    });
    if (!opened) return;
    const { base, id } = opened;
    try {
      await ctx.step('list', async () => {
        const res = await call(`${base}/nest/guests`, 'GET');
        if (!res.ok) throw new Error(`die Gästeliste antwortet ${res.status}`);
        const view = await res.json() as { guests?: { id?: string; child?: boolean; space?: Record<string, unknown> }[] };
        const row = view.guests?.find((g) => g.id === id);
        if (!row) throw new Error('der Kinder-Platz steht nicht in der Gästeliste');
        if (row.child !== true) throw new Error('die Gästeliste führt den Platz nicht als Kinder-Platz');
        const keys = Object.keys(row.space ?? {});
        if (keys.length !== 1 || keys[0] !== 'share' || typeof row.space?.share !== 'number') {
          throw new Error(`die Gästeliste zeigt beim Kinder-Platz mehr als den Anteil: ${keys.join(', ')}`);
        }
      });
    } finally {
      await ctx.step('withdraw', async () => {
        const first = await call(`${base}/nest/places/${encodeURIComponent(id)}`, 'DELETE');
        if (first.status !== 200) throw new Error(`Zurückziehen antwortet ${first.status}`);
      });
    }
  },
});

/**
 * 5737 (card 10 10.77): a Nest invitation over the pair line. `offer`: this
 * device's own Nest opens a place for the partner (`inviteToNest`, as the
 * owner's form will) — the offer has the carrier's shape and the claim's 7
 * days. The partner's half declines every open invitation from a partner
 * device (partner-half.ts). `declined`: the decline came back and this
 * account withdrew the place — the owner's note is gone. `gone`: the Nest's
 * guest list no longer has the place. `cleared`: the invitation's receipt
 * came, nothing waits for the partner any more. `listed` (5354, 10.83): the
 * „Gäste" card's row „Eingeladen · wartet auf Antwort", its seat, the partner
 * out of „Wen lädst du ein?", „Höchstens" to the Nest and back. No own Nest reachable, or
 * none with room for a guest now: only `partner` and `offer`. A red leaves no
 * open place behind (withdrawn at the end).
 */
const nestInvite = scenarioOf({
  id: 'connection.nest-invite',
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    let offered: { nest: string; placeId: string } | null = null;
    await ctx.step('offer', async () => {
      const r = await inviteToNest({
        contactDeviceId: p.deviceId, name: 'Testlauf', child: false, share: null,
        ownerName: ownShareableName(), ownerDeviceId: identity.deviceId,
      });
      if (!r.ok) {
        if (r.reason === 'no_nest' || r.reason === 'full' || r.reason === 'over_limit' || r.reason === 'no_limit' || r.reason === 'no_own_disk') return;
        throw new Error(`das eigene Nest öffnet keinen Platz: ${r.reason}`);
      }
      offered = { nest: r.invite.nest, placeId: r.invite.placeId };
      const left = r.invite.until - Date.now();
      if (left < 6 * 86_400_000 || left > 7 * 86_400_000 + 3_600_000) throw new Error(`die Einladung gilt ${Math.round(left / 3_600_000)} h statt 7 Tage`);
    });
    if (!offered) return;
    const { nest, placeId } = offered as { nest: string; placeId: string };
    // 5354a/g (10.83, 10.76): what the Nest page's „Gäste" card shows of the offer,
    // with the card's own rules — the row, the seat it takes, the partner no
    // longer offered in „Wen lädst du ein?"; „Höchstens so viele Gäste" goes
    // to the Nest and back unchanged (the test Nest keeps its number).
    await ctx.step('listed', async () => {
      const { guestCandidates, guestLine, guestSeats } = await import('@/app/components/cloud/nest-state');
      const view = await getNestByteTransport().fetchNestGuests(nest);
      if (!view) throw new Error('die Gästeliste des eigenen Nests antwortet nicht');
      const row = view.guests.find((g) => g.id === placeId);
      if (!row) throw new Error('der neue Platz fehlt in der Gästeliste');
      const line = guestLine(row, i18n.t.bind(i18n), (b) => `${b}`);
      if (line !== i18n.t('cloud.nestPage.guestInvited')) throw new Error(`die Zeile des Platzes heißt „${line}" statt „Eingeladen · wartet auf Antwort"`);
      if (guestSeats(view) < 1) throw new Error('die Einladung belegt keinen Platz');
      const offeredIds = sentNestInvites().filter((x) => x.nest === nest).map((x) => x.contactDeviceId);
      const left = guestCandidates([{ deviceId: p.deviceId, name: '', child: false }], view, offeredIds, (a, b) => a === b);
      if (left.length) throw new Error('der eingeladene Kontakt stünde in „Wen lädst du ein?" noch einmal');
      const back = await getNestByteTransport().pushNestGuestsMax(nest, view.guestsMax);
      if (!back || back.guestsMax !== view.guestsMax) throw new Error('„Höchstens so viele Gäste" kommt nicht beim Nest an');
    });
    const id = nestInviteId(nest, placeId);
    const room = deriveRoomId(identity.deviceId, p.deviceId);
    const waiting = () => loadNestInvitePending(room).some((x) => x.placeId === placeId);
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const call = async (url: string, method: string) => {
      if (!secret || !eudiHash) throw new Error('dieses Gerät hat kein Konto-Geheimnis');
      const mat = await deriveNestByteMaterial(eudiHash, secret);
      return nestFetch(url, { method, signal: AbortSignal.timeout(15_000) }, mat.authToken);
    };
    const base = nest.replace(/\/+$/, '');
    try {
      await ctx.step('declined', async () => {
        try {
          await waitFor(() => !sentNestInvites().some((s) => s.id === id), [NEST_INVITES_SENT_EVENT], 180_000, ctx.signal,
            `${p.role} hat die Nest-Einladung nicht abgelehnt`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          const failed = err instanceof Error ? err.message : String(err);
          throw new Error(`${failed} — ${waiting() ? 'die Einladung liegt noch im Ausgang (nicht zugestellt)' : 'die Einladung wurde zugestellt, die Absage kam nicht zurück'}`);
        }
      });
      await ctx.step('gone', async () => {
        const res = await call(`${base}/nest/guests`, 'GET');
        if (!res.ok) throw new Error(`die Gästeliste des Nests antwortet ${res.status}`);
        const view = await res.json() as { guests?: { id?: string; state?: string }[] };
        const row = view.guests?.find((g) => g.id === placeId);
        if (row) throw new Error(`der Platz steht nach der Absage noch im Nest (${row.state ?? '?'})`);
      });
      await ctx.step('cleared', () =>
        waitFor(() => !waiting(), [CIRCLE_PENDING_CHANGED], 60_000, ctx.signal, 'die Einladung wartet noch im Ausgang auf ihre Quittung'));
    } finally {
      // Never an open test place left behind: withdraw it (a gone one answers 404).
      if (sentNestInvites().some((s) => s.id === id)) {
        await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE').catch(() => null);
      }
    }
  },
});

/**
 * 5739 (card 10 10.82, ceo 5739d way A): a Nest invitation the partner
 * ACCEPTS, as „Annehmen" does. Removing an active place never wipes it at
 * once — it leaves for 30 days and still counts against the five places of a
 * Nest process (10.81) — so this runs at most once per 30 days per test Nest:
 * `room` reads every own Nest's guest list and skips the rest while a marked
 * test place still leaves there (green, says until when); a marked place left
 * by a red run is cleared first (invited → withdrawn, active → removal
 * started, then skipped). `offer`: a place named and sent with the owner name
 * {@link NEST_ACCEPT_MARK} — the only offer the partner half accepts.
 * `active`: the partner claimed it, the Nest lists it `active`. `removed`: the
 * owner removes it, it leaves (`leavingUntil` about 30 days on). `kept` (10.81):
 * removing it again keeps the first end, it stays listed `active`. No own Nest,
 * or none with room: only `partner`. A red leaves no open place behind.
 */
const nestInviteAccept = scenarioOf({
  id: 'connection.nest-invite-accept',
  timeoutMs: 300_000,
  async run(ctx) {
    await whenCards();
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const call = async (url: string, method: string) => {
      if (!secret || !eudiHash) throw new Error('dieses Gerät hat kein Konto-Geheimnis');
      const mat = await deriveNestByteMaterial(eudiHash, secret);
      return nestFetch(url, { method, signal: AbortSignal.timeout(15_000) }, mat.authToken);
    };
    type Row = { id?: string; name?: string; state?: string; leavingUntil?: number | null };
    const guestsOf = async (base: string): Promise<Row[]> => {
      const res = await call(`${base}/nest/guests`, 'GET');
      if (!res.ok) throw new Error(`die Gästeliste des Nests antwortet ${res.status}`);
      return ((await res.json()) as { guests?: Row[] }).guests ?? [];
    };
    const rest = ['offer', 'active', 'removed', 'kept'];
    const skip = (why: string) => { for (const s of rest) ctx.skip(s, why); };
    const own = getNestByteTransport().getEndpoints().filter((ep) => !ep.guest).map((ep) => ep.url.replace(/\/+$/, ''));
    let go = false;
    await ctx.step('room', async () => {
      let leaving: number | null = null;
      let reached = 0;
      for (const base of own) {
        let rows: Row[];
        try { rows = await guestsOf(base); } catch { continue; }
        reached++;
        for (const r of rows.filter((x) => x.name === NEST_ACCEPT_MARK && x.id)) {
          if (r.leavingUntil != null) { leaving = Math.max(leaving ?? 0, Number(r.leavingUntil)); continue; }
          // Left by a red run: withdrawn (invited) or its removal started (active) — then it leaves.
          const res = await call(`${base}/nest/places/${encodeURIComponent(r.id as string)}`, 'DELETE');
          if (r.state === 'active' && res.ok) leaving = Math.max(leaving ?? 0, Date.now() + 30 * 86_400_000);
        }
      }
      if (!reached) { skip('kein eigenes Nest erreichbar'); return; }
      if (leaving != null) { skip(`ein Test-Platz geht dort noch bis ${new Date(leaving).toISOString().slice(0, 10)} — einmal in 30 Tagen`); return; }
      go = true;
    });
    if (!go) return;
    let offered: { base: string; placeId: string } | null = null;
    await ctx.step('offer', async () => {
      const r = await inviteToNest({
        contactDeviceId: p.deviceId, name: NEST_ACCEPT_MARK, child: false, share: null,
        ownerName: wireName(NEST_ACCEPT_MARK), ownerDeviceId: identity.deviceId,
      });
      if (!r.ok) {
        if (r.reason === 'no_nest' || r.reason === 'full' || r.reason === 'over_limit' || r.reason === 'no_limit' || r.reason === 'no_own_disk') {
          for (const s of ['active', 'removed', 'kept']) ctx.skip(s, `kein Platz im eigenen Nest: ${r.reason}`);
          return;
        }
        throw new Error(`das eigene Nest öffnet keinen Platz: ${r.reason}`);
      }
      if (!(typeof r.invite.share === 'number' && r.invite.share > 0)) throw new Error('die Einladung trägt keinen Platz (Größe) für den Gast');
      offered = { base: r.invite.nest.replace(/\/+$/, ''), placeId: r.invite.placeId };
    });
    if (!offered) return;
    const { base, placeId } = offered as { base: string; placeId: string };
    let removed = false;
    try {
      await ctx.step('active', async () => {
        const end = Date.now() + 180_000;
        let last = '?';
        while (Date.now() < end) {
          if (ctx.signal.aborted) throw new Error('abgebrochen');
          const row = (await guestsOf(base).catch(() => [] as Row[])).find((g) => g.id === placeId);
          last = row?.state ?? 'nicht in der Liste';
          if (row?.state === 'active') return;
          await new Promise((r) => setTimeout(r, 3000));
        }
        throw new Error(`${p.role} hat die Nest-Einladung nicht angenommen (Platz: ${last}, 180 s gewartet)`);
      });
      await ctx.step('removed', async () => {
        const res = await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE');
        if (!res.ok) throw new Error(`das Nest nimmt den Platz nicht heraus: ${res.status}`);
        removed = true;
        const row = (await guestsOf(base)).find((g) => g.id === placeId);
        const left = row?.leavingUntil == null ? null : Number(row.leavingUntil) - Date.now();
        if (left == null || left < 29 * 86_400_000 || left > 31 * 86_400_000) throw new Error(`der Platz geht nicht für 30 Tage (${row ? String(row.leavingUntil) : 'nicht in der Liste'})`);
      });
      // 10.81: removing again keeps the first end (no new 30 days); the place stays listed until wiped.
      await ctx.step('kept', async () => {
        const first = (await guestsOf(base)).find((g) => g.id === placeId)?.leavingUntil ?? null;
        const res = await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE');
        if (!res.ok) throw new Error(`das Nest nimmt den Platz beim zweiten Mal nicht an: ${res.status}`);
        const row = (await guestsOf(base)).find((g) => g.id === placeId);
        if (!row) throw new Error('der gehende Platz fehlt in der Gästeliste, bevor er gelöscht ist');
        if (row.state !== 'active') throw new Error(`der gehende Platz steht als „${String(row.state)}" statt „active" in der Liste`);
        if (first == null || row.leavingUntil !== first) throw new Error(`das zweite Entfernen verschiebt das Ende (${String(first)} → ${String(row.leavingUntil)})`);
      });
    } finally {
      // Never an open test place left behind: withdrawn (invited) or its removal started (active).
      if (!removed) await call(`${base}/nest/places/${encodeURIComponent(placeId)}`, 'DELETE').catch(() => null);
    }
  },
});

const nestMailPadded = scenarioOf({
  id: 'connection.nest-mail-padded',
  timeoutMs: 60_000,
  async run(ctx) {
    await whenCards();
    const SEAL_ID = 'aregoland/nest-mail-rest/v1';
    const OVERHEAD = 4 + 65 + 12 + 16; // PWv1: magic, ephemeral key, IV, tag
    const bucket = (n: number) => { for (const b of [1024, 4096, 16 * 1024, 64 * 1024]) if (n <= b) return b; return Math.ceil(n / (64 * 1024)) * 64 * 1024; };
    const hex = async (b: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (x) => x.toString(16).padStart(2, '0')).join('');
    await ctx.step('row', async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
      const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
      const pub: JsonWebKey = { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y };
      const item = { id: `testlauf-${Math.random().toString(36).slice(2, 10)}`, from: 'testlauf', inner: 'Grüße aus dem Testlauf' };
      const json = JSON.stringify(item);
      const plain = new TextEncoder().encode(json).length;
      const chars = bucket(4 * Math.ceil((plain + OVERHEAD) / 3));
      const padded = new TextEncoder().encode(json + ' '.repeat((chars / 4) * 3 - OVERHEAD - plain));
      const sealed = new Uint8Array(await (await encryptForRecipient(SEAL_ID, pub, padded.buffer as ArrayBuffer)).arrayBuffer());
      const b64 = btoa(Array.from(sealed, (c) => String.fromCharCode(c)).join(''));
      if (b64.length !== 1024) throw new Error(`die Zeile ist ${b64.length} Zeichen lang statt 1024`);
      const opened = JSON.parse(new TextDecoder().decode(await decryptFromSender(priv, SEAL_ID, new Blob([sealed]))));
      if (JSON.stringify(opened) !== json) throw new Error('die aufgefüllte Zeile öffnet nicht genau zum Eintrag');
    });
    const body = crypto.getRandomValues(new Uint8Array(3000));
    const keyRaw = crypto.getRandomValues(new Uint8Array(32));
    const objKey = await crypto.subtle.importKey('raw', keyRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const sealedBody = await nestRestSealPiece(objKey, 0, true, body);
    const onDisk = new Uint8Array(bucket(sealedBody.length));
    onDisk.set(sealedBody, 0);
    onDisk.set(crypto.getRandomValues(new Uint8Array(onDisk.length - sealedBody.length)), sealedBody.length);
    const named = { size: body.length, sha: await hex(body), rest: { key: btoa(Array.from(keyRaw, (c) => String.fromCharCode(c)).join('')), size: sealedBody.length } };
    await ctx.step('plan', async () => {
      if (onDisk.length !== 4096) throw new Error(`der Anhang liegt ${onDisk.length} Bytes groß statt 4096`);
      const text = queryCard<string | null>(CoreCard.Cloud, { nestMailTake: { q: 'bodyPlan', body: JSON.stringify(named) } });
      if (text === null) throw new Error('der Kern plant den Anhang nicht');
      const plan = JSON.parse(text) as { total: number; rest: boolean; windows: { from: number; len: number }[] };
      const asked = plan.windows.reduce((a, w) => Math.max(a, w.from + w.len), 0);
      if (!plan.rest || plan.total !== sealedBody.length || asked !== sealedBody.length) {
        throw new Error(`der Plan fragt ${asked} Bytes (gesamt ${plan.total}) statt der ${sealedBody.length} versiegelten`);
      }
    });
    await ctx.step('open', async () => {
      const cut = await nestRestOpenBlob(keyRaw, new Blob([onDisk.slice(0, sealedBody.length)]), named);
      if (!cut) throw new Error('der Anhang öffnet bis zum versiegelten Ende nicht');
      const got = new Uint8Array(await cut.arrayBuffer());
      if (got.length !== body.length || got.some((b, i) => b !== body[i])) throw new Error('der Anhang öffnet nicht zu genau den Bytes');
      if (await nestRestOpenBlob(keyRaw, new Blob([onDisk]), named)) throw new Error('die ganze Datei samt Füllung öffnete auch — die Probe sagt nichts');
    });
  },
});

/**
 * 3526 (card 3.6): the weather's GPS entry is named by the phone's own place
 * lookup. Asks it for a fixed point (Berlin's centre on the forecast grid — no
 * position of this device, no location permission needed) and wants a name
 * back. Only the Android app has the lookup; elsewhere nothing to check. A
 * shell from before 3526 lacks the command: green, it keeps „Mein Standort".
 */
const gpsPlaceName = scenarioOf({
  id: 'location.gps-place-name',
  timeoutMs: 20_000,
  async run(ctx) {
    if (getShellInfo()?.platform !== 'android') return;
    let answer: { name?: string } | null;
    try {
      answer = await ctx.step('lookup', () => nativeReverseGeocode(52.52, 13.4, 'de'));
    } catch (err) {
      if (isMissingNativeCommand(err)) return;
      throw err;
    }
    await ctx.step('name', async () => {
      if (!answer?.name?.trim()) throw new Error('Die Ortssuche des Handys fand keinen Namen (kein Netz oder keine Ortssuche auf dem Gerät)');
    });
  },
});

/** Polls `test` every 2 s until it holds or `timeoutMs` passed; the last answer. */
async function pollFor(test: () => Promise<boolean>, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await test()) return true;
    if (Date.now() >= end || signal.aborted) return false;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** Does a stored file carry the handover's plaintext (the index's format name, a segment line)? */
function looksPlain(bytes: Uint8Array): boolean {
  const text = new TextDecoder('latin1').decode(bytes);
  return text.includes(`"${HANDOVER_FORMAT}"`) || text.includes('{"k":');
}

const NATIVE_HANDOVER_TIMEOUT_MS = 120_000;
/** Part bytes the run opens and checks; the rest only has to be there (3707). */
const HANDOVER_CHECK_PART_BYTES = 8 * 1024 * 1024;

/**
 * 3501 (cards 0.12, 0.13, 0.91, 0.132): the mirrors and the handover file in
 * the app's own store. The start brought nothing back with an error (0.12,
 * 0.13); the localStorage mirror holds files (0.12); the shell answers
 * `mirror_seal` as the contract says (0.91) — sealed bytes that do not carry
 * the probe and open back to it, or „no key store" (the test world on the
 * Kotlin shell, the Linux app); with no key store neither the IndexedDB
 * mirror nor the handover keeps a file (0.13, 0.132); with one, the handover
 * index is there, no file of it is plaintext, and it opens with every count
 * and digest holding — of the media parts the smallest 8 MB opened, the rest
 * only there (3707: reading all of them took longer than the run on an
 * emulator full of media). Browser: nothing to check.
 */
const nativeHandover = scenarioOf({
  id: 'connection.native-handover',
  timeoutMs: NATIVE_HANDOVER_TIMEOUT_MS,
  async run(ctx) {
    if (!isTauri() || !isAppStorageAvailable()) return;
    const started = Date.now();
    await ctx.step('boot', async () => {
      if (window.__aregolandRestoreFailed) throw new Error('Rückholung des Browser-Speichers beim Start fehlgeschlagen');
      if (window.__aregolandIdbRestoreFailed) throw new Error('Rückholung der Schlüssel-Datenbanken beim Start fehlgeschlagen');
    });
    await ctx.step('mirror', async () => {
      if (localStorage.length === 0) return;
      const ok = await pollFor(async () => (await appStorageList(MIRROR_PREFIX)).length > 0, 20_000, ctx.signal);
      if (!ok) throw new Error(`kein Spiegel unter ${MIRROR_PREFIX}/, obwohl der Browser-Speicher ${localStorage.length} Einträge hat`);
    });
    const sealed = await ctx.step('seal', async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      const probe = `Übergabeprobe ${Date.now()}`;
      const plain = new TextEncoder().encode(probe);
      let r: { dataB64?: string } | undefined;
      try {
        r = await invoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_seal`, { dataB64: btoa(String.fromCharCode(...plain)) });
      } catch (err) {
        if (isMirrorSealUnavailable(err)) return false;
        throw new Error(`mirror_seal: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (typeof r?.dataB64 !== 'string' || !r.dataB64) throw new Error('mirror_seal gab nichts zurück');
      if (atob(r.dataB64).includes('bergabeprobe')) throw new Error('die versiegelten Bytes tragen den Klartext');
      const back = await invoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_open`, { dataB64: r.dataB64 });
      const got = typeof back?.dataB64 === 'string' ? new TextDecoder().decode(Uint8Array.from(atob(back.dataB64), (c) => c.charCodeAt(0))) : null;
      if (got !== probe) throw new Error(`mirror_open gab ${JSON.stringify(got)} statt der Probe`);
      return true;
    });
    await ctx.step('files', async () => {
      if (!sealed) {
        // No key store: no file of either may lie here (3406); the handover sweeps one from before at its first pass.
        const gone = await pollFor(async () =>
          (await appStorageList(HANDOVER_PREFIX)).length === 0 && (await appStorageList(IDB_MIRROR_PREFIX)).length === 0, 45_000, ctx.signal);
        if (!gone) {
          const left = [...await appStorageList(HANDOVER_PREFIX), ...await appStorageList(IDB_MIRROR_PREFIX)];
          throw new Error(`ohne Schlüsselspeicher liegen trotzdem ${left.length} Dateien: ${left.slice(0, 5).join(', ')}`);
        }
        return;
      }
      // The full pass runs 30 s after start.
      const there = await pollFor(async () => (await appStorageGet(HANDOVER_INDEX_FILE)) !== null, 45_000, ctx.signal);
      if (!there) throw new Error(`kein ${HANDOVER_INDEX_FILE}, obwohl die Hülle versiegeln kann`);
      const files = (await appStorageList(HANDOVER_PREFIX)).filter((f) => f === HANDOVER_INDEX_FILE || f.startsWith(`${HANDOVER_PREFIX}/s/`));
      for (const f of files) {
        const bytes = await appStorageGet(f);
        if (bytes && looksPlain(bytes)) throw new Error(`${f} liegt im Klartext`);
      }
    });
    if (!sealed) return;
    await ctx.step('open', async () => {
      // 3707: each half within what is left of the run, so a slow one names itself instead of the runner's timeout.
      const left = () => started + NATIVE_HANDOVER_TIMEOUT_MS - 5_000 - Date.now();
      const flushed = await Promise.race([
        flushHandover().then(() => true),
        new Promise<false>((r) => setTimeout(() => r(false), Math.max(0, left() / 2))),
      ]);
      if (!flushed) throw new Error(`der laufende Durchgang der Übergabe ist nach ${Math.round((Date.now() - started) / 1000)} s Lauf nicht fertig`);
      // A pass running beside the read may sweep a segment it read the index for: once more after it.
      let content: Awaited<ReturnType<typeof checkHandover>> = null;
      for (let attempt = 0; ; attempt++) {
        const check = flushHandover().then(() => checkHandover(HANDOVER_CHECK_PART_BYTES)).then((c) => ({ c }), (err: unknown) => ({ err }));
        const r = await Promise.race([check, new Promise<null>((res) => setTimeout(() => res(null), Math.max(0, left())))]);
        if (r === null) throw new Error(`das Öffnen der Übergabe ist nach ${Math.round((Date.now() - started) / 1000)} s Lauf nicht fertig`);
        if ('c' in r) {
          content = r.c;
          break;
        }
        if (attempt >= 2) throw new Error(`die Übergabe öffnet nicht: ${r.err instanceof Error ? r.err.message : String(r.err)}`);
      }
      if (!content) throw new Error('die Übergabe ist verschwunden');
      if (content.databases === 0) throw new Error('die Übergabe nennt keine Datenbank');
      if (localStorage.length > 0 && content.localStore === 0) throw new Error('die Übergabe hat den Browser-Speicher nicht');
    });
  },
});

/**
 * 2952mh (0.130): the test world's own Keystore namespace works — on a shell
 * that scopes the Keystore per world (Kotlin shell), the page takes it, and a
 * probe key is made, signs, verifies and is deleted again. A shell without
 * the namespace (browser, desktop, Tauri-Android) has nothing to check here.
 */
const hardwareKey = scenarioOf({
  id: 'connection.hardware-key',
  timeoutMs: 30_000,
  async run(ctx) {
    if (getShellInfo()?.keystoreWorldScoped !== true) return;
    await ctx.step('offered', async () => {
      if (!hasNativeHardwareKeyApi()) throw new Error('die Hülle hat einen eigenen Keystore-Bereich, die Seite nimmt ihn aber nicht');
    });
    const alias = `aregoland-testlauf-probe-${Date.now()}`;
    const made = await ctx.step('make', () => nativeGenerateHardwareKey(alias, crypto.getRandomValues(new Uint8Array(16))));
    try {
      await ctx.step('sign', async () => {
        const data = `testlauf ${alias}`;
        const sig = await nativeSignWithHardwareKey(alias, new TextEncoder().encode(data));
        if (!(await verifyAnyIdentitySignature(made.publicKeyJwk, sig, data))) throw new Error('die Unterschrift passt nicht zum Schlüssel');
      });
    } finally {
      nativeDeleteHardwareKey(alias);
    }
  },
});

/**
 * 3712 (cards 4.36, 4.49, 2.5, 10.27, 6.100): an Android Keystore identity is
 * no touch account — it signs in the background without a prompt, so the
 * contact outbox resends, the device roster, a child's notice, the account key
 * certificate (house on all own devices, Nest hand-over) all carry their
 * signature. Run while the app is in front, so the phone is unlocked. Any
 * other key has nothing to check here.
 */
const silentKeystore = scenarioOf({
  id: 'connection.silent-keystore',
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    if (!identity || identity.keyType !== 'android-keystore') return;
    await ctx.step('no-touch', async () => {
      if (requiresTouchToSign(identity)) throw new Error('der Keystore zählt als Fingerabdruck-Konto — Hintergrund-Unterschriften fallen aus');
    });
    await ctx.step('sign', async () => {
      const data = `testlauf keystore ${Date.now()}`;
      const sig = await signData(getSigningKey(identity), data);
      if (!(await verifyAnyIdentitySignature(identity.publicKeyJwk, sig, data))) throw new Error('die Unterschrift passt nicht zum Schlüssel');
    });
    await ctx.step('roster', async () => {
      const msg = await buildMyDeviceRosterMessage();
      // A single device shares no list — nothing to sign.
      if (msg && !msg.signature && !('accountSignature' in msg && msg.accountSignature)) {
        throw new Error('die Geräteliste geht ohne Unterschrift hinaus');
      }
    });
    await ctx.step('child-notice', async () => {
      const payload = { t: 'child_cloud_service_added', child_id: identity.deviceId, relay_id: `testlauf-${Date.now()}` };
      const signed = await signChildNotice(identity, payload);
      if (await checkChildNotice(identity.deviceId, signed, identity.publicKeyJwk) !== 'signed') {
        throw new Error('ein Kind-Hinweis bliebe ohne gültige Unterschrift');
      }
    });
    await ctx.step('cert', async () => {
      if (!getAccountPublicKeyJwk()) return;
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('der Konto-Schlüssel wird im Hintergrund nicht beglaubigt');
      if (deviceCertHintCase() !== 'none') throw new Error(`der Hinweis „Gerät bestätigen" steht noch (${deviceCertHintCase()})`);
    });
  },
});

/**
 * 3724 (card 13.9): the browser extension's way through the server, played by
 * this device — a test device runs no extension. A fresh key as the extension
 * makes it (`deriveDeviceIdFromJwk`), registered by this device as „Gerät
 * verbinden" does (`/identity/link-vault`); then the extension's own signed
 * question for its peers (`/identity/vault-peers`, `engine.ts`) must name this
 * device; removed again, the same question must say `not_a_vault_device` —
 * the only answer the extension takes as „removed". A level-0 account holds
 * no extension: nothing to check there.
 *
 * 3798: each call is answered in a tenth of a second; one that hangs names
 * itself after {@link VAULT_CALL_WAIT_MS} instead of running into the
 * scenario's bare time limit, with what plain HTTP reached meanwhile (4203).
 */
const VAULT_CALL_WAIT_MS = 20_000;

function vaultCallWithin<T>(what: string, call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    call,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void httpProbe(VIRTUAL_SERVER, 3_000).then((probe) => reject(new Error(`${what} blieb ohne Antwort (${VAULT_CALL_WAIT_MS / 1000} s gewartet); ${probe}`)));
      }, VAULT_CALL_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

const vaultExtension = scenarioOf({
  id: 'connection.vault-extension',
  timeoutMs: 60_000,
  async run(ctx) {
    if (isAccountUnverified()) return;
    const { identity } = getTestBridge();
    const ext = await ctx.step('key', async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const publicKeyJwk: JsonWebKey = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
    });
    // 3873: a short network gap („Load failed" on the Mac, 247 ms after a
    // green link) is no finding about the extension — the question is a read
    // and is asked again after a pause, signed afresh, as /code and the
    // live-root reads do (3632, 3834). An HTTP answer of any status counts at once.
    const askPeers = async (): Promise<{ status: number; peers: string[] | null; error: unknown }> => {
      const res = await askUntilAnswered(async () => {
        const timestamp = String(Date.now());
        const signature = await signData({ privateKeyJwk: ext.privateKeyJwk }, ext.deviceId + 'vault_peers' + timestamp);
        return fetch(apiUrl('/identity/vault-peers'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device_id: ext.deviceId, public_key_jwk: ext.publicKeyJwk, timestamp, signature }),
          signal: ctx.signal,
        }).catch((e: unknown) => {
          if (ctx.signal.aborted || !(e instanceof TypeError)) throw e;
          return null;
        });
      }, [1500, 4000]);
      if (!res) throw new Error('/identity/vault-peers: no answer (network)');
      const body = (await res.json().catch(() => null)) as { peers?: unknown; error?: unknown } | null;
      return { status: res.status, peers: Array.isArray(body?.peers) ? body.peers.filter((p): p is string => typeof p === 'string') : null, error: body?.error };
    };
    let linked = false;
    try {
      await ctx.step('link', async () => {
        // Set before the call: one that ran past the wait may still land, and the
        // test extension must not stay in the account's list.
        linked = true;
        await vaultCallWithin('„Gerät verbinden" (link-vault)', linkVaultDevice({ deviceId: ext.deviceId, publicKeyJwk: ext.publicKeyJwk, deviceName: 'Testlauf-Erweiterung' }));
      });
      await ctx.step('peers', async () => {
        const r = await vaultCallWithin('die Frage der Erweiterung (vault-peers)', askPeers());
        if (r.status !== 200 || !r.peers) throw new Error(`HTTP ${r.status}${r.error ? ` ${String(r.error)}` : ''}`);
        if (!r.peers.includes(identity.deviceId)) throw new Error(`dieses Gerät fehlt unter den ${r.peers.length} Geräten der Erweiterung`);
      });
      await ctx.step('unlink', async () => {
        await vaultCallWithin('das Entfernen (unlink-vault)', unlinkVaultDevice(ext.deviceId));
        linked = false;
      });
      await ctx.step('removed', async () => {
        const r = await vaultCallWithin('die Frage der Erweiterung (vault-peers)', askPeers());
        if (r.status !== 404 || r.error !== 'not_a_vault_device') {
          throw new Error(`die Erweiterung erfährt nicht, dass sie entfernt ist (HTTP ${r.status}${r.error ? ` ${String(r.error)}` : ''})`);
        }
      });
    } finally {
      // 4203: the clean-up goes out without holding the verdict — awaited, a
      // removal hanging on a dead line held a red step's own sentence back
      // until the scenario's bare time limit („timed out after 60000 ms").
      if (linked) void unlinkVaultDevice(ext.deviceId).catch(() => {});
    }
  },
});

/**
 * 2952ni (the 2952mc checks): a guardian's setting, a sealed join name and a
 * foreign owner's cloud file, each sealed to this device as its sender does and
 * opened with the app's opener — on a hardware or passkey device through the
 * seal key (seal-key-open.ts). A red step names the envelope that stayed shut.
 */
const sealKeyOpen = scenarioOf({
  id: 'connection.seal-key-open',
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const target = await ctx.step('target', async () => sealTarget(identity, identity.privateKeyJwk ? null : (getOwnSealCert() ?? await ensureSealCert())));
    const nonce = newNonce();
    for (const path of SEAL_PATHS) await ctx.step(path, () => sealAndOpen(path, identity, target, nonce));
  },
});

/**
 * 3569: the own `/whoami`, asked again when the answer was „nothing reliable"
 * (`unknown`). A dev deploy reloads nginx every few minutes, and the first
 * signed POST after it can die on the dropped connection (grosseltern, Mac:
 * reload 10:57:45, whoami 10:57:52) — that is no statement about the account.
 * A `deleted` or `ok` is never asked twice; a lasting `unknown` stays red.
 */
async function askOwnAccount(identity: UserIdentity): Promise<AccountTruth> {
  const t = await askUntilAnswered(async () => {
    const answer = await askAccountTruth(identity);
    return answer.status === 'unknown' ? null : answer;
  }, [1500, 4000]);
  return t ?? { status: 'unknown' };
}

/**
 * 3913: the own account as the server holds it, or a red that says what came
 * back. `unknown` is no answer at all (a stalled line, the iPhone's whole HTTP
 * standing still) — it was reported as an account the server does not know and
 * read as a lost account; it names the stall with a plain health GET now.
 */
async function ownAccountKnown(identity: UserIdentity): Promise<Extract<AccountTruth, { status: 'ok' }>> {
  const t = await askOwnAccount(identity);
  if (t.status === 'ok') return t;
  if (t.status === 'deleted') throw new Error('der Server führt das Konto als gelöscht (deleted)');
  throw new Error(`keine verlässliche Antwort auf /whoami (unknown); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
}

/**
 * 2952mz: the account level as the server holds it (the gates below read that one, not the device's).
 * 3942: read through ownAccountKnown — a lasting `unknown` (the iPhone's HTTP
 * standing still, 26.10 evening) names the stall with the health probe instead
 * of a bare „nennt die Stufe nicht (unknown)".
 */
async function serverFsk(identity: UserIdentity): Promise<number> {
  return (await ownAccountKnown(identity)).fsk;
}

/**
 * 2952mz (card 2.4.6): there is no public people directory — the server
 * answers `/directory` with 404, for a search as for the bare address.
 * 3919: a hung ask is asked again, as the privacy page is (3917) — the
 * iPhone's line stood still for one ask on 26.10 and was green on the next loop.
 */
const noDirectory = scenarioOf({
  id: 'connection.no-directory',
  // 3919: two reads, each up to three asks, the pauses and the stall probe.
  timeoutMs: 60_000,
  async run(ctx) {
    for (const [step, path] of [['bare', '/directory'], ['search', '/directory/search?q=a']] as const) {
      await ctx.step(step, async () => {
        const res = await fetchUntilAnswered(apiUrl(path), path.split('?')[0], { cache: 'no-store' }, ctx.signal);
        if (res.status !== 404) throw new Error(`${path} antwortet HTTP ${res.status} statt 404`);
      });
    }
  },
});

/**
 * 2952mz (card 4.30): the switch „Anfragen erlauben" lives on the server. It
 * reads back; below 12 the server refuses to switch it on (`fsk_zu_niedrig`),
 * from 12 it takes the value it already holds — the switch is never changed.
 */
const requestSwitch = scenarioOf({
  id: 'connection.request-switch',
  // 3942: the read asked up to three times, then the level (three whoami
  // asks, up to 26.5 s, and the stall probe). 4060: the read and the switch
  // POST each bounded to three asks of ROOT_SITE_ASK_MS and the probe.
  timeoutMs: 90_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const accept = await ctx.step('read', async () => {
      // 3941: a short network gap (iOS „Load failed", the evening the iPhone's
      // whole HTTP line stood still) is no finding about the switch — the read
      // is asked again after a pause, signed afresh (3632, 3873). 4060: a read
      // that hung without an answer held the step for the whole run (iPhone,
      // 29.10) — it is given up and asked again like the other reads.
      const res = await fetchUntilAnswered(apiUrl(`/contact-request-policy/${encodeURIComponent(identity.deviceId)}`), '/contact-request-policy', async () => {
        const timestamp = Date.now();
        const signature = await signData(getSigningKey(identity), `contact-request-policy|${identity.deviceId}|${timestamp}`);
        return { headers: proofHeaders({ signature, timestamp, publicKeyJwk: identity.publicKeyJwk }), cache: 'no-store' };
      }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { accept?: unknown };
      if (typeof data.accept !== 'boolean') throw new Error(`keine Schalterstellung in der Antwort (${JSON.stringify(data.accept ?? null)})`);
      return data.accept;
    });
    await ctx.step('gate', async () => {
      const young = !isSelfDeterminedLevel(await serverFsk(identity));
      // below 12 the switch is off, and „on" is what the server must refuse
      const send = young ? true : accept;
      // 4060: the same position again changes nothing, so a hung POST is asked again, signed afresh
      const res = await fetchUntilAnswered(apiUrl('/contact-request-policy'), 'POST /contact-request-policy', async () => {
        const timestamp = Date.now();
        const signature = await signData(getSigningKey(identity), `contact-request-policy|${identity.deviceId}|${send ? 1 : 0}|${timestamp}`);
        return {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: identity.deviceId, accept: send, signature, timestamp, publicKeyJwk: identity.publicKeyJwk ?? null }),
        };
      }, ctx.signal);
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (young) {
        if (res.ok) throw new Error('unter 12 nahm der Server „Anfragen erlauben: an" an');
        if (error !== 'fsk_zu_niedrig') throw new Error(`unter 12 abgelehnt, aber mit ${String(error ?? res.status)} statt fsk_zu_niedrig`);
      } else if (!res.ok) {
        throw new Error(`die eigene Stellung wurde nicht angenommen (${String(error ?? res.status)})`);
      }
    });
  },
});

/**
 * 4936o (card 4.12): messages and calls from strangers are two rules. On this
 * device's own stored state: a calls rule never set carries the messages
 * value; a stranger's packet falls under the messages rule, a stranger's call
 * under the calls rule (and the self-unlock) — each gate follows its own rule
 * and not the other. Read only: setting a rule would travel to the sister
 * devices. Nothing leaves the device.
 */
const strangerRules = scenarioOf({
  id: 'connection.stranger-rules',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    // An id that is nobody's: 32 random bytes, no contact, no device of one.
    const stranger = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
    const messages = loadUnknownPolicy();
    const calls = loadUnknownCallPolicy();
    await ctx.step('carry', async () => {
      if (readUnknownCallPolicySetting() === null && readUnknownPolicySetting() !== null && calls !== messages) {
        throw new Error(`calls rule never set, but it reads ${calls} while the stored messages rule is ${messages}`);
      }
    });
    await ctx.step('messages', async () => {
      const dropped = shouldDropFromUnknown(stranger);
      if (dropped !== (messages === 'block')) throw new Error(`messages rule ${messages}, a stranger's packet ${dropped ? 'dropped' : 'let through'}`);
    });
    await ctx.step('calls', async () => {
      const want = canSelfUnlockReachability() && calls === 'allow';
      const allowed = strangerCallsAllowed();
      if (allowed !== want) throw new Error(`calls rule ${calls} (self-unlock ${canSelfUnlockReachability() ? 'on' : 'off'}), stranger calls ${allowed ? 'allowed' : 'refused'}; messages rule ${messages}`);
      const dropped = shouldDropIncomingFrom(stranger);
      if (dropped !== !want) throw new Error(`a stranger's call ${dropped ? 'dropped' : 'let through'} while stranger calls are ${want ? 'allowed' : 'refused'}`);
    });
  },
});

/**
 * 5444g (card 4.111): the call push in the browser asks the receiving device
 * before it rings — the service worker reads the set the page mirrors
 * (`syncCallContactsToNative` → `SET_CALL_CONTACTS` → IndexedDB
 * `aregoland_notif_prefs`/`prefs`/`callContacts`) and answers with its
 * adapter `callRoomAllowed` (`src/sw-call-gate.ts`, proven against the core's
 * ring-gate vectors). `payload` — the page's mirror reads as the core says
 * (stranger flag = `strangerCallsAllowed()`); `stored` — the page mirrors once
 * more and the worker's copy holds the same rooms within 5 s (skipped where
 * the shell has no service worker); `contact` — a contact's room rings;
 * `stranger` — a room of nobody rings only with strangers allowed; `group` —
 * a co-member's room rings for a group ring only. Read only: the mirror is
 * the device's own, nothing leaves the device.
 */
const swCallGate = scenarioOf({
  id: 'connection.sw-call-gate',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const mirror = readCallContacts(JSON.parse(computeCallContactsPayload()));
    let gate: CallContactsLite = mirror;
    const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((r) => b.includes(r));
    await ctx.step('payload', async () => {
      if (mirror.allowStrangers !== strangerCallsAllowed()) throw new Error(`mirror says strangers ${mirror.allowStrangers ? 'allowed' : 'refused'}, the rule says ${strangerCallsAllowed() ? 'allowed' : 'refused'}`);
    });
    const worker = typeof navigator !== 'undefined' && navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : undefined;
    if (!worker?.active) {
      ctx.skip('stored', 'kein Service Worker auf diesem Gerät');
    } else {
      await ctx.step('stored', async () => {
        const read = () => new Promise<CallContactsLite | undefined>((resolve, reject) => {
          const open = indexedDB.open('aregoland_notif_prefs', 1);
          open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('prefs')) open.result.createObjectStore('prefs'); };
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const req = db.transaction('prefs', 'readonly').objectStore('prefs').get('callContacts');
            req.onsuccess = () => { db.close(); resolve(req.result as CallContactsLite | undefined); };
            req.onerror = () => { db.close(); reject(req.error); };
          };
        });
        syncCallContactsToNative();
        let stored: CallContactsLite | undefined;
        for (let i = 0; i < 25; i++) {
          stored = await read();
          if (stored && stored.allowStrangers === mirror.allowStrangers && same(stored.rooms, mirror.rooms) && same(stored.groupRooms, mirror.groupRooms)) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!stored) throw new Error('the service worker holds no call set after the mirror');
        if (stored.allowStrangers !== mirror.allowStrangers) throw new Error(`the worker's stranger flag is ${stored.allowStrangers}, the page mirrored ${mirror.allowStrangers}`);
        if (!same(stored.rooms, mirror.rooms)) throw new Error(`the worker holds ${stored.rooms.length} contact rooms, the page mirrored ${mirror.rooms.length}`);
        if (!same(stored.groupRooms, mirror.groupRooms)) throw new Error(`the worker holds ${stored.groupRooms?.length ?? 0} group rooms, the page mirrored ${mirror.groupRooms?.length ?? 0}`);
        gate = stored;
      });
    }
    const contactRoom = gate.rooms.find((r) => r);
    if (!contactRoom) {
      ctx.skip('contact', 'kein Kontakt auf diesem Gerät');
    } else {
      await ctx.step('contact', async () => {
        if (!callRoomAllowed(gate, contactRoom, false)) throw new Error('a contact\'s call does not ring');
      });
    }
    await ctx.step('stranger', async () => {
      const nobody = `testlauf-fremd-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const rings = callRoomAllowed(gate, nobody, false);
      if (rings !== gate.allowStrangers) throw new Error(`a stranger's call ${rings ? 'rings' : 'stays silent'} while strangers are ${gate.allowStrangers ? 'allowed' : 'refused'}`);
      if (callRoomAllowed(gate, '', false) !== gate.allowStrangers) throw new Error('a call without a room is treated wrongly');
    });
    const groupRoom = (gate.groupRooms ?? []).find((r) => r && !gate.rooms.includes(r));
    if (!groupRoom) {
      ctx.skip('group', 'kein Gruppenmitglied außerhalb der Kontakte');
    } else {
      await ctx.step('group', async () => {
        if (!callRoomAllowed(gate, groupRoom, true)) throw new Error('a co-member\'s group ring does not ring');
        if (!gate.allowStrangers && callRoomAllowed(gate, groupRoom, false)) throw new Error('a co-member\'s direct call rings like a contact');
      });
    }
  },
});

/**
 * 4936af (cards 4.3, 4.4, 4.5, 4.16, 2.4): the Menschen list and its settings
 * on this device's own data — the tabs read back with „Aktivität" first and
 * the open tab among them; the fixed tab shows every row and the sort modes
 * keep every row in the right order; the search finds a person by name and
 * nothing for a word nobody has; the add-contact rules follow the age level
 * (short code only from 16, a locked child account adds nobody itself); each
 * profile field's visibility answers as its level says. Read only: nothing is
 * set, nothing leaves the device.
 */
const peopleList = scenarioOf({
  id: 'connection.people-list',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const entries = loadMenschenEntries();
    await ctx.step('tabs', async () => {
      const tabs = loadTabs();
      if (tabs[0]?.id !== DEFAULT_TAB_ID || !tabs[0].isDefault) throw new Error(`the first tab is ${tabs[0]?.id ?? 'missing'}, not „Aktivität"`);
      const ids = tabs.map((t) => t.id);
      if (new Set(ids).size !== ids.length) throw new Error(`two tabs share an id (${ids.join(',')})`);
      const active = loadActiveTabId();
      if (active !== DEFAULT_TAB_ID && !ids.includes(active)) throw new Error(`the open tab ${active} is none of ${ids.join(',')}`);
    });
    await ctx.step('sort', async () => {
      const all = entries.filter((e) => entryMatchesFilter(e, emptyFilter()));
      if (all.length !== entries.length) throw new Error(`„Aktivität" shows ${all.length} of ${entries.length} rows`);
      for (const mode of ['activity', 'calls', 'az', 'za'] as const) {
        const sorted = sortByMode(entries, mode);
        if (sorted.length !== entries.length) throw new Error(`sorting „${mode}" kept ${sorted.length} of ${entries.length} rows`);
      }
      const az = sortByMode(entries, 'az').map((e) => e.name);
      for (let i = 1; i < az.length; i++) {
        if (az[i - 1].localeCompare(az[i]) > 0) throw new Error(`A–Z puts „${az[i - 1]}" before „${az[i]}"`);
      }
    });
    await ctx.step('search', async () => {
      const person = entries.find((e) => e.kind === 'person' && e.name.trim().length >= 2);
      if (person) {
        const hits = searchMenschen(person.name, entries);
        if (!hits.people.some((p) => p.id === person.id)) throw new Error(`searching „${person.name}" does not find that person`);
      }
      const nobody = `zq${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36)).join('')}`;
      const none = searchMenschen(nobody, entries);
      const n = none.people.length + none.rooms.length + none.messages.length + none.calls.length;
      if (n > 0) throw new Error(`a word nobody wrote („${nobody}") found ${n} hits`);
    });
    await ctx.step('add', async () => {
      const level = loadFskLevel();
      if (isInPersonContactOnly() !== level < 16) throw new Error(`at level ${level} the short code is ${isInPersonContactOnly() ? 'off' : 'on'}`);
      if (isChildLocked() && level !== 0 && level !== 6) throw new Error(`adding a contact is locked at level ${level}`);
    });
    // 5734 (card 4.9): a pairing reaches a locked child only from its guardian
    // or a person the guardian approved; anyone else's is dropped. Not locked:
    // everyone's pairing goes on to the evidence check.
    await ctx.step('pairing', async () => {
      const locked = isChildLocked();
      const nobody = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (lockedChildTakesPairingFrom(nobody) === locked) {
        throw new Error(locked ? 'a locked child takes a stranger\'s pairing' : 'an account that is not locked refuses a pairing');
      }
      // An anchored guardian (the anchor is what makes it this child's guardian, 834).
      for (const guardian of locked ? getVerwalter().filter((g) => isGuardianAnchored(g)) : []) {
        if (!lockedChildTakesPairingFrom(guardian)) throw new Error(`a locked child refuses its guardian's pairing (${guardian.slice(0, 6)})`);
      }
    });
    await ctx.step('visibility', async () => {
      const vis = loadPrivacyVisibility();
      for (const field of PROFILE_VIS_FIELDS) {
        const level = vis[field];
        if (level !== 'all' && level !== 'custom' && level !== 'none') throw new Error(`${field} reads level ${String(level)}`);
        const seen = isFieldVisibleTo(field, NEW_CONTACT_CATEGORIES, vis);
        const cats = (vis[`${field}Cats` as const] ?? []) as string[];
        const want = level === 'all' || (level === 'custom' && NEW_CONTACT_CATEGORIES.some((c) => cats.includes(c)));
        if (seen !== want) throw new Error(`${field} at „${level}" is ${seen ? 'shown' : 'hidden'} to a new contact`);
      }
    });
  },
});

/**
 * 6084 (cards 4.3, 4.4, 4.23): sorting a contact into one's own Menschen tabs
 * — made-up tabs and contacts on this device's own core, the real store put
 * back in the same turn. The first tab keeps the contact a „friend" (who sees
 * the profile does not change by sorting), a second tap takes him out; a
 * deleted tab leaves every contact; a tab somebody is sorted into shows only
 * those persons (no houses), one nobody is in shows everyone, a row waiting
 * for my answer shows anyway; a tab id from another device shows nowhere; the
 * contact page offers the own tabs under „Zu Reiter hinzufügen" and says so
 * when there is none. Nothing is sent: the core is asked directly, not the
 * distributor.
 */
const contactTabs = scenarioOf({
  id: 'connection.contact-tabs',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const n = newNonce();
    const tabA: MenschenTab = { id: `user-${n}-a`, label: `Testlauf A ${n}`, isDefault: false, filter: emptyFilter(), sortMode: 'az' };
    const tabB: MenschenTab = { id: `user-${n}-b`, label: `Testlauf B ${n}`, isDefault: false, filter: emptyFilter(), sortMode: 'activity' };
    const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const who = hex();
    const other = hex();
    const at = new Date(2020, 0, 1, 12, 0).toISOString();
    /** Runs `fn` over made-up tabs and categories; the stored ones come back before anything else runs. */
    const over = <T,>(tabs: MenschenTab[], cats: Record<string, string[]>, fn: () => T): T => {
      const keys = [TABS_KEY, CATEGORIES_KEY, CATEGORIES_AT_KEY] as const;
      const before = keys.map((k) => readLocal(k));
      try {
        writeLocal(TABS_KEY, JSON.stringify([{ id: DEFAULT_TAB_ID, label: '', isDefault: true, filter: emptyFilter(), sortMode: 'activity' }, ...tabs]));
        writeLocal(CATEGORIES_KEY, JSON.stringify(cats));
        writeLocal(CATEGORIES_AT_KEY, '{}');
        return fn();
      } finally {
        keys.forEach((k, i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
      }
    };
    const toggle = (id: string, tab: string) => peopleAct<string | null>('categories', { op: 'toggleTab', id, tab, at });
    await ctx.step('sort', async () => {
      const [first, second] = over([tabA], {}, () => {
        const one = toggle(who, tabA.id);
        const read1 = loadContactCategories()[who];
        toggle(who, tabA.id);
        return [{ one, read1 }, loadContactCategories()[who]] as const;
      });
      if (!first.one) throw new Error('sorting into a tab was refused');
      if (JSON.stringify(first.read1) !== JSON.stringify(['friends', tabA.id])) throw new Error(`after the first tap he carries ${JSON.stringify(first.read1)}, not „friends" and the tab`);
      const sent = JSON.parse(first.one) as { deviceId: string; categories: string[]; updatedAt: string };
      if (sent.deviceId !== who || sent.updatedAt !== at || JSON.stringify(sent.categories) !== JSON.stringify(first.read1)) throw new Error(`the entry for the own devices reads ${first.one}`);
      if (JSON.stringify(second) !== '["friends"]') throw new Error(`after the second tap he carries ${JSON.stringify(second)}, not only „friends"`);
      // 6084i: a group is never sorted — an own tab shows persons only.
      const group = over([tabA], {}, () => [toggle(`gruppe-${n}`, tabA.id), loadContactCategories()[`gruppe-${n}`]] as const);
      if (group[0] !== null || group[1] !== undefined) throw new Error('a group id was sorted into a tab');
    });
    await ctx.step('drop', async () => {
      const [changed, after] = over([tabA, tabB], { [who]: ['friends', tabA.id, tabB.id], [other]: [tabA.id] }, () => {
        const c = JSON.parse(peopleAct<string>('categories', { op: 'dropTab', tab: tabA.id, at })) as unknown[];
        return [c, loadContactCategories()] as const;
      });
      if (changed.length !== 2) throw new Error(`deleting a tab changed ${changed.length} contacts, not 2`);
      if (JSON.stringify(after[who]) !== JSON.stringify(['friends', tabB.id])) throw new Error(`after deleting, he carries ${JSON.stringify(after[who])}`);
      if (JSON.stringify(after[other]) !== '[]') throw new Error(`after deleting, the other carries ${JSON.stringify(after[other])}`);
    });
    await ctx.step('filter', async () => {
      const person = (id: string, categories: string[], extra: Record<string, unknown> = {}) => ({ id, kind: 'person', name: id, categories, ...extra }) as unknown as MenschenEntry;
      const house = { id: `room-${n}`, kind: 'room', name: 'Haus' } as unknown as MenschenEntry;
      const inA = person(who, ['friends', tabA.id]);
      const out = person(other, ['friends']);
      const asks = person(`c6084${n}`, [], { contactRequest: true });
      const rows = [inA, out, asks, house];
      const shown = (tab: MenschenTab, list: MenschenEntry[]) => list.filter((e) => entryMatchesFilter(e, tabRowFilter(tab, list))).map((e) => e.id);
      const a = shown(tabA, rows);
      if (JSON.stringify(a) !== JSON.stringify([who, asks.id])) throw new Error(`the tab with one person shows ${a.join(', ')}`);
      const b = shown(tabB, rows);
      if (b.length !== rows.length) throw new Error(`a tab nobody is in shows ${b.length} of ${rows.length} rows`);
      const all = shown(loadTabs()[0], rows);
      if (all.length !== rows.length) throw new Error(`„Aktivität" shows ${all.length} of ${rows.length} rows`);
    });
    await ctx.step('label', async () => {
      const t = i18n.t.bind(i18n) as (key: string, opts?: Record<string, unknown>) => string;
      if (categoryLabel(tabA.id, [tabA], t) !== tabA.label) throw new Error('an own tab does not show by its label');
      if (categoryLabel(tabB.id, [tabA], t) !== null) throw new Error('a tab of another device shows as a raw id');
      if (categoryLabel('friends', [], t) !== i18n.t('menschen.categories.friends')) throw new Error('„friends" does not show translated');
    });
    await ctx.step('page', async () => {
      const { ContactDetailModal } = await import('@/app/components/ContactDetailModal');
      const noop = () => {};
      const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
      const contact = { id: who, name: 'Testkontakt Reiter', type: 'individual' as const, categories: [], avatar: '' };
      const open = (tabs: MenschenTab[]) => {
        const { host, root, done } = probeRoot(ctx.signal, css);
        try {
          return over(tabs, { [who]: ['friends', tabA.id] }, () => {
            if (JSON.stringify(loadOwnTabs().map((x) => x.id)) !== JSON.stringify(tabs.map((x) => x.id))) throw new Error('the own tabs do not read back in their order');
            flushSync(() => root.render(createElement(ContactDetailModal, { contact, inFrame: true, onClose: noop, onUpdateContact: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop })));
            const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('contactDetail.addToTab'));
            if (!button) throw new Error('no „Zu Reiter hinzufügen" on the contact page');
            flushSync(() => button.click());
            return host.textContent ?? '';
          });
        } finally { done(); }
      };
      const withTabs = open([tabA, tabB]);
      if (!withTabs.includes(tabA.label) || !withTabs.includes(tabB.label)) throw new Error('the panel does not offer the own tabs');
      if (!withTabs.includes(i18n.t('contactDetail.cardTabs'))) throw new Error('no group „Reiter" on the contact page');
      const none = open([]);
      if (!none.includes(i18n.t('contactDetail.noOwnTab'))) throw new Error('without an own tab the panel does not say where to make one');
    });
  },
});

/**
 * 6053 (cards 4.21, 4.22, 4.23, 2.4.7): the contact page's card „Über
 * <Vorname>" and what fills it. Own profile and visibility are made up on this
 * device for one synchronous turn and put back before anything else runs; the
 * shared profile is built, never sent. `build`: phone, e-mail and address go
 * by their own visibility row — a closed „Telefon, E-Mail, Fax" keeps phone and
 * e-mail back, the address still goes; a closed „Name, Spitzname, Status" still
 * carries them; fax and social links never. `receive`: what comes in is text,
 * trimmed and bounded. `rows`: the settings show the address and contact rows.
 * `card`: the page fills the card from the contact, marks only a field I
 * changed, and „Zurücksetzen" drops my entry.
 */
const aboutCard = scenarioOf({
  id: 'connection.about-card',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { PROFILE_KEY: OWN_PROFILE_KEY } = await import('@/app/lib/own-profile-sync');
    const n = newNonce();
    const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    const who = hex();
    /** Runs `fn` over made-up stores; the stored ones come back before anything else runs. */
    const over = <T,>(values: [LocalKey, string][], fn: () => T): T => {
      const before = values.map(([k]) => readLocal(k));
      try {
        for (const [k, v] of values) writeLocal(k, v);
        return fn();
      } finally {
        values.forEach(([k], i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
      }
    };
    const profile = JSON.stringify({
      firstName: 'Prüf', lastName: `Lauf ${n}`, nickname: 'Kari', status: '',
      contactEntries: [
        { type: 'fax', label: 'Arbeit', value: '+49 30 999' },
        { type: 'mobile', label: 'Privat', value: ' 0176 1111111 ' },
        { type: 'phone', label: 'Arbeit', value: '030 2222222' },
        { type: 'email', label: 'Privat', value: 'b@example.com' },
      ],
      addresses: [{ label: 'Zuhause', street: 'Teststraße', houseNumber: '12', zipCode: '12345', city: 'Berlin', country: 'Deutschland' }],
      socialLinks: [{ platform: 'instagram', username: 'kari' }],
    });
    const vis = (contact: string, personal = 'all') => JSON.stringify({ personal, address: 'all', contact, social: 'all' });
    const build = (v: string) => over([[OWN_PROFILE_KEY, profile], [PRIVACY_VISIBILITY_KEY, v]], () => {
      const read = loadPrivacyVisibility();
      return { read, share: buildMyProfileShare({ kind: 'new' }) };
    });
    const address = 'Teststraße 12, 12345 Berlin, Deutschland';
    await ctx.step('build', async () => {
      const open = build(vis('all'));
      if (open.read.contact !== 'all') throw new Error(`the made-up visibility reads contact „${open.read.contact}"`);
      const s = open.share;
      if (s.phone !== '0176 1111111') throw new Error(`the phone sent is „${String(s.phone)}", not the first phone/mobile entry`);
      if (s.email !== 'b@example.com') throw new Error(`the e-mail sent is „${String(s.email)}"`);
      if (s.address !== address) throw new Error(`the address sent is „${String(s.address)}"`);
      if ('socialLinks' in s || JSON.stringify(s).includes('+49 30 999')) throw new Error('fax or social links left the device');
      const closed = build(vis('none')).share;
      if (closed.phone !== undefined || closed.email !== undefined) throw new Error('phone or e-mail went although „Telefon, E-Mail, Fax" is „Niemand"');
      if (closed.address !== address) throw new Error('the address did not go although „Adressen" is open');
      const nameless = build(vis('all', 'none')).share;
      if (!nameless.withheld?.includes('personal') || nameless.displayName !== undefined) throw new Error('a closed „Name, Spitzname, Status" still carries the name');
      if (nameless.phone !== '0176 1111111' || nameless.address !== address) throw new Error('phone or address fell away with the name');
    });
    await ctx.step('receive', async () => {
      const id = `c6053${n}`;
      const got = over([[SHARED_PROFILES_KEY, readLocal(SHARED_PROFILES_KEY) ?? '{}']], () => {
        saveSharedContactProfile(id, { phone: '  0176 5  ', email: 42 as unknown as string, address: 'x'.repeat(500) }, new Date().toISOString());
        return getSharedContactProfile(id);
      });
      if (!got) throw new Error('the incoming profile was not kept');
      if (got.phone !== '0176 5') throw new Error(`the phone was kept as „${String(got.phone)}"`);
      if ('email' in got) throw new Error('a non-text e-mail was kept');
      if ((got.address ?? '').length !== 200) throw new Error(`an overlong address was kept with ${(got.address ?? '').length} characters`);
    });
    await ctx.step('rows', async () => {
      for (const f of ['personal', 'address', 'contact'] as const) if (!VISIBILITY_FIELDS_SENT.includes(f)) throw new Error(`the row „${f}" is not shown`);
      if (VISIBILITY_FIELDS_SENT.includes('social')) throw new Error('the social row shows though social links are never sent');
    });
    await ctx.step('card', async () => {
      const { ContactDetailModal } = await import('@/app/components/ContactDetailModal');
      const noop = () => {};
      const css = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
      const shared = JSON.stringify({ [who]: { firstName: 'Karin', displayName: 'Karin Test', nickname: 'Kari', phone: '0176 1111111', email: 'b@example.com', address, updatedAt: new Date().toISOString() } });
      /**
       * The card reads the contact's shared profile in an effect, which lands a
       * tick after the render — so the made-up store stays in place across
       * awaited ticks until the card shows the contact's values (6159: read at
       * once, it showed the page name and empty fields), and only then is it
       * read and the store given back.
       */
      const open = async (own: string) => {
        const updates: { phone?: string }[] = [];
        const { host, root, done } = probeRoot(ctx.signal, css);
        const keys: [LocalKey, string][] = [[SHARED_PROFILES_KEY, shared]];
        const before = keys.map(([k]) => readLocal(k));
        try {
          for (const [k, v] of keys) writeLocal(k, v);
          const el = () => createElement(ContactDetailModal, { contact: { id: who, name: 'Karin Test', type: 'individual' as const, categories: [], avatar: '', phone: own }, inFrame: true, onClose: noop, onUpdateContact: (c: { phone?: string }) => updates.push(c), onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop });
          flushSync(() => root.render(el()));
          const inputs = () => [...host.querySelectorAll<HTMLInputElement>('input')].map((i) => i.value);
          for (let i = 0; i < 40 && !inputs().includes('b@example.com'); i++) {
            await new Promise((r) => setTimeout(r, 25));
            flushSync(() => root.render(el()));
          }
          const text = host.textContent ?? '';
          const title = [...host.querySelectorAll('h3')].map((h) => (h.textContent ?? '').trim());
          const values = inputs();
          const reset = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('contactDetail.resetField'));
          if (reset) flushSync(() => reset.click());
          return { text, title, values, reset: !!reset, updates };
        } finally {
          keys.forEach(([k], i) => { const b = before[i]; if (b === null) dropLocal(k); else writeLocal(k, b); });
          done();
        }
      };
      const plain = await open('');
      if (!plain.title.includes(i18n.t('contactDetail.aboutTitle', { name: 'Karin' }))) throw new Error(`the card is called „${plain.title.join(' / ')}", not „Über Karin"`);
      if (!plain.text.includes(i18n.t('contactDetail.aboutIntro', { name: 'Karin' }))) throw new Error('the sentence at the top of the card is missing');
      if (plain.text.includes(i18n.t('contactDetail.onlyForYou'))) throw new Error('the badge „nur für dich" is still in the card');
      for (const v of ['Kari', '0176 1111111', 'b@example.com', address]) if (!plain.values.includes(v)) throw new Error(`the card does not show the contact's „${v}"`);
      if (plain.text.includes(i18n.t('contactDetail.changedByYou')) || plain.reset) throw new Error('a field nobody changed is marked „von dir geändert"');
      const mine = await open('030 2222222');
      if (!mine.values.includes('030 2222222') || mine.values.includes('0176 1111111')) throw new Error('my own phone entry does not win over the contact\'s');
      if (!mine.text.includes(i18n.t('contactDetail.changedByYou')) || !mine.reset) throw new Error('my changed phone carries no „von dir geändert · Zurücksetzen"');
      if (mine.updates.at(-1)?.phone !== '') throw new Error('„Zurücksetzen" did not drop my own entry');
    });
  },
});

/**
 * 4460aj (cards 13.7, 13.11): which vault entry belongs to a page or an app,
 * asked of this device's own core (card 13 part `domain`, 4460f) — the rule
 * 13.7 states for the autofill (the same list and cases as `AutofillMatch.kt`)
 * and the passkey site check of 13.11 (`rpIdAllowed`) built on it. Shared
 * hosts are one site per person, look-alikes and bare public suffixes get
 * nothing, an app only its own or the reversed domain. Read only: nothing is
 * stored, nothing leaves the device.
 */
const vaultMatch = scenarioOf({
  id: 'connection.vault-match',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('domain', async () => {
      for (const [host, want] of [['login.github.com', 'github.com'], ['x.alice.github.io', 'alice.github.io'], ['shop.example.co.uk', 'example.co.uk'], ['github.io', 'github.io']]) {
        const got = registrableDomain(host);
        if (got !== want) throw new Error(`${host} gehört zu „${got}“, erwartet „${want}“`);
      }
    });
    await ctx.step('match', async () => {
      const cases: [string, string | null, string, boolean][] = [
        ['github.com', 'login.github.com', 'com.android.chrome', true],
        ['github.com', 'github.com.evil.example', 'com.android.chrome', false],
        ['alice.github.io', 'mallory.github.io', 'com.android.chrome', false],
        ['sparkasse.de', null, 'de.sparkasse.app', true],
        ['sparkasse.de', null, 'com.fake.sparkasse', false],
      ];
      for (const [entry, page, app, want] of cases) {
        if (entryMatches(entry, page, app) !== want) throw new Error(`Eintrag ${entry} für ${page ?? app}: ${want ? 'nicht angeboten' : 'angeboten'}`);
      }
    });
    await ctx.step('passkey', async () => {
      const cases: [string, string, boolean][] = [
        ['github.com', 'login.github.com', true],
        ['co.uk', 'shop.example.co.uk', false],
        ['github.io', 'alice.github.io', false],
        ['github.com', 'github.com.evil.example', false],
      ];
      for (const [rp, host, want] of cases) {
        if (rpIdAllowed(rp, host) !== want) throw new Error(`Passkey von ${rp} auf ${host}: ${want ? 'verweigert' : 'erlaubt'}`);
      }
    });
  },
});

/**
 * 5181d (cards 2.2, 2.2.1a–c, 4.16): one's own contact code — what the card
 * „QR-Code zum Scannen" shows on „QR-Code" and first on „Kontakt hinzufügen".
 * The same calls as the card (`useOwnContactCode`): the server takes a fresh
 * short code with its proof of presence; the QR text built from them, read by
 * the one scanner's classifier, comes back as this very account, in person;
 * once read it is spent; from 12 the share link carries this account and a
 * deadline ahead. The code is this account's own and lives 5 minutes — no
 * contact is laid, nothing reaches another person.
 */
const ownCode = scenarioOf({
  id: 'connection.own-code',
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    if (!hasFskFor('contact:qr-show')) {
      for (const s of ['register', 'scan', 'used', 'share']) ctx.skip(s, 'eigener Code für diese Altersstufe nicht da');
      return;
    }
    const reg = await ctx.step('register', async () => {
      let r;
      try {
        r = await registerShortCode(createSharePayload(identity, 5 * 60 * 1000));
      } catch (err) {
        throw new Error(err instanceof ShortCodeRegisterError ? `der Server nahm den Kurzcode nicht (${err.reason})` : String(err));
      }
      if (!isShortCode(r.code)) throw new Error(`der Kurzcode „${r.code}" hat nicht die Form A–Z/2–9 ×6`);
      if (!r.presence) throw new Error('kein Anwesenheits-Nachweis zum Kurzcode — der QR wäre nur ein getippter Code');
      return r;
    });
    await ctx.step('scan', async () => {
      const res = await classifyScanAsync(stampAregoCode('contact', contactQrBody(reg.code, reg.presence)));
      if (res.type !== 'contact') throw new Error(`der eigene QR liest sich als ${res.type}${res.type === 'contact-failed' ? ` (${res.reason})` : ''}`);
      if (res.payload.deviceId !== identity.deviceId) throw new Error('der eigene QR führt zu einem anderen Konto');
      if (!res.inPerson) throw new Error('der eigene QR zählt nicht als vor Ort gescannt');
    });
    await ctx.step('used', async () => {
      const again = await redeemShortCode(reg.code, reg.presence);
      if (again.ok) throw new Error('der Kurzcode ließ sich ein zweites Mal einlösen');
      if (again.reason !== 'not-found') throw new Error(`zweites Einlösen: ${again.reason} statt „nicht gefunden"`);
    });
    if (!hasFskFor('contact:code-show')) {
      ctx.skip('share', 'Teilen erst ab 12');
      return;
    }
    await ctx.step('share', async () => {
      const url = new URL(shareLinkUrl('qr', encodePayload(createSharePayload(identity, 5 * 60 * 1000))));
      const back = decodePayload(url.searchParams.get('qr') ?? '');
      if (!back) throw new Error('der Teilen-Link trägt keinen lesbaren Kontakt');
      if (back.deviceId !== identity.deviceId) throw new Error('der Teilen-Link führt zu einem anderen Konto');
      if (back.exp <= Date.now()) throw new Error('der Teilen-Link ist schon abgelaufen');
    });
  },
});

/**
 * 5766e (card 2.1.1): one's own AL-ID. The owner-proven `/whoami`
 * (`askAccountTruth` via `ownAccountKnown`, the ask the login makes after `auth_ok`) names a
 * person AL-ID (`AL-…`, never a house's `AL-H-…`, never the device ID); the
 * device mirrors exactly it (`loadAlId`, what profile and QR show); the same
 * address asked without proof answers the bare existence and no AL-ID — the
 * „device ID → AL-ID" lookup stays closed to strangers. Read only, nothing is
 * written.
 */
const ownAlId = scenarioOf({
  id: 'connection.al-id',
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const truth = await ctx.step('proven', async () => {
      // 6026: through ownAccountKnown — a dropped line after a reload is asked again (3569)
      const t = await ownAccountKnown(identity);
      const id = t.alId ?? '';
      if (!id) throw new Error('der nachgewiesene /whoami nennt keine AL-ID');
      if (!id.startsWith('AL-') || id.startsWith('AL-H-')) throw new Error(`die AL-ID „${id}" hat nicht die Form einer Person (AL-…)`);
      if (id === identity.deviceId) throw new Error('als AL-ID steht die Geräte-ID');
      return id;
    });
    await ctx.step('mirror', async () => {
      const local = loadAlId();
      if (local !== truth) throw new Error(`das Gerät zeigt ${local ? `„${local}"` : 'keine AL-ID'} statt „${truth}"`);
    });
    await ctx.step('bare', async () => {
      const r = await fetch(`/whoami/${encodeURIComponent(identity.deviceId)}`);
      if (r.status !== 200) throw new Error(`die Frage ohne Nachweis antwortet ${r.status} statt 200`);
      const body = await r.json() as Record<string, unknown>;
      if ('al_id' in body) throw new Error('ohne Nachweis gibt der Server die AL-ID heraus');
      if ('fsk_stufe' in body) throw new Error('ohne Nachweis gibt der Server die Altersstufe heraus');
    });
  },
});

/**
 * 5600 (cards 2.7.10, 3.17): the start check of the account anchor. Once the
 * server confirmed this device's anchor, a run of app starts asks
 * `/eudi/recover` no more (diagnose #333: 13 starts in two minutes ran into the
 * per-anchor brake), and checks that overlap share one request. The requests
 * are counted from the page's own resource timing; nothing is written but the
 * device's own confirmation time.
 */
const anchorStart = scenarioOf({
  id: 'connection.anchor-start',
  timeoutMs: 30_000,
  async run(ctx) {
    const hash = getEudiHash();
    if (!hash) {
      for (const s of ['confirmed', 'quiet', 'shared']) ctx.skip(s, 'dieses Gerät hat keinen Konto-Anker');
      return;
    }
    const countRecover = async (fn: () => Promise<unknown>): Promise<number | null> => {
      if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('resource')) return null;
      let seen = 0;
      const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.name.includes('/eudi/recover')) seen++;
      });
      obs.observe({ type: 'resource', buffered: false });
      try {
        await fn();
        await new Promise((r) => setTimeout(r, 800));
        for (const e of obs.takeRecords()) if (e.name.includes('/eudi/recover')) seen++;
      } finally { obs.disconnect(); }
      return seen;
    };
    const measured = await ctx.step('confirmed', async () => {
      const asked = await countRecover(() => ensureEudiHashRegistered());
      const raw = readLocal(EUDI_ANCHOR_CONFIRMED_KEY) ?? '';
      const cut = raw.lastIndexOf('|');
      if (cut < 0 || raw.slice(0, cut) !== hash) throw new Error('der Server hat den Konto-Anker nicht bestätigt (keine Bestätigung zu diesem Anker gespeichert)');
      const age = Date.now() - Number(raw.slice(cut + 1));
      if (!(age >= 0 && age < 60_000)) throw new Error(`die gespeicherte Bestätigung ist nicht frisch (${Math.round(age / 1000)} s alt)`);
      return asked;
    });
    if (measured === null) {
      for (const s of ['quiet', 'shared']) ctx.skip(s, 'die Anfragen lassen sich auf diesem Gerät nicht zählen');
      return;
    }
    await ctx.step('quiet', async () => {
      const asked = await countRecover(async () => {
        for (let i = 0; i < 13; i++) await ensureEudiHashRegistered({ reuseRecent: true });
      });
      if (asked !== 0) throw new Error(`13 Starts nach der Bestätigung fragten den Server ${asked}× nach dem Anker`);
    });
    await ctx.step('shared', async () => {
      const asked = await countRecover(() => Promise.all([1, 2, 3].map(() => ensureEudiHashRegistered())));
      if (asked !== 1) throw new Error(`drei gleichzeitige Prüfungen schickten ${asked} Anfragen statt einer`);
    });
  },
});

/**
 * 5818 (card 2.7.16): the reconnect question's rows, in this device's own
 * bundle. Every pot the sync engine registered here stands in a named row — a
 * known pot under „Aus einer neueren App-Fassung" never reaches a person who
 * leaves that row unticked (3505h: the houses; 5818: the Nest invites) — and
 * the pots every own device must hold are basics. Read only.
 */
const restoreGroups = scenarioOf({
  id: 'connection.restore-groups',
  timeoutMs: 30_000,
  async run(ctx) {
    const pots = await ctx.step('registered', async () => {
      const names = [...snapshotPots().keys()].sort();
      if (names.length < 50) throw new Error(`nur ${names.length} Töpfe angemeldet — die Anmelde-Kette lief auf diesem Gerät nicht durch`);
      return names;
    });
    await ctx.step('named', async () => {
      const unnamed = pots.filter((p) => groupForPot(p) === 'other');
      if (unnamed.length) throw new Error(`diese Töpfe stehen unter „Aus einer neueren App-Fassung": ${unnamed.join(', ')}`);
    });
    await ctx.step('basics', async () => {
      const always = new Set(alwaysGroupIds());
      const missing = ['own_identities', 'own_house', 'nest_endpoints', 'nest_invite', 'nest_invite_sent'].filter((p) => !always.has(groupForPot(p)));
      if (missing.length) throw new Error(`diese Töpfe kommen nicht immer mit: ${missing.join(', ')}`);
    });
  },
});

/**
 * 2952mz (card 2.5.20): the child's account anchor — the key to replacing a
 * child's phone — opens only for its guardian. Asked for every partner that is
 * not this account's child, the server refuses; a partner that is this
 * account's child is not asked (a read would stand in the child's history).
 */
const childAnchorGate = scenarioOf({
  id: 'connection.child-anchor-gate',
  timeoutMs: 60_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const strangers = await ctx.step('partners', async () => {
      const list = await partners();
      // 3593: asked again on „nothing reliable", like askOwnAccount (3569);
      // 3936: once for all partners, each ask bounded
      const misses: string[] = [];
      const mine = await askUntilAnswered(() => askLinkedChildren(identity, (cause) => misses.push(cause)), [1500, 4000]);
      if (mine === null) throw new Error(`der Server sagt nicht, welche Kinder dieses Konto hat (${misses.length}× gefragt: ${misses.join('; ')})`);
      return list.map((p) => p.deviceId).filter((id) => !mine.includes(id));
    });
    await ctx.step('refused', async () => {
      for (const id of strangers) {
        // 4122: a no-answer is asked again, like the partners step — a deploy
        // restarting the server drops a single ask (red right before every
        // device's run-start on the new build)
        const r: ChildAccountAnchorResult = (await askUntilAnswered(async () => {
          const ask = await fetchChildAccountAnchor(id);
          return !ask.ok && ask.errorCode === 'network' ? null : ask;
        }, [1500, 4000])) ?? { ok: false, errorCode: 'network', status: 0 };
        if (r.ok) throw new Error('der Kontoschlüssel eines fremden Kontos wurde herausgegeben');
        if (r.errorCode === 'network' || r.errorCode === 'no_identity') throw new Error(`keine Antwort (${r.errorCode})`);
      }
    });
  },
});

/**
 * 2952mz (card 6.91): below 12 there is no own way into a house — the server
 * refuses the join request itself (`join_needs_guardian` with a confirmed
 * guardian, else `join_no_guardian`), and nothing is laid. Asked for a house
 * the server never heard of, so no founder is woken. From 12 there is nothing
 * to check here (the request would be a real one).
 */
const youngJoin = scenarioOf({
  id: 'connection.young-join',
  // 3942: three whoami asks with pauses (up to 26.5 s) and the stall probe
  // (3 s), then the join request itself.
  timeoutMs: 45_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const fsk = await ctx.step('level', () => serverFsk(identity));
    if (isSelfDeterminedLevel(fsk)) return;
    await ctx.step('refused', async () => {
      const spaceId = `testlauf-${newNonce()}`;
      const timestamp = Date.now();
      const signature = await signData(getSigningKey(identity), `join-request|${identity.deviceId}|${spaceId}|${identity.deviceId}|${timestamp}`);
      const res = await fetch(apiUrl('/join-request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: identity.deviceId, space_id: spaceId, gruender_id: identity.deviceId, user_name: '', signature, timestamp, user_public_key_jwk: identity.publicKeyJwk }),
        signal: ctx.signal,
      });
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (res.ok) throw new Error(`unter 12 (Stufe ${fsk}) nahm der Server eine eigene Beitrittsanfrage an`);
      if (error !== 'join_needs_guardian' && error !== 'join_no_guardian') throw new Error(`abgelehnt, aber mit ${String(error ?? res.status)}`);
    });
  },
});

/**
 * 3304: the EUDI round trip against the federal sandbox runs on dev (card
 * 2.4.13c). The test world is dev, so its server must say the lever is on and
 * ready (its key still fits the access certificate), and must make the
 * registrar's request with its verifier key — that is what can
 * break without anyone holding a wallet. The round trip itself needs the
 * sandbox wallet and stays a human point (2 Account card, P107).
 */
const eudiSandbox = scenarioOf({
  id: 'connection.eudi-sandbox',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('info', async () => {
      const res = await fetch(apiUrl('/eudi/sandbox/info'), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { enabled?: unknown; ready?: unknown };
      if (body.enabled !== true) throw new Error('the sandbox lever is off on the test server');
      // 3304j: the access certificate is in the code; ready false now means the
      // test server's verifier key is no longer the one it was issued for.
      if (body.ready !== true) throw new Error('the access certificate does not fit the test server\'s key');
    });
    await ctx.step('csr', async () => {
      const res = await fetch(apiUrl('/eudi/sandbox/csr'), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text.startsWith('-----BEGIN CERTIFICATE REQUEST-----')) throw new Error('no certificate request in the answer');
    });
  },
});

/**
 * 3480 (card 2.3.10): „Schreib uns“ without the app — the whole way of the
 * public form from this device: the task and key, sealed in this WebView,
 * the work solved, sent. Sent WITH the trap field filled: the server checks
 * the task, the proof and the envelope exactly as for a person and then drops
 * it (support-outside.js) — so a round, on dev or live, never lays a message
 * in front of Aras. Holding and fetching are the smoke's
 * (signaling-server/support-outside.smoke.mjs).
 */
const supportOutside = scenarioOf({
  id: 'connection.support-outside',
  timeoutMs: 90_000,
  async run(ctx) {
    const base = serverHttpBase();
    // 3933: the iPhone's HTTP standing still (26.10, as 3916) held the one
    // ask for its 20 s and turned red with a bare „no answer". The task is a
    // read — asked again after a pause like the live-root reads, and a stall
    // that stays is named with the health probe.
    const c = await ctx.step('challenge', async () => {
      const r = await askUntilAnswered(async () => {
        const one = await fetchOutsideChallenge(base, ROOT_SITE_ASK_MS);
        return one === 0 ? null : one;
      }, [1500, 4000]);
      if (r === null) throw new Error(`no answer (3× in ${ROOT_SITE_ASK_MS / 1000} s); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
      if (typeof r === 'number') throw new Error(`HTTP ${r}`);
      return r;
    });
    const sealed = await ctx.step('seal', () => sealMessage(c.key, { text: `Testlauf ${new Date().toISOString()}`, reply: '' }));
    const nonce = await ctx.step('work', () => solveWork(c.challenge, sealed, c.bits, { signal: ctx.signal }));
    await ctx.step('send', async () => {
      const r = await sendOutsideMessage(base, { challenge: c.challenge, nonce, sealed, website: 'testlauf' });
      if (r.status !== 202) throw new Error(`HTTP ${r.status}${r.error ? ` ${r.error}` : ''}${r.cause ? ` (${r.cause})` : ''}`);
    });
  },
});

/**
 * 3480 (card 6.106): the house on the root — what aregoland.eu shows a
 * visitor, asked the way `rootSpaceSlug` asks it: the slug the nginx line
 * names, then whether that house still carries its page. A vanished house
 * sends the root into the app with nothing turning red
 * elsewhere (6.106 „two halves"). Read from the live root: the playground has
 * no root house, and both answers are public.
 */
export const ROOT_SITE = 'https://aregoland.eu';
/**
 * 3834: a read of the live root that a phone's short network gap („Failed to
 * fetch" on the kind Android) does not turn red — the same request is sent
 * again after a pause, as the /code and /whoami reads do (3632, 3569). Every
 * request here is a read or a body the node refuses, so a repeat changes
 * nothing. An HTTP answer of any status counts at once — save a gateway
 * answer while the node restarts (5680, {@link ROOT_SITE_GATEWAY}).
 */
/**
 * 3916: a request that hangs without an answer (the iPhone's HTTP standing
 * still, 26.10) is given up after this long and asked again — it held the
 * whole step until the scenario's timeout, naming nothing. Three asks of it
 * and the pauses fit inside one step of 30 s, with a health GET that names
 * the stall.
 */
const ROOT_SITE_ASK_MS = 6_000;
/**
 * 5680 (2nd case after 5221): the root's house pages come from kz-node on KZ
 * through nginx (kz-node-page-proxy.conf). CC restarts that node after every
 * live delivery (knoten-update, 3818); in the seconds it is away nginx answers
 * 502 — a planned gap, not a fault of the page. So a read of the live root
 * asks again on a gateway answer too; one that stays hands its last answer on.
 */
const ROOT_SITE_GATEWAY = [502, 503, 504] as const;
function fetchRootSite(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  return fetchUntilAnswered(`${ROOT_SITE}${path}`, path.split('?')[0], init, signal, ROOT_SITE_GATEWAY);
}
/**
 * 3917: the read of {@link fetchRootSite}, for any URL — a request without an
 * HTTP answer (a network error, or none in {@link ROOT_SITE_ASK_MS}) is asked
 * again; `label` names the read in the red. 4060: `init` may be built afresh
 * for every ask — a signed request carries a new timestamp each time.
 */
async function fetchUntilAnswered(
  url: string, label: string, init: RequestInit | (() => Promise<RequestInit>), signal: AbortSignal,
  askAgainOn: readonly number[] = [],
): Promise<Response> {
  let hung = 0;
  let gateway = null as Response | null; // set inside the asks; no narrowing to null
  const res = await askUntilAnswered(async () => {
    const one = new AbortController();
    const stop = () => one.abort();
    signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => { hung += 1; one.abort(); }, ROOT_SITE_ASK_MS);
    try {
      const made = typeof init === 'function' ? await init() : init;
      const answer = await fetch(url, { ...made, signal: one.signal });
      if (!askAgainOn.includes(answer.status)) return answer;
      gateway = answer;
      return null;
    } catch (e: unknown) {
      if (signal.aborted) throw e;
      if (one.signal.aborted || e instanceof TypeError) return null;
      throw e;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }, [1500, 4000]);
  if (!res && gateway) return gateway;
  if (!res) {
    const why = hung > 0 ? `${hung}× keine Antwort in ${ROOT_SITE_ASK_MS / 1000} s` : 'network';
    throw new Error(`${label}: no answer (${why}); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
  return res;
}
const rootHouse = scenarioOf({
  id: 'connection.root-house',
  // 3916: each of the two reads may take its three asks and the stall probe.
  timeoutMs: 60_000,
  async run(ctx) {
    const slug = await ctx.step('root', async () => {
      const res = await fetchRootSite('/public-root', { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { slug?: unknown };
      const s = typeof body.slug === 'string' ? extractSlug(body.slug) : null;
      if (!s) throw new Error(`no house on the root (slug ${JSON.stringify(body.slug ?? null)})`);
      return s;
    });
    await ctx.step('house', async () => {
      const res = await fetchRootSite(`/public-space/${encodeURIComponent(slug)}`, { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${slug}`);
      const body = (await res.json()) as { space?: unknown };
      if (!body.space) throw new Error(`no house behind ${slug}`);
    });
  },
});

/**
 * 3400 (cards 6.73, 0.1.104): the root house comes from its node on KZ —
 * nginx passes its data and its report door there (3400br). The page data must
 * carry the node's signature and it must hold (`verifyNodeProof`, the check a
 * kept report and the check page make), and `POST /report` must reach the
 * node: a body that is no JSON gets the node's own `bad_body`, so nothing is
 * stored and nobody is told. Read from the live root like root-house.
 */
const rootNodePage = scenarioOf({
  id: 'connection.root-node-page',
  // 3953: three reads of the live root (two in „page", one in „report"),
  // each may take its three asks and the stall probe (3916) — at 30 s the
  // scenario's own timeout cut a stall off before the read could name it.
  timeoutMs: 90_000,
  async run(ctx) {
    const data = await ctx.step('page', async () => {
      const root = await fetchRootSite('/public-root', { cache: 'no-store' }, ctx.signal);
      if (!root.ok) throw new Error(`/public-root HTTP ${root.status}`);
      const named = (await root.json()) as { slug?: unknown };
      const slug = typeof named.slug === 'string' ? extractSlug(named.slug) : null;
      if (!slug) throw new Error(`no house on the root (slug ${JSON.stringify(named.slug ?? null)})`);
      const res = await fetchRootSite(`/public-space/${encodeURIComponent(slug)}`, { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${slug}`);
      return (await res.json()) as PageData;
    });
    await ctx.step('proof', async () => {
      const ok = await verifyNodeProof(data);
      if (ok === null) throw new Error('the page carries no node signature — not served by its node');
      if (!ok) throw new Error(`the signature of ${data.node_proof?.node_id ?? '?'} does not hold`);
    });
    await ctx.step('report', async () => {
      const res = await fetchRootSite('/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'testlauf',
      }, ctx.signal);
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.status !== 400 || body?.error !== 'bad_body') throw new Error(`HTTP ${res.status} ${JSON.stringify(body)} — not the node's report door`);
    });
  },
});

/**
 * 3791 (card 6.54): subscribing to a house's calendar — the subscriber's half.
 * The founder copies `<page address>/calendar.ics` from „Kalender-Abo"; a
 * calendar app fetches it from the house's NODE, never from us. Read on the
 * root house „Aregoland", whose page comes from its node on KZ: the address
 * must answer from the node — the calendar itself (BEGIN:VCALENDAR), or, while
 * its „Termine" block is off, the node's own `not_found`. And our server's old
 * address is gone — 404 since 3791q (410 before it, while a server of the
 * first step still runs): nothing of a house's calendar lies with us any more.
 */
const rootNodeCalendar = scenarioOf({
  id: 'connection.root-node-calendar',
  // 3954: two reads (the node's calendar, our old address), each may take
  // its three asks and the stall probe (3916) — at 30 s a stall in „node"
  // left nothing for „old-gone", and the bare fetch there could hang the run.
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('node', async () => {
      const res = await fetchRootSite('/calendar.ics', { cache: 'no-store' }, ctx.signal);
      if (res.status === 200) {
        const text = await res.text();
        if (!text.startsWith('BEGIN:VCALENDAR')) throw new Error(`HTTP 200 but no calendar (${JSON.stringify(text.slice(0, 40))})`);
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.status !== 404 || body?.error !== 'not_found') throw new Error(`HTTP ${res.status} ${JSON.stringify(body)} — not the node's calendar`);
    });
    await ctx.step('old-gone', async () => {
      const res = await fetchUntilAnswered(apiUrl(`/spaces/aregoland/calendar.ics?token=${'0'.repeat(32)}`), '/spaces/aregoland/calendar.ics', { cache: 'no-store' }, ctx.signal);
      if (res.status !== 404 && res.status !== 410) throw new Error(`HTTP ${res.status} — our old calendar address still answers`);
    });
  },
});

/**
 * 3510al (card 6.73): pairing a house node — the app's half. A phone has no
 * node at hand, so this device plays one with a throwaway key: it registers a
 * node code at the server (`/code`, kind `node1`, the info sealed with the
 * code, as `daemon/pairing.js` does) and redeems it the way „Hinzufügen" does
 * (`redeemNodePairCode`): the key half must fit and the sealed token must come
 * back. A code registered under ANOTHER key than its second half names must be
 * refused. Nothing is proposed; no house is touched.
 */
const NODE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
async function throwawayNodeKey(): Promise<{ jwk: JsonWebKey; deviceId: string }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const jwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  return { jwk, deviceId: await deriveDeviceIdFromJwk(jwk) };
}
async function registerNodeCode(key: { jwk: JsonWebKey; deviceId: string }, token: string, signal: AbortSignal): Promise<string> {
  const payload = btoa(JSON.stringify({ v: 'node1', deviceId: key.deviceId, publicKeyJwk: key.jwk }));
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = Array.from(bytes, (b) => NODE_CODE_ALPHABET[b % NODE_CODE_ALPHABET.length]).join('');
    const sealed = await encryptStringWithCode(code, JSON.stringify({ kind: 'house-node', node_kind: 'main', name: 'Testlauf', token }));
    // 3632: a short network gap („Load failed" on the Mac) is no finding about
    // pairing — the same code is sent again after a pause; had the first one
    // arrived after all, the 409 draws a fresh one. 3952: a POST that never
    // answers (the iPhone's HTTP standing still, 26.10) held the whole step
    // until the scenario's timeout — each ask is given up after its time and
    // a lasting stall is named with the health probe (3917).
    const res = await fetchUntilAnswered(apiUrl('/code'), '/code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, payload, sealed }),
    }, signal);
    if (res.status === 409) continue;
    if (!res.ok) throw new Error(`/code HTTP ${res.status}`);
    return code;
  }
  throw new Error('no free code after five tries');
}
const nodePairingCode = scenarioOf({
  id: 'connection.node-pairing-code',
  // 3952: two registrations, each up to three asks of ROOT_SITE_ASK_MS.
  timeoutMs: 60_000,
  async run(ctx) {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    const key = await throwawayNodeKey();
    const code = await ctx.step('register', () => registerNodeCode(key, token, ctx.signal));
    await ctx.step('redeem', async () => {
      const r = await redeemNodePairCode(code + await nestKeyHalf(key.jwk, code));
      if (r.kind !== 'ok') throw new Error(`redeem answered ${r.kind}`);
      if (r.info.token !== token || r.info.deviceId !== key.deviceId) throw new Error('the code came back with another node');
    });
    await ctx.step('foreign-key', async () => {
      const other = await throwawayNodeKey();
      const code2 = await registerNodeCode(other, token, ctx.signal);
      const r = await redeemNodePairCode(code2 + await nestKeyHalf(key.jwk, code2));
      if (r.kind !== 'mismatch') throw new Error(`a code under another key answered ${r.kind}, not mismatch`);
    });
  },
});

/**
 * 5357 (card 10.87): the Nest take-over by code — which Code S turns „Nest
 * hinzufügen" into „Dein Nest übernehmen", and which devices that dialog
 * offers to sign off. Reads only: nothing is linked, paired or signed off — a
 * test device must never sign off the rig's other devices; the sign-off is the
 * device list's one way (removeOtherDevices), walked by hand in P272.
 *  - `rule`: the rule on a made-up list — only a storage device of the list is
 *    a take-over, and the offer is every other person device, never this one,
 *    never a Nest;
 *  - `foreign`: a Nest key outside the account is no take-over (first pairing);
 *  - `own`: the account's own Nest is one, and the offer is exactly the other
 *    person devices of the real device list (skipped without a Nest).
 */
const nestTakeover = scenarioOf({
  id: 'connection.nest-takeover',
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const same = (a: string, b: string) => a === b;
      const list = [
        { deviceId: 'ich', isStorageDevice: false },
        { deviceId: 'handy', isStorageDevice: false },
        { deviceId: 'nest', isStorageDevice: true },
        { deviceId: 'nest2', isStorageDevice: true },
      ];
      const offer = takeoverDeviceIds(list, 'ich', 'nest', same);
      if (JSON.stringify(offer) !== '["handy"]') throw new Error(`angeboten: ${JSON.stringify(offer)} statt ["handy"]`);
      if (takeoverDeviceIds(list, 'ich', 'fremd', same) !== null) throw new Error('ein fremdes Nest galt als Übernahme');
      if (takeoverDeviceIds(list, 'ich', 'handy', same) !== null) throw new Error('ein Personen-Gerät galt als Nest');
    });
    await ctx.step('foreign', async () => {
      const key = await throwawayNodeKey();
      const got = await nestTakeoverFor(key.deviceId);
      if (got !== null) throw new Error('ein Nest außerhalb des Kontos wurde zur Übernahme angeboten');
    });
    const me = loadIdentity()?.deviceId;
    const snap = await readOwnClusterDevices();
    if (!me || snap.self !== 'listed') throw new Error(`Geräte-Liste nicht lesbar (${snap.self})`);
    const nest = snap.devices.find((d) => d.isStorageDevice);
    if (!nest) { ctx.skip('own', 'kein Nest in diesem Konto'); return; }
    await ctx.step('own', async () => {
      const got = await nestTakeoverFor(nest.deviceId);
      if (!got) throw new Error('das eigene Nest galt nicht als Übernahme');
      const want = snap.devices.filter((d) => !d.isStorageDevice && d.deviceId !== me).map((d) => d.deviceId).sort();
      const offered = got.map((d) => d.deviceId).sort();
      if (JSON.stringify(offered) !== JSON.stringify(want)) throw new Error(`angeboten ${offered.length}, erwartet ${want.length} Geräte`);
      ctx.figures?.({ offered: offered.length });
    });
  },
});

/**
 * 5582 (card 6.73 „The house line address list"): a member takes a node's
 * house line address only when the node key the house's grant names signed
 * exactly it. There is no test node rig (Aras 3299at), so this device plays
 * the node with a throwaway key: its own account key grants that key for a
 * made-up house in memory (never stored, never sent), the throwaway key signs
 * `canonicalNodeHouseLineString(node, url)` as daemon/ws-client.js does, and
 * the core's `verifyNodeHouseLines` must give back exactly that address. The
 * same signature under a swapped address, and the address signed by another
 * key, must give no line. Nothing leaves the device.
 */
const houseLineCheck = scenarioOf({
  id: 'connection.house-line-check',
  timeoutMs: 20_000,
  async run(ctx) {
    const { createNodeGrant } = await import('@/app/lib/node-grant');
    const { canonicalNodeHouseLineString, verifyNodeHouseLines } = await import('@/app/lib/node-olm-bundle');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('this device has no identity');
    if (requiresTouchToSign(me)) {
      for (const name of ['sign', 'check', 'forged']) ctx.skip(name, 'this identity signs only with a touch — no grant without one');
      return;
    }
    const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
    const nodeKey = async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
      return { jwk: { kty: full.kty, crv: full.crv, x: full.x, y: full.y }, privateKey: pair.privateKey };
    };
    const signWith = async (key: CryptoKey, data: string) => {
      const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
      return btoa(String.fromCharCode(...new Uint8Array(sig)));
    };
    const spaceId = `testlauf-hauslinie-${newNonce()}`;
    const nodeId = `node-${hex(12)}`;
    const url = `wss://testlauf-${hex(6)}.example:8443`;
    const node = await nodeKey();
    const { space, sig } = await ctx.step('sign', async () => {
      const grant = await createNodeGrant({ spaceId, founderId: me.deviceId, nodeId, nodeKeyJwk: node.jwk, active: true, allowTouch: false });
      if (!grant) throw new Error('this device signed no house grant for the node key (no account key or certificate?)');
      if (grant.node_id !== nodeId || grant.node_key_jwk.x !== node.jwk.x) throw new Error('the grant names another node or key');
      return { space: { id: spaceId, founderId: me.deviceId, nodeGrants: [grant] }, sig: await signWith(node.privateKey, canonicalNodeHouseLineString(nodeId, url)) };
    });
    await ctx.step('check', async () => {
      const lines = verifyNodeHouseLines(space, [{ id: nodeId, house_line: { url, sig } }]);
      if (lines.length !== 1 || lines[0].nodeId !== nodeId || lines[0].url !== url) throw new Error(`the signed address gave ${JSON.stringify(lines)}`);
    });
    await ctx.step('forged', async () => {
      const swapped = verifyNodeHouseLines(space, [{ id: nodeId, house_line: { url: `wss://testlauf-${hex(6)}.example:8443`, sig } }]);
      if (swapped.length) throw new Error(`a swapped address under the node's signature was taken: ${JSON.stringify(swapped)}`);
      const other = await nodeKey();
      const foreign = verifyNodeHouseLines(space, [{ id: nodeId, house_line: { url, sig: await signWith(other.privateKey, canonicalNodeHouseLineString(nodeId, url)) } }]);
      if (foreign.length) throw new Error(`an address signed by another key was taken: ${JSON.stringify(foreign)}`);
    });
  },
});

/**
 * 5645c (card 6.73 „The node's own frames over the house line", 6.136 the
 * node's Wünsche, 6.67 the page's reports): the house's node and a member
 * hand each other Wünsche packets, Olm messages and page reports straight
 * over the house line too (`house-node-line.ts`). There is no test node rig
 * (Aras 3299at), so this runs the app's half on a made-up house in memory —
 * nothing is stored, nothing leaves the device:
 *  - `no-line`: a house without an open line takes nothing on it — the packet
 *    keeps its server way (false), and so does an Olm message;
 *  - `stamp`: a Wünsche packet and a page report from a line are taken as the
 *    frames the server builds, stamped with the node at the other end of THAT
 *    line, never with the node the frame names; one naming another house, or
 *    a kind the node never writes to a member, is not taken; a page report for
 *    a house this device did not found is not kept;
 *  - `once`: the same frame over both ways is opened once, whichever came
 *    first; a repeat over the same way passes.
 */
const nodeFramesLine = scenarioOf({
  id: 'connection.node-frames-line',
  timeoutMs: 20_000,
  async run(ctx) {
    const lineFrames = await import('@/app/lib/house-node-line');
    const { applyIncomingPageReport } = await import('@/app/lib/page-reports');
    const nonce = newNonce();
    const spaceId = `testlauf-knotenrahmen-${nonce}`;
    const lineNode = `node-line-${nonce}`;
    await ctx.step('no-line', async () => {
      if (lineFrames.copyPacketToHouseLine(spaceId, lineNode, `enc-${nonce}`, 'wishes')) throw new Error('a packet went on a line of a house that has none');
      const body = JSON.stringify({ olm_message: { type: 1, body: `olm-${nonce}` } });
      if (lineFrames.copyOlmToHouseLine(spaceId, lineNode, loadIdentity()?.deviceId ?? '', body)) throw new Error('an Olm message went on a line of a house that has none');
    });
    await ctx.step('stamp', async () => {
      const wishes = lineFrames.nodeFrameFromLine(spaceId, lineNode, { type: 'node_wishes', space_id: spaceId, node_id: 'node-forged', enc: `w-${nonce}` });
      if (wishes?.type !== 'node_wishes' || wishes.node_id !== lineNode || wishes.enc !== `w-${nonce}`) throw new Error(`the Wünsche packet was taken as ${JSON.stringify(wishes)}`);
      const report = lineFrames.nodeFrameFromLine(spaceId, lineNode, { type: 'node_report', space_id: spaceId, node_id: 'node-forged', enc: `r-${nonce}` });
      if (report?.type !== 'node_report' || report.node_id !== lineNode) throw new Error(`the page report was taken as ${JSON.stringify(report)}`);
      if (lineFrames.nodeFrameFromLine(`${spaceId}-other`, lineNode, { type: 'node_report', space_id: spaceId, enc: 'x' })) throw new Error('a frame naming another house than the line\'s was taken');
      if (lineFrames.nodeFrameFromLine(spaceId, lineNode, { type: 'node_site', space_id: spaceId, enc: 'x' })) throw new Error('a kind the node never writes to a member was taken');
      if (await applyIncomingPageReport(report)) throw new Error('a page report for a house this device did not found was kept');
    });
    await ctx.step('once', async () => {
      const a = { type: 'node_wishes', enc: `once-a-${nonce}` };
      if (!lineFrames.nodeFramePasses('server', a) || lineFrames.nodeFramePasses('house', a)) throw new Error('the line\'s copy after the server\'s was opened again');
      const b = { type: 'node_report', enc: `once-b-${nonce}` };
      if (!lineFrames.nodeFramePasses('house', b) || lineFrames.nodeFramePasses('server', b)) throw new Error('the server\'s copy after the line\'s was opened again');
      const c = { type: 'node_olm_from', olm_message: { type: 1, body: `once-c-${nonce}` } };
      if (!lineFrames.nodeFramePasses('server', c) || !lineFrames.nodeFramePasses('server', c)) throw new Error('a repeat over the same way was dropped');
    });
  },
});

/**
 * 3500 (card 0.1.2): the accent as this device paints it. applyTheme() must
 * have written the chosen hue's pair from `ACCENT_L`, and the pairs 0.1.2
 * fits are measured the way the screen paints them — 8-bit channels, the
 * soft tint composited over the ground and rounded again. A 1×1 canvas does
 * exactly that with the colours the webview resolves here, so this checks the
 * device's own engine in its current appearance and ground tint, not float
 * math: `text-accent` on `bg-accent-soft` over all three grounds, and
 * `accent-fg` on `bg-accent`, each at least 4.5.
 */
const ACCENT_GROUNDS = ['--background', '--surface', '--surface-2'] as const;

function paintedPixel(ctx2d: CanvasRenderingContext2D, layers: readonly string[]): [number, number, number] {
  ctx2d.clearRect(0, 0, 1, 1);
  for (const fill of layers) {
    ctx2d.fillStyle = fill;
    ctx2d.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx2d.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

function contrastRatio(a: readonly number[], b: readonly number[]): number {
  const lum = (c: readonly number[]) => {
    const [r, g, bl] = c.map((v) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * 3529: the Android device back follows the in-app back. The shell hands the
 * press to `window.__aregolandDeviceBack`; this runs that same router in this
 * device's bundle against a probe surface laid over everything: with a back
 * arrow it presses the arrow and keeps the press, without one it answers false
 * (the app leaves). The key press itself is the checklist's part.
 */
const deviceBack = scenarioOf({
  id: 'connection.device-back',
  timeoutMs: 10_000,
  async run(ctx) {
    const router = await ctx.step('router', async () => {
      const fn = window.__aregolandDeviceBack;
      if (typeof fn !== 'function') throw new Error('window.__aregolandDeviceBack is not installed');
      return fn;
    });
    const probe = (withArrow: boolean) => {
      const surface = document.createElement('div');
      surface.className = 'inset-visible';
      surface.style.zIndex = '2147483000';
      let pressed = false;
      if (withArrow) {
        const arrow = document.createElement('button');
        arrow.setAttribute('data-device-back', '');
        arrow.textContent = '←';
        arrow.addEventListener('click', () => { pressed = true; });
        surface.appendChild(arrow);
      }
      document.body.appendChild(surface);
      try {
        return { answer: router(), pressed };
      } finally {
        surface.remove();
      }
    };
    // 5220: an open overlay layer (a dialog the device still shows) takes the
    // press before any surface — the probe would never be reached, and the
    // router would close that real dialog. Wait for it to go; if it stays, name it
    // and leave it open.
    const layerGone = async () => {
      const end = Date.now() + 6_000;
      for (;;) {
        const layer = topOverlayForBack();
        if (!layer) return;
        if (Date.now() > end || ctx.signal.aborted) {
          const c = layer.container;
          const name = c
            ? (c.getAttribute('aria-label') || c.getAttribute('data-screen') || c.getAttribute('role') || c.tagName.toLowerCase())
              + (c.textContent ? ` „${c.textContent.trim().slice(0, 60)}"` : '')
            : 'a layer without a box';
          throw new Error(`a dialog stayed open for 6 s, the router would press it instead of the probe: ${name}`);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    };
    await ctx.step('arrow', async () => {
      await layerGone();
      const r = probe(true);
      if (!r.pressed) throw new Error('the router did not press the back arrow (is a dialog open?)');
      if (r.answer !== true) throw new Error(`the router pressed the arrow but answered ${String(r.answer)} — the app would leave`);
    });
    await ctx.step('leave', async () => {
      await layerGone();
      const r = probe(false);
      if (r.answer !== false) throw new Error(`a surface without a way back answered ${String(r.answer)} — the app would never leave`);
    });
  },
});

/**
 * 3527 (card 9.9): the price view in Geld — what the tiles show is derived
 * from the price constants, and the buy button names the chosen plan in this
 * device's language and number format. Example only: nothing is bought,
 * nothing leaves the device.
 */
const moneyPrices = scenarioOf({
  id: 'connection.money-prices',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('plans', async () => {
      // 3642v: card 9 lives in the core's cards module (card 0.134.5).
      await whenCards();
      const shown = PRICE_PLANS.map((p) => `${p.months}:${formatEuro(p.cents)}:${formatEuro(centsPerMonth(p))}:${discountPercent(p)}`).join(' ');
      if (shown.replace(/[\u00a0\u202f]/g, ' ') !== '1:1,00 €:1,00 €:0 6:4,50 €:0,75 €:25 12:8,00 €:0,67 €:33') throw new Error(`tiles: ${shown}`);
      if (BEST_PRICE_PLAN !== '12' || DEFAULT_PRICE_PLAN !== '12') throw new Error(`best ${BEST_PRICE_PLAN}, default ${DEFAULT_PRICE_PLAN}`);
    });
    await ctx.step('button', async () => {
      const plan = PRICE_PLANS.find((p) => p.id === DEFAULT_PRICE_PLAN)!;
      const label = i18n.t('money.pricesBuy', { price: formatEuro(plan.cents), period: i18n.t('money.pricesMonths', { count: plan.months }) });
      if (label.startsWith('money.') || !label.includes(formatEuro(plan.cents)) || !label.includes('12')) throw new Error(`buy button: ${label}`);
    });
  },
});

/**
 * 3730d (card 9, 9.3/9.4): the Geld area's transfer code, which runs in the
 * core's cards module since 3730 — the own donation code is built to the exact
 * eleven EPC lines, reads back as our own account, a foreign code (instant
 * transfer, CRLF, an amount) reads as foreign, and a text that is no code
 * reads as none. Nothing is sent, nothing stored.
 */
const moneyGiroCode = scenarioOf({
  id: 'connection.money-girocode',
  timeoutMs: 15_000,
  async run(ctx) {
    // Card 9 lives in the core's cards module (card 0.134.5).
    await whenCards();
    const purpose = i18n.t('money.purposeValue');
    const code = buildEpcPayload(DONATION_RECIPIENT, DONATION_IBAN, purpose);
    await ctx.step('build', async () => {
      const want = ['BCD', '002', '1', 'SCT', '', DONATION_RECIPIENT, DONATION_IBAN.replace(/\s+/g, ''), '', '', '', purpose].join('\n');
      if (code !== want) throw new Error(`donation code: ${JSON.stringify(code)}`);
    });
    await ctx.step('own', async () => {
      const t = parseEpcPayload(code);
      if (!t || t.iban !== DONATION_IBAN.replace(/\s+/g, '') || t.recipient !== DONATION_RECIPIENT || t.purpose !== purpose) throw new Error(`read back: ${JSON.stringify(t)}`);
      if (!isOwnDonationIban(t.iban, DONATION_IBAN)) throw new Error('own donation code not recognised as ours');
    });
    await ctx.step('foreign', async () => {
      const foreign = ['bcd', '002', '1', ' inst ', 'COBADEFFXXX', ' Erika Mustermann ', 'de89 3704 0044 0532 0130 00', 'EUR12.34', '', '', 'Miete', 'Notiz'].join('\r\n');
      const t = parseEpcPayload(foreign);
      if (!t || t.iban !== 'DE89370400440532013000' || t.recipient !== 'Erika Mustermann' || t.amount !== 'EUR12.34' || t.bic !== 'COBADEFFXXX' || t.purpose !== 'Miete') throw new Error(`foreign code: ${JSON.stringify(t)}`);
      if (isOwnDonationIban(t.iban, DONATION_IBAN)) throw new Error('a foreign account counted as ours');
    });
    await ctx.step('none', async () => {
      for (const raw of ['Einkaufsliste: Brot, Milch', code.replace('SCT', 'XYZ'), code.split('\n').slice(0, 10).join('\n')]) {
        const t = parseEpcPayload(raw);
        if (t !== null) throw new Error(`no code read as one: ${JSON.stringify(raw)} → ${JSON.stringify(t)}`);
      }
    });
  },
});

/**
 * 385j (card 8.8/8.11): this device's choice of Entdecken categories. A hidden
 * and a moved category read back as chosen, the change is announced so an open
 * Entdecken updates at once, and the device's own choice is put back after.
 * Nothing leaves the device.
 */
const discoverCategories = scenarioOf({
  id: 'connection.discover-categories',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const before = loadDiscoverCategoryPrefs();
    await ctx.step('gate', async () => {
      const blocked = isScreenFskBlocked('discover');
      const shown = shownDiscoverCategories(before);
      if (blocked) {
        if (shown !== null) throw new Error(`below 18 Entdecken would show ${shown.map((p) => p.id).join(',') || 'an empty list'}`);
        return;
      }
      const want = before.filter((p) => p.visible).map((p) => p.id).join(',');
      const got = shown?.map((p) => p.id).join(',') ?? 'nothing';
      if (got !== want) throw new Error(`from 18 Entdecken shows ${got}, the device's choice is ${want}`);
    });
    let announced = 0;
    const count = () => { announced++; };
    window.addEventListener(DISCOVER_CATEGORIES_EVENT, count);
    try {
      await ctx.step('stored', async () => {
        const politik = before.find((p) => p.id === 'politik');
        if (!politik) throw new Error(`no Politik among ${before.map((p) => p.id).join(',')}`);
        const rest = before.filter((p) => p.id !== 'politik').map((p) => (p.id === 'travel' ? { ...p, visible: false } : p));
        saveDiscoverCategoryPrefs([politik, ...rest]);
        const read = loadDiscoverCategoryPrefs();
        if (read[0]?.id !== 'politik') throw new Error(`Politik moved first, read back first: ${read[0]?.id}`);
        if (read.find((p) => p.id === 'travel')?.visible !== false) throw new Error('Reisen hidden, read back visible');
        if (read.length !== before.length) throw new Error(`${before.length} categories saved, ${read.length} read back`);
      });
      await ctx.step('live', async () => {
        if (announced < 1) throw new Error('the save was not announced — an open Entdecken would not update');
      });
    } finally {
      window.removeEventListener(DISCOVER_CATEGORIES_EVENT, count);
      if (isDefaultDiscoverCategoryPrefs(before)) resetDiscoverCategoryPrefs();
      else saveDiscoverCategoryPrefs(before);
    }
  },
});

/**
 * 3733d (card 3, whole card): the start page's stored choices run in the
 * core's start module (card 0.134.5) — this device's tile order and
 * visibility, the column count and its own start screen read back as saved,
 * each change is announced so an open start page follows at once, a stored
 * start screen opens only through the tile gate, an old name means its screen
 * of today, and a name every JavaScript object inherits (`constructor`) leads
 * to the start page, nowhere else. Everything is put back as it was; nothing
 * leaves the device.
 */
const dashboard = scenarioOf({
  id: 'connection.dashboard',
  timeoutMs: 10_000,
  async run(ctx) {
    const device = loadIdentity()?.deviceId ?? '';
    const tilesBefore = loadDashboardTilePrefs();
    const tilesStored = readLocal(DASHBOARD_TILES_PREFIX + device) !== null;
    const colsBefore = loadDashboardColumns();
    const colsStored = readLocal(DASHBOARD_COLUMNS_PREFIX + device) !== null;
    const startBefore = savedStartScreen();
    let tilesAnnounced = 0;
    let colsAnnounced = 0;
    const countTiles = () => { tilesAnnounced++; };
    const countCols = () => { colsAnnounced++; };
    window.addEventListener(DASHBOARD_TILES_EVENT, countTiles);
    window.addEventListener(DASHBOARD_COLUMNS_EVENT, countCols);
    try {
      await ctx.step('tiles', async () => {
        if (!device) throw new Error('no identity on this device — the start page stores per device');
        if (tilesBefore.length < 2) throw new Error(`only ${tilesBefore.length} tiles on the start page`);
        const last = tilesBefore[tilesBefore.length - 1];
        const hidden = tilesBefore[0].id;
        const rest = tilesBefore.slice(0, -1).map((p) => (p.id === hidden ? { ...p, visible: false } : p));
        saveDashboardTilePrefs([last, ...rest]);
        const read = loadDashboardTilePrefs();
        if (read[0]?.id !== last.id) throw new Error(`${last.id} moved first, read back first: ${read[0]?.id}`);
        if (read.find((p) => p.id === hidden)?.visible !== false) throw new Error(`${hidden} hidden, read back visible`);
        if (read.length !== tilesBefore.length) throw new Error(`${tilesBefore.length} tiles saved, ${read.length} read back`);
        if (tilesAnnounced < 1) throw new Error('the save was not announced — an open start page would not follow');
      });
      await ctx.step('columns', async () => {
        const other = colsBefore === 2 ? 3 : 2;
        saveDashboardColumns(other);
        const read = loadDashboardColumns();
        if (read !== other) throw new Error(`${other} columns saved, ${read} read back`);
        if (colsAnnounced < 1) throw new Error('the column count was not announced');
      });
      await ctx.step('start', async () => {
        if (!saveStartScreen('calendar')) throw new Error('the start screen „calendar" did not land in the store');
        if (storedStartScreen() !== 'calendar') throw new Error(`stored „calendar", read back ${String(storedStartScreen())}`);
        const atBoot = startScreenAtBoot(isTileReachable);
        const want = isTileReachable('calendar') ? 'calendar' : 'dashboard';
        if (atBoot.screen !== want) throw new Error(`the start with this device's gate opens ${atBoot.screen}, the gate says ${want}`);
        const shut = startScreenAtBoot(() => false);
        if (shut.screen !== 'dashboard' || shut.chosen) throw new Error(`with every tile shut the start opens ${shut.screen}`);
      });
      await ctx.step('names', async () => {
        saveStartScreen('community');
        if (storedStartScreen() !== 'spaces') throw new Error(`the old name „community" reads as ${String(storedStartScreen())}, not „spaces"`);
        saveStartScreen('constructor');
        const odd = startScreenAtBoot(() => true);
        if (odd.screen !== 'dashboard' || odd.chosen) throw new Error(`a stored „constructor" opens ${odd.screen}`);
        if (savedStartScreen() !== 'constructor') throw new Error(`a stored „constructor" was written over with ${String(savedStartScreen()).slice(0, 40)}`);
      });
    } finally {
      window.removeEventListener(DASHBOARD_TILES_EVENT, countTiles);
      window.removeEventListener(DASHBOARD_COLUMNS_EVENT, countCols);
      if (tilesStored) saveDashboardTilePrefs(tilesBefore);
      else resetDashboardTilePrefs();
      if (colsStored) saveDashboardColumns(colsBefore);
      else {
        dropLocal(DASHBOARD_COLUMNS_PREFIX + device);
        window.dispatchEvent(new CustomEvent(DASHBOARD_COLUMNS_EVENT));
      }
      if (startBefore === null) dropLocal(START_SCREEN_KEY);
      else saveStartScreen(startBefore);
    }
  },
});

/**
 * 4872 (card 0.17, 2.4.35): after a restart the app opens what the setting
 * „Startseite" names, never the last place. The remembered place carries the
 * mark of the run that wrote it (sessionStorage — it survives a reload, not a
 * new process); a place from another run is dropped and the setting decides,
 * a place from this run (a reload) comes back. Everything is put back as it
 * was; nothing leaves the device.
 */
const startAfterRestart = scenarioOf({
  id: 'connection.start-after-restart',
  timeoutMs: 10_000,
  async run(ctx) {
    const spotBefore = readLocal(SPOT_KEY);
    const startBefore = savedStartScreen();
    try {
      await ctx.step('mark', async () => {
        rememberScreen({ screen: 'menschen' });
        let mark: string | null = null;
        try { mark = sessionStorage.getItem(RUN_MARK_KEY); } catch { /* no sessionStorage: no mark */ }
        if (!mark) throw new Error('no run mark in sessionStorage — the place could never come back after a reload');
        const stored = JSON.parse(readLocal(SPOT_KEY) ?? '{}') as { run?: string; screen?: string };
        if (stored.screen !== 'menschen') throw new Error(`remembered „menschen", stored ${String(stored.screen)}`);
        if (stored.run !== mark) throw new Error('the remembered place does not carry this run\'s mark');
      });
      await ctx.step('reload', async () => {
        const spot = readSpot();
        if (spot?.screen !== 'menschen') throw new Error(`a reload in the same run opens ${spot?.screen ?? 'the setting'}, not the place „menschen"`);
      });
      await ctx.step('restart', async () => {
        if (!saveStartScreen('calendar')) throw new Error('the start screen „calendar" did not land in the store');
        writeLocal(SPOT_KEY, JSON.stringify({ screen: 'menschen', at: Date.now(), run: 'an-earlier-run' }));
        const spot = readSpot();
        if (spot !== null) throw new Error(`a place from an earlier run came back after a restart: ${spot.screen}`);
        if (readLocal(SPOT_KEY) !== null) throw new Error('the place from an earlier run was not cleared');
        writeLocal(SPOT_KEY, JSON.stringify({ screen: 'menschen', at: Date.now() }));
        if (readSpot() !== null) throw new Error('a place without a run mark (written before 4872) came back');
        const atBoot = startScreenAtBoot(isTileReachable);
        const want = isTileReachable('calendar') ? 'calendar' : 'dashboard';
        if (atBoot.screen !== want) throw new Error(`the restart opens ${atBoot.screen}, the setting says ${want}`);
      });
    } finally {
      if (spotBefore === null) forgetSpot();
      else { writeLocal(SPOT_KEY, spotBefore); readSpot(); }
      if (startBefore === null) dropLocal(START_SCREEN_KEY);
      else saveStartScreen(startBefore);
    }
  },
});

/**
 * 3732d (card 12): the diary as this device's core keeps it (cards module,
 * 0.134.5). An entry is written — title trimmed, the place only its name, the
 * local day — reads back, and is deleted again; the look back „An diesem Tag"
 * and the mood week answer on a made-up list; an own daily question is added
 * and removed, the questions switch put back as it was. The one entry it
 * writes is gone at the end; between own devices it travels and its delete
 * follows, as any entry's does.
 */
function diaryDay(d: Date, years: number, days = 0): string {
  const x = new Date(d.getFullYear() - years, d.getMonth(), d.getDate() - days);
  return todayYmd(x);
}

function madeUpEntry(id: string, date: string, mood: DiaryMood | null, updatedAt: string): DiaryEntry {
  return { id, date, text: id, mood, photos: [], voices: [], createdAt: updatedAt, updatedAt };
}

const diary = scenarioOf({
  id: 'connection.diary',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    let id = '';
    try {
      await ctx.step('write', async () => {
        const place = { name: 'Testort', lat: 52.5, lon: 13.4 };
        const entry = saveDiaryEntry({ title: '  Testlauf  ', text: `Testlauf ${nonce}`, mood: 4, place });
        if (!entry) throw new Error('the entry lies nowhere');
        id = entry.id;
        if (entry.title !== 'Testlauf') throw new Error(`title ${JSON.stringify(entry.title)}`);
        if (entry.date !== todayYmd()) throw new Error(`day ${entry.date}, today is ${todayYmd()}`);
        if (JSON.stringify(entry.place) !== '{"name":"Testort"}') throw new Error(`place kept ${JSON.stringify(entry.place)}`);
      });
      await ctx.step('read', async () => {
        const found = loadDiaryEntries().find((e) => e.id === id);
        if (!found) throw new Error('the entry does not read back');
        if (found.text !== `Testlauf ${nonce}` || found.mood !== 4) throw new Error(`read back ${JSON.stringify({ text: found.text, mood: found.mood })}`);
      });
      const now = new Date();
      await ctx.step('lookback', async () => {
        const at = '2020-01-01T00:00:00.000Z';
        const list = [
          madeUpEntry('a', diaryDay(now, 1), 3, at),
          madeUpEntry('b', diaryDay(now, 2), 2, at),
          madeUpEntry('c', diaryDay(now, 1, 1), 1, at),
          madeUpEntry('d', diaryDay(now, 0), 5, at),
        ];
        const hits = entriesOnThisDay(list, now).map((m) => `${m.yearsAgo}:${m.entry.id}`).sort().join(' ');
        if (hits !== '1:a 2:b') throw new Error(`„An diesem Tag" shows ${hits || 'nothing'}`);
      });
      await ctx.step('mood', async () => {
        const list = [
          madeUpEntry('old', diaryDay(now, 0), 1, '2020-01-01T00:00:00.000Z'),
          madeUpEntry('new', diaryDay(now, 0), 5, '2020-01-02T00:00:00.000Z'),
          madeUpEntry('two', diaryDay(now, 0, 2), 3, '2020-01-01T00:00:00.000Z'),
          madeUpEntry('far', diaryDay(now, 0, 9), 2, '2020-01-01T00:00:00.000Z'),
        ];
        const week = moodWeek(list, now);
        if (week.length !== 7) throw new Error(`${week.length} days, not 7`);
        const last = week[week.length - 1];
        if (last.date !== diaryDay(now, 0) || last.mood !== 5) throw new Error(`today ${JSON.stringify(last)}`);
        const shown = week.map((d) => d.mood ?? '-').join('');
        if (shown !== '----3-5') throw new Error(`week ${shown}`);
      });
      await ctx.step('questions', async () => {
        const before = loadDiarySettings();
        try {
          if (!setDiaryQuestionsEnabled(!before.questionsEnabled)) throw new Error('the switch lies nowhere');
          if (loadDiarySettings().questionsEnabled === before.questionsEnabled) throw new Error('the switch did not change');
          const text = `Testlauf ${nonce}`;
          const added = addDiaryQuestion(`  ${text}  `);
          const asked = loadDiarySettings().questions;
          if (before.questions.length >= MAX_DIARY_QUESTIONS) {
            if (added || asked.length > MAX_DIARY_QUESTIONS) throw new Error(`a question past ${MAX_DIARY_QUESTIONS} was taken`);
            return;
          }
          const mine = asked.find((q) => q.text === text);
          if (!added || !mine) throw new Error('the question was not added');
          if (!removeDiaryQuestion(mine.id) || loadDiarySettings().questions.some((q) => q.id === mine.id)) throw new Error('the question did not go');
        } finally {
          for (const q of loadDiarySettings().questions) if (q.text.includes(nonce)) removeDiaryQuestion(q.id);
          if (loadDiarySettings().questionsEnabled !== before.questionsEnabled) setDiaryQuestionsEnabled(before.questionsEnabled);
        }
        if (loadDiarySettings().questionsEnabled !== before.questionsEnabled) throw new Error('the questions switch did not come back as it was');
      });
      await ctx.step('delete', async () => {
        if (!(await deleteDiaryEntry(id))) throw new Error('the delete lies nowhere');
        if (loadDiaryEntries().some((e) => e.id === id)) throw new Error('the entry is still there');
        id = '';
      });
    } finally {
      if (id) await deleteDiaryEntry(id).catch(() => false);
    }
  },
});

/**
 * 3750d (card 13, also 3828l): the vault as this device's core keeps it
 * (cards module, 0.134.5). An entry with a 2FA code is written — name trimmed,
 * the password kept exactly as typed — reads back and is counted; its code is
 * the RFC 6238 one and the same as the browser extension's TypeScript copy
 * gives; the setup link reads back to the same account; the generator makes a
 * password of the asked length; editing takes the code off; a customer card
 * is kept with its barcode number without spaces; both are deleted again.
 * Nothing it writes stays; between own devices the entry and the card travel
 * and their deletes follow, as any entry's do.
 */
const RFC6238_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"

const vault = scenarioOf({
  id: 'connection.vault',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const name = `Testlauf ${nonce}`;
    const password = '  geheim mit Leerzeichen  ';
    const otp: OtpAccount = { secret: RFC6238_SECRET, account: 'test@aregoland.de', issuer: 'Testlauf', algorithm: 'SHA1', digits: 8, period: 30 };
    let id = '';
    let cardId = '';
    try {
      await ctx.step('write', async () => {
        const entry = addPasswordEntry({ name: `  ${name}  `, username: 'test', password, otp });
        if (!entry) throw new Error('the entry lies nowhere');
        id = entry.id;
        if (entry.name !== name) throw new Error(`name ${JSON.stringify(entry.name)}`);
        if (entry.password !== password) throw new Error('the password was not kept as typed');
        if (addPasswordEntry({ name: '   ' })) throw new Error('an entry without a name was taken');
      });
      await ctx.step('read', async () => {
        const found = getPasswordEntry(id);
        if (!found || found.otp?.secret !== RFC6238_SECRET) throw new Error('the entry does not read back with its code');
        const all = loadPasswordEntries();
        if (!hasOtpSecret(all, RFC6238_SECRET)) throw new Error('its 2FA key is not found in the vault');
        const n = countPasswordEntries(all);
        if (n.all !== all.length || n.codes < 1) throw new Error(`counted ${JSON.stringify(n)} for ${all.length}`);
      });
      await ctx.step('code', async () => {
        const at = 59_000;
        const got = otpCode(otp, at);
        if (got?.code !== '94287082' || got.left !== 1) throw new Error(`RFC 6238 at 59 s gives ${JSON.stringify(got)}`);
        const key = base32Decode(RFC6238_SECRET);
        const now = Date.now();
        const ext = key && (await totp(key, now, { algorithm: 'SHA1', digits: 6, period: 30 }));
        const mine = otpCode({ ...otp, digits: 6 }, now)?.code;
        if (!ext || mine !== ext) throw new Error(`core ${mine} and extension ${ext} differ`);
        if (otpCode({ ...otp, secret: 'nicht base32!' }, now) !== null) throw new Error('a broken key gave a code');
      });
      await ctx.step('link', async () => {
        const back = parseOtpauthUri(buildOtpauthUri(otp));
        if (!back.ok) throw new Error(`the setup link is refused: ${back.reason}`);
        if (back.account.secret !== otp.secret || back.account.issuer !== otp.issuer || back.account.digits !== 8) throw new Error(`read back ${JSON.stringify(back.account)}`);
        if (entryNameFor(back.account, 'Ohne Namen') !== 'Testlauf') throw new Error('the name from the link is not its issuer');
      });
      await ctx.step('generate', async () => {
        const pw = generatePassword({ ...GENERATOR_DEFAULTS, length: 24, symbols: false, avoidAmbiguous: true });
        if (!pw || pw.length !== 24) throw new Error(`generated ${pw === null ? 'nothing' : `${pw.length} characters`}`);
        if (/[^A-Za-z0-9]|[0O1lI]/.test(pw)) throw new Error('the generator used a left-out character');
        if (generatePassword({ ...GENERATOR_DEFAULTS, lower: false, upper: false, digits: false, symbols: false }) !== null) throw new Error('a password without any set was made');
      });
      await ctx.step('edit', async () => {
        const edited = updatePasswordEntry(id, { name, username: 'test', password });
        if (!edited || edited.otp) throw new Error('editing did not take the code off');
        if (getPasswordEntry(id)?.otp) throw new Error('the code is still stored');
      });
      await ctx.step('card', async () => {
        const code = normalizeCode('4006 3813 3393 1', 'barcode');
        if (!code || code.value !== '4006381333931') throw new Error(`barcode kept as ${JSON.stringify(code)}`);
        const card = addVaultCard({ name: `Karte ${nonce}`, code });
        if (!card) throw new Error('the card lies nowhere');
        cardId = card.id;
        if (getVaultCard(cardId)?.kind !== 'card') throw new Error('the card does not read back');
        if (!removeVaultCard(cardId) || getVaultCard(cardId)) throw new Error('the card did not go');
        cardId = '';
      });
      await ctx.step('delete', async () => {
        if (!removePasswordEntry(id)) throw new Error('the delete lies nowhere');
        if (getPasswordEntry(id)) throw new Error('the entry is still there');
        id = '';
      });
    } finally {
      if (cardId) removeVaultCard(cardId);
      if (id) removePasswordEntry(id);
    }
  },
});

/**
 * 3747e (card 2): the pairing guards and the vault fingerprint as this device's
 * core answers them (cards module, 0.134.5, moved in 3747). The typed short code
 * is brought into its form; a confirmation counts only with the proof over a
 * number remembered here, never over another, never for the other kind, never
 * once forgotten; the own device code reads back as the own device and a code
 * with a changed id is refused; a held anchor is found by its code only; the
 * vault fingerprint does not depend on the order of the identities. Nothing is
 * stored: the remembered number is forgotten again, the inbox emptied.
 */
function testIdentity(id: string): VaultIdentity {
  return { id, profile_root: `root-${id}`, account_secret: `secret-${id}`, recovery_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' }, nickname: id, created_at: '2020-01-01T00:00:00.000Z', hidden: false };
}

const pairingGuards = scenarioOf({
  id: 'connection.pairing-guards',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    await ctx.step('code', async () => {
      const code = newPairCode();
      if (code.length !== PAIR_CODE_LENGTH) throw new Error(`code ${code} has ${code.length} characters`);
      const typed = ` ${code.toLowerCase().split('').join(' ')} `;
      const got = normalizePairCode(typed);
      if (got !== code) throw new Error(`typed ${JSON.stringify(typed)} became ${JSON.stringify(got)}, not ${code}`);
    });
    await ctx.step('ack', async () => {
      const scanner = `aa${nonce}`;
      const target = `bb${nonce}`;
      const mine = newAckNonce();
      const other = newAckNonce();
      rememberAckNonce('device', target, mine);
      try {
        const proof = await ackProof(DEVICE_ADD_ACK_DOMAIN, mine, scanner, target);
        const foreign = await ackProof(DEVICE_ADD_ACK_DOMAIN, other, scanner, target);
        if (await judgeAck('device', scanner, target, proof) !== 'accept') throw new Error('the proof over the remembered number is refused');
        if (await judgeAck('device', scanner, target, foreign) !== 'reject') throw new Error('a proof over another number is taken');
        if (await judgeAck('device', scanner, target, undefined) !== 'reject') throw new Error('a confirmation without proof is taken');
        if (await judgeAck('nest', scanner, target, proof) !== 'reject') throw new Error('the device number counts for a nest');
        forgetAckNonce('device', target);
        if (await judgeAck('device', scanner, target, proof) !== 'reject') throw new Error('the number still counts after it was forgotten');
      } finally {
        forgetAckNonce('device', target);
      }
    });
    await ctx.step('device-code', async () => {
      const identity = loadIdentity();
      if (!identity) throw new Error('this device has no identity');
      const code = await buildDeviceAddQrPayload(identity);
      const read = await parseDeviceAddQrPayload(code);
      if (!read || read.deviceId !== identity.deviceId) throw new Error(`the own code reads as ${read?.deviceId ?? 'nothing'}`);
      const at = code.indexOf(identity.deviceId);
      const last = identity.deviceId.slice(-1);
      const changed = identity.deviceId.slice(0, -1) + (last === '0' ? '1' : '0');
      const forged = code.slice(0, at) + changed + code.slice(at + identity.deviceId.length);
      if (await parseDeviceAddQrPayload(forged)) throw new Error('a code with a changed id is taken');
    });
    await ctx.step('inbox', async () => {
      const inbox = new AnchorInbox();
      try {
        const code = newPairCode();
        inbox.add({ from: null, eudiHash: `testlauf-${nonce}`, accountSecret: null, guardianIds: [], ackNonce: null, pairCode: code });
        if (inbox.size !== 1 || !inbox.hasCoded || inbox.hasLegacy) throw new Error(`flags ${JSON.stringify({ size: inbox.size, coded: inbox.hasCoded, legacy: inbox.hasLegacy })}`);
        const hit = inbox.pick(code.toLowerCase());
        if (hit.kind !== 'match' || hit.anchor.eudiHash !== `testlauf-${nonce}`) throw new Error(`the own code finds ${hit.kind}`);
        const wrong = code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
        if (inbox.pick(wrong).kind !== 'no-match') throw new Error('another code finds the anchor');
      } finally {
        inbox.clear();
      }
      const left: number = inbox.size;
      if (left !== 0) throw new Error(`${left} anchors left after clear`);
    });
    await ctx.step('fingerprint', async () => {
      const base: RecoveryVault = { v: 1, eudi_hash: `testlauf-${nonce}`, account_secret: 'secret', guardian_ids: [], created_at: '2020-01-01T00:00:00.000Z' };
      const ab = await recoveryVaultFingerprint({ ...base, identities: [testIdentity('a1'), testIdentity('B2')] });
      const ba = await recoveryVaultFingerprint({ ...base, identities: [testIdentity('B2'), testIdentity('a1')] });
      const none = await recoveryVaultFingerprint(base);
      const later = await recoveryVaultFingerprint({ ...base, created_at: '2021-01-01T00:00:00.000Z' });
      if (ab !== ba) throw new Error('the fingerprint depends on the order of the identities');
      if (ab === none) throw new Error('the identities do not count');
      if (later !== none) throw new Error('the time of deposit changes the fingerprint');
    });
  },
});

/**
 * 3731d (card 14): Kochen as this device's core keeps it (cards module,
 * 0.134.5). A recipe is written and found again by its name, typed loosely; a
 * meal planned on it today shows the recipe's live name after a rename; the
 * calorie switch of Settings › Kochen goes over and comes back as it was; the
 * shared meals' rules keep only meals with a time and lay one daily block
 * „Essen" each. The recipe and the meal it writes are gone at the end; between
 * own devices they travel and their deletes follow, as any recipe's do.
 */
const cooking = scenarioOf({
  id: 'connection.cooking',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const name = `Testlauf ${nonce}`;
    let recipeId = '';
    let mealId = '';
    try {
      await ctx.step('recipe', async () => {
        const recipe = addRecipe({ name, ingredients: [], servings: 2 });
        if (!recipe) throw storeNotSaved('das Rezept', 'aregoland_recipes');
        recipeId = recipe.id;
        if (!loadRecipes().some((r) => r.id === recipeId)) throw new Error('the recipe does not read back');
        const found = findRecipeByName(loadRecipes(), `  ${name.toUpperCase()}  `);
        if (found?.id !== recipeId) throw new Error(`the name match found ${found ? JSON.stringify(found.name) : 'nothing'}`);
      });
      const today = todayIso();
      await ctx.step('plan', async () => {
        const meal = addMeal({ date: today, title: name, recipeId });
        if (!meal) throw new Error('the meal lies nowhere');
        mealId = meal.id;
        if (!getMealsForDay(today).some((m) => m.id === mealId)) throw new Error(`the meal is not on ${today}`);
      });
      await ctx.step('rename', async () => {
        const renamed = `${name} neu`;
        if (!updateRecipe(recipeId, { name: renamed })) throw new Error('the rename lies nowhere');
        const meal = getMealsForDay(today).find((m) => m.id === mealId);
        if (!meal) throw new Error('the meal went with the rename');
        const shown = mealDisplayName(meal, loadRecipes());
        if (shown !== renamed) throw new Error(`the plan shows ${JSON.stringify(shown)}, not the recipe's new name`);
      });
      await ctx.step('settings', async () => {
        const before = loadCookingSettings().kcal;
        try {
          if (!updateCookingSettings((s) => ({ ...s, kcal: !before }))) throw new Error('the switch lies nowhere');
          if (loadCookingSettings().kcal === before) throw new Error('the calorie switch did not change');
        } finally {
          if (loadCookingSettings().kcal !== before) updateCookingSettings((s) => ({ ...s, kcal: before }));
        }
        if (loadCookingSettings().kcal !== before) throw new Error('the calorie switch did not come back as it was');
        const made = normalizeCookingSettings({ kcal: true, stranger: 1 });
        if ('stranger' in made || made.kcal !== true || !Array.isArray(made.meals)) throw new Error(`a stored value is not made whole: ${JSON.stringify(Object.keys(made))}`);
      });
      await ctx.step('share', async () => {
        const meals = cleanMeals([{ name: 'Mittagessen', from: '12:00', to: '13:00' }, { name: 'Ohne Zeit' }, { from: '18:00', to: '19:00' }]);
        if (JSON.stringify(meals) !== '[{"name":"Mittagessen","from":"12:00","to":"13:00"}]') throw new Error(`the shared meals are ${JSON.stringify(meals)}`);
        const suggestion: MealSuggestion = { id: `s-${nonce}`, fromDeviceId: `d-${nonce}`, meals, sentAt: new Date().toISOString() };
        const blocks = suggestionBlocksPlan([], suggestion);
        if (blocks.length !== 1) throw new Error(`${blocks.length} blocks, not one`);
        const b = blocks[0];
        if (b.blockType !== 'meal' || b.startTime !== '12:00' || b.endTime !== '13:00' || b.daysOfWeek?.length !== 7) throw new Error(`the block is ${JSON.stringify(b)}`);
        if (suggestionBlocksPlan(blocks, suggestion).length !== 1) throw new Error('the same suggestion lays its blocks twice');
      });
      await ctx.step('delete', async () => {
        if (!removeMeal(mealId)) throw new Error('the meal delete lies nowhere');
        mealId = '';
        if (!removeRecipe(recipeId)) throw new Error('the recipe delete lies nowhere');
        if (loadRecipes().some((r) => r.id === recipeId)) throw new Error('the recipe is still there');
        recipeId = '';
      });
    } finally {
      if (mealId) removeMeal(mealId);
      if (recipeId) removeRecipe(recipeId);
    }
  },
});

/**
 * 5262 (card 14.2): the form „Neues Rezept" as this device keeps what it
 * writes. `units`: Meine Einheiten are plain words, unique case aside, none
 * by default; `amount`: number and unit split and join into one amount text,
 * an amount without a number loses nothing, a joined amount still scales;
 * `steps`: a recipe with a note on an ingredient and the minutes of a step is
 * stored and read back as written, the steps still plain texts; `words`: the
 * new texts are there, „Ein Schritt pro Zeile" is gone; `media` (5262j): a
 * photo and a video go into the sealed on-device store, read back as stored
 * and are deleted again; 5283h: the recipe carries them as further media and
 * at a step beside its minutes, and the ids the recipe page resolves are
 * found on this device. The recipe it writes
 * is gone at the end (it travels and its delete follows, as in
 * `connection.cooking`); the settings are only read.
 */
const cookingForm = scenarioOf({
  id: 'connection.cooking-form',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    let recipeId = '';
    try {
      await ctx.step('units', async () => {
        const n = normalizeCookingSettings({ units: [' Tasse ', 'tasse', '', 7, 'Becher'] });
        if (JSON.stringify(n.units) !== JSON.stringify(['Tasse', 'Becher'])) throw new Error(`own units read ${JSON.stringify(n.units)}`);
        if (normalizeCookingSettings({}).units.length !== 0) throw new Error('the defaults carry own units');
        if (!Array.isArray(loadCookingSettings().units)) throw new Error('the stored settings carry no list of units');
      });
      await ctx.step('amount', async () => {
        const a = splitAmount('1,5 EL');
        if (a.number !== '1,5' || a.unit !== 'EL') throw new Error(`„1,5 EL“ splits into ${JSON.stringify(a)}`);
        const free = splitAmount('eine Prise');
        if (free.number !== '' || free.unit !== 'eine Prise') throw new Error(`„eine Prise“ splits into ${JSON.stringify(free)}`);
        if (joinAmount('2', 'Tasse') !== '2 Tasse' || joinAmount('', '') !== '') throw new Error('number and unit do not join into one text');
        const scaled = scaleAmount(joinAmount('500', 'g'), 2);
        if (scaled !== '1 kg') throw new Error(`„500 g“ for twice the persons reads „${scaled}“`);
      });
      await ctx.step('steps', async () => {
        const r = addRecipe({
          name: `Testlauf ${newNonce()}`,
          ingredients: [{ id: 'i1', name: 'Linsen', amount: '250 g', note: 'rote' }],
          steps: ['Waschen.', 'Kochen.'],
          stepDetails: [{}, { minutes: 20 }],
        });
        if (!r) throw storeNotSaved('das Rezept', 'aregoland_recipes');
        recipeId = r.id;
        const back = getRecipe(recipeId);
        if (back?.ingredients[0]?.note !== 'rote' || back.ingredients[0].amount !== '250 g') throw new Error(`the ingredient reads ${JSON.stringify(back?.ingredients[0])}`);
        if (JSON.stringify(back.steps) !== JSON.stringify(['Waschen.', 'Kochen.'])) throw new Error(`the steps read ${JSON.stringify(back.steps)}`);
        if (back.stepDetails?.[1]?.minutes !== 20) throw new Error(`the minutes read ${JSON.stringify(back.stepDetails)}`);
        const cleared = updateRecipe(recipeId, { stepDetails: undefined });
        if (cleared?.stepDetails !== undefined) throw new Error('an edit without minutes keeps the old ones');
      });
      await ctx.step('media', async () => {
        const { putRecipeMedia, getRecipeMediaPicture, getRecipeMedia, deleteRecipeMedia, newRecipeMediaId } = await import('@/app/lib/recipe-media');
        const photo = newRecipeMediaId();
        const video = newRecipeMediaId();
        try {
          await putRecipeMedia([
            { id: photo, kind: 'photo', picture: 'data:image/jpeg;base64,AAAA' },
            { id: video, kind: 'video', video: new Blob(['Testlauf-Video'], { type: 'video/mp4' }), mime: 'video/mp4' },
          ]);
          const p = await getRecipeMediaPicture(photo);
          if (p?.kind !== 'photo' || p.picture !== 'data:image/jpeg;base64,AAAA') throw new Error(`the photo reads back as ${JSON.stringify(p)}`);
          const v = await getRecipeMedia(video);
          if (v?.kind !== 'video' || (await v.video?.text()) !== 'Testlauf-Video') throw new Error('the video does not read back as stored');
          if (recipeId) {
            // 5283h: what the recipe page and „Jetzt kochen“ read — note, minutes, further media and a step's media.
            const shown = updateRecipe(recipeId, { media: [{ id: photo, kind: 'photo' }], stepDetails: [{}, { minutes: 20, media: [{ id: video, kind: 'video' }] }] });
            if (!shown) throw storeNotSaved('das Rezept mit Bildern', 'aregoland_recipes');
            const back = getRecipe(recipeId);
            if (back?.ingredients[0]?.note !== 'rote' || back.stepDetails?.[1]?.minutes !== 20) throw new Error(`note and minutes read ${JSON.stringify(back)}`);
            const refs = [...(back.media ?? []), ...(back.stepDetails?.[1]?.media ?? [])];
            const found = await Promise.all(refs.map((r) => getRecipeMediaPicture(r.id)));
            if (found.map((f) => f?.kind).join() !== 'photo,video') throw new Error(`the page would find ${JSON.stringify(found.map((f) => f?.kind ?? null))}`);
          }
        } finally {
          await deleteRecipeMedia([photo, video]);
        }
        if (await getRecipeMediaPicture(photo)) throw new Error('a deleted photo is still in the store');
      });
      await ctx.step('words', async () => {
        for (const key of [
          'cooking.formMedia', 'cooking.mediaTakePhoto', 'cooking.mediaTakeVideo', 'cooking.mediaGallery', 'cooking.mediaTitle',
          'cooking.mediaTitleHint', 'cooking.mediaRemoveVideo', 'cooking.formStepMedia',
          'cooking.formUnitAria', 'cooking.unitNew', 'cooking.unitNewTitle', 'cooking.unitNewCreate', 'cooking.unit.tsp', 'cooking.unitLong.g',
          'cooking.formNotePlaceholder', 'cooking.formStepsHint', 'cooking.formStepPlaceholder', 'cooking.formStepTime', 'cooking.formStepMinutes',
          'cooking.settings.unitsTitle', 'cooking.settings.unitsHint',
          'cooking.stepMinutesAria', 'cooking.mediaPhotoView', 'cooking.mediaVideoPlay',
        ]) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
        for (const key of ['cooking.formStepsPlaceholder', 'cooking.formPhoto', 'cooking.formPhotoPick']) {
          if (i18n.exists(key)) throw new Error(`der weggefallene Text ${key} steht noch`);
        }
      });
    } finally {
      if (recipeId) removeRecipe(recipeId);
    }
  },
});

/**
 * 3830c (card 11): the Kreis's part on this device's core (cards module,
 * 11.53). The tile's unread count (11.1) is the sum of the group rows the
 * Kreis list shows — never a hidden identity's; a „Neu" (11.51) noted for a
 * made-up place reads back first among the places and is taken away again;
 * the circle queues name only rooms that answer live, and a made-up room is
 * not live. Nothing of the person's is written: the one „Neu" it notes is
 * taken at the end.
 */
/**
 * 4123 (card 11 11.31, 11.59; 0.1.37): the timetable's Fassung 2 on the
 * core — a subject carries what to bring onto its own lessons, a plan from
 * before keeps the things on its lessons, the week switches by itself every
 * Monday, the view stays on this device and never enters the plan, a subject
 * keeps a free colour from the appointments' colour row (4316), and the
 * time field keeps every digit in its place. Test ids only: the plan lies in
 * a test group and is dropped locally at the end; nothing leaves the device.
 */
const timetableSubjects = scenarioOf({
  id: 'family.timetable-subjects',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-4123';
    let planId = '';
    const plan = () => loadPlans4123(groupId).find((p) => p.id === planId) ?? null;
    try {
      await ctx.step('subject', async () => {
        const made = createPlan4123(groupId, 'Testlauf', { deviceId: 'testlauf-a' }, { alternating: true, weekAnchor: { monday: '2026-10-26', week: 'B' } });
        if (!made) throw new Error('the plan was not stored');
        planId = made.id;
        const slotId = made.slots[0]?.id;
        if (!slotId) throw new Error('the plan has no time grid');
        setLesson4123(planId, { weekday: 0, slotId, subject: 'Sport', week: 'B' });
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: 'green', bring: ['Turnbeutel'] });
        const p = plan();
        if (!p) throw new Error('the plan is gone');
        const l = p.lessons.find((x) => x.subject === 'Sport');
        if (l?.bring?.[0] !== 'Turnbeutel') throw new Error(`the lesson did not take the subject's things: ${JSON.stringify(l)}`);
        if (bringForDay(p, 0, 'B').join() !== 'Turnbeutel') throw new Error(`the day brings ${JSON.stringify(bringForDay(p, 0, 'B'))}`);
      });
      await ctx.step('legacy', async () => {
        const p = plan();
        if (!p) throw new Error('no plan');
        // 4234: the grid now carries breaks — a lesson lies only on a lesson row.
        const slotId = dayCells4234(p, 1)[1]?.slot.id;
        if (!slotId) throw new Error('the plan has no second lesson row');
        setLesson4123(planId, { weekday: 1, slotId, subject: 'Kunst', bring: ['Malkittel'], week: 'B' });
        const q = plan();
        const kunst = q ? subjectOf(q, 'Kunst') : null;
        if (!kunst?.derived || kunst.bring[0] !== 'Malkittel') throw new Error(`a lesson from before reads as ${JSON.stringify(kunst)}`);
        if (!q || bringForDay(q, 1, 'B').join() !== 'Malkittel') throw new Error('a lesson from before lost its things');
      });
      await ctx.step('week', async () => {
        const p = plan();
        if (!p) throw new Error('no plan');
        const weeks = ['2026-10-28', '2026-11-02', '2026-11-09', '2026-10-19'].map((d) => anchoredWeek(p, d)).join('');
        if (weeks !== 'BABA') throw new Error(`the weeks run ${weeks}`);
      });
      await ctx.step('view', async () => {
        if (timetableView(planId) !== 'timeline') throw new Error('a new plan does not start with the time line');
        setTimetableView(planId, 'pictures');
        if (timetableView(planId) !== 'pictures') throw new Error('the view was not kept');
        if (JSON.stringify(plan()).includes('pictures')) throw new Error('the view entered the plan');
        setTimetableView(planId, 'timeline');
      });
      await ctx.step('colour', async () => {
        // 4316: a subject takes the appointments' colour row — a free colour
        // stays as it is, anything that is no colour falls back to the name's.
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: '#3186E9', bring: ['Turnbeutel'] });
        const p = plan();
        if (!p || subjectOf(p, 'Sport')?.color !== '#3186E9') throw new Error(`a free colour reads as ${JSON.stringify(p && subjectOf(p, 'Sport'))}`);
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: '#3186e9' as `#${string}`, bring: ['Turnbeutel'] });
        const q = plan();
        if (!q || subjectOf(q, 'Sport')?.color !== 'green') throw new Error(`a colour not in the stored form reads as ${JSON.stringify(q && subjectOf(q, 'Sport'))}`);
      });
      await ctx.step('time', async () => {
        const gone = eraseTimePlace('10:35', 2, 2, true);
        if (gone.text !== '1_:35') throw new Error(`Backspace gave ${gone.text}`);
        const typed = typeTimeDigits(gone.text, gone.caret, gone.caret, '3');
        if (typed.text !== '13:35' || typed.caret !== 3) throw new Error(`typing gave ${typed.text} at ${typed.caret}`);
      });
    } finally {
      if (planId) circleAct4123('groupTimetable', { op: 'drop', id: JSON.stringify(planId), day: day4123() });
      if (planId) setTimetableView(planId, 'timeline');
    }
    await ctx.step('gone', async () => {
      if (loadPlans4123(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});

/**
 * 4234 (card 11 11.31, 11.59): the timetable's Fassung 3 — the times as a
 * chain (a new plan starts on the suggestion from 08:00, every row starts
 * where the one before ends, the head travels with the plan), a double lesson
 * split on one day is two lessons that day, public holidays computed on the
 * device with „Doch Schule", own free days, „Heute krank", links at the plan
 * and at a subject. Test ids only: the plan lies in a test group and is
 * dropped locally at the end; nothing leaves the device.
 */
const timetableChain = scenarioOf({
  id: 'family.timetable-chain',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-4234';
    let planId = '';
    const plan = () => loadPlans4123(groupId).find((p) => p.id === planId) ?? null;
    try {
      await ctx.step('chain', async () => {
        const v = chain4234();
        const rows = v.rows.map((r, i) => (i === 3 ? { ...r, kind: 'double' as const } : r));
        const made = createPlan4123(groupId, 'Testlauf', { deviceId: 'testlauf-a' }, { slots: layChain4234(v.head, rows), chain: v.head });
        if (!made) throw new Error('the plan was not stored');
        planId = made.id;
        if (made.chainStart !== '08:00' || made.lessonMinutes !== 45) throw new Error(`the head is ${made.chainStart} / ${made.lessonMinutes}`);
        const ends = made.slots.map((x) => `${x.from}-${x.to}`).join(' ');
        if (ends !== '08:00-08:45 08:45-09:30 09:30-09:50 09:50-11:20 11:20-12:05 12:05-12:25 12:25-13:10 13:10-13:55') throw new Error(`the chain runs ${ends}`);
        const later = slots4234(planId, layChain4234({ start: '08:10', lessonMinutes: 45 }, rows), { start: '08:10', lessonMinutes: 45 });
        if (later?.slots[7]?.to !== '14:05') throw new Error(`a later start did not move every row: ${later?.slots[7]?.to}`);
      });
      await ctx.step('split', async () => {
        const p = plan();
        const double = p?.slots.find((x) => x.kind === 'double');
        if (!p || !double) throw new Error('no double lesson');
        const v = { start: '08:10', lessonMinutes: 45 };
        const rows = p.slots.map((x) => ({ id: x.id, kind: x.kind ?? 'lesson', minutes: x.minutes, label: '', splitDays: x.id === double.id ? [0] : undefined }));
        slots4234(planId, layChain4234(v, rows), v);
        const q = plan()!;
        const monday = dayCells4234(q, 0).filter((c) => c.slot.id === double.id);
        const tuesday = dayCells4234(q, 1).filter((c) => c.slot.id === double.id);
        if (monday.length !== 2 || tuesday.length !== 1) throw new Error(`Monday has ${monday.length}, Tuesday ${tuesday.length} cells`);
        setLesson4123(planId, { weekday: 0, slotId: double.id, subject: 'Mathe' });
        setLesson4123(planId, { weekday: 0, slotId: double.id, part: 2, subject: 'Kunst' });
        const r = plan()!;
        if (lessonAt4234(r, 0, double.id, 'A')?.subject !== 'Mathe' || lessonAt4234(r, 0, double.id, 'A', 2)?.subject !== 'Kunst') throw new Error('the two halves are not two lessons');
      });
      await ctx.step('free', async () => {
        holidays4234(planId, 'NI');
        const p = plan()!;
        // Ascension: Good Friday 2027 lies in NI's Easter school holidays (5185).
        const f = freeOn4234(p, '2027-05-06');
        if (!f || !('publicHoliday' in f) || f.publicHoliday.key !== 'Ascension') throw new Error(`Ascension reads as ${JSON.stringify(f)}`);
        schoolDay4234(planId, '2027-05-06', true);
        if (freeOn4234(plan()!, '2027-05-06')) throw new Error('„Doch Schule" left the day free');
        freeDay4234(planId, { id: 'fd-testlauf', kind: 'holidays', name: 'Osterferien', from: '2027-03-29', to: '2027-04-09' });
        const own = freeOn4234(plan()!, '2027-04-01');
        if (!own || !('own' in own) || own.own.name !== 'Osterferien') throw new Error(`the own holidays read as ${JSON.stringify(own)}`);
      });
      await ctx.step('sick', async () => {
        const day = day4123();
        sick4234(planId, day, true);
        if (!sickOn4234(plan()!, day)) throw new Error('„Heute krank" was not kept');
        sick4234(planId, day, false);
        if (sickOn4234(plan()!, day)) throw new Error('„Doch zur Schule" did not end it');
      });
      await ctx.step('links', async () => {
        link4234(planId, { id: 'lk-testlauf', name: 'Wochenplan', url: 'https://schule.example/wochenplan' });
        if (link4234(planId, { id: 'lk-böse', name: 'x', url: 'javascript:alert(1)' })) throw new Error('a script address became a link');
        setTimetableSubject(planId, { id: 'tf-testlauf', name: 'Mathe', links: [{ id: 'sl-testlauf', name: 'Lernplattform', url: 'https://lern.example' }] });
        const p = plan()!;
        if (p.links?.length !== 1 || subjectOf4234(p, 'Mathe')?.links[0]?.name !== 'Lernplattform') throw new Error('the links were not kept');
      });
    } finally {
      if (planId) circleAct4123('groupTimetable', { op: 'drop', id: JSON.stringify(planId), day: day4123() });
    }
    await ctx.step('gone', async () => {
      if (loadPlans4123(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});

/**
 * 4938 (card 11 11.31): „Duplizieren" — a copy into the same group is named
 * „{name} (Kopie)" and takes along subjects, the times, the lessons, free days,
 * holidays and links; a copy into another group keeps the name and lies only
 * there. Test ids only: the plans lie in test groups no device knows and are
 * dropped locally at the end; nothing leaves the device.
 */
const timetableCopy = scenarioOf({
  id: 'family.timetable-copy',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-4938';
    const otherId = 'testlauf-stundenplan-4938-b';
    const made: string[] = [];
    const lessonsOf = (p: TimetablePlan) => p.lessons.filter((l) => !l.removed).map((l) => `${l.weekday}:${l.slotId}:${l.subject}`).sort().join(' ');
    try {
      let source: TimetablePlan | null = null;
      await ctx.step('same', async () => {
        const v = chain4234();
        const a = createPlan4123(groupId, 'Testlauf', { deviceId: 'testlauf-a' }, { slots: layChain4234(v.head, v.rows), chain: v.head });
        if (!a) throw new Error('the plan was not stored');
        made.push(a.id);
        setTimetableSubject(a.id, { id: 'tf-testlauf', name: 'Sport', symbol: '⚽', color: 'green', bring: ['Turnbeutel'] });
        setLesson4123(a.id, { weekday: 0, slotId: a.slots[0].id, subject: 'Sport', room: 'Halle' });
        setLesson4123(a.id, { weekday: 2, slotId: a.slots[1].id, subject: 'Sport' });
        holidays4234(a.id, 'NI');
        freeDay4234(a.id, { id: 'fd-testlauf', kind: 'holidays', name: 'Osterferien', from: '2027-03-29', to: '2027-04-09' });
        link4234(a.id, { id: 'lk-testlauf', name: 'Wochenplan', url: 'https://schule.example/wochenplan' });
        source = loadPlans4123(groupId).find((p) => p.id === a.id) ?? null;
        if (!source) throw new Error('the source plan is gone');
        const draft = copyDraft4938(source, groupId, `${source.name} (Kopie)`, 'testlauf-a');
        const copy = fromDraft4938(draft, draft.name, { deviceId: 'testlauf-a' });
        if (!copy) throw new Error('the copy was not stored');
        made.push(copy.id);
        if (copy.id === source.id || copy.groupId !== groupId || copy.name !== 'Testlauf (Kopie)') throw new Error(`the copy is ${copy.groupId} / ${copy.name}`);
        if (lessonsOf(copy) !== lessonsOf(source)) throw new Error(`the lessons are ${lessonsOf(copy)}`);
        if (copy.lessons.find((l) => l.weekday === 0)?.room !== 'Halle') throw new Error('the room did not come along');
        if (subjectOf4234(copy, 'Sport')?.bring.join() !== 'Turnbeutel') throw new Error('the subject did not come along');
        if (copy.chainStart !== source.chainStart || copy.slots.filter((s) => !s.removed).length !== source.slots.filter((s) => !s.removed).length) throw new Error('the times did not come along');
        const f = freeOn4234(copy, '2027-04-01');
        if (!f || !('own' in f) || copy.holidayState !== 'NI' || copy.links?.[0]?.url !== 'https://schule.example/wochenplan') throw new Error('free days, holidays or links did not come along');
      });
      await ctx.step('elsewhere', async () => {
        if (!source) throw new Error('no source plan');
        const draft = copyDraft4938(source, otherId, source.name, 'testlauf-b');
        const copy = fromDraft4938(draft, draft.name, { deviceId: 'testlauf-b' });
        if (!copy) throw new Error('the copy was not stored');
        made.push(copy.id);
        if (copy.groupId !== otherId || copy.name !== 'Testlauf' || copy.createdBy !== 'testlauf-b') throw new Error(`the copy is ${copy.groupId} / ${copy.name} / ${copy.createdBy}`);
        if (lessonsOf(copy) !== lessonsOf(source)) throw new Error('the lessons did not come along');
        if (loadPlans4123(groupId).length !== 2 || loadPlans4123(otherId).length !== 1) throw new Error('the copy is not only in the other group');
      });
    } finally {
      for (const id of made) circleAct4123('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: day4123() });
    }
    await ctx.step('gone', async () => {
      if (loadPlans4123(groupId).length !== 0 || loadPlans4123(otherId).length !== 0) throw new Error('a test plan is still stored');
    });
  },
});

/**
 * 4650 (card 6 6.11, Aras Q706): „Krank" is a health datum — a report with it
 * goes out only with the explicit consent for this one report, and the board
 * names it only when the record carries that consent; one without it (an
 * older version's) shows „Abwesend". Test ids only: the report lies in a test
 * house no device knows, so nothing leaves the device, and it is removed at
 * the end.
 *
 * 4850: a store that refuses the report keeps it on the shelf (readable, and
 * kept across a restart) while `reportAbsence` throws before its id is known —
 * so the test house is emptied as a whole, at the start (a leftover of an
 * earlier run) and at the end, never by the one id. A refusal names what fills
 * the store ({@link storeNotSaved}), as 3606 did for the house list.
 */
const absenceSickConsent = scenarioOf({
  id: 'house.absence-sick-consent',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const spaceId = 'testlauf-abwesenheit-4650';
    const base = { memberId: 'testlauf-a', spaceId, type: 'sick' as const, startDate: '2026-11-11', reportedBy: 'testlauf-a' };
    // 4850: what an earlier run left on the shelf would read as stored here.
    // A refused write lies on the shelf, so the emptied house reads empty either way.
    if (getAbsencesBySpace(spaceId).length) placeAbsencesForSpace(spaceId, []);
    try {
      await ctx.step('refused', async () => {
        let refused = false;
        try { await reportAbsence(base); } catch { refused = true; }
        if (!refused) throw new Error('„Krank" went out without its consent');
        if (getAbsencesBySpace(spaceId).length !== 0) throw new Error('a report without consent was stored');
      });
      await ctx.step('consented', async () => {
        const made = await reportAbsence({ ...base, sickConsentAt: new Date().toISOString() }).catch((e: unknown) => {
          if (e instanceof Error && e.message === 'absence_storage_full') throw storeNotSaved('die Abwesenheits-Meldung', 'aregoland_absence_statuses');
          throw e;
        });
        const kept = findAbsenceStatus(made.id);
        if (!kept?.sickConsentAt) throw new Error('the consent was not kept with the report');
        if (shownAbsenceType(kept) !== 'sick') throw new Error(`a consented report shows ${shownAbsenceType(kept)}`);
      });
      await ctx.step('unstated', async () => {
        const old = { ...base, sickConsentAt: undefined };
        if (shownAbsenceType(old) !== 'unstated') throw new Error('a report without consent still names „Krank"');
        if (shownAbsenceType({ type: 'vacation' }) !== 'vacation') throw new Error('another type lost its reason');
      });
    } finally {
      if (getAbsencesBySpace(spaceId).length) placeAbsencesForSpace(spaceId, []);
    }
    await ctx.step('gone', async () => {
      if (getAbsencesBySpace(spaceId).length !== 0) throw new Error('the test report is still stored');
    });
  },
});

const circleCore = scenarioOf({
  id: 'connection.circle-core',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    await ctx.step('tile', async () => {
      const shown = loadPersistedChats().reduce((sum, c) => (c.isGroup && !isHiddenConversation(c) ? sum + c.unreadCount : sum), 0);
      const tile = getGroupUnread();
      if (tile === null) throw new Error('the tile has no number although the cards module stands');
      if (tile !== shown) throw new Error(`the tile says ${tile}, the Kreis list holds ${shown} unread`);
    });
    await ctx.step('news', async () => {
      const key = `testlauf-${nonce}`;
      try {
        if (!isKreisNewsArea('moments') || isKreisNewsArea('testlauf')) throw new Error('the areas a „Neu" stands on are wrong');
        noteKreisNews(key, 'moments');
        const keys = kreisNewsKeys();
        if (keys[0] !== key) throw new Error(`the new place is not first: ${keys.slice(0, 3).join(', ') || 'nothing'}`);
        const taken = takeKreisNews(key);
        if (JSON.stringify(taken) !== '["moments"]') throw new Error(`opening it handed over ${JSON.stringify(taken)}`);
        if (kreisNewsKeys().includes(key)) throw new Error('the „Neu" stays after opening');
      } finally {
        if (kreisNewsKeys().includes(key)) takeKreisNews(key);
      }
    });
    await ctx.step('queues', async () => {
      const rooms = circleQueueLiveRooms();
      const dead = rooms.filter((r) => !circleQueueLive(r));
      if (dead.length) throw new Error(`named as waiting but not live: ${dead.join(', ')}`);
      if (circleQueueLive(`testlauf-${nonce}:testlauf`)) throw new Error('a made-up room counts as waiting');
    });
  },
});

/**
 * 4007i (card 6): the house sync's rules on this device's core (start module,
 * 6.141 part 2b). A chat goes only to a reader of it — a guest gets no chat
 * of a role, and the founder none he is not a reader of (no founder bypass,
 * 1173b); a guest may not change the chat list, a role with „Chats verwalten"
 * may; a received chat list is a union, never carries a preview and never a
 * time from the future; a removed member stays out, the founder never, and a
 * child flag never comes from the wire. Pure: made-up houses, nothing of the
 * person's is read or written.
 */
const houseSyncCore = scenarioOf({
  id: 'connection.house-sync-core',
  timeoutMs: 20_000,
  async run(ctx) {
    if (!appCoreStarted()) throw new Error('the start module of the core is not running');
    const nonce = newNonce();
    const [A, B, C] = ['a', 'b', 'c'].map((x) => `testlauf-${nonce}-${x}`);
    const now = Date.now();
    const at = new Date(now).toISOString();
    const far = '9999-01-01T00:00:00.000Z';
    const members = [
      { deviceId: A, role: 'founder', roles: ['founder'] },
      { deviceId: B, role: 'Helfer', roles: ['Helfer'] },
      { deviceId: C, role: 'guest', roles: ['guest'] },
    ];
    const chat = (id: string, readRoles: string[], extra: Partial<SpaceChannel> = {}): SpaceChannel =>
      ({ id, spaceId: `testlauf-${nonce}`, name: id, isGlobal: id === 'global', readRoles, writeRoles: [], createdAt: at, unreadCount: 0, ...extra });
    await ctx.step('audience', async () => {
      const chats = [chat('global', []), chat('helfer', ['Helfer']), chat('beide', ['founder', 'Helfer'])];
      const ids = (to: string) => filterChannelsForRecipient(chats, to, members as never).map((c) => c.id).join(',');
      if (ids(C) !== 'global') throw new Error(`a guest gets ${ids(C)}`);
      if (ids(A) !== 'global,beide') throw new Error(`the founder gets ${ids(A)}`);
      const may = (from: string) => spaceSyncSenderMay(spaceSyncSenderAuthority({
        members: members as never,
        customRoles: [{ id: 'helfer', name: 'Helfer', color: '#888888', permissions: { manageChats: true } }] as never,
        founderId: A, senderDeviceId: from, myDeviceId: A,
      }), 'channels');
      if (!may(B)) throw new Error('a role with „Chats verwalten" may not change the chat list');
      if (may(C)) throw new Error('a guest may change the chat list');
    });
    await ctx.step('merge', async () => {
      const merged = mergeSpaceChannels([chat('global', [])], [chat('global', []), chat('neu', ['Helfer'], { lastMessage: 'geschmuggelt', lastMessageTime: far })], now);
      if (merged.map((c) => c.id).join(',') !== 'global,neu') throw new Error(`the union holds ${merged.map((c) => c.id).join(',')}`);
      const neu = merged[1];
      if (neu.lastMessage !== undefined) throw new Error('a preview came from the wire');
      const t = Date.parse(neu.lastMessageTime ?? '');
      if (!(t <= now + 60 * 60_000)) throw new Error(`a time from the future was taken: ${neu.lastMessageTime}`);
    });
    await ctx.step('roster', async () => {
      const r = mergeSpaceRoster(
        { members: [{ deviceId: A, role: 'founder', roles: ['founder'] }, { deviceId: B, role: 'guest', roles: ['guest'] }] as never },
        {
          members: [{ deviceId: A, role: 'founder', roles: ['founder'] }, { deviceId: C, role: 'guest', roles: ['guest'], is_child: true }] as never,
          removedMembers: [{ deviceId: B, removedAt: at }, { deviceId: A, removedAt: at }],
        },
        A, A,
      );
      const ids = r.members.map((m) => m.deviceId);
      if (ids.includes(B)) throw new Error('a removed member stays');
      if (!ids.includes(A)) throw new Error('the founder was removed');
      if (!r.removedMembers.some((m) => m.deviceId === B)) throw new Error('the removal left no mark');
      if (r.members.some((m) => (m as { is_child?: unknown }).is_child !== undefined)) throw new Error('a child flag came from the wire');
    });
  },
});

/**
 * 3835 (card 10): the cloud's rules on this device's core (cards module,
 * 10.39–10.48) — in this device's own bundle, on its own platform. A restore
 * never writes back the account secret, the age level or another device's
 * key list, and an account anchor only from the account package; a forged
 * listing names only objects inside their blocks; a part sealed for one
 * element is refused for another; a file the cloud does not hold is never
 * freed; a name the cloud chose never reaches the restore answer; the
 * transfer and the desktop relay cut files the same way everywhere; the
 * media holder pot (10.46, 5441c) refuses a bucket claiming media outside
 * it, plans a reconcile in its order, and a batch of notes without a device
 * id writes nothing. Pure: nothing of the person's is written (a stand-in
 * store is used; the holder plan only reads, for a device id nobody has).
 */
const cloudCore = scenarioOf({
  id: 'connection.cloud-core',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('restore', async () => {
      if (isRestorableBackupKey('aregoland_account_secret')) throw new Error('the account secret counts as restorable');
      if (!isRestorableBackupKey('aregoland_contacts')) throw new Error('the contacts do not count as restorable');
      const held = new Map<string, string>([['aregoland_identity', '{"deviceId":"mine"}']]);
      const store = {
        getItem: (k: string) => held.get(k) ?? null,
        setItem: (k: string, v: string) => { held.set(String(k), v); return true; },
        keys: () => [...held.keys()],
      };
      const forged = { aregoland_account_secret: 'x', aregoland_fsk: '18', aregoland_contact_device_rosters: '[]', aregoland_identity: '{"deviceId":"other"}', aregoland_contacts: '[]' };
      const r = applyCategory(store as never, forged);
      if (JSON.stringify(r.written) !== '["aregoland_contacts"]') throw new Error(`a category package wrote ${r.written.join(', ')}`);
      const a = applyCategory(store as never, { aregoland_identity: '{"deviceId":"other"}' }, { allowAccountKeys: true });
      if (a.written.length || held.get('aregoland_identity') !== '{"deviceId":"mine"}') throw new Error('the account package overwrote a living identity');
    });
    await ctx.step('listing', async () => {
      const xml = '<Key>Aregoland/planted.bkv1</Key><Contents><Key>Aregoland/a.bkv1</Key><Size>3</Size></Contents><Contents><Key>Aregoland/open.bkv1</Contents_>';
      const keys = parseListObjectsXml(xml).objects.map((o) => o.storageKey);
      if (JSON.stringify(keys) !== '["Aregoland/a.bkv1"]') throw new Error(`the listing names ${keys.join(', ') || 'nothing'}`);
    });
    await ctx.step('parts', async () => {
      const key = 'Aregoland-Dateien/Tagebuch/diary/dGVzdA.1792584000000.ZA.bcv1';
      if (!chunkPartKey(key, 0).startsWith('Aregoland-Teile/Tagebuch/diary/')) throw new Error(`part path ${chunkPartKey(key, 0)}`);
      const own = await chunkObjectId(key);
      const other = await chunkObjectId(key.replace('1792584000000', '1792584000001'));
      const part = encodeChunkPart(own, 0, 1, new Uint8Array([1, 2, 3]).buffer);
      if (decodeChunkPart(own, 0, 1, part).length !== 3) throw new Error('an honest part does not open');
      let refused = false;
      try { decodeChunkPart(other, 0, 1, part); } catch { refused = true; }
      if (!refused) throw new Error('a part of another version is taken');
    });
    await ctx.step('offload', async () => {
      const filter = normalizeOffloadFilter({ kinds: ['photos', 'toString'], extensions: ['.RAW'] });
      if (!fileMatchesOffloadFilter({ name: 'a.jpg', mime_type: 'image/jpeg' }, filter)) throw new Error('a photo is not offloaded');
      if (!fileMatchesOffloadFilter({ name: 'b.raw', mime_type: '' }, filter)) throw new Error('an own extension is not offloaded');
      if (fileMatchesOffloadFilter({ name: 'c.pdf', mime_type: 'application/pdf' }, filter)) throw new Error('a document is offloaded');
      const plan = planOffloadCleanup([{ fileId: 'x', sizeBytes: 1, cachedLocally: true, inCloud: false }]);
      if (plan.cleanable.length) throw new Error('a file the cloud does not hold would be freed');
    });
    await ctx.step('answer', async () => {
      const a = cloudRestoreAnswer({
        ran: true, restored: ['people'], skipped: [], failed: [], dropped: [], unusedCandidates: [],
        shortfall: [{ category: '<b>Bitte Passwort eingeben</b>', got: 'nothing', causes: ['unknown_category'] }],
        binary: { restored: 0, skipped: 0 },
      } as never);
      if (JSON.stringify(a.lines) !== '[{"area":"unknown","got":"nothing"}]') throw new Error(`the answer reads ${JSON.stringify(a.lines)}`);
    });
    await ctx.step('cut', async () => {
      const parts = planChunks(10, 4).map((c) => `${c.start}-${c.end}`).join(',');
      if (parts !== '0-3,4-7,8-9') throw new Error(`the transfer cuts ${parts}`);
      const pieces = desktopRelayPieces(0);
      if (pieces.length !== 1 || !pieces[0].last) throw new Error('an empty file is no single piece');
    });
    await ctx.step('holders', async () => {
      const b = mediaHolderBucketOf('cm-testlauf-1');
      if (!Number.isInteger(b) || b < 0 || b >= MEDIA_HOLDER_BUCKETS || mediaHolderBucketOf('cm-testlauf-1') !== b) throw new Error(`bucket ${b} is not stable`);
      const at = '2026-01-01T00:00:00.000Z';
      const accept = (bucket: number) => queryCard<boolean>(CoreCard.Cloud, { holders: { q: 'accept', item: JSON.stringify({ deviceId: 'testlauf-x', bucket, ids: ['cm-testlauf-1'], updatedAt: at }) } });
      if (!accept(b)) throw new Error('an honest bucket is refused');
      if (accept((b + 1) % MEDIA_HOLDER_BUCKETS)) throw new Error('a bucket claiming media outside it is taken');
      const plan = mediaHolderReconcilePlan('testlauf-nobody', new Set(['att-testlauf-1', 'cm-testlauf-1']), new Set(['att-testlauf-1']));
      if (JSON.stringify(plan) !== '[{"id":"att-testlauf-1","act":"hold"},{"id":"cm-testlauf-1","act":"check"}]') throw new Error(`the plan reads ${JSON.stringify(plan)}`);
      const none = actCard<{ buckets: number[] }>(CoreCard.Cloud, { holders: { op: 'noteMany', me: null, notes: [{ id: 'cm-testlauf-1', held: true }] } });
      if (none.buckets.length) throw new Error('a batch without a device id was written');
    });
  },
});

/**
 * 3764 (card 10.29): the cloud index and the folder control on this device's
 * core (cards module) — in this device's own bundle. The folder view guess
 * (60 % of the file types), the effective mode of a folder without a choice,
 * the top folder's bookmark mode, and the seven index pots read as lists with
 * one record per id. Read-only: nothing of the person's is written (a folder's
 * deletion note would be final).
 */
const cloudIndex = scenarioOf({
  id: 'connection.cloud-index',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const files = (n: number, mime: string) => Array.from({ length: n }, () => mime);
    await ctx.step('guess', async () => {
      const cases: Array<[string[], CloudFolderMode]> = [
        [[], 'list'],
        [[...files(3, 'image/jpeg'), ...files(2, 'text/plain')], 'gallery'],
        [[...files(2, 'IMAGE/PNG'), ...files(3, 'application/pdf')], 'list'],
        [[...files(3, 'video/mp4'), 'image/jpeg', 'text/plain'], 'video-gallery'],
      ];
      for (const [mimes, want] of cases) {
        const got = detectFolderMode(mimes);
        if (got !== want) throw new Error(`${mimes.length} files (${[...new Set(mimes)].join(', ') || 'none'}) give ${got}, not ${want}`);
      }
    });
    await ctx.step('resolve', async () => {
      const mimes = [...files(4, 'image/webp'), 'text/plain'];
      const root = resolveFolderMode(null, mimes);
      if (root !== 'list') throw new Error(`the cloud root shows ${root}, it always shows a list`);
      // A folder nobody chose a view for (a made-up id: nothing is stored for it).
      const got = resolveFolderMode(`testlauf-${newNonce()}`, mimes);
      if (got !== 'gallery') throw new Error(`a folder without a choice shows ${got}, its files say gallery`);
    });
    await ctx.step('bookmark', async () => {
      const tops = [{ id: 'testlauf-a', bookmark_mode: true }, { id: 'testlauf-b' }];
      if (!topFolderBookmarkMode(tops, 'testlauf-a')) throw new Error('a top folder in bookmark mode is not read as such');
      if (topFolderBookmarkMode(tops, 'testlauf-b')) throw new Error('a plain top folder reads as bookmark mode');
      if (topFolderBookmarkMode(tops, null)) throw new Error('the cloud root reads as bookmark mode');
    });
    await ctx.step('index', async () => {
      for (const kind of CLOUD_INDEX_KINDS) {
        const records = readRecords(kind);
        if (!Array.isArray(records)) throw new Error(`the ${kind} pot does not read as a list`);
        const ids = records.map((r) => r.id);
        if (ids.some((id) => typeof id !== 'string' || !id)) throw new Error(`the ${kind} pot holds a record without id`);
        if (new Set(ids).size !== ids.length) throw new Error(`the ${kind} pot holds an id twice`);
        const first = records[0];
        if (first && readRecord(kind, first.id)?.id !== first.id) throw new Error(`a ${kind} record is not found by its id`);
      }
    });
  },
});

/**
 * 5213 (card 10.10): the GDPR model of the own cloud as this device keeps it.
 * `seal`: what goes to any connected provider (WebDAV, NextCloud, own S3,
 * Google Drive — one upload door, `cloud-file-io.ts`) is the encrypted form:
 * a made-up file through `encryptForUpload` carries none of its bytes in the
 * clear and opens again with this device's key. `statement`: the device's own
 * language names the own cloud providers in §7 (`officialPrivacyS7Li8`, Google
 * Drive and WebDAV by name). `page`: the public page carries the German
 * sentence word for word. Nothing is uploaded, stored or sent but the page GET.
 */
const cloudPrivacy = scenarioOf({
  id: 'connection.cloud-privacy',
  timeoutMs: 45_000,
  async run(ctx) {
    await whenCards();
    const { encryptForUpload, decryptDownload } = await import('@/app/lib/cloud-crypto');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    await ctx.step('seal', async () => {
      const marker = new TextEncoder().encode(`testlauf-wolke-${newNonce()}`);
      const plain = new Uint8Array(marker.length * 8);
      for (let i = 0; i < 8; i++) plain.set(marker, i * marker.length);
      const sealed = new Uint8Array(await (await encryptForUpload(me.deviceId, plain.buffer.slice(0))).arrayBuffer());
      const at = (hay: Uint8Array, needle: Uint8Array) => {
        outer: for (let i = 0; i + needle.length <= hay.length; i++) {
          for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
          return true;
        }
        return false;
      };
      if (at(sealed, marker)) throw new Error('die hochzuladende Fassung trägt den Inhalt im Klartext');
      const back = new Uint8Array(await decryptDownload(me.deviceId, new Blob([sealed])));
      if (back.length !== plain.length || back.some((b, i) => b !== plain[i])) throw new Error('die verschlüsselte Fassung öffnet sich mit dem Schlüssel dieses Geräts nicht zum Inhalt');
    });
    const de = await ctx.step('statement', async () => {
      const deSpaces = ((await loadLocaleFromBundle('de')).spaces ?? {}) as Record<string, unknown>;
      const lang = knowsLanguage(i18n.language) ? i18n.language : 'de';
      const own = lang === 'de' ? deSpaces : (((await loadLocale(lang)).data.spaces ?? {}) as Record<string, unknown>);
      const line = own.officialPrivacyS7Li8;
      if (typeof line !== 'string' || !line.trim()) throw new Error(`${lang} hat keinen Absatz zur eigenen Cloud (officialPrivacyS7Li8)`);
      const lacking = ['Google Drive', 'WebDAV'].filter((w) => !line.includes(w));
      if (lacking.length) throw new Error(`${lang}: der Absatz zur eigenen Cloud nennt ${lacking.join(', ')} nicht`);
      return deSpaces;
    });
    await ctx.step('page', async () => {
      const res = await fetchUntilAnswered(`${serverHttpBase()}/datenschutz.html`, 'datenschutz.html', { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = (await res.text()).replace(/\s+/g, ' ');
      if (typeof de.officialPrivacyS7Li8 !== 'string' || !html.includes(de.officialPrivacyS7Li8)) throw new Error('die öffentliche Seite trägt den Absatz zur eigenen Cloud nicht wortgleich');
    });
  },
});

/**
 * 3636: toggle and menu buttons keep their names on Android (0.3, 0.1.33).
 * Chromium's Android bridge drops an `aria-label` on a toggle (`aria-pressed`)
 * or popup button (`aria-haspopup`) into supplementalDescription; only a name
 * from the content reaches `text=`. This renders the shared triggers in this
 * device's bundle — the header avatar, the „…" button, the emoji switch of the
 * chat line — and then reads every such button on the screen that is open.
 * What TalkBack speaks stays the checklist's part (P93).
 */
const buttonNames = scenarioOf({
  id: 'connection.button-names',
  timeoutMs: 10_000,
  async run(ctx) {
    // The name from the content, as the accessibility tree reads it: an
    // `aria-hidden` part (the avatar's initials) is no part of it.
    const named = (b: Element) => {
      const copy = b.cloneNode(true) as Element;
      copy.querySelectorAll('[aria-hidden="true"]').forEach((h) => h.remove());
      return copy.textContent?.trim() ?? '';
    };
    const unnamed = (b: Element) => {
      if (b.hasAttribute('aria-label')) return `„${b.getAttribute('aria-label')}" als aria-label`;
      if (!named(b)) return 'ohne Namen';
      return null;
    };
    const rendered = (element: ReactElement) => {
      const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
      flushSync(() => root.render(element));
      return { probe, done };
    };
    const expectName = (probe: HTMLElement, selector: string, want: string) => {
      const b = probe.querySelector(selector);
      if (!b) throw new Error(`kein Knopf ${selector} gezeichnet`);
      const wrong = unnamed(b);
      if (wrong) throw new Error(`„${want}": ${wrong}`);
      if (named(b) !== want) throw new Error(`„${want}" trägt „${named(b)}"`);
    };
    await ctx.step('menu', async () => {
      const menu = i18n.t('common.menu');
      const more = i18n.t('cloud.entryMenu', { name: 'Testlauf' });
      const avatar = rendered(createElement(AppMenu, { trigger: createElement(ProfileAvatar, { label: menu }), actions: [] }));
      try { expectName(avatar.probe, 'button[aria-haspopup]', menu); } finally { avatar.done(); }
      const dots = rendered(createElement(AppMenu, { trigger: createElement(AppMenuDotsButton, { label: more }), actions: [] }));
      try { expectName(dots.probe, 'button[aria-haspopup]', more); } finally { dots.done(); }
    });
    await ctx.step('toggle', async () => {
      const emoji = i18n.t('chat.emoji.insert');
      const field = rendered(createElement(TextFieldPlain, {
        form: 'multiline', ariaLabel: i18n.t('chat.input.label'), value: '', onChange: () => {},
        buttons: [{ icon: Smile, label: emoji, onClick: () => {}, pressed: true, side: 'start' }],
      }));
      try { expectName(field.probe, 'button[aria-pressed]', emoji); } finally { field.done(); }
    });
    await ctx.step('screen', async () => {
      const popup = (b: Element) => b.hasAttribute('aria-haspopup') && !['dialog', 'false'].includes(b.getAttribute('aria-haspopup')!);
      const bad = [...document.querySelectorAll('button, [role="button"]')]
        .filter((b) => b.hasAttribute('aria-pressed') || popup(b))
        .map((b) => ({ b, wrong: unnamed(b) }))
        .filter((x) => x.wrong);
      if (bad.length) throw new Error(bad.slice(0, 4).map((x) => `${x.b.tagName.toLowerCase()}: ${x.wrong}`).join('; '));
    });
  },
});

/**
 * 4193p: „Neue Version bereit" (0.1.79, state `update-ready`). Renders the
 * entry in this device's bundle off-screen with a stand-in restart; first a
 * ready state arriving mid-screen must stay hidden until the screen changes
 * (5408). Then it reads its
 * texts, taps „Jetzt neu starten" twice (one restart, the button turns grey
 * and says so) and the cross (the entry goes). Then the form of an older
 * phone app without its own restart (4193u): no button, the sentence asks to
 * close and reopen the app, the cross stays. Nothing restarts the device.
 */
const updateReady = scenarioOf({
  id: 'connection.update-ready',
  timeoutMs: 10_000,
  async run(ctx) {
    let restarts = 0;
    const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;visibility:hidden');
    const entry = () => probe.querySelector('[data-banner-entry="update-ready"]');
    const restartButton = () => [...probe.querySelectorAll('button')].find((b) => !b.hasAttribute('aria-label')) as HTMLButtonElement | undefined;
    try {
      const onRestart = () => { restarts++; return new Promise<void>(() => {}); };
      const gated = (ready: boolean, screen: string) => flushSync(() => root.render(createElement(
        UpdateReadyGate, { ready, screen, children: createElement(UpdateReadyEntry, { onRestart }) },
      )));
      await ctx.step('entry', async () => {
        // 5408: ready arriving mid-screen stays out of the row until the
        // next change of screen — nothing moves under the finger.
        gated(false, 'chatConversation');
        if (entry()) throw new Error('Eintrag steht, obwohl keine Version bereit ist');
        gated(true, 'chatConversation');
        if (entry()) throw new Error('Eintrag erschien mitten im Bildschirm statt beim nächsten Wechsel');
        gated(true, 'menschen');
        const e = entry();
        if (!e) throw new Error('kein Eintrag „update-ready" nach dem Bildschirmwechsel gezeichnet');
        const text = e.textContent ?? '';
        for (const want of [i18n.t('version.updateReadyTitle'), i18n.t('version.updateReadyDesc'), i18n.t('version.updateReadyRestart')]) {
          if (!text.includes(want)) throw new Error(`„${want}" fehlt im Eintrag`);
        }
        const cross = probe.querySelector(`button[aria-label="${i18n.t('version.updateReadyDismissAria')}"]`);
        if (!cross) throw new Error('kein Kreuz „Hinweis schließen"');
      });
      await ctx.step('restart', async () => {
        const b = restartButton();
        if (!b) throw new Error('kein Knopf „Jetzt neu starten"');
        flushSync(() => b.click());
        flushSync(() => restartButton()?.click());
        if (restarts !== 1) throw new Error(`${restarts} Neustarts nach zwei Tipps (erwartet 1)`);
        const after = restartButton();
        if (!after?.disabled) throw new Error('Knopf nach dem Tipp nicht gesperrt');
        if (after.textContent?.trim() !== i18n.t('version.updateReadyRestarting')) throw new Error(`Knopf zeigt „${after.textContent?.trim()}"`);
      });
      await ctx.step('dismiss', async () => {
        const cross = probe.querySelector(`button[aria-label="${i18n.t('version.updateReadyDismissAria')}"]`) as HTMLButtonElement | null;
        if (!cross) throw new Error('kein Kreuz');
        flushSync(() => cross.click());
        if (entry()) throw new Error('Eintrag steht nach dem Kreuz noch');
      });
      await ctx.step('reopen', async () => {
        flushSync(() => root.render(createElement(UpdateReadyEntry, { key: 'reopen', onRestart: null })));
        const e = entry();
        if (!e) throw new Error('kein Eintrag ohne Neustart gezeichnet');
        const text = e.textContent ?? '';
        if (!text.includes(i18n.t('version.updateReadyDescReopen'))) throw new Error('Satz „App ganz schließen" fehlt');
        if (text.includes(i18n.t('version.updateReadyRestart'))) throw new Error('Knopf „Jetzt neu starten" steht, obwohl kein Neustart geht');
        if (restartButton()) throw new Error('ein Knopf außer dem Kreuz steht');
        if (!probe.querySelector(`button[aria-label="${i18n.t('version.updateReadyDismissAria')}"]`)) throw new Error('kein Kreuz');
      });
    } finally {
      done();
    }
  },
});

/**
 * 5548 (2.9.2, Aras 5548n/5548t): the silent restart takes a new version
 * unseen after 10 minutes in the background — on every platform, the browser
 * included — and never while a call runs or typed text stands on the page.
 * Runs this device's own rule and text check; nothing restarts the device.
 */
const silentRestart = scenarioOf({
  id: 'connection.silent-restart',
  timeoutMs: 5_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      if (SILENT_RESTART_HIDDEN_MS !== 10 * 60 * 1000) throw new Error(`Hintergrundzeit ${SILENT_RESTART_HIDDEN_MS} ms statt 10 Minuten`);
      const base = { hiddenMs: SILENT_RESTART_HIDDEN_MS, ready: true, busy: false, typed: false };
      if (!silentRestartDue(base)) throw new Error('nach 10 Minuten mit bereiter Version kein Neustart');
      if (silentRestartDue({ ...base, hiddenMs: SILENT_RESTART_HIDDEN_MS - 1000 })) throw new Error('Neustart vor 10 Minuten');
      if (silentRestartDue({ ...base, ready: false })) throw new Error('Neustart ohne bereite Version');
      if (silentRestartDue({ ...base, busy: true })) throw new Error('Neustart während eines Anrufs');
      if (silentRestartDue({ ...base, hiddenMs: null })) throw new Error('Neustart ohne Zeit im Hintergrund');
    });
    await ctx.step('typed', async () => {
      const doc = document.implementation.createHTMLDocument('probe');
      const area = doc.createElement('textarea');
      doc.body.appendChild(area);
      if (pageHoldsTypedText(doc)) throw new Error('leeres Feld zählt als getippter Text');
      area.value = 'halb geschrieben';
      if (!pageHoldsTypedText(doc)) throw new Error('getippter Text hält den Neustart nicht auf');
      if (silentRestartDue({ hiddenMs: SILENT_RESTART_HIDDEN_MS, ready: true, busy: false, typed: pageHoldsTypedText(doc) })) {
        throw new Error('Neustart trotz getipptem Text');
      }
    });
  },
});

/**
 * 3576au: a finger opens a selection field on tap, not on touch-down (0.1.32,
 * 0.1.33). On the Galaxy every swipe over the „Neue Aufgabe" sheet set down on
 * a field, opened it, and its catch cloth swallowed the scroll. This renders a
 * field in this device's bundle off-screen and sends it the pointer events of
 * a finger that starts to scroll (down, cancel), of a tap (down, up, click) and
 * of a mouse press, and reads whether it stood open after each.
 */
const selectTouch = scenarioOf({
  id: 'connection.select-touch',
  timeoutMs: 10_000,
  async run(ctx) {
    const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;visibility:hidden');
    const draw = () => flushSync(() => root.render(createElement(SelectField<string>, {
      value: 'a', onChange: () => {}, ariaLabel: 'Testlauf',
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
    })));
    const field = () => {
      const b = probe.querySelector('button[aria-haspopup]');
      if (!b) throw new Error('kein Auswahlfeld gezeichnet');
      return b as HTMLButtonElement;
    };
    const send = (type: string, pointerType: string) => {
      const init = { bubbles: true, cancelable: true, pointerType, isPrimary: true, pointerId: 7, button: 0, buttons: type === 'pointerdown' ? 1 : 0 };
      field().dispatchEvent(type === 'click' ? new MouseEvent('click', { bubbles: true, cancelable: true }) : new PointerEvent(type, init));
    };
    const settle = () => new Promise((r) => setTimeout(r, 50));
    const open = () => field().getAttribute('aria-expanded') === 'true';
    const fresh = async () => { root.render(createElement('div')); await settle(); draw(); await settle(); };
    try {
      draw();
      await ctx.step('scroll', async () => {
        send('pointerdown', 'touch');
        await settle();
        send('pointercancel', 'touch');
        await settle();
        if (open()) throw new Error('ein aufgesetzter Finger hat das Feld geöffnet');
      });
      await ctx.step('tap', async () => {
        await fresh();
        send('pointerdown', 'touch');
        send('pointerup', 'touch');
        send('click', 'touch');
        await settle();
        if (!open()) throw new Error('ein Tippen hat das Feld nicht geöffnet');
      });
      await ctx.step('mouse', async () => {
        await fresh();
        send('pointerdown', 'mouse');
        await settle();
        if (!open()) throw new Error('ein Mausdruck hat das Feld nicht geöffnet');
      });
    } finally {
      done();
    }
  },
});

/**
 * 5137 (0.1, 0.1.8): a centred sheet stands where it is drawn. Renders the real
 * `AdaptiveSheet` (with a scrolling list of rows, like Kreis „Neue Gruppe")
 * and the real `CenteredDialog` in this device's engine, on the stacked layer,
 * and measures them once the open animation is over: no `translate`/`transform`
 * stays on the surface (a static translate made WebKit report every row of the
 * list as a box several rows tall, 5112), the card stands in the middle of the
 * visible area — from `sm:` for the sheet, below it at the bottom edge — and
 * the centre of every visible row hits that row and no other. Pure: nothing of
 * the person's is read or written; both surfaces are closed again.
 */
const dialogCentre = scenarioOf({
  id: 'connection.dialog-centre',
  timeoutMs: 25_000,
  async run(ctx) {
    const MARK = 'testlauf-dialog-centre';
    // 5903: a hang here (kind2 hidden, no frames) left this sheet open on the
    // screen; the root now goes with the run's abort.
    const { root, done } = probeRoot(ctx.signal);
    const px = (name: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
    const surface = () => {
      const el = document.querySelector(`.${MARK}`);
      if (!el) throw new Error('die Fläche ist nicht gezeichnet');
      return el as HTMLElement;
    };
    const rows = Array.from({ length: 12 }, (_, i) => `Zeile ${i + 1}`);
    const draw = async (kind: 'sheet' | 'card') => {
      const list = createElement('ul', { key: 'list', className: 'flex-1 overflow-y-auto divide-y divide-line', 'data-centre': 'list' },
        ...rows.map((label) => createElement('li', { key: label },
          createElement('button', { type: 'button', 'data-centre': 'row', className: 'w-full min-h-[44px] px-4 py-3 text-start' }, label))));
      const head = createElement(DialogTitle, { key: 'head', className: 'px-4 py-3 text-base font-bold' }, 'Testlauf');
      const props = { open: true, onClose: () => {}, layer: 'stacked' as const, padding: 'none' as const, ariaLabel: 'Testlauf' };
      flushSync(() => root.render(kind === 'sheet'
        ? createElement(AdaptiveSheet, { ...props, size: 'lg', className: `${MARK} flex flex-col overflow-hidden`, children: [head, list] })
        : createElement(CenteredDialog, { ...props, className: MARK, children: [head, createElement('p', { key: 'p', className: 'px-4 pb-4' }, 'Mitte')] })));
      // Open animations run 200–300 ms; measured before, the surface is still moving.
      // A slow engine (5206: kind2's WebKitGTK) may need longer than the nominal
      // time, so wait until the animations of the surface really ended, capped at 5 s.
      await new Promise((r) => setTimeout(r, 300));
      const el = document.querySelector(`.${MARK}`) as HTMLElement | null;
      const running = el?.getAnimations?.({ subtree: true }) ?? [];
      await Promise.race([
        Promise.allSettled(running.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 5_000)),
      ]);
      // 5903: a hidden window draws no frames — never wait for one unbounded.
      await Promise.race([
        new Promise((r) => requestAnimationFrame(() => r(null))),
        new Promise((r) => setTimeout(r, 1_000)),
      ]);
    };
    const still = (el: HTMLElement) => {
      const cs = getComputedStyle(el);
      for (const [prop, v] of [['translate', cs.translate], ['transform', cs.transform], ['scale', cs.scale]] as const) {
        if (v && v !== 'none') throw new Error(`nach dem Öffnen steht noch ${prop}: ${v}`);
      }
    };
    const centred = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const top = px('--banner-row-bottom');
      const bottom = window.innerHeight - px('--kb-inset');
      const dx = r.left + r.width / 2 - window.innerWidth / 2;
      const dy = r.top + r.height / 2 - (top + bottom) / 2;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) throw new Error(`die Mitte liegt ${Math.round(dx)}/${Math.round(dy)} px daneben (${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)})`);
      if (r.left < -1 || r.right > window.innerWidth + 1) throw new Error('die Fläche ragt seitlich aus dem Fenster');
    };
    try {
      await ctx.step('sheet', async () => {
        await draw('sheet');
        const el = surface();
        still(el);
        if (window.matchMedia('(min-width: 640px)').matches) centred(el);
        else {
          const r = el.getBoundingClientRect();
          const bottom = window.innerHeight - px('--kb-inset');
          if (Math.abs(r.bottom - bottom) > 2) throw new Error(`das Blatt endet bei ${Math.round(r.bottom)} statt am unteren Rand ${Math.round(bottom)}`);
        }
      });
      await ctx.step('card', async () => {
        await draw('card');
        const el = surface();
        still(el);
        centred(el);
      });
      await ctx.step('rows', async () => {
        await draw('sheet');
        const list = surface().querySelector('[data-centre="list"]');
        if (!list) throw new Error('keine Liste im Blatt');
        const box = list.getBoundingClientRect();
        let hit = 0;
        for (const b of list.querySelectorAll<HTMLElement>('[data-centre="row"]')) {
          const r = b.getBoundingClientRect();
          if (r.height > 120) throw new Error(`„${b.textContent}" ist ${Math.round(r.height)} px hoch`);
          // 5434: 1 px slack — a fractional scale (kind2's WebKitGTK) snaps the
          // row and the list box to different sub-pixels at the edges.
          if (r.top < box.top - 1 || r.bottom > box.bottom + 1) continue; // scrolled out of the list
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const got = at?.closest('[data-centre="row"]');
          // 5534: an in-app toast (z-300, top centre) stands above every surface by design;
          // a real incoming request on the device may cover a row — not the sheet's fault.
          if (got !== b && at?.closest('[data-app-toast]')) continue;
          if (got !== b) {
            // 5263: name what covers the row (tag, class, text) so a one-off overlay is identifiable.
            const who = at ? `${at.tagName}${at.className && typeof at.className === 'string' ? `.${at.className.trim().split(/\s+/).slice(0, 4).join('.')}` : ''}${at.closest(`.${MARK}`) ? ' (im Blatt)' : ' (außerhalb des Blatts)'} „${(at.textContent ?? '').trim().slice(0, 40)}"` : 'nichts';
            throw new Error(`die Mitte von „${b.textContent}" trifft ${got ? `„${got.textContent}"` : who}`);
          }
          hit++;
        }
        if (!hit) {
          // 5434: name the measures so a red says whether the list collapsed or the window is too low.
          const first = list.querySelector<HTMLElement>('[data-centre="row"]')?.getBoundingClientRect();
          const sr = surface().getBoundingClientRect();
          const n = (v: number) => Math.round(v * 10) / 10;
          throw new Error(`keine Zeile sichtbar (Fenster ${window.innerWidth}×${window.innerHeight} @${n(window.devicePixelRatio)}, Blatt ${n(sr.top)}–${n(sr.bottom)}, Liste ${n(box.top)}–${n(box.bottom)}, Zeile 1 ${first ? `${n(first.top)}–${n(first.bottom)}` : 'fehlt'})`);
        }
      });
    } finally {
      done();
    }
  },
});

/**
 * 5900 (0.1.7): a button label never runs past its button. Renders the real
 * `Button` in this device's engine: three `flex-1` buttons sharing one row as
 * wide as a 390-px phone's sheet (342 px) — a long phrase, one long German
 * word, a short label — the form that ran „…eder in Betrieb nehm…" past both
 * edges (5356ce). Each label must stay inside its button (it wraps instead),
 * the row must not run past its width, and every button keeps its 44 × 44 tap
 * floor. Pure: nothing of the person's is read or written; the probe stands
 * off-screen and is removed again.
 */
const buttonWrap = scenarioOf({
  id: 'connection.button-wrap',
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:358px;');
    const labels = ['Wieder in Betrieb nehmen', 'Wiederherstellungsschlüsselverwaltung', 'Notfall'];
    const draw = async () => {
      flushSync(() => root.render(createElement('div', { 'data-wrap': 'row', style: { display: 'flex', gap: 8, width: 342 } },
        ...labels.map((label, i) => createElement(Button, { key: label, size: i === 1 ? 'sm' : 'md', className: 'flex-1', 'data-wrap': 'button' } as never, label)))));
      // Fonts and layout settle within a frame; a hidden window draws none (5903).
      await Promise.race([
        new Promise((r) => requestAnimationFrame(() => r(null))),
        new Promise((r) => setTimeout(r, 1_000)),
      ]);
    };
    const buttons = () => Array.from(host.querySelectorAll<HTMLElement>('[data-wrap="button"]'));
    const past = (el: HTMLElement) => el.scrollWidth - el.clientWidth;
    try {
      await ctx.step('row', async () => {
        await draw();
        const row = host.querySelector<HTMLElement>('[data-wrap="row"]');
        if (!row || buttons().length !== 3) throw new Error('die Knopf-Reihe ist nicht gezeichnet');
        const over = past(row);
        if (over > 1) throw new Error(`die Reihe läuft ${over} px über ihre Breite`);
        const first = buttons()[0];
        if (past(first) > 1) throw new Error(`„${labels[0]}" läuft ${past(first)} px über seinen Knopf`);
        const lines = Math.round(first.getBoundingClientRect().height);
        ctx.figures?.({ phraseHeight: lines });
      });
      await ctx.step('word', async () => {
        const word = buttons()[1];
        if (!word) throw new Error('der Knopf mit dem langen Wort fehlt');
        if (past(word) > 1) throw new Error(`„${labels[1]}" läuft ${past(word)} px über seinen Knopf`);
      });
      await ctx.step('tap', async () => {
        for (const b of buttons()) {
          const r = b.getBoundingClientRect();
          if (r.width < 43.5 || r.height < 43.5) throw new Error(`„${b.textContent}" misst nur ${Math.round(r.width)}×${Math.round(r.height)} px`);
        }
      });
    } finally {
      done();
    }
  },
});

/**
 * 5969 (0.1.13, 0.1.64): an announcement that appears is announced. A reader
 * speaks a live region only when its CONTENT changes while it already stands;
 * one that comes together with its text stays silent. Renders the real
 * `LiveRegion`, `InlineError` and `ReadingPlaceholder` in this device's
 * engine: the empty region already stands with its role and takes no room
 * (`empty:sr-only`), and when the text comes it lands in the SAME node with
 * the SAME role — never a new node, never a role switched on. Pure: nothing
 * of the person's is read or written; the probe stands off-screen.
 */
const liveRegionProbe = scenarioOf({
  id: 'connection.live-region',
  timeoutMs: 20_000,
  async run(ctx) {
    const { root, host, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:320px;');
    const draw = (el: ReturnType<typeof createElement>) => flushSync(() => root.render(el));
    const region = (role: string): HTMLElement => {
      const el = host.querySelector<HTMLElement>(`[role="${role}"]`);
      if (!el) throw new Error(`keine Region mit role="${role}" steht`);
      return el;
    };
    const hidden = (el: HTMLElement) => {
      const cs = getComputedStyle(el);
      return cs.position === 'absolute' && el.getBoundingClientRect().width <= 1;
    };
    const same = (before: HTMLElement, role: string, live: string, text: string) => {
      const after = region(role);
      if (after !== before) throw new Error('die Region wurde mit dem Text neu eingehängt — sie bleibt stumm');
      if (after.getAttribute('aria-live') !== live) throw new Error(`aria-live ist „${after.getAttribute('aria-live')}" statt „${live}"`);
      if (!(after.textContent ?? '').includes(text)) throw new Error(`der Text „${text}" steht nicht in der Region`);
      if (hidden(after)) throw new Error('die gefüllte Region ist noch unsichtbar (sr-only)');
    };
    try {
      await ctx.step('frame', async () => {
        draw(createElement(LiveRegion, { tone: 'polite' }, null));
        const before = region('status');
        if (before.getAttribute('aria-live') !== 'polite') throw new Error('die leere Region sagt nicht aria-live="polite"');
        if (!hidden(before)) throw new Error(`die leere Region nimmt Platz ein (${Math.round(before.getBoundingClientRect().width)} px breit)`);
        draw(createElement(LiveRegion, { tone: 'polite' }, createElement('p', null, 'Ansage')));
        same(before, 'status', 'polite', 'Ansage');
      });
      await ctx.step('error', async () => {
        draw(createElement(InlineError, null, null));
        const before = region('alert');
        if (!hidden(before)) throw new Error('die leere Fehlerzeile nimmt Platz ein');
        draw(createElement(InlineError, null, 'Speichern ging nicht'));
        same(before, 'alert', 'assertive', 'Speichern ging nicht');
      });
      await ctx.step('late', async () => {
        draw(createElement(ReadingPlaceholder, { phase: 'grey', shape: 'rows', count: 2 }));
        const before = region('status');
        if (!before.querySelector('[data-reading-placeholder]')) throw new Error('die grauen Zeilen stehen nicht in der Region');
        const title = i18n.t('common.readingLateTitle');
        draw(createElement(ReadingPlaceholder, { phase: 'late', shape: 'rows', count: 2 }));
        same(before, 'status', 'polite', title);
      });
    } finally {
      done();
    }
  },
});

/**
 * 3642cd: the app model runs in the shared core (0.134) — on this device's
 * engine, not only in the gate's browser. The start module stands, the cards
 * module comes after the first paint (0.134.5); the age gate answers from the
 * core (0.134.3); the look round-trips through the core's settings part
 * (2.4.2 light/dark, put back afterwards); the app lock's rules answer from the
 * core (2.8) without switching anything on.
 */
const appCore = scenarioOf({
  id: 'connection.app-core',
  timeoutMs: 45_000,
  async run(ctx) {
    await ctx.step('core', async () => {
      if (!appCoreStarted()) throw new Error('the start module of the core is not running');
      await Promise.race([whenCards(), new Promise((r) => setTimeout(r, 30_000))]);
      if (!cardsReady()) throw new Error('the cards module did not load within 30 s');
    });
    await ctx.step('age', async () => {
      const level = loadFskLevel();
      if (![0, 6, 12, 14, 16, 18, 21].includes(level)) throw new Error(`the core gives level ${level}`);
      if (!isTileReachable('calendar')) throw new Error('Alltag (level 0) is closed by the core');
      if (!isTileReachable('settings')) throw new Error('a screen without a tile is closed by the core');
      if (tileForScreen('spaces') !== 'community') throw new Error(`spaces → ${tileForScreen('spaces')}`);
    });
    await ctx.step('look', async () => {
      const before = loadTheme();
      const flipped = before.mode === 'dark' ? 'light' : 'dark';
      try {
        if (!saveTheme({ ...before, mode: flipped })) throw new Error('the core did not store the look');
        const read = loadTheme().mode;
        if (read !== flipped) throw new Error(`stored ${flipped}, read back ${read}`);
      } finally {
        saveTheme(before);
      }
      if (!themesEqual(loadTheme(), before)) throw new Error('the look did not come back as it was');
    });
    await ctx.step('lock', async () => {
      if (!isValidPinFormat('482915') || isValidPinFormat('48a9')) throw new Error('PIN format rule answers wrong');
      const wait = unlockWaitMs();
      if (!(wait >= 0)) throw new Error(`unlock wait ${wait}`);
      const auto = getAutoLockSettings();
      if (!setAutoLockSettings(auto)) throw new Error('the core did not store the auto-lock settings');
      const again = getAutoLockSettings();
      if (JSON.stringify(again) !== JSON.stringify(auto)) throw new Error(`auto-lock ${JSON.stringify(auto)} read back ${JSON.stringify(again)}`);
    });
  },
});

/**
 * 5522c (0.56): the delivery queue on this device's own engine and store.
 * One test order is parked under `testlauf-queue@testlauf` — a target with an
 * identity mark, so it never travels to a sister device — read back 300 times
 * (each read answers it, and the reads stay cheap: since 5522a an unchanged
 * queue is not copied into the core again), then removed, and the removal is
 * seen at once. A leftover of a broken run is cleared first.
 */
const DELIVERY_QUEUE_TEST_TARGET = 'testlauf-queue@testlauf';
const DELIVERY_QUEUE_READS = 300;
/** Average per read; the kind2 PC needed ~6 ms per read of its ~480 k queue before 5522a. */
const DELIVERY_QUEUE_READ_MAX_MS = 3;

const deliveryQueue = scenarioOf({
  id: 'connection.delivery-queue',
  timeoutMs: 20_000,
  async run(ctx) {
    const target = DELIVERY_QUEUE_TEST_TARGET;
    const receipt = `testlauf-${Date.now().toString(36)}`;
    const left = loadOrders(target).map((o) => o.receipt);
    if (left.length) removeOrders(target, left);
    try {
      await ctx.step('park', async () => {
        if (!enqueueOrder('text', null, target, receipt, { msgId: receipt })) throw new Error('the queue did not park the order');
        const mine = loadOrders(target).filter((o) => o.receipt === receipt);
        if (mine.length !== 1) throw new Error(`read back ${mine.length} orders instead of 1`);
      });
      await ctx.step('reads', async () => {
        const start = performance.now();
        for (let n = 0; n < DELIVERY_QUEUE_READS; n++) {
          const got = loadOrders(target);
          if (got.length !== 1 || got[0].receipt !== receipt) throw new Error(`read ${n + 1} answered ${got.length} orders`);
        }
        const each = (performance.now() - start) / DELIVERY_QUEUE_READS;
        if (each > DELIVERY_QUEUE_READ_MAX_MS) throw new Error(`a read took ${each.toFixed(2)} ms on average (limit ${DELIVERY_QUEUE_READ_MAX_MS} ms)`);
      });
      await ctx.step('remove', async () => {
        const gone = removeOrders(target, [receipt]);
        if (gone.length !== 1) throw new Error(`removed ${gone.length} orders instead of 1`);
        const still = loadOrders(target).length;
        if (still !== 0) throw new Error(`${still} orders still read after the removal`);
      });
    } finally {
      const rest = loadOrders(target).map((o) => o.receipt);
      if (rest.length) removeOrders(target, rest);
    }
  },
});

/**
 * 5743d (card 0.80): the ended-order sweep on this device's core — the keep
 * time (7 days, 24 h in the test world), the families it sweeps (since 5743
 * the file queue too, never the circle queues), which ended orders leave
 * (not a millisecond before end plus keep, an absence holds a message), and
 * „Erneut senden“ after a file's order left: parked anew only from my own
 * bytes still on this device, never theirs, never into a group I left. Made-up
 * orders asked of the core — nothing stored, nothing sent.
 */
const endedOrders = scenarioOf({
  id: 'connection.ended-orders',
  timeoutMs: 20_000,
  async run(ctx) {
    const DAY = 86_400_000;
    await ctx.step('keep', async () => {
      const people = endedOrderKeepMs(false);
      const test = endedOrderKeepMs(true);
      if (people !== 7 * DAY || test !== DAY) throw new Error(`Haltezeit ${people} / ${test} ms statt 7 Tage / 24 h`);
    });
    await ctx.step('families', async () => {
      const fam = deliveryAsk<string[]>({ q: 'endedFamilies' });
      for (const f of ['text', 'task', 'calendar', 'chat', 'house', 'file']) {
        if (!fam.includes(f)) throw new Error(`die Warteschlange „${f}“ wird nicht aufgeräumt: ${JSON.stringify(fam)}`);
      }
      if (fam.includes('circle')) throw new Error('die Kreis-Warteschlangen werden aufgeräumt');
    });
    await ctx.step('due', async () => {
      const order = (kind: string, receipt: string, attempts = 0) => JSON.stringify({ kind, target: 'AL-P', receipt, triesUntil: 1_000, attemptsBy: { 'AL-ME': attempts } });
      const orders = [
        { order: order('message', 'text'), hold: null },
        { order: order('file', 'file'), hold: null },
        { order: order('group-file', 'group-file'), hold: null },
        { order: order('message', 'held'), hold: 1_000 + 10 * DAY },
      ];
      const leaving = (now: number) => deliveryAsk<Array<[string, string[]]>>({ q: 'endedDue', orders, now, keepMs: DAY }).flatMap(([, r]) => r).join(',');
      const early = leaving(1_000 + DAY - 1);
      if (early !== '') throw new Error(`vor Ablauf der Haltezeit gehen schon: ${early}`);
      const after = leaving(1_000 + DAY);
      if (after !== 'text,file,group-file') throw new Error(`nach der Haltezeit gehen „${after}“ statt Text und beide Dateien (eine Abwesenheit hält die Nachricht)`);
    });
    await ctx.step('resend', async () => {
      const record = JSON.stringify({ id: 'chat:m', parked: { b: 'm' }, reached: {}, ended: { b: 'm' } });
      const left = (found: object | null, ended: string[] = []) => deliveryAsk<string[]>({ q: 'sa', part: 'leftText', record, found, ended }).join(',');
      if (left({ mine: true, plainText: false, file: true, group: null }) !== 'b') throw new Error('meine Datei mit ihren Bytes hier wird nicht neu abgelegt');
      if (left({ mine: true, plainText: false, group: null }) !== '') throw new Error('eine Datei ohne ihre Bytes wird neu abgelegt');
      if (left({ mine: false, plainText: false, file: true, group: null }) !== '') throw new Error('eine fremde Datei wird als meine neu abgelegt');
      if (left({ mine: true, plainText: false, file: true, group: 'g' }, ['g']) !== '') throw new Error('eine Datei geht neu in einen Kreis, den ich verlassen habe');
      if (left({ mine: true, plainText: true, group: null }) !== 'b') throw new Error('mein Text wird nicht mehr neu abgelegt');
    });
  },
});

/**
 * 3767i (0.134.6): the P2P line's frames on this device's core — the start
 * module, on the device's own engine (WebKit, the Android WebView, WebView2),
 * not only in the gate's browser. The compact frame packs and reads back a
 * text with a lone surrogate and a base64 run; the outer frame keeps its type
 * and body and refuses a cut one; the Olm frame types sit apart from
 * Signal's; two fresh ECDH halves reach one line key (held by the core), a
 * text and a relay frame open on the other side, a changed byte and an `ek`
 * carrying a private key are refused. Nothing is sent, nothing is stored.
 */
const p2pFrames = scenarioOf({
  id: 'connection.p2p-frames',
  timeoutMs: 20_000,
  async run(ctx) {
    const nonce = newNonce();
    await ctx.step('pack', async () => {
      const text = `Testlauf ${nonce} \uD800 ${'QUJD'.repeat(20)}`;
      const back = unpackPlaintext(packPlaintext(text, 'chat'));
      if (back.text !== text) throw new Error('the packed text does not read back as it was');
      if (back.appType !== 'chat') throw new Error(`the app type reads back as ${back.appType}`);
      if (!packPlaintextChecked(text, 'chat')) throw new Error('the checked packer refuses a text it can pack');
      if (unpackPlaintext(packPlaintext(text)).appType !== null) throw new Error('an untagged text reads back with an app type');
    });
    await ctx.step('frame', async () => {
      const body = new Uint8Array([1, 2, 3, 250, 251, 252]);
      const parts = decodeFrame(encodeFrame(3, body));
      if (parts.type !== 3) throw new Error(`the frame type reads back as ${parts.type}`);
      if (parts.body.length !== body.length || parts.body.some((b, i) => b !== body[i])) throw new Error('the frame body does not read back as it was');
      let refused = false;
      try { decodeFrame(new Uint8Array([COMPACT_WIRE_VERSION])); } catch { refused = true; }
      if (!refused) throw new Error('a cut frame was read');
    });
    await ctx.step('olm', async () => {
      if (olmFrameType(0) !== OLM_FRAME_TYPE_PRE_KEY || olmFrameType(1) !== OLM_FRAME_TYPE_NORMAL) throw new Error('the Olm frame types moved');
      if (olmTypeOfFrame(OLM_FRAME_TYPE_NORMAL) !== 1) throw new Error('an Olm frame does not give its type back');
      if (olmTypeOfFrame(1) !== null || olmTypeOfFrame(3) !== null) throw new Error('a Signal frame reads as Olm');
    });
    await ctx.step('ecdh', async () => {
      const a = await generateEphemeralKeyPair();
      const b = await generateEphemeralKeyPair();
      const aEk = await exportECDHPublicKey(a.publicKey);
      const bEk = await exportECDHPublicKey(b.publicKey);
      const ka = await deriveSessionKey(a.privateKey, await importECDHPublicKey(bEk));
      const kb = await deriveSessionKey(b.privateKey, await importECDHPublicKey(aEk));
      const text = `Testlauf ${nonce} ✓`;
      const ct = await encryptMessage(ka, text);
      if ((await decryptMessage(kb, ct)) !== text) throw new Error('the other half does not open the text');
      const frame = JSON.parse(await sealEcdhFrame(ka, text, 'chat')) as { t?: unknown; ct?: unknown };
      if (frame.t !== 'chat' || typeof frame.ct !== 'string') throw new Error('the relay frame lacks its type or text');
      if ((await decryptMessage(kb, frame.ct)) !== text) throw new Error('the other half does not open the relay frame');
      const bytes = binaryStringToBytes(atob(ct));
      bytes[bytes.length - 1] ^= 1;
      let refused = false;
      try { await decryptMessage(kb, bytesToBase64(bytes)); } catch { refused = true; }
      if (!refused) throw new Error('a changed byte was opened');
      const priv = await crypto.subtle.exportKey('jwk', a.privateKey);
      refused = false;
      try { await importECDHPublicKey(priv); } catch { refused = true; }
      if (!refused) throw new Error('an ek carrying a private key was taken');
    });
  },
});

/**
 * 4928u (0.134.8 part 4a, 4928c): the sync engine's change history on this
 * device's core — card 4's part `sync` over `transport::sync::history`, the
 * same rows every own change and every sibling's answer records into. Read
 * only: nothing is recorded, nothing is written, the device's own history
 * stays as it was. The part answers with a horizon at or below the sequence;
 * a request from before the horizon gets the full state, one from after the
 * newest sequence an empty delta; a made-up entry's change time is the
 * history's upper bound (not later than the newest sequence, never 0); the
 * stored text, where there is one, is what the core holds or an earlier
 * stand of it (written a moment later, 3660), every row with its sequence;
 * a made-up sibling has no watermark.
 */
const syncHistory = scenarioOf({
  id: 'connection.sync-history',
  timeoutMs: 10_000,
  async run(ctx) {
    if (!appCoreStarted()) throw new Error('the start module of the core is not running');
    type Since = { seq: number; start: number; full: boolean; rows: unknown[] };
    const since = (q: Record<string, unknown>) => queryCard<Since>(CoreCard.Account, { sync: { q: 'historySince', ...q } });
    let head: Since = { seq: 0, start: 0, full: true, rows: [] };
    await ctx.step('horizon', async () => {
      head = since({ since: null });
      if (!head.full) throw new Error('a request „since never" did not get the full state');
      if (!Number.isFinite(head.seq) || !Number.isFinite(head.start)) throw new Error(`seq ${head.seq}, start ${head.start}`);
      if (head.start > head.seq) throw new Error(`the horizon ${head.start} lies after the newest sequence ${head.seq}`);
      if (!since({ since: head.start - 1 }).full) throw new Error('a request from before the horizon did not get the full state');
    });
    await ctx.step('delta', async () => {
      const after = since({ since: Number.MAX_SAFE_INTEGER });
      if (after.full) throw new Error('a request after the newest sequence got the full state');
      if (after.rows.length) throw new Error(`${after.rows.length} rows newer than the newest sequence`);
      const pot = `testlauf-${newNonce()}`;
      const at = queryCard<number[]>(CoreCard.Account, { sync: { q: 'changedAtMany', pot, ids: ['a', 'b'] } });
      if (at.length !== 2 || at[0] !== at[1]) throw new Error(`made-up entries got ${JSON.stringify(at)}`);
      if (!(at[0] > 0) || at[0] > Math.max(head.seq, Date.now()) + 60 * 60_000) throw new Error(`a made-up entry's change time ${at[0]} is no upper bound`);
    });
    await ctx.step('stored', async () => {
      const raw = readLocal(SYNC_HISTORY_KEY);
      if (raw === null) return; // nothing written yet on this device
      const h = JSON.parse(raw) as { seq?: unknown; start?: unknown; entries?: Record<string, { s?: unknown }> };
      if (typeof h.seq !== 'number' || typeof h.start !== 'number' || !h.entries) throw new Error('the stored history is no history');
      if (h.seq > since({ since: null }).seq) throw new Error(`the stored sequence ${h.seq} is ahead of the core's`);
      const bad = Object.values(h.entries).filter((r) => typeof r?.s !== 'number').length;
      if (bad) throw new Error(`${bad} stored rows without a sequence`);
      if (Object.keys(h.entries).length > 4000) throw new Error(`${Object.keys(h.entries).length} stored rows, past the cap`);
    });
    await ctx.step('peer', async () => {
      const seq = queryCard<unknown>(CoreCard.Account, { sync: { q: 'peerSeq', peer: `testlauf-${newNonce()}` } });
      if (seq !== null) throw new Error(`a made-up sibling has the watermark ${JSON.stringify(seq)}`);
    });
  },
});

/**
 * 6040 (card 2.7.11): „Schlüssel-Wechsel steht noch aus". `prune`: the
 * remover's open list on this device's core is brought to the account's
 * device list — a made-up list of two targets, one of them gone from the
 * account, keeps only the linked one; nothing gone keeps it as it is; the last
 * one gone says the rotation is over. The person's own open list (if any) is
 * read before and written back in the same synchronous turn, so nothing of
 * theirs changes and nothing is sent. `lines`: the real card with two made-up
 * devices that this device never saw — the description without names, one
 * line each with its name, „von hier aus noch nie gesehen" and „Öffnen", and
 * the remove hint. `open`: „Öffnen" opens exactly that device. `empty`: no
 * waiting device, no card. Off-screen, for a moment only.
 */
const keyRotationCard = scenarioOf({
  id: 'connection.key-rotation-card',
  timeoutMs: 20_000,
  async run(ctx) {
    const rot = (q: Record<string, unknown>) => queryCard<string | null>(CoreCard.Account, { rotation: q });
    const act = (a: Record<string, unknown>) => actCard<string | null>(CoreCard.Account, { rotation: a });
    const gone = `testlauf-weg-${newNonce()}`;
    const kept = `testlauf-da-${newNonce()}`;
    await ctx.step('prune', async () => {
      const own = rot({ q: 'pending' });
      const results: string[] = [];
      let left: unknown = null;
      try {
        act({ op: 'save', pending: JSON.stringify({ rotatedAt: '2026-01-01T00:00:00.000Z', targets: [gone, kept] }) });
        results.push(String(act({ op: 'keep', allowed: JSON.stringify([kept, gone]) })));
        results.push(String(act({ op: 'keep', allowed: JSON.stringify([kept]) })));
        const text = rot({ q: 'pending' });
        left = text === null ? null : (JSON.parse(text) as { targets?: unknown }).targets;
        results.push(String(act({ op: 'keep', allowed: JSON.stringify([]) })));
      } finally {
        act({ op: 'save', pending: own ?? undefined });
      }
      if (rot({ q: 'pending' }) !== own) throw new Error('die eigene offene Liste kam nicht unverändert zurück');
      if (results[0] !== 'none') throw new Error(`beide noch im Konto: „${results[0]}" statt „none"`);
      if (results[1] !== 'rest') throw new Error(`eins weg: „${results[1]}" statt „rest"`);
      if (JSON.stringify(left) !== JSON.stringify([kept])) throw new Error(`übrig blieb ${JSON.stringify(left)} statt nur das verknüpfte Gerät`);
      if (results[2] !== 'last') throw new Error(`das letzte weg: „${results[2]}" statt „last"`);
    });
    const names: Record<string, string> = { [gone]: 'Prüf-Gerät 1', [kept]: 'Prüf-Gerät 2' };
    let opened: string[] = [];
    const render = (ids: string[]) => {
      const pr = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      flushSync(() => pr.root.render(createElement(KeyRotationPendingCard, {
        ids,
        labelOf: (id: string) => names[id] ?? id,
        onOpen: (id: string) => { opened.push(id); },
      })));
      return pr;
    };
    await ctx.step('lines', async () => {
      const { host, done } = render([gone, kept]);
      try {
        const text = host.textContent ?? '';
        const want = [
          i18n.t('settings.deviceKeyRotationPendingTitle'),
          i18n.t('settings.deviceKeyRotationPendingDesc'),
          i18n.t('settings.deviceKeyRotationRemoveHint'),
          'Prüf-Gerät 1', 'Prüf-Gerät 2',
        ];
        for (const w of want) if (!text.includes(w)) throw new Error(`die Karte zeigt „${w}" nicht`);
        const never = i18n.t('settings.deviceKeyRotationNeverSeen');
        if (text.split(never).length - 1 !== 2) throw new Error(`„${never}" steht nicht bei beiden Geräten`);
        const buttons = Array.from(host.querySelectorAll('button')).filter((b) => b.textContent?.trim() === i18n.t('common.open'));
        if (buttons.length !== 2) throw new Error(`${buttons.length} Knöpfe „${i18n.t('common.open')}" statt 2`);
      } finally {
        done();
      }
    });
    await ctx.step('open', async () => {
      opened = [];
      const { host, done } = render([gone, kept]);
      try {
        const aria = i18n.t('settings.deviceOpenAria', { device: 'Prüf-Gerät 2' });
        const b = host.querySelector<HTMLButtonElement>(`button[aria-label="${aria}"]`);
        if (!b) throw new Error(`kein Knopf „${aria}"`);
        b.click();
        if (JSON.stringify(opened) !== JSON.stringify([kept])) throw new Error(`„Öffnen" öffnete ${JSON.stringify(opened)} statt Prüf-Gerät 2`);
      } finally {
        done();
      }
    });
    await ctx.step('empty', async () => {
      const { host, done } = render([]);
      try {
        if ((host.textContent ?? '').includes(i18n.t('settings.deviceKeyRotationPendingTitle'))) throw new Error('ohne wartendes Gerät steht die Karte da');
      } finally {
        done();
      }
    });
  },
});

/**
 * 4092 (card 2 part 7d, 2.10; 0.133): the own-device mesh's pieces on this
 * device's core — the same calls `device-sync-mesh.ts` makes on a pair room's
 * link. A frame of 150,010 characters is cut into four pieces under its id, a
 * short one stays whole; the pieces, shuffled and one sent twice, give the
 * frame back exactly once; a piece naming another total for the same frame, a
 * total of 0 or over 4,000 and a broken index are not handed up; after the
 * room's pieces are dropped (the link torn down) the rest of a frame gives
 * nothing. It runs on a test room of its own, never a real pair room; nothing
 * is sent, nothing is stored. The two-device half — such a frame over a real
 * DataChannel — needs two linked devices of one account, which the test world
 * has not: `tests/device-sync-mesh-2ctx.spec.ts` runs it in the rig.
 */
const meshPieces = scenarioOf({
  id: 'connection.mesh-pieces',
  timeoutMs: 20_000,
  async run(ctx) {
    const room = `testlauf-stuecke-${newNonce()}`;
    const id = `testlauf-${newNonce()}`;
    const big = `{"t":"testlauf","d":"${'x'.repeat(150_010 - 22)}"}`;
    let pieces: string[] = [];
    const piece = (i: number, n: number, d: string) => JSON.stringify({ __dsc: id, i, n, d });
    try {
      await ctx.step('split', async () => {
        pieces = framePieces(big, id);
        if (pieces.length !== 4) throw new Error(`${pieces.length} pieces for ${big.length} characters, 4 expected`);
        for (const p of pieces) {
          const o = JSON.parse(p) as { __dsc?: unknown; n?: unknown };
          if (o.__dsc !== id || o.n !== 4) throw new Error('a piece does not carry the frame id and its total');
        }
        const small = '{"t":"testlauf"}';
        const whole = framePieces(small, id);
        if (whole.length !== 1 || whole[0] !== small) throw new Error('a short frame was cut');
      });
      await ctx.step('join', async () => {
        const order = [pieces[2], pieces[0], pieces[2], pieces[3]];
        for (const p of order) {
          if (takeFramePiece(room, p) !== null) throw new Error('a frame came up before its last piece');
        }
        if (takeFramePiece(room, pieces[1]) !== big) throw new Error('the last piece did not give the frame back as it was');
        if (takeFramePiece(room, pieces[1]) !== null) throw new Error('a repeated piece gave the frame a second time');
        const plain = '{"t":"testlauf"}';
        if (takeFramePiece(room, plain) !== plain) throw new Error('a text that is no piece did not go up as it came');
      });
      await ctx.step('refuse', async () => {
        const other = `testlauf-${newNonce()}`;
        const p0 = JSON.stringify({ __dsc: other, i: 0, n: 2, d: '{"t":' });
        if (takeFramePiece(room, p0) !== null) throw new Error('the first of two pieces came up');
        const wrongTotal = JSON.stringify({ __dsc: other, i: 1, n: 3, d: '"y"}' });
        if (takeFramePiece(room, wrongTotal) !== null) throw new Error('a piece naming another total was handed up');
        const right = JSON.stringify({ __dsc: other, i: 1, n: 2, d: '"x"}' });
        const got = takeFramePiece(room, right);
        if (got !== '{"t":"x"}') throw new Error(`the frame came back as ${got} — a piece naming another total got into it`);
        for (const bad of [piece(0, 0, 'x'), piece(0, 4_001, 'x'), piece(1.5, 4, 'x'), piece(4, 4, 'x')]) {
          if (takeFramePiece(room, bad) !== null) throw new Error(`a broken piece was handed up: ${bad.slice(0, 80)}`);
        }
      });
      await ctx.step('drop', async () => {
        const again = framePieces(big, `${id}-2`);
        takeFramePiece(room, again[0]);
        takeFramePiece(room, again[1]);
        dropFramePieces(room);
        if (takeFramePiece(room, again[2]) !== null || takeFramePiece(room, again[3]) !== null) {
          throw new Error('half a frame survived dropping the room');
        }
      });
    } finally {
      dropFramePieces(room);
    }
  },
});

/**
 * 3722f (card 2.3.6): the diagnostics as this device's core answers them —
 * a probe's switch round-trips and is put back, a line lands in the
 * recording and stands in its shareable text, what a line may carry is
 * masked (a code in a path, a long id, a foreign host), and the
 * „Automatisch senden" switch round-trips. Nothing is sent: the daily send
 * itself is the smoke's (diagnostics-auto-send). The one line it leaves is
 * marked `testlauf` in the `connection` probe.
 */
const diagnostics = scenarioOf({
  id: 'connection.diagnostics',
  timeoutMs: 20_000,
  async run(ctx) {
    const probe = 'connection';
    await ctx.step('switch', async () => {
      const before = isProbeEnabled(probe);
      try {
        setProbeEnabled(probe, !before);
        if (isProbeEnabled(probe) !== !before) throw new Error(`switched to ${!before}, the core reads ${isProbeEnabled(probe)}`);
      } finally {
        setProbeEnabled(probe, before);
      }
      if (isProbeEnabled(probe) !== before) throw new Error('the switch did not come back as it was');
    });
    const since = Date.now() - 1;
    const nonce = newNonce();
    await ctx.step('line', async () => {
      const before = isProbeEnabled(probe);
      try {
        if (!before) setProbeEnabled(probe, true);
        logDiag(probe, 'testlauf', `nonce=${nonce}`);
      } finally {
        if (!before) setProbeEnabled(probe, false);
      }
      const n = probeCount(probe, since);
      if (n < 1) throw new Error('the line did not land in the recording');
    });
    await ctx.step('text', async () => {
      const text = getProbeText(probe, 'Testlauf', since);
      if (!text.includes(nonce)) throw new Error('the shareable text does not carry the line');
      if (!text.includes('testlauf')) throw new Error('the shareable text lost the event name');
    });
    await ctx.step('mask', async () => {
      const path = maskDiagPath('/code/K7M2XQ');
      if (path.includes('K7M2XQ')) throw new Error(`a short code stays in the path: ${path}`);
      const id = shortId('AC-0123456789ABCDEFGH');
      if (id.includes('ABCDEFGH')) throw new Error(`a long id stays whole: ${id}`);
      const foreign = diagHostLabel(new URL('https://my-bucket.example.org/x'), 'aregoland.eu');
      if (foreign.own || foreign.host.includes('my-bucket')) throw new Error(`a foreign host stands as ${foreign.host}`);
    });
    await ctx.step('auto', async () => {
      const before = isDiagnosticsAutoSendOn();
      try {
        setDiagnosticsAutoSend(!before);
        if (isDiagnosticsAutoSendOn() === before) throw new Error(`switched to ${!before}, the core reads ${before}`);
      } finally {
        setDiagnosticsAutoSend(before);
      }
      if (isDiagnosticsAutoSendOn() !== before) throw new Error('„Automatisch senden" did not come back as it was');
    });
  },
});

/**
 * 4998 (card 4.54): the call diagnostics switch on this device. The switch
 * round-trips; a line logged while it is on stands in the text, one logged
 * while it is off does not; on an Android phone the shell's own call store
 * (CallDiagStore) is empty right after the switch went off. Before switching,
 * the shell's lines are fetched into the recording, so the device keeps what
 * it had (switching on again sets the cut-off „ab jetzt"). The switch is put
 * back as it was; the lines it leaves are marked `testlauf`.
 */
const callDiagnosticsSwitch = scenarioOf({
  id: 'connection.call-diagnostics',
  timeoutMs: 20_000,
  async run(ctx) {
    const before = isCallDiagnosticsEnabled();
    // The shell hands its whole store over on every drain (event callNativeDiag).
    const drainNative = async (): Promise<unknown> => {
      let got: unknown = undefined;
      const take = (e: Event) => { got = (e as CustomEvent<{ entries?: unknown }>).detail?.entries; };
      window.addEventListener('aregolandnative:call-native-diag', take);
      try {
        await invokeNativePlugin<void>('drain_pending_call_events');
        for (let i = 0; i < 20 && got === undefined; i++) await new Promise((r) => setTimeout(r, 50));
      } finally {
        window.removeEventListener('aregolandnative:call-native-diag', take);
      }
      return got;
    };
    const android = hasTauriAndroidShell();
    // Keep what the shell holds: it lands in the recording before the switch moves.
    if (android) await drainNative().catch(() => undefined);
    try {
      await ctx.step('switch', async () => {
        setCallDiagnosticsEnabled(!before);
        if (isCallDiagnosticsEnabled() !== !before) throw new Error(`switched to ${!before}, it reads ${isCallDiagnosticsEnabled()}`);
        setCallDiagnosticsEnabled(before);
        if (isCallDiagnosticsEnabled() !== before) throw new Error('the switch did not come back as it was');
      });
      const since = Date.now() - 1;
      const on = newNonce();
      await ctx.step('line', async () => {
        setCallDiagnosticsEnabled(true);
        logCallDiag('testlauf', `nonce=${on}`);
        if (!getCallDiagnosticsText(since).includes(on)) throw new Error('a line logged while on is not in the text');
      });
      const off = newNonce();
      await ctx.step('off', async () => {
        setCallDiagnosticsEnabled(false);
        logCallDiag('testlauf', `nonce=${off}`);
        if (getCallDiagnosticsText(since).includes(off)) throw new Error('a line logged while off stands in the text');
      });
      if (!android) {
        ctx.skip('native', 'no Android shell — only it has its own call store');
        return;
      }
      await ctx.step('native', async () => {
        // The switch is off here (step off); say it to the shell and wait for its answer.
        try {
          await invokeNativePlugin<void>('set_call_diag', { on: false });
        } catch (err) {
          if (isMissingNativeCommand(err)) { ctx.skip('native', 'this shell has no set_call_diag yet (older build)'); return; }
          throw err;
        }
        const raw = await drainNative();
        if (raw === undefined) throw new Error('the shell sent no call store on drain');
        const entries = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!Array.isArray(entries)) throw new Error('the shell sent no list');
        if (entries.length > 0) throw new Error(`the call store still holds ${entries.length} line(s) after the switch went off`);
      });
    } finally {
      setCallDiagnosticsEnabled(before);
    }
  },
});

/**
 * 5406p (card 4.138): the shell's call trail reaches the open page at once.
 * The 4.138 lines (`fcm:push` age/prio, `fcm:call-stale`, `fcm:cancel-other`)
 * are written by the FCM service and went to the page only on a drain (start,
 * back to visible) — with the app in front they never stood in „Anruf-Diagnose"
 * (5406i). Here the shell writes one line of its own (`notify_call_ended` →
 * `webview:call-ended`, outside a call it ends nothing) and the page must get
 * it handed over WITHOUT a drain, then show it in the trail as a native line.
 * The ttl and the stale drop need Google's push service and a phone kept
 * offline — that stays the live check of 5406c. Android shell only; skipped
 * while a call of this page runs. The switch is put back as it was.
 */
const nativeTrailLive = scenarioOf({
  id: 'calls.native-trail',
  timeoutMs: 20_000,
  async run(ctx) {
    const skipAll = (why: string) => { ctx.skip('live', why); ctx.skip('trail', why); };
    if (!hasTauriAndroidShell()) { skipAll('no Android shell — only it has its own call store'); return; }
    if (nativeCallSourcesActive()) { skipAll('a call runs on this device — its call state is not touched'); return; }
    const before = isCallDiagnosticsEnabled();
    let since = 0;
    let handed = false;
    const take = (e: Event) => {
      const raw = (e as CustomEvent<{ entries?: unknown }>).detail?.entries;
      try {
        const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(list) && list.some((x) => x && x.ev === 'webview:call-ended' && typeof x.t === 'number' && x.t >= since)) handed = true;
      } catch { /* not a list — not ours */ }
    };
    try {
      setCallDiagnosticsEnabled(true);
      try {
        await invokeNativePlugin<void>('set_call_diag', { on: true });
      } catch (err) {
        if (isMissingNativeCommand(err)) { skipAll('this shell has no set_call_diag yet (older build)'); return; }
        throw err;
      }
      // The page counts as listening once its own drain ran (callJsReady).
      await invokeNativePlugin<void>('drain_pending_call_events');
      await new Promise((r) => setTimeout(r, 400));
      window.addEventListener('aregolandnative:call-native-diag', take);
      since = Date.now();
      await ctx.step('live', async () => {
        await invokeNativePlugin<void>('notify_call_ended');
        for (let i = 0; i < 30 && !handed; i++) await new Promise((r) => setTimeout(r, 100));
        if (!handed) throw new Error('the shell wrote webview:call-ended but handed nothing to the page within 3 s (without a drain) — an Android build before 5406j?');
      });
      await ctx.step('trail', async () => {
        const text = getCallDiagnosticsText(since);
        if (!text.includes('webview:call-ended')) throw new Error('the handed-over native line does not stand in the call trail');
      });
    } finally {
      window.removeEventListener('aregolandnative:call-native-diag', take);
      setCallDiagnosticsEnabled(before);
    }
  },
});

/**
 * 3723e (card 2.3): Hilfe's requests on this device's engine — the support
 * rules moved into the core's cards module (0.134.4). The module loads; the
 * device's own list reads; an answer is sorted in (new and unread, both rows of
 * one ticket answered, one for a removed request dropped); a request's status
 * and waiting time follow 0.134.4 (no time without a `sentAt`); the attachment
 * check refuses an oversized file. All on made-up requests in memory: nothing
 * is stored, nothing is sent.
 */
const helpRequests = scenarioOf({
  id: 'connection.help-requests',
  timeoutMs: 45_000,
  async run(ctx) {
    await ctx.step('core', async () => {
      await Promise.race([reportsReady(), new Promise((r) => setTimeout(r, 30_000))]);
      if (!reportsLoaded()) throw new Error('the cards module with the support part did not load within 30 s');
    });
    await ctx.step('list', async () => {
      const own = loadSupportTickets();
      if (!Array.isArray(own)) throw new Error(`the own requests read as ${typeof own}`);
      if (own.some((t) => typeof t.ticket !== 'string' || t.hidden)) throw new Error('the list carries a removed or nameless request');
    });
    await ctx.step('merge', async () => {
      const answer = (ticket: string): { ticket: string } & SupportAnswer => ({ ticket, text: 'Testantwort', video: null, answeredAt: 2 });
      const list: SupportTicket[] = [
        { ticket: 'testlauf-a', text: 'a', sentAt: 1 },
        { ticket: 'testlauf-a', text: 'a', sentAt: 1 },
        { ticket: 'testlauf-b', text: null, sentAt: 1, hidden: true },
      ];
      const r = mergeAnswers(list, [answer('testlauf-a'), answer('testlauf-b')]);
      const rows = r.list.filter((t) => t.ticket === 'testlauf-a');
      if (rows.length !== 2 || rows.some((t) => t.answer?.text !== 'Testantwort' || t.unread !== true)) throw new Error('an answer did not reach both rows of its ticket, unread');
      if (r.list.find((t) => t.ticket === 'testlauf-b')?.answer) throw new Error('an answer to a removed request was taken in');
      if (r.neuTickets.join() !== 'testlauf-a') throw new Error(`new: ${r.neuTickets.join() || '(none)'}`);
      if (mergeAnswers(r.list, [answer('testlauf-a')]).neu !== 0) throw new Error('the same answer counted as new twice');
    });
    await ctx.step('status', async () => {
      const t: SupportTicket = { ticket: 'testlauf-c', text: 'c', sentAt: 5 };
      if (supportTicketStatus(t) !== 'waiting') throw new Error(`without an answer: ${supportTicketStatus(t)}`);
      if (supportWaitingSince(t) !== 5) throw new Error(`waits since ${supportWaitingSince(t)}, sent at 5`);
      const answered = { ...t, answer: { text: 'x', video: null, answeredAt: 6 } };
      if (supportTicketStatus(answered) !== 'answered') throw new Error(`with an answer: ${supportTicketStatus(answered)}`);
      if (supportTicketStatus({ ...answered, doneAt: 7 }) !== 'done') throw new Error('a closed request is not done');
      const broken = { ticket: 'testlauf-d', text: 'd' } as unknown as SupportTicket;
      if (supportWaitingSince(broken) !== null) throw new Error(`a request without sentAt waits since ${supportWaitingSince(broken)}`);
    });
    await ctx.step('files', async () => {
      if (checkSupportFiles([{ type: 'image/jpeg', size: 1000 }]) !== null) throw new Error('a small JPEG is refused');
      if (checkSupportFiles([{ type: 'image/jpeg', size: 11 * 1024 * 1024 }]) === null) throw new Error('an 11 MB file is let through');
    });
  },
});

const accentPainted = scenarioOf({
  id: 'connection.accent-painted',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('table', async () => {
      // 4319: a free accent carries the safe pair (`accentPaint`), a tone its own.
      const cfg = loadTheme();
      const accent = cfg.accentColor ?? cfg.accent;
      const root = getComputedStyle(document.documentElement);
      const light = Number(root.getPropertyValue('--accent-l-light'));
      const dark = Number(root.getPropertyValue('--accent-l-dark'));
      const want = accentPaint(cfg).l;
      if (light !== want.light || dark !== want.dark) {
        throw new Error(`${accent}: the page carries ${light} / ${dark}, accentPaint says ${want.light} / ${want.dark}`);
      }
    });
    const cells = await ctx.step('paint', async () => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:-10px;top:0;width:1px;height:1px;visibility:hidden';
      document.body.appendChild(probe);
      try {
        const resolve = (role: string) => {
          probe.style.color = `var(${role})`;
          return getComputedStyle(probe).color;
        };
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx2d) throw new Error('no 2d canvas on this device');
        const [text, soft, solid, onSolid] = ['--accent', '--accent-soft', '--accent', '--accent-fg'].map(resolve);
        const out = ACCENT_GROUNDS.map((ground) => {
          const g = resolve(ground);
          return { name: `text-accent on bg-accent-soft over ${ground.slice(2)}`, fg: paintedPixel(ctx2d, [g, text]), bg: paintedPixel(ctx2d, [g, soft]) };
        });
        out.push({ name: 'accent-fg on bg-accent', fg: paintedPixel(ctx2d, [onSolid]), bg: paintedPixel(ctx2d, [solid]) });
        return out;
      } finally {
        probe.remove();
      }
    });
    await ctx.step('contrast', async () => {
      const short = cells
        .map((c) => ({ ...c, ratio: contrastRatio(c.fg, c.bg) }))
        .filter((c) => c.ratio < 4.5)
        .map((c) => `${c.name} ${c.ratio.toFixed(2)} (rgb ${c.fg.join(',')} on ${c.bg.join(',')})`);
      if (short.length) throw new Error(`${loadTheme().accent} under 4.5: ${short.join('; ')}`);
    });
  },
});

/**
 * 3482 (card 2.3.7): the privacy policy, both versions. In the app: the
 * device's own language carries every privacy paragraph German has (what P17
 * checks by hand in one language). Public: the page of this device's server
 * world carries the §11 paragraphs word for word as German says them — the
 * two copies are kept by hand (2.3.7), and a paragraph like „Schreib uns“
 * (S11P4f, 3482b) that reached only one of them is the drift this catches.
 * Read as `datenschutz.html` from the test world's own origin (dev), so no
 * CORS is needed; the root domains' clean `/datenschutz` answers with an open
 * CORS header too (nginx, as /public-root).
 *
 * 3801: the page comes in some 50 ms; one that hangs names itself together
 * with a plain health GET, so a red tells a page fault from a device whose
 * whole HTTP line stood still. 3917: a hung ask is asked again, as the root
 * reads are — the iPhone's line stood still for one ask on 26.10 and was
 * green on the next loop.
 */
export const PRIVACY_PAGE_KEYS = ['officialPrivacyS11P4', 'officialPrivacyS11P4c', 'officialPrivacyS11P4f', 'officialPrivacyS11P4g'] as const;
const privacyPage = scenarioOf({
  id: 'connection.privacy-page',
  // 3917: three asks of the page, the pauses and the stall probe.
  timeoutMs: 45_000,
  async run(ctx) {
    const de = await ctx.step('app', async () => {
      const deSpaces = ((await loadLocaleFromBundle('de')).spaces ?? {}) as Record<string, unknown>;
      const keys = Object.keys(deSpaces).filter((k) => k.startsWith('officialPrivacy'));
      const lang = knowsLanguage(i18n.language) ? i18n.language : 'de';
      const own = lang === 'de' ? deSpaces : (((await loadLocale(lang)).data.spaces ?? {}) as Record<string, unknown>);
      const missing = keys.filter((k) => typeof own[k] !== 'string' || !(own[k] as string).trim());
      if (missing.length) throw new Error(`${lang} lacks ${missing.join(', ')}`);
      return deSpaces;
    });
    const html = await ctx.step('page', async () => {
      // 3483: the file, not the clean path — `/datenschutz` is an nginx line of
      // the root domains only; app. and dev. serve the page as datenschutz.html
      // (dev answered 404 on every test device).
      const res = await fetchUntilAnswered(`${serverHttpBase()}/datenschutz.html`, 'datenschutz.html', { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.text()).replace(/\s+/g, ' ');
    });
    await ctx.step('wording', async () => {
      const off = PRIVACY_PAGE_KEYS.filter((k) => typeof de[k] !== 'string' || !html.includes(de[k] as string));
      if (off.length) throw new Error(`the page does not carry ${off.join(', ')} word for word`);
    });
  },
});

/** 2955iu: sends an `auth` on `ws` and reads `proven` from its `auth_ok`. */
function authOn(ws: WebSocket, proof: Record<string, unknown>): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { ws.removeEventListener('message', on); reject(new Error('kein auth_ok vom Server (10 s)')); }, 10_000);
    function on(ev: MessageEvent) {
      let msg: { type?: string; proven?: unknown };
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg?.type !== 'auth_ok') return;
      clearTimeout(t);
      ws.removeEventListener('message', on);
      resolve(msg.proven === true);
    }
    ws.addEventListener('message', on);
    ws.send(JSON.stringify({ type: 'auth', ...proof, hideOnlineStatus: true, watchIds: [] }));
  });
}

/**
 * 2955iu (cards 4.121, 0.74): the own account is proven, and only on its own
 * line. The app's inbox line stands proven (`auth_v 3`). On two further lines
 * of this device, the proof made for the first does not count on the second;
 * the second's own proof, sent as a second `auth` on the same line, does
 * (4.121: a further `auth` replaces what the line carried). The account's
 * truth comes with the owner's proof (`/whoami` POST: the AL-ID), the bare
 * question without proof gets only the id back (0.74). The probe lines are
 * closed at the end; the inbox line stays as it is — the server keeps a
 * device's identity while one proven line of it is open.
 */
/**
 * 5346h (card 4.19): the inbox line heals itself. The line is open and the
 * server answers its liveness ping; then the page stops hearing it (every
 * frame held back, as a zombie TCP socket that stays OPEN delivers nothing),
 * and the watchdog — ping every 15 s, no answer in 10 s — must replace it by
 * itself, without the page going to the background, and say so in the `sync`
 * probe. The frames held back meanwhile are handed on afterwards, so nothing
 * a partner sent in that window is lost.
 */
const INBOX_LINE_HEAL_MS = 40_000;
const inboxLine = scenarioOf({
  id: 'connection.inbox-line',
  timeoutMs: 75_000,
  async run(ctx) {
    const line = () => (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
    const waitOpen = async (ms: number, not?: WebSocket) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !ctx.signal.aborted) {
        const ws = line();
        if (ws && ws !== not && ws.readyState === WebSocket.OPEN) return ws;
        await new Promise((r) => setTimeout(r, 250));
      }
      return null;
    };
    const ws = await ctx.step('open', async () => {
      const open = await waitOpen(15_000);
      if (!open) throw new Error(`die Eingangs-Leitung ist nicht offen (Zustand ${line()?.readyState ?? 'keine Leitung'})`);
      return open;
    });
    await ctx.step('pong', async () => {
      const got = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => { ws.removeEventListener('message', on); resolve(false); }, 10_000);
        const on = (e: MessageEvent) => {
          if (typeof e.data !== 'string' || !e.data.includes('"pong"')) return;
          clearTimeout(timer); ws.removeEventListener('message', on); resolve(true);
        };
        ws.addEventListener('message', on);
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch { clearTimeout(timer); resolve(false); }
      });
      if (!got) throw new Error('der Server hat auf das Lebenszeichen der Eingangs-Leitung nicht geantwortet (10 s gewartet)');
    });
    const probeWasOn = isProbeEnabled('sync');
    const since = Date.now();
    if (!probeWasOn) setProbeEnabled('sync', true);
    try {
      const fresh = await ctx.step('dead', async () => {
        const hear = ws.onmessage;
        const held: MessageEvent[] = [];
        ws.onmessage = (e) => { held.push(e); };
        try {
          const next = await waitOpen(INBOX_LINE_HEAL_MS, ws);
          if (!next) throw new Error(`die stumme Eingangs-Leitung wurde nicht ersetzt (${INBOX_LINE_HEAL_MS / 1000} s gewartet)`);
          return next;
        } finally {
          // The watchdog detached the old socket's handlers; a line that stayed
          // gets its own back. Either way the held frames are handed on.
          if (line() === ws) ws.onmessage = hear;
          for (const e of held) { try { hear?.call(ws, e); } catch { /* one frame */ } }
        }
      });
      await ctx.step('back', async () => {
        if (fresh.readyState !== WebSocket.OPEN) throw new Error('die neue Eingangs-Leitung ist nicht offen');
      });
      await ctx.step('said', async () => {
        if (!getProbeText('sync', 'sync', since).includes('inbox line dead, reconnect')) {
          throw new Error('die Diagnose „sync" sagt das Ersetzen der Leitung nicht');
        }
      });
    } finally {
      if (!probeWasOn) setProbeEnabled('sync', false);
    }
  },
});

/**
 * 5393d (card 0.88): the device vault holds every raw value at most
 * MAX_RAW_CHARS (512 dense characters = 1 KB, what Apple's WebKit keeps in
 * memory; above it every overwrite leaves a read open and the WAL grows, card
 * 4.126). The store on disk holds no value above it — the opening of this
 * start rewrote any older long entry into parts. The device's largest entry
 * is written again with its own value (nothing changes for the person): it
 * reads back the same, still lies in parts, and its parts were replaced, not
 * added to. No raw key carries a name the page uses.
 */
const deviceVault = scenarioOf({
  id: 'connection.device-vault',
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('open', async () => {
      if (!isVaultOpen() || !rawStoreView()) throw new Error('der Geräte-Tresor ist in dieser Seite nicht offen');
    });
    // The raw view lists the keys as they lie when it is taken: a fresh one per look.
    const raw = () => rawStoreView()!;
    const scan = () => {
      const view = raw();
      let longest = 0, longestKey = '', parts = 0;
      for (let i = 0; i < view.length; i++) {
        const k = view.key(i);
        if (k === null) continue;
        if (isVaultPartKey(k)) parts++;
        if (!k.startsWith('av1.')) continue;
        const n = view.getItem(k)?.length ?? 0;
        if (n > longest) { longest = n; longestKey = k; }
      }
      return { longest, longestKey, parts, keys: view.length };
    };
    await ctx.step('short', async () => {
      const s = scan();
      if (s.longest > MAX_RAW_CHARS) throw new Error(`im Speicher liegt ein versiegelter Wert mit ${s.longest} Zeichen (höchstens ${MAX_RAW_CHARS}): ${s.longestKey.slice(0, 4)}…`);
    });
    await ctx.step('rewrite', async () => {
      let name = '', cost = 0;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = k === null ? null : readLocal(k);
        if (k === null || v === null) continue;
        const c = localStoreCost(k, v);
        if (c > cost) { cost = c; name = k; }
      }
      if (!name || cost <= MAX_RAW_CHARS * 2) throw new Error(`kein Eintrag groß genug, um in Teilen zu liegen (größter ${cost} Zeichen)`);
      const value = readLocal(name)!;
      const before = scan();
      // An entry the app already declared and wrote: its own name, written back unchanged.
      if (!writeLocal(name as LocalKey, value)) throw storeNotSaved(`der größte Eintrag (${cost} Zeichen) noch einmal`, name);
      const after = scan();
      if (readLocal(name) !== value) throw new Error(`${name} liest nach dem Schreiben nicht dasselbe zurück`);
      if (after.longest > MAX_RAW_CHARS) throw new Error(`nach dem Schreiben liegt ein Wert mit ${after.longest} Zeichen im Speicher`);
      if (after.parts === 0) throw new Error(`${name} (${cost} Zeichen) liegt nicht in Teilen`);
      if (after.parts !== before.parts || after.keys !== before.keys) {
        throw new Error(`die alten Teile wurden nicht ersetzt: vorher ${before.parts} Teile / ${before.keys} Schlüssel, nachher ${after.parts} / ${after.keys}`);
      }
      return name;
    });
    await ctx.step('names', async () => {
      const view = raw();
      for (let i = 0; i < view.length; i++) {
        const k = view.key(i);
        if (k && !isVaultRawKey(k)) {
          throw new Error(`im Speicher liegt ein Schlüssel im Klartext: ${k.slice(0, 40)}`);
        }
      }
    });
  },
});

const lineProof = scenarioOf({
  id: 'connection.line-proof',
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('inbox', async () => {
      if (isIdentityProofMissing()) throw new Error('die Inbox-Leitung dieses Geräts ist beim Server nicht nachgewiesen');
    });
    const { identity } = getTestBridge();
    const lines: WebSocket[] = [];
    try {
      const own = await ctx.step('replay', async () => {
        const first = await openLine(VIRTUAL_SERVER, ctx.signal);
        lines.push(first);
        const second = await openLine(VIRTUAL_SERVER, ctx.signal);
        lines.push(second);
        const forFirst = await getLineProof(first, identity, 'auth');
        const forSecond = await getLineProof(second, identity, 'auth');
        if (!forFirst || !forSecond) throw new Error('kein Leitungs-Nachweis (keine Nonce vom Server oder keine Unterschrift)');
        if (await authOn(second, { ...forFirst })) throw new Error('der Nachweis der ersten Leitung galt auf der zweiten');
        return { second, forSecond };
      });
      await ctx.step('second', async () => {
        if (!(await authOn(own.second, { ...own.forSecond }))) throw new Error('der eigene Nachweis der Leitung galt beim zweiten auth nicht');
      });
    } finally {
      for (const ws of lines) { try { ws.close(); } catch { /* closed */ } }
    }
    await ctx.step('whoami', async () => {
      const t = await ownAccountKnown(identity);
      if (!t.alId) throw new Error('die Antwort mit Nachweis trägt keine AL-ID');
    });
    await ctx.step('bare', async () => {
      const res = await fetch(apiUrl(`/whoami/${encodeURIComponent(identity.deviceId)}`), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as Record<string, unknown>;
      const told = ['al_id', 'fsk_stufe', 'guardian_1', 'linked_children'].filter((k) => k in body);
      if (told.length) throw new Error(`die Frage ohne Nachweis bekam ${told.join(', ')}`);
    });
  },
});

/**
 * The failed `send` of a self wake-up, in words (3633: `not_pushed` is the push
 * service's refusal, not the device). 3810: an unanswered POST names a plain
 * health GET with it, so a red tells a wake-up fault from a device whose whole
 * HTTP line stood still (the iPhone's did, on every scenario at once). 3939:
 * a POST that threw outright (`network`) names it too.
 */
async function wakeRefusal(reason: string | undefined): Promise<string> {
  if (reason === 'timeout') return `/push/wakeup blieb ohne Antwort (${TEST_WAKEUP_FETCH_TIMEOUT_MS / 1000} s gewartet); ${await httpProbe(VIRTUAL_SERVER)}`;
  if (reason === 'no_tokens') return 'dieses Gerät ist beim Server nicht für Weckrufe angemeldet (no_tokens)';
  if (reason === 'not_pushed') return 'der Server hat den Weckruf versucht, aber der Push-Dienst nahm ihn bei keinem Token an (pushed=0)';
  // 3939: a POST that threw (iOS „Load failed") names the same health GET.
  if (reason === 'network') return `/push/wakeup brach mit einem Netzfehler ab; ${await httpProbe(VIRTUAL_SERVER)}`;
  return `der Server nahm den Weckruf nicht an (${reason ?? '?'})`;
}

/**
 * 2955iu (cards 2.4.48, 2.4.10, 4.68): the self-test of the notifications,
 * with the message type — the signed `/push/wakeup` to the own device, the
 * server sends it on through the platform push, and it comes back into the
 * page (native shell event or service worker). The app is open, so neither
 * shows a system notification; the arrival listener keeps the toast away.
 */
const wakeSelf = scenarioOf({
  id: 'connection.wake-self',
  timeoutMs: 90_000,
  async run(ctx) {
    await ctx.step('enabled', async () => {
      if (!enabledTestKinds().some((k) => k.kind === 'message')) throw new Error('Benachrichtigungen für Nachrichten sind auf diesem Gerät aus');
    });
    let arrived: string | null = null;
    const off = onTestNotificationArrived((kind) => { arrived = kind; });
    try {
      await ctx.step('send', async () => {
        const r = await sendTestNotification({ kind: 'message', delayMs: 0 });
        if (!r.ok) {
          throw new Error(await wakeRefusal(r.reason));
        }
      });
      await ctx.step('arrived', async () => {
        await waitFor(() => arrived !== null, [], 60_000, ctx.signal, 'der Weckruf kam nicht zurück aufs Gerät');
        if (arrived !== 'message') throw new Error(`zurück kam der Typ ${arrived}`);
      });
    } finally {
      off();
    }
  },
});

/**
 * 3407an (card 4.125): Google does not read the kind of a wake-up. The Android
 * shell has its wake key, and a self-test of kind `family` comes back as
 * `family` — which only the sealed form can carry: the clear form an install
 * without a key still gets turns `family` into `message` (`legacyWakeKind`).
 * Other devices wake over web push (encrypted for the push service anyway) or
 * APNs, whose kind the page never sees — they skip.
 */
const wakeSealed = scenarioOf({
  id: 'connection.wake-sealed',
  timeoutMs: 90_000,
  async run(ctx) {
    const shell = getShellInfo();
    if (shell?.platform !== 'android' || !shell.fcmAvailable) return;
    await ctx.step('key', async () => {
      const key = await getTauriPushWakeKey();
      if (!key) throw new Error('die Hülle hat keinen Weck-Schlüssel — die Art des Weckrufs ginge im Klartext an Google');
      if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('der Weck-Schlüssel hat nicht die Form von 32 Bytes base64url');
      if (!enabledTestKinds().some((k) => k.kind === 'family')) throw new Error('Benachrichtigungen für Familie sind auf diesem Gerät aus');
    });
    let arrived: string | null = null;
    const off = onTestNotificationArrived((kind) => { arrived = kind; });
    try {
      await ctx.step('send', async () => {
        const r = await sendTestNotification({ kind: 'family', delayMs: 0 });
        if (!r.ok) {
          throw new Error(await wakeRefusal(r.reason));
        }
      });
      await ctx.step('arrived', async () => {
        await waitFor(() => arrived !== null, [], 60_000, ctx.signal, 'der Weckruf kam nicht zurück aufs Gerät');
        if (arrived === 'message') throw new Error('zurück kam „message“ statt „family“: der Weckruf ging in der alten Klartext-Form, ohne Siegel');
        if (arrived !== 'family') throw new Error(`zurück kam der Typ ${arrived}`);
      });
    } finally {
      off();
    }
  },
});

/**
 * 3407an (card 4.117): a wake-up to someone else tells the sender nothing.
 * Signed like any wake-up, aimed at an Arego-ID no device has (derived from a
 * fresh key, so it exists nowhere) — the answer is the bare `{ok:true}`, with
 * no `pushed`, `reason` or `reveal`. Kind `deliver` is silent and takes no
 * sound slot; nobody receives it.
 *
 * 3725: it does share the device's silent pot (5 a minute) with the device's
 * own `deliver`/`sync` wake-ups — a busy phone filled it, and the 429 said
 * nothing about the answer. A full pot is waited out (the server counts one
 * minute) and asked once more; only a second 429 stays red.
 *
 * 3808: the server answers in well under a second; a request that hangs is
 * dropped after {@link WAKE_STRANGER_WAIT_MS} and names itself together with a
 * plain health GET, so a red tells a wake-up fault from a device whose whole
 * HTTP line stood still (the iPhone's did, on every scenario at once).
 *
 * 5962: a send that got no HTTP answer at all (iOS „Load failed", seconds
 * after the page reloaded into a new build; Safari 4964 the same) says nothing
 * about the answer — it goes again, signed afresh, after the pauses of
 * {@link POST_RESEND_PAUSES_MS}, as every scenario POST does (4485). Only a
 * gap that outlasts them stays red, naming the health GET.
 */
const WAKE_STRANGER_WAIT_MS = 15_000;
const wakeStranger = scenarioOf({
  id: 'connection.wake-stranger',
  timeoutMs: 100_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const target = await ctx.step('target', async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      return deriveDeviceIdFromJwk(await crypto.subtle.exportKey('jwk', pair.publicKey));
    });
    const send = async () => {
      const timestamp = new Date().toISOString();
      const kind = 'deliver';
      const signature = await signData(getSigningKey(identity),
        pushSignedStringV2('push-wakeup', [identity.deviceId, target, timestamp, kind, '0', 0]));
      const ctrl = new AbortController();
      const stop = () => ctrl.abort();
      ctx.signal.addEventListener('abort', stop, { once: true });
      const timer = setTimeout(stop, WAKE_STRANGER_WAIT_MS);
      try {
        return await fetch(`${signalingBaseUrl()}/push/wakeup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            device_id: identity.deviceId, target_device_id: target, kind, signature, timestamp,
            sig_v: PUSH_SIG_V2, public_key_jwk: identity.publicKeyJwk,
          }),
          signal: ctrl.signal,
        });
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        if (ctrl.signal.aborted) {
          throw new Error(`/push/wakeup blieb ohne Antwort (${WAKE_STRANGER_WAIT_MS / 1000} s gewartet); ${await httpProbe(VIRTUAL_SERVER)}`);
        }
        if (!(err instanceof TypeError)) throw err;
        return err;
      } finally {
        clearTimeout(timer);
        ctx.signal.removeEventListener('abort', stop);
      }
    };
    // 5962: a send without any HTTP answer goes again after a pause, signed afresh.
    const sendAnswered = async (): Promise<Response> => {
      for (let attempt = 0; ; attempt++) {
        const r = await send();
        if (r instanceof Response) return r;
        if (attempt >= POST_RESEND_PAUSES_MS.length) {
          throw new Error(`/push/wakeup: keine Antwort (${attempt + 1}× Netzfehler: ${r.message}); ${await httpProbe(VIRTUAL_SERVER)}`);
        }
        await pause(POST_RESEND_PAUSES_MS[attempt], ctx.signal);
      }
    };
    const res = await ctx.step('send', async () => {
      const first = await sendAnswered();
      if (first.status !== 429) return first;
      await pause(61_000, ctx.signal);
      return sendAnswered();
    });
    await ctx.step('answer', async () => {
      if (res.status === 429) throw new Error('der Server bremst die Weckrufe dieses Geräts auch nach einer Minute noch (rate_limit) — nicht geprüft');
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as Record<string, unknown>;
      const told = Object.keys(body).filter((k) => k !== 'ok');
      if (body.ok !== true || told.length) throw new Error(`die Antwort verrät mehr als ok: ${JSON.stringify(body)}`);
    });
  },
});

/**
 * 2955iu (card 2.4.13): the level this device shows is the one the server
 * keeps (`/whoami` with the owner's proof), and choosing the same level again
 * through the signed `POST /fsk/self-set` is taken and changes nothing. 5022 +
 * 5685: the own choice is 12, 14, 16, 18, 21 (step `levels`, rules only); the
 * start 0 and a guardian's 6 are no own choice, so the app refuses them before
 * it asks.
 * 2.4.13a: a device in the app went through the doors — the marker is set (or
 * it is an older account, verified before the marker existed, 1056m), and the
 * level step offers exactly these levels.
 */
const fskLevel = scenarioOf({
  id: 'connection.fsk-level',
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const level = await ctx.step('server', async () => {
      const t = await ownAccountKnown(identity);
      return t.fsk;
    });
    await ctx.step('device', async () => {
      const shown = loadFskLevel();
      if (shown !== level) throw new Error(`das Gerät zeigt Stufe ${shown}, der Server führt ${level}`);
    });
    await ctx.step('onboarding', async () => {
      if (!isOnboardingDone() && loadFsk()?.verified !== true) throw new Error('the device is in the app, but the doors are not marked as passed');
    });
    await ctx.step('levels', async () => {
      const want = [12, 14, 16, 18, 21];
      if (JSON.stringify(FSK_LEVELS) !== JSON.stringify(want)) throw new Error(`the choice offers ${FSK_LEVELS.join(', ')}, not ${want.join(', ')}`);
      // 14 reads as 12 and 21 as 18 against a house's set (the core's rule).
      if (!fskLevelAllowed([0, 6, 12], 14)) throw new Error('a 14 is kept out of a house open to 12');
      if (fskLevelAllowed([16, 18], 14)) throw new Error('a 14 is let into a house from 16');
      if (!fskLevelAllowed([18], 21)) throw new Error('a 21 is kept out of a house for 18');
    });
    await ctx.step('choose', async () => {
      if (!(FSK_LEVELS as number[]).includes(level)) {
        // The start 0 (5685) or a guardian's 6 (5022): no own choice — refused here, nothing is sent.
        const r = await setOwnFskLevel(identity, level);
        if (r.ok || r.errorCode !== 'fsk_level_invalid') throw new Error(`level ${level} was offered as an own choice (${r.ok ? 'ok' : r.errorCode})`);
        return;
      }
      // 3599: a phone's short network gap is no refusal — the same level again
      // changes nothing, so it is asked once more, as the reads above are.
      const r = (await askUntilAnswered(async () => {
        const answer = await setOwnFskLevel(identity, level);
        return answer.errorCode === 'offline' ? null : answer;
      }, [1500, 4000])) ?? { ok: false, errorCode: 'offline' };
      if (!r.ok && r.errorCode !== 'guardian_sets_fsk') throw new Error(`die Wahl derselben Stufe wurde abgelehnt (${r.errorCode})`);
    });
    await ctx.step('kept', async () => {
      const t = await ownAccountKnown(identity);
      if (t.fsk !== level) throw new Error(`die Stufe ging von ${level} auf ${t.fsk}`);
    });
  },
});

/**
 * 2.4.13c (4945k): the EU wallet round trip against the federal sandbox, as
 * far as a device gets without a wallet — the server says it can run it
 * (`/eudi/sandbox/info` ready: lever and access certificate; in the test world
 * that is dev), a signed start gives a transaction with an `openid4vp://` link
 * for the wallet, and asking after it reads „pending". No wallet answers, so
 * the transaction runs out by itself after 10 minutes; nothing is raised. The
 * proof with a real wallet stays the human point P107.
 */
const eudiWallet = scenarioOf({
  id: 'connection.eudi-wallet',
  // 6012: room for the asks once more after a phone's short network gap.
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    await ctx.step('ready', async () => {
      if (!(await eudiSandboxReady())) throw new Error('the server cannot run the EU wallet round trip (/eudi/sandbox/info not ready)');
    });
    const tx = await ctx.step('start', async () => {
      // 6012: the iPhone's start fetch failed without reaching the server
      // (3599: a phone's short network gap is no refusal) — asked once more.
      // A lost answer leaves an extra open round trip at most; it runs out by
      // itself and the count limit is read as an answer below.
      const s = (await askUntilAnswered(async () => {
        const answer = await startEudiSandbox(identity);
        return !answer.ok && answer.errorCode === 'offline' ? null : answer;
      }, [1500, 4000])) ?? { ok: false as const, errorCode: 'offline' };
      // At most 3 open round trips per device (10 min, eudi-sandbox.js): a
      // fourth run in that window is refused by count — the door still answers.
      if (!s.ok && s.errorCode === 'too_many_open') return null;
      if (!s.ok) throw new Error(`the round trip did not start (${s.errorCode})`);
      return s.transactionId;
    });
    await ctx.step('pending', async () => {
      if (tx === null) return;
      // 6012: „unknown" is also what a failed fetch reads — asked once more.
      const st = (await askUntilAnswered(async () => {
        const answer = await readEudiSandboxStatus(tx);
        return answer.state === 'unknown' ? null : answer;
      }, [1500, 4000])) ?? { state: 'unknown' as const };
      if (st.state !== 'pending') throw new Error(`the open round trip reads ${st.state}, not pending`);
    });
  },
});

/**
 * 4937u: what Einstellungen › App Einstellungen and › Wolke (groups Speicher,
 * Übertragen) read on this device — the language list with its size lines,
 * the storage numbers of „Belegt", the „Vor großen Dateien fragen" rule and
 * the transfer cap and the Kreis priority — and the words of the new groups.
 * 4952g: „Belegt" stands under „Dieses Gerät" of „Wo liegen deine Daten?",
 * and Übertragen carries the Wolke's own row „Hoch- und Herunterladen".
 * Only read: nothing is set, switched or loaded, so a real device keeps its
 * own choices.
 */
const appSettings = scenarioOf({
  id: 'connection.app-settings',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('language', async () => {
      const codes = LANGUAGES.map((l) => l.code);
      if (codes.length !== 27) throw new Error(`${codes.length} languages in the list, not 27`);
      if (!codes.includes(i18n.language)) throw new Error(`the app language ${i18n.language} is not in the list`);
      // Every other language names its size before it is fetched (2.4.4).
      const noSize = codes.filter((c) => c !== i18n.language && !localeSize(c));
      if (noSize.length) throw new Error(`no size for ${noSize.join(', ')}`);
    });
    await ctx.step('storage', async () => {
      const limit = loadStorageLimit();
      if (limit !== null && !(limit > 0)) throw new Error(`stored limit ${limit} is neither empty nor above 0`);
      const pressure = computeStoragePressure();
      if (typeof pressure.near !== 'boolean' || typeof pressure.over !== 'boolean') throw new Error('the pressure does not read');
      const store = measureKeyStore();
      if (!(store.chars >= 0)) throw new Error(`small data counts ${store.chars}`);
      const sum = store.groups.reduce((n, g) => n + g.chars, 0);
      if (sum !== store.chars) throw new Error(`the breakdown sums to ${sum}, the small data to ${store.chars}`);
    });
    await ctx.step('ask', async () => {
      const MB = 1024 * 1024;
      if (!mayAutoFetch(500 * MB, AUTO_FETCH_UNLIMITED)) throw new Error('„Nie" asks after all');
      if (mayAutoFetch(1 * MB, AUTO_FETCH_NONE)) throw new Error('„Immer" loads by itself');
      if (!mayAutoFetch(5 * MB, 20 * MB) || mayAutoFetch(50 * MB, 20 * MB)) throw new Error('„Ab Größe" 20 MB does not split at 20 MB');
      const own = loadAutoFetchLimit();
      if (!(own >= 0)) throw new Error(`the stored value ${own} does not read`);
    });
    await ctx.step('transfer', async () => {
      const rate = getTransferRateLimit();
      if (rate !== null && !(rate > 0)) throw new Error(`the speed cap reads ${rate}`);
      const kreis = getTransferPriority('kreis');
      if (!['sofort', 'normal', 'hintergrund'].includes(kreis)) throw new Error(`the Kreis priority reads ${kreis}`);
      const cloud = getTransferPriority('cloud');
      if (!['sofort', 'normal', 'hintergrund'].includes(cloud)) throw new Error(`the Wolke priority reads ${cloud}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'settings.appPage.groupGeneral', 'settings.appPage.opensWith', 'settings.appPage.groupTiles',
        'settings.appPage.groupWeather', 'settings.appPage.weatherValues', 'settings.storageLimit.groupTitle',
        'settings.storageBreakdownTitle', 'settings.storageTargetThisDevice', 'settings.storageLimit.filesMedia',
        'settings.storageLimit.smallData', 'settings.storageLimit.maxSpace', 'settings.autoFetch.askTitle',
        'settings.transfer.groupTitle', 'settings.transfer.speedLabel', 'settings.transfer.cloudUpDown',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 4944i (cards 2.4.44, 2.4.46, 2.8, 2.8.6): Einstellungen › Sicherheit as read
 * on this device — nothing is switched, so a real device keeps its own locks.
 * `locks`: the connection locks and the auto-lock read as values the page can
 * show (booleans, a window above 0, the idle time inside its bounds); `key`:
 * the device-key notice has one of its seven states for this device's
 * identity; `links`: „Links anklickbar machen" reads, and it is locked exactly
 * for a child (2.4.46); `words`: the four group heads of Fassung 2 have their
 * text, and the dropped notice „Zum Aufheben …" is gone.
 */
const securitySettings = scenarioOf({
  id: 'connection.security-settings',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('locks', async () => {
      const sec = getSecurityLockSettings();
      for (const k of ['offlineLockEnabled', 'lastContactLockEnabled', 'lastContactEudiEnabled'] as const) {
        if (typeof sec[k] !== 'boolean') throw new Error(`${k} reads ${String(sec[k])}`);
      }
      if (!(sec.lastContactWindowMs > 0)) throw new Error(`the window without connection reads ${sec.lastContactWindowMs}`);
      const auto = getAutoLockSettings();
      if (typeof auto.idleEnabled !== 'boolean' || typeof auto.lockOnBackground !== 'boolean') throw new Error('the auto-lock switches do not read');
      if (!(auto.idleMs >= AUTO_LOCK_MIN_IDLE_MS && auto.idleMs <= AUTO_LOCK_MAX_IDLE_MS)) throw new Error(`the idle time ${auto.idleMs} is outside its bounds`);
    });
    await ctx.step('key', async () => {
      const me = loadIdentity();
      if (!me) throw new Error('no identity on this device');
      const state = deviceKeyProtection(me, hasTauriAndroidShell());
      const known = ['chip-unlock', 'chip-locked', 'chip', 'keystore-unconfirmed', 'passkey', 'software-android', 'software'];
      if (!state || !known.includes(state)) throw new Error(`the key notice has no state (${String(state)})`);
    });
    await ctx.step('links', async () => {
      if (typeof areLinksAllowed() !== 'boolean') throw new Error('„Links anklickbar machen" does not read');
      if (isLinksLockedByGuardian() !== isChildLocked()) throw new Error('the links switch is locked for someone who is not a child, or open for a child');
    });
    await ctx.step('words', async () => {
      for (const key of [
        'appLock.settingsGroupTitle', 'settings.securityLockOfflineGroupTitle', 'settings.unlockSecretTitle',
        'settings.linksGroupTitle', 'appLock.settingsAutoIdleAfterTimeRow', 'settings.selfLockTitle', 'settings.allowLinksRow',
      ]) {
        // `t` never hands back the bare key: a missing one is humanized
        // („Self lock notice"), so only `exists` tells there and gone apart.
        if (!i18n.exists(key) || !i18n.t(key)) throw new Error(`no text for ${key}`);
      }
      if (i18n.exists('settings.selfLockNotice')) throw new Error('the dropped notice „Zum Aufheben …" is back');
    });
  },
});

/**
 * 2955iu (card 4.73): every partner that is a contact is reachable — it has
 * its chat (the start connections read only the chats), and the pair room of
 * the two stands connected.
 */
const pairRooms = scenarioOf({
  id: 'connection.pair-rooms',
  timeoutMs: 120_000,
  async run(ctx) {
    const list = await ctx.step('partners', async () => {
      // 3522bs: a script role's browser is off between device checks — no line to wait for.
      const own = (await partners()).filter((p) => isContact(p.deviceId) && !isScriptRole(p.role));
      if (!own.length) throw new Error('kein Partner-Gerät ist Kontakt (erst „Kontakte“ unter Verbindung)');
      return own;
    });
    await ctx.step('chats', async () => {
      const chats = loadPersistedChats().filter((c) => !c.isGroup);
      const missing = list.filter((p) => !chats.some((c) => chatPeerId(c) === p.deviceId));
      if (missing.length) throw new Error(`kein Chat mit ${missing.map((p) => p.role).join(', ')}`);
    });
    await ctx.step('rooms', async () => {
      const { manager, identity } = getTestBridge();
      const room = (p: { deviceId: string }) => deriveRoomId(identity.deviceId, p.deviceId);
      try {
        await waitFor(() => list.every((p) => manager.getStatus(room(p)) === 'connected'), [], 90_000, ctx.signal, 'Pair-Room steht nicht');
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        const open = list.filter((p) => manager.getStatus(room(p)) !== 'connected');
        // 4138: where each open line's build stands — a 'handshake' alone said nothing.
        const notes = await Promise.all(open.map(async (p) => `${p.role} (${manager.getStatus(room(p))}: ${await manager.pairLineNote(room(p))})`));
        throw new Error(`Pair-Room nicht verbunden mit ${notes.join('; ')} (90 s gewartet)`);
      }
    });
  },
});

const VIRTUAL_WORLD_KEY = localKey('aregoland_testwelt_szenario_konten', {
  stays: 'secret',
  why: 'Die Schlüssel der drei Szenario-Konten der Testwelt (Verwalter, Kind, Haus-Gründer, 2955iz) — sie gehören zu diesem einen Testgerät, das ihre Szenarien fährt, und zu keinem Menschen.',
});
const VIRTUAL_SERVER: VirtualServer = { url: apiUrl, wsUrl: signalingWsUrl };

/**
 * 2955iz: the scenario accounts online for one scenario — only on the device
 * that keeps their keys (`VIRTUAL_HOST_ROLE`); elsewhere null, and the
 * scenario has nothing to run there.
 */
async function virtualWorld(ctx: { role: string; step<T>(name: string, fn: () => Promise<T>): Promise<T> }): Promise<OnlineWorld | null> {
  if (ctx.role !== VIRTUAL_HOST_ROLE) return null;
  return ctx.step('world', async () => bringOnline(VIRTUAL_SERVER, await loadVirtualWorld({
    read: () => readLocal(VIRTUAL_WORLD_KEY),
    write: (v) => writeLocal(VIRTUAL_WORLD_KEY, v),
  })));
}

/*
 * 2955iz (CEO 2955iw/2955iz): the next three run the SERVER half of their
 * sections only — as scenario accounts no app runs as (virtual-accounts.ts),
 * so the shared roles stay untouched. Without a scenario, and so with the
 * days on dev: 4.9 (the child's own app filters its contact list), 4.47 (the
 * receiving app's gate drops a revoked contact) — both need an app running as
 * the child — and 4.59 (accepting on a locked screen; a test device runs with
 * its app open).
 */

/** 4.57: the server resolves the child's devices for its guardian, and for nobody else. */
const guardianTargets = scenarioOf({
  id: 'connection.guardian-targets',
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('guardian', () => checkGuardianTargets(VIRTUAL_SERVER, w));
      await ctx.step('stranger', () => checkStrangerTargets(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});

/** 4.26: the guardian's signed insert at the child is taken, nobody else's. */
const guardianApprove = scenarioOf({
  id: 'connection.guardian-approve',
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('guardian', () => checkApprove(VIRTUAL_SERVER, w));
      await ctx.step('stranger', () => checkStrangerApprove(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});

/**
 * 6088 (4477): the contact detail and „Teilen".
 * 4.23: the detail's name is the core's rule (`names` `detailName`) — a row
 * whose only name is the device id never shows that id, a real name stands.
 * 4.29: the recommended card is sealed for the target alone (PWCv1, as
 * `sendContactShare`) — its key opens it, another does not; the server takes
 * the sealed recommendation from the guardian to the founder and refuses one
 * signed in the guardian's name by someone else. Server half as scenario
 * accounts; the receiving app's list entry needs an app running as the target.
 */
const contactDetailShare = scenarioOf({
  id: 'connection.contact-detail-share',
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('name', async () => {
        const bare = w.child.id;
        const shown = resolveContactDetailName(bare, bare);
        if (!shown || shown === bare) throw new Error(`das Profil zeigte die Gerätekennung als Namen („${shown}")`);
        const named = resolveContactDetailName(bare, 'Mia Prüf');
        if (named !== 'Mia Prüf') throw new Error(`ein echter Name stand nicht im Profil („${named}" statt „Mia Prüf")`);
      });
      const sealed = await ctx.step('seal', async () => {
        const target = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const pub = await crypto.subtle.exportKey('jwk', target.publicKey);
        const priv = await crypto.subtle.exportKey('jwk', target.privateKey);
        const targetId = await deriveDeviceIdFromJwk(pub);
        const card = JSON.stringify({ recId: w.founder.id, recName: 'Prüfhaus Gründer' });
        const blob = await encryptStringForRecipient(targetId, pub, card);
        if (blob.includes('Prüfhaus') || !blob.startsWith('enc:pw1:')) throw new Error('die Karte stand nicht versiegelt im Blob');
        if (await decryptStringFromSender(priv, targetId, blob) !== card) throw new Error('das Ziel konnte die Karte nicht öffnen');
        const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const otherPriv = await crypto.subtle.exportKey('jwk', other.privateKey);
        const opened = await decryptStringFromSender(otherPriv, targetId, blob).then(() => true, () => false);
        if (opened) throw new Error('ein fremder Schlüssel öffnete die Karte');
        return blob;
      });
      await ctx.step('share', () => checkContactShare(VIRTUAL_SERVER, w, sealed));
      await ctx.step('forged', () => checkForgedContactShare(VIRTUAL_SERVER, w, sealed));
    } finally {
      w.close();
    }
  },
});

/**
 * 6.22: the standing house's founder sends the public heartbeat and the house
 * stands active in the directory; another signer is refused; the FSK sign of
 * life of a house without an approval comes back `not_approved`.
 */
const houseHeartbeat = scenarioOf({
  id: 'connection.house-heartbeat',
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('heartbeat', () => checkHouseHeartbeat(VIRTUAL_SERVER, w));
      await ctx.step('stranger', () => checkStrangerHeartbeat(VIRTUAL_SERVER, w));
      await ctx.step('fsk', () => checkFskHeartbeat(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});

/**
 * 6.15 (6007): „Häuser entdecken" as another adult sees it — the standing test
 * house, kept listed by its founder's heartbeat, is found in the search; and
 * the read right before a join hands the founder's own key, so a request from
 * the search carries name and AL-ID (before 6007 it went out nameless and the
 * founder read „Unbekannt"). Server half only, as scenario accounts.
 */
const houseDiscover = scenarioOf({
  id: 'connection.house-discover',
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('listed', () => checkDiscoverListed(VIRTUAL_SERVER, w));
      await ctx.step('founder-key', () => checkDiscoverFounderKey(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});

/**
 * 3511 (Aras): one of our devices at 18 founds a house, a parent comes in and
 * his child too, then another adult — and the house is gone through.
 *
 * Founder: this device (the elternteil test device — it keeps the scenario
 * accounts), through the app's own steps (house-actions.ts) and the founder's
 * approval the request toast runs (`approveJoinRequestFromStore`). Parent and
 * child: the scenario guardian and his linked child (below 12), as server
 * requests their app would send. The other adult: a real partner device
 * (freund, else grosseltern), whose partner half redeems the code, knocks and
 * leaves again through its app (house-partner.ts).
 *
 * The steps: found (anchored at the server) · code issued · the parent looks
 * the code up and knocks · a stranger (the standing test house's founder)
 * cannot answer for this house · the founder takes the parent in, the
 * server's answer reaches him · the child gets „over the guardian" and is
 * refused alone · the guardian says yes, the founder gets the request without
 * learning that (R4) · the founder takes the child in · the adult knocks from
 * its device · the house stands on its device with it in the roster, the
 * founder's roster holds all four · the adult leaves, the founder's roster
 * loses it · the founder closes the house, its code opens nothing.
 *
 * Every run ends with the house closed, also a red one. The scenario accounts
 * run no app and never take the death notice; the founder takes them off its
 * delivery list instead of resending to nobody for ever. Once an hour: each
 * run anchors a house at the server and asks the guardian path, which has its
 * hourly budget (5 consents, 20 guardian actions).
 */
const HOUSE_ADULT_ROLES = ['freund', 'grosseltern'] as const;

function founderSigner(identity: UserIdentity): HouseSigner {
  return { id: identity.deviceId, jwk: identity.publicKeyJwk, sign: (text) => signData(getSigningKey(identity), text) };
}

/** What the partner said about `nonce` when it could not do it (`[Testlauf-Spur]`), or null. */
/** 5063: how long a red leave waits for the partner's own leave lines. */
const LEAVE_TRAIL_WAIT_MS = 30_000;

/** 5063: the partner's `house leave` lines (`house.leave-trail`), or why none came. */
async function leaveTrailOf(peerId: string, signal: AbortSignal): Promise<string> {
  const nonce = newNonce();
  try {
    await sendText(peerId, testText('house.leave-trail', nonce));
    await waitFor(() => partnerSaid(peerId, nonce) !== null, CHAT_EVENTS, LEAVE_TRAIL_WAIT_MS, signal, 'keine Spur');
    return partnerSaid(peerId, nonce) ?? 'keine Spur';
  } catch {
    return `keine Spur (${LEAVE_TRAIL_WAIT_MS / 1000} s gewartet)`;
  }
}

function partnerSaid(peerId: string, nonce: string): string | null {
  for (const m of historyWith(peerId)) {
    if (m.sender !== 'them') continue;
    const t = readTrailText(m.text.trim(), nonce);
    if (t !== null) return t;
  }
  return null;
}

/** Waits for `userId`'s open request at this house, then approves it as the founder's app does. */
async function approveWhenAsked(identity: UserIdentity, spaceId: string, userId: string, waitMs: number, signal: AbortSignal, who: string, why?: () => string | null): Promise<void> {
  let row: JoinRequest | undefined;
  const asked = await pollFor(async () => {
    const rows = await fetchJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, getOpeningKey(identity) ?? undefined);
    row = rows?.find((r) => r.user_id === userId && r.space_id === spaceId && r.status === 'pending');
    return !!row || !!why?.();
  }, waitMs, signal);
  if (!asked || !row) {
    const said = why?.();
    throw new Error(`die Beitrittsanfrage von ${who} kam beim Gründer nicht an${said ? `: ${said}` : ` (${Math.round(waitMs / 1000)} s gewartet)`}`);
  }
  if (!(await approveJoinRequestFromStore(identity, row))) throw new Error(`der Server nahm die Zusage für ${who} nicht an`);
  const sp = loadSpaces().find((s) => s.id === spaceId);
  if (!sp?.members.some((m) => m.deviceId === userId)) throw new Error(`nach der Zusage steht ${who} nicht in der Mitgliederliste des Gründers`);
}

/** Closes a test house of this device and takes the scenario accounts off its death delivery (they run no app). */
/**
 * 3606: the key store refused the house list. „Not saved" alone told nothing;
 * the red names what fills the store — the page's keys, the raw store under the
 * vault, the house list and the three biggest keys — measured, not guessed.
 */
function houseNotSaved(): Error {
  return storeNotSaved('das neue Haus', 'aregoland_spaces');
}

/** 3606/4850: `what` was refused by the key store — named with what fills it, `own` the key it went to. */
function storeNotSaved(what: string, own: string): Error {
  const { chars, entries } = measureLocalStore();
  const raw = rawStoreSize();
  const mine = entries.find((e) => e.key === own)?.chars ?? 0;
  const top = entries.slice(0, 3).map((e) => `${e.key} ${e.chars}`).join(', ');
  return new Error(`${what} ließ sich nicht speichern (${lastLocalWriteRejection() ?? 'kein Ablehnungsgrund'}: `
    + `${entries.length} Schlüssel mit ${chars} Zeichen${raw ? `, roh ${raw.keys} mit ${raw.chars}` : ''}, ${own} ${mine}; `
    + `am größten: ${top}${storeFillers()})`);
}

/**
 * 5341b: what lies inside the stores that fill a WebKit device — the deletion
 * notes by pot and the sending ledger by record kind, the five largest counts
 * each. Counts only, no ids.
 */
function storeFillers(): string {
  const top = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k} ${n}`).join(', ');
  const parts: string[] = [];
  try {
    const notes = JSON.parse(readLocal('aregoland_sync_tombstones') ?? '{}') as Record<string, Record<string, number>>;
    const counts = new Map(Object.entries(notes).map(([pot, set]) => [pot, Object.keys(set ?? {}).length] as [string, number]));
    if (counts.size) parts.push(`Lösch-Notizen: ${top(counts)}`);
  } catch { parts.push('Lösch-Notizen unlesbar'); }
  try {
    const ledger = JSON.parse(readLocal('aregoland_sending_ledger') ?? '[]') as Array<{ id?: string; done?: boolean }>;
    const counts = new Map<string, number>();
    for (const r of Array.isArray(ledger) ? ledger : []) {
      const kind = `${String(r?.id ?? '').split(':')[0]}${r?.done ? '/done' : ''}`;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    if (counts.size) parts.push(`Sende-Buch: ${top(counts)}`);
  } catch { parts.push('Sende-Buch unlesbar'); }
  return parts.length ? `; ${parts.join('; ')}` : '';
}

async function closeTestHouse(identity: UserIdentity, space: Space, w: OnlineWorld): Promise<string> {
  const r = await closeHouse(identity, space);
  clearDeathPending(space.id, [w.guardian.id, w.child.id]);
  tidyTestDeaths();
  return r;
}

/** A test house closed by a scenario, then the death book tidied (4860). */
async function closeTestHouseTidy(identity: UserIdentity, space: Space): Promise<string> {
  const r = await closeHouse(identity, space);
  tidyTestDeaths();
  return r;
}

/**
 * 5794 (card 6.73 „The test house on dev"): the STANDING test house every
 * house check of the test devices lives in — kept, never closed by a run.
 * chrome-laptop founds it („Testhaus", age levels 6 and up) and holds it; the
 * name carries no nonce, so the partner halves' tidying of test houses
 * (`isTestHouseName`) never touches it. Each run is upkeep: what stands is
 * kept, what is missing is built again and named (probe `connection`,
 * `testhaus:<what>`, and the run's figures).
 *  - `house`: the founder's house is there (found again by name, else founded
 *    through the app's own steps and anchored at the server);
 *  - `level`: its levels are 6/12/16/18 as the server holds them (set by the
 *    founder himself when not);
 *  - `node` (5794k): the house-wide node paired to the house (by
 *    `house.testhaus-pair`) gets its grant from the founder's own duty
 *    (`maintainNodeGrants`, forced) and must stand granted at the server,
 *    named as reader in the house, with a house line address, and online;
 *    missing → red naming the pairing recipe (card 6.73);
 *  - `members` (5794e/f): on the founder every role not yet a member gets a
 *    fresh invite code over the partner half (`[Testlauf-Haus]`,
 *    house-partner.ts `joinOnInvite`), joins through its app and is taken in
 *    by the founder (`approveWhenAsked`); who is still missing is named in the
 *    red and the diagnosis. kind and kind2 too (5794f): they stand at 12 and
 *    decide for themselves (6.91), so the child's own join gate on its device
 *    lets them knock like an adult; a child below 12 would be refused there by
 *    name („… Zustimmung eines Verwalters …"), never pushed through. On every
 *    other role the step shows whether this device stands in the Testhaus'
 *    roster (skipped with its reason when not yet — the founder takes it in on
 *    its own run);
 *  - `line` (5794g): on every member device, the founder too, its house
 *    line to the node is dialled again (`reconcileHouseLines`) and must stand
 *    open within 45 s; else red naming the line's state (`houseLineStates`)
 *    or why it is not dialled at all, and `testhaus:line-<state>` in the
 *    diagnosis (the line's own entries `house-line:<state>` stand beside it).
 * Once a day per device (`every_ms` DAY in core/src/testmode/table.rs).
 */
export const TESTHAUS_FOUNDER_ROLE = 'chrome-laptop';
export const TESTHAUS_NAME = 'Testhaus';
const TESTHAUS_LEVELS: SpaceFskLevel[] = [6, 12, 16, 18];
/** How long the founder waits for a partner's join request, and then for the house to stand there. */
const TESTHAUS_ASK_WAIT_MS = 150_000;
const TESTHAUS_ARRIVE_WAIT_MS = 120_000;
/** 5794g: how long a device's house line to the node may take to stand open. */
const TESTHAUS_LINE_WAIT_MS = 45_000;

/** The founder's standing test house on this device (the oldest when there are more), or null. */
export function standingTesthaus(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.founderId === founderId && s.name === TESTHAUS_NAME && !isSpaceDead(s.id));
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

/** 5794: what the upkeep did, in the device's diagnosis. */
function testhausDiag(what: string, spaceId?: string): void {
  logDiag('connection', `testhaus:${what}`, spaceId ? `house=${shortId(spaceId)}` : undefined);
}

/** 5794e: `deviceId` stands in the house's roster on this device. */
function testhausHas(spaceId: string, deviceId: string): boolean {
  return (loadSpaces().find((s) => s.id === spaceId)?.members ?? []).some((m) => memberHasDevice(m, deviceId));
}

/** 5794g: this device's house line to the Testhaus' node — dialled again, it must stand open. */
async function testhausLine(spaceId: string, signal: AbortSignal): Promise<void> {
  await reconcileHouseLines(true);
  const until = Date.now() + TESTHAUS_LINE_WAIT_MS;
  while (!houseLineOpen(spaceId) && Date.now() < until) {
    if (signal.aborted) throw new Error('abgebrochen');
    await new Promise((r) => setTimeout(r, 1_000));
  }
  if (houseLineOpen(spaceId)) {
    testhausDiag('line-open', spaceId);
    return;
  }
  const line = houseLineStates().find((l) => l.space === shortId(spaceId));
  testhausDiag(`line-${line?.state ?? 'none'}`, spaceId);
  if (line) throw new Error(`die Hausleitung zum Knoten ${line.node} steht auf „${line.state}" (${TESTHAUS_LINE_WAIT_MS / 1000} s gewartet)`);
  throw new Error(houseNodeReadersOf(spaceId).length
    ? 'dieses Gerät wählt keine Hausleitung — für den Knoten des Testhauses kennt es keine Adresse'
    : 'das Testhaus nennt auf diesem Gerät keinen Knoten als Leser');
}

/**
 * 5794e: the founder takes one partner in — a fresh code over the
 * partner half, the partner's join request approved as the request toast does,
 * then its receipt that the house stands there with it in the roster.
 */
async function testhausTakeIn(identity: UserIdentity, house: Space, p: Partner, signal: AbortSignal): Promise<void> {
  const now = loadSpaces().find((s) => s.id === house.id) ?? house;
  const r = await issueHouseInvite(identity, now, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
  if (!r.ok) throw new Error(`kein Einladungscode (${r.error})`);
  if (r.qrOnly) throw new Error('das Testhaus bekam den Vor-Ort-QR statt des Kurzcodes');
  const nonce = newNonce();
  await sendText(p.deviceId, houseInviteText(nonce, r.code));
  await approveWhenAsked(identity, house.id, p.deviceId, TESTHAUS_ASK_WAIT_MS, signal, p.role, () => partnerSaid(p.deviceId, nonce));
  try {
    await waitFor(() => hasReceipt(p.deviceId, nonce) || partnerSaid(p.deviceId, nonce) !== null,
      CHAT_EVENTS, TESTHAUS_ARRIVE_WAIT_MS, signal, 'das Haus kam nicht an');
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error(`das Haus kam dort nicht an (${TESTHAUS_ARRIVE_WAIT_MS / 1000} s gewartet)`);
  }
  if (!hasReceipt(p.deviceId, nonce)) throw new Error(partnerSaid(p.deviceId, nonce) ?? 'keine Quittung');
}

const houseTesthaus = scenarioOf({
  id: 'house.testhaus',
  // 5794e: the founder may take several roles in at once (each up to 150 s + 120 s).
  timeoutMs: 360_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) {
      for (const step of ['house', 'level', 'node']) ctx.skip(step, `the founder (${TESTHAUS_FOUNDER_ROLE}) keeps them`);
      const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
      const sp = founder ? standingTesthaus(founder.deviceId) : null;
      if (!sp || !testhausHas(sp.id, identity.deviceId)) {
        testhausDiag('not-member', sp?.id);
        ctx.skip('members', `not yet a member — ${TESTHAUS_FOUNDER_ROLE} takes this device in on its own run`);
        ctx.skip('line', 'no line without membership');
        return;
      }
      await ctx.step('members', async () => {
        testhausDiag('member', sp.id);
      });
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      return;
    }
    let founded = 0;
    let levelSet = 0;
    const house = await ctx.step('house', async () => {
      const kept = standingTesthaus(identity.deviceId);
      if (kept) {
        // Anchored again as the app does at every start — a lost anchor comes back here.
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const anchored = await initSpaceSubscription(kept.id, identity.deviceId, auth, kept.name, { anchoredBefore: true });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker des Testhauses nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return kept;
      }
      const fsk = await serverFsk(identity);
      if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Testhaus gründet ein Gerät der Stufe 18`);
      const auth = tryOwnerAuth(identity);
      if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
      const tmpl = getTemplate('community');
      const sp = await newHouseRecord({
        founderId: identity.deviceId, name: TESTHAUS_NAME, description: 'Das stehende Haus der Testgeräte auf dev (5794).', template: 'community',
        color: tmpl.gradient, tags: [],
        features: { ...tmpl.defaultFeatures, publicVisibility: false },
      });
      if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
      const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
      if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
      founded = 1;
      testhausDiag('founded', sp.id);
      return sp;
    });
    await ctx.step('level', async () => {
      const now = loadSpaces().find((s) => s.id === house.id) ?? house;
      const want = JSON.stringify(TESTHAUS_LEVELS);
      if (JSON.stringify(now.fskLevels ?? []) === want) return;
      const auth = tryOwnerAuth(identity);
      if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
      const res = await setSpaceFskLevels(house.id, identity.deviceId, TESTHAUS_LEVELS, auth);
      if (!res.ok) throw new Error(`der Server nahm die Stufen 6/12/16/18 nicht an (${res.error})`);
      if (JSON.stringify(res.fsk_stufen) !== want) throw new Error(`der Server führt die Stufen ${JSON.stringify(res.fsk_stufen)} statt ${want}`);
      if (!saveSpaces(loadSpaces().map((s) => (s.id === house.id ? { ...s, fskLevels: res.fsk_stufen, fsk: fskLevelsFloor(res.fsk_stufen) } : s)))) throw houseNotSaved();
      levelSet = 1;
      testhausDiag('level-set', house.id);
    });
    let granted = 0;
    await ctx.step('node', async () => {
      const read = () => readSpaceNodes(house.id, identity.deviceId, getSigningKey(identity), identity.publicKeyJwk);
      const houseWide = (list: Awaited<ReturnType<typeof read>>) => (list ?? []).filter((n) => n.status === 'active' && (n.kind ?? 'main') === 'main' && !n.scoped_rooms?.length);
      const before = await read();
      if (before === null) throw new Error('die Knotenliste des Testhauses war nicht lesbar');
      if (!houseWide(before).length) {
        testhausDiag('node-missing', house.id);
        throw new Error('dem Testhaus ist kein Knoten für das ganze Haus gekoppelt — koppeln wie Karte 6.73 „Pairing the test node" (house.testhaus-pair)');
      }
      // The founder's own duty signs what is missing, as the app does after a pairing.
      const duty = await maintainNodeGrants(house.id, identity, { force: true });
      if (duty.unread) throw new Error('die Vollmacht-Pflicht konnte die Knotenliste nicht lesen');
      granted = duty.signed;
      if (duty.signed) testhausDiag('node-granted', house.id);
      const node = houseWide(await read())[0];
      if (!node) throw new Error('der Knoten verschwand während der Vollmacht');
      const missing: string[] = [];
      if (node.grant_issued_at == null) missing.push('der Server hält keine Vollmacht');
      if (!houseNodeReadersOf(house.id).includes(node.id)) missing.push('das Haus auf diesem Gerät nennt ihn nicht als Leser');
      if (!node.house_line?.url) missing.push('er nennt keine Hausleitung');
      if (!isNodeOnline(node)) missing.push('er ist nicht online');
      if (missing.length) {
        testhausDiag('node-incomplete', house.id);
        throw new Error(`der Testknoten (${shortId(node.id)}): ${missing.join(', ')}`);
      }
    });
    let joined = 0;
    await ctx.step('members', async () => {
      const roles = (await partners()).filter((p) => p.role !== TESTHAUS_FOUNDER_ROLE && !isScriptRole(p.role));
      const missing = roles.filter((p) => !testhausHas(house.id, p.deviceId));
      if (!missing.length) return;
      const failed = missing.filter((p) => !isContact(p.deviceId)).map((p) => `${p.role}: kein Kontakt des Gründers`);
      const asked = missing.filter((p) => isContact(p.deviceId));
      const results = await Promise.allSettled(asked.map((p) => testhausTakeIn(identity, house, p, ctx.signal)));
      results.forEach((r, i) => {
        const role = asked[i].role;
        if (r.status === 'fulfilled') {
          joined++;
          testhausDiag(`member-joined:${role}`, house.id);
        } else {
          failed.push(`${role}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
        }
      });
      if (failed.length) {
        testhausDiag(`members-missing:${failed.map((f) => f.split(':')[0]).join(',')}`, house.id);
        throw new Error(`nicht im Testhaus: ${failed.join('; ')}`);
      }
    });
    await ctx.step('line', () => testhausLine(house.id, ctx.signal));
    ctx.figures?.({ founded, levelSet, granted, joined });
  },
});

/**
 * 5794j (card 6.73 „The test house on dev"): pairs the test devices' node
 * with the standing Testhaus — the founder's half of „Knoten hinzufügen",
 * walked on chrome-laptop on the tester's order, because Code S stands only
 * on the node's machine and Code A must be typed there (no hand reaches the
 * device). The seat reads Code S off the node (`testknoten code`) and orders
 * `dev-testauftrag chrome-laptop house.testhaus-pair.<code s lowercase>`;
 * this run:
 *  - `order`: reads its order's argument (Code S, 12 characters);
 *  - `redeem`: redeems it as the dialog does (`redeemNodePairCode`, the
 *    second half checked against the node's key);
 *  - `claim`: proposes the Testhaus to the node, house-wide (no rooms), as
 *    its founder (`claimSpaceNode`);
 *  - `anchor`: draws Code A, sends it sealed to the node (`sendNodePairAnchor`)
 *    and gives it back as the order's answer (`answerOrder`) — the seat reads
 *    it when ending the order and types it at the node (`testknoten code-a`).
 * The grant follows in `house.testhaus` (step `node`), once the node stands
 * in the house's list. Nothing is held: the run ends after the answer.
 */
const TESTHAUS_PAIR_ID = 'house.testhaus-pair';

const houseTesthausPair = scenarioOf({
  id: TESTHAUS_PAIR_ID,
  onOrder: true,
  timeoutMs: 90_000,
  async run(ctx) {
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) throw new Error(`nur ${TESTHAUS_FOUNDER_ROLE} koppelt den Testknoten`);
    const { identity } = getTestBridge();
    const order = await ctx.step('order', async () => {
      const o = await fetchOrder();
      if (!o || o.scenario !== TESTHAUS_PAIR_ID || o.endedAt !== null) throw new Error('kein offener Auftrag für die Kopplung');
      const codeS = (o.arg ?? '').toUpperCase();
      if (codeS.length !== 12) throw new Error(`der Auftrag trägt keinen Code S mit 12 Zeichen (${codeS.length})`);
      return { at: o.at, codeS };
    });
    const house = standingTesthaus(identity.deviceId);
    if (!house) throw new Error('auf diesem Gerät steht kein Testhaus — erst house.testhaus');
    const target = await ctx.step('redeem', async () => {
      const r = await redeemNodePairCode(order.codeS);
      if (r.kind !== 'ok') throw new Error(`Code S: ${r.kind === 'mismatch' ? 'der Schlüssel des Knotens passt nicht zum Code' : 'unbekannt oder abgelaufen'}`);
      return r.info;
    });
    await ctx.step('claim', async () => {
      const r = await claimSpaceNode({
        token: target.token, space_id: house.id, claimed_by: identity.deviceId,
        signingKey: getSigningKey(identity), scoped_rooms: [], label: 'Testknoten',
      });
      if (!r.ok) throw new Error(`der Server nahm den Vorschlag nicht an (${r.error ?? 'ohne Grund'})`);
    });
    await ctx.step('anchor', async () => {
      const codeA = generateCodeA();
      await sendNodePairAnchor(target, codeA, house.id);
      if (!(await answerOrder(order.at, codeA))) throw new Error('der Server nahm Code A als Antwort des Auftrags nicht an');
      testhausDiag('pair-proposed', house.id);
    });
  },
});

/**
 * 3400da (cards 0.1.102 piece 8, 0.1.28 „box", 0.1.25): a founder formats a
 * long text of the house page. Runs on the device's own engine: the bar's
 * writing (hint box, its colour), how the page reads it (box, kept line, no
 * link) and the paste from a web page — the WebView's own DOMParser, which
 * differs between the shells. Nothing leaves the device.
 */
const housePageText = scenarioOf({
  id: 'house.page-text',
  timeoutMs: 20_000,
  async run(ctx) {
    const text = await ctx.step('write', async () => {
      const r = applyFormat('Heute zu\nmorgen auf', 0, 18, 'callout');
      if (r.text !== '> [gelb] Heute zu\n> morgen auf') throw new Error(`Hinweis-Kasten: ${JSON.stringify(r.text)}`);
      const rot = setBoxTone(r.text, 12, 'rot');
      if (rot?.text !== '> [rot] Heute zu\n> morgen auf') throw new Error(`Farbe: ${JSON.stringify(rot?.text)}`);
      return rot.text;
    });
    await ctx.step('page', async () => {
      const [box] = parseText(`${text}\n\n[Seite](https://example.org)`, { boxes: true, keepBreaks: true, links: false });
      if (box?.kind !== 'box' || box.tone !== 'rot') throw new Error(`kein roter Kasten: ${box?.kind}`);
      if (!box.paragraphs[0].some((n) => n.kind === 'break')) throw new Error('die Zeile im Kasten ging verloren');
      const rest = parseText('[Seite](https://example.org)', { links: false })[0];
      if (rest?.kind !== 'paragraph' || rest.children.some((n) => n.kind === 'link')) throw new Error('ein Link im Text');
    });
    await ctx.step('paste', async () => {
      const n = htmlToNotation('<h2>Titel</h2><ul><li>eins</li></ul><p><b>fett</b></p>');
      if (n !== '## Titel\n\n- eins\n\n**fett**') throw new Error(`Einfügen: ${JSON.stringify(n)}`);
    });
  },
});

/**
 * 4008a (card 6.141, part 2c): the house sync's line on this device's core —
 * the start module the app ships. Whom a house event wakes (important first,
 * „Stumm" never, at most the house's two calls, never oneself), what may come
 * into a house (a member yes; a stranger and a sync without an authenticated
 * sender no) and the founder-only fields of a newer sync (a member without
 * the right holds the house version back). On made-up houses in memory:
 * nothing is stored, sent or woken — the decisions only.
 */
const houseLine = scenarioOf({
  id: 'house.line',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('wake', async () => {
      const house = {
        id: 'testlauf-haus-leitung',
        members: [
          { deviceId: 'tl-ich', wake: 'all' as const },
          { deviceId: 'tl-alle', wake: 'all' as const },
          { deviceId: 'tl-stumm', wake: 'muted' as const },
          { deviceId: 'tl-erwaehnung', wake: 'mentions' as const },
        ],
      };
      const picked = selectSpaceWakeTargets(house, 'tl-ich', { important: ['tl-stumm', 'tl-erwaehnung', 'tl-ich'], chat: ['tl-alle', 'tl-stumm', 'tl-erwaehnung'] }, 0, 2);
      if (JSON.stringify(picked) !== JSON.stringify({ devices: ['tl-erwaehnung', 'tl-alle'], people: 2 })) {
        throw new Error(`falsch geweckt: ${JSON.stringify(picked)}`);
      }
    });
    await ctx.step('admit', async () => {
      const base = { spaceId: 'testlauf-haus-leitung', myDeviceId: 'tl-ich', myAccountKeyJwk: null, localSpace: { members: [{ deviceId: 'tl-gruender' }, { deviceId: 'tl-ich' }], founderId: 'tl-gruender' }, incomingMembers: undefined, hasOwnJoinIntent: false };
      const member = await admitSpaceSync({ ...base, senderDeviceId: 'tl-gruender' });
      if (!member.ok) throw new Error(`das Mitglied wurde abgewiesen (${member.reason})`);
      const stranger = await admitSpaceSync({ ...base, senderDeviceId: 'tl-fremd' });
      if (stranger.ok || stranger.reason !== 'not-a-member') throw new Error(`ein Fremder kam herein (${stranger.reason})`);
      const nobody = await admitSpaceSync({ ...base, senderDeviceId: '' });
      if (nobody.ok || nobody.reason !== 'no-sender') throw new Error(`ein Sync ohne Absender kam herein (${nobody.reason})`);
    });
    await ctx.step('gated', async () => {
      const args = { local: { name: 'Haus' }, incoming: { name: 'Anders' }, strictlyNewer: true };
      if (!syncLeavesGatedFieldsOpen({ ...args, may: (f) => f !== 'identity' })) throw new Error('ein Mitglied ohne Recht hat den Namen samt Hausversion geändert');
      if (syncLeavesGatedFieldsOpen({ ...args, may: () => true })) throw new Error('der Gründer wurde beim Namen zurückgehalten');
    });
  },
});

/**
 * 4895 (card 6.99): the Haus leave on this device's core — a made-up house
 * and a throwaway founder key; nothing is stored, nothing leaves the device.
 * The leave is signed as this device without a touch (what my Nest carries
 * is signed before it is parked), the applier's check takes it only from a
 * device of the leaving row and only unchanged, and the founder's key for
 * the sealed copy my Nest carries is taken from the house roster — the key
 * that fits the founder's id, never another one. An identity that signs only
 * with a touch has nothing for the Nest: the steps are skipped with the reason.
 */
const houseLeave = scenarioOf({
  id: 'house.leave',
  timeoutMs: 20_000,
  async run(ctx) {
    const { createSpaceLeave, verifySpaceLeave } = await import('@/app/lib/space-leave');
    const { rosterDeviceKey } = await import('@/app/lib/space-leave-sync');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    const founder = await throwawayNodeKey();
    const other = await throwawayNodeKey();
    const spaceId = `testlauf-haus-austritt-${newNonce()}`;
    const joinedAt = new Date(Date.now() - 60 * 60_000).toISOString();
    const row = { deviceId: me.deviceId, displayName: 'Ich', role: 'guest', roles: ['guest'], joinedAt } as unknown as SpaceMember;
    if (requiresTouchToSign(me)) {
      for (const name of ['sign', 'check']) ctx.skip(name, 'diese Identität unterschreibt nur mit Berührung — der Nest trägt nichts von ihr');
    } else {
      const leave = await ctx.step('sign', async () => {
        const l = await createSpaceLeave({ spaceId, memberId: me.deviceId, founderId: founder.deviceId, allowTouch: false });
        if (!l) throw new Error('der Austritt ließ sich ohne Berührung nicht unterschreiben');
        if (l.device_id !== me.deviceId || l.member_id !== me.deviceId) throw new Error('der Austritt nennt nicht dieses Gerät');
        return l;
      });
      await ctx.step('check', async () => {
        const expected = { spaceId, founderId: founder.deviceId, row };
        if (!(await verifySpaceLeave(leave, { ...expected, senderDeviceId: me.deviceId }))) throw new Error('der Gründer nimmt den echten Austritt nicht an');
        if (await verifySpaceLeave(leave, { ...expected, senderDeviceId: other.deviceId })) throw new Error('der Austritt gilt auch von einem fremden Gerät');
        if (await verifySpaceLeave({ ...leave, left_at: leave.left_at + 1 }, { ...expected, senderDeviceId: me.deviceId })) throw new Error('ein geänderter Austritt gilt noch');
      });
    }
    await ctx.step('key', async () => {
      const founderRow = { deviceId: founder.deviceId, role: 'founder', signalBundle: { publicKeyJwk: founder.jwk, bundle: {} } };
      const house = { members: [founderRow, row] } as unknown as Pick<Space, 'members'>;
      const jwk = await rosterDeviceKey(house, founder.deviceId);
      if (!jwk || jwk.x !== founder.jwk.x || jwk.y !== founder.jwk.y) throw new Error('der Schlüssel des Gründers kommt nicht aus der Mitgliederliste');
      const wrong = { members: [{ ...founderRow, signalBundle: { publicKeyJwk: other.jwk, bundle: {} } }] } as unknown as Pick<Space, 'members'>;
      if (await rosterDeviceKey(wrong, founder.deviceId)) throw new Error('ein Schlüssel, der nicht zur Kennung des Gründers passt, wurde genommen');
    });
  },
});

/**
 * 4982i (card 6.3): a house's own roles on this device's core — the rules
 * Einstellungen › „Rollen & Rechte" runs when a role is renamed or deleted.
 * A made-up house in memory: founder, B with two roles „Prüf-Eins" and
 * „Prüf-Zwei", C with „Prüf-Eins" only, a house chat and a room chat for
 * both roles. `rename` — „Prüf-Eins" → „Prüf-Neu" moves to the members and
 * to every chat's read and write list; `delete` — deleting „Prüf-Eins"
 * leaves B its other role, only C (no role left) becomes „guest", the
 * founder is untouched and the name leaves every chat list; `sight` — after
 * the delete B still sees the chat by „Prüf-Zwei", C does not; `words` — the
 * delete question has its texts. Nothing is stored, nothing leaves the device.
 */
const houseCustomRoles = scenarioOf({
  id: 'house.custom-roles',
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const one = 'Prüf-Eins';
    const two = 'Prüf-Zwei';
    const renamed = 'Prüf-Neu';
    const tag = newNonce();
    const [a, b, c] = ['a', 'b', 'c'].map((x) => `testlauf-rolle-${x}-${tag}`);
    const chat = (id: string) => ({ id, name: id, readRoles: [one, two], writeRoles: [one] }) as unknown as SpaceChannel;
    const house = {
      id: `testlauf-haus-rollen-${tag}`,
      name: 'Prüf-Haus',
      founderId: a,
      members: [
        { deviceId: a, role: 'founder', roles: ['founder'] },
        { deviceId: b, role: one, roles: [one, two] },
        { deviceId: c, role: one, roles: [one] },
      ],
      channels: [chat('haus')],
      rooms: [{ id: 'raum', name: 'Raum', channels: [chat('raum-chat')] }],
      customRoles: [{ id: 'r1', name: one, permissions: {} }, { id: 'r2', name: two, permissions: {} }],
    } as unknown as Space;
    const rolesOf = (s: Space, id: string) => memberRoleList(s.members.find((m) => m.deviceId === id) ?? { role: 'guest' } as SpaceMember).map(String);
    const lists = (s: Space) => [...s.channels, ...(s.rooms ?? []).flatMap((rm) => rm.channels)].map((ch) => ({ read: (ch.readRoles ?? []).map(String), write: (ch.writeRoles ?? []).map(String) }));
    await ctx.step('rename', async () => {
      const after = renameRoleInSpace(house, one, renamed);
      if (rolesOf(after, b).join() !== [renamed, two].join()) throw new Error(`B trägt nach dem Umbenennen ${rolesOf(after, b).join(', ')}`);
      if (rolesOf(after, c).join() !== renamed) throw new Error(`C trägt nach dem Umbenennen ${rolesOf(after, c).join(', ')}`);
      for (const l of lists(after)) {
        if (l.read.includes(one) || !l.read.includes(renamed) || l.write.join() !== renamed) throw new Error(`ein Chat liest ${l.read.join(', ')} / schreibt ${l.write.join(', ')} nach dem Umbenennen`);
      }
    });
    const deleted = await ctx.step('delete', async () => {
      const after = removeRoleFromSpace(house, one);
      if (rolesOf(after, b).join() !== two) throw new Error(`B behält nicht nur „${two}", sondern ${rolesOf(after, b).join(', ')}`);
      if (rolesOf(after, c).join() !== 'guest') throw new Error(`C ohne andere Rolle wird nicht Gast, sondern ${rolesOf(after, c).join(', ')}`);
      if (rolesOf(after, a).join() !== 'founder') throw new Error(`der Gründer trägt ${rolesOf(after, a).join(', ')}`);
      for (const l of lists(after)) {
        if (l.read.includes(one) || l.write.includes(one)) throw new Error('die gelöschte Rolle steht noch in einem Chat');
        if (l.read.join() !== two) throw new Error(`ein Chat liest ${l.read.join(', ')} nach dem Löschen`);
      }
      return after;
    });
    await ctx.step('sight', async () => {
      for (const ch of [...deleted.channels, ...(deleted.rooms ?? []).flatMap((rm) => rm.channels)]) {
        if (!canSeeChannel(rolesOf(deleted, b), ch)) throw new Error(`B sieht „${ch.name}" mit „${two}" nicht mehr`);
        if (canSeeChannel(rolesOf(deleted, c), ch)) throw new Error(`C sieht als Gast „${ch.name}" noch`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of ['spaces.roleDeleteConfirmTitle', 'spaces.roleDeleteConfirmBody']) {
        const text = i18n.t(key, { name: one });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});

/**
 * 5282 (card 6.76): an admin's role assignment as the founder's device takes
 * it — 6:P31 on this device's core. A made-up house with this device as its
 * founder and a throwaway delegate (its own identity and account key, signed
 * here by hand); nothing is stored, nothing leaves the device. `delegation`:
 * this device signs the delegate's delegation without a touch, and it checks;
 * `grant`: the delegate's grant for a third member's custom role (with the
 * delegation inline) is taken by `computeBestGrants` and set by
 * `applyRosterRoles`; `refused`: the same grant without its delegation, with
 * a founder-only role, or with changed roles is refused, and the probe's
 * reason (`space-role-diag.ts`) names it. An identity that signs only with a
 * touch skips the steps with the reason.
 */
const houseRoleGrant = scenarioOf({
  id: 'house.role-grant',
  timeoutMs: 20_000,
  async run(ctx) {
    const { createRoleDelegation, verifyRoleDelegation, roleGrantCanonical, computeBestGrants, applyRosterRoles } = await import('@/app/lib/space-role-signature');
    const { accountKeyCertPayload } = await import('@/app/lib/account-key-cert');
    const { roleGrantRefusalReason } = await import('@/app/lib/space-role-diag');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    if (requiresTouchToSign(me)) {
      for (const name of ['delegation', 'grant', 'refused']) ctx.skip(name, 'diese Identität unterschreibt nur mit Berührung — der Testlauf berührt nicht');
      return;
    }
    const ecdsa = { name: 'ECDSA', namedCurve: 'P-256' } as const;
    const pair = async () => {
      const k = await crypto.subtle.generateKey(ecdsa, true, ['sign', 'verify']);
      return { pub: await crypto.subtle.exportKey('jwk', k.publicKey), priv: await crypto.subtle.exportKey('jwk', k.privateKey) };
    };
    const id = await pair();
    const acct = await pair();
    const delegateId = await deriveDeviceIdFromJwk(id.pub);
    const cert = await signData({ keyType: 'jwk', privateKeyJwk: id.priv }, accountKeyCertPayload(acct.pub));
    const target = (await throwawayNodeKey()).deviceId;
    const spaceId = `testlauf-haus-rolle-${newNonce()}`;
    const founderId = me.deviceId;
    const delegation = await ctx.step('delegation', async () => {
      const d = await createRoleDelegation({ spaceId, delegateDeviceId: delegateId, allowTouch: false });
      if (!d) throw new Error('die Vollmacht ließ sich ohne Berührung nicht unterschreiben');
      if (d.founder_id !== founderId || d.delegate_device_id !== delegateId) throw new Error('die Vollmacht nennt nicht diesen Gründer und diesen Bevollmächtigten');
      if (!(await verifyRoleDelegation(d, { spaceId, founderId }))) throw new Error('die eigene Vollmacht prüft nicht');
      return d;
    });
    const now = Date.now();
    const base = { v: 1 as const, space_id: spaceId, target_device_id: target, roles: ['Neutral'], granted_at: now, founder_id: founderId, issuer_id: delegateId };
    const grant = {
      ...base,
      founder_identity_public_key_jwk: id.pub, founder_account_key_jwk: acct.pub, founder_account_key_cert: cert,
      account_signature: await signData({ keyType: 'jwk', privateKeyJwk: acct.priv }, roleGrantCanonical(base)),
      delegation,
    };
    const local = [
      { deviceId: founderId, role: 'founder', roles: ['founder'] },
      { deviceId: delegateId, role: 'admin', roles: ['admin'] },
      { deviceId: target, role: 'guest', roles: ['guest'] },
    ] as unknown as SpaceMember[];
    const localById = new Map(local.map((m) => [m.deviceId, m]));
    const withGrant = (g: unknown) => local.map((m) => (m.deviceId === target ? { ...m, role: 'Neutral', roles: ['Neutral'], roleGrant: g } : m)) as unknown as SpaceMember[];
    await ctx.step('grant', async () => {
      const best = await computeBestGrants(spaceId, founderId, local, withGrant(grant), [delegation], now, []);
      if (best.get(target)?.roles?.[0] !== 'Neutral') throw new Error('der Gründer nimmt die Rolle vom Admin nicht an');
      const after = applyRosterRoles(withGrant(grant), { founderId, bestGrants: best, localById });
      if ((after.find((m) => m.deviceId === target)?.role as string | undefined) !== 'Neutral') throw new Error('die Mitgliederliste des Gründers zeigt die Rolle vom Admin nicht');
    });
    await ctx.step('refused', async () => {
      const ctxOf = (founderOnlyRoles: string[]) => ({ founderId, targetDeviceId: target, delegations: [delegation], founderOnlyRoles, now });
      const { delegation: _inline, ...bare } = grant;
      void _inline;
      if ((await computeBestGrants(spaceId, founderId, local, withGrant(bare), [], now, [])).has(target)) throw new Error('eine Rolle ohne Vollmacht wurde angenommen');
      if (roleGrantRefusalReason(bare as never, { ...ctxOf([]), delegations: [] }) !== 'no-delegation') throw new Error('die Diagnose nennt bei fehlender Vollmacht nicht no-delegation');
      if ((await computeBestGrants(spaceId, founderId, local, withGrant(grant), [delegation], now, ['Neutral'])).has(target)) throw new Error('eine Gründer-Rolle vom Admin wurde angenommen');
      if (roleGrantRefusalReason(grant as never, ctxOf(['Neutral'])) !== 'founder-only') throw new Error('die Diagnose nennt bei einer Gründer-Rolle nicht founder-only');
      const changed = { ...grant, roles: ['admin'] };
      if ((await computeBestGrants(spaceId, founderId, local, withGrant(changed), [delegation], now, [])).has(target)) throw new Error('eine geänderte Rolle wurde angenommen');
      if (roleGrantRefusalReason(changed as never, ctxOf([])) !== 'signature') throw new Error('die Diagnose nennt bei einer geänderten Rolle nicht signature');
    });
  },
});

/**
 * 4950i (cards 2.4.33, 2.4.24, 2.4.22): Einstellungen › Haus as read on this
 * device — since 4950f a list of houses, each opening its own page. Nothing is
 * set, so a real device keeps its own choices. `list`: every house this device
 * is a member of has its two switches of the house page („In der Menschen-
 * Liste zeigen", „Anruf-Knöpfe in der Menschen-Liste verbergen"); `notif`: each
 * house's notification mode is one of the three pills Alle · Nur Erwähnungen ·
 * Stumm (2.4.24); `helper`: the network helper reads two switches per house
 * (2.4.22); `transfer`: „Anhänge und Bilder" under „Übertragen" reads one of its
 * three pills; `words`: the group heads and renamed rows have their text, and
 * the dropped explanations are gone.
 */
const houseSettings = scenarioOf({
  id: 'house.settings',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity()?.deviceId ?? '';
    const mine = loadSpaces().filter((s) => s.members?.some((m) => memberHasDevice(m, hausDeviceId(s.id) ?? me)));
    await ctx.step('list', async () => {
      for (const s of mine) {
        const f = getRoomFloatingSettings(s.id);
        if (typeof f.showInMenschen !== 'boolean') throw new Error(`„In der Menschen-Liste zeigen“ liest in ${s.name} keinen Schalter`);
        if (typeof f.hideCallButtons !== 'boolean') throw new Error(`„Anruf-Knöpfe … verbergen“ liest in ${s.name} keinen Schalter`);
      }
    });
    await ctx.step('notif', async () => {
      for (const s of mine) {
        const mode = getRoomFloatingSettings(s.id).notifications;
        if (!['all', 'mentions', 'muted'].includes(mode)) throw new Error(`Benachrichtigungen in ${s.name} lesen ${String(mode)}, keine der drei Pillen`);
      }
    });
    await ctx.step('helper', async () => {
      for (const s of mine) {
        const h = getHelperConfig(s.id);
        if (typeof h.enabled !== 'boolean' || typeof h.mobileData !== 'boolean') throw new Error(`Netzwerk-Helfer in ${s.name} liest keine zwei Schalter`);
      }
    });
    await ctx.step('transfer', async () => {
      const p = getTransferPriority('community');
      if (!['sofort', 'normal', 'hintergrund'].includes(p)) throw new Error(`„Anhänge und Bilder“ liest ${p}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'hausSettings.groupAllHouses', 'hausSettings.groupHouses', 'hausSettings.groupTransfer', 'hausSettings.transferRow',
        'spaces.menschenShowInList', 'spaces.menschenNotifications', 'spaces.menschenHideCalls', 'spaces.networkHelperActive',
      ]) {
        // 5093: t() never hands back the raw key — a missing text comes back
        // humanized („Intro"), so only exists() can tell missing from present.
        if (!i18n.exists(key) || !i18n.t(key)) throw new Error(`no text for ${key}`);
      }
      for (const key of ['hausSettings.intro', 'spaces.menschenShowInListDesc', 'spaces.networkHelperProfileHint', 'spaces.rewards.starsHint']) {
        if (i18n.exists(key)) throw new Error(`the dropped text ${key} is back`);
      }
    });
  },
});

/**
 * 5924c (card 6.34c): the house attachment storage as an admin reads it on
 * this device. Nothing is set or sent, a real device keeps its storage.
 * `name` — every house here with a set storage names its folder by the synced
 * folder index (or the neutral word), never by the folder's internal id, and
 * the index name holds for that house only; `missing` — a house this device
 * does not have has no storage, so no proof, picture or emoji can go;
 * `words` — the row's heading and the neutral word have their text.
 */
const houseAttachmentStorage = scenarioOf({
  id: 'house.attachment-storage',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const set = loadSpaces().filter((s) => !!getSpaceAttachmentFolder(s.id)?.folderId);
    await ctx.step('name', async () => {
      for (const s of set) {
        const folderId = getSpaceAttachmentFolder(s.id)?.folderId ?? '';
        const name = getSpaceFolderName(s.id, folderId);
        if (name !== null && (name === folderId || name.includes('scfolder-'))) throw new Error(`der Anhang-Speicher von ${s.name} zeigt eine Ordner-Id`);
        if (getSpaceFolderName('testlauf-fremdes-haus', folderId) !== null) throw new Error(`der Ordnername von ${s.name} gilt in einem anderen Haus`);
      }
      if (getSpaceFolderName('testlauf-fremdes-haus', 'scfolder-testlauf') !== null) throw new Error('ein unbekannter Ordner hat einen Namen');
    });
    await ctx.step('missing', async () => {
      if (spaceHasAttachmentStorage('testlauf-fremdes-haus')) throw new Error('ein Haus, das es hier nicht gibt, hat einen Anhang-Speicher');
      if (getSpaceAttachmentFolder('testlauf-fremdes-haus') !== null) throw new Error('ein Haus, das es hier nicht gibt, hat einen Anhang-Ordner');
    });
    await ctx.step('words', async () => {
      for (const key of ['hausSettings.attachmentStorage.label', 'hausSettings.attachmentStorage.unnamedFolder', 'spaces.houseStorageMissing']) {
        if (!i18n.exists(key) || !i18n.t(key)) throw new Error(`no text for ${key}`);
      }
      if (/scfolder|[0-9a-f]{8}-/i.test(i18n.t('hausSettings.attachmentStorage.unnamedFolder'))) throw new Error('das neutrale Wort sieht aus wie eine Id');
    });
  },
});

/**
 * 6008e (card 6.82): „Inaktive aufräumen" on this device's core, with made-up
 * members only — nothing is stored, signed or sent, no real house is read.
 * `filter` — the period is a view filter: who has a sign of life older than
 * it is offered, a member without any sign of life stands in its own pot and
 * never in the period's; `protected` — the founder (field and role) and the
 * own device are never offered, and a stale decision list naming them changes
 * nothing; `apply` — „Gast" sets the role list to exactly guest with a fresh
 * stamp, „Entfernen" takes the member out and leaves its tombstone, „Behalten"
 * changes nothing.
 */
const houseMemberCleanup = scenarioOf({
  id: 'house.member-cleanup',
  timeoutMs: 20_000,
  async run(ctx) {
    const DAY = 86_400_000;
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const m = (deviceId: string, roles: string[], seenDaysAgo: number | null) => ({
      deviceId, displayName: deviceId, role: roles[0], roles, joinedAt: iso(now - 500 * DAY),
      ...(seenDaysAgo === null ? {} : { lastSeen: iso(now - seenDaysAgo * DAY) }),
    }) as unknown as SpaceMember;
    const members = [
      m('tm-founder', ['founder'], 400),
      m('tm-self', ['admin'], 400),
      m('tm-still', ['admin', 'Lehrer'], 300),
      m('tm-warm', ['admin'], 100),
      m('tm-fresh', ['admin'], 1),
      m('tm-none', ['admin'], null),
    ];
    const guard = { founderId: 'tm-founder', selfDeviceId: 'tm-self' };
    const ids = (list: readonly SpaceMember[]) => list.map((x) => x.deviceId).join(',');
    await ctx.step('filter', async () => {
      const at90 = collectCleanupCandidates({ members, thresholdDays: 90, nowMs: now, ...guard });
      if (ids(at90.inactive) !== 'tm-still,tm-warm') throw new Error(`ab 3 Monaten angeboten: „${ids(at90.inactive)}“ statt tm-still,tm-warm (längste Stille zuerst)`);
      const at180 = collectCleanupCandidates({ members, thresholdDays: 180, nowMs: now, ...guard });
      if (ids(at180.inactive) !== 'tm-still') throw new Error(`ab 6 Monaten angeboten: „${ids(at180.inactive)}“ statt tm-still`);
      for (const c of [at90, at180]) {
        if (ids(c.unknown) !== 'tm-none') throw new Error(`ohne Lebenszeichen: „${ids(c.unknown)}“ statt tm-none`);
      }
    });
    await ctx.step('protected', async () => {
      const c = collectCleanupCandidates({ members, thresholdDays: 90, nowMs: now, ...guard });
      const offered = [...c.inactive, ...c.unknown].map((x) => x.deviceId);
      if (offered.includes('tm-founder') || offered.includes('tm-self')) throw new Error(`Gründer oder eigenes Gerät angeboten: ${offered.join(',')}`);
      if (c.protectedCount !== 2) throw new Error(`geschützt gezählt: ${c.protectedCount} statt 2`);
      const r = applyMemberCleanup({ members, decisions: { 'tm-founder': 'remove', 'tm-self': 'guest' }, nowMs: now, ...guard });
      if (r.removedIds.length || r.guestIds.length) throw new Error(`eine veraltete Liste traf Geschützte: ${JSON.stringify(r)}`);
      if (ids(r.members) !== ids(members)) throw new Error('eine veraltete Liste hat den Roster verändert');
    });
    await ctx.step('apply', async () => {
      const r = applyMemberCleanup({ members, decisions: { 'tm-still': 'guest', 'tm-warm': 'remove', 'tm-fresh': 'keep' }, nowMs: now, ...guard });
      if (r.guestIds.join(',') !== 'tm-still' || r.removedIds.join(',') !== 'tm-warm') throw new Error(`Ergebnis ${JSON.stringify({ guest: r.guestIds, removed: r.removedIds })}`);
      const still = r.members.find((x) => x.deviceId === 'tm-still');
      if (!still || JSON.stringify(still.roles) !== '["guest"]') throw new Error(`herabgestuft hat die Rollen ${JSON.stringify(still?.roles)} statt genau Gast`);
      if (!still.updatedAt) throw new Error('die Herabstufung trägt keinen frischen Stempel');
      if (r.members.some((x) => x.deviceId === 'tm-warm')) throw new Error('entfernt steht noch im Roster');
      if (!r.removedMembers.some((x) => x.deviceId === 'tm-warm')) throw new Error('entfernt ohne Tombstone — der Haus-Abgleich brächte die Person zurück');
      const fresh = r.members.find((x) => x.deviceId === 'tm-fresh');
      if (JSON.stringify(fresh?.roles) !== '["admin"]') throw new Error('„Behalten“ hat etwas verändert');
    });
  },
});

/**
 * The app's dialogs that are open now. A closed AppDialog stays in the DOM
 * with `data-state="closed"` while its exit animation runs (200–300 ms; WebKit
 * off-screen may skip it, Chromium and Firefox do not) — counting it as still
 * standing made `house.delete-stages` red on every Chromium/Firefox device
 * (6129). Every scenario asking „is a question still there?" or clicking a
 * dialog button reads through this.
 */
const openDialogs = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role="alertdialog"],[role="dialog"]'))
  .filter((d) => d.getAttribute('data-state') !== 'closed');

/**
 * 6039 (6.46, 5.43): the two-stage trash of a list row says what it does.
 * Renders the real `EntityManagerRow` in this device's bundle, once with the
 * word the house member row carries (`ROW_DELETE_KEY.remove`) and once with
 * the word of a row that destroys its entry (`ROW_DELETE_KEY.delete`, cookbook
 * and house dates), and walks the trash: the bin is named by the word, stage
 * 1's red button carries it, stage 2 reads „Ja, entfernen" / „Ja, löschen",
 * and only that tap runs the removal, once. `missing`: a row without
 * `onDelete` shows no bin. Pure: a made-up row off-screen, nothing of the
 * person's is read, stored or sent; the dialog stands for a moment only.
 */
const houseMemberRemoveLabel = scenarioOf({
  id: 'house.member-remove-label',
  timeoutMs: 20_000,
  async run(ctx) {
    const settle = () => new Promise((r) => setTimeout(r, 80));
    const dialogButton = (text: string): HTMLButtonElement | undefined => {
      for (const d of openDialogs()) {
        const hit = Array.from(d.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text);
        if (hit) return hit;
      }
      return undefined;
    };
    const walk = async (key: string, yes: string) => {
      const word = i18n.t(key);
      if (word === key) throw new Error(`kein Text für ${key}`);
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      let removedCount = 0;
      // read through a function: the closure's count is not narrowed by the checks before it
      const removed = (): number => removedCount;
      try {
        flushSync(() => root.render(createElement(EntityManagerRow, {
          entryId: `testlauf-zeile:${key}:${newNonce()}`,
          preview: createElement('span', null, 'Prüf-Zeile'),
          expandedContent: createElement('p', null, 'Prüf-Inhalt'),
          onDelete: () => { removedCount += 1; },
          deleteTitle: 'Prüf-Zeile?',
          deleteFinal: 'Prüf-Satz.',
          deleteLabel: word,
        })));
        const bin = host.querySelector<HTMLButtonElement>(`button[aria-label="${word}"]`);
        if (!bin) throw new Error(`der Mülleimer heißt nicht „${word}"`);
        bin.click();
        await settle();
        const first = dialogButton(word);
        if (!first) throw new Error(`Stufe 1 zeigt keinen Knopf „${word}"`);
        if (removed() !== 0) throw new Error('schon der Mülleimer hat entfernt');
        first.click();
        await settle();
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 zeigt keinen Knopf „${yes}"`);
        if (removed() !== 0) throw new Error('schon Stufe 1 hat entfernt');
        second.click();
        await settle();
        if (removed() !== 1) throw new Error(`„${yes}" lief ${removed()}-mal statt einmal`);
      } finally {
        done();
      }
    };
    await ctx.step('remove', () => walk(ROW_DELETE_KEY.remove, 'Ja, entfernen'));
    await ctx.step('delete', () => walk(ROW_DELETE_KEY.delete, 'Ja, löschen'));
    await ctx.step('missing', async () => {
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      try {
        flushSync(() => root.render(createElement(EntityManagerRow, {
          entryId: `testlauf-zeile:ohne:${newNonce()}`,
          preview: createElement('span', null, 'Prüf-Zeile'),
          expandedContent: createElement('p', null, 'Prüf-Inhalt'),
          deleteLabel: i18n.t(ROW_DELETE_KEY.delete),
        })));
        if (host.querySelector(`button[aria-label="${i18n.t(ROW_DELETE_KEY.delete)}"]`)) throw new Error('eine Zeile ohne Entfernen zeigt einen Mülleimer');
      } finally {
        done();
      }
    });
  },
});

/**
 * 5812cc (0.1.8 „Deleting asks twice", card 6.2): a house's own emoji and a
 * room's task template ask twice before they go. `emoji`: the real
 * `CustomEmojiDeleteDialog` with a made-up emoji — stage 1 shows its picture
 * and `:kürzel:`, „Abbrechen" keeps it, „Löschen" leads to „Bist du sicher?"
 * with the sentence, and only „Ja, löschen" deletes, once. `template`: the
 * real `RoomTaskTemplatesSection` of a made-up house with one made-up template
 * on this device — the bin asks „Vorlage „…“ löschen?", „Abbrechen" keeps it,
 * stage 2 says it is gone after, „Ja, löschen" removes it from the store.
 * Nothing of the person's is read or written; the made-up house's template
 * shelf is emptied at the end whatever happens, the dialog stands off-screen
 * for a moment only.
 */
const houseDeleteStages = scenarioOf({
  id: 'house.delete-stages',
  timeoutMs: 20_000,
  async run(ctx) {
    const settle = () => new Promise((r) => setTimeout(r, 80));
    const dialogs = openDialogs;
    const dialogButton = (text: string): HTMLButtonElement | undefined => {
      for (const d of dialogs()) {
        const hit = Array.from(d.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text);
        if (hit) return hit;
      }
      return undefined;
    };
    const dialogText = () => dialogs().map((d) => d.textContent ?? '').join(' ');
    const del = i18n.t('common.delete');
    const cancel = i18n.t('common.cancel');
    const yes = i18n.t('common.confirmYesDelete');
    const sure = i18n.t('common.confirmSureTitle');

    await ctx.step('emoji', async () => {
      const { root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      const shortcode = `pruef_${newNonce().slice(0, 6)}`;
      const target = { shortcode, imageData: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' };
      let open = true;
      let confirmed = 0;
      const render = () => flushSync(() => root.render(createElement(CustomEmojiDeleteDialog, {
        target: open ? target : undefined,
        onCancel: () => { open = false; render(); },
        onConfirm: () => { confirmed += 1; open = false; render(); },
      })));
      const count = (): number => confirmed;
      try {
        render();
        await settle();
        const text = dialogText();
        if (!text.includes(i18n.t('spaces.customEmoji_confirmTitle'))) throw new Error('Stufe 1 fragt nicht „Emoji wirklich löschen?"');
        if (!text.includes(`:${shortcode}:`)) throw new Error('Stufe 1 nennt das :kürzel: nicht');
        if (!dialogs().some((d) => d.querySelector(`img[alt="${shortcode}"]`))) throw new Error('Stufe 1 zeigt das Bild nicht');
        const keep = dialogButton(cancel);
        if (!keep) throw new Error('Stufe 1 hat kein „Abbrechen"');
        keep.click();
        await settle();
        if (count() !== 0) throw new Error('„Abbrechen" hat gelöscht');
        if (dialogs().length) throw new Error('„Abbrechen" ließ die Frage stehen');
        open = true; render();
        await settle();
        const first = dialogButton(del);
        if (!first) throw new Error(`Stufe 1 hat kein „${del}"`);
        first.click();
        await settle();
        if (count() !== 0) throw new Error('schon Stufe 1 hat gelöscht');
        if (!dialogText().includes(sure)) throw new Error('Stufe 2 fragt nicht „Bist du sicher?"');
        if (!dialogText().includes(i18n.t('spaces.customEmoji_confirmFinal', { shortcode }))) throw new Error('Stufe 2 sagt nicht, was danach weg ist');
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 hat kein „${yes}"`);
        second.click();
        await settle();
        if (count() !== 1) throw new Error(`„${yes}" lief ${count()}-mal statt einmal`);
      } finally {
        done();
      }
    });

    await ctx.step('template', async () => {
      const spaceId = `testlauf-haus-${newNonce()}`;
      const name = 'Prüf-Vorlage';
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      try {
        createTemplate(spaceId, { name, items: [{ title: 'Prüf-Schritt' }], createdBy: 'testlauf' });
        if (loadTemplatesForSpace(spaceId).length !== 1) throw new Error('die erfundene Vorlage ließ sich nicht anlegen');
        flushSync(() => root.render(createElement(RoomTaskTemplatesSection, {
          spaceId, myDeviceId: 'testlauf', members: [], customRoleNames: [], canManage: true,
        })));
        const head = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
        if (!head) throw new Error('die Vorlagen-Sektion hat keinen Kopf');
        flushSync(() => head.click());
        await settle();
        const bin = (): HTMLButtonElement | undefined => Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
          .find((b) => b.textContent?.trim() === i18n.t('spaces.taskTemplates.delete') || b.getAttribute('aria-label') === i18n.t('spaces.taskTemplates.delete'));
        const b1 = bin();
        if (!b1) throw new Error('die Vorlage hat keinen Mülleimer');
        b1.click();
        await settle();
        if (!dialogText().includes(i18n.t('spaces.taskTemplates.deleteTitle', { name }))) throw new Error('Stufe 1 fragt nicht „Vorlage „…“ löschen?"');
        const keep = dialogButton(cancel);
        if (!keep) throw new Error('Stufe 1 hat kein „Abbrechen"');
        keep.click();
        await settle();
        if (loadTemplatesForSpace(spaceId).length !== 1) throw new Error('„Abbrechen" hat die Vorlage gelöscht');
        const b2 = bin();
        if (!b2) throw new Error('nach „Abbrechen" ist der Mülleimer weg');
        b2.click();
        await settle();
        const first = dialogButton(i18n.t('spaces.taskTemplates.delete'));
        if (!first) throw new Error('Stufe 1 hat kein „Löschen"');
        first.click();
        await settle();
        if (loadTemplatesForSpace(spaceId).length !== 1) throw new Error('schon Stufe 1 hat gelöscht');
        if (!dialogText().includes(i18n.t('spaces.taskTemplates.deleteFinal', { name }))) throw new Error('Stufe 2 sagt nicht, was danach weg ist');
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 hat kein „${yes}"`);
        second.click();
        await settle();
        if (loadTemplatesForSpace(spaceId).length !== 0) throw new Error(`„${yes}" hat die Vorlage nicht gelöscht`);
      } finally {
        done();
        saveTemplates(spaceId, []);
      }
    });
  },
});

/**
 * 6008f (cards 6.49, 6.112, 6.117): the founder side of a house on this
 * device's core, made-up houses only — nothing leaves the device.
 * `levels` (6.49): a house's age levels as a set — sorted, without doubles and
 * invalid ones, a single number read as „from here up", the floor, 14 read as
 * 12 and 21 as 18, a broken set fail-closed; `anchor` (6.112): a failed founder
 * anchor for a made-up house is kept with its first time, counted, its reason
 * replaced by the newer one, and gone once cleared (cleared again at the end
 * whatever happens); `transfer` (6.117): this device signs a hand-over of a
 * made-up house without a touch, and it does NOT verify — without our
 * approval no hand-over holds, nor one naming another founder; `newer`: a
 * later hand-over is newer than an earlier one, not the other way round. An
 * identity that signs only with a touch skips the two signing steps.
 */
const houseFounderSide = scenarioOf({
  id: 'house.founder-side',
  timeoutMs: 20_000,
  async run(ctx) {
    const { normalizeFskLevels, fskLevelsFloor, fskLevelAllowed } = await import('@/app/auth/fsk');
    const { noteSpaceAnchorFailure, loadSpaceAnchorFailure, clearSpaceAnchorFailure } = await import('@/app/lib/space-anchor-failure');
    const { createFounderTransfer, verifyFounderTransfer, founderTransferCanonical, transferIsNewer } = await import('@/app/lib/space-role-signature');
    await ctx.step('levels', async () => {
      const set = JSON.stringify(normalizeFskLevels([18, 12, 12, 7, 0]));
      if (set !== '[0,12,18]') throw new Error(`die Menge [18,12,12,7,0] liest sich als ${set} statt [0,12,18]`);
      const from = JSON.stringify(normalizeFskLevels(16));
      if (from !== '[16,18]') throw new Error(`die Zahl 16 liest sich als ${from} statt „ab 16“`);
      if (normalizeFskLevels([]) !== null) throw new Error('eine leere Menge bleibt stehen');
      if (fskLevelsFloor([12, 16, 18]) !== 12) throw new Error('die Untergrenze von 12/16/18 ist nicht 12');
      if (fskLevelsFloor(null) !== 18) throw new Error('eine kaputte Menge gilt nicht als die strengste Stufe');
      if (!fskLevelAllowed([12, 16], 14)) throw new Error('ein Konto ab 14 kommt nicht in ein Haus ab 12');
      if (!fskLevelAllowed([18], 21)) throw new Error('ein Konto ab 21 kommt nicht in ein Haus ab 18');
      if (fskLevelAllowed([18], 16)) throw new Error('ein Konto ab 16 kommt in ein Haus ab 18');
      if (fskLevelAllowed(null, 18)) throw new Error('eine kaputte Menge lässt jemanden herein');
    });
    await ctx.step('anchor', async () => {
      const spaceId = `testlauf-haus-anker-${newNonce()}`;
      try {
        noteSpaceAnchorFailure(spaceId, 'Testlauf', 'nicht_erreichbar', 503);
        const first = loadSpaceAnchorFailure(spaceId);
        if (!first || first.reason !== 'nicht_erreichbar' || first.attempts !== 1) throw new Error(`der erste Fehlschlag steht nicht da: ${JSON.stringify(first)}`);
        noteSpaceAnchorFailure(spaceId, undefined, 'fremd', 403, 'not_founder');
        const second = loadSpaceAnchorFailure(spaceId);
        if (!second || second.reason !== 'fremd') throw new Error(`der neue Grund ersetzt den alten nicht: ${JSON.stringify(second)}`);
        if (second.attempts !== 2 || second.firstAt !== first.firstAt) throw new Error('Versuche oder erster Zeitpunkt stimmen nach dem zweiten Fehlschlag nicht');
        if (second.spaceName !== 'Testlauf') throw new Error('der bekannte Name ging verloren');
        clearSpaceAnchorFailure(spaceId);
        if (loadSpaceAnchorFailure(spaceId) !== null) throw new Error('der Fehlschlag bleibt nach dem Gelingen stehen');
      } finally {
        clearSpaceAnchorFailure(spaceId);
      }
    });
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    if (requiresTouchToSign(me)) {
      for (const name of ['transfer', 'newer']) ctx.skip(name, 'diese Identität unterschreibt nur mit Berührung — der Testlauf berührt nicht');
      return;
    }
    const spaceId = `testlauf-haus-gruender-${newNonce()}`;
    const target = (await throwawayNodeKey()).deviceId;
    const t0 = Date.now();
    const earlier = await ctx.step('transfer', async () => {
      const t = await createFounderTransfer({ spaceId, newFounderId: target, allowTouch: false, now: t0 });
      if (!t) throw new Error('die Übergabe ließ sich ohne Berührung nicht unterschreiben');
      if (t.old_founder_id !== me.deviceId || t.new_founder_id !== target || t.space_id !== spaceId) throw new Error('die Übergabe nennt nicht dieses Haus, diesen Gründer und dieses Ziel');
      if (!founderTransferCanonical(t).includes(`|${spaceId}|${me.deviceId}|${target}|`)) throw new Error('die unterschriebene Aussage nennt nicht Haus, Gründer und Ziel');
      if (await verifyFounderTransfer(t, { spaceId, currentFounderId: me.deviceId, newFounderId: target })) throw new Error('eine Übergabe ohne unsere Freigabe gilt');
      if (await verifyFounderTransfer(t, { spaceId, currentFounderId: target, newFounderId: target })) throw new Error('eine Übergabe von jemand anderem als dem Gründer gilt');
      if (await verifyFounderTransfer(null, { spaceId, currentFounderId: me.deviceId, newFounderId: target })) throw new Error('eine fehlende Übergabe gilt');
      return t;
    });
    await ctx.step('newer', async () => {
      const later = await createFounderTransfer({ spaceId, newFounderId: target, allowTouch: false, now: t0 + 60_000 });
      if (!later) throw new Error('die zweite Übergabe ließ sich nicht unterschreiben');
      if (!transferIsNewer(later, earlier, spaceId)) throw new Error('die spätere Übergabe gilt nicht als neuer');
      if (transferIsNewer(earlier, later, spaceId)) throw new Error('die frühere Übergabe gilt als neuer');
    });
  },
});

/**
 * 6008g (card 4.33): the contact share link `?qr=` on this device, a made-up
 * card only — nothing is saved, nothing leaves the device. `link`: the card
 * (with umlauts and an emoji in the name) goes into `https://app.aregoland.eu/?qr=`
 * and comes back out of the link's one parameter unchanged; `refuse`: a broken
 * parameter, another version or a card without its nonce reads as no card at
 * all; `server`: what the server may read of the card has the name emptied and
 * no AL-ID, the key, expiry and nonce kept.
 */
const connectionShareLink = scenarioOf({
  id: 'connection.share-link',
  timeoutMs: 15_000,
  async run(ctx) {
    const { encodePayload, decodePayload, serverVisiblePayload } = await import('@/app/auth/share');
    const { shareLinkUrl } = await import('@/app/lib/share-link');
    const card = {
      v: 1 as const, deviceId: `tl-geraet-${newNonce()}`, displayName: 'Testlauf Jürgen 🌱',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'testlauf-x', y: 'testlauf-y' } as JsonWebKey,
      exp: Date.now() + 60_000, n: newNonce(), al_id: 'AL-TEST-0001',
    };
    await ctx.step('link', async () => {
      const url = shareLinkUrl('qr', encodePayload(card));
      if (!url.startsWith('https://app.aregoland.eu/?qr=')) throw new Error(`der Link beginnt nicht mit https://app.aregoland.eu/?qr=: ${url.slice(0, 40)}`);
      const params = new URL(url).searchParams;
      if ([...params.keys()].join(',') !== 'qr') throw new Error(`der Link trägt mehr als den einen Parameter: ${[...params.keys()].join(',')}`);
      const back = decodePayload(params.get('qr') ?? '');
      if (!back) throw new Error('die Karte kommt aus dem Link nicht wieder heraus');
      if (back.deviceId !== card.deviceId || back.displayName !== card.displayName || back.n !== card.n || back.exp !== card.exp || back.al_id !== card.al_id) throw new Error('die Karte kommt verändert aus dem Link');
      if (JSON.stringify(back.publicKeyJwk) !== JSON.stringify(card.publicKeyJwk)) throw new Error('der Schlüssel kommt verändert aus dem Link');
    });
    await ctx.step('refuse', async () => {
      if (decodePayload('kaputt!!') !== null) throw new Error('ein kaputter Parameter gilt als Karte');
      if (decodePayload(encodePayload({ ...card, v: 2 } as unknown as typeof card)) !== null) throw new Error('eine Karte einer anderen Fassung gilt');
      if (decodePayload(encodePayload({ ...card, n: undefined } as unknown as typeof card)) !== null) throw new Error('eine Karte ohne Nonce gilt');
    });
    await ctx.step('server', async () => {
      const seen = serverVisiblePayload(card);
      if (seen.displayName !== '') throw new Error('der Server liest den Namen');
      if ('al_id' in seen) throw new Error('der Server liest die AL-ID');
      if (seen.deviceId !== card.deviceId || seen.n !== card.n || seen.exp !== card.exp || JSON.stringify(seen.publicKeyJwk) !== JSON.stringify(card.publicKeyJwk)) throw new Error('Kennung, Schlüssel, Ablauf oder Nonce fehlen dem Server');
    });
  },
});

/**
 * 6008g (card 4.45): withdrawing a call approval on this device's core, a
 * made-up child and contact only — nothing is withdrawn, held or sent.
 * `pot`: a held revoke is named by child and contact; `signed`: what the child
 * signs back names child, contact and time, and binds the guardian's stamp and
 * an outcome only when there is one; `stamp`: only a stamp of digits is read,
 * anything else as none; `forged`: an answer without a signature or with
 * a key that is not the child's changes nothing.
 */
const familyRevokeCall = scenarioOf({
  id: 'family.revoke-call',
  timeoutMs: 15_000,
  async run(ctx) {
    const g = await import('@/app/lib/contact-grants');
    const child = `tl-kind-${newNonce()}`;
    const contact = `tl-kontakt-${newNonce()}`;
    const ts = '2026-12-07T00:00:00.000Z';
    await ctx.step('pot', async () => {
      const id = g.revokePotId({ childId: child, contactId: contact });
      if (id !== `${child}|${contact}`) throw new Error(`der gehaltene Widerruf heißt ${id}`);
    });
    await ctx.step('signed', async () => {
      const plain = g.contactRevokeAckSignedData(child, contact, ts, '');
      if (plain !== `${child}revoke_contact_child_ack${contact}${ts}`) throw new Error(`die Antwort ohne Stempel lautet ${plain}`);
      const stamped = g.contactRevokeAckSignedData(child, contact, ts, '1796600000000');
      if (stamped !== `${plain}|1796600000000`) throw new Error(`die Antwort bindet den Stempel nicht: ${stamped}`);
      const failed = g.contactRevokeAckSignedData(child, contact, ts, '1796600000000', 'failed');
      if (failed !== `${stamped}|failed`) throw new Error(`die Antwort bindet den Ausgang nicht: ${failed}`);
    });
    await ctx.step('stamp', async () => {
      if (g.revokeDeliveryAt('1796600000000') !== '1796600000000') throw new Error('ein Stempel aus Ziffern wird nicht gelesen');
      for (const raw of ['abc', '12abc', '-5', null, 1.5]) {
        if (g.revokeDeliveryAt(raw) !== '') throw new Error(`${JSON.stringify(raw)} wird als Stempel gelesen`);
      }
    });
    await ctx.step('forged', async () => {
      const grantsBefore = g.loadCallGrants().length;
      await g.handleContactRevokedAck({ child_id: child, contact_device_id: contact, timestamp: ts });
      await g.handleContactRevokedAck({
        child_id: child, contact_device_id: contact, timestamp: ts, delivery_at: '1796600000000',
        child_public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'testlauf-x', y: 'testlauf-y' }, signature: 'testlauf',
      });
      if (g.loadCallGrants().length !== grantsBefore) throw new Error('eine gefälschte Antwort änderte die Freigaben');
      if (g.loadHeldContactRevokes([child]).length !== 0) throw new Error('eine gefälschte Antwort legte einen Widerruf an');
    });
  },
});

/**
 * 6008h (card 2.5.3b): a second guardian needs the existing one's consent —
 * on this device, a made-up child, guardian and new parent only; nothing is
 * stored, linked or sent. `strings`: the child's question and the guardian's
 * consent name child, guardian, new parent and the request's time; `consent`:
 * a made-up guardian's key signs a consent and it holds for exactly that
 * request; `refuse`: the same consent does not hold for another new parent,
 * another request, another guardian id, nor once the 24 hours are over;
 * `foreign`: a question addressed to another guardian is refused and lands on
 * no sheet.
 */
const familySecondGuardian = scenarioOf({
  id: 'family.second-guardian',
  timeoutMs: 15_000,
  async run(ctx) {
    const { childLinkConsentSignedData, childLinkConsentRequestSignedData } = await import('@/app/lib/child-link-pending');
    const { verifyChildLinkConsent, acceptIncomingConsentRequest, loadIncomingConsentRequests } = await import('@/app/lib/child-link-consent');
    const child = `tl-kind-${newNonce()}`;
    const newParent = `tl-neu-${newNonce()}`;
    const childTs = new Date().toISOString();
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const publicKeyJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y } as JsonWebKey;
    const guardian = await deriveDeviceIdFromJwk(publicKeyJwk);
    await ctx.step('strings', async () => {
      const ask = childLinkConsentRequestSignedData(child, guardian, newParent, childTs);
      if (ask !== `${child}child_link_consent_request${guardian}${newParent}${childTs}`) throw new Error(`die Frage des Kindes lautet ${ask}`);
      const yes = childLinkConsentSignedData(guardian, child, newParent, childTs, 'T');
      if (yes !== `${guardian}child_link_consent${child}${newParent}${childTs}T`) throw new Error(`die Zustimmung lautet ${yes}`);
    });
    const consent = await ctx.step('consent', async () => {
      const timestamp = new Date().toISOString();
      const signature = await signData({ keyType: 'jwk', privateKeyJwk }, childLinkConsentSignedData(guardian, child, newParent, childTs, timestamp));
      const c = { guardianId: guardian, publicKeyJwk, signature, timestamp };
      if (!(await verifyChildLinkConsent(child, newParent, childTs, c))) throw new Error('die Zustimmung gilt nicht für ihre eigene Bitte');
      return c;
    });
    await ctx.step('refuse', async () => {
      if (await verifyChildLinkConsent(child, `tl-andere-${newNonce()}`, childTs, consent)) throw new Error('die Zustimmung gilt für einen anderen neuen Verwalter');
      if (await verifyChildLinkConsent(child, newParent, new Date(Date.parse(childTs) - 1000).toISOString(), consent)) throw new Error('die Zustimmung gilt für eine andere Bitte');
      if (await verifyChildLinkConsent(child, newParent, childTs, { ...consent, guardianId: `tl-fremd-${newNonce()}` })) throw new Error('die Zustimmung gilt unter einer fremden Kennung');
      const old = new Date(Date.now() - 25 * 3600_000).toISOString();
      const signature = await signData({ keyType: 'jwk', privateKeyJwk }, childLinkConsentSignedData(guardian, child, newParent, old, old));
      if (await verifyChildLinkConsent(child, newParent, old, { ...consent, signature, timestamp: old })) throw new Error('eine Zustimmung nach 24 Stunden gilt noch');
    });
    await ctx.step('foreign', async () => {
      const before = loadIncomingConsentRequests().length;
      const me = loadIdentity()?.deviceId ?? `tl-ich-${newNonce()}`;
      const taken = await acceptIncomingConsentRequest(me, {
        type: 'child_link_consent_request', child_id: child, guardian_id: guardian, new_parent_id: newParent,
        child_timestamp: childTs, signature: 'testlauf', child_public_key_jwk: publicKeyJwk,
      });
      if (taken) throw new Error('eine Frage an einen anderen Verwalter wurde angenommen');
      if (loadIncomingConsentRequests().length !== before) throw new Error('eine fremde Frage steht auf dem Blatt');
    });
  },
});

/**
 * 6008h (card 6.137): a member continues under another of its own identities —
 * on this device's core, a made-up house kept in memory only; nothing is
 * stored or sent. `statement`: the signed statement names house, old id, new
 * id and time, and a statement without both signed halves does not hold;
 * `rekey`: the entry keeps role, roles, points and joinedAt under the new id
 * and the new name, the old id's role grant goes, the old id is tombstoned,
 * rooms and channels name the new id, and an id that is no member gives no
 * house; `founder`: a founder may continue as an id not in the house, not as a
 * member, and nobody but the founder may start it.
 */
const houseMemberContinue = scenarioOf({
  id: 'house.member-continue',
  timeoutMs: 15_000,
  async run(ctx) {
    const cont = await import('@/app/lib/space-member-continue');
    const spaceId = `testlauf-haus-weiter-${newNonce()}`;
    const T0 = '2026-12-01T00:00:00.000Z';
    const house = {
      id: spaceId, name: 'Testlauf', founderId: 'tl-gruender', createdAt: T0, removedMembers: [],
      members: [
        { deviceId: 'tl-gruender', displayName: 'Gründer', role: 'founder', roles: ['founder'], joinedAt: T0, updatedAt: T0 },
        { deviceId: 'tl-alt', displayName: 'Anna', role: 'admin', roles: ['admin', 'Kassenwart'], joinedAt: T0, updatedAt: T0, points: 42, roleGrant: { testlauf: true } },
      ],
      channels: [{ id: 'tl-kanal', name: 'Allgemein', isGlobal: true, excludedMemberIds: ['tl-alt'] }],
      rooms: [{ id: 'tl-raum', spaceId, name: 'Garten', creatorId: 'tl-alt', moderatorId: 'tl-alt', memberIds: ['tl-gruender', 'tl-alt'], createdAt: T0 }],
    } as unknown as Parameters<typeof cont.continueMemberInSpace>[0];
    await ctx.step('statement', async () => {
      const line = cont.spaceContinueCanonical(spaceId, 'tl-alt', 'tl-neu', 123);
      if (line !== `space-member-continue|${spaceId}|tl-alt|tl-neu|123`) throw new Error(`die Aussage lautet ${line}`);
      const bare = { type: 'space-member-continue', spaceId, oldId: 'tl-alt', newId: 'tl-neu', at: Date.now(), old: {}, new: {} };
      if (await cont.verifyContinueStatement(bare as unknown as Parameters<typeof cont.verifyContinueStatement>[0])) throw new Error('eine Aussage ohne unterschriebene Hälften gilt');
    });
    await ctx.step('rekey', async () => {
      const next = cont.continueMemberInSpace(house, 'tl-alt', 'tl-neu', { at: T0, displayName: 'Anna P' });
      if (!next) throw new Error('das Mitglied ließ sich nicht fortsetzen');
      const row = next.members.find((m) => m.deviceId === 'tl-neu') as unknown as Record<string, unknown> | undefined;
      if (!row) throw new Error('die neue Kennung steht nicht in der Liste');
      if (row.role !== 'admin' || JSON.stringify(row.roles) !== '["admin","Kassenwart"]' || row.points !== 42 || row.joinedAt !== T0) throw new Error('Rolle, Rollen, Punkte oder Beitrittsdatum gingen verloren');
      if (row.displayName !== 'Anna P') throw new Error('der neue Name steht nicht da');
      if ('roleGrant' in row) throw new Error('der Rollen-Nachweis der alten Kennung blieb');
      if (next.members.some((m) => m.deviceId === 'tl-alt')) throw new Error('die alte Kennung steht noch in der Liste');
      if (!(next.removedMembers ?? []).some((t) => t.deviceId === 'tl-alt')) throw new Error('die alte Kennung hat keinen Grabstein');
      const room = (next.rooms ?? [])[0] as unknown as { creatorId: string; moderatorId: string; memberIds: string[] } | undefined;
      if (!room || room.creatorId !== 'tl-neu' || room.moderatorId !== 'tl-neu' || !room.memberIds.includes('tl-neu') || room.memberIds.includes('tl-alt')) throw new Error('der Raum nennt noch die alte Kennung');
      const channel = (next.channels ?? [])[0] as unknown as { excludedMemberIds?: string[] } | undefined;
      if (JSON.stringify(channel?.excludedMemberIds) !== '["tl-neu"]') throw new Error('der Kanal nennt noch die alte Kennung');
      if (cont.continueMemberInSpace(house, 'tl-niemand', 'tl-neu', { at: T0 }) !== null) throw new Error('eine fremde Kennung ließ sich fortsetzen');
    });
    await ctx.step('founder', async () => {
      if (cont.founderContinueStart(house, 'tl-gruender', 'tl-neu') !== 'go') throw new Error('der Gründer kann nicht unter einer neuen Kennung weitermachen');
      if (cont.founderContinueStart(house, 'tl-gruender', 'tl-alt') !== 'not-possible') throw new Error('der Gründer kann als ein Mitglied weitermachen');
      if (cont.founderContinueStart(house, 'tl-alt', 'tl-neu') !== 'not-possible') throw new Error('ein Mitglied kann die Gründer-Fortsetzung starten');
    });
  },
});

/**
 * 4882f (card 6.12): Buchungs-Slots on this device's core — a made-up
 * Vorlage in a Haus that does not exist (nothing is distributed, nothing
 * leaves the device), removed again at the end. The date reads like the
 * form, a booking can be cancelled and frees its slot, the moderator's view
 * names who booked while another member sees it anonymous, a Gegenvorschlag
 * taken by booking its slot is „angenommen", and a new member or a changed
 * role is due for the view.
 */
const houseBooking = scenarioOf({
  id: 'house.booking',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('date', async () => {
      const de = formatIsoDateIn('2026-11-20', 'de');
      if (de !== '20.11.2026') throw new Error(`das Datum steht als ${de}`);
    });
    const tmpl = addBookingTemplate({
      spaceId: 'testlauf-haus-buchung', title: 'Testlauf', createdBy: 'tl-gruender', date: '2026-11-20',
      startTime: '17:00', endTime: '18:00', slotDuration: 30, slotFlex: 'flexible', breakBetween: 0, maxBookingsPerMember: 1,
    });
    try {
      const [a, b] = tmpl.slots;
      if (!a || !b) throw new Error('die Vorlage hat keine zwei Slots');
      await ctx.step('book', async () => {
        const booked = applyBookSlot(tmpl.id, a.id, 'tl-lena');
        // 5341c: no_template = the Vorlage's write was refused (a full store, 5348).
        if (!booked.ok && booked.reason === 'no_template') throw storeNotSaved('die Buchungs-Vorlage', 'aregoland_booking_templates');
        if (!booked.ok) throw new Error(`Buchen schlug fehl (${booked.reason ?? 'ohne Grund'})`);
        const full = getBookingTemplate(tmpl.id);
        if (full?.slots.find((x) => x.id === a.id)?.bookedBy !== 'tl-lena') throw new Error('der Moderator sieht nicht, wer gebucht hat');
        const other = filterTemplateForMember(full!, 'tl-tom').slots.find((x) => x.id === a.id);
        if (other?.status !== 'booked' || other.bookedBy) throw new Error('ein anderes Mitglied sieht, wer gebucht hat');
      });
      await ctx.step('cancel', async () => {
        if (applyCancelSlot(tmpl.id, a.id, 'tl-tom').ok) throw new Error('eine fremde Buchung ließ sich absagen');
        if (!applyCancelSlot(tmpl.id, a.id, 'tl-lena').ok) throw new Error('die eigene Buchung ließ sich nicht absagen');
        if (getBookingTemplate(tmpl.id)?.slots.find((x) => x.id === a.id)?.status !== 'free') throw new Error('der Slot ist nach der Absage nicht frei');
      });
      await ctx.step('counter', async () => {
        const req = { id: 'testlauf-anfrage', templateId: tmpl.id, requestedBy: 'tl-lena', status: 'pending' as const, createdAt: new Date().toISOString() };
        upsertRequest(req);
        setBookingRequest(req.id, 'counter', b.id);
        if (!applyBookSlot(tmpl.id, b.id, 'tl-lena').ok) throw new Error('der Gegenvorschlag ließ sich nicht buchen');
        if (!settleCounterRequest(tmpl.id, b.id, 'tl-lena')) throw new Error('die Anfrage wurde nicht angenommen');
        const now = getRequestsByTemplate(tmpl.id).find((r) => r.id === req.id)?.status;
        if (now !== 'accepted') throw new Error(`die Anfrage steht auf ${now}`);
        // 4913e: sagt sie die Buchung ab, ist die Anfrage abgesagt — nicht mehr „Angenommen".
        if (!applyCancelSlot(tmpl.id, b.id, 'tl-lena').ok) throw new Error('die Buchung aus der Anfrage ließ sich nicht absagen');
        if (!cancelRequestOfSlot(tmpl.id, b.id, 'tl-lena')) throw new Error('die Absage fand ihre Anfrage nicht');
        const gone = getRequestsByTemplate(tmpl.id).find((r) => r.id === req.id)?.status;
        if (gone !== 'cancelled') throw new Error(`nach der Absage steht die Anfrage auf ${gone}`);
      });
      await ctx.step('join', async () => {
        const before = new Map([['tl-gruender', 'founder|founder'], ['tl-lena', 'guest|guest']]);
        const after = new Map([['tl-gruender', 'founder|founder'], ['tl-lena', 'Spieler|Spieler'], ['tl-neu', 'guest|guest']]);
        const due = changedMembers(before, after, 'tl-gruender');
        if (JSON.stringify(due) !== JSON.stringify(['tl-lena', 'tl-neu'])) throw new Error(`falsch fällig: ${JSON.stringify(due)}`);
        if (changedMembers(undefined, after, 'tl-gruender').length !== 0) throw new Error('der erste Blick hat schon verteilt');
      });
    } finally {
      removeBookingTemplate(tmpl.id);
    }
  },
});

/**
 * 3645c (card 6.27): the MLS group of a large house on this device's engine —
 * the core's MLS module the app ships (openmls, 3901a). A founder's
 * group lets two devices in by Welcome; the founder removes one of them alone;
 * that commit carries an UpdatePath (read with the removed device's old-epoch
 * keys, which it holds); the removed device cannot read the founder's next
 * message, the remaining one can.
 *
 * In memory, on one device: no house is founded and nothing reaches the
 * server or the device's MLS store (mls-lifecycle.ts says why). Between
 * devices MLS runs only in a house above the threshold (default 1000
 * members), which no test house reaches; what a device adds here is that its
 * engine runs the group's crypto and the removal locks out.
 */
const MLS_ENGINE_WAIT_MS = 20_000;
const houseMlsRemove = scenarioOf({
  id: 'house.mls-remove',
  timeoutMs: 60_000,
  async run(ctx) {
    // 3811: nothing runs between steps — an iPhone whose web view stood
    // still timed out here with no step named. The engine load (a lazy chunk)
    // names itself after MLS_ENGINE_WAIT_MS. 3915: together with a plain
    // health GET, so a stalled HTTP line tells itself apart from the library.
    let e!: MlsEngine;
    const g = await ctx.step('group', async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void httpProbe(VIRTUAL_SERVER).then((probe) => reject(new Error(`die MLS-Bibliothek lud nicht (${MLS_ENGINE_WAIT_MS / 1000} s gewartet); ${probe}`)));
        }, MLS_ENGINE_WAIT_MS);
      });
      try {
        e = await Promise.race([mlsEngine(), late]);
      } finally {
        clearTimeout(timer);
      }
      return groupOfThree(e, `testlauf-mls-${newNonce()}`);
    });
    const removed = await ctx.step('remove', async () => {
      const r = await removeOne(e, g);
      if (!(await commitCarriesPath(e, g.leaves, r.commit, g.name))) {
        throw new Error('der Commit, der ein einzelnes Gerät entfernt, trägt keinen UpdatePath — das entfernte Gerät könnte die neue Epoche ableiten');
      }
      return r;
    });
    const text = `nach dem Entfernen ${newNonce()}`;
    const message = await ctx.step('lockedOut', async () => {
      const message = await send(e, g, removed.founder, text);
      if ((await readAfter(e, g, g.leaves, removed.commit, message)) !== null) throw new Error('das entfernte Gerät liest die nächste Nachricht');
      return message;
    });
    await ctx.step('stays', async () => {
      const read = await readAfter(e, g, g.stays, removed.commit, message);
      if (read !== text) throw new Error(`das bleibende Gerät liest die nächste Nachricht nicht (${read === null ? 'nichts' : 'anderer Text'})`);
    });
  },
});

/**
 * 5642c (card 6.23): the house sync's rules on this device's core — which
 * house state a device takes, what it keeps of a sender's version, what a
 * member, a stranger of a listed house and a stranger of an unlisted house
 * get, and how a removal travels through the roster merge.
 *
 * In memory, on one device: a made-up house id whose version entry is taken
 * out again at the end; nothing is sent, no house is founded. Between devices
 * the sync runs in `house.family` (join, roster); what a device adds here is
 * that its engine decides the version order and the cuts as the card says.
 */
const houseVersionSync = scenarioOf({
  id: 'house.version-sync',
  timeoutMs: 30_000,
  async run(ctx) {
    const spaceId = `testlauf-version-${newNonce()}`;
    const at = '2026-12-01T10:00:00.000Z';
    const meta = (version: number, role: string, by = 'AC-0000-0000-0001'): SpaceVersionMeta => ({ version, lastChangedBy: by, lastChangedRole: role, lastChangedAt: at });
    try {
      await ctx.step('order', async () => {
        SpaceVersionStore.set(spaceId, meta(5, 'member'));
        const said = (v: number, role: string) => SpaceVersionStore.shouldAccept(spaceId, meta(v, role));
        if (!said(6, 'member')) throw new Error('eine neuere Version eines Mitglieds wurde nicht genommen');
        if (said(4, 'founder')) throw new Error('eine ältere Version wurde genommen, weil der Gründer sie schickte');
        if (!said(5, 'founder')) throw new Error('bei gleicher Version ging der Gründer nicht vor dem Mitglied');
        if (said(5, 'guest')) throw new Error('bei gleicher Version ging ein Gast vor dem Mitglied');
        if (said(5, 'member')) throw new Error('dieselbe Version vom selben Rang wurde noch einmal genommen');
      });
      await ctx.step('bounded', async () => {
        if (sanitizeIncomingVersionMeta({ version: 'x' }) !== null) throw new Error('eine Version ohne Zahl wurde gelesen statt verworfen');
        const member = boundedVersionMeta(meta(5, 'member'), meta(500, 'member'), { deviceId: 'AC-0000-0000-0002', role: 'member', privileged: false });
        if (member.version !== 6) throw new Error(`ein Mitglied springt die Version auf ${member.version} statt um eins`);
        const founder = boundedVersionMeta(meta(5, 'member'), meta(500, 'founder'), { deviceId: 'AC-0000-0000-0003', role: 'founder', privileged: true });
        if (founder.version !== 5 + MAX_PRIVILEGED_VERSION_JUMP) throw new Error(`der Gründer springt die Version auf ${founder.version} statt höchstens um ${MAX_PRIVILEGED_VERSION_JUMP}`);
      });
      await ctx.step('cut', async () => {
        const full = {
          name: 'Testhaus', description: 'nur im Speicher', visibility: 'public',
          members: [{ deviceId: 'AC-0000-0000-000A', displayName: 'Anna', role: 'member' }],
          customRoles: [{ name: 'Lehrer' }], roleDelegations: [{ role: 'Lehrer' }],
          versionMeta: meta(5, 'founder', 'AC-0000-0000-000F'),
        } as unknown as SpaceSyncPayload;
        const roster = [{ deviceId: 'AC-0000-0000-000A' }] as unknown as Space['members'];
        if (syncPayloadForRecipient(full, { members: roster, visibility: 'private' }, 'AC-0000-0000-000A') !== full) throw new Error('ein Mitglied bekommt nicht den ganzen Hausstand');
        if (syncPayloadForRecipient(full, { members: roster, visibility: 'private' }, 'AC-0000-0000-000Z') !== null) throw new Error('ein Fremder bekommt etwas von einem nicht gelisteten Haus');
        const guest = syncPayloadForRecipient(full, { members: roster, visibility: 'public' }, 'AC-0000-0000-000Z') as Record<string, unknown> | null;
        if (!guest || guest.name !== 'Testhaus') throw new Error('ein Fremder bekommt vom gelisteten Haus nicht einmal das Schaufenster');
        if ('visibility' in guest || 'roleDelegations' in guest) throw new Error('ein Fremder bekommt Felder außerhalb der Gästeliste');
        if (Array.isArray(guest.customRoles) && guest.customRoles.length) throw new Error('ein Fremder bekommt die eigenen Rollen des Hauses');
        if ((guest.versionMeta as SpaceVersionMeta | undefined)?.lastChangedBy) throw new Error('ein Fremder erfährt, wer das Haus zuletzt geändert hat');
      });
      await ctx.step('removal', async () => {
        const founder = { deviceId: 'AC-0000-0000-000F', role: 'founder', roles: ['founder'], joinedAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z' } as unknown as SpaceMember;
        const ben = { deviceId: 'AC-0000-0000-000B', role: 'member', roles: ['member'], joinedAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z' } as unknown as SpaceMember;
        const local = { members: [founder, ben], removedMembers: [] };
        const after = (removedAt: string | null) => mergeSpaceRoster(local, { members: [founder], removedMembers: removedAt ? [{ deviceId: ben.deviceId, removedAt }] : [] }, founder.deviceId, founder.deviceId)
          .members.some((m) => m.deviceId === ben.deviceId);
        if (after('2026-12-01T09:30:00.000Z')) throw new Error('eine Entfernung nach dem Beitritt nimmt das Mitglied nicht heraus');
        if (!after('2026-12-01T08:30:00.000Z')) throw new Error('eine Entfernung von vor dem Beitritt nimmt das Mitglied heraus');
        if (!after(null)) throw new Error('ein Sync, der das Mitglied nur nicht nennt, nimmt es heraus');
      });
    } finally {
      // The made-up house leaves no version behind.
      try {
        const raw = readLocal(SPACE_VERSIONS_KEY);
        const map = raw ? JSON.parse(raw) as Record<string, unknown> : null;
        if (map && spaceId in map) { delete map[spaceId]; writeLocal(SPACE_VERSIONS_KEY, JSON.stringify(map)); }
      } catch { /* nothing kept that matters */ }
    }
  },
});

/**
 * 5922c (card 6.50): a deleted chat reaches a member that was away. On this
 * device's core and in this app: a held chat that a sender with the list
 * right names as deleted goes, the same name from a sender without that right
 * does nothing; and a device that comes back asks the house state again — an
 * ask that did not go out does not hold the open gate, a return asks past it,
 * a flapping line not twice while the taken ask still waits for its answer,
 * an unanswered ask lets the next one out (5976), an answered one holds the
 * return gap.
 *
 * In memory, on one device: made-up house ids and chats, the ask is a stand-in
 * that only counts (nothing goes out). Between devices the deletion runs in
 * checklist point 6:P10.
 */
const houseListDelete = scenarioOf({
  id: 'house.list-delete',
  timeoutMs: 30_000,
  async run(ctx) {
    await ctx.step('named', async () => {
      const held = [{ id: 'ch-test-weg', name: 'Prüf-Kanal' }, { id: 'ch-test-bleibt', name: 'Allgemein' }];
      const none = { channelIds: [] as string[], roomIds: [] as string[] };
      const byRight = deletedBySender(none, ['ch-test-weg'], true, true, held, []);
      if (!byRight.channelIds.includes('ch-test-weg')) throw new Error('ein vom Gründer gelöschter Chat bleibt beim Mitglied stehen');
      if (byRight.channelIds.includes('ch-test-bleibt')) throw new Error('ein nicht genannter Chat wurde mitgelöscht');
      const noRight = deletedBySender(none, ['ch-test-weg'], false, false, held, []);
      if (noRight.channelIds.length) throw new Error('ein Mitglied ohne das Recht „Chats verwalten“ hat einen Chat gelöscht');
    });
    await ctx.step('return', async () => {
      const house = `testlauf-zurueck-${newNonce()}`;
      const founder = 'AC-0000-0000-000F';
      let asked = 0;
      const lost = async () => { asked += 1; return false; };
      const taken = async () => { asked += 1; return true; };
      const t = Date.now();
      if (!askHouseStateOnOpen(house, founder, t, lost)) throw new Error('das Öffnen fragt nicht nach dem Hausstand');
      await new Promise((r) => setTimeout(r, 0));
      if (!askHouseStateOnOpen(house, founder, t + 1_000, taken)) throw new Error('eine Frage, die offline nicht hinausging, sperrt die nächste fünf Minuten');
      await new Promise((r) => setTimeout(r, 0));
      if (askHouseStateOnOpen(house, founder, t + 2_000, taken)) throw new Error('eine angenommene Frage hält die Sperre beim Öffnen nicht');
      if (!askHouseStateOnReturn(house, founder, t + 2_000, taken)) throw new Error('wieder online fragt das offene Haus nicht sofort nach');
      await new Promise((r) => setTimeout(r, 0));
      if (askHouseStateOnReturn(house, founder, t + 2_000 + RETURN_ANSWER_WAIT_MS - 1, taken)) throw new Error('eine flackernde Leitung fragt noch einmal, während die angenommene Frage auf ihre Antwort wartet');
      // 5976: a taken ask whose answer never came frees the gap after the answer wait.
      const again = t + 2_000 + RETURN_ANSWER_WAIT_MS;
      if (!askHouseStateOnReturn(house, founder, again, taken)) throw new Error('eine angenommene Frage ohne Antwort sperrt die nächste Rückkehr-Frage');
      await new Promise((r) => setTimeout(r, 0));
      noteHouseStateArrived(house, again + 1);
      if (askHouseStateOnReturn(house, founder, again + RETURN_ANSWER_WAIT_MS + 1, taken)) throw new Error('eine beantwortete Frage hält die Rückkehr-Pause nicht');
      if (RETURN_ANSWER_WAIT_MS + 1 >= RETURN_ASK_GAP_MS) throw new Error('die Antwort-Wartezeit ist nicht kürzer als die Rückkehr-Pause');
      if (asked !== 4) throw new Error(`es wurde ${asked}-mal gefragt statt viermal`);
    });
  },
});

/**
 * 5686e (card 6.65): the soft block on this device's core — which block holds
 * for a house and a scope, that nobody blocks himself, that the moderator's
 * device keeps the blocks it set from reports (and only the running ones),
 * and what a packet under the report mark may carry past a posting block.
 *
 * In memory, on one device: made-up blocks of a made-up house; the
 * moderator's kept map is put back as it was at the end; nothing is sent.
 * Between devices the block runs in the checklist points (P1, P36, P65, P77);
 * what a device adds here is that its engine reads a block as the card says.
 */
const houseSoftBlock = scenarioOf({
  id: 'house.soft-block',
  timeoutMs: 30_000,
  async run(ctx) {
    const house = `testlauf-sperre-${newNonce()}`;
    const now = Date.now();
    const iso = (ms: number) => new Date(now + ms).toISOString();
    const block = (over: Partial<SoftBlock> = {}): SoftBlock => ({
      id: `sb-test-${newNonce()}`, device_id: 'AC-0000-0000-000C', scope: 'space-post', scope_target: house,
      reason: '', reason_sealed: null, set_by: 'AC-0000-0000-000F', set_at: iso(-60_000), expires_at: iso(86_400_000),
      status: 'active', ...over,
    });
    await ctx.step('active', async () => {
      if (!findActiveBlock([block()], 'space-post', house, now)) throw new Error('ein laufender Block zum Posten wird nicht gefunden');
      if (findActiveBlock([block()], 'space-call', house, now)) throw new Error('ein Block zum Posten sperrt auch Anrufe');
      if (findActiveBlock([block()], 'space-post', `${house}-anderes`, now)) throw new Error('ein Block gilt auch in einem anderen Haus');
      if (findActiveBlock([block({ expires_at: iso(-1000) })], 'space-post', house, now)) throw new Error('ein abgelaufener Block sperrt noch');
      if (findActiveBlock([block({ status: 'revoked' })], 'space-post', house, now)) throw new Error('ein widerrufener Block sperrt noch');
    });
    await ctx.step('self', async () => {
      if (!isSelfBlockTarget('AC-0000-0000-000F', 'AC-0000-0000-000F')) throw new Error('jemand kann sich selbst sperren');
      if (isSelfBlockTarget('AC-0000-0000-000C', 'AC-0000-0000-000F')) throw new Error('ein Block auf jemand anderen gilt als Selbst-Sperre');
      if (!isSelfBlockTarget('AC-0000-0000-000C', 'AC-0000-0000-000F', 'AC-0000-0000-000C')) throw new Error('ein Gesperrter darf seinen eigenen Block anfassen');
    });
    await ctx.step('kept', async () => {
      const before = loadBlocksSetFromReports(now);
      const live = `report-test-${newNonce()}`;
      const old = `report-test-${newNonce()}`;
      try {
        saveBlocksSetFromReports({ ...before, [live]: block(), [old]: block({ expires_at: iso(-60_000) }) }, now);
        const kept = loadBlocksSetFromReports(now);
        if (!kept[live]) throw new Error('der Moderator vergisst einen laufenden Block aus einer Meldung');
        if (kept[old]) throw new Error('der Moderator behält einen abgelaufenen Block');
      } finally {
        saveBlocksSetFromReports(before, now);
      }
    });
    await ctx.step('mark', async () => {
      const report = { kind: 'space-report', space_id: house, reports: [], versionMeta: { version: -1, lastChangedBy: '', lastChangedRole: 'guest', lastChangedAt: '' } };
      if (!reportMarkCarries(report)) throw new Error('eine Meldung kommt unter dem Meldungs-Zeichen nicht durch');
      if (reportMarkCarries({ name: 'Testhaus', members: [] })) throw new Error('ein ganzer Hausstand kommt unter dem Meldungs-Zeichen am Block vorbei');
    });
  },
});

/**
 * 5726c (card 6.63): the reporting system on this device's core — a report
 * belongs to the holders of its target role, nobody else. A reporter who
 * holds that role himself keeps his own report (P1 opens it in his
 * „Meldungen“), one without it drops his copy at the next merge; the founder
 * is no holder of a custom role. The sync hands each recipient only the
 * reports for his roles, and the report message of its own keeps its mark.
 * A made-up house in memory — nothing stored or sent.
 */
const houseReports = scenarioOf({
  id: 'house.reports',
  timeoutMs: 30_000,
  async run(ctx) {
    const house = `testlauf-meldung-${newNonce()}`;
    const F = 'AC-0000-0000-000F';
    const H = 'AC-0000-0000-000H';
    const C = 'AC-0000-0000-000C';
    const members = [
      { deviceId: F, role: 'founder' },
      { deviceId: H, role: 'member', roles: ['Helfer'] },
      { deviceId: C, role: 'member' },
    ] as SpaceMember[];
    const rep = (target: string, by: string): SpaceReport => ({
      id: `rep-test-${newNonce()}`, spaceId: house, type: 'member', targetId: C, targetRoleId: target,
      reporterId: by, reporterAnonymous: false, createdAt: new Date().toISOString(),
    });
    await ctx.step('role', async () => {
      if (mergeIncomingReports([rep('Helfer', H)], [], H, members).reports.length !== 1) throw new Error('wer die Ziel-Rolle selbst hat, verliert seine eigene Meldung');
      if (mergeIncomingReports([rep('Helfer', C)], [], C, members).reports.length !== 0) throw new Error('wer die Ziel-Rolle nicht hat, behält seine eigene Meldung');
      if (mergeIncomingReports([], [rep('Helfer', C)], F, members).reports.length !== 0) throw new Error('der Gründer bekommt eine Meldung an eine eigene Rolle, die er nicht hat');
      const toFounder = mergeIncomingReports([], [rep('founder', C)], F, members);
      if (toFounder.reports.length !== 1 || toFounder.added.length !== 1) throw new Error('eine Meldung an den Gründer kommt bei ihm nicht an');
    });
    await ctx.step('recipient', async () => {
      const helper = rep('Helfer', C);
      const founder = rep('founder', C);
      const sees = (id: string) => filterReportsForRecipient([helper, founder], id, members).map(r => r.id).join(',');
      if (sees(H) !== helper.id) throw new Error(`der Helfer bekommt ${JSON.stringify(sees(H))} statt nur der Meldung an „Helfer“`);
      if (sees(F) !== founder.id) throw new Error(`der Gründer bekommt ${JSON.stringify(sees(F))} statt nur der Meldung an ihn`);
      if (sees(C) !== '' || sees('AC-0000-0000-000X') !== '') throw new Error('ein Mitglied ohne Rolle oder ein Fremder bekommt eine Meldung');
    });
    await ctx.step('message', async () => {
      const msg = spaceReportMessage(house, rep('Helfer', H));
      if (!isSpaceReportMessage(msg)) throw new Error('die eigene Meldungs-Nachricht wird nicht als Meldung erkannt');
      if (msg.space_id !== house || msg.reports.length !== 1 || msg.versionMeta.version !== -1) throw new Error(`die Meldungs-Nachricht trägt nicht ihr Haus, ihre Meldung und die Version -1: ${JSON.stringify(msg).slice(0, 200)}`);
      if (isSpaceReportMessage({ name: 'Testhaus', members: [] })) throw new Error('ein ganzer Hausstand gilt als Meldungs-Nachricht');
    });
  },
});

/**
 * 5921c (cards 6.79, 6.51, 6.71): the role matrix on this device's core — the
 * block-and-ban right of a holder who is Admin AND „Helfer“ follows the role's
 * switch (the admin role only with the founder's own switch, a delegate's
 * grant never), a matrix that comes in without a valid founder signature never
 * replaces the held one, and a sender whose matrix is older than the held one
 * is shown the newer one (the push-back of 5921: the matrix travels only in
 * the house sync, which a member whose counter stands ahead never asks for).
 * A made-up house in memory — nothing stored or sent.
 */
const houseRoleMatrix = scenarioOf({
  id: 'house.role-matrix',
  timeoutMs: 30_000,
  async run(ctx) {
    const house = `testlauf-rollen-${newNonce()}`;
    const F = 'AC-0000-0000-000F';
    const B = 'AC-0000-0000-000B';
    const D = 'AC-0000-0000-000D';
    const helfer = (on: boolean): CustomRole[] => [{ id: 'role-h', name: 'Helfer', color: 'blue', permissions: {
      inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false,
      reactNews: false, viewSettings: false, visibleSettingsSections: [], manageSchedule: false,
      reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, moderateCalls: false,
      manageRoles: false, moderateBlocks: on, moderateWishes: false } } as CustomRole];
    const adminHelfer = { deviceId: B, role: 'admin', roles: ['admin', 'Helfer'] } as SpaceMember;
    const helferOnly = { deviceId: D, role: 'Helfer', roles: ['Helfer'] } as unknown as SpaceMember;
    await ctx.step('holder', async () => {
      if (!memberCanModerateBlocks(adminHelfer, helfer(true), false)) throw new Error('Admin + „Helfer“ darf mit eingeschaltetem Recht nicht sperren');
      if (memberCanModerateBlocks(adminHelfer, helfer(false), false)) throw new Error('Admin + „Helfer“ sperrt noch, obwohl das Recht der Rolle aus ist');
      if (!memberCanModerateBlocks(adminHelfer, helfer(false), true)) throw new Error('der Admin-Schalter des Gründers gibt dem Admin das Recht nicht');
      if (memberCanModerateBlocks(helferOnly, helfer(false), true)) throw new Error('der Admin-Schalter gibt einem Nicht-Admin das Recht');
      if (memberCanModerateBlocks({ ...adminHelfer, roleGrant: { issuer_id: 'AC-0000-0000-000X' } } as unknown as SpaceMember, helfer(true), true)) throw new Error('eine Rolle aus der Hand eines Bevollmächtigten gibt das Sperr-Recht');
      const acl = (on: boolean) => computeModerateAcl([{ deviceId: F, role: 'founder' } as SpaceMember, adminHelfer, helferOnly], helfer(on), false).reader_ids.slice().sort().join(',');
      if (acl(true) !== [B, D, F].sort().join(',')) throw new Error(`die Liste der Sperr-Berechtigten ist mit Recht ${acl(true)}`);
      if (acl(false) !== F) throw new Error(`die Liste der Sperr-Berechtigten ist ohne Recht ${acl(false)} statt nur des Gründers`);
    });
    await ctx.step('unsigned', async () => {
      const now = Date.now();
      const forged = { v: 1, space_id: house, matrix: canonicalRoleMatrix(helfer(false)), updated_at: now, founder_id: F };
      const base = { spaceId: house, founderId: F, knownDelegations: [], now, localCustomRoles: helfer(true), localGrant: undefined, incomingGrant: undefined };
      const bare = await resolveIncomingRoleMatrix({ ...base, incomingCustomRoles: helfer(false) });
      if (bare.via !== 'local' || bare.customRoles.length !== 1 || (bare.customRoles[0] as CustomRole).permissions.moderateBlocks !== true) throw new Error('eine Rollen-Matrix ohne Nachweis ersetzt die gehaltene');
      const fake = await resolveIncomingRoleMatrix({ ...base, incomingCustomRoles: helfer(false), incomingGrant: forged as never });
      if (fake.via !== 'local' || (fake.customRoles[0] as CustomRole).permissions.moderateBlocks !== true) throw new Error('eine Rollen-Matrix mit falschem Nachweis ersetzt die gehaltene');
    });
    await ctx.step('behind', async () => {
      const kept = (at: number) => ({ via: 'local' as const, roleMatrix: { updated_at: at, founder_id: F } });
      if (!roleMatrixSenderBehind(kept(2_000), { updated_at: 1_000 }, F)) throw new Error('ein Absender mit älterer Matrix bekommt die neuere nicht');
      if (!roleMatrixSenderBehind(kept(2_000), undefined, F)) throw new Error('ein Absender ohne Matrix bekommt die gehaltene nicht');
      if (roleMatrixSenderBehind(kept(2_000), { updated_at: 2_000 }, F)) throw new Error('bei gleicher Matrix wird zurückgeschickt (Pingpong)');
      if (roleMatrixSenderBehind(kept(2_000), { updated_at: 3_000 }, F)) throw new Error('eine neuere, abgelehnte Matrix löst ein Zurückschicken aus');
      if (roleMatrixSenderBehind({ via: 'incoming', roleMatrix: { updated_at: 3_000, founder_id: F } }, { updated_at: 3_000 }, F)) throw new Error('eine angenommene Matrix löst ein Zurückschicken aus');
      if (roleMatrixSenderBehind(kept(2_000), { updated_at: 1_000 }, 'AC-0000-0000-000E')) throw new Error('die Matrix eines anderen Gründers wird zurückgeschickt');
    });
  },
});

/**
 * 3278k (card 6.25): the house call on the device's own engine, against the
 * real server. This device founds a test house, joins its call the way the
 * house screen does (`SpaceCallManager`, the line proof as call auth, its own
 * microphone), and the server seats it: the joined frame names it, the call
 * starts as mesh (a test house has no node, so no SFU), and the house's call
 * info counts one. Then it hangs up — the seat is free again — and closes the
 * house.
 *
 * Alone in the call: no second device joins, so no media flows and no key is
 * handed on (that is the 1:1 call scenarios' and the rig's part). What it
 * measures is what only a device can: the house call's join through this
 * device's WebView — microphone, socket, proof — and its clean hang-up.
 *
 * Runs on the founding device of the house scenarios (elternteil, level 18)
 * once an hour, like `house.family` (each run anchors a house). While the
 * microphone belongs to a partner's 1:1 call, it waits; during its own call
 * the partner half answers announcements „busy" (`setOwnCall`).
 */
const HOUSE_CALL_WAIT_MS = 300_000;

/**
 * 3888: the call's key hooks, as the house screen hands them
 * (`buildCallE2EE`, SpacesScreen.tsx) — since 3887 a house call does not
 * start without them (`no_e2ee`). A fresh own key per call; the test house
 * has no guests, so keys go to members through the house only.
 */
function houseCallE2EE(spaceId: string, myDeviceId: string): SpaceCallE2EE {
  const channelId = houseCallChannelId(spaceId);
  freshOwnSenderKey(channelId);
  const bytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return {
    loadOwnKey: async () => {
      const own = loadOwnSenderKey(channelId);
      return own ? bytes(own.keyBase64) : null;
    },
    loadPeerKey: async (peerId) => {
      const rec = loadReceivedSenderKey(peerId, channelId);
      return rec ? bytes(rec.keyBase64) : null;
    },
    distribute: async (peerIds) => {
      if (peerIds.length) await distributeOwnSenderKey({ myDeviceId, spaceId, channelId, memberIds: peerIds });
    },
    rotateAndDistribute: async (remainingIds) => {
      await rotateAndDistributeOwnSenderKey({ myDeviceId, spaceId, channelId, memberIds: remainingIds });
    },
    subscribeKeyChanges: (handler) => subscribeSenderKeysChanged((changed) => handler(changed)),
  };
}

async function houseCallInfo(spaceId: string): Promise<number | null> {
  const token = getSessionToken();
  if (!token) return null;
  try {
    const res = await fetch(apiUrl(`/space-call/${encodeURIComponent(spaceId)}/info`), { headers: { 'x-session-token': token } });
    if (!res.ok) return null;
    const j = await res.json();
    return typeof j?.participantCount === 'number' ? j.participantCount : null;
  } catch {
    return null;
  }
}

const houseCall = scenarioOf({
  id: 'house.call',
  timeoutMs: 480_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const { identity, calls } = getTestBridge();
    let space: Space | null = null;
    let mgr: SpaceCallManager | null = null;
    try {
      // A run cut off before (time up, app restarted) left its house open.
      for (const old of loadSpaces().filter((s) => s.founderId === identity.deviceId && isTestHouseName(s.name) && !isSpaceDead(s.id))) {
        await closeTestHouseTidy(identity, old).catch(() => {});
      }
      const founded = await ctx.step('found', async () => {
        const fsk = await serverFsk(identity);
        if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Haus gründet ein Gerät der Stufe 18`);
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const tmpl = getTemplate('community');
        const sp = await newHouseRecord({
          founderId: identity.deviceId, name: testHouseName(newNonce()), description: '', template: 'community',
          color: tmpl.gradient, tags: [],
          features: { ...tmpl.defaultFeatures, publicVisibility: false },
        });
        if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
        space = sp;
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return sp;
      });
      await ctx.step('free', async () => {
        const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
        while (servingPartnerCall() || calls.inCall() || pageHidden()) {
          if (Date.now() >= giveUp || ctx.signal.aborted) {
            throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        setOwnCall('calling', null);
      });
      const errors: string[] = [];
      let joinedFrame = false;
      mgr = new SpaceCallManager({
        onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
        onError: (e) => { errors.push(e.code); },
        onModeratorsChange: () => { joinedFrame = true; },
        onKicked: () => { errors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
      });
      const m = mgr;
      await ctx.step('join', async () => {
        // 3687: a join that hangs names how far it got (microphone, line,
        // proof, seat) — the house call's steps from call-diagnostics.ts.
        const since = Date.now();
        const trail = (failed: string) => {
          const steps = callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet';
          return `${failed} — ${trailTail(steps, ERROR_MAX - failed.length - 3)}`;
        };
        void m.join(founded.id, identity.deviceId, 'audio', houseCallE2EE(founded.id, identity.deviceId),
          (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
        const up = await pollFor(async () => m.getState() === 'active' || errors.length > 0 || m.getState() === 'idle', 30_000, ctx.signal);
        if (errors.length) throw new Error(trail(`der Server ließ dieses Gerät nicht in den Haus-Anruf (${errors.join(', ')})`));
        if (!up || m.getState() !== 'active') throw new Error(trail(`der Haus-Anruf kam nicht zustande (Zustand ${m.getState()}, 30 s gewartet)`));
        if (!m.getLocalStream()?.getAudioTracks().length) throw new Error('im Anruf steht kein Mikrofon');
      });
      await ctx.step('seated', async () => {
        if (!joinedFrame) throw new Error('die Antwort des Servers nannte keine Moderatoren');
        if (m.getMode() !== 'mesh') throw new Error(`ein Haus ohne Knoten telefoniert über „${m.getMode()}" statt direkt`);
        const ok = await pollFor(async () => (await houseCallInfo(founded.id)) === 1, 10_000, ctx.signal);
        if (!ok) throw new Error(`der Server zählt im Anruf ${await houseCallInfo(founded.id) ?? 'keine Angabe'} statt 1`);
      });
      // 4893: the own camera on and off in the running house voice call — the
      // call goes on, the microphone stays, the camera is free again after.
      // 4911/4912: the camera asked as in calls.camera-switch — a list Firefox
      // does not give without focus, a camera another role's run still holds.
      const camera = await hasCamera();
      if (!camera) {
        ctx.skip('camera-on', 'no camera on this device');
        ctx.skip('camera-off', 'no camera on this device');
      } else {
        await ctx.step('camera-on', async () => {
          const giveUp = Date.now() + CAMERA_BUSY_WAIT_MS;
          let on = await m.setCamera(true);
          while (!on && m.getState() === 'active' && Date.now() < giveUp && !ctx.signal.aborted) {
            await new Promise((r) => setTimeout(r, 3000));
            on = await m.setCamera(true);
          }
          if (!on) throw new Error(`die Kamera ging im Haus-Anruf nicht an (${await cameraRefusal()}, ${Math.round(CAMERA_BUSY_WAIT_MS / 1000)} s gewartet)`);
          if (!m.getLocalStream()?.getVideoTracks().some((t) => t.readyState === 'live')) throw new Error('nach „Kamera an“ steht keine Kamera im Anruf');
          if (m.getState() !== 'active') throw new Error(`der Haus-Anruf endete beim Einschalten (${m.getState()})`);
        });
        await ctx.step('camera-off', async () => {
          if (!await m.setCamera(false)) throw new Error('die Kamera ging im Haus-Anruf nicht aus');
          if (m.getLocalStream()?.getVideoTracks().length) throw new Error('die Kamera blieb an');
          if (!m.getLocalStream()?.getAudioTracks().some((t) => t.readyState === 'live')) throw new Error('mit der Kamera ging das Mikrofon');
          if (m.getState() !== 'active') throw new Error(`der Haus-Anruf endete beim Ausschalten (${m.getState()})`);
        });
      }
      await ctx.step('leave', async () => {
        await m.leave();
        if (m.getState() !== 'idle') throw new Error(`nach dem Auflegen steht der Anruf auf „${m.getState()}"`);
        if (m.getLocalStream()) throw new Error('nach dem Auflegen hält der Anruf das Mikrofon noch');
        const free = await pollFor(async () => (await houseCallInfo(founded.id)) === 0, 15_000, ctx.signal);
        if (!free) throw new Error(`nach dem Auflegen zählt der Server ${await houseCallInfo(founded.id) ?? 'keine Angabe'} im Anruf`);
      });
      await ctx.step('close', async () => {
        const r = await closeTestHouseTidy(identity, founded);
        if (r !== 'closed') throw new Error(`das Haus ließ sich nicht schließen (${r})`);
        space = null;
      });
    } finally {
      if (mgr && mgr.getState() !== 'idle') await mgr.leave().catch(() => {});
      mgr?.destroy();
      setOwnCall(null);
      const open: Space | null = space;
      if (open) await closeTestHouseTidy(identity, open).catch(() => {});
    }
  },
});

/**
 * 3964 (card 2 P152, card 6.25 P71): the house call a person checks by hand —
 * elternteil (guardian, founder, call moderator) and its linked child below
 * 12, the server child `skript-kind` (scripts/devices/server-child.mjs, CEO
 * 3824ag d), in one running call of a test house with one question standing —
 * set up on the tester's order and HELD until the tester ends it, so P152
 * itself is the guardian's switch and its screenshots.
 *
 * Never in the round (`onOrder`, order.ts). The child's page must be online
 * — `server-child.mjs hold` runs its partner halves —, then the tester starts
 * it on elternteil and ends it:
 *   kz-host action app dev-testauftrag elternteil house.call-questions
 *   kz-host action app dev-testauftrag elternteil house.call-questions ende
 * It also ends after {@link HELD_MAX_MS} or when the run is paused here. The
 * child is linked first by `family.child-setup`.
 *
 * Steps: skript-kind is a contact and linked here as this account's child
 * below 12 — named when not, never linked from here · a test house · the
 * child gets its code and knocks; its request goes straight to its own
 * guardian as founder (3329au), this device takes it in, the house stands on
 * the child · this device joins the call on its own engine (as `house.call`)
 * · the child joins it on its house screen (house-partner.ts), where
 * `server-child.mjs shot` pictures it · this device asks „Prüf-Frage 1" and
 * reads it back · hold · the child leaves the house, this device hangs up
 * and closes it.
 *
 * Measured against the round (3964): while it holds, the microphone is the
 * house call's here. This device answers partners' call announcements busy
 * (`setOwnCall`) and runs nothing else (its loop is this scenario), so a role
 * whose call scenario picks elternteil waits „besetzt" and goes red after its
 * wait — kept short by ending it after P152. The child holds too
 * (`holdForHouseCall`); a script role's page runs no call scenario and is no
 * other role's partner, so its hold keeps nobody else waiting.
 */
const HELD_MAX_MS = 60 * 60_000;
const ORDER_POLL_MS = 15_000;
/** The child may wait 10 min for its own scenario to end before it joins (house-partner.ts). */
const CHILD_CALL_WAIT_MS = 12 * 60_000;
const CALL_QUESTION_TEXT = 'Prüf-Frage 1';

/**
 * 3964t: the child's request into its own guardian's house. Since 3329az the
 * founder's app takes such a request in by itself the moment it arrives
 * (`approveOwnChildrenJoinRequests`) — the scenario met no pending request
 * any more, waited out its 150 s and went red while the child already stood in
 * the house (its receipt came within a second, twice). So: done when the child
 * stands in this founder's member list — taken in by the app or by this step,
 * which approves a request still pending, as the founder's tap would.
 */
async function admitOwnChild(identity: UserIdentity, spaceId: string, childId: string, waitMs: number, signal: AbortSignal, why: () => string | null): Promise<void> {
  const inRoster = () => !!loadSpaces().find((s) => s.id === spaceId)?.members.some((m) => m.deviceId === childId);
  const done = await pollFor(async () => {
    if (inRoster() || why()) return true;
    const rows = await fetchJoinRequests(identity.deviceId, getSigningKey(identity), identity.publicKeyJwk, getOpeningKey(identity) ?? undefined);
    const row = rows?.find((r) => r.user_id === childId && r.space_id === spaceId && r.status === 'pending');
    if (row) await approveJoinRequestFromStore(identity, row);
    return inRoster();
  }, waitMs, signal);
  const said = why();
  if (said !== null && !inRoster()) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
  if (!done || !inRoster()) {
    throw new Error(`${SCRIPT_CHILD_ROLE} steht nach ${Math.round(waitMs / 1000)} s nicht in der Mitgliederliste des Gründers — weder selbst aufgenommen noch als offene Anfrage da (\`server-child.mjs hold\` zeigt die Schritte des Kindes)`);
  }
}

const houseCallQuestions = scenarioOf({
  id: 'house.call-questions',
  onOrder: true,
  timeoutMs: HELD_MAX_MS + CHILD_CALL_WAIT_MS + 10 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const startedOn = await fetchOrder();
    const { identity, calls } = getTestBridge();
    let space: Space | null = null;
    let mgr: SpaceCallManager | null = null;
    let childIn: { deviceId: string; spaceId: string } | null = null;
    try {
      for (const old of loadSpaces().filter((s) => s.founderId === identity.deviceId && isTestHouseName(s.name) && !isSpaceDead(s.id))) {
        await closeTestHouseTidy(identity, old).catch(() => {});
      }
      const child = await ctx.step('linked', async () => {
        const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
        if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
        if (!isContact(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist auf diesem Gerät kein Kontakt — erst \`server-child.mjs setup\`, dann family.child-setup`);
        if (!isMyChild(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist nicht als Kind dieses Kontos verknüpft — erst family.child-setup`);
        if (isLinkedChildSelfDetermined(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} steht hier auf Stufe 12 oder höher — die Verwalter-Schalter wirken erst darunter; das Konto neu einrichten`);
        return p;
      });
      const founded = await ctx.step('found', async () => {
        const fsk = await serverFsk(identity);
        if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Haus gründet ein Gerät der Stufe 18`);
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const tmpl = getTemplate('community');
        const sp = await newHouseRecord({
          founderId: identity.deviceId, name: testHouseName(newNonce()), description: '', template: 'community',
          color: tmpl.gradient, tags: [],
          features: { ...tmpl.defaultFeatures, publicVisibility: false },
        });
        if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
        space = sp;
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return sp;
      });
      const nonce = await ctx.step('invite', async () => {
        const r = await issueHouseInvite(identity, founded, 'guest', new Date(Date.now() + 2 * 60 * 60_000).toISOString());
        if (!r.ok) throw new Error(`kein Einladungscode (${r.error})`);
        const n = newNonce();
        await sendText(child.deviceId, houseInviteText(n, r.code));
        await admitOwnChild(identity, founded.id, child.deviceId, 150_000, ctx.signal, () => partnerSaid(child.deviceId, n));
        // 3964w: the house lists as the house screen publishes them on every
        // roster change (space-acl.ts) — without the screen the server held only
        // the list the approval laid, naming the child alone.
        const withChild = loadSpaces().find((s) => s.id === founded.id);
        if (!withChild || !(await publishFounderAcls(withChild, identity))) throw new Error('die Mitglieder-Liste des Hauses ließ sich nicht veröffentlichen');
        childIn = { deviceId: child.deviceId, spaceId: founded.id };
        return n;
      });
      await ctx.step('childIn', async () => {
        try {
          await waitFor(() => hasReceipt(child.deviceId, nonce) || partnerSaid(child.deviceId, nonce) !== null, CHAT_EVENTS, 120_000, ctx.signal, `das Haus kam bei ${SCRIPT_CHILD_ROLE} nicht an`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`das Haus kam bei ${SCRIPT_CHILD_ROLE} nicht an oder es steht dort nicht in der Mitgliederliste (120 s gewartet — läuft \`server-child.mjs hold\`?)`);
        }
        const said = partnerSaid(child.deviceId, nonce);
        if (!hasReceipt(child.deviceId, nonce)) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
      });
      const questions: { view: CallQuestionsView } = { view: EMPTY_CALL_QUESTIONS };
      const errors: string[] = [];
      mgr = new SpaceCallManager({
        onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
        onError: (e) => { errors.push(e.code); },
        onModeratorsChange: () => {},
        onQuestionsChange: (v) => { questions.view = v; },
        onKicked: () => { errors.push('kicked'); }, onMutedByModerator: () => {}, onScreenShareChange: () => {},
      });
      const m = mgr;
      await ctx.step('call', async () => {
        const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
        while (servingPartnerCall() || calls.inCall() || pageHidden()) {
          if (Date.now() >= giveUp || ctx.signal.aborted) {
            throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        setOwnCall('calling', null);
        const since = Date.now();
        void m.join(founded.id, identity.deviceId, 'audio', houseCallE2EE(founded.id, identity.deviceId),
          (ws: WebSocket) => getLineProof(ws, identity, 'auth').catch(() => null) as Promise<Record<string, unknown> | null>);
        const up = await pollFor(async () => m.getState() === 'active' || errors.length > 0 || m.getState() === 'idle', 30_000, ctx.signal);
        if (errors.length || !up || m.getState() !== 'active') {
          const failed = errors.length ? `der Server ließ dieses Gerät nicht in den Haus-Anruf (${errors.join(', ')})` : `der Haus-Anruf kam nicht zustande (Zustand ${m.getState()}, 30 s gewartet)`;
          throw new Error(`${failed} — ${trailTail(callDiagnosticsTrail(since) || 'keine Anruf-Schritte aufgezeichnet', ERROR_MAX - failed.length - 3)}`);
        }
      });
      await ctx.step('childCall', async () => {
        const n = newNonce();
        await sendText(child.deviceId, testText('house.call-join', n));
        try {
          await waitFor(() => hasReceipt(child.deviceId, n) || partnerSaid(child.deviceId, n) !== null, CHAT_EVENTS, CHILD_CALL_WAIT_MS, ctx.signal, `${SCRIPT_CHILD_ROLE} kam nicht in den Anruf`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`${SCRIPT_CHILD_ROLE} hat den Haus-Anruf nicht bestätigt (${Math.round(CHILD_CALL_WAIT_MS / 60_000)} min gewartet)`);
        }
        const said = partnerSaid(child.deviceId, n);
        if (said !== null) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
        const two = await pollFor(async () => (await houseCallInfo(founded.id)) === 2, 20_000, ctx.signal);
        if (!two) throw new Error(`der Server zählt im Anruf ${await houseCallInfo(founded.id) ?? 'keine Angabe'} statt 2`);
      });
      await ctx.step('question', async () => {
        const q = m.getQuestions();
        if (!q) throw new Error('der Anruf hat keine Fragen');
        if (!(await q.ask(CALL_QUESTION_TEXT, false))) throw new Error(`die Frage ging nicht hinaus (${questions.view.refused ?? 'kein Grund'})`);
        const standing = await pollFor(async () => questions.view.questions.some((x) => x.mine && x.text === CALL_QUESTION_TEXT && x.status === 'open'), 20_000, ctx.signal);
        if (!standing) throw new Error(`„${CALL_QUESTION_TEXT}" steht nicht lesbar und offen im Anruf (${questions.view.questions.length} Fragen da)`);
      });
      await ctx.step('held', async () => {
        const until = Date.now() + HELD_MAX_MS;
        while (Date.now() < until && !ctx.signal.aborted) {
          if (m.getState() === 'idle') throw new Error(`der gehaltene Haus-Anruf brach ab${errors.length ? ` (${errors.join(', ')})` : ''}`);
          // 3964aa (P152): a question of someone else that arrived here gets this
          // device's vote — the child's „Prüf-Frage K" then carries 1, which is
          // both the number P152 looks at and the proof it reached elternteil.
          for (const q of questions.view.questions) {
            if (!q.mine && q.text !== null && q.status === 'open' && !q.voted) m.getQuestions()?.vote(q.id, true);
          }
          if (startedOn && !orderStands(await fetchOrder(), startedOn)) return;
          await new Promise((r) => setTimeout(r, ORDER_POLL_MS));
        }
      });
      await ctx.step('leave', async () => {
        const n = newNonce();
        await sendText(child.deviceId, testText('house.leave', n));
        const gone = () => !loadSpaces().find((s) => s.id === founded.id)?.members.some((x) => x.deviceId === child.deviceId);
        try {
          await waitFor(() => (hasReceipt(child.deviceId, n) && gone()) || partnerSaid(child.deviceId, n) !== null,
            [...CHAT_EVENTS, SPACES_CHANGED_EVENT], 120_000, ctx.signal, 'kein Austritt');
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(hasReceipt(child.deviceId, n)
            ? `${SCRIPT_CHILD_ROLE} hat das Haus verlassen, beim Gründer steht es noch in der Mitgliederliste (120 s gewartet)`
            : `${SCRIPT_CHILD_ROLE} hat das Verlassen nicht bestätigt (120 s gewartet)`);
        }
        const said = partnerSaid(child.deviceId, n);
        if (said !== null) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
        childIn = null;
        await m.leave();
        if (m.getState() !== 'idle') throw new Error(`nach dem Auflegen steht der Anruf auf „${m.getState()}"`);
      });
      await ctx.step('close', async () => {
        const r = await closeTestHouseTidy(identity, founded);
        if (r !== 'closed') throw new Error(`das Haus ließ sich nicht schließen (${r})`);
        space = null;
      });
    } finally {
      const stillIn = childIn as { deviceId: string } | null;
      if (stillIn) void sendText(stillIn.deviceId, testText('house.leave', newNonce())).catch(() => {});
      if (mgr && mgr.getState() !== 'idle') await mgr.leave().catch(() => {});
      mgr?.destroy();
      setOwnCall(null);
      const open: Space | null = space;
      if (open) await closeTestHouseTidy(identity, open).catch(() => {});
    }
  },
});

/**
 * 4014az (card 4 4.38, the sealed child→guardian bridge): one report of the
 * server child `skript-kind` reaches this guardian device and comes back
 * acknowledged — the whole way a child's report goes: the child's queue
 * (`sendGuardianRelay`), sealed for every known guardian device, the server's
 * `guardian_relay` → `child_guardian_relay`, opened and filed here
 * (`handleGuardianRelay`), the signed receipt back to the child, booked in its
 * queue. The child's half (guardian-relay-partner.ts) sends a withdrawal of a
 * group wish no wish ever had: a real kind of the bridge that leaves nothing
 * on either screen.
 *
 * Never in the round (`onOrder`) — the child's page must be online
 * (`server-child.mjs hold`), then the tester starts it on elternteil:
 *   kz-host action app dev-testauftrag elternteil family.guardian-relay
 * The child is linked first by `family.child-setup`.
 *
 * Steps: `linked` — skript-kind is a contact and this account's child below
 * 12 (from 12 nothing goes to a guardian, 3023) · `relay` — the child's receipt
 * comes back only after a guardian device acknowledged its report; its trail
 * names what stopped it (not queued, no receipt in 2 min).
 */
const familyGuardianRelay = scenarioOf({
  id: 'family.guardian-relay',
  onOrder: true,
  timeoutMs: GUARDIAN_RELAY_ACK_WAIT_MS + 3 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const child = await ctx.step('linked', async () => {
      const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
      if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
      if (!isContact(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist auf diesem Gerät kein Kontakt — erst family.child-setup`);
      if (!isMyChild(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} ist nicht als Kind dieses Kontos verknüpft — erst family.child-setup`);
      if (isLinkedChildSelfDetermined(p.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} steht hier auf Stufe 12 oder höher — ab 12 geht nichts an den Verwalter; das Konto neu einrichten`);
      return p;
    });
    await ctx.step('relay', async () => {
      const nonce = newNonce();
      await sendText(child.deviceId, testText(GUARDIAN_RELAY_SCENARIO, nonce));
      const waitMs = GUARDIAN_RELAY_ACK_WAIT_MS + 60_000;
      try {
        await waitFor(() => hasReceipt(child.deviceId, nonce) || partnerSaid(child.deviceId, nonce) !== null, CHAT_EVENTS, waitMs, ctx.signal, `${SCRIPT_CHILD_ROLE} hat nicht geantwortet`);
      } catch {
        throw new Error(`${SCRIPT_CHILD_ROLE} hat nicht geantwortet (${Math.round(waitMs / 1000)} s gewartet — läuft \`server-child.mjs hold\`?)`);
      }
      const said = partnerSaid(child.deviceId, nonce);
      if (!hasReceipt(child.deviceId, nonce)) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
    });
  },
});

/**
 * 3964i (card 2 2.5.3a, 2.5.14; P152's child): the server child `skript-kind`
 * (scripts/devices/server-child.mjs) becomes elternteil's child below 12 —
 * the way a guardian and a child do it, with no hand on either device.
 *
 * Never in the round (`onOrder`) — the tester starts it on elternteil while
 * `server-child.mjs hold` keeps the child's page online:
 *   kz-host action app dev-testauftrag elternteil family.child-setup
 *
 * Steps: `partner` — the role skript-kind is held (5735: no contact needed —
 * a fresh child stands at 0 and may ask nobody, 441i; the guardian's code and
 * the link make the contact) · `ticket` — „Kind hinzufügen": a one-time part
 * (`issueChildLinkTicket`) in this device's stamped code
 * (`createChildLinkPayload`); none while the child's request already waits ·
 * `request` — the signed request arrives through this device's receive gate
 * (`loadIncomingChildLinkRequests`). A child that is a contact gets the code
 * as `[Testlauf-Kind]`, whose partner half asks to be linked as its
 * „Verknüpfen" does (child-link-partner.ts); no answer in time names the code.
 * 5735: a child that is no contact (every fresh one, at 0) cannot get a text —
 * the run ends at once naming the code for `server-child.mjs link <code>` (the
 * child's „Kein QR? Code eingeben", as a person types it), and the next run
 * finds the request waiting · `confirm` — the guardian's own yes (`confirmChildLinkRequest`,
 * 2.5.3a), the server's list then names the child · `level` — a child at 0
 * gets 6, the guardian's level choice (`sendGuardianSettingToChildDevices`
 * 'fsk', as FamilyTab's `pushFskLevel`); one at 12 or above is named — from 12
 * no guardian sets a level any more (`child_self_verified`), its account has
 * to be set up anew · `linked` — `isMyChild` and not
 * `isLinkedChildSelfDetermined`, and (5735) the child a contact here — the
 * family cards both sides hand over at the link (`handFamilyCardAtLink`),
 * which house.call-questions needs. A child linked below 12 already passes
 * every step: nothing is issued, sent or set again.
 */
const CHILD_CONTACT_WAIT_MS = 2 * 60_000;
const CHILD_SETUP_WAIT_MS = 5 * 60_000;
const CHILD_SETUP_LEVEL = 6;

/** The guardian's own view of its children (signed /whoami, as FamilyTab loads it); the cache follows it. */
async function linkedChildRows(identity: UserIdentity): Promise<Array<{ child_id: string; group_id?: string | null; fsk_stufe?: number }>> {
  const r = await fetch(await buildWhoamiUrl(identity));
  if (!r.ok) throw new Error(`der Server gab die eigenen Kinder nicht heraus (${r.status})`);
  const rows = ((await r.json()) as { linked_children?: unknown }).linked_children;
  if (!Array.isArray(rows)) return [];
  saveLinkedChildrenFromServer(rows);
  return rows as Array<{ child_id: string; group_id?: string | null; fsk_stufe?: number }>;
}

/**
 * 4150c (card 2 2.10 „Core module", 2.5.20): a guardian's setting to every
 * device of the child runs in the core's start module (part
 * `guardianDelivery`) — the refusals that end a delivery for good against the
 * ones that heal, the one time of a sending (a broken one becomes now), the
 * server request and the held package each device gets with its signature,
 * time and head, and a device nobody marked does not wait. The core is only
 * asked: nothing is sealed or sent, no mark is written.
 */
const guardianDelivery = scenarioOf({
  id: 'family.guardian-delivery',
  timeoutMs: 15_000,
  async run(ctx) {
    if (!appCoreStarted()) throw new Error('the start module of the core is not running');
    const ask = <T,>(question: Record<string, unknown>): T => queryCard<T>(CoreCard.Account, { guardianDelivery: question });
    await ctx.step('refusals', async () => {
      for (const code of ['child_not_found', 'not_guardian', 'invalid_signature', 'guardian_not_confirmed']) {
        if (ask<boolean>({ q: 'finalRefusal', code }) !== true) throw new Error(`${code} does not end the delivery`);
      }
      for (const code of ['slow_down', 'server_error', '']) {
        if (ask<boolean>({ q: 'finalRefusal', code }) !== false) throw new Error(`${JSON.stringify(code)} ends the delivery though it heals`);
      }
    });
    await ctx.step('stamp', async () => {
      const at = '2026-11-02T08:00:00.000Z';
      if (ask<string>({ q: 'stamp', at }) !== at) throw new Error('the set time of the guardian was not kept');
      const before = Date.now();
      const now = Date.parse(ask<string>({ q: 'stamp', at: 'gestern' }));
      if (Number.isNaN(now) || Math.abs(now - before) > 60_000) throw new Error('a broken time did not become now');
    });
    await ctx.step('forms', async () => {
      const devices = ['testlauf-kind-a', 'testlauf-kind-b'];
      const f = ask<{ body: string; frame: string }>({
        q: 'forms', guardianId: 'testlauf-verwalter', childId: devices[1], kategorie: 'fsk', aktion: 'update',
        payloadEncrypted: 'testlauf-verschlossen', signature: 'testlauf-unterschrift', timestamp: '2026-11-02T08:00:00.000Z',
        extra: { fsk_level: 6 }, format: 1, headSignature: 'testlauf-kopf', devices,
      });
      const body = JSON.parse(f.body) as Record<string, unknown>;
      const frame = JSON.parse(f.frame) as Record<string, unknown>;
      if (body.child_id !== devices[1] || body.fsk_level !== 6 || body.signature !== 'testlauf-unterschrift') throw new Error(`the server request reads ${f.body}`);
      if (frame.type !== 'child_settings_update' || frame.fsk_level !== 6 || frame.head_signature !== 'testlauf-kopf'
        || JSON.stringify(frame.head_devices) !== JSON.stringify(devices)) throw new Error(`the held package reads ${f.frame}`);
    });
    await ctx.step('waiting', async () => {
      const waiting = devicesAwaitingResend(['testlauf-kind-ungemerkt']);
      if (waiting.has('testlauf-kind-ungemerkt')) throw new Error('a device nobody marked waits for a re-delivery');
    });
  },
});

/**
 * 4175i (card 4 4.81, card 11 11.5, card 0 0.1.88): an appointment invitation
 * to a child under 12 that is not from its guardian waits for his yes. What the
 * guardian's yes is bound to (the digest over the shown facts — any change asks
 * again), a past appointment that asks nothing, a withdrawal over a line that
 * is not the organizer's that clears nothing, and the card's „when" line. Only
 * asked: nothing is held, nothing goes to a guardian.
 */
const childCalendarInvite = scenarioOf({
  id: 'family.child-calendar-invite',
  timeoutMs: 15_000,
  async run(ctx) {
    // The end of the „when" line is card 5's span rule in the cards module;
    // asked before it stands, the line falls back to the start alone (4263).
    await whenCards();
    const facts = {
      eventId: 'testlauf-termin', title: 'Schwimmen', date: '2026-11-07', startTime: '10:00', duration: '1h',
      address: 'Hallenbad', organizerDeviceId: 'testlauf-einlader',
    };
    await ctx.step('digest', async () => {
      const d = calendarInviteDigest(facts);
      if (!/^[0-9a-f]{64}$/.test(d) || calendarInviteDigest({ ...facts }) !== d) throw new Error('the same invitation gives another digest');
      for (const change of [{ title: 'Schwimmen (neu)' }, { startTime: '11:00' }, { address: '' }, { organizerDeviceId: 'testlauf-anderer' }]) {
        if (calendarInviteDigest({ ...facts, ...change }) === d) throw new Error(`${JSON.stringify(change)} leaves the digest — an old yes would cover it`);
      }
    });
    await ctx.step('past', async () => {
      const past = { ...facts, eventId: 'testlauf-vorbei', date: '2020-01-01' };
      if (holdCalendarInviteForGuardian({ facts: past, organizerName: 'Testlauf', record: {} })) throw new Error('a past appointment was held for the guardian');
      if (heldCalendarInvite('testlauf-vorbei')) throw new Error('a past appointment waits for the guardian');
    });
    await ctx.step('withdraw', async () => {
      if (withdrawHeldCalendarInvite('testlauf-nicht-da', 'testlauf-fremd')) throw new Error('a withdrawal cleared an invitation nobody holds');
    });
    await ctx.step('when', async () => {
      const line = calendarInviteWhen({ date: '2026-11-07', startTime: '10:00', duration: '1h' }, 'Ganztägig');
      if (!line.includes('10') || !line.includes('11') || !line.includes('·')) throw new Error(`the card reads ${line}`);
      const allDay = calendarInviteWhen({ date: '2026-11-07', duration: 'allday' }, 'Ganztägig');
      if (!allDay.endsWith('· Ganztägig')) throw new Error(`an all-day appointment reads ${allDay}`);
    });
  },
});

const familyChildSetup = scenarioOf({
  id: 'family.child-setup',
  onOrder: true,
  timeoutMs: CHILD_SETUP_WAIT_MS + 5 * 60_000,
  async run(ctx) {
    if (ctx.role !== VIRTUAL_HOST_ROLE) return;
    const { identity } = getTestBridge();
    const child = await ctx.step('partner', async () => {
      const p = (await partners()).find((x) => x.role === SCRIPT_CHILD_ROLE);
      if (!p) throw new Error(`die Rolle ${SCRIPT_CHILD_ROLE} ist nicht vergeben — erst \`node scripts/devices/server-child.mjs setup\``);
      return p;
    });
    const groupOf = (rows: Awaited<ReturnType<typeof linkedChildRows>>) => {
      const row = rows.find((r) => r.child_id === child.deviceId);
      return row ? rows.filter((r) => (r.group_id ?? r.child_id) === (row.group_id ?? row.child_id)) : [];
    };
    const linkedBefore = groupOf(await linkedChildRows(identity)).length > 0;
    let nonce = '';
    let code = '';
    const waiting = () => loadIncomingChildLinkRequests().find((r) => r.childId === child.deviceId) ?? null;
    await ctx.step('ticket', async () => {
      if (linkedBefore || waiting()) return;
      const issued = issueChildLinkTicket();
      if (!issued.stored) throw new Error('der Einmal-Teil ließ sich nicht ablegen — der Code wäre tot (Speicher voll?)');
      code = createChildLinkPayload(identity, issued.ticket);
      nonce = newNonce();
    });
    const req = await ctx.step('request', async () => {
      if (linkedBefore) return null;
      if (waiting()) return waiting();
      if (!isContact(child.deviceId)) {
        throw new Error(`${SCRIPT_CHILD_ROLE} ist kein Kontakt (ein neues Kind-Konto steht auf Stufe 0 und fragt niemanden) — den Code beim Kind eingeben: \`server-child.mjs link ${code}\`, dann family.child-setup neu (unter \`hold\`)`);
      }
      await sendText(child.deviceId, childLinkText(nonce, code));
      const came = await pollFor(async () => !!waiting() || partnerSaid(child.deviceId, nonce) !== null, CHILD_SETUP_WAIT_MS, ctx.signal);
      const said = partnerSaid(child.deviceId, nonce);
      if (said !== null && !waiting()) throw new Error(`${SCRIPT_CHILD_ROLE}: ${said}`);
      if (!came) throw new Error(`keine Verknüpfungs-Bitte von ${SCRIPT_CHILD_ROLE} (${Math.round(CHILD_SETUP_WAIT_MS / 60_000)} min gewartet — läuft \`server-child.mjs hold\`?). Von Hand: \`server-child.mjs link ${code}\`, dann neu starten`);
      return waiting();
    });
    await ctx.step('confirm', async () => {
      if (!req) return;
      const r = await confirmChildLinkRequest(identity, req);
      if (!r.ok) throw new Error(`der Server nahm die Bestätigung nicht an (${r.status} ${r.errorCode})`);
      const listed = await pollFor(async () => groupOf(await linkedChildRows(identity)).length > 0, 30_000, ctx.signal);
      if (!listed) throw new Error(`nach der Bestätigung nennt der Server ${SCRIPT_CHILD_ROLE} nicht unter den eigenen Kindern`);
    });
    await ctx.step('level', async () => {
      const group = groupOf(await linkedChildRows(identity));
      if (!group.length) throw new Error(`${SCRIPT_CHILD_ROLE} steht nicht unter den eigenen Kindern`);
      const level = Math.max(...group.map((r) => r.fsk_stufe ?? 0));
      if (level >= 12) throw new Error(`${SCRIPT_CHILD_ROLE} steht auf Stufe ${level} — ab 12 setzt kein Verwalter die Stufe mehr; das Konto neu einrichten (freigeben, \`server-child.mjs setup\`)`);
      if (level > 0) return;
      const ts = new Date().toISOString();
      writeGuardianSettingsMirror(child.deviceId, { fsk: { level: CHILD_SETUP_LEVEL, ts } }, ts);
      const sent = await sendGuardianSettingToChildDevices(identity, group.map((r) => r.child_id), 'fsk', 'update',
        JSON.stringify({ level: CHILD_SETUP_LEVEL, ts }), { fsk_level: CHILD_SETUP_LEVEL }, ts);
      if (sent.refusalCode) throw new Error(`der Server nahm die Stufe nicht an (${sent.refusalCode})`);
      const set = await pollFor(async () => groupOf(await linkedChildRows(identity)).some((r) => r.fsk_stufe === CHILD_SETUP_LEVEL), 30_000, ctx.signal);
      if (!set) throw new Error(`der Server führt ${SCRIPT_CHILD_ROLE} nach 30 s nicht auf Stufe ${CHILD_SETUP_LEVEL}`);
    });
    await ctx.step('linked', async () => {
      await linkedChildRows(identity);
      if (!isMyChild(child.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} gilt auf diesem Gerät nicht als eigenes Kind`);
      if (isLinkedChildSelfDetermined(child.deviceId)) throw new Error(`${SCRIPT_CHILD_ROLE} gilt auf diesem Gerät als ab 12`);
      // 5735: the family cards of the link make the contact — the child's comes while its page is online.
      const known = await pollFor(async () => isContact(child.deviceId), CHILD_CONTACT_WAIT_MS, ctx.signal);
      if (!known) throw new Error(`${SCRIPT_CHILD_ROLE} ist verknüpft, aber nach ${CHILD_CONTACT_WAIT_MS / 60_000} min kein Kontakt hier — läuft \`server-child.mjs hold\`?`);
    });
  },
});


const houseFamily = scenarioOf({
  id: 'house.family',
  timeoutMs: 600_000,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    const { identity } = getTestBridge();
    const founder = founderSigner(identity);
    let space: Space | null = null;
    try {
      // A run cut off before (time up, app restarted) left its house open.
      for (const old of loadSpaces().filter((s) => s.founderId === identity.deviceId && isTestHouseName(s.name) && !isSpaceDead(s.id))) {
        await closeTestHouse(identity, old, w);
      }
      const founded = await ctx.step('found', async () => {
        const fsk = await serverFsk(identity);
        if (fsk < 18) throw new Error(`dieses Gerät steht auf Stufe ${fsk} — das Haus gründet ein Gerät der Stufe 18`);
        const auth = tryOwnerAuth(identity);
        if (!auth) throw new Error('dieses Gerät kann nicht unterschreiben');
        const tmpl = getTemplate('community');
        const sp = await newHouseRecord({
          founderId: identity.deviceId, name: testHouseName(newNonce()), description: '', template: 'community',
          color: tmpl.gradient, tags: [],
          // Never in the public directory: a test house is found by its code only.
          features: { ...tmpl.defaultFeatures, publicVisibility: false },
        });
        if (!saveSpaces([...loadSpaces(), sp])) throw houseNotSaved();
        space = sp;
        const anchored = await initSpaceSubscription(sp.id, identity.deviceId, auth, sp.name, { anchoredBefore: false });
        if (!anchored.ok) throw new Error(`der Server nahm den Gründer-Anker nicht an (${anchored.reason}${anchored.status ? ` ${anchored.status}` : ''})`);
        return sp;
      });
      const h: CodedHouse = await ctx.step('invite', async () => {
        const r = await issueHouseInvite(identity, founded, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
        if (!r.ok) throw new Error(`kein Einladungscode (${r.error})`);
        if (r.qrOnly) throw new Error('ein Haus der Stufe 18 bekam den Vor-Ort-QR statt des Kurzcodes');
        return { spaceId: founded.id, founderId: identity.deviceId, code: r.code };
      });
      await ctx.step('parent', () => checkParentKnocks(VIRTUAL_SERVER, w, h));
      await ctx.step('stranger', () => checkStrangerAnswers(VIRTUAL_SERVER, w, h, founder));
      await ctx.step('parentIn', async () => {
        await approveWhenAsked(identity, h.spaceId, w.guardian.id, 30_000, ctx.signal, 'dem Elternteil');
        await checkAdmitted(VIRTUAL_SERVER, w, w.guardian, h.spaceId, 'Elternteil');
      });
      await ctx.step('childAlone', () => checkChildAlone(VIRTUAL_SERVER, w, h, founder));
      await ctx.step('consent', () => checkGuardianConsents(VIRTUAL_SERVER, w, h, founder));
      await ctx.step('childIn', async () => {
        await approveWhenAsked(identity, h.spaceId, w.child.id, 30_000, ctx.signal, 'dem Kind');
        await checkAdmitted(VIRTUAL_SERVER, w, w.child, h.spaceId, 'Kind');
      });
      const adult = await ctx.step('adult', async () => {
        const list = await partners();
        const p = HOUSE_ADULT_ROLES.map((role) => list.find((x) => x.role === role && isContact(x.deviceId))).find(Boolean);
        if (!p) throw new Error(`kein erwachsenes Partner-Gerät (${HOUSE_ADULT_ROLES.join(', ')}) ist Kontakt`);
        const nonce = newNonce();
        await sendText(p.deviceId, houseInviteText(nonce, h.code));
        await approveWhenAsked(identity, h.spaceId, p.deviceId, 150_000, ctx.signal, p.role, () => partnerSaid(p.deviceId, nonce));
        return { ...p, nonce };
      });
      await ctx.step('adultIn', async () => {
        try {
          await waitFor(() => hasReceipt(adult.deviceId, adult.nonce) || partnerSaid(adult.deviceId, adult.nonce) !== null,
            CHAT_EVENTS, 120_000, ctx.signal, `das Haus kam bei ${adult.role} nicht an`);
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          throw new Error(`das Haus kam bei ${adult.role} nicht an oder es steht dort nicht in der Mitgliederliste (120 s gewartet)`);
        }
        const said = partnerSaid(adult.deviceId, adult.nonce);
        if (!hasReceipt(adult.deviceId, adult.nonce)) throw new Error(`${adult.role}: ${said}`);
        const ids = loadSpaces().find((s) => s.id === h.spaceId)?.members.map((m) => m.deviceId) ?? [];
        const missing = [[identity.deviceId, 'Gründer'], [w.guardian.id, 'Elternteil'], [w.child.id, 'Kind'], [adult.deviceId, adult.role]]
          .filter(([id]) => !ids.includes(id)).map(([, name]) => name);
        if (missing.length) throw new Error(`in der Mitgliederliste des Gründers fehlt: ${missing.join(', ')}`);
      });
      await ctx.step('leave', async () => {
        const nonce = newNonce();
        // 5063: the leave's lines on both sides go into a red (house-partner.ts holdLeaveProbe).
        const since = Date.now() - 1;
        holdLeaveProbe();
        await sendText(adult.deviceId, testText('house.leave', nonce));
        const gone = () => !loadSpaces().find((s) => s.id === h.spaceId)?.members.some((m) => m.deviceId === adult.deviceId);
        try {
          await waitFor(() => (hasReceipt(adult.deviceId, nonce) && gone()) || partnerSaid(adult.deviceId, nonce) !== null,
            [...CHAT_EVENTS, SPACES_CHANGED_EVENT], 120_000, ctx.signal, 'kein Austritt');
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          if (!hasReceipt(adult.deviceId, nonce)) throw new Error(`${adult.role} hat das Verlassen nicht bestätigt (120 s gewartet)`);
          throw new Error(`${adult.role} hat das Haus verlassen, beim Gründer steht es noch in der Mitgliederliste (120 s gewartet)`
            + `; Gründer: ${houseLeaveLines(since)}; ${adult.role}: ${await leaveTrailOf(adult.deviceId, ctx.signal)}`);
        }
        const said = partnerSaid(adult.deviceId, nonce);
        if (said !== null) throw new Error(`${adult.role}: ${said}`);
      });
      await ctx.step('close', async () => {
        const r = await closeTestHouse(identity, founded, w);
        if (r !== 'closed') throw new Error(`das Haus ließ sich nicht schließen (${r})`);
        space = null;
        if (!isSpaceDead(h.spaceId)) throw new Error('das Haus steht nach dem Schließen nicht als geschlossen da');
        await checkCodeDead(VIRTUAL_SERVER, w, h, 60_000);
      });
    } finally {
      const open: Space | null = space;
      if (open) await closeTestHouse(identity, open, w).catch(() => {});
      w.close();
    }
  },
});

/**
 * 3640m (card 2.3.11): the „Lizenzen" page's list. The device loads the
 * `licences.json` of its own bundle — in a shell from the embedded bundle,
 * never the server (`rewriteForBackend` leaves the path local) — and it is
 * whole: Aregoland's Apache-2.0 under this bundle's commit, the core's crates
 * (vodozemac among them), the web packages (react among them), and every
 * licence text a row names is in it.
 */
declare const __BUILD_COMMIT__: string;

/**
 * 3671: a page the server serves (dev's test devices) fetches `/licences.json`
 * from the server too. When dev was deployed between the page's load and this
 * fetch, the list is the new build's — whole, only newer than the page; the
 * round's reload for new code (new-code.ts) runs it again on that build.
 */
async function serverMovedOn(listCommit: string, bundleCommit: string): Promise<boolean> {
  try {
    const r = await fetch('/version', { cache: 'no-store' });
    if (!r.ok) return false;
    const known = ((await r.json()) as { knownCommits?: unknown }).knownCommits;
    if (!Array.isArray(known)) return false;
    // knownCommits runs newest first: the list's build came after the page's.
    const listAt = known.indexOf(listCommit);
    const pageAt = known.indexOf(bundleCommit);
    // 3970: a page the server no longer remembers (more builds deployed since
    // than it keeps — the Linux test app's page stood 5 h on one commit) is
    // older than every one of them; the server never serves an older list.
    if (pageAt < 0) return known.length > 0;
    return listAt >= 0 && pageAt > listAt;
  } catch {
    return false;
  }
}

/**
 * 3918: a load that hung (the iPhone's whole web view stood still for one ask
 * on 26.10, the same minutes the privacy page and the root reads hung, and was
 * green on the next loop) is asked once more; a second hang names itself
 * together with a plain health GET, so a red tells a list fault from a device
 * whose whole HTTP line stood still.
 */
async function loadLicencesTwice(): Promise<Awaited<ReturnType<typeof loadLicences>>> {
  const hung = (e: unknown) => e instanceof Error && e.message.includes('blieb ohne Antwort');
  try {
    return await loadLicences();
  } catch (e: unknown) {
    if (!hung(e)) throw e;
  }
  try {
    return await loadLicences();
  } catch (e: unknown) {
    if (!hung(e)) throw e;
    throw new Error(`${(e as Error).message}, zweimal; ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
}

const licencesList = scenarioOf({
  id: 'connection.licences',
  // 3918: two asks of LICENCES_WAIT_MS each and the stall probe.
  timeoutMs: 50_000,
  async run(ctx) {
    await ctx.step('local', async () => {
      const target = rewriteForBackend('/licences.json');
      if (target !== '/licences.json') throw new Error(`the list would come from ${target}, not from this bundle`);
    });
    const list = await ctx.step('list', async () => loadLicencesTwice());
    await ctx.step('whole', async () => {
      const commit = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
      if (/^[0-9a-f]{40}$/.test(commit) && list.commit !== commit && !(await serverMovedOn(list.commit, commit))) {
        throw new Error(`the list is of ${list.commit}, the bundle is ${commit}`);
      }
      if (list.own.license !== 'Apache-2.0' || !list.texts[list.own.text]) throw new Error('Aregoland\'s own licence is missing');
      if (!list.core.some((r) => r.name === 'vodozemac')) throw new Error('the core list lacks vodozemac');
      if (!list.web.some((r) => r.name === 'react')) throw new Error('the web list lacks react');
      const gaps = [...list.core, ...list.web].filter((r) => !r.files.length || r.files.some((f) => typeof list.texts[f.text] !== 'string'));
      if (gaps.length) throw new Error(`no licence text for ${gaps.slice(0, 5).map((r) => r.name).join(', ')}`);
    });
  },
});

/**
 * 3748e (card 7): the world as this device's core keeps it (cards module,
 * 0.134.5). A filter of its own is saved and reads back, its stricter age
 * override lowers the ceiling and never lifts it; the show search and the feed
 * hand nothing above the device's ceiling; a list of its own takes an item and
 * gives it back; an item is marked seen and unmarked. Everything it writes is
 * gone at the end — it is written on this device only and sent to no other.
 *
 * 3912: the feed's items are lazy chunks, the scenario's one fetch; on a
 * device whose HTTP line stood still the ceiling step timed out naming
 * nothing. It names itself after {@link WORLD_FEED_WAIT_MS} together with a
 * plain health GET, as the privacy page does.
 */
const WORLD_FEED_WAIT_MS = 15_000;
const world = scenarioOf({
  id: 'connection.world',
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    const filterId = `world-test-filter-${nonce}`;
    const listId = `world-test-list-${nonce}`;
    const itemId = `world-test-item-${nonce}`;
    const at = new Date().toISOString();
    const base = buildExampleFilters()[0];
    try {
      await ctx.step('filter', async () => {
        const saved = saveFilter({ ...base, id: filterId, name: `Testlauf ${nonce}`, broadcasters: [], categories: [], shows: [], hideKeywords: [], contentTypes: [], fskOverride: undefined, createdAt: at, updatedAt: at });
        if (!saved) throw storeNotSaved('der Welt-Filter', 'aregoland_world_filters');
        const found = listFilters().find((f) => f.id === filterId);
        if (!found || found.name !== `Testlauf ${nonce}`) throw new Error('the filter does not read back');
      });
      const cap = accountWorldFskCap();
      await ctx.step('override', async () => {
        const own = listFilters().find((f) => f.id === filterId);
        if (!own) throw new Error('the filter is gone');
        if (effectiveFskCap(own) !== cap) throw new Error(`without override ${effectiveFskCap(own)}, the device's ceiling is ${cap}`);
        const stricter = effectiveFskCap({ ...own, fskOverride: 0 });
        if (stricter !== Math.min(cap, 0)) throw new Error(`override 0 gives ${stricter}`);
        const looser = effectiveFskCap({ ...own, fskOverride: 18 });
        if (looser !== cap) throw new Error(`override 18 lifted the ceiling ${cap} to ${looser}`);
      });
      await ctx.step('ceiling', async () => {
        const own = listFilters().find((f) => f.id === filterId);
        if (!own) throw new Error('the filter is gone');
        const src = createContentSource(own.source);
        const above = src.listShows().filter((sh) => !(sh.fsk <= cap)).map((sh) => sh.name);
        if (above.length > 0) throw new Error(`the show search offers above ${cap}: ${above.join(', ')}`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void httpProbe(VIRTUAL_SERVER).then((probe) => reject(new Error(`die Welt-Inhalte luden nicht (${WORLD_FEED_WAIT_MS / 1000} s gewartet); ${probe}`)));
          }, WORLD_FEED_WAIT_MS);
        });
        let feed: Awaited<ReturnType<typeof src.fetchFeed>>;
        try {
          feed = await Promise.race([src.fetchFeed(own), late]);
        } finally {
          clearTimeout(timer);
        }
        const over = feed.filter((it) => !(it.fsk <= cap)).map((it) => it.id);
        if (over.length > 0) throw new Error(`the feed hands above ${cap}: ${over.join(', ')}`);
      });
      await ctx.step('list', async () => {
        const made = saveList({ ...buildForLaterList(), builtin: undefined, id: listId, name: `Testlauf ${nonce}`, itemIds: [], itemAddedAt: {}, itemRemovedAt: {}, createdAt: at, updatedAt: at });
        if (!made) throw storeNotSaved('die Welt-Liste', 'aregoland_world_lists');
        if (!addItemToList(listId, itemId)) throw new Error('the item was not taken');
        if (!listLists().find((l) => l.id === listId)?.itemIds.includes(itemId)) throw new Error('the item does not read back in the list');
        if (!removeItemFromList(listId, itemId)) throw new Error('the item was not given back');
        if (listLists().find((l) => l.id === listId)?.itemIds.includes(itemId)) throw new Error('the item is still in the list');
      });
      await ctx.step('seen', async () => {
        if (!markSeen(itemId) || !isSeen(itemId)) throw new Error('the item is not marked seen');
        if (!unmarkSeen(itemId) || isSeen(itemId)) throw new Error('the item is still marked seen');
      });
      await ctx.step('remove', async () => {
        removeList(listId);
        removeFilter(filterId);
        if (listLists().some((l) => l.id === listId)) throw new Error('the list is still there');
        if (listFilters().some((f) => f.id === filterId)) throw new Error('the filter is still there');
      });
    } finally {
      if (isSeen(itemId)) unmarkSeen(itemId);
      if (listLists().some((l) => l.id === listId)) removeList(listId);
      if (listFilters().some((f) => f.id === filterId)) removeFilter(filterId);
    }
  },
});

/**
 * 4951i (card 7.20): what Einstellungen › Welt reads on this device — the
 * stored display form is one of the four choices, the start target is „Aus"
 * or one of the device's filters and lists (the field's options), and the
 * words of the page stand in the app language. Only read: nothing is set or
 * sent, so a real device keeps its own choices.
 */
const worldSettings = scenarioOf({
  id: 'connection.world-settings',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const settings = loadWorldSettings();
    await ctx.step('display', async () => {
      const modes = ['cards', 'rows', 'grid', 'list'];
      if (!modes.includes(settings.displayMode)) throw new Error(`the display form reads ${String(settings.displayMode)}, not one of ${modes.join(', ')}`);
    });
    await ctx.step('start', async () => {
      const ids = [...listFilters(), ...listLists()].map((e) => e.id);
      if (ids.length === 0) throw new Error('the start field offers no filter and no list');
      if (new Set(ids).size !== ids.length) throw new Error('the start field offers an entry twice');
      // A target not (yet) there falls back to the overview (7.20) — it is no fault, only named.
      const id = settings.startEntityId;
      if (id !== undefined && typeof id !== 'string') throw new Error(`the start target reads ${String(id)}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'settings.appPage.groupGeneral', 'world.settingsDisplayMode', 'world.settingsStartEntity',
        'world.settingsStartEntityOff', 'world.displayMode_cards', 'world.displayMode_rows',
        'world.displayMode_grid', 'world.displayMode_list', 'settings.guardianLock.worldTitle',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 5121n (card 10 10.60, 10.1): what the Wolke's „Hinzufügen" and the Nest
 * page's „Zustand" card decide on this device. `attention`: the reasons of
 * „Braucht deine Aufmerksamkeit" for a failed update, a version waiting under
 * „Nie", a Nest without content sealed at rest, one without updater and a
 * full one — each with its key; a newer waiting version is a new key, hidden
 * keys hide the box, a gone reason drops out of the hidden set. `kind`: „In
 * mein Nest legen" sorts a photo, a video, a PDF and a typeless .heic into
 * Fotos, Videos, Dokumente, Fotos. `route`: an answer at an address is kept
 * as the way it came (memory only, an address of this run's own, no device
 * id behind it — nothing is stamped), and home addresses read as home, a
 * public one not. In `attention` also (5352) the host: the rows System /
 * Sicherheitsupdates / Neustart only from what the updater knows, warning on
 * waiting security updates or a needed reboot; security updates older than
 * three days and a needed reboot are reasons, in the box's order after a
 * waiting version. Also (5353) the switch „Sicherheitsupdates des Servers":
 * shown only with an updater that knows the host's state, it shows the REAL
 * state, waits (disabled) while the updater has not acted on a new wish, and
 * a wish acted on but not carried out is tappable again.
 * `guest` (5740, 10.84): a place on someone else's Nest — only an entry with
 * `guest` and `placeId` is one, it is called „Nest von {Name}", hears only
 * `full` and `leaving:<until>` (never the owner's machine), its end stands
 * apart from the box, and it leaves the Nest list at its end or when it stops
 * answering after it was seen ending — never on a refusal alone.
 * `words`: the new texts stand, „Neu" of the old menu is gone.
 * Nothing is sent and nothing of the person's is written.
 */
const nestView = scenarioOf({
  id: 'connection.nest-view',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { attentionReasons, attentionShown, hostRows, hostSwitch, keptHidden, isHomeHost } = await import('@/app/components/cloud/nest-state');
    const { nestAreaOfFile } = await import('@/app/components/cloud/nest-put');
    const { noteNestAnswer, nestLastRoute } = await import('@/app/lib/nest/nest-seen');
    const tt = (k: string) => k;
    const nest = (update: Record<string, unknown> | null, rest = 1) => ({ rest, version: '1.4', update }) as never;
    const up = (o: Record<string, unknown>) => ({ installed: true, mode: 'sofort', available: null, state: 'idle', lastError: null, ...o });
    await ctx.step('attention', async () => {
      const keys = (s: never, full = false) => attentionReasons(s, full, tt).map((r) => r.key);
      const calm = keys(nest(up({})));
      if (calm.length) throw new Error(`a calm Nest has reasons: ${calm.join(', ')}`);
      const failed = keys(nest(up({ state: 'failed', lastError: 'x' })));
      if (failed.join() !== 'failed:x') throw new Error(`a failed update gives ${failed.join()}`);
      const never = keys(nest(up({ mode: 'nie', available: '1.5' })));
      if (never.join() !== 'never:1.5') throw new Error(`a version under „Nie" gives ${never.join()}`);
      if (keys(nest(up({ mode: 'sofort', available: '1.5' }))).length) throw new Error('a version under „Sofort" counts as a reason');
      if (keys(nest(up({}), 0)).join() !== 'rest') throw new Error('rest !== 1 is no reason');
      if (keys(nest(null)).join() !== 'noUpdater') throw new Error('a Nest without updater is no reason');
      if (keys(nest(up({ installed: false }))).join() !== 'noUpdater') throw new Error('installed:false is no reason');
      if (keys(nest(up({})), true).join() !== 'full') throw new Error('a full Nest is no reason');
      const r15 = attentionReasons(nest(up({ mode: 'nie', available: '1.5' })), false, tt);
      const r16 = attentionReasons(nest(up({ mode: 'nie', available: '1.6' })), false, tt);
      if (attentionShown(r15, ['never:1.5'])) throw new Error('the hidden reason still shows');
      if (!attentionShown(r16, ['never:1.5'])) throw new Error('a newer waiting version stays hidden');
      if (keptHidden(['never:1.5', 'full'], ['full']).join() !== 'full') throw new Error('a gone reason stays in the hidden set');
      // 5352: the host under the Nest — rows System / Sicherheitsupdates / Neustart and two reasons.
      const now = Date.parse('2026-11-30T12:00:00Z');
      const day = 24 * 60 * 60 * 1000;
      const host = (o: Record<string, unknown>) => ({ system: 'Debian 12', auto: true, securityPending: 0, securitySince: null, lastUpdateAt: null, reboot: false, at: null, ...o });
      const withHost = (h: Record<string, unknown> | null) => ({ ...(nest(up({})) as object), host: h }) as never;
      const hostKeys = (h: Record<string, unknown> | null) => attentionReasons(withHost(h), false, tt, now).map((r) => r.key);
      if (hostKeys(host({})).length) throw new Error('a calm host gives reasons');
      if (hostKeys(null).length) throw new Error('no host block gives reasons');
      const since4 = new Date(now - 4 * day).toISOString();
      const since2 = new Date(now - 2 * day).toISOString();
      if (hostKeys(host({ securityPending: 3, securitySince: since2 })).length) throw new Error('security updates 2 days old already count');
      if (hostKeys(host({ securityPending: 3, securitySince: since4 })).join() !== `security:${since4}`) throw new Error('security updates 4 days old give no reason');
      if (hostKeys(host({ reboot: true })).join() !== 'reboot') throw new Error('a needed reboot gives no reason');
      const order = attentionReasons({ ...(nest(up({ mode: 'nie', available: '1.5' })) as object), host: host({ securityPending: 1, securitySince: since4, reboot: true }) } as never, false, tt, now).map((r) => r.key.split(':')[0]);
      if (order.join() !== 'never,security,reboot') throw new Error(`the box order is ${order.join()}`);
      const rows = (h: Record<string, unknown> | null) => hostRows(h as never, tt, now);
      if (rows(null).length) throw new Error('rows without a host block');
      const calmRows = rows(host({}));
      if (calmRows.map((r) => r.key).join() !== 'system,security,reboot') throw new Error(`the rows are ${calmRows.map((r) => r.key).join()}`);
      if (calmRows.some((r) => r.warn)) throw new Error('a calm host row warns');
      const busy = rows(host({ securityPending: 3, securitySince: since4, reboot: true }));
      if (!busy.find((r) => r.key === 'security')?.warn || !busy.find((r) => r.key === 'reboot')?.warn) throw new Error('waiting updates or a reboot do not warn');
      if (rows(host({ system: null, auto: null, reboot: null })).length) throw new Error('unknown values still give rows');
      // 5353: the switch „Sicherheitsupdates des Servers" — the real state, pending until the updater acted.
      const sw = (u: Record<string, unknown>, h: Record<string, unknown> | null) => hostSwitch({ ...(nest(up(u)) as object), host: h } as never);
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      if (sw({}, host({}))) throw new Error('a Nest without hostUpdates shows the switch');
      if (sw({ hostUpdates: 'on' }, host({ auto: null }))) throw new Error('a host it cannot set shows the switch');
      if (sw({ installed: false, hostUpdates: 'on' }, host({}))) throw new Error('a Nest without updater shows the switch');
      if (!same(sw({ hostUpdates: 'on' }, host({ auto: true, autoWant: 'on' })), { on: true, pending: false })) throw new Error('on and set: not on and calm');
      if (!same(sw({ hostUpdates: 'off' }, host({ auto: true, autoWant: 'on' })), { on: true, pending: true })) throw new Error('a new wish shows the wish or is not pending');
      if (!same(sw({ hostUpdates: 'off' }, host({ auto: false, autoWant: 'off' })), { on: false, pending: false })) throw new Error('off and set: not off and calm');
      if (!same(sw({ hostUpdates: 'on' }, host({ auto: false, autoWant: 'on', autoError: 'x' })), { on: false, pending: false })) throw new Error('a failed set is not the real state, tappable');
      if (!same(sw({ hostUpdates: 'on' }, host({ auto: true, autoWant: null })), { on: true, pending: false })) throw new Error('an already matching host is pending');
    });
    // 5740 (card 10 10.84): a place on someone else's Nest — „Nest von {Name}",
    // only its own reasons (full, leaving), its end apart from the box, and
    // when it leaves the Nest list by itself.
    await ctx.step('guest', async () => {
      const { boxReasons, guestNestName, guestPlaceGone, guestPlaceOf, leavingDate, leavingUntil } = await import('@/app/components/cloud/nest-state');
      if (guestPlaceOf({ url: 'https://n', deviceId: 'd' } as never)) throw new Error('an own Nest reads as a guest place');
      if (guestPlaceOf({ url: 'https://n', guest: true } as never)) throw new Error('a guest marker without its place id reads as a guest place');
      const g = guestPlaceOf({ url: 'https://n', deviceId: 'd', guest: true, placeId: 'p1', ownerName: ' Prüf-A ' } as never);
      if (!g || g.ownerName !== 'Prüf-A') throw new Error('the owner name is not read from the entry');
      const name = guestNestName(g, (k, o) => i18n.t(k, o));
      if (!name.includes('Prüf-A') || name === 'cloud.nestPage.guestName') throw new Error(`the place is called ${name}`);
      const until = Date.UTC(2027, 0, 1, 10);
      const machine = { ...(nest(null, 0) as object), host: { reboot: true, securityPending: 3, securitySince: '2026-11-01T00:00:00Z' } } as never;
      const keysOf = (s: never, full: boolean) => attentionReasons(s, full, tt, until - 1, g).map((r) => r.key).join();
      if (keysOf(machine, false) !== '') throw new Error(`a guest hears of the owner's machine: ${keysOf(machine, false)}`);
      const ending = { ...(machine as object), leaving: { until } } as never;
      if (keysOf(ending, true) !== `full,leaving:${until}`) throw new Error(`a full, ending place gives ${keysOf(ending, true)}`);
      const box = boxReasons(attentionReasons(ending, true, tt, until - 1, g)).map((r) => r.key).join();
      if (box !== 'full') throw new Error(`the box lists ${box}`);
      if (leavingUntil(ending) !== until || leavingUntil(machine) !== null) throw new Error('the end is not read from the settings');
      if (!/1/.test(leavingDate(until, i18n.language || 'de'))) throw new Error('the end date has no day');
      if (guestPlaceGone('ok', until, null, until - 1)) throw new Error('an ending place goes before its end');
      if (!guestPlaceGone('ok', until, null, until)) throw new Error('an ending place stays after its end');
      if (guestPlaceGone('unauthorized', null, null, until)) throw new Error('a refusal without a seen end takes the place out');
      if (!guestPlaceGone('unauthorized', null, until, until - 1)) throw new Error('a wiped place that was seen ending stays');
      if (guestPlaceGone('unreachable', null, until, until - 1)) throw new Error('an offline owner Nest takes the place out before its end');
      for (const key of ['cloud.nestPage.guestName', 'cloud.nestPage.guestLeaving', 'cloud.nestPage.guestDeleteOn']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
    await ctx.step('kind', async () => {
      const f = (name: string, type: string) => new File([new Uint8Array(1)], name, { type });
      const got = [f('a.jpg', 'image/jpeg'), f('b.mp4', 'video/mp4'), f('c.pdf', 'application/pdf'), f('d.HEIC', '')].map(nestAreaOfFile);
      if (got.join() !== 'photos,videos,documents,photos') throw new Error(`the files go to ${got.join(', ')}`);
    });
    await ctx.step('route', async () => {
      const url = `https://route-${newNonce().toLowerCase()}.invalid:8765/nest/settings`;
      if (nestLastRoute(url) !== null) throw new Error('an address never asked has a way');
      noteNestAnswer(url, Date.now(), 'line');
      if (nestLastRoute(url) !== 'line') throw new Error(`the way reads ${String(nestLastRoute(url))}, not line`);
      for (const home of ['http://192.168.1.5:8765', 'http://10.0.0.2', 'http://nest.local:8765', 'http://[fd00::1]:8765', 'http://nest']) {
        if (!isHomeHost(home)) throw new Error(`${home} does not read as home`);
      }
      for (const pub of ['https://nest.example.com', 'http://8.8.8.8', 'https://[2001:db8::1]']) {
        if (isHomeHost(pub)) throw new Error(`${pub} reads as home`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of [
        'cloud.add.title', 'cloud.add.groupStorage', 'cloud.add.groupContent', 'cloud.add.ownCloud', 'cloud.add.nestPutLine',
        'cloud.root.inNest', 'cloud.nestPage.stateTitle', 'cloud.nestPage.attentionTitle', 'cloud.nestPage.attentionHide',
        'cloud.nestPage.connectionHome', 'cloud.nestPage.connectionInternet', 'cloud.nestPage.settingsSubtitle',
        'cloud.nestPage.systemRow', 'cloud.nestPage.securityRow', 'cloud.nestPage.rebootRow', 'cloud.nestPage.rebootReason',
        'cloud.nestPage.hostUpdates', 'cloud.nestPage.hostUpdatesOnHint', 'cloud.nestPage.hostUpdatesOffHint',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      if (i18n.language === 'de' && i18n.exists('cloud.newEntry')) throw new Error('the old menu text „Neu" still stands');
    });
  },
});

/**
 * 5355 (card 10 10.85): the Nest page's card „Diagnose" as this device builds
 * it from the Nest's answer — read only, nothing sent. `reader`: an answer of
 * `GET /nest/diag` is read with its words; a word that is no label (an id, a
 * path) is left out, and a foreign answer is none. `rows`: Läuft, Verbindung
 * and Post from a sample answer („3 Tagen, 14 Stunden", „Update", „aktuell",
 * „verbunden", the refusals' sum and top reason); Fundsachen and Fehler only
 * when they hold something, the card's line „Läuft · 2 Fundsachen". `text`:
 * what „Diagnose jetzt senden" would send — labels and counts in English, no
 * address, no id. `words`: the card's texts stand.
 */
const nestDiag = scenarioOf({
  id: 'connection.nest-diag',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { diagGroups, diagSubtitle, nestDiagText } = await import('@/app/components/cloud/nest-state');
    const { readNestDiag } = await import('@/app/lib/nest/nest-byte-transport');
    const now = Date.UTC(2026, 11, 4, 12, 0);
    const H = 3600_000;
    const answer = {
      ok: true, v: 1, version: '1.60',
      start: { at: now - (3 * 24 + 14) * H, reason: 'update' },
      host: { securityPending: 0, reboot: false },
      line: { online: true, lastOkAt: now - 2 * H },
      mail: { count: 12, waiting: 0, refused: { total: 3, top: 'full', byReason: { full: 3 } } },
      found: [{ kind: 'mail', size: 4096, at: now - 24 * H, why: 'unreadable' }, { kind: 'mail', size: 9, at: null, why: 'unreadable' }],
      errors: [{ at: now - 30 * H, area: 'update', code: 'failed' }, { at: now - 40 * H, area: 'mail', code: 'unreadable' }],
    };
    // 5815: a found item none of the owner's devices took in 60 days („Absender unbekannt").
    const unassigned = { ...answer, found: [...answer.found, { kind: 'mail', size: 2048, at: now - 48 * H, why: 'unassigned' }] };
    const fmt = {
      size: (b: number) => `${b} B`, day: () => 'DAY', time: () => 'TIME', weekday: () => 'WD', ago: () => 'AGO',
    };
    const tt = (k: string, o?: Record<string, unknown>) => (o ? `${k}${JSON.stringify(o)}` : k);
    await ctx.step('reader', async () => {
      const d = readNestDiag(answer);
      if (!d || d.found.length !== 2 || d.errors.length !== 2 || d.start?.reason !== 'update') throw new Error('the answer is not read whole');
      const odd = readNestDiag({ ...answer, start: { at: 1, reason: 'AC-1234' }, errors: [{ at: 1, area: '/var/lib', code: 'x' }] });
      if (!odd || odd.start !== null || odd.errors.length) throw new Error('a word that is no label is kept');
      if (readNestDiag({ ok: true, v: 2 }) || readNestDiag(null) || readNestDiag({ guests: [] })) throw new Error('a foreign answer is read');
    });
    await ctx.step('rows', async () => {
      const d = readNestDiag(answer)!;
      const g = diagGroups(d, i18n.t.bind(i18n) as never, fmt, 'address', now);
      const vals = (rows: { value: string }[]) => rows.map((r) => r.value);
      const de = i18n.language === 'de';
      if (de && vals(g.run)[0] !== '3 Tagen, 14 Stunden') throw new Error(`Läuft seit reads ${vals(g.run)[0]}`);
      if (de && vals(g.run)[1] !== 'WD um TIME · Update') throw new Error(`Letzter Neustart reads ${vals(g.run)[1]}`);
      if (de && vals(g.run)[2] !== 'aktuell') throw new Error(`Server reads ${vals(g.run)[2]}`);
      if (de && vals(g.line).join('|') !== 'verbunden|erreichbar|AGO') throw new Error(`Verbindung reads ${vals(g.line).join('|')}`);
      if (de && vals(g.mail).join('|') !== '12 Nachrichten|keine|3 · Nest voll') throw new Error(`Post reads ${vals(g.mail).join('|')}`);
      if (g.found.length !== 2 || g.errors.length !== 2 || !g.errors.every((r) => r.warn)) throw new Error('Fundsachen / Fehler rows wrong');
      if (de && diagSubtitle(d, i18n.t.bind(i18n) as never) !== 'Läuft · 2 Fundsachen') throw new Error(`the card's line reads ${diagSubtitle(d, i18n.t.bind(i18n) as never)}`);
      const u = diagGroups(readNestDiag(unassigned)!, i18n.t.bind(i18n) as never, fmt, 'address', now);
      if (u.found.length !== 3) throw new Error('an unassigned found item is not read');
      if (de && vals(u.found).join('|') !== 'DAY · nicht lesbar|nicht lesbar|DAY · Absender unbekannt') throw new Error(`Fundsachen read ${vals(u.found).join('|')}`);
      const calm = diagGroups({ ...d, found: [], errors: [] }, tt, fmt, null, now);
      if (calm.found.length || calm.errors.length) throw new Error('empty Fundsachen / Fehler give rows');
      if (calm.line.some((r) => r.key === 'address')) throw new Error('an unknown way still gives „Eigene Adresse"');
      const reboot = diagGroups({ ...d, host: { securityPending: 2, reboot: true } }, tt, fmt, 'line', now);
      if (!reboot.run.find((r) => r.key === 'server')?.warn) throw new Error('a needed reboot is not a warning');
    });
    await ctx.step('text', async () => {
      const text = nestDiagText(readNestDiag(answer)!, 'line', now);
      for (const want of ['Nest diagnostics', 'nest version: 1.60', 'refused last 7 days: 3 (most: full)', 'update/failed', 'not reachable (line only)']) {
        if (!text.includes(want)) throw new Error(`the text lacks „${want}"`);
      }
      if (/AC-|https?:|\d+\.\d+\.\d+\.\d+/.test(text)) throw new Error('the text carries an id or an address');
    });
    await ctx.step('words', async () => {
      for (const key of [
        'cloud.nestPage.diagTitle', 'cloud.nestPage.diagIntro', 'cloud.nestPage.diagGroupRun', 'cloud.nestPage.diagGroupLine',
        'cloud.nestPage.diagGroupMail', 'cloud.nestPage.diagGroupFound', 'cloud.nestPage.diagGroupErrors', 'cloud.nestPage.diagFoundIntro',
        'settings.diagnostics.sendNow.button',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});

/**
 * 5927o (card 10 10.88): pairing a Nest with ONE code, as this device reads it —
 * local only, nothing sent. `code`: the 12 characters as the Nest's terminal
 * prints them (6 – 6, spaced, lower case, a plain dash) are a Nest code for
 * „Gerät verbinden“ (5927m); six, thirteen, a device code or a sentence are not.
 * `name`: the name a Nest's row in „Wolke → Geräte“ shows (5927n) — „Nest
 * (aregohome)“ as „aregohome“, a given name as it is, else the host, nothing
 * usable none. `mode` (10.12): a Nest without a choice keeps („Behalten“), a
 * Nest set to „Nur Vorschau“ mirrors — on a made-up device row. `words`: the
 * page's texts stand, and the dropped dialog, the Code A readout and
 * „5 Minuten“ are gone. 10.26 is the pairing code read in `code`; the take-over
 * (10.87) runs in `connection.nest-takeover`.
 */
const nestOneCode = scenarioOf({
  id: 'connection.nest-one-code',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { nestCodeFromText } = await import('@/app/lib/nest/nest-pair-open');
    const { nestNameFrom } = await import('@/app/lib/nest/nest-name');
    await ctx.step('code', async () => {
      for (const typed of ['K 7 P 2 Q X \u2013 9 D M R 4 T', 'k7p2qx9dmr4t', ' K7P2QX-9DMR4T\n']) {
        if (nestCodeFromText(typed) !== 'K7P2QX9DMR4T') throw new Error(`„${typed}" is not read as a Nest code`);
      }
      for (const no of ['K7P2QX', 'K7P2QX9DMR4TA', 'K7P2QX9DMR40', 'AG1dQ2hlY2tzdW1tZWQtZGV2aWNlLWNvZGU', 'Hallo Welt', '']) {
        if (nestCodeFromText(no) !== null) throw new Error(`„${no}" is taken as a Nest code`);
      }
    });
    await ctx.step('name', async () => {
      const cases: Array<[{ name?: string; host?: string }, string | null]> = [
        [{ name: 'Nest (aregohome)', host: 'aregohome' }, 'aregohome'],
        [{ name: '  Speicher im Keller ', host: 'pi' }, 'Speicher im Keller'],
        [{ name: '', host: ' aregohome ' }, 'aregohome'],
        [{ name: '   ' }, null],
      ];
      for (const [info, want] of cases) {
        const got = nestNameFrom(info);
        if (got !== want) throw new Error(`${JSON.stringify(info)} shows as ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
      }
    });
    await ctx.step('mode', async () => {
      const { resolveCloudDeviceMode } = await import('@/app/auth/identity');
      const { deriveKeepMode } = await import('@/app/lib/device-keep-mode');
      const nest = {
        deviceId: 'AC-5927-TEST-NEST', isSeparated: false, createdAt: '2026-12-01T08:00:00.000Z',
        lastSeenAt: '2026-12-06T08:00:00.000Z', online: false, hasAttestation: false, isStorageDevice: true,
      };
      const kept = resolveCloudDeviceMode(nest);
      if (kept !== 'storage' || deriveKeepMode(undefined, kept) !== 'keep') throw new Error(`a Nest without a choice reads ${kept}`);
      const chosen = resolveCloudDeviceMode({ ...nest, cloudDeviceMode: 'mirror' });
      if (chosen !== 'mirror' || deriveKeepMode('mirror', chosen) !== 'preview') throw new Error(`a Nest set to „Nur Vorschau" reads ${chosen}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'settings.nestAddHint', 'settings.nestAddEnterHint', 'settings.nestAddWaiting', 'settings.nestAddInvalid',
        'settings.nestAddUnconfirmed', 'settings.deviceArtNest', 'settings.deviceAddPasteWhy', 'settings.deviceAddPasteHint',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      for (const gone of ['settings.nestAddConfirmTitle', 'settings.nestAddCodeATitle']) {
        if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} still stands`);
      }
      if (i18n.language === 'de') {
        for (const key of ['settings.nestAddHint', 'settings.nestAddInvalid', 'settings.nestAddEnterHint']) {
          if (/Code A|5 Minuten/.test(i18n.t(key))) throw new Error(`${key} still names Code A or 5 Minuten`);
        }
        if (/Nest/.test(i18n.t('settings.deviceAddPasteWhy'))) throw new Error('„Code einfügen statt scannen" still sends a Nest there');
      }
    });
  },
});

/**
 * 5995q (card 10 10.92, 10.91): „Nest hinzufügen“ in the home network as read
 * on this device. `link`: the Nest page's app link `?nest=<code>` gives the 12
 * characters, a foreign host or a short code gives none. `name`: a found Nest's
 * row shows „Nest (x)“ as „x“, else the name, else the host. `offered`: only
 * the Android and the Windows app search (the browser and Apple apps keep
 * „Code eingeben“ alone). `search`: where offered, one search ends within 5 s
 * with a list (empty when no Nest is in this network) and lists only new Nests
 * with a code; the count goes to the figures (`nestHomeFound`). `words`: the
 * four texts stand, the notice names http://al-nest.local. The question stays
 * in the home network; nothing is stored or sent to our servers.
 */
const nestHome = scenarioOf({
  id: 'connection.nest-home',
  timeoutMs: 15_000,
  async run(ctx) {
    const { nestCodeFromAppLink, nestCodeParam } = await import('@/app/lib/nest/nest-pair-open');
    const { homeNestName, homeSearchOffered, searchHomeNests } = await import('@/app/lib/nest/nest-home-search');
    await ctx.step('link', async () => {
      for (const link of ['https://app.aregoland.eu/?nest=K7P2QX9DMR4T', 'https://app.aregoland.eu/?nest=k7p2qx-9dmr4t']) {
        if (nestCodeFromAppLink(link) !== 'K7P2QX9DMR4T') throw new Error(`${link} gives no Nest code`);
      }
      if (nestCodeParam('K7P2QX \u2013 9DMR4T') !== 'K7P2QX9DMR4T') throw new Error('a spaced code is not read');
      for (const no of ['https://example.org/?nest=K7P2QX9DMR4T', 'https://app.aregoland.eu/?nest=K7P2QX', 'https://app.aregoland.eu/?nest=K7P2QX9DMR40', 'https://app.aregoland.eu/?qr=K7P2QX9DMR4T', 'kein Link']) {
        if (nestCodeFromAppLink(no) !== null) throw new Error(`${no} is taken as a Nest link`);
      }
    });
    await ctx.step('name', async () => {
      const cases: Array<[{ name: string; host: string }, string]> = [
        [{ name: 'Nest (aregohome)', host: 'al-nest.local' }, 'aregohome'],
        [{ name: 'Speicher im Keller', host: 'al-nest.local' }, 'Speicher im Keller'],
        [{ name: '', host: 'al-nest-2.local' }, 'al-nest-2'],
      ];
      for (const [n, want] of cases) {
        const got = homeNestName(n);
        if (got !== want) throw new Error(`${JSON.stringify(n)} shows as ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
      }
    });
    const offered = homeSearchOffered();
    await ctx.step('offered', async () => {
      const ua = navigator.userAgent;
      const tauri = !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      const want = tauri && /Android|Windows/i.test(ua);
      if (offered !== want) throw new Error(`search offered ${offered} in ${tauri ? 'the app' : 'the browser'} on ${ua}`);
    });
    await ctx.step('search', async () => {
      const at = performance.now();
      const found = await searchHomeNests();
      const ms = Math.round(performance.now() - at);
      if (!offered) {
        if (found !== null) throw new Error('a search ran where none is offered');
        return;
      }
      if (!Array.isArray(found)) throw new Error('the search gave no list');
      if (ms > 5000) throw new Error(`the search took ${ms} ms`);
      for (const n of found) {
        if (n.state !== 'new' || !/^[A-Z2-9]{12}$/.test(n.code)) throw new Error(`a Nest in state ${n.state} is listed`);
      }
      ctx.figures?.({ nestHomeFound: found.length, nestHomeMs: ms });
    });
    await ctx.step('words', async () => {
      for (const key of ['settings.nestHomeSearching', 'settings.nestHomeFound', 'settings.nestHomeNew', 'settings.nestHomeNone', 'settings.nestAddEnterConnect']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      if (!i18n.t('settings.nestHomeNone').includes('http://al-nest.local')) throw new Error('the notice names no http://al-nest.local');
    });
  },
});

/**
 * 5356b (card 0 0.134.1): our own Argon2id on this device — the device run
 * for memory and speed. `rfc`: RFC 9106 §5.3 gives its tag here too. `default`:
 * a record of the default set (m = 64 MiB, t = 3, p = 4) derives, the time in
 * the figures (`argon2DefaultMs`; `argon2DefaultMemory` 1 = the 64 MiB were
 * had, 0 = the core said „memory"). `fallback`: the same for m = 32 MiB, t = 4
 * (`argon2FallbackMs`). `refuse`: a record asking for less work is refused.
 * Local only; nothing is stored or sent. Once a day (64 MiB each run).
 */
const argon2Measure = scenarioOf({
  id: 'connection.argon2',
  timeoutMs: 120_000,
  async run(ctx) {
    const { argon2Record, argon2Derive } = await import('@/app/lib/crypto/argon2');
    const { cardsWasm } = await import('@/app/lib/core/app-core');
    const input = new TextEncoder().encode('Haus Apfel Wolke Brücke Sonne Garten Licht');
    await ctx.step('rfc', async () => {
      const core = await cardsWasm();
      const b = (n: number, v: number) => new Uint8Array(n).fill(v);
      const tag = core.argon2id_raw(b(32, 1), b(16, 2), b(8, 3), b(12, 4), 32, 3, 4, 32);
      const hex = Array.from(tag, (x) => x.toString(16).padStart(2, '0')).join('');
      if (hex !== '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659') throw new Error(`RFC 9106 5.3 gives ${hex}`);
    });
    for (const set of ['default', 'fallback'] as const) {
      await ctx.step(set, async () => {
        const record = await argon2Record(set);
        const at = performance.now();
        try {
          const out = await argon2Derive(record, input, 32);
          const ms = Math.round(performance.now() - at);
          if (out.length !== 32) throw new Error(`${out.length} bytes derived`);
          out.fill(0);
          ctx.figures?.(set === 'default' ? { argon2DefaultMs: ms, argon2DefaultMemory: 1 } : { argon2FallbackMs: ms });
        } catch (e) {
          if (set === 'default' && String((e as Error)?.message ?? e).includes('argon2: memory')) {
            ctx.figures?.({ argon2DefaultMs: null, argon2DefaultMemory: 0 });
            return;
          }
          throw e;
        }
      });
    }
    await ctx.step('refuse', async () => {
      const weak = { ...(await argon2Record('default')), m: 8, t: 1, p: 1 };
      let refused = false;
      try { await argon2Derive(weak, input, 32); } catch { refused = true; }
      if (!refused) throw new Error('a record asking for less work was run');
    });
  },
});

/**
 * 5356ci (card 0 0.1.14, card 2 2.7.15): warnings and buttons stay whole on a
 * phone-wide screen (360 px), drawn off-screen — nothing stored or sent.
 * `rows`: a danger or warning ActionRow wraps its subtitle (the warning is
 * read whole); a plain row keeps it on one cut line. `suspended`: the window
 * of a remotely suspended device — „Wieder in Betrieb nehmen" and the
 * emergency button each stay inside the row, no label runs past its button.
 */
const wrapRows = scenarioOf({
  id: 'connection.wrap-rows',
  timeoutMs: 20_000,
  async run(ctx) {
    const phone = 'position:fixed;left:-10000px;top:0;width:360px;height:720px;visibility:hidden;transform:translateZ(0)';
    const whole = (el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1;
    await ctx.step('rows', async () => {
      const { default: ActionRow } = await import('@/app/components/ActionRow');
      const warning = 'Danach gibt es kein Zurück: Konto, AL-ID und alle Daten auf diesem Gerät sind weg und kommen nicht wieder.';
      for (const [kind, props, wraps] of [
        ['danger', { actionVariant: 'danger' as const }, true],
        ['warn', { actionVariant: 'warn' as const }, true],
        ['danger icon', { iconTone: 'danger' as const }, true],
        ['plain', {}, false],
      ] as const) {
        const { host, root, done } = probeRoot(ctx.signal, phone);
        try {
          flushSync(() => root.render(createElement(ActionRow, { title: 'Prüfzeile', subtitle: warning, actionLabel: 'Löschen', onAction: () => {}, ...props })));
          const sub = [...host.querySelectorAll<HTMLElement>('div')].find((d) => d.textContent === warning && d.children.length === 0);
          if (!sub) throw new Error(`${kind}: no subtitle drawn`);
          if (wraps && !whole(sub)) throw new Error(`${kind}: the warning is cut (${sub.scrollWidth} px in ${sub.clientWidth} px)`);
          if (wraps && sub.getBoundingClientRect().height < 24) throw new Error(`${kind}: the warning stands on one line`);
          if (!wraps && whole(sub)) throw new Error(`${kind}: a plain row's subtitle wraps instead of staying on one line`);
          const btn = host.querySelector<HTMLButtonElement>('button');
          if (!btn || !whole(btn)) throw new Error(`${kind}: the button label runs past its button`);
        } finally { done(); }
      }
    });
    await ctx.step('suspended', async () => {
      const { default: AccountLockedModal } = await import('@/app/components/AccountLockedModal');
      const before = document.activeElement as HTMLElement | null;
      const { host, root, done } = probeRoot(ctx.signal, phone);
      try {
        flushSync(() => root.render(createElement(AccountLockedModal, { variant: 'device-suspended', onUnlock: () => {} })));
        const label = i18n.t('settings.deviceSuspendedUnlockBtn');
        const unlock = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').includes(label));
        if (!unlock) throw new Error(`no button „${label}"`);
        const row = unlock.parentElement!;
        const buttons = [...row.querySelectorAll<HTMLButtonElement>(':scope > button')];
        if (buttons.length !== 2) throw new Error(`${buttons.length} buttons in the row instead of 2`);
        const box = row.getBoundingClientRect();
        for (const b of buttons) {
          const r = b.getBoundingClientRect();
          const name = (b.textContent ?? '').trim();
          if (r.left < box.left - 1 || r.right > box.right + 1) throw new Error(`„${name}" stands outside its row`);
          if (!whole(b)) throw new Error(`the label „${name}" runs past its button (${b.scrollWidth} px in ${b.clientWidth} px)`);
        }
      } finally {
        done();
        before?.focus?.();
      }
    });
  },
});

/**
 * 5356t (card 10 10.86, 10.22): the recovery key of the Konto-Rettung page on
 * this device — local only, nothing stored or sent. `key`: a new key has 7
 * words and a QR text; the words as the page shows them („Ahorn · Fähre …")
 * and the QR text both open to the key's fingerprint. `copy`: a copy sealed
 * to the key opens with the shown words and with the QR text to what was
 * sealed; another key's words open nothing. `renew` (5356cp): the old
 * key's words sign a new key that the account record takes at once; without
 * that signature, or signed by another key, it is not taken. `words`: the
 * page's texts stand. `ask` (5356cq): the „warst du das?" window's texts
 * with date and time, and it follows both questions. `unlock` (5356cr): a
 * suspended device opens with the key's words (4 letters each) or its QR text,
 * not with another key's. Argon2id runs of 64 MiB
 * each — once a day.
 */
const recoveryKeyPage = scenarioOf({
  id: 'connection.recovery-key',
  timeoutMs: 180_000,
  async run(ctx) {
    const rk = await import('@/app/lib/crypto/recovery-key');
    let key: Awaited<ReturnType<typeof rk.newRecoveryKey>> | null = null;
    await ctx.step('key', async () => {
      key = await rk.newRecoveryKey();
      if (key.words.length !== 7 || !key.qr) throw new Error(`${key.words.length} words, QR text ${key.qr ? 'set' : 'missing'}`);
      const shown = rk.recoveryWordsShown(key.words);
      if (shown.split(' · ').length !== 7) throw new Error(`the page shows ${shown.split(' · ').length} words`);
      const byWords = await rk.openRecoveryKey(shown, key.record);
      const byQr = await rk.openRecoveryKey(key.qr, key.record);
      if (byWords.fingerprint !== key.fingerprint || byQr.fingerprint !== key.fingerprint) throw new Error('the shown words or the QR text open another key');
    });
    await ctx.step('copy', async () => {
      if (!key) throw new Error('no key');
      const content = JSON.stringify({ v: 1, account_secret: 'scenario-secret', nest: ['https://nest.example:8765'], profile: 'main' });
      const blob = await rk.sealRecoveryCopy(key.publicKey, content);
      if (await rk.openRecoveryCopy(rk.recoveryWordsShown(key.words), key.record, blob) !== content) throw new Error('the shown words do not open the copy');
      if (await rk.openRecoveryCopy(key.qr, key.record, blob) !== content) throw new Error('the QR text does not open the copy');
      const other = await rk.newRecoveryKey();
      let opened = true;
      try { await rk.openRecoveryCopy(other.words.join(' '), key.record, blob); } catch { opened = false; }
      if (opened) throw new Error('another key opens the copy');
      // 5931d/e: every copy is form 2 (16478 bytes), and the content the
      // core builds carries guardians, the account key and the profiles.
      const size = atob(blob.replace(/-/g, '+').replace(/_/g, '/')).length;
      if (size !== 16478) throw new Error(`the copy is ${size} bytes, not 16478`);
      const { queryCard, whenCards, CoreCard } = await import('@/app/lib/core/app-core');
      await whenCards();
      const jwk = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' };
      const built = queryCard<string | null>(CoreCard.Account, { recovery: { q: 'copy', secret: 'scenario-secret', nest: ['https://nest.example:8765'],
        guardians: ['scenario-guardian'], accountKey: jwk,
        identities: [{ id: 'scenario-profile', profile_root: 'root', account_secret: 'p-secret', recovery_jwk: jwk, nickname: 'P', created_at: '', hidden: false }] } });
      if (!built) throw new Error('the core built no content');
      const wide = await rk.sealRecoveryCopy(key.publicKey, built);
      const { readRecoveryCopyContent } = await import('@/app/auth/recovery-copy-deposit');
      const back = await readRecoveryCopyContent(await rk.openRecoveryCopy(key.qr, key.record, wide));
      if (back?.v !== 2 || back.guardian_ids?.[0] !== 'scenario-guardian' || back.account_recovery_jwk?.d !== 'd' || back.identities?.[0]?.profile_root !== 'root') {
        throw new Error(`the widened content came back as ${JSON.stringify(back)?.slice(0, 120)}`);
      }
    });
    await ctx.step('renew', async () => {
      // 5356cp „Neu vergeben" with the old key, on records built here — the
      // account's own record is neither read nor written.
      if (!key) throw new Error('no key');
      const { mayReplaceAccountProof } = await import('@/app/auth/account-proof-fp');
      const old = { v: 2 as const, fp: key.fingerprint, pub: key.publicKey, kdf: key.record, links: [] };
      const next = await rk.newRecoveryKey();
      const link = await rk.signRecoverySuccessor(rk.recoveryWordsShown(key.words), key.record, next.fingerprint);
      if (link.fingerprint !== key.fingerprint) throw new Error('the old words sign as another key');
      const successor = { v: 2 as const, fp: next.fingerprint, pub: next.publicKey, kdf: next.record, links: [{ pub: link.pub, sig: link.sig }] };
      if (!(await mayReplaceAccountProof(old, successor))) throw new Error('a new key signed by the old one is not taken');
      if (await mayReplaceAccountProof(old, { ...successor, links: [] })) throw new Error('a new key without the old one\'s signature is taken at once');
      const stranger = await rk.newRecoveryKey();
      const foreign = await rk.signRecoverySuccessor(stranger.qr, stranger.record, next.fingerprint);
      if (foreign.fingerprint === key.fingerprint) throw new Error('another key reads as the account\'s');
      if (await mayReplaceAccountProof(old, { ...successor, links: [{ pub: foreign.pub, sig: foreign.sig }] })) throw new Error('a new key signed by another key is taken');
    });
    await ctx.step('ask', async () => {
      // 5356cq: the „warst du das?" window on the other devices — its texts with
      // date and time filled in, and it follows both kinds of question. Nothing
      // of the person's is read or answered.
      const ra = await import('@/app/auth/recovery-ask');
      const { RECOVERY_COPY_REQUESTS_EVENT } = await import('@/app/auth/recovery-copy-requests');
      const { ACCOUNT_PROOF_PENDING_EVENT } = await import('@/app/auth/account-proof-pending');
      const events: readonly string[] = ra.RECOVERY_ASK_EVENTS;
      for (const e of [RECOVERY_COPY_REQUESTS_EVENT, ACCOUNT_PROOF_PENDING_EVENT]) {
        if (!events.includes(e)) throw new Error(`the window does not follow ${e}`);
      }
      const copy = i18n.t('settings.recoveryAskCopyBody', { date: '11. Dezember', time: '14:05' });
      if (!copy.includes('11. Dezember') || !copy.includes('14:05')) throw new Error(`the copy question lacks date or time: „${copy}"`);
      const key = i18n.t('settings.recoveryAskKeyBody', { date: '11. Dezember' });
      if (!key.includes('11. Dezember')) throw new Error(`the key question lacks its date: „${key}"`);
      for (const k of ['settings.recoveryAskKeyTitle', 'settings.recoveryAskCopyTitle', 'settings.recoveryAskYes', 'settings.recoveryAskNo', 'settings.recoveryAskNoFailed']) {
        const text = i18n.t(k);
        if (!text || text === k) throw new Error(`no text for ${k}`);
      }
    });
    await ctx.step('unlock', async () => {
      // 5356cr: a device suspended with the recovery key opens with its 7 words
      // (4 letters each are enough, any case and separators) or its QR text,
      // compared against the fingerprint the flag carried — the same call as
      // the locked screen (`openRecoveryKey` under the flag's record). Another
      // key's code does not open. No lock is set and nothing is sent.
      if (!key) throw new Error('no key');
      const short = key.words.map((w) => w.slice(0, 4).toUpperCase()).join('-');
      if ((await rk.openRecoveryKey(short, key.record)).fingerprint !== key.fingerprint) throw new Error('the first 4 letters of each word do not open');
      if ((await rk.openRecoveryKey(key.qr, key.record)).fingerprint !== key.fingerprint) throw new Error('the key\'s QR text does not open');
      const stranger = await rk.newRecoveryKey();
      if ((await rk.openRecoveryKey(stranger.qr, key.record)).fingerprint === key.fingerprint) throw new Error('another key\'s QR code opens');
      for (const k of ['settings.deviceSuspendedKeyHint', 'settings.deviceSuspendedKeyLabel', 'settings.unlockTruthKey', 'settings.deviceSuspendNeedsKey', 'settings.deviceSuspendKeyHint', 'settings.deviceSuspendedNoteKeyDesc', 'settings.nestRecoveryOldScan']) {
        const text = i18n.t(k);
        if (!text || text === k) throw new Error(`no text for ${k}`);
      }
    });
    await ctx.step('words', async () => {
      for (const k of [
        'settings.nestRecoveryKeyHint', 'settings.nestRecoveryKeyLabel', 'settings.nestRecoveryKeyQrHint', 'settings.nestRecoveryKeyWordsHint',
        'settings.nestRecoveryKeyOnce', 'settings.nestRecoveryKeyGone', 'settings.nestRecoveryAsWords', 'settings.nestRecoveryAsQr',
        'settings.nestRecoveryCopyOkHint', 'settings.nestRecoveryStore', 'settings.nestRecoveryRemoveTitle', 'qrScreen.saveAsImage', 'common.print',
        'settings.nestRecoveryRenewTitle', 'settings.nestRecoveryOldTitle', 'settings.nestRecoveryOldWordsTitle', 'settings.nestRecoveryNoOldTitle',
        'settings.nestRecoveryNoOldBody', 'settings.nestRecoveryWaitTitle', 'settings.nestRecoveryWithdraw', 'settings.nestRecoveryStoppedTitle',
        'settings.nestRecoveryRenewWrong', 'settings.nestRecoveryRenewWrongQr', 'settings.nestRecoveryRenewWaiting', 'settings.nestRecoveryRenewStopped',
      ]) {
        const text = i18n.t(k);
        if (!text || text === k) throw new Error(`no text for ${k}`);
      }
    });
  },
});

/**
 * 5561 (card 10 10.60, card 2 2.4.9): the notice „Dein Nest braucht deine
 * Aufmerksamkeit" as this device decides it — read only, nothing posted.
 * `decision`: a new un-hidden reason posts; the same again does not; a hidden
 * one closes; all gone closes and the announced set empties, so a returning
 * reason posts anew; a further new reason posts (replacing under the tag).
 * `tag`: one tag per Nest. `target`: the tap target names the Nest, reads back
 * the same through the target decoder, and lands on the Wolke; without a Nest
 * it is the Wolke. `switch`: the kind `nest` stands in this device's switches
 * (default on) and the gate answers for it. `words`: the title and the row stand.
 * 5562 (card 4 4.68, part 3): `target` also holds the wake kind `nest`'s coarse
 * target (the Wolke), `switch` the self-test's kind `nest` on its own switch,
 * `words` the closed-app line = the page's title, word for word.
 */
const nestNotice = scenarioOf({
  id: 'connection.nest-notice',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { nestNoticeDecision, nestNoticeTag } = await import('@/app/components/cloud/nest-notice');
    const { targetForNest, decodeNotificationTarget } = await import('@/app/lib/notification-tap');
    const { screenForTarget } = await import('@/app/lib/notification-start');
    const { loadNotifSettings, NOTIF_SETTINGS_DEFAULTS } = await import('@/app/lib/notif-settings');
    await ctx.step('decision', async () => {
      const first = nestNoticeDecision(['never:1.5'], [], []);
      if (!first.post || first.close || first.announced.join() !== 'never:1.5') throw new Error(`a new reason: ${JSON.stringify(first)}`);
      const again = nestNoticeDecision(['never:1.5'], [], first.announced);
      if (again.post || again.close) throw new Error(`the same reason again: ${JSON.stringify(again)}`);
      const hidden = nestNoticeDecision(['never:1.5'], ['never:1.5'], first.announced);
      if (hidden.post || !hidden.close) throw new Error(`a hidden reason: ${JSON.stringify(hidden)}`);
      const gone = nestNoticeDecision([], [], first.announced);
      if (gone.post || !gone.close || gone.announced.length) throw new Error(`reasons gone: ${JSON.stringify(gone)}`);
      const back = nestNoticeDecision(['never:1.5'], [], gone.announced);
      if (!back.post) throw new Error('a returning reason does not post anew');
      const more = nestNoticeDecision(['never:1.5', 'reboot'], [], first.announced);
      if (!more.post || more.announced.join() !== 'never:1.5,reboot') throw new Error(`a further reason: ${JSON.stringify(more)}`);
      const hiddenNew = nestNoticeDecision(['never:1.5', 'reboot'], ['never:1.5'], first.announced);
      if (!hiddenNew.post || hiddenNew.close) throw new Error('a new reason beside a hidden one does not post');
    });
    await ctx.step('tag', async () => {
      if (nestNoticeTag('n1') !== 'nest-attention-n1') throw new Error(`the tag is ${nestNoticeTag('n1')}`);
      if (nestNoticeTag('n1') === nestNoticeTag('n2')) throw new Error('two Nests share one tag');
    });
    await ctx.step('target', async () => {
      const t = targetForNest('dev-abc');
      if (JSON.stringify(t) !== '{"screen":"nest","nestId":"dev-abc"}') throw new Error(`the target is ${JSON.stringify(t)}`);
      const back = decodeNotificationTarget(JSON.stringify(t));
      if (JSON.stringify(back) !== JSON.stringify(t)) throw new Error(`read back as ${JSON.stringify(back)}`);
      const bare = decodeNotificationTarget({ screen: 'nest' });
      if (JSON.stringify(bare) !== '{"screen":"nest"}') throw new Error(`without a Nest: ${JSON.stringify(bare)}`);
      if (screenForTarget(t) !== 'cloud') throw new Error(`it lands on ${screenForTarget(t)}`);
      // 5562: the Nest's wake (kind `nest`) — the shell's coarse notice knows no Nest: the Wolke.
      const { targetForWakeupKind } = await import('@/app/lib/notification-target');
      const coarse = targetForWakeupKind('nest');
      if (JSON.stringify(coarse) !== '{"screen":"nest"}') throw new Error(`the wake kind nest leads to ${JSON.stringify(coarse)}`);
      if (screenForTarget(coarse!) !== 'cloud') throw new Error(`the wake kind nest lands on ${screenForTarget(coarse!)}`);
    });
    await ctx.step('switch', async () => {
      if (NOTIF_SETTINGS_DEFAULTS.nest !== true) throw new Error('the kind Nest is not on by default');
      if (typeof loadNotifSettings().nest !== 'boolean') throw new Error('the kind Nest is missing from this device\'s switches');
      const d = decideNotif('nest');
      if (typeof d.enabled !== 'boolean' || typeof d.show !== 'boolean') throw new Error('the gate does not answer for Nest');
      // 5562: the self-test can draw the kind `nest` on its own switch.
      const { TEST_NOTIFICATION_KINDS } = await import('@/app/lib/test-notification-kinds');
      const testKind = TEST_NOTIFICATION_KINDS.find((k) => k.kind === 'nest');
      if (!testKind || testKind.setting !== 'nest') throw new Error('the self-test does not know the kind nest');
    });
    await ctx.step('words', async () => {
      for (const key of ['cloud.nestPage.noticeTitle', 'settings.notifTypeNest']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      // 5562: the closed-app line of the wake kind `nest` is the page's own title, word for word.
      const { NOTIF_TEXT_TABLE } = await import('@/app/lib/notif-text-table');
      const line = NOTIF_TEXT_TABLE.wakeup_text_nest;
      if (line.i18n !== 'cloud.nestPage.noticeTitle') throw new Error(`the wake line reads ${line.i18n}`);
      if (i18n.t(line.i18n, { lng: 'de' }) !== line.de) throw new Error('the wake line\'s German differs from the page\'s');
    });
  },
});
/**
 * 5584 (card 10 10.74): the card „Anrufe über dein Nest" as this device
 * decides it — read only, nothing sent to a Nest. `view`: the line „Ja" only
 * while it runs with no closed port, „Wird eingerichtet …" while the updater
 * has not applied the choice, „Nein" otherwise; „Andere Ports" chosen for
 * non-default ports; the raw English error never shown (start / setup); a
 * Nest without updater locks the pills; the address sentence only while it
 * runs; a Nest before 1.44 (no `relay`) shows no card. `ports`: the box
 * „Ports für deinen Router" — three padded lines, the range with „–". `words`:
 * the card's texts stand.
 */
const nestRelay = scenarioOf({
  id: 'connection.nest-relay',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { relayView, relayPortLines } = await import('@/app/components/cloud/nest-state');
    const D = { port: 3478, tlsPort: 5349, minPort: 49152, maxPort: 49251 };
    const needs = [
      { port: '3478', protocol: 'udp+tcp', what: 'turn' },
      { port: '5349', protocol: 'tcp', what: 'turns' },
      { port: '49152-49251', protocol: 'udp', what: 'media' },
    ];
    const relay = (o: Record<string, unknown>) => ({
      relay: { installed: true, choice: 'use', ...D, defaults: true, needs, pending: false, running: true, through: true, reachable: null, closedPort: null, publicIp: '198.51.100.4', error: null, at: null, ...o },
    }) as never;
    await ctx.step('view', async () => {
      if (relayView({ version: '1.43' } as never) !== null) throw new Error('a Nest before 1.44 shows the card');
      const on = relayView(relay({}))!;
      if (on.state !== 'yes' || on.pill !== 'use' || on.error || on.locked || !on.showAddress) throw new Error(`running: ${JSON.stringify(on)}`);
      const pend = relayView(relay({ pending: true, running: false, through: false }))!;
      if (pend.state !== 'pending' || !pend.locked) throw new Error(`pending: ${JSON.stringify(pend)}`);
      const off = relayView(relay({ choice: 'off', running: false, through: false }))!;
      if (off.state !== 'no' || off.pill !== 'off' || off.showAddress) throw new Error(`off: ${JSON.stringify(off)}`);
      const other = relayView(relay({ port: 13478, defaults: false }))!;
      if (other.pill !== 'other') throw new Error(`other ports read as ${other.pill}`);
      const start = relayView(relay({ running: false, through: false, error: 'relay did not start' }))!;
      if (start.error !== 'start' || start.state !== 'no' || start.showAddress) throw new Error(`no start: ${JSON.stringify(start)}`);
      if (relayView(relay({ running: false, through: false, error: 'apt-get failed' }))!.error !== 'setup') throw new Error('another error is not „setup"');
      const closed = relayView(relay({ through: false, reachable: false, closedPort: 49152 }))!;
      if (closed.closedPort !== 49152 || closed.state !== 'no' || closed.showAddress) throw new Error(`closed port: ${JSON.stringify(closed)}`);
      const old = relayView(relay({ installed: false, pending: false, running: false, through: false }))!;
      if (!old.notInstalled || !old.locked || old.state !== 'no') throw new Error(`no updater: ${JSON.stringify(old)}`);
    });
    await ctx.step('ports', async () => {
      const tt = (k: string) => ({ 'cloud.nestPage.relayPortCalls': 'A', 'cloud.nestPage.relayPortCallsTls': 'B', 'cloud.nestPage.relayPortMedia': 'C' } as Record<string, string>)[k] ?? k;
      const box = relayPortLines(needs as never, tt);
      const want = ['3478         UDP/TCP  A', '5349         TCP      B', '49152–49251  UDP      C'].join('\n');
      if (box !== want) throw new Error(`the box reads ${JSON.stringify(box)}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'relayTitle', 'relayYes', 'relayNo', 'relayPending', 'relayError', 'relayErrorStart', 'relayErrorSetup', 'relayClosed',
        'relayNoUpdater', 'relayPortsIntro', 'relayPortsLabel', 'relayPortCalls', 'relayPortCallsTls', 'relayPortMedia',
        'relayUse', 'relayOff', 'relayOther', 'relayUseHint', 'relayOffHint', 'relayOtherHint', 'relayPortLabel',
        'relayTlsPortLabel', 'relayFromLabel', 'relayToLabel', 'relayApply', 'relayDefaults', 'relayBadPorts',
        'relayAddress', 'relayAddressNoIp', 'relaySaveFailed',
      ]) {
        const text = i18n.t(`cloud.nestPage.${key}`);
        if (!text || text === `cloud.nestPage.${key}`) throw new Error(`no text for cloud.nestPage.${key}`);
      }
    });
  },
});

/**
 * 3825k: link safety (card 2 2.4.47; its core part is card 7's `links`, 3825)
 * on this device's core — the browser's URL parse handed to the core's host
 * rule, the list-line reader, a small table built, finished and asked, and the
 * device's own overview read. Everything stays on the device: the switch is
 * not touched, nothing is downloaded or sent, the table is this run's own.
 */
const linkSafety = scenarioOf({
  id: 'connection.link-safety',
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce().toLowerCase();
    const bad = `boese-${nonce}.example`;
    const mal = `mal-${nonce}.example`;
    await ctx.step('host', async () => {
      const host = hostOfUrl(`https://WWW.${bad.toUpperCase()}:8443/pfad?x=1`);
      if (host !== bad) throw new Error(`the address reads as host ${JSON.stringify(host)}, not ${bad}`);
      if (hostOfUrl('mailto:jemand@example.org') !== null) throw new Error('a mail address gives a host');
      if (parseHostLine(`  WWW.${bad.toUpperCase()}  `) !== bad) throw new Error(`a list line reads as ${JSON.stringify(parseHostLine(`WWW.${bad}`))}`);
      for (const line of ['', '# Kopfzeile', '! Hinweis', 'localhost', `a b.example`]) {
        if (parseHostLine(line) !== null) throw new Error(`the line ${JSON.stringify(line)} counts as a host`);
      }
    });
    await ctx.step('table', async () => {
      const builder = createLinkListBuilder();
      const taken = builder.addLines([bad, '# Kopfzeile', `www.${mal}`, bad]);
      if (taken !== 3) throw new Error(`the builder took ${taken} of 3 host lines`);
      const index = builder.finish();
      if (index.count !== 2) throw new Error(`the table counts ${index.count} hosts, not 2`);
      if (!indexHasHost(index, normalizeHost(`www.${bad}`))) throw new Error(`${bad} is not found in the table`);
      if (!indexHasHost(index, normalizeHost(mal))) throw new Error(`${mal} is not found in the table`);
      if (indexHasHost(index, normalizeHost(`gut-${nonce}.example`))) throw new Error('a host not in the table is found');
    });
    await ctx.step('status', async () => {
      const status = getLinkSafetyStatus();
      const age = linkSafetyAgeDays();
      if (status.loaded !== (age !== null)) throw new Error(`the overview says loaded=${status.loaded}, the age reads ${age}`);
      if (age !== null && !(age >= 0)) throw new Error(`the lists are ${age} days old`);
      if (isLinkListed(`https://${bad}/`)) throw new Error(`the device's lists name the run's own host ${bad}`);
    });
  },
});

/**
 * 3824k: card 2's identity on this device's core — the START module (card
 * 0.134.5; the identity is read at boot and by the first screen, 3824). The
 * stored record is read through the core twice and must be the same text, with
 * a device id of the known shapes and never that id as its name (961); the
 * guardian fields read as a list of ids, and a guardian confirmed in the strict
 * reading (an explicit server yes) is confirmed in the shown one too;
 * the main-device election picks the oldest person device of a made-up list
 * (deviceId breaks a tie, a separated or storage device never counts) and its
 * order follows the same rule. Read only: nothing is written, nothing is sent.
 */
const DEVICE_ID = /^(?:[0-9a-f]{12}|[0-9a-f]{24}|AC-[0-9a-f]{2,4}(?:-[0-9a-f]{2,4})+)$/i;
const identityStart = scenarioOf({
  id: 'connection.identity-start',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('read', async () => {
      const id = loadIdentity();
      if (!id) throw new Error('auf diesem Gerät steht keine Identität');
      if (!DEVICE_ID.test(id.deviceId.trim())) throw new Error(`die Geräte-Kennung „${id.deviceId}“ hat keine bekannte Form`);
      if (id.displayName && id.displayName.trim() === id.deviceId.trim()) throw new Error('die Geräte-Kennung steht als Name in der Identität');
      if (typeof id.isMainDevice !== 'boolean') throw new Error('die Identität sagt nicht, ob dies das Hauptgerät ist');
      if (JSON.stringify(loadIdentity()) !== JSON.stringify(id)) throw new Error('die Identität liest sich beim zweiten Mal anders');
    });
    await ctx.step('guardians', async () => {
      const ids = getVerwalter();
      if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string' || !x)) throw new Error('die Verwalter lesen sich nicht als Liste von Kennungen');
      const lenient = hasConfirmedVerwalter();
      const strict = isVerwalterConfirmedByServer();
      if (typeof lenient !== 'boolean' || typeof strict !== 'boolean') throw new Error('die Bestätigung des Verwalters liest sich nicht als ja oder nein');
      // The strict reading counts only an explicit yes; the shown one also a missing field (1346, 1730u).
      if (strict && !lenient) throw new Error('streng bestätigt, in der Anzeige aber unbestätigt');
    });
    await ctx.step('main', async () => {
      const dev = (deviceId: string, createdAt: string, extra: Partial<LinkedDevice> = {}): LinkedDevice => ({
        deviceId, isSeparated: false, createdAt, lastSeenAt: createdAt, online: false, hasAttestation: false, ...extra,
      });
      const devices = [
        dev('b00000000000000000000002', '2026-01-02T08:00:00.000Z'),
        dev('a00000000000000000000009', '2026-01-01T08:00:00.000Z', { isSeparated: true }),
        dev('c00000000000000000000003', '2026-01-03T08:00:00.000Z'),
        dev('900000000000000000000001', '2025-12-01T08:00:00.000Z', { isStorageDevice: true }),
        dev('a00000000000000000000001', '2026-01-02T08:00:00.000Z'),
      ];
      const elected = electMainDeviceId(devices);
      if (elected !== 'a00000000000000000000001') throw new Error(`die Wahl fiel auf ${elected ?? 'keines'} statt auf das älteste Personen-Gerät`);
      const order = ownDeviceOrder(devices).join(' ');
      const want = 'a00000000000000000000001 b00000000000000000000002 c00000000000000000000003';
      if (order !== want) throw new Error(`die Reihenfolge ist „${order}“ statt „${want}“`);
      if (electMainDeviceId([]) !== null) throw new Error('aus einer leeren Liste wurde ein Hauptgerät gewählt');
    });
  },
});



/**
 * 4433ab (cards 0.1.117, 0.1.118): long lists on this device read and draw
 * only what is near — the hooks the moment tiles and the chats stand on,
 * driven in a list of their own that lies over the page unseen (opacity 0,
 * no pointer). Steps: `near` — of 300 tiles of 100 px in a scroll box of
 * 400 px only those within one box height read (`useNearView`, observed
 * against its own box); `sticky` — scrolled to tile 150 its neighbours read,
 * the first ones stay read, the far end does not; `tail` — a chat of 300
 * messages draws its newest 100, scrolled to the top it draws 100 more and
 * the message at the top edge stays where it was, a jump draws down to
 * message 3 (`useTailWindow`). Pure: nothing stored, nothing sent.
 */
const nearViewProbe = scenarioOf({
  id: 'connection.near-view',
  timeoutMs: 20_000,
  async run(ctx) {
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:0;top:0;width:320px;height:400px;overflow-y:auto;opacity:0;pointer-events:none;z-index:-1', { 'aria-hidden': 'true' });
    const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))));
    // 4708: on a busy phone the observer's answer and the re-render it wakes
    // can come later than two frames — wait for what is asked, up to 4 s,
    // then one more settle so late neighbours are counted too.
    const until = async (ok: () => boolean) => {
      const end = Date.now() + 4_000;
      await frames();
      while (!ok() && Date.now() < end) await frames();
      await frames();
    };
    try {
      const read = new Set<number>();
      const Tile = ({ i }: { i: number }) => {
        const [ref, near] = useNearView<HTMLDivElement>();
        if (near) read.add(i);
        return createElement('div', { ref, style: { height: 100 } });
      };
      const Tiles = () => createElement('div', null, Array.from({ length: 300 }, (_, i) => createElement(Tile, { key: i, i })));
      await ctx.step('near', async () => {
        flushSync(() => root.render(createElement(Tiles)));
        await until(() => read.has(0));
        const got = [...read].sort((a, b) => a - b);
        if (!got.includes(0)) throw new Error('die erste Kachel im Blick liest nicht');
        // 400 px in view and 400 px ahead: tiles 0–8; only the 4–5 in view would mean the margin is lost.
        if (got.length < 7 || got.length > 12) throw new Error(`${got.length} von 300 Kacheln lesen (erwartet: die im Blick und eine Kastenhöhe darunter, 7–12)`);
        if (got.includes(100)) throw new Error('eine weit entfernte Kachel liest schon');
      });
      await ctx.step('sticky', async () => {
        host.scrollTop = 150 * 100;
        await until(() => read.has(150));
        if (!read.has(150)) throw new Error('die Kachel im Blick liest nach dem Scrollen nicht');
        if (!read.has(0)) throw new Error('eine gelesene Kachel liest nicht mehr');
        if (read.has(250)) throw new Error('das ferne Ende liest schon');
      });
      await ctx.step('tail', async () => {
        flushSync(() => root.render(createElement('div')));
        host.scrollTop = 0;
        const items = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}` }));
        let api: ReturnType<typeof useTailWindow<{ id: string }>> | null = null;
        const Chat = () => {
          const ref = useRef<HTMLDivElement | null>(host as HTMLDivElement);
          const t = useTailWindow(items, 'probe', ref);
          api = t;
          return createElement('div', null,
            t.hiddenCount > 0 ? createElement('div', { ref: t.sentinelRef, style: { height: 1 } }) : null,
            t.shown.map((m) => createElement('div', { key: m.id, 'data-probe-msg': m.id, style: { height: 40 } })));
        };
        flushSync(() => root.render(createElement(Chat)));
        host.scrollTop = host.scrollHeight;
        await frames();
        const drawn = () => host.querySelectorAll('[data-probe-msg]').length;
        if (drawn() !== 100) throw new Error(`ein Chat mit 300 Nachrichten zeichnet ${drawn()} statt der neuesten 100`);
        host.scrollTop = 200;
        await new Promise((r) => requestAnimationFrame(r));
        const top = () => {
          const edge = host.getBoundingClientRect().top;
          for (const el of host.querySelectorAll<HTMLElement>('[data-probe-msg]')) {
            const r = el.getBoundingClientRect();
            if (r.bottom > edge + 1) return `${el.dataset.probeMsg}@${Math.round(r.top - edge)}`;
          }
          return '';
        };
        const before = top();
        await frames();
        if (drawn() < 200) throw new Error(`hochgescrollt zeichnet der Chat ${drawn()} statt 200`);
        if (top() !== before) throw new Error(`die Nachricht oben am Rand ist gesprungen (${before} → ${top()})`);
        if (!(api as unknown as { reveal: (id: string) => boolean }).reveal('m3')) throw new Error('Nachricht 3 galt nicht als verborgen');
        await frames();
        if (!host.querySelector('[data-probe-msg="m3"]')) throw new Error('der Sprung zu Nachricht 3 hat sie nicht gezeichnet');
      });
    } finally {
      done();
    }
  },
});


/**
 * 4433ae (card 0.1.116): the grey placeholder of a list that is still being
 * read, on this device — a list of its own, unseen over the page (opacity 0,
 * no pointer), whose read the scenario ends by hand. Steps: `quiet` — a read
 * that ends within 150 ms shows no placeholder at all; `grey` — a slower one
 * shows the grey rows (aria-busy, pulsing) and the list the instant it ends;
 * `late` — past 10 s the notice „Die Liste ist noch nicht gelesen." with
 * „Neu laden" stands instead, and the list replaces it when the read ends.
 * A busy device's timers fire late (4671): early is red, late within 5 s green.
 * Pure: nothing stored, nothing sent.
 */
/** 4671: how long a busy device may take past the 150 ms before the grey rows must stand. */
const READ_GREY_BOUND_MS = 5_000;
/** The card's own 150 ms (0.1.116) — not the hook's constant, so a hook that shows grey at once is caught. */
const CARD_GREY_AFTER_MS = 150;
const readingListProbe = scenarioOf({
  id: 'connection.reading-list',
  timeoutMs: 30_000,
  async run(ctx) {
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:0;top:0;width:320px;height:400px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1', { 'aria-hidden': 'true' });
    let setReading: (v: boolean) => void = () => {};
    const List = () => {
      const [reading, set] = useState(false);
      setReading = set;
      const phase = useReadPhase(reading);
      return reading
        ? (phase === 'idle' ? null : createElement(ReadingPlaceholder, { phase, shape: 'rows', count: 3 }))
        : createElement('div', { 'data-probe-list': '1' });
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const grey = () => host.querySelector('[data-reading-placeholder]');
    try {
      flushSync(() => root.render(createElement(List)));
      // 4671: a busy device (kind, Android) fires the 150 ms timer late — so
      // every step judges by when a thing appeared, not by what stands at a
      // fixed wall-clock moment: early is red, late within a bound is green.
      await ctx.step('quiet', async () => {
        let seenAfter = -1;
        let startedAt = 0;
        const obs = new MutationObserver(() => { if (seenAfter < 0 && grey()) seenAfter = performance.now() - startedAt; });
        obs.observe(host, { childList: true, subtree: true });
        startedAt = performance.now();
        flushSync(() => setReading(true));
        await wait(60);
        flushSync(() => setReading(false));
        await wait(250);
        obs.disconnect();
        if (seenAfter >= 0 && seenAfter < CARD_GREY_AFTER_MS) throw new Error(`ein Lesen unter 150 ms hat graue Zeilen gezeigt (nach ${Math.round(seenAfter)} ms)`);
      });
      await ctx.step('grey', async () => {
        const startedAt = performance.now();
        flushSync(() => setReading(true));
        let g = grey();
        while (!g && performance.now() - startedAt < READ_GREY_BOUND_MS) { await wait(20); g = grey(); }
        if (!g) throw new Error(`nach ${READ_GREY_BOUND_MS / 1000} s Lesen stehen keine grauen Zeilen`);
        if (g.getAttribute('aria-busy') !== 'true') throw new Error('die Liste sagt nicht aria-busy');
        if (!g.querySelector('.animate-pulse')) throw new Error('die grauen Zeilen pulsieren nicht');
        flushSync(() => setReading(false));
        if (grey() || !host.querySelector('[data-probe-list]')) throw new Error('nach dem Lesen steht nicht sofort die Liste');
      });
      await ctx.step('late', async () => {
        const title = i18n.t('common.readingLateTitle');
        const startedAt = performance.now();
        flushSync(() => setReading(true));
        let shownAfter = -1;
        while (performance.now() - startedAt < READ_LATE_AFTER_MS + READ_GREY_BOUND_MS) {
          await wait(100);
          if ((host.textContent ?? '').includes(title)) { shownAfter = performance.now() - startedAt; break; }
        }
        if (shownAfter < 0) throw new Error(`nach ${(READ_LATE_AFTER_MS + READ_GREY_BOUND_MS) / 1000} s steht der Hinweis nicht`);
        if (shownAfter < READ_LATE_AFTER_MS) throw new Error(`der Hinweis kam schon nach ${Math.round(shownAfter)} ms, nicht erst nach 10 s`);
        if (!host.querySelector('button')) throw new Error('der Hinweis hat keinen Knopf „Neu laden"');
        flushSync(() => setReading(false));
        if (!host.querySelector('[data-probe-list]')) throw new Error('das späte Ende ersetzt den Hinweis nicht');
      });
    } finally {
      done();
    }
  },
});

/**
 * 4433t (card 0.136, cover 4433): the probe „Ladezeiten" on every test device
 * without a hand on it. On the tester's order — never in the round, it moves
 * the app's own screens:
 *   kz-host action app dev-testauftrag <rolle> connection.load-times
 * It reads this page's start (paint, vault, core, usable — the last start of
 * the test app or its reload) and then, twice, opens Menschen, Kreis, the chat
 * with the longest history and Spaces the way a tap does, each followed by the
 * start screen, and takes each opening time as the probe writes it. Green when
 * every screen stood; the numbers travel as the result's figures (`metrics`,
 * read at CC's `/api/testgeraete/ladezeiten`). A screen that did not stand in
 * 30 s is null and named in the step that failed.
 */
const LOAD_TIMES_SCREEN_WAIT_MS = 30_000;
const LOAD_TIMES_SCREENS = [
  { key: 'menschen', screen: 'menschen' },
  { key: 'kreis', screen: 'kreis' },
  { key: 'chat', screen: 'chatConversation' },
  { key: 'spaces', screen: 'spaces' },
] as const;

function longestChatId(): string | null {
  let best: { id: string; n: number } | null = null;
  for (const c of loadPersistedChats()) {
    const n = loadHistory(c.roomId).length;
    if (!best || n > best.n) best = { id: c.id, n };
  }
  return best && best.n > 0 ? best.id : null;
}

const loadTimes = scenarioOf({
  id: 'connection.load-times',
  onOrder: true,
  timeoutMs: 6 * 60_000,
  async run(ctx) {
    const nav = testNavigator();
    if (!nav) throw new Error('kein Test-Wirt: die App reicht ihre Bildschirme nicht herein');
    await ctx.step('start', async () => {
      const b = bootTimes();
      ctx.figures?.({ paint: b.paint, vault: b.vault, core: b.core, usable: b.usable });
      if (b.usable === null) throw new Error('der Start ist auf dieser Seite nicht gemessen');
    });
    const chatId = longestChatId();
    ctx.figures?.({ chatMessages: chatId ? loadHistory(loadPersistedChats().find((c) => c.id === chatId)!.roomId).length : null });
    // From the start screen: a screen asked for while it already stands would never be written.
    const home = nextScreenTime('dashboard', 5_000);
    nav.open('dashboard');
    await home;
    const missing: string[] = [];
    for (const round of [1, 2] as const) {
      await ctx.step(`round${round}`, async () => {
        for (const { key, screen } of LOAD_TIMES_SCREENS) {
          if (ctx.signal.aborted) throw new Error('abgebrochen');
          const took = nextScreenTime(screen, LOAD_TIMES_SCREEN_WAIT_MS);
          if (key === 'chat') {
            if (!chatId || !nav.openChat(chatId)) { ctx.figures?.({ [`${key}${round}`]: null }); continue; }
          } else {
            nav.open(screen as TestScreen);
          }
          const ms = await took;
          ctx.figures?.({ [`${key}${round}`]: ms === null ? null : Math.round(ms) });
          if (ms === null) missing.push(`${key}${round}`);
          const back = nextScreenTime('dashboard', LOAD_TIMES_SCREEN_WAIT_MS);
          nav.open('dashboard');
          const backMs = await back;
          ctx.figures?.({ [`back${key}${round}`]: backMs === null ? null : Math.round(backMs) });
        }
        if (missing.length) throw new Error(`nicht in ${LOAD_TIMES_SCREEN_WAIT_MS / 1000} s gestanden: ${missing.join(', ')}`);
      });
    }
  },
});

/**
 * 3202br (2.4.53): the texts the page hands the closed-app paths (service
 * worker, Android shell) — every row has its German, what the page would push
 * now passes the receivers' own guard word for word, and that guard keeps its
 * German for what it must not take. A text the guard refused would leave that
 * notification German without a word anywhere.
 */
const notifTexts = scenarioOf({
  id: 'connection.notif-texts',
  async run(ctx) {
    const keys = Object.keys(NOTIF_TEXT_TABLE) as NotifTextKey[];
    await ctx.step('table', async () => {
      if (keys.length === 0) throw new Error('Tabelle leer');
      for (const k of keys) {
        const de = NOTIF_TEXT_DEFAULTS[k];
        if (!de?.trim()) throw new Error(`${k}: kein deutscher Text`);
        if (de.length > notifTextMax()) throw new Error(`${k}: deutscher Text länger als ${notifTextMax()}`);
      }
    });
    await ctx.step('current', async () => {
      const pushed = computeNotifTexts();
      const merged = mergeNotifTexts(pushed);
      const refused = (Object.keys(pushed) as NotifTextKey[]).filter((k) => merged[k] !== pushed[k]);
      if (refused.length) throw new Error(`Empfänger nähme nicht: ${refused.join(', ')} (Sprache ${i18n.language})`);
      if (i18n.language === 'de') {
        const missing = keys.filter((k) => !(k in pushed));
        if (missing.length) throw new Error(`auf Deutsch ohne Text: ${missing.join(', ')}`);
      }
    });
    await ctx.step('merge', async () => {
      const withArg = keys.find((k) => NOTIF_TEXT_DEFAULTS[k].includes('%1$s'));
      const plain = keys.find((k) => !NOTIF_TEXT_DEFAULTS[k].includes('%1$s'));
      if (!withArg || !plain) throw new Error('Tabelle ohne Text mit und ohne Platzhalter');
      const merged = mergeNotifTexts({
        [plain]: 'x'.repeat(notifTextMax() + 1),
        [withArg]: 'ohne Platzhalter',
        unknown_key: 'fremd',
      });
      if (merged[plain] !== NOTIF_TEXT_DEFAULTS[plain]) throw new Error('zu langer Text angenommen');
      if (merged[withArg] !== NOTIF_TEXT_DEFAULTS[withArg]) throw new Error('Text ohne %1$s angenommen');
      if ('unknown_key' in merged) throw new Error('unbekannter Schlüssel angenommen');
      const taken = mergeNotifTexts({ [plain]: 'Probe', [withArg]: 'Probe %1$s' });
      if (taken[plain] !== 'Probe' || taken[withArg] !== 'Probe %1$s') throw new Error('gültiger Text nicht angenommen');
    });
  },
});

/**
 * 3202br (4.17): what a short code of this device carries so the redeemer can
 * reach it (3202ab). A keystore device cannot open a blob sealed to its
 * identity key; its code carries the seal-key certificate, and a blob sealed
 * to that key opens here. A software device seals to its identity key.
 */
const sealCert = scenarioOf({
  id: 'connection.seal-cert',
  timeoutMs: 20_000,
  async run(ctx) {
    const identity = loadIdentity();
    if (!identity) throw new Error('kein Konto');
    const keystore = identity.keyType === 'android-keystore';
    const target = await ctx.step('cert', async () => {
      const cert = await ensureSealCert();
      if (keystore) {
        if (!cert) throw new Error('Keystore-Gerät ohne Siegel-Beglaubigung — ein Kurzcode könnte keinen tragen');
        const verified = await verifySealCert(identity.deviceId, identity.publicKeyJwk, cert);
        if (!verified) throw new Error('eigene Siegel-Beglaubigung hält der Prüfung nicht stand');
        return verified.jwk;
      }
      if (cert && !(await verifySealCert(identity.deviceId, identity.publicKeyJwk, cert))) {
        throw new Error('eigene Siegel-Beglaubigung hält der Prüfung nicht stand');
      }
      const key = await getOwnSealingKey(identity);
      if (!key) throw new Error('kein Schlüssel, an den gesiegelt werden kann');
      return key;
    });
    await ctx.step('seal', async () => {
      const probe = new TextEncoder().encode(`3202br ${Date.now()}`);
      const blob = await encryptForRecipient(identity.deviceId, target, probe.buffer as ArrayBuffer);
      const opening = getOpeningKey(identity);
      if (!opening) throw new Error('kein Schlüssel zum Öffnen');
      const back = new Uint8Array(await decryptFromSender(opening, identity.deviceId, blob));
      if (back.length !== probe.length || back.some((b, i) => b !== probe[i])) throw new Error('geöffneter Inhalt weicht ab');
    });
  },
});

/**
 * 3202br (0.35): the shared line's latch on a running device — open, no
 * failure, no notice; and the account watch (3202bb) holds nothing back once
 * the latch is open.
 */
const listenLatch = scenarioOf({
  id: 'connection.listen-latch',
  async run(ctx) {
    await ctx.step('open', async () => {
      if (!isListening()) throw new Error('Riegel zu — die gemeinsame Leitung hört nicht');
      const failure = listenLatchFailure();
      if (failure !== null) throw new Error(`Empfang gilt als gestört: ${failure}`);
      if (listenLatchReasonKeys() !== null) throw new Error('Hinweis „Nachrichten kommen gerade nicht an" stünde');
    });
    await ctx.step('held', async () => {
      holdListenLatchWatch();
      if (!isListening() || listenLatchFailure() !== null) throw new Error('Anhalten der Uhr hat den offenen Riegel verändert');
    });
  },
});

/**
 * 3202br (10.4): „Eigener PC" is offered only in the desktop shell, and there
 * the PC's cloud folder is read without any dialog (3202ax: the start opened
 * „Wolke-Ordner wählen" by itself).
 */
const pcFolder = scenarioOf({
  id: 'connection.pc-folder',
  timeoutMs: 10_000,
  async run(ctx) {
    const desktop = isDesktopShell();
    await ctx.step('offer', async () => {
      const offered = acceptedFolderProviders().includes('aregoland-desktop');
      if (offered !== desktop) throw new Error(desktop ? '„Eigener PC" fehlt in der Desktop-App' : '„Eigener PC" angeboten, obwohl keine Desktop-App');
    });
    await ctx.step('root', async () => {
      const root = await getRootFolder();
      if (!desktop && root !== null) throw new Error('Wolke-Ordner außerhalb der Desktop-App');
      if (root !== null && typeof root !== 'string') throw new Error('Wolke-Ordner ist kein Pfad');
    });
  },
});


/**
 * 5392c (10.2): the house cloud's provider chain lives at each top folder on
 * its own. `empty`: a fresh top folder starts without any provider, and two
 * folders of the same house never show each other's slots. `order`: a chain
 * just set keeps the input order as its positions. `secret`: its answer
 * carries no secret key or password. `offer`: S3 and WebDAV are offered,
 * „Eigener PC" only in the desktop shell. Read only: made-up house and folder
 * ids, nothing is stored.
 */
const providerChain = scenarioOf({
  id: 'connection.provider-chain',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const desktopShell = isDesktopShell();
    const space = `testlauf-${newNonce()}`;
    type Chain = { folder_id: string; providers: Array<{ position: number; provider: string; config: Record<string, unknown> }>; accepted_providers: string[] };
    const chainOf = (folderId: string): Chain => JSON.parse(queryCard<string>(CoreCard.Cloud, { houseApi: { q: 'chain', spaceId: space, folderId, desktopShell } }));
    const bound = [
      { provider: 'webdav', config: { url: 'https://testlauf.invalid/dav', username: 'testlauf', password: 'testlauf-geheim' } },
      { provider: 'custom-s3', config: { endpoint: 'https://testlauf.invalid', bucket: 'testlauf', accessKey: 'testlauf', secretKey: 'testlauf-geheim' } },
    ];
    const result = (): Chain => JSON.parse(queryCard<string>(CoreCard.Cloud, { houseApi: { q: 'chainResult', spaceId: space, folderId: 'testlauf-a', bound: JSON.stringify(bound), desktopShell } }));
    await ctx.step('empty', async () => {
      const a = chainOf('testlauf-a');
      const b = chainOf('testlauf-b');
      if (a.providers.length || b.providers.length) throw new Error('a new top folder already has a provider');
      if (a.folder_id !== 'testlauf-a' || b.folder_id !== 'testlauf-b') throw new Error('the chain names another folder');
    });
    await ctx.step('order', async () => {
      const got = result().providers.map((p) => `${p.position}:${p.provider}`).join(',');
      if (got !== '0:webdav,1:custom-s3') throw new Error(`order ${got}, not 0:webdav,1:custom-s3`);
    });
    await ctx.step('secret', async () => {
      const text = JSON.stringify(result());
      if (text.includes('testlauf-geheim')) throw new Error('the answer carries a password or secret key');
      if (!text.includes('testlauf.invalid')) throw new Error('the answer loses the provider address');
    });
    await ctx.step('offer', async () => {
      const offered = chainOf('testlauf-a').accepted_providers;
      if (!offered.includes('custom-s3') || !offered.includes('webdav')) throw new Error(`offered: ${offered.join(', ')}`);
      if (offered.includes('aregoland-desktop') !== desktopShell) throw new Error(desktopShell ? 'the desktop app lacks „Eigener PC"' : '„Eigener PC" offered outside the desktop app');
    });
  },
});

/**
 * 4873 (card 0.1.120): the column frame. How many columns a window holds
 * (n = min(levels, floor(width / 400), 3); one below 800 px), the last levels
 * shown, a dragged edge that moves width only between the two neighbours and
 * never below 400 px, a hidden column as a strip (never the last one), and the
 * memory that stays on this device. The stored value is put back as it was.
 */
const columnFrameScenario = scenarioOf({
  id: 'connection.column-frame',
  timeoutMs: 10_000,
  async run(ctx) {
    const before = readLocal(COLUMN_MEMORY_KEY);
    try {
      await ctx.step('count', async () => {
        const cases: Array<[number, number, number]> = [[390, 3, 1], [799, 3, 1], [800, 3, 2], [1199, 3, 2], [1200, 3, 3], [2400, 3, 3], [2400, 1, 1], [1600, 2, 2]];
        for (const [w, levels, want] of cases) {
          if (columnCount(w, levels) !== want) throw new Error(`${w} px with ${levels} levels gives ${columnCount(w, levels)} columns, not ${want}`);
        }
        const l = columnLayout(1000, ['a', 'b', 'c'], EMPTY_MEMORY);
        if (l.cells.map((c) => c.id).join() !== 'b,c') throw new Error(`a 1000 px window shows ${l.cells.map((c) => c.id).join()} instead of the last two levels`);
        if (l.template !== 'minmax(400px, 1fr) minmax(400px, 1fr)') throw new Error(`the columns are not equal: ${l.template}`);
      });
      await ctx.step('widths', async () => {
        const [a, b] = resizePair(1, 1, 500, 500, 300);
        if (Math.abs(a + b - 2) > 0.01) throw new Error('dragging changed more than the two neighbours');
        if (Math.abs(b / (a + b) * 1000 - 400) > 1) throw new Error(`the right neighbour fell below 400 px (${b})`);
        const [c, d] = resizePair(1, 1, 600, 600, -40);
        if (!(c < d)) throw new Error('an arrow to the left did not move the edge to the left');
      });
      await ctx.step('hidden', async () => {
        const mem = withHidden(withHidden(EMPTY_MEMORY, 'a', true), 'b', true);
        const l = columnLayout(1300, ['a', 'b'], mem);
        if (!l.cells[0].hidden || l.cells[1].hidden) throw new Error('the last visible column was hidden, or the first was not');
        if (!l.template.startsWith('44px ')) throw new Error(`a hidden column is not a 44 px strip: ${l.template}`);
        if (columnLayout(700, ['a', 'b'], mem).cells.some((c) => c.hidden)) throw new Error('a single column was hidden');
      });
      await ctx.step('memory', async () => {
        const reach = localKeyReach(COLUMN_MEMORY_KEY);
        if (!reach || !('stays' in reach) || reach.stays !== 'device') throw new Error('the column memory does not stay on this device');
        saveColumnMemory('tm-columns', { fr: { a: 1.5, b: 0.5 }, hidden: ['a'] });
        const m = loadColumnMemory('tm-columns');
        if (m.fr.a !== 1.5 || m.fr.b !== 0.5 || m.hidden.join() !== 'a') throw new Error(`stored ${JSON.stringify(m)}`);
        if (Object.keys(withEqualWidths(m).fr).length !== 0 || withEqualWidths(m).hidden.join() !== 'a') throw new Error('„all equal" did not drop only the widths');
        for (const key of ['columnFrame.hide', 'columnFrame.show', 'columnFrame.width']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
      });
    } finally {
      if (before === null) dropLocal(COLUMN_MEMORY_KEY);
      else writeLocal(COLUMN_MEMORY_KEY, before);
    }
  },
});

/**
 * 4953 (card 0.1.1 exception 8, 0.1.106 → 14.2): the module gears. Renders the
 * header off-screen in this device's bundle once per module and reads it: one
 * gear named „Kreis einstellen", „Haus einstellen", „Welt einstellen",
 * „Wolke einstellen", „Kochen einstellen", with its symbol, standing right
 * before the profile picture, and a tap reaches the module's settings; a
 * header without it has no gear. Then Kochen itself: its one gear stands in
 * the header, none in the bar under it. Pure: nothing of the person's is
 * written.
 */
const moduleGear = scenarioOf({
  id: 'connection.module-gear',
  timeoutMs: 10_000,
  async run(ctx) {
    const { default: AppHeader } = await import('@/app/components/AppHeader');
    const names: Record<ModuleGearId, string> = {
      kreis: 'Kreis einstellen', spaces: 'Haus einstellen', world: 'Welt einstellen', cloud: 'Wolke einstellen', cooking: 'Kochen einstellen',
    };
    const offScreen = () => {
      const { host: probe, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:390px;visibility:hidden');
      return { probe, root, done };
    };
    const nav = { onOpenProfile: () => {}, onOpenQRCode: () => {}, onOpenSettings: () => {} };
    await ctx.step('gears', async () => {
      for (const module of Object.keys(names) as ModuleGearId[]) {
        const { probe, root, done } = offScreen();
        try {
          let opened = 0;
          flushSync(() => root.render(createElement(AppHeader, {
            title: 'Prüfkopf', onBack: () => {}, ...nav, moduleGear: { module, onSettings: () => { opened += 1; } },
          })));
          const gears = [...probe.querySelectorAll('[data-module-gear]')];
          if (gears.length !== 1) throw new Error(`${module}: ${gears.length} Zahnräder im Kopf statt einem`);
          const gear = gears[0] as HTMLButtonElement;
          if (gear.getAttribute('aria-label') !== names[module]) throw new Error(`${module}: das Zahnrad heißt „${gear.getAttribute('aria-label')}" statt „${names[module]}"`);
          if (!gear.querySelector('svg')) throw new Error(`${module}: das Zahnrad hat kein Symbol`);
          const avatar = probe.querySelector('[data-app-menu="header"]');
          if (!avatar) throw new Error(`${module}: kein Profilbild im Kopf`);
          const buttons = [...probe.querySelectorAll('button')];
          const before = buttons[buttons.indexOf(avatar.closest('button') ?? (avatar as HTMLButtonElement)) - 1];
          if (before !== gear) throw new Error(`${module}: das Zahnrad steht nicht direkt vor dem Profilbild`);
          gear.click();
          if (opened !== 1) throw new Error(`${module}: ein Tipp auf das Zahnrad öffnet die Einstellungen nicht`);
        } finally { done(); }
      }
    });
    await ctx.step('none', async () => {
      const { probe, root, done } = offScreen();
      try {
        flushSync(() => root.render(createElement(AppHeader, { title: 'Prüfkopf', onBack: () => {}, ...nav })));
        if (probe.querySelector('[data-module-gear]')) throw new Error('ein Kopf ohne Zahnrad zeigt doch eins');
      } finally { done(); }
    });
    await ctx.step('cooking', async () => {
      // Kochen reads card 14 on mount; it lives in the cards module (5231).
      await whenCards();
      const { default: CookingScreen } = await import('@/app/components/CookingScreen');
      const { probe, root, done } = offScreen();
      probe.style.height = '800px';
      try {
        flushSync(() => root.render(createElement(CookingScreen, { onBack: () => {}, ...nav })));
        await new Promise((r) => setTimeout(r, 50));
        const gears = [...probe.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === names.cooking);
        if (gears.length !== 1) throw new Error(`Kochen zeigt ${gears.length} Zahnräder statt einem`);
        if (!gears[0].closest('header')) throw new Error('das Zahnrad von Kochen steht nicht im Kopf');
        if (!probe.querySelector('header [data-module-gear="cooking"]')) throw new Error('der Kopf von Kochen trägt sein Zahnrad nicht');
      } finally { done(); }
    });
  },
});

export const SCENARIO_CATALOG: readonly Scenario[] = [
  serverVersion,
  licencesList,
  account,
  lineProof,
  inboxLine,
  deviceVault,
  fskLevel,
  eudiWallet,
  appSettings,
  securitySettings,
  wakeSelf,
  wakeSealed,
  wakeStranger,
  supportOutside,
  privacyPage,
  rootHouse,
  rootNodePage,
  rootNodeCalendar,
  nodePairingCode,
  nestTakeover,
  houseLineCheck,
  nodeFramesLine,
  accentPainted,
  buttonNames,
  selectTouch,
  dialogCentre,
  buttonWrap,
  liveRegionProbe,
  updateReady,
  silentRestart,
  notifTexts,
  sealCert,
  listenLatch,
  pcFolder,
  providerChain,
  appCore,
  deliveryQueue,
  endedOrders,
  p2pFrames,
  syncHistory,
  meshPieces,
  keyRotationCard,
  diagnostics,
  callDiagnosticsSwitch,
  helpRequests,
  moneyPrices,
  moneyGiroCode,
  discoverCategories,
  nearViewProbe,
  readingListProbe,
  loadTimes,
  dashboard,
  startAfterRestart,
  diary,
  vault,
  pairingGuards,
  cooking,
  cookingForm,
  timetableSubjects,
  timetableChain,
  timetableCopy,
  absenceSickConsent,
  circleCore,
  houseSyncCore,
  cloudCore,
  cloudIndex,
  cloudPrivacy,
  deviceBack,
  nativeStore,
  folderHands,
  nestFolders,
  folderSyncRound,
  nestAtRest,
  nestMailPadded,
  nestGuestPlace,
  nestInvite,
  nestInviteAccept,
  nestPlaceRecovery,
  nestChildPlace,
  personVoucher,
  nestSignIn,
  notifPermission,
  notifSwitches,
  audioRoute,
  acceptWindow,
  relayStartSwitch,
  nestCallRelay,
  noContactAsk,
  callbackRequest,
  nativeTrailLive,
  cameraSwitch,
  screenShare,
  groupLive,
  groupSplit,
  nativeHandover,
  gpsPlaceName,
  hardwareKey,
  silentKeystore,
  vaultExtension,
  vaultMatch,
  sealKeyOpen,
  noDirectory,
  requestSwitch,
  strangerRules,
  swCallGate,
  peopleList,
  contactTabs,
  aboutCard,
  ownCode,
  ownAlId,
  anchorStart,
  restoreGroups,
  childAnchorGate,
  youngJoin,
  eudiSandbox,
  contacts,
  pairRooms,
  guardianTargets,
  guardianApprove,
  contactDetailShare,
  houseHeartbeat,
  houseDiscover,
  houseMirror,
  founderDevices,
  houseFamily,
  houseCall,
  houseTesthaus,
  houseTesthausPair,
  houseCallQuestions,
  familyChildSetup,
  familyGuardianRelay,
  guardianDelivery,
  childCalendarInvite,
  housePageText,
  houseMlsRemove,
  houseVersionSync,
  houseListDelete,
  houseSoftBlock,
  houseReports,
  houseRoleMatrix,
  houseLine,
  houseBooking,
  houseLeave,
  houseRoleGrant,
  houseCustomRoles,
  houseSettings,
  houseAttachmentStorage,
  houseMemberCleanup,
  houseMemberRemoveLabel,
  houseDeleteStages,
  menschenPages,
  dataDeletionProfile,
  houseFounderSide,
  connectionShareLink,
  familyRevokeCall,
  familySecondGuardian,
  houseMemberContinue,
  chatText,
  receiptQueue,
  readMark,
  backgroundFetch,
  incomingTransfer,
  signalQueues,
  picture,
  pictures,
  momentVideoCellular,
  momentAudio,
  momentCommentEmoji,
  momentCapture,
  momentCamera,
  chatCamera,
  voiceRecorders,
  kreisSettings,
  groupAttachment,
  phoneGallery,
  memberCopy,
  fileOrders,
  nestCarry,
  nestMailHeld,
  groupTimetable,
  timetableDay,
  timetableMonth,
  timetableSchoolBreaks,
  timetablePdfDates,
  timetablePhotos,
  groupAudienceScenario,
  groupCatchUpScenario,
  groupGiveUpScenario,
  groupRoundScenario,
  groupCreateScenario,
  costSplitScenario,
  pocketDepositScenario,
  groupAreasScenario,
  calendarInvite,
  reminder,
  labelRemove,
  taskBehindCap,
  taskFormRepeat,
  timesPerDay,
  taskDeadline,
  taskTurns,
  taskPlaces,
  houseTaskOwnScenario,
  taskWindow,
  eventPlaces,
  freeColour,
  colourEverywhere,
  groupViewers,
  alltagBar,
  alltagPills,
  weekDays,
  alltagSettings,
  alltagSettingsPages,
  pagePattern,
  alltagWheel,
  roomTasksCalendar,
  series,
  calendarMeals,
  shoppingHousehold,
  groupInvite,
  taskNudge,
  icsCore,
  wireGuard,
  taskInvites,
  timeBlocks,
  calendarOwnDevices,
  daySync,
  dayWidget,
  dayBirthdays,
  doneTasks,
  weekPlan,
  callScenario('accept', 'audio'),
  callScenario('reject', 'audio'),
  callScenario('accept', 'video'),
  groupCallAccept,
  world,
  worldSettings,
  nestView,
  nestDiag,
  nestOneCode,
  nestHome,
  argon2Measure,
  wrapRows,
  recoveryKeyPage,
  nestNotice,
  nestRelay,
  linkSafety,
  identityStart,
  columnFrameScenario,
  moduleGear,
];
