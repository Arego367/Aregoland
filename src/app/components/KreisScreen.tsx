import { appLocale } from "@/app/lib/clock-format";
import { saveStopped } from "./refusal-in-view";
import { AreaSettingsButton, AreaPage, DoneTaskCard, GroupEventsCard, GroupEventsPage, GroupTasksCard, GroupTasksPage, type ComingTaskEntry, type GroupEventEntry, type GroupTaskEntry } from "./GroupTasksArea";
import { TaskCard, useTaskCardActions, useTaskApprovalActions, useOwnIds, isFinishedForCard, taskBlockedHint } from "./DayView";
import { TaskApprovalReportDialog, TaskApprovalDecideDialog } from "./TaskApprovalDialogs";
import { comingFilterOf, EVENT_STAGE_DEFAULT, loadTaskPlaces, setGroupComingFilter, setGroupEventPlace, setGroupTaskPlace, TASK_PLACES_EVENT, TASKS_AT_ONCE_DEFAULT } from "@/app/lib/task-places";
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { isValidElement, lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import {
  Archive,
  AudioLines,
  Award,
  BookImage,
  Camera,
  Mic,
  Square,
  Lock,
  Search,
  SquareCheck,
  Tag,
  Baby,
  BarChart3,
  Check,
  ChevronRight,
  Download,
  EyeOff,
  FileAudio,
  X,
  GripVertical,
  Heart,
  Image as ImageIcon,
  Phone,
  Video,
  Link as LinkIcon,
  ListChecks,
  Loader2,
  LogOut,
  MessageCircle,
  Package,
  Pin,
  PiggyBank,
  Play,
  Plus,
  Settings2,
  SlidersHorizontal,
  ChevronDown,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Smile,
  Trash2,
  Unlink,
  UserCog,
  UsersRound,
  Wallet,
} from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import CollapsibleSection from "./CollapsibleSection";
import { FormGroup } from "./FormGroup";
import PeoplePart, { type PersonRow } from "./PeoplePart";
import AppMenu from "./AppMenu";
import VoicePlayer from "./VoicePlayer";
import CameraViewfinder from "./CameraViewfinder";
import { useCameraCapture, useCameraHere } from "@/app/hooks/use-camera-capture";
import ColumnFrame, { type ColumnLevel } from "./ColumnFrame";
import SectionTile from "./SectionTile";
import SettingRow from "./SettingRow";
import { SortableList, useSortableItem, moveItem } from "@/app/components/ui/DragDrop";
import NoticeBox from "./NoticeBox";
import Breadcrumb from "./Breadcrumb";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import StatusCard from "./StatusCard";
import { loadContacts } from "@/app/auth/contacts";
import { formatPlace, readPhotoCaptureInfo, sendablePlace, type PhotoCaptureInfo } from "@/app/lib/photo-capture-info";
import {
  addMomentPerson,
  addMomentTag,
  createMomentAlbum,
  idsWithPerson,
  idsWithTag,
  loadMomentLabelsState,
  markedPeople,
  momentAlbum,
  momentLabels,
  momentPlainTags,
  MOMENT_LABELS_EVENT,
  personKey,
  removeMomentPerson,
  removeMomentTag,
  searchMomentLabels,
  setNewMomentLabels,
  usedTags,
  type MomentPerson,
} from "@/app/lib/moment-labels";
import { hideMomentPerson, isMomentHidden, loadMomentsHidden, MOMENTS_HIDDEN_EVENT } from "@/app/lib/moment-hidden";
import {
  hideOnThisDay,
  loadOnThisDayHidden,
  loadOnThisDayOn,
  momentsOnThisDay,
  ON_THIS_DAY_EVENT,
  type OnThisDayHidden,
} from "@/app/lib/moment-on-this-day";
import {
  keepMomentKeepYear,
  MOMENT_KEEP_EVENT,
  OPEN_MOMENT_KEEP_EVENT,
  readMomentKeepNotice,
  runMomentKeepRound,
  stopMomentKeepRound,
  tendMomentKeep,
  type MomentKeepNotice,
} from "@/app/lib/moment-keep";
import RadioCardGroup from "./RadioCardGroup";
import ActionRow from "./ActionRow";
import EntityCard from "./EntityCard";
import NewGroupModal from "./NewGroupModal";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import Badge from "./Badge";
import { NewsBadge, AreaNewsMark } from "./KreisAreaNews";
import { KreisAreaNewsContext } from "@/app/lib/kreis-area-news-context";
import {
  loadKreisNews, takeKreisNews, pruneKreisNews, setKreisNewsViewing, KREIS_NEWS_KIDS,
  KREIS_NEWS_CHANGED_EVENT, KREIS_NEWS_LIVE_EVENT, KREIS_NEWS_AREA_LABEL, type KreisNewsArea, type KreisNewsLiveDetail,
} from "@/app/lib/kreis-news";
import TextField, { type TextFieldElement } from "./TextField";
import NumberField from "./NumberField";
// Derselbe Emoji-Wähler wie im Chat, nachgeladen erst beim ersten Antippen
// (4118) — siehe EmojiPicker.tsx, warum er nicht im Start-Bündel liegen darf.
const EmojiPicker = lazy(() => import("./EmojiPicker"));
import ProgressBar from "./ProgressBar";
import { MEDIA_SURFACE, MEDIA_SURFACE_HOVER, MediaLabel } from "./MediaOverlay";
import OnThisDayCaption from "./OnThisDayCaption";
import {
  AdaptiveSheet,
  ConfirmDialog,
  DialogTitle,
} from "./ui/AppDialog";
import InlineError from "./InlineError";
import GroupCallLiveCard, { GroupCallLiveLine } from "./GroupCallLiveCard";
import LiveRegion from "./LiveRegion";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { MOMENTS_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import { useDraft } from "@/app/hooks/use-draft";
import { useVoiceCapture } from "@/app/hooks/use-voice-capture";
import ContentLink from "@/app/components/ContentLink";
import { MissingAttachmentNotice, StorageCheckNotice } from "@/app/components/MissingMediaNotice";
import type { StorageReadFailure } from "@/app/lib/storage-read";
import { ImagePlaceholder } from "@/app/components/ImageWithFallback";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { useNearView } from "@/app/hooks/use-near-view";
import { useReadPhase } from "@/app/hooks/use-read-phase";
import ReadingPlaceholder from "@/app/components/ReadingPlaceholder";
import { placeholderCount, rememberedRows, rememberRows } from "@/app/lib/list-shape";
import { buildPersonIndex, countPersons } from "@/app/lib/person-identity";
import { toDateStr } from "@/app/lib/calendar-grid";
import { localImageSrc } from "@/app/lib/safe-image-src";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { circleSendingNames, readCircleGroupLines, readCircleGroupStates, readDeclinedAnswersOnTheirWay, type CircleGroupStates, type CircleSendingLine } from "@/app/lib/sending-read";
import { useSendingRead } from "@/app/hooks/use-sending-state";
import { giveUpCircleGroup, giveUpGroupInvite, resendCircleGroup } from "@/app/lib/sending-resend";
import { FoodOfferSheet, GroupFoodSection } from "./KreisFoodSection";
import { audienceOf, audienceRecipients } from "@/app/lib/item-audience";
import { FOOD_EVENT, announceFoodOffer, createFoodOffer, foodOfferCount, foodRecipeOf, loadFoodOffers, type FoodOffer } from "@/app/lib/food-offers";
import { bringItemsOf, type CircleEventPreset, type ShareRecipeDetail } from "@/app/lib/cooking-nav";
import { loadRecipes } from "@/app/lib/recipes";
import { showAppToast } from "@/app/lib/app-toast";
import { CircleObjectLine, GroupSendingWord } from "./SendingLine";
import { loadPersistedChats, CHATS_CHANGED_EVENT, type PersistedChat } from "@/app/lib/chats";
import { loadGroupMembers, subscribeGroupMembersChanged, type GroupMeta } from "@/app/lib/menschen-group-members";
import { circleTaskDone, inRound, splitRoundRows } from "@/app/lib/kreis-round";
import { idsOfItem } from "@/app/lib/identities/item-identity";
import { currentGroupId } from "@/app/lib/group-move";
import GroupIdentityEditor from "./GroupIdentityEditor";
import { groupMembershipEnded, membershipEndedSentence } from "@/app/lib/group-membership-ended";
import { dismissDoneGroupInvitation, dismissGroupInvitation, doneInvitationLine, groupAdmission, heldInvitationLine, loadDoneGroupInvitations, loadHeldGroupCreations, loadHeldGroupInvitations, HELD_GROUP_CREATIONS_EVENT, HELD_GROUP_INVITATIONS_EVENT } from "@/app/lib/group-guardian-admission";
import { groupInviteStatus, GROUP_INVITE_STATUS_EVENT } from "@/app/lib/group-invite-status";
import { dropUncheckableInvitation, loadUncheckableInvitations, UNCHECKABLE_INVITES_EVENT } from "@/app/lib/group-invite-uncheckable";
import { refusedGroupMoveFor, refusedGroupMoveLine, GROUP_MOVE_REFUSED_EVENT } from "@/app/lib/group-move-refused";
import { GROUP_EVENT_PENDING_EVENT } from "@/app/lib/group-event-pending";
import { withdrawGroupCreation } from "@/app/lib/group-create-request";
import { guardianName } from "@/app/lib/guardian-name";
import { GUARDIAN_DROP_NOTE_EVENT } from "@/app/lib/guardian-drop-note";
import { isGuardianDropShown } from "@/app/lib/guardian-drop";
import { loadInbox as loadProposalInbox } from "@/app/lib/calendar-proposals";
import { CHILD_ALIAS_MEMORY_EVENT } from "@/app/lib/child-alias-memory-sync";
import {
  loadPocketMoneyConfigs, getPocketMoneyConfig, setPocketMoneyConfig,
  liftPocketMoneyCarried, loadPocketMoneyRows, pocketMoneyBalanceCents,
  addPocketMoneyCorrection, type PocketMoneyLedgerRow,
  formatCents, POCKET_MONEY_EVENT,
  addPocketMoneyExpense, addPocketMoneyDeposit, addPocketMoneyRequest, resolvePocketMoneyRequest,
  markPocketMoneyPaid, confirmPocketMoneyReceived, loadPocketMoneyRequests, hasUnassignedPocketMoney,
  type PocketMoneyConfig, type PocketMoneyRhythm, type PocketMoneyEntry, type PocketMoneyRequest,
} from "@/app/lib/pocket-money";
import {
  getBudgetConfig, setBudgetConfig, listBudgetConfigs, listAllBudgetConfigs,
  migrateBudgetConfig, budgetBalanceCents, loadBudgetLedger, addBudgetExpense, removeBudgetExpense,
  announceBudgetItem, budgetCount, budgetSendingKey, BUDGET_EVENT,
  type BudgetConfig, type BudgetEntry, type BudgetRhythm,
} from "@/app/lib/group-budget";
import { getFamilyRound, FAMILY_ROUND_EVENT } from "@/app/lib/family-round";
import { isSenderAccountProven, taskViewOnly } from "@/app/lib/task-invitations";
import { groupOwnership } from "@/app/lib/group-ownership";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { primeOwnFounderActor } from "@/app/lib/group-actor-proof";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { familyRewardBalance, todayLocalDay as familyRewardToday, FAMILY_REWARD_EVENT } from "@/app/lib/family-rewards";
import { isLegacyFamilyGroupId } from "@/app/lib/room-id";
import {
  GROUP_AREAS_EVENT,
  visibleGroupAreas,
  enabledGroupAreas,
  setGroupAreaEnabled,
  setGroupAreaHidden,
  hiddenGroupAreas,
  announceGroupAreaConfig,
  groupAreaOrder,
  setGroupAreaOrder,
  resetGroupAreaOrder,
  isDefaultGroupAreaOrder,
  type GroupAreaKey,
} from "@/app/lib/group-areas";
import GroupTimetableSection from "@/app/components/GroupTimetableSection";
import GroupTimetablePage, { type TimetablePageOpen } from "@/app/components/GroupTimetablePage";
import {
  TIMETABLE_EVENT,
  heutigerTag,
  loadTimetablePlans,
  schoolDayOf,
  showTimetablePlan,
  timetableCopyDraft,
  timetablePlanCount,
  announceTimetablePlan,
  mayChangeTimetable,
  timetableEditMode,
  timetableEditorIds,
  type TimetablePlan,
} from "@/app/lib/group-timetable";
import {
  PINBOARD_EVENT,
  loadPinboardEntries,
  pinboardCount,
  addOwnPinboardEntry,
  removeOwnPinboardEntry,
  announcePinboardEntry,
  safePinboardLink,
  type PinboardEntry,
} from "@/app/lib/pinboard";
import {
  BRING_EVENT,
  loadBringLists,
  bringListCount,
  createBringList,
  addBringItem,
  setBringClaim,
  removeBringItem,
  removeBringList,
  announceBringList,
  type BringList,
} from "@/app/lib/bring-list";
import {
  POLL_EVENT,
  loadPolls,
  pollCount,
  createPoll,
  castVote,
  removePoll,
  announcePoll,
  isPollClosed,
  optionVoteCount,
  pollVoterCount,
  optionVoterNames,
  myPollChoice,
  type Poll,
} from "@/app/lib/poll";
import {
  COST_EVENT,
  loadExpenses,
  costCount,
  claimedSettlements,
  createExpense,
  removeExpense,
  claimSettlement,
  confirmSettlement,
  removeSettlement,
  computeDebts,
  costStoredName,
  announceCostItem,
  MAX_COST_CENTS,
  MAX_COST_SHARES,
  type Expense,
  type CostParticipant,
} from "@/app/lib/cost-split";
import {
  ATTACHMENT_EVENT,
  putAttachment,
  announceAttachment,
  newAttachmentId,
} from "@/app/lib/group-attachments";
import ChoicePills from "./ChoicePills";
import Toggle from "./Toggle";
import { getVerwalter, loadIdentity, type UserIdentity } from "@/app/auth/identity";
import { loadLinkedChildPersons, type CachedLinkedChild } from "@/app/lib/guardian-children";
import { resolveGroupSenderName, resolveSenderDisplayName, ownDisplayName, ownShareableName, ownShareableNameAs, resolveKnownShareableName, resolveMemberName, resolveKnownMemberName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { kreisDeviceId, kreisIdentity, kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { getIdentity } from "@/app/lib/identities/registry";
import { isDeviceId } from "@/app/auth/crypto";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { loadInvitations } from "@/app/lib/calendar-invitations";
import { durationMinutesOf, eventDatesInRange, fromMinutes, toMinutes } from "@/app/lib/event-span";
import { loadTasks, loadTaskLists, expandTaskOccurrences, keepRevokedTask, deleteRevokedTask, isContentLockedFor, removeTask, doneTaskDeletable, taskDeleteAsksOthers, isTaskVisible, ownMemberIndex } from "@/app/lib/tasks";
import { parseRRule } from "@/app/lib/rrule";
import type { CalendarEvent, Task, TaskList, TimeBlock } from "@/app/types";
import type { WaitingReport } from "@/app/lib/tasks";
import {
  MOMENTS_EVENT,
  readArchivedMomentsOfActiveProfile,
  readArchivedMomentNow,
  setOwnArchivedMomentHeart,
  addOwnArchivedMomentComment,
  removeArchivedMomentLocal,
  activeHearts,
  addOwnMoment,
  addOwnMomentComment,
  assignMissingMomentGroupIds,
  momentsStorageFailure,
  revetClaimedMomentGroups,
  type MomentBlocked,
  compressPhotoToDataUrl,
  dropMomentFromPending,
  isMomentRemoved,
  readMomentMediaUrl,
  loadMoments,
  momentHasMedia,
  momentMediaKind,
  askMomentMedia,
  readMomentSmallUrl,
  isMomentOriginalInCloud,
  fetchMomentOriginalFromCloud,
  mayModerateMoment,
  moderationGroupIdOf,
  removeMomentLocal,
  setOwnMomentHeart,
  type Moment,
} from "@/app/lib/moments";
import { stripMediaMetadata } from "@/app/lib/media-metadata";
import { momentPickKind, withPickedFileMime } from "@/app/lib/picked-file-type";
import { isUsableDuration, resolveMediaDuration } from "@/app/lib/media-duration";
import { MOMENT_MEDIA_STORED_EVENT } from "@/app/lib/moment-media";
import { loadGiveTags, loadKeepSmallDefault, loadSendPlaceDefault, loadTakeTags, MOMENT_MEDIA_ASK_EVENT, MOMENT_MEDIA_PROGRESS_EVENT, momentMediaNumbers } from "@/app/lib/moment-media-receive";
import { isOnCellular } from "@/app/lib/network-type";
import { formatBytes } from "@/app/lib/storage-limit";
import type { MomentRevokeMessage } from "@/app/lib/p2p-manager";
import { getAccountRoster } from "@/app/lib/account-devices";
import { areChildRoomLikesBlocked, isChildLocked, isChildAccount } from "@/app/lib/child-lock";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";

/**
 * Kreis — privater Raum für Familie & enge Freunde (Variante B „Kreis-Karten").
 * Jede Kreis-Karte ist zuklappbar; ein Kreis bündelt Mitglieder, Gruppen-Chats,
 * Momente (privater Feed), Termine, Aufgaben, geteilte Listen und Gruppen-Anruf.
 *
 * Alle Bereiche arbeiten auf echten Daten; Personen werden über den
 * Personen-Index zusammengefasst (Card „11 Circle Module.md").
 */

/**
 * Ziel eines Taps auf eine Zeile der Gruppen-Karte. Die Zeile verspricht „Termin
 * … öffnen" — also führt sie zum EINTRAG, nicht bloß in den Kalender: der Tap
 * landete früher im Alltag von HEUTE, und ein Termin an einem anderen Tag war
 * damit über die Gruppe gar nicht mehr erreichbar (Support: „wenn ein Termin
 * nicht an mich zugewiesen ist, kann ich das nicht mehr anklicken").
 * `day` ist der Sammel-Sprung von „+N weitere": Tag aufschlagen, kein Detail.
 */
export type CircleOpenTarget =
  | { kind: "event"; eventId: string; date: string; edit?: true }
  | { kind: "task"; taskId: string; date?: string }
  | { kind: "list"; listId: string }
  | { kind: "day"; date: string };

/** Kommender Kreis-Termin (echt): eigener Termin oder empfangene Einladung. */
interface CircleEventItem {
  key: string;
  /** Kalender-Kennung zum Aufschlagen: eigener Termin `ev.id`, Einladung `invite-<id>`. */
  eventId: string;
  title: string;
  /** Nächstes Vorkommen (Serien expandiert), YYYY-MM-DD. */
  date: string;
  startTime: string;
  /** 5003 (0.1.121): until when, from the duration („15:00 – 16:00", as Alltag's Tag list). */
  endTime: string;
  /** 5003: all-day — the row reads „Ganztägig" instead of a time. */
  allDay: boolean;
  /**
   * 4220r: the people the entry names besides me (its owner, its invited and
   * its viewers) — the row's chip is built from them against the group
   * (`audienceTag`). Until 4220r every row read „Alle“, whoever it was for.
   */
  people: string[];
  /** 3336 (5.66): nur für andere gestellt — steht in keinem eigenen Kalender, nur hier. */
  onlyHere?: boolean;
}

/** Geteilte Kreis-Aufgabe (echt) mit Beteiligten-Zusammenfassung. */
interface CircleTaskItem {
  key: string;
  /** Aufgaben-Kennung zum Aufschlagen (Alltag-Editor). */
  taskId: string;
  title: string;
  done: boolean;
  dueDate: string;
  /**
   * 4220r: the people the entry names besides me (its owner, its invited and
   * its viewers) — the row's chip is built from them against the group
   * (`audienceTag`). Until 4220r every row read „Alle“, whoever it was for.
   */
  people: string[];
}

/** Deterministischer Palette-Soft-Ton je Person (Initialen-Blase ohne Profilbild). */
const AVATAR_TONES = [
  "bg-icon-amber-soft text-icon-amber",
  "bg-icon-green-soft text-icon-green",
  "bg-icon-teal-soft text-icon-teal",
  "bg-icon-cyan-soft text-icon-cyan",
  "bg-icon-blue-soft text-icon-blue",
  "bg-icon-indigo-soft text-icon-indigo",
  "bg-icon-violet-soft text-icon-violet",
  "bg-icon-pink-soft text-icon-pink",
] as const;

function toneForId(id: string): string {
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum = (sum + id.charCodeAt(i)) % 997;
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

interface KreisScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  /** 4953f: the gear on the Kreis list — Einstellungen › Kreis. */
  onOpenKreisSettings: () => void;
  onOpenHelp?: () => void;
  /** Eingeloggte Identität — ohne sie gibt es keine Gruppen-Erstellung. */
  identity: UserIdentity | null;
  /** Öffnet den echten Gruppen-Chat (App-Level `openChat`). */
  onOpenGroupChat: (chat: PersistedChat) => void;
  /** Öffnet den normalen 1:1-Chat mit einer Person (Kind/Verwalter) — derselbe
   *  Chat wie in Menschen auf die Person tippen (kein separater Raum). */
  onOpenPersonChat: (deviceId: string, displayName: string) => void;
  /** Nach dem Anlegen: P2P-Einladung + Chat öffnen (gleicher Pfad wie in Menschen). */
  onGroupCreated: (groupId: string) => void;
  /**
   * 2038: „Erneut senden" an der Zeile im Zustand `stopped` — DIESELBE Gruppe
   * noch einmal vollständig ankündigen. `false` = es ist nichts hinausgegangen,
   * dann sagt die Zeile es (**P14**).
   */
  onRetryInvite: (groupId: string) => Promise<boolean>;
  /**
   * Öffnet das Gruppen-Profil (Mitglieder aufnehmen/entfernen, umbenennen).
   *
   * 1597: Die Gruppe entsteht hier und lebt hier — die Mitglieder-Verwaltung lag
   * aber ausschließlich hinter einem unbeschrifteten Tipp auf den Chat-Kopf.
   * Wer im Kreis „Gruppe verwalten" öffnete, fand Bereichs-Schalter und
   * „Gruppe entfernen" und schloss daraus, dass es die Mitglieder-Verwaltung
   * nicht gibt — im Wortlaut von Aras: „Die gibt es gar nicht, nicht mal Liste
   * von Mitgliedern oder so."
   */
  onOpenGroupProfile: (groupId: string) => void;
  /** Öffnet den Kalender. Mit Ziel schlägt er den angetippten Eintrag auf
   *  (Termin-Detail bzw. Aufgaben-/Listen-Editor), ohne Ziel nur den Alltag. */
  /** 4220r: `groupId` = tapped in that group's window — closing the entry goes back there (11.29). */
  onOpenCalendar: (target?: CircleOpenTarget, groupId?: string) => void;
  /** „+ Termin" im Kreis: Kalender öffnen + Termin-Maske mit diesen Eingeladenen
   *  vorbelegen. `includeSelf` = stehe ich selbst mit drin (5.66). `groupId` =
   *  die Gruppen-Karte, aus der es losging — dorthin geht es danach zurück. */
  /** `preset`: Kochen's „Zum Essen einladen" — title, day and time stand in the form already. */
  onCreateCircleEvent: (inviteeIds: string[], includeSelf: boolean, groupId: string, preset?: CircleEventPreset) => void;
  /** „+ Aufgabe" im Kreis: Kalender öffnen + Aufgaben-Editor mit diesen Mitgliedern vorbelegen. */
  onCreateCircleTask: (memberIds: string[], includeSelf: boolean, groupId: string) => void;
  /** „+ Liste" im Kreis: Kalender öffnen + Listen-Editor mit diesen Mitgliedern vorbelegen. */
  onCreateCircleList: (memberIds: string[], includeSelf: boolean, groupId: string) => void;
  /** Rückkehr aus dem Alltag: diese Gruppen-Karte steht beim Aufbau wieder offen
   *  und wird ins Bild gescrollt — der Nutzer sieht dasselbe wie beim Verlassen.
   *  Gilt nur für diesen einen Aufbau, danach `onInitialOpenGroupConsumed`. */
  initialOpenGroupId?: string | null;
  onInitialOpenGroupConsumed?: () => void;
  /** 3454: open the children window (a notification tap that meant it). */
  initialOpenKids?: boolean;
  onInitialOpenKidsConsumed?: () => void;
  /** 0.1.107: Kochen's „In einer Gruppe anbieten" — open this group with the offer sheet on this recipe. */
  initialFoodOffer?: { groupId: string; recipeId: string } | null;
  onInitialFoodOfferConsumed?: () => void;
  /** 0.1.106: Kochen's „Zeigen, was ich koche" / „Rezept schicken" / „Zum Essen einladen" — carried out in this group. */
  initialRecipeShare?: ShareRecipeDetail | null;
  onInitialRecipeShareConsumed?: () => void;
  /** 0.1.106: the invitation to eat is saved — its „Wer bringt was" list goes into the group now. */
  /** `invitees`: the saved invitation's invitee devices — the list goes to them only (4115t). */
  initialBringList?: { groupId: string; title: string; items: string[]; invitees?: string[] } | null;
  onInitialBringListConsumed?: () => void;
  /** 4114: which group card stands open — back from a screen opened here opens it again. */
  onOpenGroupChange?: (groupId: string | null) => void;
  /** „Verwalten" am Kind: Einstellungen direkt im Familie-Untermenü öffnen. */
  onManageChildren: (childId?: string) => void;
  /** „+ Kind hinzufügen": bestehender QR-Verknüpfungs-Flow (Kind-Code zeigen). */
  onAddChild: () => void;
  /** Öffnet „Familie & Kinder" ohne Vorauswahl — der normale Einstieg im Kreis. */
  onOpenFamily: () => void;
  /** Kind-Konto: „Elternteil verknüpfen" — öffnet die Familie-Sicht mit dem
   *  Verwalter-Verknüpfungs-Flow (Scan + Code). Für ein Kind der einzige
   *  Einstieg, seit 609cm die Settings-„Familie"-Zeile entfiel. */
  onLinkGuardian: () => void;
  /**
   * Gruppen-Anruf (11.12): Kreis-Karte ruft ihre Mitglieder an (Mesh bis 8).
   * Rückgabe: `null` = läuft, sonst der GRUND, warum nicht; endet der Anruf erst
   * während des Wartens, kommt der Grund über `onLateReason` (1966ae).
   */
  onStartGroupCall: (
    args: { memberDeviceIds: string[]; contextName: string; mediaType: "audio" | "video"; groupId?: string },
    onLateReason: (reason: string) => void,
  ) => string | null;
  /**
   * 5042 (11.12): join the group's call that runs without me („Beitreten").
   * `withCamera` false in a video call = „Nur mit Ton". `null` = joining,
   * else the reason, shown on the card.
   */
  onJoinGroupCall: (groupId: string, withCamera: boolean) => string | null;
  /** „Gruppe entfernen" (11.26): `left`-Event an die Mitglieder + die eine
   *  Aufräum-Stelle. App.tsx hält beides, weil der Fanout dort lebt. */
  onRemoveGroup: (groupId: string) => void;
  /** 2950s: the owner changed name or picture in „Gruppe verwalten" — App.tsx
   *  updates the chat row and sends `meta_updated`, as from the group profile. */
  onGroupMetaUpdated?: (meta: GroupMeta) => void;
}

/**
 * Alle Gruppen-Chats des Kreises. 2950h: das `system`-Flag (Safe-Space) zählt
 * hier nicht mehr — nichts erzeugt es, und von außen gesetzt hätte es eine
 * Gruppe aus dem Kreis verschwinden lassen.
 */
/** 4698: an area's name, for its page title and its „ausblenden". */
const AREA_LABEL_KEY: Record<GroupAreaKey, string> = {
  events: "kreis.areaEvents",
  tasks: "kreis.areaTasks",
  lists: "kreis.areaLists",
  moments: "kreis.areaMoments",
  pinboard: "kreis.areaPinboard",
  costs: "kreis.areaCosts",
  budget: "kreis.areaBudget",
  polls: "kreis.areaPolls",
  bring: "kreis.areaBring",
  food: "kreis.areaFood",
  timetable: "kreis.areaTimetable",
};
const NO_TIME_BLOCKS = new Map<string, TimeBlock>();
/** 5310: a „Kommend" card has no buttons — its handlers are never called. */
const NO_TASK_ACTION = () => {};

function loadKreisGroupChats(): PersistedChat[] {
  // 3301 (H5c): a hidden identity's groups stay out until it is shown again (CEO 3301t).
  return loadPersistedChats().filter((c) => c.isGroup && !isHiddenConversation(c));
}

/**
 * 2950f: a date that came over the wire (a moment's `createdAt`, an invitation's
 * day) may be anything; `Intl` throws a RangeError on an invalid one and takes
 * the whole screen with it. An unreadable date writes nothing.
 */
function formatWireDate(value: string | number | Date, options: Intl.DateTimeFormatOptions): string {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(appLocale(), options).format(d);
}

/** 2950f: an amount example for a money field, in the app language („2,50" / „2.50"). */
function amountExample(n: number): string {
  return new Intl.NumberFormat(appLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(n);
}

/** 2950f: a day of the month as the app language writes it („1." in German, „1" in English). */
function dayOfMonthLabel(day: string): string {
  return formatWireDate(new Date(2000, 0, Number(day)), { day: "numeric" }) || day;
}

const EMPTY_CIRCLE_GROUP_STATES: CircleGroupStates = { states: new Map(), nextChangeAt: null };
const EMPTY_CIRCLE_GROUP_LINES: { lines: Map<string, CircleSendingLine[]>; nextChangeAt: number | null } = { lines: new Map(), nextChangeAt: null };

/** 4699aj: the area page open when Kreis was left for Alltag (one per app run). */
let rememberedAreaPage: { groupId: string; area: GroupAreaKey } | null = null;

export default function KreisScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenKreisSettings, onOpenHelp, identity, onOpenGroupChat, onOpenPersonChat, onGroupCreated, onRetryInvite, onOpenGroupProfile, onOpenCalendar, onCreateCircleEvent, onCreateCircleTask, onCreateCircleList, onManageChildren, onAddChild, onOpenFamily, onLinkGuardian, onStartGroupCall, onJoinGroupCall, onRemoveGroup, onGroupMetaUpdated, initialOpenGroupId = null, onInitialOpenGroupConsumed, initialOpenKids = false, onInitialOpenKidsConsumed, initialFoodOffer = null, onInitialFoodOfferConsumed, initialRecipeShare = null, onInitialRecipeShareConsumed, initialBringList = null, onInitialBringListConsumed, onOpenGroupChange }: KreisScreenProps) {
  const { t } = useTranslation();
  // 3110: „Kinder" / „Deine Familie" öffnet als eigenes Fenster.
  const [kidsWindowOpen, setKidsWindowOpen] = useState(false);

  // Echte Menschen-Einträge (Personen zusammengefasst, Kind-Sperre gefiltert)
  // plus Personen-Index + Kontakt-IDs — als EIN Schnappschuss, neu geladen bei
  // jeder Kontakt- oder Zuordnungs-Änderung (auch ferngesynct).
  const loadSnapshot = () => ({
    groupChats: loadKreisGroupChats(),
    // ANZEIGE (1500): Namen, Faltung, Zuordnung — eine falsche Faltung ist hier
    // ärgerlich, nicht gefährlich. Aus diesem Index entsteht seit 1648g KEIN
    // Sende-Ziel mehr; wer eines braucht, nimmt `deliveryIndex` daneben.
    personIndex: buildPersonIndex({
      provenOnly: false,
      claimsOk: "Kreis-Karte: reine Anzeige \u2014 eine falsche Faltung ist \u00e4rgerlich, nicht gef\u00e4hrlich",
    }),
    // ZUSTELLUNG (1648g): dieselbe Frage, aber nur aus belegten Quellen. Kein
    // Schalter, kein Rückfall — geht ein Gerät hier nicht auf, bekommt es
    // nichts, statt auf einer Behauptung zugestellt zu werden (**S13**).
    deliveryIndex: buildDeliveryIndex(),
    // 1730o: Anlegen fragt dieselbe Frage wie das Aufgenommen-werden.
    groupAdmission: groupAdmission(),
    // Anlege-Wünsche, die auf das Ja des Verwalters warten — sie sind KEINE
    // Gruppen und stehen darum nicht in `groupChats`.
    heldCreations: loadHeldGroupCreations(),
    // 1950: Einladungen, die angekommen sind und auf eine Entscheidung warten.
    // Auch sie sind KEINE Gruppen. Vorher standen sie nirgends — beim Urteil
    // `guardian` wusste nur der Verwalter davon, beim Urteil `none` niemand.
    heldInvitations: loadHeldGroupInvitations(),
    // 2170 (card 0.1.87): invitations that were applied and produced no group.
    // One identifier each and nothing else — no name to show, ever.
    doneInvitations: loadDoneGroupInvitations(),
    // 2038: Einladungen, die dieses Gerät nicht PRÜFEN konnte (Uhren-Versatz).
    // Auch sie sind keine Gruppen; bis 2038 stand hier gar nichts und die
    // Eingeladene erfuhr nie, dass jemand sie eingeladen hatte.
    uncheckableInvites: loadUncheckableInvitations(),
    events: loadCalendarEvents(),
    invitations: loadInvitations(),
    tasks: loadTasks(),
    taskLists: loadTaskLists(),
    moments: loadMoments(),
    // Offene Terminvorschläge der Kinder (Verwalter-Posteingang, 11.13).
    proposalInbox: loadProposalInbox(),
    // Taschengeld-Einstellungen (11.14) — Kassenbuch liest die Sektion direkt.
    pocketConfigs: loadPocketMoneyConfigs(),
    // Kind-Gate wie im Haus (Engagement-Metrik): Herzen erst nach Freigabe.
    likesBlocked: areChildRoomLikesBlocked(),
    // Kinder-Bereich: Verwalter sehen ihre verknüpften Kinder, ein Kind-Konto
    // seinen eigenen geschützten Bereich mit seinen Verwaltern.
    // 941F: Ein Eintrag je KIND, nicht je Gerät. `loadLinkedChildren()` liefert
    // eine Zeile pro Gerät — daraus gezeichnet erschien ein Kind mit zwei
    // Geräten als zwei Kinder, beide mit derselben AL-ID (Aras' Befund).
    children: loadLinkedChildPersons(),
    isChild: isChildAccount(),
    // 1950: Kind-Konto auf 0/6. Entscheidet NICHT, ob die wartende Einladung
    // steht — nur, ob ihr mitgereister Text dabei auf dem Schirm landet.
    childLocked: isChildLocked(),
    guardians: isChildAccount() ? getVerwalter() : [],
    // 1725 (Karte 0.1.91): Dieses Gerät hat einen Verwalter, den der Server
    // nennt, mangels Anker nicht übernommen. Nur eine Auskunft — sie schaltet
    // nichts frei und gilt nur, solange die Liste leer ist.
    guardianDropped: isGuardianDropShown(),
  });
  const [snapshot, setSnapshot] = useState(loadSnapshot);
  const { personIndex, deliveryIndex } = snapshot;
  useEffect(() => {
    const refresh = () => setSnapshot(loadSnapshot());
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland-calendar-events-changed", refresh);
    window.addEventListener("aregoland-calendar-invitations-changed", refresh);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener(MOMENTS_EVENT, refresh);
    window.addEventListener("aregoland-linked-children-updated", refresh);
    // 1403: Ein Weg zu den Kind-Daten kam von einem eigenen Gerät — die Karte
    // findet jetzt, was vorher nur dalag.
    window.addEventListener(CHILD_ALIAS_MEMORY_EVENT, refresh);
    window.addEventListener("aregoland-group-members-changed", refresh);
    // Ohne diesen Draht bliebe ein frisch freigeschaltetes „Gruppe erstellen"
    // bis zum nächsten App-Start weg (und eine zurückgenommene Stufe stehen).
    window.addEventListener(FSK_UPDATED_EVENT, refresh);
    // 1725: Der Vermerk „Verwalter verworfen" kommt und geht mitten in der
    // Sitzung (Anmeldung, nachgereichter Anker) — die Karte geht mit.
    window.addEventListener(GUARDIAN_DROP_NOTE_EVENT, refresh);
    window.addEventListener(HELD_GROUP_CREATIONS_EVENT, refresh);
    // 1950: Eine wartende Einladung und der Stand der eigenen — beide wechseln,
    // während der Mensch schon hier steht (eine Einladung kommt an, ein Flush
    // leert die Warteschlange). Ohne diese drei Drähte stünde die Auskunft still
    // und wäre damit irgendwann unwahr (**P16**).
    window.addEventListener(HELD_GROUP_INVITATIONS_EVENT, refresh);
    window.addEventListener(GROUP_INVITE_STATUS_EVENT, refresh);
    window.addEventListener(GROUP_MOVE_REFUSED_EVENT, refresh);
    window.addEventListener(GROUP_EVENT_PENDING_EVENT, refresh);
    window.addEventListener(UNCHECKABLE_INVITES_EVENT, refresh);
    // Forgejo #98: Kommt eine Gruppen-Nachricht an, während der Kreis offen
    // ist, änderte sich hier bisher nichts — der Ungelesen-Zähler an der Karte
    // stand erst nach einem Neuaufbau des Bildschirms da. Die Chat-Liste meldet
    // ihre Änderungen jetzt selbst (Vorschau, Sortierung, Ungelesen).
    window.addEventListener(CHATS_CHANGED_EVENT, refresh);
    window.addEventListener("aregoland-calendar-proposals-inbox-changed", refresh);
    window.addEventListener(POCKET_MONEY_EVENT, refresh);
    window.addEventListener(FAMILY_ROUND_EVENT, refresh);
    window.addEventListener(GROUP_AREAS_EVENT, refresh);
    window.addEventListener(PINBOARD_EVENT, refresh);
    window.addEventListener(BRING_EVENT, refresh);
    window.addEventListener(FOOD_EVENT, refresh);
    window.addEventListener(POLL_EVENT, refresh);
    window.addEventListener(TIMETABLE_EVENT, refresh);
    window.addEventListener(COST_EVENT, refresh);
    window.addEventListener(BUDGET_EVENT, refresh);
    window.addEventListener(ATTACHMENT_EVENT, refresh);
    return () => {
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland-calendar-events-changed", refresh);
      window.removeEventListener("aregoland-calendar-invitations-changed", refresh);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener(MOMENTS_EVENT, refresh);
      window.removeEventListener("aregoland-linked-children-updated", refresh);
      window.removeEventListener(CHILD_ALIAS_MEMORY_EVENT, refresh);
      window.removeEventListener("aregoland-group-members-changed", refresh);
      window.removeEventListener(FSK_UPDATED_EVENT, refresh);
      window.removeEventListener(GUARDIAN_DROP_NOTE_EVENT, refresh);
      window.removeEventListener(HELD_GROUP_CREATIONS_EVENT, refresh);
      window.removeEventListener(HELD_GROUP_INVITATIONS_EVENT, refresh);
      window.removeEventListener(UNCHECKABLE_INVITES_EVENT, refresh);
      window.removeEventListener(GROUP_INVITE_STATUS_EVENT, refresh);
      window.removeEventListener(GROUP_MOVE_REFUSED_EVENT, refresh);
      window.removeEventListener(GROUP_EVENT_PENDING_EVENT, refresh);
      window.removeEventListener(CHATS_CHANGED_EVENT, refresh);
      window.removeEventListener("aregoland-calendar-proposals-inbox-changed", refresh);
      window.removeEventListener(POCKET_MONEY_EVENT, refresh);
      window.removeEventListener(FAMILY_ROUND_EVENT, refresh);
      window.removeEventListener(GROUP_AREAS_EVENT, refresh);
      window.removeEventListener(PINBOARD_EVENT, refresh);
      window.removeEventListener(BRING_EVENT, refresh);
      window.removeEventListener(FOOD_EVENT, refresh);
      window.removeEventListener(POLL_EVENT, refresh);
      window.removeEventListener(TIMETABLE_EVENT, refresh);
      window.removeEventListener(COST_EVENT, refresh);
      window.removeEventListener(BUDGET_EVENT, refresh);
      window.removeEventListener(ATTACHMENT_EVENT, refresh);
    };
  }, []);

  /**
   * ANZEIGE-Faltung: alle Geräte einer Person, wie die Kreis-Karte sie zeigt —
   * aus dem vollen Index, also auch über eine bloße Behauptung (1500).
   *
   * Der Name sagt, wofür sie taugt: fürs ZUSAMMENFASSEN, nicht fürs Adressieren.
   * Bis 1648g hieß sie `devicesOfPerson` und speiste beides; gemessen (1648e)
   * stand ein Fremder damit in jeder Ziel-Menge des Kreises, ohne Mitglied zu
   * sein. Wer eine Empfänger-Liste braucht, nimmt {@link recipientDevicesOf}.
   */
  const foldedDevicesOfPerson = useCallback((id: string): string[] => {
    const out = new Set<string>([id]);
    for (const d of personIndex.devicesOf(id)) out.add(d.deviceId);
    return Array.from(out);
  }, [personIndex]);

  /**
   * ZUSTELL-Auffächerung: an welche Geräte dieser Person darf etwas HINAUS.
   *
   * Der Anker bleibt immer drin — die Kennung, an die der Nutzer sich richtet,
   * ist keine Behauptung (**P16**). Enger wird nur der Kreis der Geschwister-
   * Geräte, die niemand belegt hat.
   */
  const recipientDevicesOf = useCallback(
    (id: string): string[] => deliveryIndex.devicesOf(id),
    [deliveryIndex],
  );

  // Taschengeld-Sheets: Einrichten/Ändern (Verwalter) + Voll-Verlauf.
  const [pocketSheet, setPocketSheet] = useState<{ childId: string; childName: string } | null>(null);
  const [pocketLedgerSheet, setPocketLedgerSheet] = useState<{ childId: string; childName: string; canCorrect: boolean } | null>(null);
  // Richtigstellung einer falsch eingetragenen Buchung (nur Verwalter, 11.14).
  const [pocketCorrection, setPocketCorrection] = useState<{ childId: string; childName: string; row: PocketMoneyLedgerRow } | null>(null);

  // Empfänger-Runde fürs Taschengeld: Safe-Space-Mitglieder des Kindes
  // (Kind + beide Verwalter) plus alle Geräte des Kindes — ohne mich.
  const pocketTargetsFor = useCallback((childId: string): string[] => {
    const targets = new Set<string>(recipientDevicesOf(childId));
    // Verwalter-Seite: den Mit-Verwalter liefert die vom Kind gesendete Runde
    // (guardianIds) — kein Safe-Space-Spiegel mehr.
    for (const gid of getFamilyRound(childId)?.guardianIds ?? []) {
      for (const d of recipientDevicesOf(gid)) targets.add(d);
    }
    // Kind-Seite: meine Verwalter kenne ich direkt.
    if (snapshot.isChild) {
      for (const gid of snapshot.guardians) for (const d of recipientDevicesOf(gid)) targets.add(d);
    }
    if (identity) targets.delete(identity.deviceId);
    return Array.from(targets);
  }, [recipientDevicesOf, identity, snapshot]);

  // Einstellung speichern → Zäsur in der Lib, dann P2P an die Runde (Outbox offline).
  const savePocketMoney = (config: PocketMoneyConfig, silent = false) => {
    window.dispatchEvent(new CustomEvent("aregoland-send-pocket-money-config", {
      detail: { config, targetDeviceIds: pocketTargetsFor(config.childId), ...(silent ? { silent: true } : {}) },
    }));
  };
  const sendPocketEntry = (entry: PocketMoneyEntry) => {
    window.dispatchEvent(new CustomEvent("aregoland-send-pocket-money-entry", {
      detail: { entry, targetDeviceIds: pocketTargetsFor(entry.childId) },
    }));
  };
  const sendPocketRequest = (request: PocketMoneyRequest) => {
    window.dispatchEvent(new CustomEvent("aregoland-send-pocket-money-request", {
      detail: { request, targetDeviceIds: pocketTargetsFor(request.childId) },
    }));
  };
  // Taschengeld (11.14): was vor der letzten Änderung gutgeschrieben wurde,
  // kann das Kind weder empfangen noch selbst rechnen — es muss als Altbestand
  // (`carried`) mitreisen. Wer die Einstellung eingerichtet hat, hebt sein
  // gespeichertes Buch bei JEDEM Öffnen dorthin und schickt, wenn etwas dazukam.
  // Die Hebung legt nur Altbestands-Datensätze an und STEMPELT NICHTS: die
  // verschickte Fassung trägt den Stempel, den sie schon hatte. Ein veraltetes
  // Zweitgerät kann so keine jüngere Entscheidung zurückdrehen (1889m) — der
  // Empfänger nimmt den Altbestand, die Entscheidung bleibt nach LWW. Nur dieses
  // Konto: den Altbestand eines Mit-Verwalters kennen wir nicht, und seine
  // gespeicherte Gutschrift könnte unter einer veralteten Einstellung entstanden sein.
  useEffect(() => {
    if (!identity || snapshot.isChild) return;
    for (const child of snapshot.children) {
      const config = getPocketMoneyConfig(child.childId);
      if (!config) continue;
      if (config.configuredBy !== identity.deviceId && !isSenderAccountProven(config.configuredBy, identity.deviceId)) continue;
      const lifted = liftPocketMoneyCarried(child.childId);
      // 3313: silent — opening the circle is not news for the child's phone.
      if (lifted) savePocketMoney(lifted, true);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- savePocketMoney hängt an pocketTargetsFor, das an snapshot hängt
  }, [snapshot, identity]);

  // 1403: Taschengeld, das hier liegt, aber keinem Kind zugeordnet werden kann
  // (der Weg dorthin ist von den eigenen Geräten noch nicht angekommen). Einmal
  // je Aufbau, nicht je Karte.
  const pocketUnassigned = useMemo(
    () => !!identity && !snapshot.isChild && snapshot.children.length > 0
      && hasUnassignedPocketMoney([...snapshot.children.map((c) => c.childId), identity.deviceId]),
    [snapshot, identity],
  );

  // Aktions-Sheet (Ausgabe / Einzahlung / Wunsch / Bargeld) — ein Sheet, vier Spielarten.
  const [pocketAction, setPocketAction] = useState<{ mode: PocketActionMode; childId: string; childName: string } | null>(null);
  // 2950c: `false` = stored nowhere — the sheet stays open with its input and says so.
  const handlePocketAction = (mode: PocketActionMode, amountCents: number, text: string): boolean => {
    if (!pocketAction || !identity) return false;
    if (mode === "expense" || mode === "deposit") {
      const add = mode === "deposit" ? addPocketMoneyDeposit : addPocketMoneyExpense;
      const entry = add({ childId: pocketAction.childId, amountCents, note: text, createdBy: identity.deviceId });
      if (!entry) return false;
      sendPocketEntry(entry);
    } else {
      const request = addPocketMoneyRequest({
        childId: pocketAction.childId,
        kind: mode,
        text: text || undefined,
        amountCents: mode === "cash" ? amountCents : undefined,
        createdBy: identity.deviceId,
      });
      if (!request) return false;
      sendPocketRequest(request);
    }
    setPocketAction(null);
    return true;
  };
  const handleResolveRequest = (request: PocketMoneyRequest, status: "done" | "declined") => {
    if (!identity) return;
    if (request.kind === "cash" && status === "done") {
      // „Ausgezahlt": Anfrage erledigen + payout mit Kind-Quittung anstoßen.
      const entry = markPocketMoneyPaid(request, identity.deviceId);
      if (entry) {
        sendPocketEntry(entry);
        const resolved = loadPocketMoneyRequests(request.childId).find((r) => r.id === request.id);
        if (resolved) sendPocketRequest(resolved);
      }
      return;
    }
    const resolved = resolvePocketMoneyRequest(request.id, status, identity.deviceId);
    if (resolved) sendPocketRequest(resolved);
  };
  const handleConfirmReceived = (entry: PocketMoneyEntry) => {
    const updated = confirmPocketMoneyReceived(entry.id);
    if (updated) sendPocketEntry(updated);
  };

  // Alle selbst-erstellten Gruppen — die Haupt-Ansicht des Kreises.
  const allGroups = useMemo(
    () => [...snapshot.groupChats].sort((a, b) => b.sortKey - a.sortKey),
    [snapshot],
  );
  // 0.1.78: the groups I was taken out of. Read with the snapshot, which
  // re-reads on every group change — the state arrives from outside.
  const endedGroupIds = useMemo(
    // 3301 (H5c): asked as the identity each group knows (its default).
    () => new Set(allGroups.filter((c) => groupMembershipEnded(c.id)).map((c) => c.id)),
    [allGroups],
  );


  // Gruppen-Erstellung (1730o): dieselbe Frage wie das Aufgenommen-werden
  // (`groupAdmission`). `self` legt an, `guardian` bittet — beides steht im Menü.
  // Bei `none` fehlt der Eintrag GANZ (Katalog-Regel 1): ein Kind-Konto ohne
  // Verwalter und ein Konto, das durch keine der zwei Türen gegangen ist, sieht
  // keinen abgeblendeten Knopf und keinen Hinweis. Es ist bewusst NICHT
  // `isChildLocked()` allein — ein frisches Konto ohne jeden Nachweis trägt das
  // Kind-Flag nie (1358); die Mauer in `groupAdmission` hält es draußen.
  const canCreateGroup = identity !== null && snapshot.groupAdmission !== "none";
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  // Die Absage beim Zurückziehen eines Anlege-Wunsches steht an DIESEM Wunsch.
  const [creationWithdrawError, setCreationWithdrawError] = useState<string | null>(null);
  // 1950o: Das Wegräumen einer wartenden Einladung ist nicht gelungen (voller
  // Speicher). Dann steht ALLES noch — und es steht auch da, statt dass die
  // Zeile verschwindet und beim nächsten Paket wiederkommt (**P16**).
  const [inviteDismissError, setInviteDismissError] = useState<string | null>(null);
  // 2038: Die Gruppe, deren „Erneut senden" nichts bewirkt hat, und die, an der
  // es gerade läuft. Beides je EINE Kennung — mehr als eine Zeile kann niemand
  // gleichzeitig drücken.
  const [inviteRetryError, setInviteRetryError] = useState<string | null>(null);
  const [inviteRetrying, setInviteRetrying] = useState<string | null>(null);
  const [uncheckableDismissError, setUncheckableDismissError] = useState<string | null>(null);
  // 4219 (0.1.68): the row whose „Nicht mehr senden" waits for its question.
  const [giveUp, setGiveUp] = useState<{ groupId: string; name: string; what: "group" | "invite" } | null>(null);
  // 2754 (0.1.68): the state of my Sendungen into each group — the timeline,
  // the areas, the moments. Only Uhr or X; what arrived leaves the row.
  const circleSending = useSendingRead<CircleGroupStates>(
    "kreis-groups",
    (now) => readCircleGroupStates(now),
    EMPTY_CIRCLE_GROUP_STATES,
  );
  // 4393 (0.1.68 „It says what did not arrive and to whom"): per group with
  // an X, one line per not-delivered Sendung — „‹what› · an ‹first names›".
  const { i18n: kreisI18n } = useTranslation();
  const circleLines = useSendingRead(
    `kreis-group-lines:${kreisI18n.language}`,
    (now) => {
      const { states, nextChangeAt } = readCircleGroupStates(now);
      const lines = new Map<string, CircleSendingLine[]>();
      for (const [groupId, state] of states) {
        if (state === "not-delivered") lines.set(groupId, readCircleGroupLines(groupId, (k, v) => t(k, v), now));
      }
      return { lines, nextChangeAt };
    },
    EMPTY_CIRCLE_GROUP_LINES,
  );
  // 4393: which groups' rows show all their lines (from four, two stand).
  const [sendingLinesOpen, setSendingLinesOpen] = useState<ReadonlySet<string>>(() => new Set());

  // BEITRAGEN in einer Gruppe, die es schon gibt — Moment teilen, Pinnwand,
  // Wer-bringt-was, Abstimmung, Kosten, Stundenplan. Das trägt KEINE Stufe:
  // der Katalog stuft „Gruppe anlegen" (12) und sonst nichts im Kreis
  // (former catalogue text, removed in 2608bz → „Alltag, Kreis, Tagebuch": was der Kreis
  // selbst mitbringt — Kinder-Bereich, Taschengeld, Familien-Belohnung,
  // Momente — bleibt ohne Stufe): gestuft ist das ANLEGEN einer Gruppe, nicht
  // das Reden in einer, die schon da ist.
  //
  // Es ist bewusst eine EIGENE Frage und nicht `canCreateGroup` (1587). Bis
  // 1358 hieß die dort `!isChildLocked()` und traf für jedes Konto ohne
  // Kind-Flag zu; 1358a hat sie auf FSK 12 umgestellt — richtig für den
  // Menü-Eintrag, für den es gebaut war, und im selben Zug für sieben Knöpfe
  // INNERHALB bestehender Gruppen. Gemessen (Aras, 1587): ein Mitglied unter
  // 12 sah in seiner eigenen Gruppe keinen „Moment teilen"-Knopf mehr.
  //
  // Dass es keine zweite Meinung dazu gibt, sieht man an den Nachbarn in
  // derselben Karte: Termin, Aufgabe und Liste anlegen war nie gestuft.
  const canContribute = identity !== null;

  // Inhalte einer Gruppe: Termine/Aufgaben/Listen, auf ihre Geräte-Menge
  // gefiltert — dieselbe Kalender-/Aufgaben-Mechanik wie überall im Kreis.
  type RoundContent = {
    // `moreDate` = Tag des ersten NICHT gezeigten Eintrags. „+N weitere" springt
    // dorthin statt auf heute — sonst führt auch dieser Weg ins Leere.
    events: { items: CircleEventItem[]; more: number; moreDate?: string };
    tasks: { items: CircleTaskItem[]; more: number; moreDate?: string };
    lists: { items: TaskList[]; more: number };
    total: number;
  };
  const buildRoundContent = useCallback((deviceIds: Set<string>, mine: ReadonlySet<string> = new Set(), groupId?: string): RoundContent => {
    // 2950f: the LOCAL day — the UTC day hid tonight's entries after midnight UTC.
    const today = familyRewardToday();
    const horizonDate = new Date();
    horizonDate.setDate(horizonDate.getDate() + 60);
    const horizon = toDateStr(horizonDate);
    const events: CircleEventItem[] = [];
    // 3382aq: ALL its people in the round, my own devices aside (`kreis-round.ts`).
    const allIn = (ids: string[]) => inRound(ids, deviceIds, mine);
    // 4220r: an entry made in a group remembers it (`groupId`, 4115r/t) and
    // belongs to THAT group, whoever it names — a task only for Mia stood in
    // no group on Mia's phone (the owner was not counted, she is „mine"
    // there), and Aras' task for himself with Mia as viewer left his group.
    // Older entries without the mark go by their people, now with the owner.
    const ofGroup = (item: { groupId?: string; invitedBy?: string; organizerDeviceId?: string; invitedMembers?: ReadonlyArray<{ deviceId: string }>; viewers?: string[] }, extra: string[] = []) =>
      item.groupId && groupId ? currentGroupId(item.groupId) === groupId : allIn([...idsOfItem(item), ...extra]);
    const othersOf = (ids: string[]) => [...new Set(ids.filter((id) => !mine.has(id)))];
    for (const ev of snapshot.events) {
      const inviteeIds = (ev.invitees ?? []).map((i) => i.deviceId);
      // 4699 (card 0.1.121 „Not mixed"): in a group only its own appointments,
      // by their group id — as the tasks since 4698. One without the mark
      // (an own one, Alltag) never stands in a group.
      if (groupId ? !ev.groupId || currentGroupId(ev.groupId) !== groupId : !ofGroup(ev, inviteeIds)) continue;
      // Wiederholung UND Spanne (5.4.4) in einem: ein mehrtägiger Termin, der
      // gestern begann und heute noch läuft, gehört weiter in die Liste.
      const next = eventDatesInRange(ev, today, horizon)[0] ?? null;
      if (!next) continue;
      events.push({ key: `ev-${ev.id}`, eventId: ev.id, title: ev.title, date: next, startTime: ev.startTime, ...eventEnd(ev), people: othersOf([...inviteeIds, ...(ev.viewers ?? [])]), onlyHere: ev.organizerAttending === false });
    }
    for (const inv of snapshot.invitations) {
      // 1834 (0.1.68): eine Absage, die noch unterwegs oder nicht zugestellt ist,
      // hält die Einladung sichtbar — erst die zugestellte darf gehen.
      if (inv.blocked) continue;
      // 4699n: in a group a received invitation stands by its group id (kept
      // on receipt only where the sender and I are its members).
      if (groupId ? !inv.groupId || currentGroupId(inv.groupId) !== groupId : false) continue;
      if (inv.myStatus === "declined" && readDeclinedAnswersOnTheirWay([inv.eventId]).eventIds.length === 0) continue;
      if ((!groupId && !deviceIds.has(inv.organizerDeviceId)) || inv.date < today) continue;
      // Empfangene Einladung: im Kalender liegt sie unter `invite-<eventId>`
      // (invitationsToEvents) — nicht unter der nackten Termin-Kennung.
      events.push({ key: `inv-${inv.eventId}`, eventId: `invite-${inv.eventId}`, title: inv.title, date: inv.date, startTime: inv.startTime, ...eventEnd(inv as unknown as CalendarEvent), people: othersOf([inv.organizerDeviceId]) });
    }
    events.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
    // 4698 (0.1.119): a group task belongs to its group by its group id
    // only — the old reading by its people is gone for tasks.
    const tasks: CircleTaskItem[] = snapshot.tasks
      .filter((task) => (groupId ? !!task.groupId && currentGroupId(task.groupId) === groupId : ofGroup(task)))
      .map((task) => ({
        key: `task-${task.id}`,
        taskId: task.id,
        title: task.title,
        // A series is never done as a whole (6659): its state stands per day.
        done: !task.recurrence && circleTaskDone(task),
        dueDate: task.dueDate ?? "",
        people: othersOf([...idsOfItem(task), ...(task.viewers ?? [])]),
      }))
      .sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        return (a.dueDate || "9999").localeCompare(b.dueDate || "9999");
      });
    const lists = snapshot.taskLists
      .filter((l) => ofGroup(l))
      .sort((a, b) => a.title.localeCompare(b.title));
    // 3336: ein nur für andere gestellter Termin behält seine eigene Zeile (`splitRoundRows`).
    return {
      events: splitRoundRows(events),
      tasks: { items: tasks.slice(0, 2), more: Math.max(0, tasks.length - 2), moreDate: tasks[2]?.dueDate || undefined },
      lists: { items: lists.slice(0, 2), more: Math.max(0, lists.length - 2) },
      total: events.length + tasks.length + lists.length,
    };
  }, [snapshot]);

  // Familien-Momente (11.15): das Publikum eines Familien-Moments ist die
  // Mitglieder-Runde der Familien-GRUPPE — explizit gepflegt. Klassifizierung
  // liest die `family`-Fahne bzw. die Gruppen-Zugehörigkeit; Anzeige + Compose
  // laufen jetzt über die Familien-Gruppen-KARTE (materialisiert, siehe oben),
  // nicht mehr über einen eigenen Kind-Silo.


  // ── R5: Extras pro selbst-erstellter Gruppe (Aras 609cx: Kreis = Social-Ecke
  // für Gruppen). Jede Gruppe speist mit ihren Mitglieder-Geräten dieselbe
  // Runden-Engine (Termine/Aufgaben/Listen) + die Momente-Zuordnung wie der
  // Kinder-Bereich. Alles hängt an den Kontakt-Kennungen — kein Datenverlust.
  //
  // ZWEI Mengen, und der Unterschied ist der ganze Punkt von 1648: die eine
  // sagt, WAS in dieser Gruppe zusammengehört (Anzeige, Runden-Zuordnung), die
  // andere, WOHIN etwas hinausgeht. Bis 1648g war es EINE, gespeist aus dem
  // behauptbaren Index — und ein Fremder, der die echte Geräte-Liste eines
  // Mitglieds bloß weiterreichte, stand damit in jeder Sende-Menge des Kreises,
  // ohne Mitglied zu sein (gemessen 1648e).
  /** ANZEIGE/Zuordnung: wer gehört in dieser Gruppe zusammen (voller Index). */
  const groupFoldedDevicesById = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const chat of allGroups) {
      const devices = new Set<string>();
      for (const m of loadGroupMembers(chat.id)) for (const d of foldedDevicesOfPerson(m.deviceId)) devices.add(d);
      map[chat.id] = devices;
    }
    return map;
  }, [allGroups, foldedDevicesOfPerson]);

  /** ZUSTELLUNG: an wen geht in dieser Gruppe etwas hinaus (Beweis-Index). */
  const groupRecipientDevicesById = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    for (const chat of allGroups) {
      const devices = new Set<string>();
      for (const m of loadGroupMembers(chat.id)) for (const d of recipientDevicesOf(m.deviceId)) devices.add(d);
      map[chat.id] = devices;
    }
    return map;
  }, [allGroups, recipientDevicesOf]);

  // Budget-Fanout (11.23): an die Zustell-Geräte der Gruppen-Mitglieder.
  //
  // Hier stand bis 1648l, die Menge enthalte „auch MEINE weiteren Geräte". Das
  // ist gemessen falsch (Prüfer, 1648k): mit zwei eigenen Geräten im Konto-
  // Roster standen drei Einträge in der Menge, nicht vier — mein Zweitgerät
  // fehlte, während das Zweitgerät eines MITGLIEDS drin war (Positiv-Kontrolle
  // im selben Lauf). Der Grund ist die Quelle: der Index liest KONTAKT-Listen,
  // und meine Konto-Liste ist keine davon — in keinem der beiden Modi
  // (nachgelesen in `person-identity.ts`: Quellen sind Kontakt-Listen,
  // Server-Verbund und belegte Zugehörigkeit, nie `getAccountRoster`).
  // Dass die eigenen Geräte fehlen, ist ein eigenes Thema und hat sein eigenes
  // Deckblatt (1655) — hier wird es nur nicht mehr falsch behauptet.
  const announceBudgetForGroup = useCallback(
    (groupId: string, kind: "config" | "entry", item: BudgetConfig | BudgetEntry | null, silent = false) =>
      announceBudgetItem(kind, item, Array.from(groupRecipientDevicesById[groupId] ?? new Set<string>()), silent),
    [groupRecipientDevicesById],
  );

  // Budget (11.23): dieselbe Hebung und Heilung wie beim Taschengeld — nur für
  // das EIGENE Budget, denn nur der Eigentümer setzt eine Einstellung.
  useEffect(() => {
    if (!identity) return;
    for (const c of listAllBudgetConfigs()) {
      // 3301 (H5c): my own budget is the one under the identity the group knows.
      // 3347g: no fallback to the page — a group whose identity is not here has no own budget here.
      const mine = kreisDeviceId(c.groupId);
      if (!mine || c.memberDeviceId !== mine) continue;
      const migrated = migrateBudgetConfig(c.groupId, c.memberDeviceId);
      if (migrated) announceBudgetForGroup(migrated.groupId, "config", migrated, true);
    }
  }, [identity, announceBudgetForGroup]);

  // Extras-Runde OHNE meine eigenen Geräte: buildRoundContent matcht Aufgaben/
  // Listen per .some() — und JEDES geteilte Element enthält mich als Sender.
  // Mit mir in der Menge würde jede Gruppe alle meine geteilten Inhalte zeigen
  // (keine Pro-Gruppe-Trennung). Der Kinder-Bereich schließt sich aus demselben
  // Grund aus (guardianShared/childShared). Die Momente-Menge behält mich.
  const groupSharedDevicesById = useMemo(() => {
    const map: Record<string, Set<string>> = {};
    const mine = new Set(identity ? foldedDevicesOfPerson(identity.deviceId) : []);
    for (const chat of allGroups) {
      const devices = new Set(groupFoldedDevicesById[chat.id] ?? new Set<string>());
      for (const id of mine) devices.delete(id);
      map[chat.id] = devices;
    }
    return map;
  }, [allGroups, groupFoldedDevicesById, identity, foldedDevicesOfPerson]);

  const groupSharedById = useMemo(() => {
    const map: Record<string, RoundContent> = {};
    const mine = new Set(identity ? foldedDevicesOfPerson(identity.deviceId) : []);
    for (const chat of allGroups) map[chat.id] = buildRoundContent(groupSharedDevicesById[chat.id] ?? new Set(), mine, chat.id);
    return map;
  }, [allGroups, groupSharedDevicesById, buildRoundContent, identity, foldedDevicesOfPerson]);

  /**
   * Alle Geräte MEINES Kontos (Konto-Liste + dieses Gerät). 2950f: neu gelesen,
   * sobald sich die Konto-Liste ändert — sonst galt ein neues eigenes Gerät
   * bis zum nächsten Öffnen als fremd (Moderieren am eigenen Moment, Fan-out).
   */
  const [rosterRev, setRosterRev] = useState(0);
  useEffect(() => {
    const bump = () => setRosterRev((n) => n + 1);
    window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, bump);
    return () => window.removeEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, bump);
  }, []);
  const ownDeviceIds = useMemo(() => {
    void rosterRev;
    const ids = new Set(getAccountRoster().map((d) => d.deviceId));
    if (identity) ids.add(identity.deviceId);
    return ids;
  }, [identity, rosterRev]);
  /**
   * 3301 (H5c): my device id in a group — the profile's in a profile's group.
   * 3347g: `""` for a profile's group whose keys are not on this device — I
   * cannot speak in it here, and the page's id would link page and profile
   * (`kreisIdentity` answers null there on purpose).
   */
  const meInGroup = useCallback(
    (groupId: string | null | undefined): string => (groupId ? kreisDeviceId(groupId) ?? "" : identity?.deviceId ?? ""),
    [identity],
  );
  /** 3301 (H5c): „my devices" in a group — the profile's devices in a profile's group. */
  const ownDeviceIdsIn = useCallback((groupId: string): Set<string> => {
    const further = kreisIdentityId(groupId);
    if (!further) return ownDeviceIds;
    const ids = new Set(getIdentity(further)?.deviceIds ?? []);
    const here = kreisDeviceId(groupId);
    if (here) ids.add(here);
    return ids;
  }, [ownDeviceIds]);

  // Momente einer Gruppe: der Moment trägt seine Gruppen-Kennung selbst (1076) —
  // wie Pinnwand (11.18), Abstimmung (11.21) und Anhang (11.20). Er bleibt damit
  // in der Gruppe, in der er gepostet wurde, auch wenn danach jemand sie verlässt
  // oder entfernt wird. Vorher hing die Zuordnung an der Empfänger-Menge, und ein
  // ausgeschiedenes Mitglied nahm still ALLE Momente mit, die es als Empfänger
  // trugen — auch die eigenen des Autors.
  //
  // Bestands-Momente ohne Kennung laufen weiter über die alte Ableitung: Autor UND
  // alle Empfänger in der Mitglieder-Runde. Der Nachzug unten trägt ihnen die
  // Kennung nach, sobald sie eindeutig ist; bis dahin bleibt es beim bisherigen
  // Verhalten (nie schlechter).
  //
  // 1060: Die Runde bekommt MEINE eigenen Geräte dazu. Ein Mitglieds-Eintrag
  // trägt EINE Kennung je Person — bei mir die des Geräts, an dem die Gruppe
  // entstand. Ein Moment, den ich an einem ANDEREN meiner Geräte gepostet habe,
  // trägt dessen Kennung als Autor und fiele sonst aus seiner eigenen Gruppe
  // (auch auf dem Gerät, an dem er entstand). Die Gruppen-Trennung bleibt: die
  // Empfänger-Prüfung darunter ist unverändert, und meine eigenen Geräte stehen
  // nie in einer Empfänger-Liste.
  /**
   * Gehört dieser Moment in DIESE Gruppe? Eine Regel für den warmen Feed und —
   * seit 1490bc — den kalten Bestand im Fenster „Alle Momente".
   */
  const groupRoundDevices = useMemo(() => {
    const cache = new Map<string, Set<string>>();
    return (chatId: string) => {
      let set = cache.get(chatId);
      if (!set) { set = new Set([...(groupFoldedDevicesById[chatId] ?? []), ...ownDeviceIds]); cache.set(chatId, set); }
      return set;
    };
  }, [groupFoldedDevicesById, ownDeviceIds]);
  const momentInGroup = useCallback((m: Moment, chatId: string): boolean => {
    const devices = groupRoundDevices(chatId);
    if (m.family) {
      // Alt-Bestand: ein früherer Familien-Moment. Er bleibt sichtbar, aber
      // nur in der Gruppe, in der er entstanden ist — erkannt am Alt-Präfix
      // der Kennung (`fg-`) und daran, dass der Autor in ihrer Mitglieder-
      // Runde liegt. Nach Autor-Zugehörigkeit gefiltert, NICHT nach Empfängern
      // (ein Kind getrennter Eltern sendete an die Vereinigung mehrerer
      // Familien). Nie in einer anderen Gruppe → 609cc bleibt dicht.
      return isLegacyFamilyGroupId(chatId) && devices.has(m.authorDeviceId);
    }
    // Die Kennung ist beim Empfang gegen die Mitgliedschaft des Autors
    // geprüft (`moments.ts`), beim eigenen Post und beim Geräte-Abgleich
    // stammt sie von mir selbst — hier zählt sie ohne weitere Bedingung.
    if (m.groupId) return m.groupId === chatId;
    if (!devices.has(m.authorDeviceId)) return false;
    const recipients = m.recipients ?? [];
    return recipients.length > 0 && recipients.every((r) => devices.has(r.deviceId));
  }, [groupRoundDevices]);
  // 1490bw: persons and periods hidden on this phone („Ausgeblendet") — out of the group card,
  // „Alle Momente" and „An diesem Tag". Nothing is deleted.
  const [hiddenTick, setHiddenTick] = useState(0);
  useEffect(() => {
    const on = () => setHiddenTick((n) => n + 1);
    window.addEventListener(MOMENTS_HIDDEN_EVENT, on);
    return () => window.removeEventListener(MOMENTS_HIDDEN_EVENT, on);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the tick is the change signal of the list
  const momentsHidden = useMemo(() => loadMomentsHidden(), [hiddenTick]);
  const momentShown = useCallback(
    (m: Moment) => !isMomentHidden(m, momentsHidden, (id) => ownDeviceIds.has(id)),
    [momentsHidden, ownDeviceIds],
  );
  const groupMomentsById = useMemo(() => {
    const map: Record<string, Moment[]> = {};
    for (const chat of allGroups) {
      map[chat.id] = snapshot.moments.filter((m) => momentInGroup(m, chat.id) && momentShown(m));
    }
    return map;
  }, [allGroups, momentInGroup, snapshot, momentShown]);

  // Bestands-Momente: Gruppen-Kennung nachtragen (1076). Läuft bei jeder Änderung
  // an Gruppen oder Momenten und ist ein No-Op, sobald nichts mehr offen ist —
  // so bekommt auch ein Moment seine Kennung, der VOR der Bekanntmachung seiner
  // Gruppe eintraf.
  const momentGroupCandidates = useMemo(
    () =>
      allGroups.map((chat) => ({
        groupId: chat.id,
        roundDeviceIds: [...(groupFoldedDevicesById[chat.id] ?? []), ...ownDeviceIds],
        memberDeviceIds: loadGroupMembers(chat.id)
          .filter((m) => !ownDeviceIds.has(m.deviceId))
          .map((m) => foldedDevicesOfPerson(m.deviceId)),
      })),
    [allGroups, groupFoldedDevicesById, ownDeviceIds, foldedDevicesOfPerson],
  );

  // Was zuletzt vergeblich versucht wurde — der Schnappschuss wird bei jeder
  // Kleinigkeit neu geladen (jede eingehende Nachricht), und ein Nachzug liest
  // die Momente SAMT Foto-Bytes frisch aus dem Speicher. Ohne dieses Merk-Feld
  // liefe dieser Parse mit, obwohl sich weder die offenen Momente noch die
  // Gruppen geändert haben.
  const momentBackfillTried = useRef("");

  useEffect(() => {
    const open = snapshot.moments.filter((m) => !m.groupId && !m.family).map((m) => m.id);
    if (!open.length) return;
    const signature = JSON.stringify([open, momentGroupCandidates]);
    if (momentBackfillTried.current === signature) return;
    momentBackfillTried.current = signature;
    assignMissingMomentGroupIds(momentGroupCandidates);
    // … und im selben Zug die Behauptungen nachbeglaubigen, die beim Empfang noch
    // nicht zu prüfen waren (11.27, Renn-Fall). Hier ist der richtige Ort: dieser
    // Lauf hängt genau an den Änderungen an Gruppen und Momenten, also greift er
    // in dem Augenblick, in dem eine Gruppe neu bekannt wird.
    revetClaimedMomentGroups();
  }, [momentGroupCandidates, snapshot.moments]);

  // Die Gruppen-PERSONEN (ohne mich) fürs Momente-Compose (Anzeige + recipients).
  //
  // EIN MENSCH, EINE ZEILE (1326b). Die Liste kam vorher roh aus
  // `loadGroupMembers()` — also ein Eintrag pro GERÄT und der Name so, wie er
  // beim Beitritt in die Mitglieder-Liste geschrieben wurde. Aras sah dadurch
  // drei Fehler auf einmal: sein eigenes Zweitgerät stand als fremde Person
  // neben „Ich selbst", ein Mensch mit zwei Geräten stand doppelt da, und beim
  // Zweitgerät ohne eigenen Namen las er die rohe AL-ID als „Name".
  const groupMemberPersonsById = useMemo(() => {
    const map: Record<string, AvatarPerson[]> = {};
    if (!identity) return map;
    for (const chat of allGroups) {
      const seen = new Set<string>();
      const persons: AvatarPerson[] = [];
      for (const m of loadGroupMembers(chat.id)) {
        // Meine eigenen Geräte gehören nicht in die Liste — für mich steht
        // „Ich selbst" ganz oben (5.66). Maßstab ist die Konto-Liste, also
        // ALLE meine Geräte, nicht nur das gerade benutzte. Bewusst nicht über
        // den Personen-Index: der führt aus geteilten Listen zusammen, die
        // Konto-Liste ist die belegte Quelle für „das bin ich".
        if (ownDeviceIds.has(m.deviceId)) continue;
        // Zweitgeräte fallen auf ihre Person zusammen. `personIdOf` ist die
        // kanonische Kennung (Hauptgerät, wo bekannt) und damit ein stabiler
        // Schlüssel — welches der Geräte zuerst in der Liste steht, spielt
        // keine Rolle mehr.
        const personId = personIndex.personIdOf(m.deviceId);
        if (seen.has(personId)) continue;
        seen.add(personId);
        // Der Name gehört dem MENSCHEN, nicht einem seiner Geräte (1326d):
        // gefragt wird die app-weite Kaskade der Reihe nach für JEDES seiner
        // Geräte, bis eines etwas weiß. Ein einzelnes Gerät reicht nicht —
        // mein Kontakt-Eintrag und mein Spitzname hängen an genau der Kennung,
        // unter der ich den Menschen aufgenommen habe, und die muss weder die
        // kanonische sein noch die, mit der er in dieser Gruppe steht. Fragte
        // man nur eine davon, stünde hier wieder der alte Name aus der
        // Mitglieder-Liste.
        //
        // Damit greift auch die Umbenennungs-Regel: jeder darf einen anderen
        // umbenennen, aber nur für sich — der Spitzname aus MEINER
        // Kontakt-Liste steht in der Kaskade ganz vorn (732) und schlägt jeden
        // gesendeten Namen.
        let ausKaskade: string | null = null;
        for (const kandidat of [personId, m.deviceId, ...foldedDevicesOfPerson(m.deviceId)]) {
          ausKaskade = resolveKnownMemberName(kandidat, identity.deviceId);
          if (ausKaskade) break;
        }
        // Die Mitglieder-Liste bleibt als Rückfall stehen, und das ist kein
        // Beiwerk: die Kaskade kennt nur Kontakte, verknüpfte Kinder, geteilte
        // Steckbriefe und 1:1-Chats — ein Mensch, den ich AUSSCHLIESSLICH aus
        // dieser Gruppe kenne, steht in keiner davon. Ohne diesen Schritt
        // würde aus seinem gut lesbaren Gruppen-Namen ein „Unbekannt". Nur
        // eine Geräte-Kennung wird nie als Name gezeigt (439k/711) — die fällt
        // durch auf den Platzhalter.
        const fromRoster = m.displayName?.trim();
        persons.push({
          id: m.deviceId,
          name: ausKaskade
            ?? (fromRoster && !isDeviceId(fromRoster) ? fromRoster : null)
            ?? resolveMemberName(m.deviceId, identity.deviceId),
        });
      }
      map[chat.id] = persons;
    }
    return map;
  }, [allGroups, identity, ownDeviceIds, personIndex, foldedDevicesOfPerson]);

  // 3110: Eine Gruppe öffnet als eigenes Fenster statt aufzuklappen. Der
  // Kreis wird beim Verlassen abgebaut; kommt der Nutzer aus dem Alltag
  // zurück, weil er dort einen Termin/eine Aufgabe/Liste dieser Gruppe
  // angelegt hat, steht ihr Fenster darum wieder offen: er sieht dasselbe wie
  // vor dem Anlegen, nicht die Liste.
  const [openGroupId, setOpenGroupId] = useState<string | null>(initialOpenGroupId);
  useEffect(() => { onOpenGroupChange?.(openGroupId); }, [openGroupId, onOpenGroupChange]);
  // Die Vorbelegung gilt für genau diese eine Rückkehr. 3454: also while the
  // Kreis already stands — a notification tap names the group to open.
  useEffect(() => {
    if (!initialOpenGroupId) return;
    setOpenGroupId(initialOpenGroupId);
    setKidsWindowOpen(false);
    onInitialOpenGroupConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenGroupId]);
  useEffect(() => {
    if (!initialOpenKids) return;
    setOpenGroupId(null);
    setKidsWindowOpen(true);
    onInitialOpenKidsConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenKids]);
  // 5358 (0.1.105): „Neuer Moment" — the page of its own that „Moment teilen"
  // opens in place of the group window; the id of the group it shares in.
  const [momentPageGroupId, setMomentPageGroupId] = useState<string | null>(null);
  /**
   * Whom a moment of this group goes to: the people chosen under „Für wen"
   * on „Neuer Moment" (4115t, 5358), without a pick all members. The page's
   * list and the send read this one list, so what is shown is what is sent (4395e).
   */
  const momentPersonsFor = (groupId: string, assigned?: readonly string[] | null): AvatarPerson[] => {
    const everyone = groupMemberPersonsById[groupId] ?? [];
    return assigned ? everyone.filter((m) => assigned.includes(m.id)) : everyone;
  };
  /**
   * Post a moment in a group — the composer's „Teilen" and Kochen's „Zeigen,
   * was ich koche" (0.1.106) both take this one way. `null` = posted; a text =
   * why not (the composer shows it); `""` = this device may not post here.
   */
  const postMomentIn = async (
    group: PersistedChat,
    text: string,
    photo?: string,
    video?: string,
    keepSmall?: boolean,
    extra?: MomentShareExtra,
    /** 4115t/5358: the people chosen under „Für wen“; without it, all members. */
    assigned?: string[],
  ): Promise<string | null> => {
    const persons = momentPersonsFor(group.id, assigned);
    // Die Personen-Liste ist die ANZEIGE (mein Spitzname vorn); was an
    // alle reist, nimmt die Sende-Fassung (0.1.60).
    const recipients = persons.map((m) => ({ deviceId: m.id, name: resolveKnownShareableName(m.id) ?? NO_NAME }));
    // 3301 (H5c): posted as the identity this group knows.
    const author = meInGroup(group.id);
    // 3347g: never as the page in a profile's group (the share is off
    // there, `contribute`; this holds it at the store too).
    if (!author) return "";
    const result = await addOwnMoment({
      authorDeviceId: author,
      authorName: ownShareableNameAs(author),
      text,
      photo,
      video,
      ...(extra?.audio ? { audio: extra.audio } : {}),
      keepSmall,
      // 1490bu: the place goes on the line only with „Ort mitschicken".
      ...(extra?.place && extra.sendPlace ? { place: extra.place } : {}),
      // 1490bv: the tags go on the line only with „Stichwörter mitgeben".
      ...(extra?.giveTags?.length ? { tags: extra.giveTags } : {}),
      recipients,
      // Der Zuordnungs-Anker (1076): der Moment bleibt in DIESER Gruppe,
      // auch wenn später jemand sie verlässt. Wer ihn bekommt, sagt
      // weiter allein `recipients`.
      groupId: group.id,
      // Wen ICH als Moderation dieser Gruppe anerkenne (11.27): die
      // Gründerin aus MEINEM Spiegel, festgehalten im Augenblick des
      // Postens. Beim Empfänger ist das die zweite Quelle — sein
      // eigener Spiegel allein genügt nicht (Befund 1323k). Sie hängt
      // aber am selben Hebel wie meiner (Befund 1323r), darum ist der
      // Wurzel-Fix die Gründer-Bindung der Kennung (1380), nicht sie.
      moderators: loadGroupMembers(group.id)
        .filter((m) => m.role === "owner")
        .map((m) => m.deviceId),
    });
    // Nichts abgelegt heißt: nichts gesendet, Blatt bleibt offen (1381).
    // Ein Moment, den nur die anderen haben, stünde in keinem eigenen
    // Feed und ließe sich nie zurückziehen.
    if ("blocked" in result) return momentBlockedText(result.blocked);
    // 1490bu: the person's own extras — capture time, place, album, tags — on this phone only.
    // The moment is shared whatever happens here; a refusal lies nowhere only in a closed-off
    // browser, and the storage notice (0.48) says that for the whole app.
    if (extra && (extra.takenAt || extra.place || extra.album || extra.tags?.length)) {
      setNewMomentLabels(result.done.id, { takenAt: extra.takenAt, place: extra.place, album: extra.album, tags: extra.tags });
    }
    // The group's proven devices, narrowed to the chosen people's (4115t) —
    // `recipients` above says the same, so reactions and comments follow it.
    const chosen = assigned ? new Set(persons.flatMap((m) => recipientDevicesOf(m.id))) : null;
    const targets = new Set(Array.from(groupRecipientDevicesById[group.id] ?? new Set<string>()).filter((d) => !chosen || chosen.has(d)));
    targets.delete(author);
    window.dispatchEvent(
      new CustomEvent("aregoland-send-moment", {
        detail: { moment: result.done, recipientDeviceIds: Array.from(targets) },
      }),
    );
    return null;
  };
  // Kochen › Teilen (0.1.106): the three ways that end in a group, each through
  // the group's own transport — a moment, an entry in „Essen", a group
  // appointment (with „Wer bringt was" once it is saved).
  useEffect(() => {
    if (!initialRecipeShare) return;
    const share = initialRecipeShare;
    onInitialRecipeShareConsumed?.();
    const group = loadPersistedChats().find((c) => c.id === share.groupId && c.isGroup);
    const recipe = loadRecipes().find((r) => r.id === share.recipeId);
    const author = group ? meInGroup(group.id) : "";
    if (!group || !recipe || !author || groupMembershipEnded(group.id)) {
      showAppToast({ type: "danger", text: t("cooking.share.failed") });
      return;
    }
    setOpenGroupId(group.id);
    if (share.action === "show") {
      const photo = localImageSrc(recipe.photo);
      void postMomentIn(group, t("cooking.share.showText", { name: recipe.name }), photo?.startsWith("data:") ? photo : undefined)
        .then((failed) => showAppToast(failed === null
          ? { type: "success", text: t("cooking.share.shown", { group: group.name }) }
          : { type: "danger", text: failed || t("cooking.share.failed") }));
    } else if (share.action === "send") {
      // 4115t: „Essen" goes to the people ticked in „Essen zuweisen" — the
      // offer is made once the window is confirmed (`confirmAssign`).
      assignFood.current = { sendRecipeId: recipe.id };
      setAssignTarget({ chat: group, kind: "food" });
    } else if (share.invite) {
      const devices = Array.from(new Set((groupMemberPersonsById[group.id] ?? []).flatMap((m) => recipientDevicesOf(m.id))));
      onCreateCircleEvent(devices, true, group.id, {
        title: t("cooking.share.inviteEventTitle", { name: recipe.name }),
        date: share.invite.date,
        startTime: share.invite.time,
        ...(share.invite.bring ? { bring: { title: recipe.name, items: bringItemsOf(recipe) } } : {}),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRecipeShare]);
  // The invitation is saved: its „Wer bringt was" list now stands in the group.
  useEffect(() => {
    if (!initialBringList) return;
    const want = initialBringList;
    onInitialBringListConsumed?.();
    const author = meInGroup(want.groupId);
    if (!author) return;
    // 4115t: the list goes where the invitation went — its invitees, not the whole group.
    const audience = want.invitees ? audienceFor(want.groupId, want.invitees) : undefined;
    const list = createBringList(want.groupId, want.title, want.items, { deviceId: author }, audience);
    if (!list) { showAppToast({ type: "danger", text: t("kreis.composeSaveFailed") }); return; }
    announceBringList(list, Array.from(groupRecipientDevicesById[want.groupId] ?? new Set<string>()));
    showAppToast({ type: "success", text: t("cooking.share.bringDone") });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBringList]);
  const [areaManagerGroup, setAreaManagerGroup] = useState<PersistedChat | null>(null);
  // „Mitglied zuweisen" (609dv): beim Anlegen eines Termins/einer Aufgabe/Liste in
  // einer Gruppe wählt der Nutzer die Mitglieder (Default = alle, abwählbar). Die
  // Auswahl wird zu Geräte-Ids expandiert und als Eingeladene übergeben.
  const [assignTarget, setAssignTarget] = useState<{ chat: PersistedChat; kind: AssignKind } | null>(null);
  // 4115t: the audience a new Pinnwand entry, poll, „Wer bringt was" list or
  // „Essen" offer is stored with — `undefined` = the whole group.
  const [composeAudience, setComposeAudience] = useState<string[] | undefined>(undefined);
  // „Essen zuweisen" opened from Kochen: the recipe it was for.
  const assignFood = useRef<{ presetRecipeId?: string; sendRecipeId?: string } | null>(null);
  /** The audience for the chosen people (person or device ids) of a group, with me as author. */
  const audienceFor = (groupId: string, chosen: readonly string[]): string[] | undefined =>
    audienceOf(
      (groupMemberPersonsById[groupId] ?? []).map((m) => m.id),
      new Set(chosen),
      (id) => recipientDevicesOf(id),
      [meInGroup(groupId), ...ownDeviceIdsIn(groupId)],
    );
  /** Kochen › „Rezept schicken" (0.1.106), once „Essen zuweisen" is confirmed. */
  const sendRecipeTo = (group: PersistedChat, recipeId: string, audience: string[] | undefined) => {
    const recipe = loadRecipes().find((r) => r.id === recipeId);
    const author = meInGroup(group.id);
    if (!recipe || !author || groupMembershipEnded(group.id)) {
      showAppToast({ type: "danger", text: t("cooking.share.failed") });
      return;
    }
    const sent = createFoodOffer(group.id, { title: recipe.name, recipe: foodRecipeOf(recipe), iCook: false, kind: "recipe", audience }, { deviceId: author, name: ownShareableNameAs(author) });
    if (!sent) { showAppToast({ type: "danger", text: t("kreis.composeSaveFailed") }); return; }
    announceFoodOffer(sent, Array.from(groupRecipientDevicesById[group.id] ?? new Set<string>()));
    showAppToast({ type: "success", text: t("cooking.share.sentDone", { name: recipe.name, group: group.name }) });
  };
  const closeAssign = () => { assignFood.current = null; setAssignTarget(null); };
  // 4698 (0.1.119): „+ Aufgabe" opens „Neue Aufgabe" right away — the group's
  // members all preselected; no „Aufgabe zuweisen" step before it.
  const startGroupTask = (chat: PersistedChat) => {
    const ids = (groupMemberPersonsById[chat.id] ?? []).map((p) => p.id);
    const devices = Array.from(new Set(ids.flatMap((id) => recipientDevicesOf(id))));
    onCreateCircleTask(devices, true, chat.id);
  };
  // 4699 (0.1.121): „+ Termin" opens „Neuer Termin" right away — the group's
  // members all preselected; no „Termin zuweisen" step before it.
  const startGroupEvent = (chat: PersistedChat) => {
    const ids = (groupMemberPersonsById[chat.id] ?? []).map((p) => p.id);
    const devices = Array.from(new Set(ids.flatMap((id) => recipientDevicesOf(id))));
    onCreateCircleEvent(devices, true, chat.id);
  };
  const confirmAssign = (memberIds: string[], includeSelf: boolean) => {
    if (!assignTarget) return;
    const devices = Array.from(new Set(memberIds.flatMap((id) => recipientDevicesOf(id))));
    // Die Gruppen-Kennung reist mit: aus ihr baut sich der Kreis nach dem
    // Anlegen wieder so auf, wie der Nutzer ihn verlassen hat.
    const groupId = assignTarget.chat.id;
    if (assignTarget.kind === "pinboard" || assignTarget.kind === "poll" || assignTarget.kind === "bring" || assignTarget.kind === "food") {
      const audience = audienceFor(groupId, memberIds);
      const chat = assignTarget.chat;
      const food = assignFood.current;
      assignFood.current = null;
      setAssignTarget(null);
      if (assignTarget.kind === "food" && food?.sendRecipeId) {
        sendRecipeTo(chat, food.sendRecipeId, audience);
        return;
      }
      setComposeAudience(audience);
      if (assignTarget.kind === "pinboard") setComposePinboard(chat);
      else if (assignTarget.kind === "poll") setComposePoll(chat);
      else if (assignTarget.kind === "bring") setComposeBring(chat);
      else setComposeFood({ group: chat, ...(food?.presetRecipeId ? { presetRecipeId: food.presetRecipeId } : {}) });
      return;
    }
    if (assignTarget.kind === "task") onCreateCircleTask(devices, includeSelf, groupId);
    else if (assignTarget.kind === "list") onCreateCircleList(devices, includeSelf, groupId);
    setAssignTarget(null);
  };
  const [composePinboard, setComposePinboard] = useState<PersistedChat | null>(null);
  const [composeBring, setComposeBring] = useState<PersistedChat | null>(null);
  // „Essen" (0.1.107): the offer sheet — new, editing, or opened from a recipe in Kochen.
  const [composeFood, setComposeFood] = useState<{ group: PersistedChat; offer?: FoodOffer; presetRecipeId?: string } | null>(null);
  useEffect(() => {
    if (!initialFoodOffer) return;
    const group = loadPersistedChats().find((c) => c.id === initialFoodOffer.groupId && c.isGroup);
    if (group) {
      setOpenGroupId(group.id);
      // 4115t: whom the offer goes to is asked first, as for „+ Essen".
      assignFood.current = initialFoodOffer.recipeId ? { presetRecipeId: initialFoodOffer.recipeId } : null;
      setAssignTarget({ chat: group, kind: "food" });
    }
    onInitialFoodOfferConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFoodOffer]);
  const [composePoll, setComposePoll] = useState<PersistedChat | null>(null);
  const [composeCost, setComposeCost] = useState<PersistedChat | null>(null);
  const [budgetConfigTarget, setBudgetConfigTarget] = useState<{ groupId: string; groupName: string } | null>(null);
  const [budgetSpendTarget, setBudgetSpendTarget] = useState<{ groupId: string; groupName: string } | null>(null);
  const [budgetLedgerTarget, setBudgetLedgerTarget] = useState<{ groupId: string; groupName: string } | null>(null);
  // Absage zum Gruppen-Anruf, gebunden an DIE Gruppe, an der sie entstand.
  const [groupCallError, setGroupCallError] = useState<{ chatId: string; text: string } | null>(null);

  /** Gruppen-Anruf: alle Mitglieder anklingeln (Mesh-Grenze 8 inkl. mir). */
  const startGroupCallForGroup = useCallback((chat: PersistedChat, mediaType: "audio" | "video") => {
    const members = loadGroupMembers(chat.id);
    // Warum ein Anruf nicht geht, sagt der Gruppen-Anruf der App-Ebene selbst
    // (1966ae) — hier steht nur, WO: an DIESER Gruppe, darum ihre Kennung dazu;
    // in einer Liste aus Gruppen wäre sonst nicht zu sehen, welche gemeint ist
    // (`0 App Module.md` 0.1.56).
    const showReason = (text: string) => setGroupCallError({ chatId: chat.id, text });
    const reason = onStartGroupCall(
      { memberDeviceIds: members.map((m) => m.deviceId), contextName: chat.name, mediaType, groupId: chat.id },
      showReason,
    );
    setGroupCallError(reason ? { chatId: chat.id, text: reason } : null);
  }, [onStartGroupCall]);

  // Momente: Vollansicht + Compose-Sheet.
  const [momentView, setMomentView] = useState<Moment | null>(null);
  /**
   * 1490bc: the open moment lies only in the COLD archive (opened from the
   * window „Alle Momente"). Then `momentView` is the copy read from there, and
   * heart, comment and withdrawal go through the archive's own paths.
   */
  const [momentViewArchived, setMomentViewArchived] = useState(false);
  const openMoment = useCallback((m: Moment, archived: boolean) => {
    setMomentViewArchived(archived);
    setMomentView(m);
  }, []);
  /** 1490bc: the window „Alle Momente" of the open group. */
  const [momentsWindowOpen, setMomentsWindowOpen] = useState(false);
  // 4234: the timetable's page („Plan bearbeiten" / „Stundenplan anlegen")
  // stands in place of the group window, under the same head.
  const [timetablePage, setTimetablePage] = useState<TimetablePageOpen | null>(null);
  // 4698 (0.1.119): the page behind an area card's gear.
  // 4699aj: an entry opened from an area page goes through Alltag and back —
  // the way home lands on that page again, not on the group card.
  const [areaPage, setAreaPageState] = useState<{ groupId: string; area: GroupAreaKey } | null>(() =>
    initialOpenGroupId && rememberedAreaPage?.groupId === initialOpenGroupId ? rememberedAreaPage : null);
  const setAreaPage = (next: { groupId: string; area: GroupAreaKey } | null) => {
    rememberedAreaPage = next;
    setAreaPageState(next);
  };
  const [taskPlaces, setTaskPlaces] = useState(loadTaskPlaces);
  useEffect(() => {
    const reload = () => setTaskPlaces(loadTaskPlaces());
    window.addEventListener(TASK_PLACES_EVENT, reload);
    return () => window.removeEventListener(TASK_PLACES_EVENT, reload);
  }, []);
  // The one task card's buttons, the same as in Alltag (4698).
  // 5261: the report sheet (member) and „Meldung prüfen" (owner) of a
  // confirmation task, as in Alltag.
  const [reportingGroupTask, setReportingGroupTask] = useState<{ task: Task; occDate?: string } | null>(null);
  const [decidingGroupTask, setDecidingGroupTask] = useState<{ task: Task; report: WaitingReport; occDate?: string } | null>(null);
  const taskMe = identity?.deviceId ?? "";
  const taskOwnIds = useOwnIds(taskMe);
  const taskActions = useTaskCardActions({
    tasks: snapshot.tasks,
    taskLists: snapshot.taskLists,
    myDeviceId: taskMe,
    myName: ownShareableName(),
    ownIds: taskOwnIds,
    refresh: () => setSnapshot(loadSnapshot()),
    // 5261: a confirmation task's report sheet opens here, in the group — the
    // way through Alltag opened the task's editor instead (locked for a member).
    onReport: setReportingGroupTask,
  });
  const taskApproval = useTaskApprovalActions({
    myDeviceId: taskMe,
    myName: ownShareableName(),
    ownIds: taskOwnIds,
    todayIsoStr: familyRewardToday(),
    refresh: () => setSnapshot(loadSnapshot()),
  });
  /**
   * The group's tasks as cards, open ones first. A series stands by its next
   * OPEN day (5261): today's done occurrence no longer pulls the whole series
   * under „Erledigt" — it stands there for today beside the next open one —
   * and a series whose next day lies far ahead (monthly, yearly) is still
   * shown. Only a series with no open day left is done.
   */
  const groupTaskEntries = (groupId: string): GroupTaskEntry[] => {
    const today = familyRewardToday();
    const dayAhead = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return toDateStr(d);
    };
    const finished = (item: Task) => isFinishedForCard(item, snapshot.tasks, taskMe, taskOwnIds);
    const out: GroupTaskEntry[] = [];
    for (const task of snapshot.tasks) {
      if (!task.groupId || currentGroupId(task.groupId) !== groupId || task.listId || task.parentTaskId) continue;
      if (!task.recurrence) {
        out.push({ item: task, done: circleTaskDone(task) || finished(task) });
        continue;
      }
      // Near days first; only when none of them is open, up to two years on.
      const near = expandTaskOccurrences([task], today, dayAhead(60));
      const nextOpen = near.find((o) => !finished(o))
        ?? expandTaskOccurrences([task], dayAhead(61), dayAhead(731)).find((o) => !finished(o));
      const todays = near[0]?.dueDate === today && finished(near[0]) ? near[0] : undefined;
      if (nextOpen) out.push({ item: nextOpen, done: false });
      if (todays) out.push({ item: todays, done: true });
      else if (!nextOpen && near[0]) out.push({ item: near[0], done: true });
    }
    return out.sort((a, b) => (a.done !== b.done ? (a.done ? 1 : -1) : (a.item.dueDate || "9999").localeCompare(b.item.dueDate || "9999")));
  };
  /**
   * 5310 (Aras, Fassung 4): the group-tasks page's three parts. „Offen" holds
   * what can or must be done now — due today or earlier, or without a date,
   * and not waiting on a trigger. „Kommend" holds a one-off from tomorrow on
   * and each series only with its next round: its first open day from
   * tomorrow on and every further one within one period (interval × unit)
   * from there — daily: tomorrow only, weekly on Mo+Do: both days of that
   * week. Waiting ones stand at its end. „Erledigt" as before. The group card
   * keeps `groupTaskEntries` (every task with its next day).
   */
  const groupTaskPageParts = (groupId: string): { open: Task[]; coming: ComingTaskEntry[]; done: Task[] } => {
    const today = familyRewardToday();
    const shift = (iso: string, days: number, months = 0) => {
      const d = new Date(`${iso}T00:00:00`);
      if (months) d.setMonth(d.getMonth() + months);
      d.setDate(d.getDate() + days);
      return toDateStr(d);
    };
    const tomorrow = shift(today, 1);
    const finished = (item: Task) => isFinishedForCard(item, snapshot.tasks, taskMe, taskOwnIds);
    const mineOf = (task: Task) => !(task.invitedMembers?.length) || ownMemberIndex(task.invitedMembers, taskMe, taskOwnIds) >= 0;
    const waits = (task: Task) => !isTaskVisible(task, snapshot.tasks, today, snapshot.events);
    /** The day after one period from `from`, exclusive end of a round. */
    const roundEnd = (task: Task, from: string): string => {
      const rule = task.recurrence ? parseRRule(task.recurrence) : null;
      const n = Math.max(1, rule?.interval ?? 1);
      switch (rule?.freq) {
        case "WEEKLY": return shift(from, 7 * n);
        case "MONTHLY": return shift(from, 0, n);
        case "YEARLY": return shift(from, 0, 12 * n);
        default: return shift(from, n);
      }
    };
    const open: Task[] = [];
    const coming: ComingTaskEntry[] = [];
    const waiting: ComingTaskEntry[] = [];
    const done: Task[] = [];
    for (const task of snapshot.tasks) {
      if (!task.groupId || currentGroupId(task.groupId) !== groupId || task.listId || task.parentTaskId) continue;
      const mine = mineOf(task);
      if (!task.recurrence) {
        if (circleTaskDone(task) || finished(task)) done.push(task);
        else if (waits(task)) waiting.push({ item: task, waiting: true, mine });
        else if (!task.dueDate || task.dueDate <= today) open.push(task);
        else coming.push({ item: task, day: task.dueDate, waiting: false, mine });
        continue;
      }
      // As on the group card: near days first, only when none is open up to two years on.
      const near = expandTaskOccurrences([task], today, shift(today, 60));
      const far = () => expandTaskOccurrences([task], shift(today, 61), shift(today, 731));
      const nextOpen = near.find((o) => !finished(o)) ?? far().find((o) => !finished(o));
      const todays = near[0]?.dueDate === today && finished(near[0]) ? near[0] : undefined;
      if (todays) done.push(todays);
      else if (!nextOpen && near[0]) done.push(near[0]);
      if (!nextOpen) continue;
      if (waits(task)) { waiting.push({ item: nextOpen, waiting: true, mine }); continue; }
      // An occurrence always carries its day (`master@YYYY-MM-DD`).
      const dayOf = (o: Task) => o.dueDate ?? "";
      if (dayOf(nextOpen) <= today) open.push(nextOpen);
      const first = dayOf(nextOpen) >= tomorrow
        ? nextOpen
        : (near.find((o) => dayOf(o) >= tomorrow && !finished(o)) ?? far().find((o) => !finished(o)));
      if (!first) continue;
      const last = shift(roundEnd(task, dayOf(first)), -1);
      for (const o of expandTaskOccurrences([task], dayOf(first), last)) {
        if (!finished(o)) coming.push({ item: o, day: o.dueDate, waiting: false, mine });
      }
    }
    const byDay = (a?: string, b?: string) => (a || "9999").localeCompare(b || "9999");
    open.sort((a, b) => byDay(a.dueDate, b.dueDate));
    coming.sort((a, b) => byDay(a.day, b.day));
    done.sort((a, b) => byDay(a.dueDate, b.dueDate));
    return { open, coming: [...coming, ...waiting], done };
  };
  /**
   * 4699 (card 0.1.121): a group's appointments — only those with its group
   * id; the coming ones by their next day, the past ones newest first. Its
   * creator opens one as „Termin bearbeiten", for everybody else nothing opens.
   */
  const groupEventEntries = (groupId: string): GroupEventEntry[] => {
    const today = familyRewardToday();
    const ahead = new Date();
    ahead.setDate(ahead.getDate() + 366);
    const back = new Date();
    back.setDate(back.getDate() - 366);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const persons = groupMemberPersonsById[groupId] ?? [];
    const tagOf = (people: string[]): AudienceTag => {
      const named = new Set(people.map((d) => personIndex.personIdOf(d)));
      const inside = persons.filter((p) => named.has(personIndex.personIdOf(p.id)));
      if (!inside.length) return { kind: "self" };
      if (inside.length >= persons.length) return { kind: "all" };
      return { kind: "person", persons: inside };
    };
    const coming: { item: CircleEventItem; mine: boolean }[] = [];
    const past: { item: CircleEventItem; mine: boolean }[] = [];
    for (const ev of snapshot.events) {
      if (!ev.groupId || currentGroupId(ev.groupId) !== groupId) continue;
      // 4699as: the row names who it is for — the invited, never the viewers
      // („Für alle in der Gruppe sichtbar" only lets the others see it).
      const inviteeIds = (ev.invitees ?? []).map((i) => i.deviceId);
      const people = [...new Set(inviteeIds.filter((id) => !taskOwnIds.has(id)))];
      const mine = !ev.organizerDeviceId || taskOwnIds.has(ev.organizerDeviceId);
      const next = eventDatesInRange(ev, today, toDateStr(ahead))[0];
      const make = (date: string): CircleEventItem => ({ key: `ev-${ev.id}`, eventId: ev.id, title: ev.title, date, startTime: ev.startTime, ...eventEnd(ev), people, onlyHere: ev.organizerAttending === false });
      if (next) { coming.push({ item: make(next), mine }); continue; }
      const last = ev.rrule
        ? eventDatesInRange(ev, toDateStr(back), toDateStr(yesterday)).at(-1)
        : (ev.date < today ? ev.date : undefined);
      if (last) past.push({ item: make(last), mine });
    }
    // 4699n: received invitations of this group (its id kept on receipt) —
    // never mine, so nothing opens on a tap.
    for (const inv of snapshot.invitations) {
      if (inv.blocked || !inv.groupId || currentGroupId(inv.groupId) !== groupId) continue;
      if (inv.myStatus === "declined") continue;
      // A series or a span by its next day, as the own ones.
      const asEvent = inv as unknown as CalendarEvent;
      const next = eventDatesInRange(asEvent, today, toDateStr(ahead))[0];
      const last = next ? undefined : (inv.rrule ? eventDatesInRange(asEvent, toDateStr(back), toDateStr(yesterday)).at(-1) : (inv.date < today ? inv.date : undefined));
      const date = next ?? last;
      if (!date) continue;
      const item: CircleEventItem = { key: `inv-${inv.eventId}`, eventId: `invite-${inv.eventId}`, title: inv.title, date, startTime: inv.startTime, ...eventEnd(asEvent), people: [inv.organizerDeviceId] };
      (next ? coming : past).push({ item, mine: false });
    }
    coming.sort((a, b) => (a.item.date + a.item.startTime).localeCompare(b.item.date + b.item.startTime));
    past.sort((a, b) => (b.item.date + b.item.startTime).localeCompare(a.item.date + a.item.startTime));
    const row = ({ item, mine }: { item: CircleEventItem; mine: boolean }, isPast: boolean): GroupEventEntry => ({
      key: item.key,
      past: isPast,
      row: (
        <CircleEventRow
          key={item.key}
          item={item}
          tag={tagOf(item.people)}
          onOpen={mine ? () => onOpenCalendar({ kind: "event", eventId: item.eventId, date: item.date, edit: true }, groupId) : undefined}
        />
      ),
    });
    return [...coming.map((e) => row(e, false)), ...past.map((e) => row(e, true))];
  };
  const renderGroupTaskCard = (groupId: string) => (item: Task): ReactNode => (
    <TaskCard
      key={item.id}
      item={item}
      allTasks={snapshot.tasks}
      subs={[]}
      timeBlockById={NO_TIME_BLOCKS}
      blockTypeCatalog={[]}
      myDeviceId={taskMe}
      day={familyRewardToday()}
      todayIso={familyRewardToday()}
      calendarEvents={snapshot.events}
      onDone={(id) => taskActions.handleToggleItem(id)}
      onIncrement={taskActions.handleIncrementCounter}
      onDecrement={taskActions.handleDecrementCounter}
      onSnooze={taskActions.handleSnoozeItem}
      onCancel={(id) => taskActions.handleCancelItem(id)}
      onWithdrawReport={taskActions.handleToggleItem}
      onOpenApproval={(task, report, occDate) => setDecidingGroupTask({ task, report, occDate })}
      onOpenItem={(task) => onOpenCalendar({ kind: "task", taskId: task.id.split("@")[0], date: task.dueDate || undefined }, groupId)}
      onKeepRevoked={(id) => { keepRevokedTask(id); setSnapshot(loadSnapshot()); }}
      onDeleteRevoked={(id) => { deleteRevokedTask(id); setSnapshot(loadSnapshot()); }}
      onSubDone={taskActions.handleToggleItem}
      showOccurrenceDay
    />
  );
  /** 4871: a done group task's master, whether I made it, and deleting it. */
  const groupTaskMaster = (item: Task): Task => snapshot.tasks.find((tk) => tk.id === item.id.split("@")[0]) ?? item;
  const groupTaskMine = (master: Task): boolean => !isContentLockedFor(master, taskMe);
  /** Mine: gone for the whole group (revoke); someone else's: gone on my devices only (decline). */
  const deleteGroupTasks = (items: Task[]) => {
    for (const item of items) removeTask(groupTaskMaster(item).id);
    setSnapshot(loadSnapshot());
  };
  /**
   * 5310: a card under „Kommend" — the one task card, only to look at (Aras
   * Q1121): no Erledigt/Verschieben/Absagen; a waiting one carries „Wartet
   * auf: …" as in Alltag. The creator's tap still opens the editor.
   */
  const renderGroupComingCard = (groupId: string) => (entry: ComingTaskEntry): ReactNode => {
    const today = familyRewardToday();
    const item = entry.item;
    return (
      <TaskCard
        key={`coming-${item.id}`}
        item={item}
        allTasks={snapshot.tasks}
        subs={[]}
        timeBlockById={NO_TIME_BLOCKS}
        blockTypeCatalog={[]}
        myDeviceId={taskMe}
        day={entry.day ?? today}
        todayIso={today}
        calendarEvents={snapshot.events}
        onDone={NO_TASK_ACTION}
        onIncrement={NO_TASK_ACTION}
        onDecrement={NO_TASK_ACTION}
        onSnooze={NO_TASK_ACTION}
        onWithdrawReport={NO_TASK_ACTION}
        onOpenItem={(task) => onOpenCalendar({ kind: "task", taskId: task.id.split("@")[0], date: task.dueDate || undefined }, groupId)}
        onSubDone={NO_TASK_ACTION}
        lookOnly
        waitingHint={entry.waiting ? taskBlockedHint(groupTaskMaster(item), snapshot.tasks, snapshot.events, today, t) : undefined}
        showOccurrenceDay={!entry.waiting}
      />
    );
  };
  const renderGroupDoneCard = (groupId: string) => (item: Task): ReactNode => {
    const master = groupTaskMaster(item);
    const mine = groupTaskMine(master);
    return (
      <DoneTaskCard
        key={item.id}
        task={item}
        myDeviceId={taskMe}
        ownIds={taskOwnIds}
        asksOthers={mine && taskDeleteAsksOthers(master)}
        series={!!master.recurrence}
        onReopen={taskViewOnly(master) ? undefined : () => taskActions.handleReopenItem(item.id)}
        onEdit={mine ? () => onOpenCalendar({ kind: "task", taskId: master.id, date: item.dueDate || undefined }, groupId) : undefined}
        onDelete={doneTaskDeletable(item, master, taskMe, taskOwnIds).one ? () => deleteGroupTasks([item]) : undefined}
      />
    );
  };
  // 1490bg: the window opened at an album, a person or a tag (from the full view's „Nur bei dir").
  const [momentsOpenAt, setMomentsOpenAtState] = useState<MomentsOpenAt | null>(null);
  const setMomentsOpenAt = (at: { filter: MomentsFilter; key: string }) => {
    setMomentsOpenAtState({ ...at, nonce: Date.now() });
    setMomentsWindowOpen(true);
  };
  /**
   * 1490bc: the open group's moments in the cold archive — read once when the
   * group opens, again when the feed changes (the drain moves moments there)
   * or an archived moment changed here. `null` = not read yet.
   */
  const [groupArchive, setGroupArchive] = useState<{ groupId: string; moments: Moment[]; failed: boolean } | null>(null);
  const [archiveTick, setArchiveTick] = useState(0);
  /** 1490bc: is this moment in the warm feed? Read at the moment of the action. */
  const isWarmMoment = (id: string) => loadMoments().some((m) => m.id === id);
  /**
   * Absage zu einer eigenen Handlung am Moment (1381). `where` sagt, unter
   * WELCHEM Knopf sie steht — in einer Ansicht mit Herz, Kommentar und
   * Zurückziehen wäre sonst nicht zu sehen, welcher gemeint ist
   * (`0 App Module.md` 0.1.56).
   */
  const [momentError, setMomentError] = useState<{ where: string; text: string } | null>(null);
  /**
   * Der Momente-Speicher dieses Geräts ist dicht — ein ZUSTAND, kein Ereignis
   * (1381). Er trifft auch, was im Hintergrund eintrifft: ein Moment, den mir
   * jemand schickt, wird dann nicht gespeichert und meldet sich (richtigerweise)
   * auch nicht. Dafür gibt es keinen Knopf, unter den eine Absage gehörte —
   * das steht als Status-Karte an der betroffenen Stelle und bleibt, bis es
   * vorbei ist (`0 App Module.md` 0.1.13).
   */
  // 1445: Die Karte selbst hängt jetzt am gemeinsamen Baustein
  // (`StorageFailureNotice`) und hört dort auf `LOCAL_WRITE_EVENT`. Hier bleibt
  // nur der Satz für die einzelne Absage beim Posten (unten).
  /**
   * Der Satz zur Absage — er nennt den Ausweg, nicht nur das Scheitern (**P14**).
   * Ein gesperrter Seiten-Speicher bekommt einen eigenen: „schaff Platz" wäre
   * dort ein Rat, der ins Leere läuft.
   */
  const momentBlockedText = useCallback(
    (blocked: MomentBlocked) => {
      if (blocked === "nosmall") return t("kreis.composeKeepSmallFailed");
      if (blocked !== "storage") return t("kreis.momentGone");
      return momentsStorageFailure() === "blocked" ? t("kreis.storageBlockedBody") : t("kreis.momentStorageFull");
    },
    [t],
  );
  /** Rückfrage vor der Moderations-Entfernung (1323) — der Moment, um den es geht. */
  const [moderateConfirm, setModerateConfirm] = useState<Moment | null>(null);
  /** Zähler: der Gründer-Beleg dieses Geräts ist neu gerechnet (1673). */
  const [founderPrimed, setFounderPrimed] = useState(0);
  /** Zähler: nach der Beglaubigungs-Geste noch einmal rechnen (1673). */
  const [founderPrimeAgain, setFounderPrimeAgain] = useState(0);

  /**
   * Fanout-Ziele eines Moments: die Zustell-Geräte von Autor + Empfängern, ohne
   * mich. Anker sind Autor und die genannten Empfänger — die stehen immer drin;
   * aufgefächert wird nur auf BELEGTE Geschwister-Geräte (1648g).
   *
   * Meine EIGENEN Zweitgeräte stehen hier bewusst NICHT drin (1060): sie sind
   * keine Kontakte, es entsteht also nie eine 1:1-Leitung zu ihnen — jedes Paket
   * dorthin landete unzustellbar in der Momente-Outbox und weckte das eigene
   * Gerät für nichts. Zwischen meinen Geräten läuft der Abgleich über den
   * Daten-Verteiler (`moments.ts`, Topf `moment`).
   *
   * DIE ZEILE `ids.delete` GREIFT DABEI HEUTE INS LEERE, und sie bleibt trotzdem
   * (Entscheidung des CEO, 1648l). Gemessen (Prüfer 1648k): meine übrigen Geräte
   * sind gar nicht erst in der Menge, weil weder der volle noch der Beweis-Index
   * die eigene KONTO-Liste als Quelle hat — nur mein AKTUELLES Gerät kann über
   * Autor oder Empfänger hereinkommen, und genau das entfernt sie. Sie
   * defensiv stehen zu lassen kostet nichts und trägt, sobald sich die
   * Zusammensetzung ändert (1655 will die eigenen Geräte gerade erreichbar
   * machen). Bewusst NICHT auf `deliveryFanOut(…, { exclude })` umgestellt: das
   * schließt genau EIN Gerät aus, diese Zeile alle meine — ein Unterschied in
   * der Zusage, kein Umschreiben.
   */
  const momentFanoutTargets = useCallback(
    (moment: Moment) => {
      const ids = new Set<string>();
      for (const d of recipientDevicesOf(moment.authorDeviceId)) ids.add(d);
      for (const r of moment.recipients ?? []) {
        for (const d of recipientDevicesOf(r.deviceId)) ids.add(d);
      }
      for (const id of ownDeviceIdsIn(moment.groupId ?? "")) ids.delete(id);
      return Array.from(ids);
    },
    [recipientDevicesOf, ownDeviceIdsIn],
  );

  /** Eigenes Herz setzen/zurücknehmen + an Autor und Empfänger fächern. */
  const toggleMomentHeart = useCallback(
    (moment: Moment, on: boolean) => {
      if (!identity) return;
      setMomentError(null);
      const me = meInGroup(moment.groupId); // 3301 (H5c)
      if (!me) return; // 3347g: not under the page in a profile's group
      if (!isWarmMoment(moment.id)) {
        // 1490bc: a moment that lies only in the archive — the same message, through the archive.
        void setOwnArchivedMomentHeart(moment.id, { deviceId: me, name: ownShareableNameAs(me) }, on).then(async (archived) => {
          if ("blocked" in archived) {
            setMomentError({ where: `heart:${moment.id}`, text: momentBlockedText(archived.blocked) });
            return;
          }
          window.dispatchEvent(new CustomEvent("aregoland-send-moment-react", {
            detail: { msg: archived.done, recipientDeviceIds: momentFanoutTargets(moment) },
          }));
          const fresh = await readArchivedMomentNow(moment.id);
          if (fresh) setMomentView((cur) => (cur?.id === fresh.id ? fresh : cur));
          setArchiveTick((n) => n + 1);
        });
        return;
      }
      const result = setOwnMomentHeart(moment.id, { deviceId: me, name: ownShareableNameAs(me) }, on);
      // Nichts gespeichert heißt: nichts gesendet. Ein Herz, das nur bei den
      // anderen ankäme, stünde hier beim nächsten Blick nicht da (1381).
      if ("blocked" in result) {
        setMomentError({ where: `heart:${moment.id}`, text: momentBlockedText(result.blocked) });
        return;
      }
      window.dispatchEvent(
        new CustomEvent("aregoland-send-moment-react", {
          detail: { msg: result.done, recipientDeviceIds: momentFanoutTargets(moment) },
        }),
      );
    },
    [identity, meInGroup, momentFanoutTargets, momentBlockedText],
  );

  /** Eigenen Kommentar anlegen + an Autor und Empfänger fächern. */
  const commentMoment = useCallback(
    (moment: Moment, text: string) => {
      if (!identity) return false;
      setMomentError(null);
      const me = meInGroup(moment.groupId); // 3301 (H5c)
      if (!me) return false; // 3347g: not under the page in a profile's group
      if (!isWarmMoment(moment.id)) {
        // 1490bc: through the archive, see the heart above.
        return addOwnArchivedMomentComment(moment.id, { deviceId: me, name: ownShareableNameAs(me) }, text).then(async (archived) => {
          if ("blocked" in archived) {
            if (archived.blocked !== "empty") setMomentError({ where: `comment:${moment.id}`, text: momentBlockedText(archived.blocked) });
            return false;
          }
          window.dispatchEvent(new CustomEvent("aregoland-send-moment-comment", {
            detail: { msg: archived.done, recipientDeviceIds: momentFanoutTargets(moment) },
          }));
          const fresh = await readArchivedMomentNow(moment.id);
          if (fresh) setMomentView((cur) => (cur?.id === fresh.id ? fresh : cur));
          setArchiveTick((n) => n + 1);
          return true;
        });
      }
      const result = addOwnMomentComment(moment.id, { deviceId: me, name: ownShareableNameAs(me) }, text);
      if ("blocked" in result) {
        // `empty` ist kein Fehler — da war schlicht nichts zu senden.
        if (result.blocked !== "empty") {
          setMomentError({ where: `comment:${moment.id}`, text: momentBlockedText(result.blocked) });
        }
        return false;
      }
      window.dispatchEvent(
        new CustomEvent("aregoland-send-moment-comment", {
          detail: { msg: result.done, recipientDeviceIds: momentFanoutTargets(moment) },
        }),
      );
      return true;
    },
    [identity, meInGroup, momentFanoutTargets, momentBlockedText],
  );

  /** Eigenen Moment zurückziehen: Fern-Rückzug an alle Ziel-Geräte + lokal löschen. */
  const revokeOwnMoment = useCallback(
    (moment: Moment) => {
      // 3347g: a profile's group whose keys are not here — the revoke could not go out.
      if (!identity || !meInGroup(moment.groupId)) return false;
      const ids = new Set<string>();
      for (const r of moment.recipients ?? []) {
        for (const d of recipientDevicesOf(r.deviceId)) ids.add(d);
      }
      // Eigene Geräte raus (1060): zu ihnen führt keine 1:1-Leitung. Der Rückzug
      // erreicht sie über die Lösch-Notiz des Verteilers (`removeMomentLocal`).
      for (const id of ownDeviceIds) ids.delete(id);
      // ERST lokal wegnehmen, dann senden (1381): geht das Wegnehmen nicht
      // durch, läge der Moment hier weiter, während er bei allen anderen
      // verschwindet — und zurückziehen ließe er sich nie wieder.
      setMomentError(null);
      const sendRevoke = () => {
        const msg: MomentRevokeMessage = {
          _t: "moment_revoke",
          momentId: moment.id,
          authorDeviceId: moment.authorDeviceId,
          deletedAt: new Date().toISOString(),
        };
        window.dispatchEvent(
          new CustomEvent("aregoland-send-moment-revoke", {
            detail: { msg, recipientDeviceIds: Array.from(ids), groupId: moment.groupId },
          }),
        );
      };
      if (!isWarmMoment(moment.id)) {
        // 1490bc: a moment that lies only in the archive — taken away there first, then out (1381).
        return removeArchivedMomentLocal(moment.id).then((ok) => {
          if (!ok) { setMomentError({ where: `revoke:${moment.id}`, text: momentBlockedText("gone") }); return false; }
          sendRevoke();
          setArchiveTick((n) => n + 1);
          return true;
        });
      }
      if (!removeMomentLocal(moment.id)) {
        setMomentError({ where: `revoke:${moment.id}`, text: momentBlockedText("storage") });
        return false;
      }
      sendRevoke();
      return true;
    },
    [identity, meInGroup, recipientDevicesOf, ownDeviceIds, momentBlockedText],
  );

  /**
   * Moderation (1323): der Gründer/Admin entfernt einen FREMDEN Moment aus seiner
   * Gruppe. Zustellung wie beim Zurückziehen — Fanout an Autor-Geräte +
   * Empfänger-Geräte, offline über die Momente-Outbox mit dem STILLEN Weck-Typ
   * `revoke`. Die eigenen Geräte erreicht die Entfernung über die Lösch-Notiz des
   * Verteilers (`removeMomentLocal`).
   *
   * Ob es angenommen wird, entscheidet jede Gegenstelle in ihrem EIGENEN Spiegel
   * (`mayModerateGroup` in `moments.ts`) — dieser Aufruf behauptet nichts.
   */
  const removeForeignMoment = useCallback(
    (moment: Moment) => {
      if (!identity || !meInGroup(moment.groupId)) return false; // 3347g
      // Wie beim eigenen Rückzug: erst hier weg, dann hinaus (1381).
      setMomentError(null);
      dropMomentFromPending(moment.id);
      const sendRemoval = () => {
        const msg: MomentRevokeMessage = {
          _t: "moment_revoke",
          momentId: moment.id,
          authorDeviceId: moment.authorDeviceId,
          deletedAt: new Date().toISOString(),
          removedBy: { name: ownShareableNameAs(meInGroup(moment.groupId)) },
        };
        window.dispatchEvent(
          new CustomEvent("aregoland-send-moment-revoke", {
            detail: { msg, recipientDeviceIds: momentFanoutTargets(moment), groupId: moment.groupId },
          }),
        );
      };
      if (!isWarmMoment(moment.id)) {
        // 1490bc: the founder removes a moment that lies only in the archive.
        return removeArchivedMomentLocal(moment.id).then((ok) => {
          if (!ok) { setMomentError({ where: `moderate:${moment.id}`, text: momentBlockedText("gone") }); return false; }
          sendRemoval();
          setArchiveTick((n) => n + 1);
          return true;
        });
      }
      if (!removeMomentLocal(moment.id)) {
        setMomentError({ where: `moderate:${moment.id}`, text: momentBlockedText("storage") });
        return false;
      }
      sendRemoval();
      return true;
    },
    [identity, meInGroup, momentFanoutTargets, momentBlockedText],
  );

  /**
   * Darf ich diesen Moment als Gründer/Admin seiner Gruppe entfernen?
   *
   * `moderationGroupIdOf` statt `moment.groupId`: eine nur ABGELEITETE Kennung
   * (Nachzug 11.2) begründet nichts — dieselbe Regel, die auch die Annahme des
   * Pakets entscheidet. Sonst zeigte der Knopf ein Recht an, das die Gegenstelle
   * gar nicht befolgt, und wer ihn tippt, hielte das für einen Fehler.
   */
  const canModerateMoment = useCallback(
    (moment: Moment) =>
      !!identity
      && !ownDeviceIdsIn(moment.groupId ?? "").has(moment.authorDeviceId)
      && mayModerateMoment(moment, meInGroup(moment.groupId)),
    // `founderPrimed` (1673): der Gründer-Beleg entsteht asynchron, die Regel
    // liest ihn synchron — ohne die Abhängigkeit bliebe der Knopf nach dem
    // Beleg aus, bis irgendetwas anderes neu zeichnet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identity, ownDeviceIdsIn, meInGroup, founderPrimed],
  );

  /**
   * Warum der Moderations-Knopf an diesem fremden Moment FEHLT, wenn es einen
   * Grund gibt (1673, **P14**). Jede Lage, in der die Gruppe mir gehört und
   * der Knopf trotzdem fehlt, trägt einen — auch die, in der keine Geste hilft:
   * dort sagt der Satz, wo es geht (Befund 1673f).
   *
   *  - `"device-gone"` — alte Gruppen-Kennung, und der eigene Mitglieds-Eintrag
   *    benennt ein Gerät, das nicht mehr zum Konto gehört. Derselbe Grund und
   *    derselbe Wortlaut wie im Gruppen-Profil (11.41).
   *  - `"needs-cert"` — gebundene Gruppe MEINES Kontos, aber dieses Gerät hat
   *    den Konto-Schlüssel nicht beglaubigt; ohne das entsteht kein Gründer-Beleg,
   *    und die anderen nähmen das Paket nicht an. Auflösbar mit einer Geste.
   *  - `"old-device-id"`, `"group-unknown"`, `"unprovable"` — die übrigen Nein
   *    aus {@link primeOwnFounderActor}, jeder mit eigenem Satz und ohne Geste.
   *    `"group-unknown"` heilt von selbst: der Effekt fragt neu, sobald sich die
   *    Mitglieder der Gruppe ändern.
   *
   * Bei einer Gruppe, die jemand anderem gehört, steht nichts (**P13**) — dort
   * fehlt nichts.
   */
  type ModerationGapReason = "device-gone" | "needs-cert" | "old-device-id" | "group-unknown" | "unprovable";
  const [moderationGap, setModerationGap] = useState<{ momentId: string; reason: ModerationGapReason } | null>(null);
  const [certBusy, setCertBusy] = useState(false);
  const [certError, setCertError] = useState(false);
  const momentViewId = momentView?.id ?? null;
  const momentViewGroupId = momentView ? moderationGroupIdOf(momentView) : "";
  const momentViewForeign = !!momentView && !ownDeviceIds.has(momentView.authorDeviceId);
  useEffect(() => {
    setModerationGap(null);
    setCertError(false);
    if (!identity || !momentViewId || !momentViewGroupId || !momentViewForeign) return;
    let cancelled = false;
    void (async () => {
      const ownership = await groupOwnership(momentViewGroupId, identity.deviceId);
      let reason: ModerationGapReason | null = null;
      if (!ownership.mine && ownership.reason === "device-gone") reason = "device-gone";
      else if (ownership.mine && ownership.via === "anchor") {
        // Legt den Beleg über dieselbe Prüfung ab wie ein Empfänger; danach
        // liest `canModerateMoment` ihn. Jedes Nein außer `not-mine` ist ein
        // Grund — `not-mine` kann hier nach dem Anker-Ja nicht kommen.
        const ready = await primeOwnFounderActor(momentViewGroupId);
        if (ready !== "ok" && ready !== "not-mine") reason = ready;
      }
      if (cancelled) return;
      setFounderPrimed((n) => n + 1);
      setModerationGap(reason ? { momentId: momentViewId, reason } : null);
    })();
    return () => { cancelled = true; };
  }, [identity, momentViewId, momentViewGroupId, momentViewForeign, founderPrimeAgain]);
  // Kommt der Mitglieder-Spiegel der offenen Gruppe erst jetzt an (oder ändert
  // er sich), neu fragen — sonst bliebe `"group-unknown"` stehen, obwohl es
  // längst geht.
  useEffect(() => {
    if (!momentViewGroupId) return;
    return subscribeGroupMembersChanged((changed) => {
      if (changed === null || changed === momentViewGroupId) setFounderPrimeAgain((n) => n + 1);
    });
  }, [momentViewGroupId]);
  // 2950f: the open moment was revoked (by its author, or from another of my
  // devices) — it is gone from the feed, so the sheet goes
  // too instead of showing a stale copy with heart and comment still live.
  useEffect(() => {
    // 1490bc: not for a moment opened from the archive — it was never in the feed.
    if (momentViewId && !momentViewArchived && !snapshot.moments.some((m) => m.id === momentViewId)) setMomentView(null);
  }, [momentViewId, momentViewArchived, snapshot.moments]);

  // 3110: Das Fenster einer Gruppe — der Weg in den Chat oben, darunter jeder
  // sichtbare Bereich als eigene Karte, „Gruppe verwalten" als letzte Karte.
  // Gibt es die Gruppe nicht mehr (entfernt, verlassen), schließt das Fenster
  // von selbst und der Kreis steht wieder da.
  const openGroup = openGroupId ? allGroups.find((c) => c.id === openGroupId) ?? null : null;
  // 1490bc: a different group (or none) — the window „Alle Momente" belongs to the one it was opened in.
  // 4938: a copy created in another group opens that group's „Plan bearbeiten" —
  // the page waits here across the switch of the open group.
  const pendingTimetablePage = useRef<TimetablePageOpen | null>(null);
  useEffect(() => {
    setMomentsWindowOpen(false);
    setMomentPageGroupId(null);
    const next = pendingTimetablePage.current;
    pendingTimetablePage.current = null;
    setTimetablePage(next && next.groupId === openGroupId ? next : null);
  }, [openGroupId]);
  // 1490bc: the open group's moments in the cold archive. Read when the group
  // opens and again, a moment later, when the feed changed — the drain moves
  // moments there on a write — or an archived moment changed here. Only while a
  // group window is open: the Kreis list never reads the archive (**P10**).
  useEffect(() => {
    if (!openGroupId) { setGroupArchive(null); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      void readArchivedMomentsOfActiveProfile().then(
        (all) => { if (alive) setGroupArchive({ groupId: openGroupId, moments: all.filter((m) => momentInGroup(m, openGroupId)), failed: false }); },
        () => { if (alive) setGroupArchive({ groupId: openGroupId, moments: [], failed: true }); },
      );
    };
    const later = () => { if (timer) clearTimeout(timer); timer = setTimeout(load, 1_000); };
    load();
    window.addEventListener(MOMENTS_EVENT, later);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener(MOMENTS_EVENT, later);
    };
  }, [openGroupId, momentInGroup, archiveTick]);
  useEffect(() => {
    if (openGroupId && !openGroup) setOpenGroupId(null);
  }, [openGroupId, openGroup]);
  const kidsWindowAvailable = snapshot.isChild || snapshot.children.length > 0;
  useEffect(() => {
    if (kidsWindowOpen && !kidsWindowAvailable) setKidsWindowOpen(false);
  }, [kidsWindowOpen, kidsWindowAvailable]);

  // 3454: what is new per place — a „Neu" on the row until the person opened
  // it. Opening hands the news over to the window (it marks the areas that
  // changed while it stays open) and clears it from the list.
  const [kreisNews, setKreisNews] = useState(() => loadKreisNews());
  useEffect(() => {
    const reload = () => setKreisNews(loadKreisNews());
    window.addEventListener(KREIS_NEWS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(KREIS_NEWS_CHANGED_EVENT, reload);
  }, []);
  const [windowNews, setWindowNews] = useState<{ key: string; areas: KreisNewsArea[] } | null>(null);
  const viewingKey = openGroup ? openGroup.id : kidsWindowOpen && kidsWindowAvailable ? KREIS_NEWS_KIDS : null;
  useEffect(() => {
    setKreisNewsViewing(viewingKey);
    setWindowNews(viewingKey ? { key: viewingKey, areas: takeKreisNews(viewingKey) } : null);
    return () => setKreisNewsViewing(null);
  }, [viewingKey]);
  useEffect(() => {
    const live = (e: Event) => {
      const d = (e as CustomEvent<KreisNewsLiveDetail>).detail;
      if (!d) return;
      setWindowNews((w) => (w && w.key === d.key && !w.areas.includes(d.area) ? { key: w.key, areas: [...w.areas, d.area] } : w));
    };
    window.addEventListener(KREIS_NEWS_LIVE_EVENT, live);
    return () => window.removeEventListener(KREIS_NEWS_LIVE_EVENT, live);
  }, []);
  // A removed or left group takes its „Neu" with it. Only while groups stand —
  // an empty list is as likely a Kreis still loading as one without groups.
  useEffect(() => {
    if (allGroups.length === 0) return;
    const places = new Set(allGroups.map((c) => c.id));
    if (kidsWindowAvailable) places.add(KREIS_NEWS_KIDS);
    pruneKreisNews(places);
  }, [allGroups, kidsWindowAvailable]);
  // „+ Gruppe" unter 12 nennt den Menschen, der Ja sagt — dieselbe Quelle wie
  // der Hinweis in „Neue Gruppe" (1588).
  const askGuardianName = snapshot.groupAdmission === "guardian" ? guardianName(null, getVerwalter()) : null;

  const renderGroupWindow = (chat: PersistedChat): ReactNode => {
    // 3301 (H5c): in this group I am the identity it knows — its id marks what
    // is mine, its name goes with what I add, its devices are „my devices".
    const gMyId = kreisDeviceId(chat.id) ?? "";
    const gName = ownShareableNameAs(gMyId);
    const gOwn = ownDeviceIdsIn(chat.id);
    const gMoments = groupMomentsById[chat.id] ?? [];
    const content = groupSharedById[chat.id] ?? { events: { items: [], more: 0 }, tasks: { items: [], more: 0 }, lists: { items: [], more: 0 }, total: 0 };
    // Ein Bereich ist "aktiv", wenn dort etwas liegt — dann blendet
    // der Auflöser ihn auch ohne Einschalten ein (Auto-Aktivität).
    const activity: Partial<Record<GroupAreaKey, boolean>> = {
      events: groupEventEntries(chat.id).length > 0,
      tasks: content.tasks.items.length > 0 || content.tasks.more > 0,
      lists: content.lists.items.length > 0 || content.lists.more > 0,
      moments: gMoments.length > 0,
      pinboard: pinboardCount(chat.id) > 0,
      bring: bringListCount(chat.id) > 0,
      food: foodOfferCount(chat.id) > 0,
      polls: pollCount(chat.id) > 0,
      timetable: timetablePlanCount(chat.id) > 0,
      costs: costCount(chat.id) > 0,
      budget: budgetCount(chat.id) > 0,
    };
    const memberDevicesWithMe = Array.from(groupRecipientDevicesById[chat.id] ?? new Set<string>());
    const removePinboard = (id: string) => announcePinboardEntry(removeOwnPinboardEntry(id), memberDevicesWithMe);
    const announceBring = (list: BringList | null) => announceBringList(list, memberDevicesWithMe);
    const announceFood = (offer: FoodOffer | null) => announceFoodOffer(offer, memberDevicesWithMe);
    const announcePollTo = (p: Poll | null) => announcePoll(p, memberDevicesWithMe);
    const announceCostTo = (kind: "expense" | "settlement", item: Expense | import("@/app/lib/cost-split").Settlement | null) =>
      announceCostItem(kind, item, memberDevicesWithMe);
    const visible = visibleGroupAreas(chat.id, activity);
    // 0.1.78: what leaves the device is gone, what only concerns
    // this device stays. Gone, not greyed — the sentence above the
    // list explains their absence once.
    // 3301 (H5c): a profile's group whose keys are not on this device is read
    // only here — nothing may be added to it under any other identity.
    const ended = endedGroupIds.has(chat.id) || !gMyId;
    const contribute = canContribute && !ended;
    const sections: ReactNode[] = [];
    for (const area of visible) {
      if (area === "events") {
        // 4699 (0.1.121): the group's own appointments (by their group id), a
        // list as high as „Sichtbare Termine in der Gruppe", no count.
        sections.push(
          <GroupEventsCard key="events" entries={groupEventEntries(chat.id)}
            atOnce={taskPlaces.eventGroups[chat.id]?.atOnce ?? TASKS_AT_ONCE_DEFAULT}
            groupName={chat.name}
            onAdd={ended ? undefined : () => startGroupEvent(chat)}
            onSettings={() => setAreaPage({ groupId: chat.id, area: "events" })}
            newsMark={<AreaNewsMark />} />,
        );
      } else if (area === "tasks") {
        // 4698 (0.1.119): the group's own tasks (by their group id), the one
        // task card, a list as high as „Aufgaben auf einmal".
        const place = taskPlaces.groups[chat.id] ?? {};
        sections.push(
          <GroupTasksCard key="tasks" entries={groupTaskEntries(chat.id)}
            atOnce={place.atOnce ?? TASKS_AT_ONCE_DEFAULT}
            groupName={chat.name} renderCard={renderGroupTaskCard(chat.id)}
            onAdd={ended ? undefined : () => startGroupTask(chat)}
            onSettings={() => setAreaPage({ groupId: chat.id, area: "tasks" })}
            newsMark={<AreaNewsMark />} />,
        );
      } else if (area === "lists") {
        sections.push(
          <GroupAreaExtras key="lists" title={t("kreis.areaLists")} icon={<ListChecks size={13} aria-hidden="true" />}
            rows={content.lists.items.map((l) => <CircleListRow key={l.id} list={l} onOpen={() => onOpenCalendar({ kind: "list", listId: l.id }, chat.id)} />)}
            moreCount={content.lists.more} onOpenMore={() => onOpenCalendar()}
            addLabel={t("kreis.childAddListShort")} addAria={t("kreis.groupAddListAria", { name: chat.name })}
            onAdd={ended ? undefined : () => setAssignTarget({ chat, kind: "list" })} onHide={() => setAreaPage({ groupId: chat.id, area: "lists" })} groupName={chat.name} />,
        );
      } else if (area === "moments") {
        sections.push(
          <GroupMomentsSection key="moments" moments={gMoments} likesBlocked={snapshot.likesBlocked}
            olderOnly={gMoments.length === 0 && groupArchive?.groupId === chat.id && groupArchive.moments.length > 0}
            onOpenMoment={(m) => openMoment(m, false)}
            onOpenAll={() => setMomentsWindowOpen(true)}
            canShare={contribute} onShare={() => setMomentPageGroupId(chat.id)}
            onHide={() => setAreaPage({ groupId: chat.id, area: "moments" })} groupName={chat.name} />,
        );
      } else if (area === "pinboard") {
        sections.push(
          <GroupPinboardSection key="pinboard" entries={loadPinboardEntries(chat.id)} myDeviceId={gMyId}
            ownDeviceIds={gOwn}
            canAdd={contribute} onAdd={() => setAssignTarget({ chat, kind: "pinboard" })} onRemove={ended ? undefined : removePinboard}
            onHide={() => setAreaPage({ groupId: chat.id, area: "pinboard" })} groupName={chat.name} />,
        );
      } else if (area === "bring") {
        sections.push(
          <GroupBringSection key="bring" lists={loadBringLists(chat.id)}
            myDeviceId={gMyId} myName={gName} ownDeviceIds={gOwn}
            canAdd={contribute} readOnly={ended} onCreate={() => setAssignTarget({ chat, kind: "bring" })} onAnnounce={announceBring}
            onHide={() => setAreaPage({ groupId: chat.id, area: "bring" })} groupName={chat.name} />,
        );
      } else if (area === "food") {
        sections.push(
          <GroupFoodSection key="food" offers={loadFoodOffers(chat.id)}
            me={{ myDeviceId: gMyId, ownDeviceIds: gOwn, myName: gName }}
            canAdd={contribute} readOnly={ended} onCreate={() => setAssignTarget({ chat, kind: "food" })}
            onEdit={(offer) => setComposeFood({ group: chat, offer })} onAnnounce={announceFood}
            onHide={() => setAreaPage({ groupId: chat.id, area: "food" })} groupName={chat.name} />,
        );
      } else if (area === "polls") {
        sections.push(
          <GroupPollSection key="polls" polls={loadPolls(chat.id)}
            myDeviceId={gMyId} myName={gName} ownDeviceIds={gOwn}
            canAdd={contribute} readOnly={ended} onCreate={() => setAssignTarget({ chat, kind: "poll" })} onAnnounce={announcePollTo}
            onHide={() => setAreaPage({ groupId: chat.id, area: "polls" })} groupName={chat.name} />,
        );
      } else if (area === "timetable") {
        sections.push(
          <GroupTimetableSection key="timetable" groupId={chat.id} groupName={chat.name}
            plans={loadTimetablePlans(chat.id)}
            canEdit={contribute} mayChange={(p) => mayChangeTimetable(p, (id) => id === gMyId || gOwn.has(id))}
            onHide={() => setAreaPage({ groupId: chat.id, area: "timetable" })} onOpenPage={setTimetablePage} />,
        );
      } else if (area === "budget") {
        sections.push(
          <GroupBudgetSection key="budget" groupId={chat.id}
            myDeviceId={gMyId} readOnly={ended}
            onConfigure={() => setBudgetConfigTarget({ groupId: chat.id, groupName: chat.name })}
            onSpend={() => setBudgetSpendTarget({ groupId: chat.id, groupName: chat.name })}
            onOpenLedger={() => setBudgetLedgerTarget({ groupId: chat.id, groupName: chat.name })}
            onRemove={(entry) => announceBudgetForGroup(entry.groupId, "entry", removeBudgetExpense(entry.id, gMyId))}
            onHide={() => setAreaPage({ groupId: chat.id, area: "budget" })} groupName={chat.name} />,
        );
      } else if (area === "costs") {
        sections.push(
          <GroupCostSection key="costs" groupId={chat.id}
            myDeviceId={gMyId} ownDeviceIds={gOwn}
            canAdd={contribute} readOnly={ended} onCreate={() => setComposeCost(chat)} onAnnounce={announceCostTo}
            onHide={() => setAreaPage({ groupId: chat.id, area: "costs" })} groupName={chat.name} />,
        );
      }
    }
    const unread = chat.unreadCount;
    return (
      <>
        {/* 1490bc (0.1.105, Q218): Anruf und Videoanruf stehen links neben
            „Chat öffnen" statt im Kopf — weich im Akzent, der Chat füllt den
            Rest. Der Chat-Kopf behält seine Knöpfe (0.1.1, Ausnahme 3). */}
        {/* 5042 (11.2): a call runs in the group without me — the card with
            the way in stands above the call row. */}
        {!ended && <GroupCallLiveCard groupId={chat.id} onJoin={(withCamera) => onJoinGroupCall(chat.id, withCamera)} />}
        <div className="flex items-center gap-2">
          {!ended && (
            <>
              <Button variant="soft" size="icon" onClick={() => startGroupCallForGroup(chat, "video")} aria-label={t("chat.callVideo")}>
                <Video size={20} aria-hidden="true" />
              </Button>
              <Button variant="soft" size="icon" onClick={() => startGroupCallForGroup(chat, "audio")} aria-label={t("chat.callAudio")}>
                <Phone size={20} aria-hidden="true" />
              </Button>
            </>
          )}
          <Button variant="primary" className="flex-1" onClick={() => onOpenGroupChat(chat)}>
            <MessageCircle size={18} aria-hidden="true" />
            {unread > 0 ? t("kreis.groupOpenChatUnread", { count: unread }) : t("kreis.groupOpenChat")}
          </Button>
        </div>
        {/* Die Absage zum Gruppen-Anruf steht unter dem Weg in den Chat, die
            Knöpfe daneben. Der Bereich steht immer (1745), sonst bleibt sie
            stumm. */}
        <InlineError>{groupCallError?.chatId === chat.id ? groupCallError.text : null}</InlineError>
        {sections.length > 0 ? (
          sections.map((node, i) => {
            // Jeder Bereich ist seine eigene Karte; seine Trennlinie nach oben
            // gehörte zur aufgeklappten Gruppen-Karte und fällt hier weg.
            const key = isValidElement(node) && node.key != null ? String(node.key) : String(i);
            // 3454: the area that got news since the person last looked carries
            // „Neu" in its title line, as long as the window stays open.
            const isNew = windowNews?.key === chat.id && windowNews.areas.includes(key as KreisNewsArea);
            return (
              <div key={key} className="bg-surface border border-line rounded-2xl overflow-hidden *:border-t-0">
                <KreisAreaNewsContext.Provider value={isNew}>{node}</KreisAreaNewsContext.Provider>
              </div>
            );
          })
        ) : (
          <div className="rounded-2xl bg-surface-2 border border-line px-4 py-8 text-center">
            <GroupWindowEmptyText key={chat.id} groupId={chat.id} deviceId={gMyId || identity?.deviceId || ""} ended={ended} />
          </div>
        )}
        <button type="button" onClick={() => setAreaManagerGroup(chat)}
          aria-label={t("kreis.areaManageAria", { name: chat.name })}
          className="w-full bg-surface border border-line rounded-2xl px-3 py-2.5 flex items-center justify-center gap-1.5 min-h-[44px] text-xs font-medium text-fg-muted hover:text-accent hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <Settings2 size={14} aria-hidden="true" /> {t("kreis.areaManage")}
        </button>
      </>
    );
  };

  /** 4234: the timetable's page for a group (the same identity, devices and rights as its area). */
  const renderTimetablePage = (chat: PersistedChat, open: TimetablePageOpen): ReactNode => {
    const gMyId = kreisDeviceId(chat.id) ?? "";
    const gOwn = ownDeviceIdsIn(chat.id);
    const ended = endedGroupIds.has(chat.id) || !gMyId;
    const plans = loadTimetablePlans(chat.id);
    const plan = open.planId ? plans.find((p) => p.id === open.planId) ?? null : null;
    const isMine = (id: string) => id === gMyId || gOwn.has(id);
    const mine = !!plan && isMine(plan.createdBy);
    // 5017: „Wer darf ändern" — the creator, ticked members or all; who may
    // not sees whose plan it is to change.
    const mayChange = !plan || mayChangeTimetable(plan, isMine);
    const people = groupMemberPersonsById[chat.id] ?? [];
    const nameOf = (id: string) =>
      people.find((p) => p.id === id || personIndex.personIdOf(p.id) === personIndex.personIdOf(id))?.name
        ?? resolveMemberName(id, identity?.deviceId ?? "");
    const mayChangeNames = plan && !mayChange && timetableEditMode(plan) !== "all"
      ? [...new Set(timetableEditorIds(plan).filter((id) => !isMine(id)).map(nameOf))]
      : [];
    // 4938: where „Duplizieren" may go — every group in which this device may
    // add (its keys are here and it has not ended), this one among them.
    const copyTargets = allGroups
      .filter((g) => !endedGroupIds.has(g.id) && !!kreisDeviceId(g.id))
      .map((g) => ({ groupId: g.id, name: g.name }));
    // „Anlegen" of a copy: the draft from the source plan, in the target group,
    // under this device's id there. Same group → „{name} (Kopie)".
    const copySource = open.copyFrom ? plans.find((p) => p.id === open.copyFrom!.planId) ?? null : null;
    const copyGroupId = copySource ? open.copyFrom!.targetGroupId : chat.id;
    const draft = copySource
      ? timetableCopyDraft(
        copySource,
        copyGroupId,
        copyGroupId === chat.id ? `${copySource.name} ${t("calendar.copySuffix")}` : copySource.name,
        kreisDeviceId(copyGroupId) ?? "",
      )
      : undefined;
    const announceIn = (p: TimetablePlan | null) =>
      announceTimetablePlan(p, Array.from(groupRecipientDevicesById[p?.groupId ?? chat.id] ?? new Set<string>()));
    return (
      <GroupTimetablePage
        key={`timetable-${chat.id}-${open.planId ?? "new"}-${open.copyFrom ? `copy-${open.copyFrom.planId}-${open.copyFrom.targetGroupId}` : ""}`}
        open={open}
        plan={plan}
        draft={draft}
        plans={plans}
        memberDeviceIds={Array.from(groupRecipientDevicesById[chat.id] ?? new Set<string>())}
        myDeviceId={draft ? kreisDeviceId(copyGroupId) ?? "" : gMyId}
        canEdit={canContribute && !ended && mayChange}
        canRemove={mine}
        editPeople={people}
        myName={ownShareableNameAs(gMyId)}
        mayChangeNames={mayChangeNames}
        groupName={chat.name}
        today={schoolDayOf(heutigerTag())}
        copyTargets={copyTargets}
        onAnnounce={announceIn}
        onClose={(created) => {
          if (!created) { setTimetablePage(null); return; }
          // 4938: after „Anlegen" the new plan's „Plan bearbeiten" opens — in
          // the group it was created in (a copy may have gone to another).
          showTimetablePlan(created.groupId, created.id);
          const next: TimetablePageOpen = { groupId: created.groupId, planId: created.id, card: null };
          if (created.groupId === chat.id) { setTimetablePage(next); return; }
          pendingTimetablePage.current = next;
          setOpenGroupId(created.groupId);
        }}
        onOpenPlan={(planId) => {
          if (planId) showTimetablePlan(chat.id, planId);
          setTimetablePage({ groupId: chat.id, planId, card: null });
        }}
        onCopy={(targetGroupId) => {
          if (!plan) return;
          setTimetablePage({ groupId: chat.id, planId: null, card: null, copyFrom: { planId: plan.id, targetGroupId } });
        }}
      />
    );
  };

  // Die drei Fenster des Kreises teilen Kopf-Menü und Rahmen; nur Titel,
  // Zurück und (bei einer Gruppe) Anruf/Video unterscheiden sich.
  const timetablePageOpen = openGroup && timetablePage && timetablePage.groupId === openGroup.id ? timetablePage : null;
  // 4698: the page behind an area card's gear, for the open group only.
  const areaPageOpen = openGroup && areaPage && areaPage.groupId === openGroup.id ? areaPage : null;
  const areaLabelOf = (area: GroupAreaKey): string => t(AREA_LABEL_KEY[area]);
  const renderAreaPage = (chat: PersistedChat, area: GroupAreaKey): ReactNode => {
    const hide = () => { setGroupAreaHidden(chat.id, area, true); setAreaPage(null); };
    if (area === "events") {
      const place = taskPlaces.eventGroups[chat.id] ?? {};
      const ended = endedGroupIds.has(chat.id) || !(kreisDeviceId(chat.id) ?? "");
      return (
        <GroupEventsPage
          entries={groupEventEntries(chat.id)}
          atOnce={place.atOnce ?? TASKS_AT_ONCE_DEFAULT}
          stage={place.stage ?? EVENT_STAGE_DEFAULT}
          groupName={chat.name}
          onAdd={ended ? undefined : () => startGroupEvent(chat)}
          onAtOnce={(n) => setGroupEventPlace(chat.id, { atOnce: n })}
          onStage={(stage) => setGroupEventPlace(chat.id, { stage })}
          onHide={hide}
        />
      );
    }
    if (area !== "tasks") return <AreaPage area={areaLabelOf(area)} onHide={hide} />;
    const place = taskPlaces.groups[chat.id] ?? {};
    const ended = endedGroupIds.has(chat.id) || !(kreisDeviceId(chat.id) ?? "");
    const parts = groupTaskPageParts(chat.id);
    return (
      <GroupTasksPage
        open={parts.open}
        coming={parts.coming}
        done={parts.done}
        deletable={parts.done.filter((item) => doneTaskDeletable(item, groupTaskMaster(item), taskMe, taskOwnIds).all)}
        today={familyRewardToday()}
        atOnce={place.atOnce ?? TASKS_AT_ONCE_DEFAULT}
        stage={place.stage ?? "none"}
        comingFilter={comingFilterOf(place)}
        groupName={chat.name}
        renderCard={renderGroupTaskCard(chat.id)}
        renderComing={renderGroupComingCard(chat.id)}
        renderDone={renderGroupDoneCard(chat.id)}
        onAdd={ended ? undefined : () => startGroupTask(chat)}
        onAtOnce={(n) => setGroupTaskPlace(chat.id, { atOnce: n })}
        onStage={(stage) => setGroupTaskPlace(chat.id, { stage })}
        onComingFilter={(patch) => setGroupComingFilter(chat.id, patch)}
        onHide={hide}
        onDeleteDone={deleteGroupTasks}
      />
    );
  };
  // 5358: „Neuer Moment" of the open group — it stands over whatever else the
  // group had open as its third level, and back returns there.
  const momentPageOpen = !!openGroup && momentPageGroupId === openGroup.id;
  const windowHeader = openGroup && momentPageOpen
    ? { title: t("kreis.momentNewTitle"), onBack: () => setMomentPageGroupId(null) }
    : openGroup && areaPageOpen
    ? {
        title: areaPageOpen.area === "tasks" ? t("kreis.areaGroupTasks") : t("kreis.areaPageTitle", { area: areaLabelOf(areaPageOpen.area), name: openGroup.name }),
        onBack: () => setAreaPage(null),
      }
    : openGroup && timetablePageOpen
    ? { title: t(timetablePageOpen.planId ? "kreis.timetablePlanEditOpen" : "kreis.timetablePlanTitle"), onBack: () => setTimetablePage(null) }
    : openGroup && momentsWindowOpen
    ? { title: t("kreis.momentsWindowTitle"), onBack: () => setMomentsWindowOpen(false) }
    : openGroup
    ? { title: openGroup.name, onBack: () => setOpenGroupId(null) }
    : kidsWindowOpen && kidsWindowAvailable
      ? { title: snapshot.isChild ? t("kreis.childrenTitleOwn") : t("kreis.childrenTitle"), onBack: () => setKidsWindowOpen(false) }
      : { title: t("kreis.title"), onBack };

  // 4873 (0.1.120): Kreis on the column frame — level 1 the list, level 2 an
  // open group or „Kinder", level 3 what the group opens (an area page, the
  // timetable, the moments window). Each level brings its own head; on the
  // phone only the last one stands, exactly as before.
  const kreisHeader = (title: string, back: () => void, gear = false) => (
    <AppHeader
      title={title}
      onBack={back}
      moduleGear={gear ? { module: "kreis", onSettings: onOpenKreisSettings } : undefined}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
    />
  );
  const kreisPage = (head: ReactNode, body: ReactNode) => (
    <div className="flex flex-col h-full w-full min-h-0 bg-background text-fg font-sans overflow-hidden">
      {head}
      {body}
    </div>
  );
  const kidsOpen = !openGroup && kidsWindowOpen && kidsWindowAvailable;
  const kreisLevels: ColumnLevel[] = [{
    id: "list",
    title: t("kreis.title"),
    node: kreisPage(kreisHeader(t("kreis.title"), onBack, true), (
      <div key="list" className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3 pb-8">

          {/* Der Speicher dieses Geräts nimmt keine Momente mehr an (1381).
              Ein Zustand im Hintergrund, kein Knopfdruck — darum die Status-Karte
              an der Stelle, die er betrifft, mit dem Knopf, der ihn auflöst; sie
              bleibt stehen, bis wieder etwas durchgeht (`0 App Module.md` 0.1.13).
              Der Satz sagt beides: was gerade nicht passiert UND was hilft (P14). */}
          {/* 1445: Dieselbe Karte, jetzt aus dem gemeinsamen Baustein — bis
              dahin war sie hier von Hand gebaut und die einzige ihrer Art. Die
              Unterscheidung `full`/`blocked` und der Knopf, der nur bei `full`
              erscheint, stecken jetzt dort.
              Hier faellt der volle Speicher am schnellsten an: Momente legen
              Foto und Video als TEXT im Schluessel-Speicher ab, nicht im
              Medien-Speicher — voll ist er nach rund 19 bis 33 Fotos oder einem
              einzigen Video (1445b, gemessen). Der eingebaute Deckel von 200
              Momenten wird darum nie erreicht. */}
          <StorageFailureNotice
            keys={MOMENTS_STORAGE_KEYS}
            title={t("kreis.storageFullTitle")}
            fullBody={t("kreis.storageFullBody")}
          />


          {/* 1730o: Gruppen, die dieses Konto anlegen möchte und die auf das Ja
              des Verwalters warten. Sie stehen DORT, wo angelegt wurde, und
              bleiben stehen, bis das Ja kommt oder das Kind sie zurückzieht
              (P14) — kein Toast. Sie sehen nicht aus wie eine Gruppe (keine
              Karte, kein Chat, kein Anruf): was noch keine Gruppe ist, darf
              nicht wie eine aussehen (P16).
              Die Region steht immer im Baum und wechselt nur ihren Inhalt: der
              erste Wunsch kommt dazu, während der Mensch schon hier ist
              (0.1.13). */}
          <LiveRegion tone="polite" className="space-y-2">
            {snapshot.heldCreations.map((c) => {
              const who = guardianName(null, snapshot.guardians);
              const reason = snapshot.groupAdmission === "guardian"
                ? (who ? t("kreis.groupCreateWaiting", { name: who }) : t("kreis.groupCreateWaitingNoName"))
                : snapshot.groupAdmission === "self"
                  ? t("kreis.groupCreateNoLongerNeeded")
                  : t("kreis.groupCreateNobodyCanAnswer");
              return (
                <div key={c.requestId} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-fg truncate">{c.name}</p>
                      <p className="text-xs text-fg-muted mt-0.5">{reason}</p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                      aria-label={t("kreis.groupCreateWithdrawAria", { name: c.name })}
                      aria-describedby={creationWithdrawError === c.requestId ? `creation-withdraw-${c.requestId}` : undefined}
                      onClick={() => {
                        setCreationWithdrawError(withdrawGroupCreation(c.requestId) ? null : c.requestId);
                      }}
                    >
                      {t("kreis.groupCreateWithdraw")}
                    </Button>
                  </div>
                  {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
                  <InlineError id={`creation-withdraw-${c.requestId}`}>{creationWithdrawError === c.requestId ? t("kreis.groupCreateWithdrawFailed") : null}</InlineError>
                </div>
              );
            })}
          </LiveRegion>

          {/* 1950w: Der Stand MEINER Einladung — je Gruppe, bei der noch etwas
              offen ist, eine Zeile. Sie stand zuerst in der Gruppen-Karte, und
              die ist zugeklappt: gemessen sah der Mensch nach dem Toast nichts
              mehr, auch nicht nach einem Neustart (1950u). Darum steht sie HIER,
              in derselben Zeilen-Form wie die wartenden Wünsche und Einladungen
              daneben, und NUR hier — eine zweite Kopie in der Karte wäre ein
              zweiter Stand (**A22**).
              `arrived` steht nicht: das ist der Normalfall und wurde beim
              Einladen gesagt. Was durch ist, verschwindet von selbst — der
              Snapshot hört auf `GROUP_INVITE_STATUS_EVENT` und
              `GROUP_EVENT_PENDING_EVENT`. Der Satz spricht nur über die eigene
              Sendung, nie über die Eingeladenen (**P9**). Kein Knopf: `lost`
              greift der nächste Start von selbst auf, und was der Mensch dafür
              tun kann, sagt der Satz (**P14**).
              2038: `stopped` steht mit hier — es ist der Zustand, den es bis
              dahin gar nicht gab, und ohne den die Zeile „dein Gerät schickt
              sie weiter, bis sie da ist" über eine Sendung stand, die niemand
              mehr versuchte (**P16**). Er verschwindet NICHT von selbst: der
              Eintrag bleibt liegen, und das ist Absicht. */}
          <LiveRegion tone="polite" className="space-y-2">
            {allGroups.map((chat) => {
              // 0.1.78: ONE row per group above the list, and the membership
              // sentence wins — both answer „what is the matter with this
              // group", and only this one carries the reason. No button: what
              // the person can do, the sentence says; the way to remove the
              // group stays the one it always was (11.26, **P9**). Damped, not
              // danger: nothing failed, nothing is running out (**P13**).
              if (endedGroupIds.has(chat.id)) {
                return (
                  <div key={chat.id} className="rounded-2xl bg-surface-2 border border-line px-4 py-3">
                    <p className="text-sm font-medium text-fg truncate">{chat.name}</p>
                    <p className="text-xs text-fg-muted mt-0.5">{membershipEndedSentence(t)}</p>
                  </div>
                );
              }
              const stand = groupInviteStatus(chat.id);
              // 4219 (0.1.68): an invitation still on its way gets no row — the
              // row comes only once something did not arrive (Aras 4219j).
              if (stand !== "stopped" && stand !== "lost") {
                // 2754 (0.1.68): ONE row per group — the invitation's own
                // sentence above wins, it carries a reason. Otherwise the fold
                // of every Sendung of mine into this group: sign and bare word,
                // muted, „Erneut senden" only at the X and below the word.
                // Never which sort, never which human, never a count (**P9**).
                // 4219: only at the X — „In Zustellung" is no row of its own any more.
                const zustand = circleSending.states.get(chat.id);
                if (zustand !== "not-delivered") return null;
                return (
                  <div key={chat.id} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2" data-sending-state={zustand}>
                    <div>
                      <p className="text-sm font-medium text-fg truncate">{chat.name}</p>
                      <GroupSendingWord state={zustand} />
                      <SendingLinesList
                        lines={circleLines.lines.get(chat.id) ?? []}
                        open={sendingLinesOpen.has(chat.id)}
                        onToggle={() => setSendingLinesOpen((prev) => {
                          const next = new Set(prev);
                          if (next.has(chat.id)) next.delete(chat.id); else next.add(chat.id);
                          return next;
                        })}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={t("kreis.sendingRetryAria", { name: chat.name })}
                        onClick={() => { resendCircleGroup(chat.id); }}
                      >
                        {t("calendar.resend")}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={t("kreis.sendingGiveUpAria", { name: chat.name })}
                        onClick={() => setGiveUp({ groupId: chat.id, name: chat.name, what: "group" })}
                      >
                        {t("kreis.sendingGiveUp")}
                      </Button>
                    </div>
                  </div>
                );
              }
              return (
                <div key={chat.id} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2">
                  <div>
                    <p className="text-sm font-medium text-fg truncate">{chat.name}</p>
                    <p className="text-xs mt-0.5 text-danger">
                      {t(stand === "lost" ? "kreis.inviteLost" : "kreis.inviteStopped")}
                    </p>
                  </div>
                  {/* 2038 (Card 0.1.68): NUR bei `stopped`. Bei `lost` greift der
                      nächste Start es von selbst auf — ein Knopf verspräche dort
                      einen zweiten, schnelleren Weg, den es nicht gibt (**P16**).
                      UNTER dem Text und nicht daneben: die Zeile trägt einen
                      GRUND, und daneben bliebe ihm auf einem 340-px-Schirm eine
                      Spalte von rund 150 px. Den Grund für den Knopf zu quetschen
                      hieße, den Ausweg auf Kosten dessen zu geben, wovon er ein
                      Ausweg ist (**P14**). Die Regel, die zwischen beiden
                      Plätzen entscheidet, steht in 0.1.68.
                      4219: daneben „Nicht mehr senden" — die hängende Einladung
                      selbst aufgeben, mit einer Nachfrage. */}
                  {stand === "stopped" && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={inviteRetrying === chat.id}
                        aria-label={t("kreis.inviteRetryAria", { name: chat.name })}
                        aria-describedby={inviteRetryError === chat.id ? `invite-retry-${chat.id}` : undefined}
                        onClick={() => {
                          setInviteRetryError(null);
                          setInviteRetrying(chat.id);
                          void onRetryInvite(chat.id)
                            .then((ok) => setInviteRetryError(ok ? null : chat.id))
                            .catch(() => setInviteRetryError(chat.id))
                            .finally(() => setInviteRetrying(null));
                        }}
                      >
                        {t("kreis.inviteRetry")}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={inviteRetrying === chat.id}
                        aria-label={t("kreis.sendingGiveUpAria", { name: chat.name })}
                        onClick={() => setGiveUp({ groupId: chat.id, name: chat.name, what: "invite" })}
                      >
                        {t("kreis.sendingGiveUp")}
                      </Button>
                    </div>
                  )}
                  {/* Immer gerendert, nur der Satz ist bedingt (0.1.56, 0.1.64). */}
                  <InlineError id={`invite-retry-${chat.id}`}>
                    {inviteRetryError === chat.id ? t("kreis.inviteRetryFailed") : null}
                  </InlineError>
                </div>
              );
            })}
          </LiveRegion>

          {/* 1705 (Card 0.1.80): Eine Ankündigung über eine Gruppe, die DIESES
              Gerät schon hält — „sie ist auf eine andere Kennung umgezogen" —,
              die es nicht bestätigen konnte. Es tut dann das einzig Sichere: es
              lässt stehen, was es hält (**S17**, **P16**). Bis 1705 sagte an
              dieser Stelle NICHTS etwas, und unter Stufe 12 ist das die härtere
              Gestalt — die Ankündigung zählt dort als brandneue Gruppe, die
              Einladung liegt beim Verwalter, als träte das Kind einer Gruppe
              bei, in der es seit Monaten ist. Das Kind sah gar nichts: ein
              „geht nicht" ohne jeden Grund (**P14**).

              DER SATZ BERICHTET, WAS DIESES GERÄT GETAN HAT, nie was das Paket
              behauptet. Es hat nicht gemessen, dass die Ankündigung falsch ist,
              sondern dass es sie nicht bestätigen KONNTE (**A17**).

              DER NAME KOMMT AUS DEM EIGENEN SPIEGEL und kann gar nicht vom
              Draht kommen: er ist `chat.name` aus der eigenen Karte, und keiner
              der fünf Sätze hat einen Platzhalter — die ANGEKÜNDIGTE Gruppe
              wird nie benannt („eine zweite Gruppe"). Es gibt also keinen
              Schlitz, den ein Paket erreichen könnte (**S17**). Das ist der
              Unterschied zur abgelehnten Einladung in 0.1.68, wo der
              Gruppen-Name bewusst NICHT dasteht.

              DARUM LIEST EIN KIND UNTER 12 DENSELBEN SATZ wie alle anderen. Die
              Fremd-Schirmung nebenan (`childLocked`) nimmt den MITGEREISTEN
              Text aus einer Zeile (**R1**); hier ist keiner drin, den man
              herausnehmen könnte.

              WELCHER der fünf Sätze es wird, entscheidet `refusedGroupMoveLine`
              und nicht diese Stelle — aus dem, was dieses Gerät hält, nie aus
              der Stufe des Kontos (0.1.80). Ausgelagert aus demselben Grund wie
              bei `heldInvitationLine` (2025g): sonst hinge der Satz, den der
              Mensch LIEST, an einer Bedingung, die kein Prüflauf anfasst.

              UND DER NAME WIRD VERGLICHEN, BEVOR ER BEHAUPTET WIRD (1705m,
              Befund des Testers). Die Zeile sagte „mit demselben Namen", ohne je
              hingesehen zu haben — sie bestand die einzige Prüfung, die sich die
              erste Runde gestellt hatte (kein Platzhalter im Satz), und war
              trotzdem falsch, während die Karte darunter
              „KLICK-HIER-GEWINNSPIEL" hieß. Die beiden Namen liegen hier längst
              (`chat.name` aus der eigenen Karte, und der Name der wartenden
              Einladung bzw. der aufgenommenen Gruppe); gefragt wurde nur nie.
              Verglichen wird in der Satz-Wahl selbst, damit diese Stelle kein
              nacktes `true` hineinreichen kann (**S12**).

              VERGLICHEN, NICHT GEZEIGT — darauf steht die ganze Sicherheit. Der
              Name einer angekündigten Gruppe kam ursprünglich vom Draht; auf dem
              Schirm wäre er eine frei gewählte Zeile eines Fremden (**S17**,
              **R1**). Was hier herauskommt, ist ein Bit, das zwischen zwei
              Sätzen wählt, die WIR geschrieben haben.

              `text-fg-muted`, nicht `text-danger`: die Gefahr-Zeilen darüber
              sind die EIGENE Sendung des Menschen, die geendet ist. Das hier
              entstand im Hintergrund, während er nichts gedrückt hat, es fehlt
              nichts und keine Frist läuft (0.1.65, 0.1.78 — was den Unterschied
              trägt, ist der Satz, nicht die Farbe). Die Region bleibt `polite`.

              KEIN KNOPF: die Gestalt mit der wartenden Einladung hat ihren
              eine Zeile tiefer („Einladung entfernen"), die mit der zweiten
              Gruppe den gewöhnlichen Weg, eine zu entfernen (11.26), und die
              schlichte nichts zu tun — dort nennt der Satz den Menschen, der es
              auflösen kann, nach seiner ROLLE (**P14**, **A22**).
              Sie steht direkt ÜBER den wartenden Einladungen, damit das, worauf
              sie zeigt, darunter steht. */}
          <LiveRegion tone="polite" className="space-y-2">
            {allGroups.map((chat) => {
              const announced = refusedGroupMoveFor(chat.id);
              if (!announced) return null;
              const key = refusedGroupMoveLine({
                ownName: chat.name,
                waitingInvitation: snapshot.heldInvitations.find((i) => i.groupId === announced) ?? null,
                announcedGroup: snapshot.groupChats.find((c) => c.id === announced) ?? null,
              });
              return (
                <div key={`move-${chat.id}`} className="rounded-2xl bg-surface-2 border border-line px-4 py-3">
                  <p className="text-sm font-medium text-fg truncate">{chat.name}</p>
                  <p className="text-xs mt-0.5 text-fg-muted">{t(key)}</p>
                </div>
              );
            })}
          </LiveRegion>

          {/* 1950: Einladungen, die angekommen sind und auf eine Entscheidung
              warten. Sie stehen HIER, wo die Gruppen stehen, und bleiben
              stehen, bis sie durch sind — kein Toast, der vorbeizieht.
              Sie sehen nicht aus wie eine Gruppe (kein Chat, kein Anruf): was
              noch keine Gruppe ist, darf nicht wie eine aussehen (**P16**).
              Der Satz darunter sagt, WER am Zug ist (**P14**) — ein Verwalter,
              der gefragt ist; ein Verwalter, den es noch braucht; oder die
              eigene Altersstufe. Vor 1950 stand hier gar nichts: beim Urteil
              `guardian` wusste nur der Verwalter von der Einladung, beim Urteil
              `none` erfuhr niemand etwas.
              Die Region steht immer im Baum und wechselt nur ihren Inhalt
              (0.1.13). */}
          <LiveRegion tone="polite" className="space-y-2">
            {snapshot.heldInvitations.map((inv) => {
              const from = snapshot.childLocked ? "" : resolveGroupSenderName({
                groupId: inv.groupId,
                senderDeviceId: inv.senderDeviceId,
                wireName: inv.members.find((m) => m.deviceId === inv.senderDeviceId)?.displayName,
                myDeviceId: identity?.deviceId ?? null,
              });
              const who = guardianName(null, snapshot.guardians);
              // 2025: DIE ZEILE LIEST DIE BITTE, NICHT NUR DAS URTEIL. „Wartet
              // auf das Ja von Papa" darf nur dastehen, wenn Papa wirklich
              // gefragt ist — `guardianAsked` sagt das seit 2025 als Tatsache
              // und nicht mehr als Absicht (`parkGroupInvitation`). Ging die
              // Frage nicht raus, steht hier, WORAN es liegt und wer es lösen
              // kann (**P14**), statt eine Entscheidung zu behaupten, um die
              // niemand gebeten wurde (**P16**). Genau das war Support #128.
              // 2025g: WELCHE der Zeilen es wird, entscheidet `heldInvitationLine`
              // und nicht mehr diese Stelle — ein Lauf kann die Wahl damit ohne
              // Browser messen (`tests/guardian-group-request.smoke.mjs`, 10a–10f).
              // Vorher hing der Satz, den der Mensch LIEST, an einer Bedingung,
              // die kein Lauf anfasste: der Tester nahm den `guardianAsked`-Zweig
              // heraus und alles blieb gruen (2025g).
              const linie = heldInvitationLine({
                admission: snapshot.groupAdmission,
                guardianAsked: inv.guardianAsked,
                guardianName: who,
                isChild: snapshot.isChild,
              });
              const reason = t(linie.key, linie.params);
              // DER MITGEREISTE TEXT STEHT NICHT AUF DEM SCHIRM EINES
              // KIND-KONTOS AUF 0/6 (**R1**). Gruppen-Name und Absender-Name
              // kommen ungeprüft von der Leitung, und der Einladungs-Weg fragt
              // vor dieser Stelle NICHT nach Kontakt oder Verwalter-Freigabe —
              // er bindet nur den Absender an seine Leitung. Für ein Kind unter
              // 12 ist genau das der Weg, den die Fremd-Schirmung sonst zum
              // Verwalter umlenkt; ihn hier auf den Schirm zu holen, hieße
              // einem Fremden zwei frei wählbare Zeilen beim Kind zu geben.
              // Der Verwalter bekommt beides weiterhin — dort ist es mediiert.
              //
              // Dass etwas WARTET, steht trotzdem da: das ist die Zusage aus
              // **P16**, und sie braucht den fremden Text nicht.
              // 1950o: Und ein Weg, sie wegzuräumen — dieselbe Zeilen-Form wie
              // beim Anlege-Wunsch nebenan (**A13**). Das ist KEINE Ablehnung:
              // es verlässt kein Signal das Gerät, der Einladende erfährt davon
              // nichts und soll es auch nicht (**P9**). Darum heißt der Knopf
              // „entfernen" und nicht „ablehnen".
              return (
                <div key={inv.groupId} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      {snapshot.childLocked ? (
                        <p className="text-sm font-medium text-fg">{t("kreis.inviteWaitingPlain")}</p>
                      ) : (
                        <>
                          <p className="text-sm font-medium text-fg truncate">{inv.name || t("kreis.inviteUnnamedGroup")}</p>
                          <p className="text-xs text-fg-muted mt-0.5">{t("kreis.inviteFrom", { name: from })}</p>
                        </>
                      )}
                      <p className="text-xs text-fg-muted mt-1">{reason}</p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                      aria-label={snapshot.childLocked
                        ? t("kreis.inviteDismissAriaPlain")
                        : t("kreis.inviteDismissAria", { name: inv.name || t("kreis.inviteUnnamedGroup") })}
                      aria-describedby={inviteDismissError === inv.groupId ? `invite-dismiss-${inv.groupId}` : undefined}
                      onClick={() => {
                        setInviteDismissError(dismissGroupInvitation(inv.groupId) ? null : inv.groupId);
                      }}
                    >
                      {t("kreis.inviteDismiss")}
                    </Button>
                  </div>
                  {/* Immer gerendert, nur der Satz ist bedingt (0.1.64, 1745i). */}
                  <InlineError id={`invite-dismiss-${inv.groupId}`}>
                    {inviteDismissError === inv.groupId ? t("kreis.inviteDismissFailed") : null}
                  </InlineError>
                </div>
              );
            })}
            {/* 2170 (card 0.1.87): the same row, once the invitation went
                through and no group came of it. It does not vanish — it
                changes its sentence, below the live invitations, because what
                still needs a decision stands above what is only explained.
                Which of the four sentences is decided by `doneInvitationLine`
                off what this device holds, never here and never off the level.
                NO GROUP NAME, for everyone: the entry keeps nothing but the
                identifier, so there is nothing to show — structural, not
                `childLocked`. And a control, unlike 0.1.78/0.1.80: this row
                hangs on no group one could remove, so without it it would
                stand for ever (**P5**). It takes only the row (**P9**). */}
            {snapshot.doneInvitations.map((done) => (
              <div key={`done-${done.groupId}`} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-fg">{t("kreis.inviteDonePlain")}</p>
                    <p className="text-xs text-fg-muted mt-1">{t(doneInvitationLine(done.groupId))}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    aria-label={t("kreis.inviteDoneDismissAria")}
                    aria-describedby={inviteDismissError === `done-${done.groupId}` ? `invite-done-dismiss-${done.groupId}` : undefined}
                    onClick={() => {
                      setInviteDismissError(dismissDoneGroupInvitation(done.groupId) ? null : `done-${done.groupId}`);
                    }}
                  >
                    {t("kreis.inviteDoneDismiss")}
                  </Button>
                </div>
                <InlineError id={`invite-done-dismiss-${done.groupId}`}>
                  {inviteDismissError === `done-${done.groupId}` ? t("kreis.inviteDoneDismissFailed") : null}
                </InlineError>
              </div>
            ))}
          </LiveRegion>

          {/* 2038 (Support #130, Card 0.1.68): Eine Einladung, die dieses Gerät
              nicht PRÜFEN konnte. Gemessen ist dafür genau ein ehrlicher Weg
              erreichbar (2038i): die Uhren der beiden Geräte gehen um mehr
              auseinander, als der Nachweis zulässt. Bis 2038 endete das hier
              spurlos — sie sah nichts, er sah „unterwegs" (**P16**).

              WAS HIER NICHT STEHT, und jedes Stück davon ist ein Riegel:
              · Der GRUPPEN-NAME nicht. Er käme von der Leitung, und der
                Nachweis, der für ihn eingestanden hätte, ist genau der, der
                nicht aufging (**S17**). Er wird darum gar nicht erst abgelegt.
              · Der Name des Absenders kommt aus der KASKADE (0.1.60), nie vom
                Draht — und die Zeile entsteht ohnehin nur, wo dieses Gerät
                schon eine Zeile zu ihm hat (`hasLocalRowFor`, **S13**).
              · WESSEN Uhr falsch geht, steht nicht da. Der Versatz ist
                symmetrisch; auf sein Gerät zu zeigen wäre geraten (**A17**) und
                eine Aussage über ihn (**P9**).
              Weil kein fremder Text darauf steht, braucht die Zeile auch keine
              eigene Fassung für ein Kind unter 12: es gibt nichts, was die
              Fremd-Schirmung wegnehmen müsste.

              Sie verspricht NICHT, dass die Einladung von allein kommt — es
              muss jemand erneut senden, und genau das sagt der Satz. */}
          <LiveRegion tone="polite" className="space-y-2">
            {snapshot.uncheckableInvites.map((u) => {
              const from = resolveGroupSenderName({
                groupId: "",
                senderDeviceId: u.senderDeviceId,
                myDeviceId: identity?.deviceId ?? null,
              });
              return (
                <div key={u.senderDeviceId} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2">
                  <p className="text-xs text-fg-muted">{t("kreis.inviteUncheckable", { name: from })}</p>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t("kreis.inviteDismissAriaPlain")}
                    aria-describedby={uncheckableDismissError === u.senderDeviceId ? `invite-uncheckable-${u.senderDeviceId}` : undefined}
                    onClick={() => {
                      setUncheckableDismissError(dropUncheckableInvitation(u.senderDeviceId) ? null : u.senderDeviceId);
                    }}
                  >
                    {t("kreis.inviteDismiss")}
                  </Button>
                  <InlineError id={`invite-uncheckable-${u.senderDeviceId}`}>
                    {uncheckableDismissError === u.senderDeviceId ? t("kreis.inviteDismissFailed") : null}
                  </InlineError>
                </div>
              );
            })}
          </LiveRegion>
          {/* Selbst-erstellte Gruppen — die Haupt-Ansicht des Kreises (Aras 609cx:
              Social-Ecke für Gruppen). Jede Gruppe ist eine Zeilen-Karte; ein
              Tippen öffnet ihr eigenes Fenster (3110) mit Chat, Anruf/Video und
              ihren Bereichen — alles bezogen auf die Mitglieder genau dieser
              Gruppe. */}
          {allGroups.length > 0 ? (
            <div className="space-y-2">
              {allGroups.map((chat) => (
                <GroupCard key={chat.id} chat={chat} news={kreisNews[chat.id]?.areas} current={openGroupId === chat.id} onOpen={() => { setKidsWindowOpen(false); setOpenGroupId(chat.id); }} />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl bg-surface-2 border border-line px-4 py-8 text-center">
              <p className="text-sm text-fg-muted">{canCreateGroup ? t("kreis.groupsEmpty") : t("kreis.groupsEmptyChild")}</p>
            </div>
          )}

          {/* Kinder — erscheint beim Verknüpfen eines Kindes; ein Kind-Konto
              sieht hier „Deine Familie" mit seinen Verwaltern. Eine Zeile wie
              eine Gruppe, die ihr eigenes Fenster öffnet (3110). */}
          {snapshot.isChild ? (
            <KreisRowCard
              leading={<SectionTile icon={Baby} tone="green" />}
              title={t("kreis.childrenTitleOwn")}
              subtitle={kreisNews[KREIS_NEWS_KIDS] ? newsSubtitle(t, kreisNews[KREIS_NEWS_KIDS].areas) : undefined}
              mark={kreisNews[KREIS_NEWS_KIDS] ? <NewsBadge /> : undefined}
              current={!openGroupId && kidsWindowOpen}
              onOpen={() => { setOpenGroupId(null); setKidsWindowOpen(true); }}
            />
          ) : snapshot.children.length > 0 ? (
            <KreisRowCard
              leading={<SectionTile icon={Baby} tone="green" />}
              title={t("kreis.childrenTitle")}
              subtitle={kreisNews[KREIS_NEWS_KIDS]
                ? newsSubtitle(t, kreisNews[KREIS_NEWS_KIDS].areas)
                : t("kreis.childrenSummary", { count: snapshot.children.length })}
              mark={kreisNews[KREIS_NEWS_KIDS] ? <NewsBadge /> : undefined}
              current={!openGroupId && kidsWindowOpen}
              onOpen={() => { setOpenGroupId(null); setKidsWindowOpen(true); }}
            />
          ) : null}

          {/* Die Anlege-Karten stehen UNTER dem, was sie ergänzen (0.1.49
              `form="card"`) — vorher lagen beide Wege im Kopf-Menü. „+ Kind"
              sieht ein Kind-Konto nie. */}
          {canCreateGroup && (
            <AddEntryButton
              form="card"
              label={t("kreis.plusGroup")}
              ariaLabel={t("kreis.createGroup")}
              hint={snapshot.groupAdmission === "guardian"
                ? (askGuardianName
                  ? t("kreis.plusGroupHintAsk", { name: askGuardianName })
                  : t("kreis.plusGroupHintAskNoName"))
                : t("kreis.plusGroupHint")}
              onClick={() => setCreateGroupOpen(true)}
            />
          )}
          {!snapshot.isChild && (
            <AddEntryButton
              form="card"
              label={t("kreis.plusChild")}
              ariaLabel={t("kreis.addChild")}
              hint={t("kreis.plusChildHint")}
              onClick={onAddChild}
            />
          )}
        </div>
      </div>
    )),
  }];
  if (openGroup) {
    kreisLevels.push({
      id: "group",
      title: openGroup.name,
      // „Zurück" closes this level and all to its right (0.1.120).
      node: kreisPage(kreisHeader(openGroup.name, () => { setAreaPage(null); setTimetablePage(null); setMomentsWindowOpen(false); setMomentPageGroupId(null); setOpenGroupId(null); }), (
      <div key={`group-${openGroup.id}`} className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          {renderGroupWindow(openGroup)}
        </div>
      </div>

      )),
    });
    const third = momentPageOpen && identity ? (
      <MomentComposePage
        key={`moment-${openGroup.id}`}
        circleId={openGroup.id}
        circleLabel={openGroup.name}
        members={groupMemberPersonsById[openGroup.id] ?? []}
        onShare={async (text, photo, video, keepSmall, extra, assigned) => {
          const failed = await postMomentIn(openGroup, text, photo, video, keepSmall, extra, assigned);
          if (failed) return failed;
          setMomentPageGroupId(null);
          return null;
        }}
      />

    ) : areaPageOpen ? (
      <div key={`area-${openGroup.id}-${areaPageOpen.area}`} className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="pb-8">{renderAreaPage(openGroup, areaPageOpen.area)}</div>
      </div>

    ) : timetablePageOpen ? (
        renderTimetablePage(openGroup, timetablePageOpen)

    ) : momentsWindowOpen ? (
      <MomentsWindow
        key={`moments-${openGroup.id}`}
        warm={groupMomentsById[openGroup.id] ?? []}
        archived={groupArchive?.groupId === openGroup.id ? groupArchive.moments.filter(momentShown) : null}
        archiveFailed={groupArchive?.groupId === openGroup.id && groupArchive.failed}
        onOpenMoment={openMoment}
        openAt={momentsOpenAt}
      />

    ) : null;
    if (third) {
      kreisLevels.push({ id: "area", title: windowHeader.title, node: kreisPage(kreisHeader(windowHeader.title, windowHeader.onBack), third) });
    }
  } else if (kidsOpen) {
    kreisLevels.push({
      id: "kids",
      title: windowHeader.title,
      node: kreisPage(kreisHeader(windowHeader.title, windowHeader.onBack), (
      <div key="kids" className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          {snapshot.isChild ? (
            <div className="space-y-3">
              {/* 1725 (Karte 0.1.91): Hat dieses Gerät einen Verwalter mangels
                  Anker verworfen, steht hier der Grund und der Weg — an Stelle
                  von „Noch keine Verwalter verknüpft.", nicht zusätzlich. Der
                  Ansage-Bereich steht immer (0.1.64): die Karte erscheint und
                  geht mitten in der Sitzung. Kein Knopf: der Weg ist
                  „Elternteil verknüpfen" direkt darunter, der Text nennt ihn. */}
              <LiveRegion tone="polite">
                {snapshot.guardianDropped && (
                  <StatusCard
                    tone="warning"
                    icon={<Unlink size={18} />}
                    title={t("kreis.guardianDroppedTitle")}
                    description={t("kreis.guardianDroppedText")}
                  />
                )}
              </LiveRegion>
              {!snapshot.guardianDropped && (
                <p className="text-xs text-fg-muted">{t("kreis.childGuardiansHint")}</p>
              )}
              {snapshot.guardians.length === 0 ? (
                !snapshot.guardianDropped && <p className="text-xs text-fg-muted">{t("kreis.guardiansEmpty")}</p>
              ) : (
                <div className="space-y-1">
                  {snapshot.guardians.map((gid) => (
                    <GuardianRow key={gid} deviceId={gid} onOpen={() => onOpenPersonChat(gid, resolveSenderDisplayName(gid))} />
                  ))}
                </div>
              )}
              {/* Kind-Einstieg in den Verwalter-Verknüpfungs-Flow (Scan + Code).
                  Seit 609cm die Settings-„Familie"-Zeile entfiel, war dies für
                  ein Kind sonst nicht mehr erreichbar (Support #84). */}
              <AddEntryButton className="mt-2" onClick={onLinkGuardian} label={t("kreis.linkGuardian")} />
              {identity && (
                <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
                  <PocketMoneySection
                    childId={identity.deviceId}
                    childName={ownDisplayName()}
                    canConfigure={false}
                    onOpenLedger={() => identity && setPocketLedgerSheet({ childId: identity.deviceId, childName: ownDisplayName(), canCorrect: false })}
                    onAction={(mode) => setPocketAction({ mode, childId: identity.deviceId, childName: ownDisplayName() })}
                    onResolveRequest={handleResolveRequest}
                    onConfirmReceived={handleConfirmReceived}
                  />
                  <FamilyRewardBlock childId={identity.deviceId} childName={ownDisplayName()} />
                </div>
              )}
              {/* Gemeinsame Termine/Aufgaben/Listen und Momente laufen über eine
                  ganz normale Gruppe (Aras 1039b) — es gibt keine automatisch
                  gebildete Familien-Gruppe mehr. Steht unter dem Taschengeld (Karte 11.10). */}
              <p className="text-xs text-fg-muted">{t("kreis.childFamilyHint")}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-2">
                {snapshot.children.map((child) => (
                  <RealChildCard
                    key={child.childId}
                    child={child}
                    onManage={() => onManageChildren(child.childId)}
                    money={
                      <PocketMoneySection
                        childId={child.childId}
                        childName={child.displayName}
                        canConfigure
                        unassignedHere={pocketUnassigned}
                        onConfigure={() => setPocketSheet({ childId: child.childId, childName: child.displayName })}
                        onOpenLedger={() => setPocketLedgerSheet({ childId: child.childId, childName: child.displayName, canCorrect: true })}
                        onAction={(mode) => setPocketAction({ mode, childId: child.childId, childName: child.displayName })}
                        onResolveRequest={handleResolveRequest}
                        onConfirmReceived={handleConfirmReceived}
                      />
                    }
                    reward={<FamilyRewardBlock childId={child.childId} childName={child.displayName} />}
                  />
                ))}
              </div>
              {/* Der normale Einstieg in „Familie & Kinder" (11.16). Bis hierher
                  kam ein Verwalter nur über „Kind hinzufügen" im Kopf-Menü
                  dorthin — also über eine Aktion, die den Verknüpfungs-QR
                  aufschlägt, statt die Seite zu öffnen (Aras 1596). Der
                  Einstieg kommt DAZU: „+ Kind" unter der Kreis-Liste (seit
                  3110 dort statt im Kopf-Menü) und die „Verwalten"-Knöpfe je
                  Kind bleiben, was sie sind.
                  Ohne Vorauswahl — die Seite zeigt dann ihre Übersicht
                  (offene Anfragen, Zustimmungen, Prüfspur, Datenausgabe),
                  nicht ein einzelnes Kind. */}
              <EntityCard
                className="bg-surface-2"
                icon={<UserCog size={22} aria-hidden="true" />}
                tone="green"
                title={t("settings.familyChildren")}
                subtitle={t("kreis.familyManageHint")}
                onClick={onOpenFamily}
              />
            </div>
          )}
        </div>
      </div>

      )),
    });
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <ColumnFrame module="kreis" levels={kreisLevels} />


      {/* Taschengeld: Einrichten/Ändern (Verwalter) + Voll-Verlauf (beide). */}
      {identity && (
        <PocketMoneySheet
          target={pocketSheet}
          myDeviceId={identity.deviceId}
          onClose={() => setPocketSheet(null)}
          onSaved={(config) => savePocketMoney(config)}
        />
      )}
      <PocketMoneyLedgerSheet
        target={pocketLedgerSheet}
        onClose={() => setPocketLedgerSheet(null)}
        onCorrect={(row) => pocketLedgerSheet && setPocketCorrection({
          childId: pocketLedgerSheet.childId, childName: pocketLedgerSheet.childName, row,
        })}
      />
      {identity && (
        <PocketCorrectionSheet
          target={pocketCorrection}
          myDeviceId={identity.deviceId}
          onClose={() => setPocketCorrection(null)}
          onSaved={sendPocketEntry}
        />
      )}
      <PocketActionSheet target={pocketAction} onClose={() => setPocketAction(null)} onSave={handlePocketAction} />
      {/* 5261: a group task's report sheet (member) and its review (owner), as in Alltag (5.60). */}
      {reportingGroupTask && (
        <TaskApprovalReportDialog
          task={reportingGroupTask.task}
          onSubmit={(photo) => {
            const r = reportingGroupTask;
            setReportingGroupTask(null);
            taskApproval.submitReport(r.task, photo, r.occDate);
          }}
          onClose={() => setReportingGroupTask(null)}
        />
      )}
      {decidingGroupTask && (
        <TaskApprovalDecideDialog
          task={decidingGroupTask.task}
          report={decidingGroupTask.report}
          onApprove={() => {
            const d = decidingGroupTask;
            setDecidingGroupTask(null);
            taskApproval.decide(d.task, d.report.id, "approved", undefined, d.occDate);
          }}
          onReject={(text) => {
            const d = decidingGroupTask;
            setDecidingGroupTask(null);
            taskApproval.decide(d.task, d.report.id, "rejected", text, d.occDate);
          }}
          onClose={() => setDecidingGroupTask(null)}
        />
      )}


      {/* Moment-Vollansicht: Foto groß + Text + Autor; eigener Moment ist zurückziehbar. */}
      <AdaptiveSheet
        open={momentView !== null}
        onClose={() => setMomentView(null)}
        ariaLabel={momentView ? t("kreis.openPostAria", { author: momentAuthorLabel(momentView.authorDeviceId, momentView.authorName) }) : undefined}
      >
        {momentView && (() => {
          // Live-Stand aus dem Snapshot — Herzen/Kommentare aktualisieren im offenen Sheet.
          // 1490bc: an archived moment has no warm copy — the copy read from the archive is its state.
          const live = snapshot.moments.find((m) => m.id === momentView.id) ?? momentView;
          const myHeart = identity ? activeHearts(live).some((h) => h.deviceId === meInGroup(live.groupId)) : false;
          // 0.1.78: a moment of a group I was taken out of reads; heart,
          // comment, revoking and moderating would all go out — they are gone.
          // 3347g: likewise a profile's group whose keys are not here.
          const momentGroupEnded = !!live.groupId && (endedGroupIds.has(live.groupId) || !meInGroup(live.groupId));
          // 3525: the X top-left closes the open moment — feed and window
          // „Alle Momente" open this same sheet, so both carry it.
          const momentCloseButton = (
            <button
              type="button"
              onClick={() => setMomentView(null)}
              aria-label={t("common.close")}
              data-moment-close
              className="shrink-0 min-h-[44px] min-w-[44px] -ms-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          );
          // Vom Gründer entfernt (1323): der Verfasser behält die Stelle, sieht
          // aber nur noch WER — der Grund bleibt beim Gründer (P11). Kein Herz,
          // keine Kommentare, kein Zurückziehen; nur das eigene Wegräumen.
          if (isMomentRemoved(live)) return (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <InitialBubble name={momentAuthorLabel(live.authorDeviceId, live.authorName)} tone={toneForId(live.authorDeviceId)} />
                <div className="min-w-0">
                  <DialogTitle className="text-base font-bold text-fg truncate">{momentAuthorLabel(live.authorDeviceId, live.authorName)}</DialogTitle>
                  <p className="text-xs text-fg-muted">
                    {formatWireDate(live.createdAt, { dateStyle: "medium", timeStyle: "short" })}
                  </p>
                </div>
              </div>
              <NoticeBox tone="info">
                {live.removedBy?.name
                  ? t("kreis.momentRemovedBy", { name: live.removedBy.name })
                  : t("kreis.momentRemovedByUnknown")}
              </NoticeBox>
              <ActionRow
                icon={<Trash2 size={18} aria-hidden="true" />}
                title={t("kreis.momentRemovedDismissTitle")}
                subtitle={t("kreis.momentRemovedDismissHint")}
                actionLabel={t("kreis.momentRemovedDismiss")}
                actionAriaLabel={t("kreis.momentRemovedDismissAria")}
                onAction={() => {
                  if (removeMomentLocal(live.id)) { setMomentError(null); setMomentView(null); }
                  else setMomentError({ where: `dismiss:${live.id}`, text: momentBlockedText("storage") });
                }}
              />
              {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
              <InlineError>{momentError?.where === `dismiss:${live.id}` ? momentError.text : null}</InlineError>
            </div>
          );
          return (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              {momentCloseButton}
              <InitialBubble name={momentAuthorLabel(live.authorDeviceId, live.authorName)} tone={toneForId(live.authorDeviceId)} />
              <div className="min-w-0">
                <DialogTitle className="text-base font-bold text-fg truncate">{momentAuthorLabel(live.authorDeviceId, live.authorName)}</DialogTitle>
                <p className="text-xs text-fg-muted">
                  {formatWireDate(live.createdAt, { dateStyle: "medium", timeStyle: "short" })}
                </p>
                {/* 2754 (0.1.68): the moment's own place for its state — under
                    author and time, at my own moment only. Sign and word,
                    because hearts and comments of others stand beside it. */}
                {ownDeviceIds.has(live.authorDeviceId) && <CircleObjectLine object="moment" id={live.id} />}
              </div>
            </div>
            {live.mediaWaiting && !momentHasMedia(live)
              ? <MomentWaitingMedia moment={live} failText={momentBlockedText("storage")} />
              : <MomentFullMedia moment={live} />}
            {/* 1490be: the small version lies here — the original can be asked for, or there is none. */}
            {live.mediaSmall && live.mediaWaiting && <MomentWaitingMedia moment={live} failText={momentBlockedText("storage")} />}
            {live.mediaSmall && live.keepsSmall && <p className="text-xs text-fg-muted">{t("kreis.momentKeptSmall")}</p>}
            {live.text && <p className="text-sm text-fg whitespace-pre-wrap">{live.text}</p>}

            {/* Herz — Kind-Gate wie im Haus: bei Sperre weder Knopf noch Zähler.
                 Gesetztes Herz = weiche AKZENT-Tönung aus dem Knopf-Baustein
                 (0.1.7), nicht der Palette-Ton „pink": ein Knopf trägt nie eine
                 Fläche aus der Icon-Palette, die bewegt sich nicht mit dem
                 Erscheinungsbild. Gefülltes Symbol + `aria-pressed` tragen den
                 Zustand zusätzlich ohne Farbe. */}
            {!snapshot.likesBlocked && identity && !momentGroupEnded && (
              <Button
                variant={myHeart ? "soft" : "secondary"}
                size="sm"
                onClick={() => toggleMomentHeart(live, !myHeart)}
                aria-pressed={myHeart}
              >
                <span className="sr-only">{myHeart ? t("kreis.momentUnlikeAria") : t("kreis.momentLikeAria")}</span>
                <Heart size={16} aria-hidden="true" fill={myHeart ? "currentColor" : "none"} />
                <span aria-hidden="true">{activeHearts(live).length}</span>
              </Button>
            )}
            {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
            <InlineError>{momentError?.where === `heart:${live.id}` ? momentError.text : null}</InlineError>

            {/* 1490bg (0.1.105): what only this person sees about the moment. */}
            {identity && !isMomentRemoved(live) && (
              <MomentOwnBox
                moment={live}
                onOpenAlbum={(name) => { setMomentView(null); setMomentsOpenAt({ filter: "albums", key: name }); }}
              />
            )}

            {/* Kommentare — Insert-only, Union per Id. */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-fg-muted">
                {t("kreis.commentsHeading", { count: (live.comments ?? []).length })}
              </h3>
              {(live.comments ?? []).map((c) => (
                <div key={c.id} className="flex items-start gap-2">
                  <InitialBubble name={momentAuthorLabel(c.authorDeviceId, c.authorName)} tone={toneForId(c.authorDeviceId)} size="sm" />
                  <div className="min-w-0 flex-1 rounded-xl bg-surface-2 px-3 py-2">
                    <span className="block text-[11px] font-semibold text-fg-muted">{momentAuthorLabel(c.authorDeviceId, c.authorName)}</span>
                    <span className="block text-sm text-fg whitespace-pre-wrap">{c.text}</span>
                  </div>
                </div>
              ))}
              {identity && !momentGroupEnded && <MomentCommentInput onSend={(text) => commentMoment(live, text)} />}
              {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
              <InlineError>{momentError?.where === `comment:${live.id}` ? momentError.text : null}</InlineError>
            </div>

            {ownDeviceIds.has(live.authorDeviceId) && !momentGroupEnded && (
              <ActionRow
                icon={<Heart size={18} aria-hidden="true" />}
                iconTone="danger"
                title={t("kreis.momentRevokeTitle")}
                subtitle={t("kreis.momentRevokeHint")}
                actionLabel={t("kreis.memberRemoveAction")}
                actionAriaLabel={t("kreis.momentRevokeAria")}
                actionVariant="danger"
                onAction={() => { void Promise.resolve(revokeOwnMoment(live)).then((ok) => { if (ok) setMomentView(null); }); }}
              />
            )}
            {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
            <InlineError>{momentError?.where === `revoke:${live.id}` ? momentError.text : null}</InlineError>

            {/* Moderation (1323): dieselbe Stelle wie das eigene „Zurückziehen",
                nur für den Gründer/Admin am FREMDEN Moment. Rückfrage davor —
                kein Entfernen mit einem Tipp (wie im Haus beim Raum-Löschen). */}
            {canModerateMoment(live) && !momentGroupEnded && (
              <ActionRow
                icon={<Trash2 size={18} aria-hidden="true" />}
                iconTone="danger"
                title={t("kreis.momentModerateTitle")}
                subtitle={t("kreis.momentModerateHint")}
                actionLabel={t("kreis.memberRemoveAction")}
                actionAriaLabel={t("kreis.momentModerateAria", { author: momentAuthorLabel(live.authorDeviceId, live.authorName) })}
                actionVariant="danger"
                onAction={() => setModerateConfirm(live)}
              />
            )}
            {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
            <InlineError>{momentError?.where === `moderate:${live.id}` ? momentError.text : null}</InlineError>

            {/* 1490bw (0.1.105): someone else's moments off this phone — nobody learns of it. */}
            {!ownDeviceIds.has(live.authorDeviceId) && (
              <ActionRow
                icon={<EyeOff size={18} aria-hidden="true" />}
                wrapTitle
                title={t("kreis.hidePersonTitle", { name: momentAuthorLabel(live.authorDeviceId, live.authorName) })}
                subtitle={t("kreis.hidePersonHint")}
                actionLabel={t("kreis.hidePersonAction")}
                actionAriaLabel={t("kreis.hidePersonAria", { name: momentAuthorLabel(live.authorDeviceId, live.authorName) })}
                onAction={() => {
                  if (hideMomentPerson({ deviceId: live.authorDeviceId, name: momentAuthorLabel(live.authorDeviceId, live.authorName) })) {
                    setMomentView(null);
                  } else {
                    setMomentError({ where: `hide:${live.id}`, text: t("kreis.settings.keepNotSaved") });
                  }
                }}
              />
            )}
            <InlineError>{momentError?.where === `hide:${live.id}` ? momentError.text : null}</InlineError>

            {/* 1673 (P14): der Knopf fehlt aus einem Grund, und der Grund steht
                hier. Nur wenn der Knopf wirklich fehlt — sonst wäre er Lärm. */}
            {!canModerateMoment(live) && moderationGap?.momentId === live.id && moderationGap.reason === "device-gone" && (
              <NoticeBox tone="warning">
                {t("groupProfile.ownerUnknown")}
              </NoticeBox>
            )}
            {!canModerateMoment(live) && moderationGap?.momentId === live.id
              && (moderationGap.reason === "old-device-id" || moderationGap.reason === "group-unknown" || moderationGap.reason === "unprovable") && (
              <NoticeBox tone="warning">
                {t(moderationGap.reason === "old-device-id" ? "kreis.momentModerateOldDevice"
                  : moderationGap.reason === "group-unknown" ? "kreis.momentModerateGroupUnknown"
                  : "kreis.momentModerateUnprovable")}
              </NoticeBox>
            )}
            {!canModerateMoment(live) && moderationGap?.momentId === live.id && moderationGap.reason === "needs-cert" && (
              <>
                <StatusCard
                  tone="warning"
                  icon={<ShieldAlert size={20} aria-hidden="true" />}
                  title={t("guardianCert.groupsTitle")}
                  description={t("guardianCert.groupsBody")}
                  action={
                    <Button
                      size="sm"
                      variant="warn"
                      disabled={certBusy}
                      onClick={async () => {
                        setCertBusy(true);
                        setCertError(false);
                        // 2950f: a throw (passkey cancelled, crypto) must not leave the button dead.
                        let sig: string | null = null;
                        try {
                          sig = await ensureAccountKeyCert({ allowTouch: true });
                        } catch {
                          sig = null;
                        } finally {
                          setCertBusy(false);
                        }
                        if (!sig) setCertError(true);
                        else setFounderPrimeAgain((n) => n + 1);
                      }}
                    >
                      {certBusy
                        ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                        : <ShieldCheck size={16} aria-hidden="true" />}
                      {t("guardianCert.confirmBtn")}
                    </Button>
                  }
                />
                {/* Ansage-Bereich steht vorher schon da (1745): sonst bleibt die Absage beim Erscheinen stumm. */}
                <InlineError>{certError ? t("guardianCert.error") : null}</InlineError>
              </>
            )}
          </div>
          );
        })()}
      </AdaptiveSheet>

      {/* 4219 (0.1.68 „Nicht mehr senden — giving a stuck Sendung up"): one
          stage, destructive. What is given up is only the waiting Sendung —
          nothing on this device is deleted, and the sentence says so. Row goes,
          no toast: the row itself was the statement. */}
      {/* delete-confirm-ok: nothing is deleted — only the waiting Sendung stops, every object stays on this device (0.1.68, 4219). */}
      <ConfirmDialog
        open={giveUp !== null}
        onOpenChange={(o) => { if (!o) setGiveUp(null); }}
        title={t("kreis.sendingGiveUpTitle")}
        description={giveUp
          ? (giveUp.what === "group" && (circleLines.lines.get(giveUp.groupId)?.length ?? 0) > 0
            ? t("kreis.sendingGiveUpListIntro")
            : t("kreis.sendingGiveUpBody", { name: giveUp.name }))
          : ""}
        confirmLabel={t("kreis.sendingGiveUp")}
        cancelLabel={t("common.cancel")}
        variant="destructive"
        onConfirm={() => {
          const target = giveUp;
          setGiveUp(null);
          if (!target) return;
          if (target.what === "invite") giveUpGroupInvite(target.groupId);
          else giveUpCircleGroup(target.groupId);
        }}
      >
        {/* 4393: everything that stops, with its names, as in the row — then what stays. */}
        {giveUp?.what === "group" && (circleLines.lines.get(giveUp.groupId)?.length ?? 0) > 0 && (
          <div className="mb-5 space-y-2">
            <ul className="list-disc ps-4 text-sm text-fg space-y-0.5">
              {(circleLines.lines.get(giveUp.groupId) ?? []).map((line) => (
                <li key={line.id}>
                  {line.what}
                  {line.names.length > 0 && (
                    <span className="text-fg-muted"> · {t("kreis.sendingLineTo", { names: circleSendingNames(line.names, t) })}</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-sm text-fg-muted">{t("kreis.sendingGiveUpKeep")}</p>
          </div>
        )}
      </ConfirmDialog>
      {/* Rückfrage vor der Moderation — `layer="stacked"`, sonst läge sie unter
          der Vollansicht. Der Wortlaut verspricht nichts Endgültiges: der Moment
          wird AUS DER GRUPPE entfernt, nicht „überall gelöscht" (P11). */}
      <ConfirmDialog
        open={moderateConfirm !== null}
        onOpenChange={(o) => { if (!o) setModerateConfirm(null); }}
        layer="stacked"
        title={t("kreis.momentModerateConfirmTitle")}
        description={moderateConfirm ? t("kreis.momentModerateConfirmBody", { author: momentAuthorLabel(moderateConfirm.authorDeviceId, moderateConfirm.authorName) }) : ""}
        confirmLabel={t("kreis.memberRemoveAction")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        onConfirm={() => {
          // Ging es nicht, bleibt die Vollansicht mit ihrer Absage offen — sonst
          // stünde der Moment nach dem Schließen unverändert da und niemand
          // wüsste warum (1381).
          const target = moderateConfirm;
          setModerateConfirm(null);
          if (!target) return;
          void Promise.resolve(removeForeignMoment(target)).then((done) => { if (done) setMomentView(null); });
        }}
      />


      {/* „Gruppe erstellen" aus dem Kopf-Menü — Gruppe OHNE Kreis-Zuordnung
          (Kreis = Social-Ecke für eigene Gruppen, Aras 609cu). Announce +
          Chat-Öffnen laufen über denselben App-Pfad wie in Menschen. */}
      {identity && createGroupOpen && (
        <NewGroupModal
          open
          identity={identity}
          onClose={() => setCreateGroupOpen(false)}
          onCreated={(groupId) => {
            setCreateGroupOpen(false);
            onGroupCreated(groupId);
          }}
          onRequested={() => setCreateGroupOpen(false)}
        />
      )}
      {/* „Mitglied zuweisen" (609dv): Auswahl der Empfänger beim Anlegen. */}
      <AssignMembersSheet
        key={assignTarget ? assignTarget.chat.id + assignTarget.kind : "none"}
        target={assignTarget}
        members={assignTarget ? (groupMemberPersonsById[assignTarget.chat.id] ?? []) : []}
        onClose={closeAssign}
        onConfirm={confirmAssign}
      />
      {identity && areaManagerGroup && (
        <GroupAreaManagerSheet
          group={areaManagerGroup}
          identity={identity}
          memberDeviceIds={Array.from(groupRecipientDevicesById[areaManagerGroup.id] ?? new Set<string>())}
          onClose={() => setAreaManagerGroup(null)}
          onOpenMembers={() => { const id = areaManagerGroup.id; setAreaManagerGroup(null); onOpenGroupProfile(id); }}
          onRemoveGroup={() => { const id = areaManagerGroup.id; setAreaManagerGroup(null); onRemoveGroup(id); }}
          onMetaUpdated={onGroupMetaUpdated}
          membershipEnded={endedGroupIds.has(areaManagerGroup.id)}
        />
      )}
      {identity && composePinboard && (
        <PinboardComposeSheet
          group={composePinboard}
          identity={identity}
          memberDeviceIds={Array.from(groupRecipientDevicesById[composePinboard.id] ?? new Set<string>())}
          audience={composeAudience}
          onClose={() => { setComposePinboard(null); setComposeAudience(undefined); }}
        />
      )}
      {identity && composeBring && (
        <BringComposeSheet
          group={composeBring}
          identity={identity}
          memberDeviceIds={Array.from(groupRecipientDevicesById[composeBring.id] ?? new Set<string>())}
          audience={composeAudience}
          onClose={() => { setComposeBring(null); setComposeAudience(undefined); }}
        />
      )}
      {identity && composeFood && (() => {
        const fid = kreisIdentity(composeFood.group.id) ?? identity;
        return (
          <FoodOfferSheet
            groupId={composeFood.group.id}
            offer={composeFood.offer}
            presetRecipeId={composeFood.presetRecipeId}
            me={{ myDeviceId: fid.deviceId, ownDeviceIds: ownDeviceIdsIn(composeFood.group.id), myName: ownShareableNameAs(fid.deviceId) }}
            memberDeviceIds={Array.from(groupRecipientDevicesById[composeFood.group.id] ?? new Set<string>())}
            audience={composeFood.offer ? undefined : composeAudience}
            onClose={() => { setComposeFood(null); setComposeAudience(undefined); }}
          />
        );
      })()}
      {identity && composePoll && (
        <PollComposeSheet
          group={composePoll}
          identity={identity}
          memberDeviceIds={Array.from(groupRecipientDevicesById[composePoll.id] ?? new Set<string>())}
          audience={composeAudience}
          onClose={() => { setComposePoll(null); setComposeAudience(undefined); }}
        />
      )}
      {identity && (
        <>
          <BudgetConfigSheet target={budgetConfigTarget} myDeviceId={meInGroup(budgetConfigTarget?.groupId)}
            onClose={() => setBudgetConfigTarget(null)}
            onSaved={(config) => announceBudgetForGroup(config.groupId, "config", config)} />
          <BudgetSpendSheet target={budgetSpendTarget} myDeviceId={meInGroup(budgetSpendTarget?.groupId)}
            onClose={() => setBudgetSpendTarget(null)}
            onSaved={(entry) => announceBudgetForGroup(entry.groupId, "entry", entry)} />
          <BudgetLedgerSheet target={budgetLedgerTarget} myDeviceId={meInGroup(budgetLedgerTarget?.groupId)}
            onClose={() => setBudgetLedgerTarget(null)} />
        </>
      )}
      {identity && composeCost && (
        <ExpenseComposeSheet
          group={composeCost}
          identity={identity}
          members={groupMemberPersonsById[composeCost.id] ?? []}
          memberDeviceIds={Array.from(groupRecipientDevicesById[composeCost.id] ?? new Set<string>())}
          onClose={() => setComposeCost(null)}
        />
      )}
    </div>
  );
}

/** Rhythmus-Zeile der Taschengeld-Einstellung („2,50 € jeden Samstag"). */
function pocketRhythmLine(t: (k: string, o?: Record<string, unknown>) => string, config: PocketMoneyConfig): string {
  const amount = formatCents(config.amountCents);
  const base = config.rhythm === "weekly"
    ? t("kreis.pocketWeekly", { amount, day: t(`kreis.weekday${config.weekday ?? 0}`) })
    : t("kreis.pocketMonthly", { amount, day: config.dayOfMonth ?? 1 });
  return config.active ? base : `${base} · ${t("kreis.pocketPaused")}`;
}

/** Rhythmus-Zeile des Frei-Betrags (11.23) — gleiches Muster wie beim Taschengeld. */
function budgetRhythmLine(t: (k: string, o?: Record<string, unknown>) => string, config: BudgetConfig): string {
  const amount = formatCents(config.amountCents);
  const base = config.rhythm === "weekly"
    ? t("kreis.budgetWeekly", { amount, day: t(`kreis.weekday${config.weekday ?? 0}`) })
    : t("kreis.budgetMonthly", { amount, day: config.dayOfMonth ?? 1 });
  return config.active ? base : `${base} · ${t("kreis.pocketPaused")}`;
}

/**
 * Beschriftung einer Kassenbuch-Zeile. Die Notiz der Richtigstellung schlägt
 * die ursprüngliche (`row.note` trägt das schon), sonst steht die Art da.
 */
function pocketRowLabel(t: (k: string, o?: Record<string, unknown>) => string, row: PocketMoneyLedgerRow): string {
  return row.note ?? (row.entry.kind === "credit" ? t("kreis.pocketCredit")
    : row.entry.kind === "deposit" ? t("kreis.pocketDepositRow") : t("kreis.pocketEntry"));
}

/** Raises the balance: a credit, or a guardian's deposit (5489). */
function pocketRowIsPlus(row: PocketMoneyLedgerRow): boolean {
  return row.entry.kind === "credit" || row.entry.kind === "deposit";
}

/** Betrag einer Kassenbuch-Zeile — nach Richtigstellung; 0 heißt „gestrichen". */
function PocketRowAmount({ row }: { row: PocketMoneyLedgerRow }) {
  const { t } = useTranslation();
  if (row.correction && row.amountCents === 0) {
    return <span className="font-semibold text-fg-muted shrink-0">{t("kreis.pocketVoided")}</span>;
  }
  return (
    <span className={`font-semibold shrink-0 ${pocketRowIsPlus(row) ? "text-icon-green" : "text-fg"}`}>
      {pocketRowIsPlus(row) ? "+" : "−"}{formatCents(row.amountCents)}
    </span>
  );
}

/**
 * Der sichtbare Teil einer Richtigstellung: die falsche Buchung verschwindet
 * nicht, sie steht mit ihrem alten Betrag daneben. Ohne diese Zeile wäre die
 * Korrektur ein stilles Umschreiben — und niemand könnte nachvollziehen, was
 * ursprünglich im Buch stand.
 */
function PocketCorrectedHint({ row }: { row: PocketMoneyLedgerRow }) {
  const { t } = useTranslation();
  if (!row.correction) return null;
  return (
    <p className="text-[11px] text-fg-muted">
      {t("kreis.pocketCorrectedBefore", { amount: formatCents(row.entry.amountCents) })}
    </p>
  );
}

/** The four kinds of the pocket money action sheet; `expense` and `deposit` (5489) are the guardian's. */
type PocketActionMode = "expense" | "deposit" | "wish" | "cash";

/**
 * Taschengeld (11.14) — reines Kassenbuch, kein echtes Geld: Stand +
 * Rhythmus + letzte Buchungen; der Verwalter richtet ein/ändert, das Kind
 * liest (Wünsche + Bargeld-Quittung folgen im zweiten Teil).
 */
function PocketMoneySection({
  childId,
  childName,
  canConfigure,
  unassignedHere = false,
  onConfigure,
  onOpenLedger,
  onAction,
  onResolveRequest,
  onConfirmReceived,
}: {
  childId: string;
  childName: string;
  canConfigure: boolean;
  /** 1403: Auf diesem Gerät liegt Taschengeld ohne Zuordnung zu einem Kind. */
  unassignedHere?: boolean;
  onConfigure?: () => void;
  onOpenLedger: () => void;
  onAction: (mode: PocketActionMode) => void;
  onResolveRequest: (request: PocketMoneyRequest, status: "done" | "declined") => void;
  onConfirmReceived: (entry: PocketMoneyEntry) => void;
}) {
  const { t } = useTranslation();
  const config = getPocketMoneyConfig(childId);
  // Zeilen, nicht Roh-Buchungen: eine Richtigstellung ist im Buch ein eigener
  // Datensatz, steht aber NICHT als eigene Zeile da — sie gehört zu ihrer
  // Buchung, sonst zählte der Leser denselben Betrag zweimal.
  const rows = loadPocketMoneyRows(childId);
  const balance = pocketMoneyBalanceCents(childId);
  const openRequests = loadPocketMoneyRequests(childId).filter((r) => r.status === "open");
  // Eine GESTRICHENE Auszahlung legen wir dem Kind nicht mehr zur Quittung vor
  // — „0,00 € bekommen?" wäre eine Frage ohne Sinn.
  const pendingPayouts = rows.filter((r) =>
    r.entry.kind === "payout" && r.entry.payoutStatus === "pending_child" && r.amountCents > 0);
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
        <PiggyBank size={13} aria-hidden="true" /> {t("kreis.pocketHeading")}
      </h4>
      {!config ? (
        canConfigure ? (
          <>
            {/* 1403 (P14): Liegt hier ein Kassenbuch ohne Zuordnung, ist „noch
                nichts eingerichtet" nicht wahr — und wer daraufhin einrichtet,
                hängt das alte Buch ab. */}
            {unassignedHere && (
              <p className="text-xs text-fg-muted">{t("kreis.pocketUnassigned", { name: childName })}</p>
            )}
            <AddEntryButton
              size="sm"
              label={t("kreis.pocketSetup", { name: childName })}
              onClick={onConfigure}
            />
          </>
        ) : (
          <p className="text-xs text-fg-muted">{t("kreis.pocketEmptyChild")}</p>
        )
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold text-fg">{formatCents(balance)}</span>
            {canConfigure && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onConfigure}
                aria-label={t("kreis.pocketChangeAria", { name: childName })}
              >
                {t("kreis.pocketChange")}
              </Button>
            )}
          </div>
          <p className="text-xs text-fg-muted">{pocketRhythmLine(t, config)}</p>
          {rows.length > 0 && (
            <div className="space-y-0.5">
              {rows.slice(0, 2).map((r) => (
                <div key={r.entry.id} className="py-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className={`truncate ${r.amountCents === 0 && r.correction ? "text-fg-muted line-through" : "text-fg-muted"}`}>
                      {new Date(r.entry.date + "T00:00:00").toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit" })}
                      {" · "}
                      {pocketRowLabel(t, r)}
                    </span>
                    <PocketRowAmount row={r} />
                  </div>
                  <PocketCorrectedHint row={r} />
                </div>
              ))}
              {/* „Mehr zeigen" ist die leise Stufe (0.1.7): kein Akzent ohne
                   Fläche — auf dem Handy gibt es kein Überfahren, dort bliebe
                   nackte blaue Schrift ohne erkennbaren Knopf. Die Zeile darf
                   umbrechen: auf 390 px passt „(5 Buchungen)" schon im
                   Deutschen nicht mehr, in sl/sk/el noch weniger (3272). */}
              <Button variant="ghost" size="sm" block onClick={onOpenLedger} className="justify-start whitespace-normal text-left py-2">
                {t("kreis.pocketLedgerAll", { count: rows.length })}
              </Button>
            </div>
          )}
          {/* Schwebende Bargeld-Quittungen: das Kind bestätigt „erhalten". */}
          {pendingPayouts.map((r) => (
            <div key={r.entry.id} className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-accent-soft text-xs">
              <span className="flex-1 min-w-0 text-fg truncate">
                {canConfigure
                  ? t("kreis.pocketPayoutWaiting", { amount: formatCents(r.amountCents), name: childName })
                  : t("kreis.pocketPayoutConfirmQ", { amount: formatCents(r.amountCents) })}
              </span>
              {!canConfigure && (
                /* Die eine Handlung an dieser Quittung → Haupt-Aktion aus dem
                   Knopf-Baustein (0.1.7), nicht von Hand gemalte Akzent-Fläche. */
                <Button size="sm" onClick={() => onConfirmReceived(r.entry)}>
                  {t("kreis.pocketReceived")}
                </Button>
              )}
            </div>
          ))}
          {/* Offene Wünsche/Anfragen: der Verwalter löst auf, das Kind sieht den Status. */}
          {openRequests.map((r) => (
            <div key={r.id} className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-surface text-xs">
              <span className="flex-1 min-w-0 text-fg truncate">
                {r.kind === "cash"
                  ? t("kreis.pocketCashRequest", { amount: formatCents(r.amountCents ?? 0) })
                  : t("kreis.pocketWishLine", { text: r.text ?? "" })}
              </span>
              {canConfigure ? (
                <>
                  {/* Auflösen ist die Haupt-Aktion der Zeile → Knopf-Baustein
                       (0.1.7), nicht von Hand gemalte Akzent-Fläche. */}
                  <Button
                    size="sm"
                    onClick={() => onResolveRequest(r, "done")}
                    aria-label={r.kind === "cash" ? t("kreis.pocketMarkPaidAria") : t("kreis.pocketWishDoneAria")}
                  >
                    {r.kind === "cash" ? t("kreis.pocketMarkPaid") : t("kreis.pocketWishDone")}
                  </Button>
                  <button
                    type="button"
                    onClick={() => onResolveRequest(r, "declined")}
                    aria-label={t("kreis.pocketDeclineAria")}
                    className="min-h-[44px] px-2.5 rounded-lg bg-surface-2 border border-line text-xs font-semibold text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {t("kreis.pocketDecline")}
                  </button>
                </>
              ) : (
                <span className="text-fg-muted shrink-0">{t("kreis.pocketRequestOpen")}</span>
              )}
            </div>
          ))}
          <div className="flex gap-1.5">
            {canConfigure ? (
              <>
                <AddEntryButton
                  size="sm"
                  block={false}
                  className="flex-1"
                  label={t("kreis.pocketExpense")}
                  onClick={() => onAction("expense")}
                />
                {/* 5489: money the child got (e.g. from grandma) — raises the balance. */}
                <AddEntryButton
                  size="sm"
                  block={false}
                  className="flex-1"
                  label={t("kreis.pocketDeposit")}
                  onClick={() => onAction("deposit")}
                />
              </>
            ) : (
              <>
                <AddEntryButton
                  size="sm"
                  block={false}
                  className="flex-1"
                  label={t("kreis.pocketWish")}
                  onClick={() => onAction("wish")}
                />
                <AddEntryButton
                  size="sm"
                  block={false}
                  className="flex-1"
                  label={t("kreis.pocketCash")}
                  onClick={() => onAction("cash")}
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Ein Sheet, vier Spielarten: Ausgabe + Einzahlung (Verwalter), Wunsch + Bargeld (Kind). */
function PocketActionSheet({
  target,
  onClose,
  onSave,
}: {
  target: { mode: PocketActionMode; childId: string; childName: string } | null;
  onClose: () => void;
  /** `false` = stored nowhere (2950c): the sheet stays open, the input stays, the refusal shows. */
  onSave: (mode: PocketActionMode, amountCents: number, text: string) => boolean;
}) {
  const { t } = useTranslation();
  // Betrag als Zahl in Euro (`NumberField`, 0.1.37/0.1.31) — leeres Feld = `null`.
  const [amount, setAmount] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => { if (target) { setAmount(null); setText(""); setSaveFailed(false); } }, [target]);
  const mode = target?.mode ?? "expense";
  const needsAmount = mode !== "wish";
  const parsedCents = Math.round((amount ?? 0) * 100);
  const amountOk = !needsAmount || (Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000);
  const textOk = mode !== "wish" || text.trim().length > 0;
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">
            {t(`kreis.pocketAction_${mode}`, { name: target.childName })}
          </DialogTitle>
          {needsAmount && (
            <div>
              <label htmlFor="pocket-action-amount" className="block mb-1.5 text-sm font-medium text-fg">
                {t("kreis.pocketAmountLabel")}
              </label>
              <NumberField
                id="pocket-action-amount"
                ariaLabel={t("kreis.pocketAmountLabel")}
                value={amount}
                onChange={setAmount}
                min={0}
                max={1000}
                decimal
                placeholder={amountExample(2.50)}
              />
            </div>
          )}
          <TextField
            id="pocket-action-text"
            label={mode === "wish" ? t("kreis.pocketWishLabel") : t("kreis.pocketNoteLabel")}
            value={text}
            onChange={setText}
            maxLength={120}
            placeholder={mode === "wish" ? t("kreis.pocketWishPlaceholder")
              : mode === "deposit" ? t("kreis.pocketDepositPlaceholder") : t("kreis.pocketNotePlaceholder")}
          />
          <InlineError id="pocket-action-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!amountOk || !textOk} onClick={() => setSaveFailed(!onSave(mode, needsAmount ? parsedCents : 0, text))}>
              {t(`kreis.pocketActionSave_${mode}`)}
            </Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Einrichtungs-/Änderungs-Sheet fürs Taschengeld (nur Verwalter). */
function PocketMoneySheet({
  target,
  myDeviceId,
  onClose,
  onSaved,
}: {
  target: { childId: string; childName: string } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (config: PocketMoneyConfig) => void;
}) {
  const { t } = useTranslation();
  const existing = target ? getPocketMoneyConfig(target.childId) : null;
  const [amount, setAmount] = useState<number | null>(null);
  const [rhythm, setRhythm] = useState<PocketMoneyRhythm>("weekly");
  const [weekday, setWeekday] = useState("6");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [active, setActive] = useState(true);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    if (!target) return;
    setSaveFailed(false);
    const cfg = getPocketMoneyConfig(target.childId);
    setAmount(cfg ? cfg.amountCents / 100 : null);
    setRhythm(cfg?.rhythm ?? "weekly");
    setWeekday(String(cfg?.weekday ?? 6));
    setDayOfMonth(String(cfg?.dayOfMonth ?? 1));
    setActive(cfg?.active ?? true);
  }, [target]);
  const parsedCents = Math.round((amount ?? 0) * 100);
  const valid = Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const save = () => {
    if (!target || !valid) return;
    const config = setPocketMoneyConfig({
      childId: target.childId,
      amountCents: parsedCents,
      rhythm,
      weekday: Number(weekday),
      dayOfMonth: Number(dayOfMonth),
      active,
      configuredBy: myDeviceId,
    });
    // NIRGENDS abgelegt ⇒ nichts verschickt, Blatt bleibt offen und sagt es
    // (1889n, **P14**/**P16**). Die Eingaben stehen noch da. Hat dagegen das
    // Nachhol-Brett aufgefangen, kommt die Fassung zurück und wird verschickt
    // (1889x): dieses Gerät führt sie, ein „nicht gespeichert" wäre gelogen —
    // dass der Speicher eng ist, sagt die Speicher-Karte, nicht dieses Blatt.
    if (!config) { setSaveFailed(true); return; }
    onSaved(config);
    onClose();
  };
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.pocketSheetTitle", { name: target.childName })}
          </DialogTitle>
          <NoticeBox tone="info">{t("kreis.pocketNoRealMoney")}</NoticeBox>
          <div>
            <label htmlFor="pocket-amount" className="block mb-1.5 text-sm font-medium text-fg">
              {t("kreis.pocketAmountLabel")}
            </label>
            <NumberField
              id="pocket-amount"
              ariaLabel={t("kreis.pocketAmountLabel")}
              value={amount}
              onChange={setAmount}
              min={0}
              max={1000}
              decimal
              placeholder={amountExample(2.50)}
            />
          </div>
          <RadioCardGroup<string>
            options={[
              { value: "weekly", label: t("kreis.pocketRhythmWeekly") },
              { value: "monthly", label: t("kreis.pocketRhythmMonthly") },
            ]}
            value={rhythm}
            onChange={(v) => setRhythm(v as PocketMoneyRhythm)}
            ariaLabel={t("kreis.pocketRhythmAria")}
          />
          {rhythm === "weekly" ? (
            <ChoicePills
              options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: t(`kreis.weekdayShort${d}`) }))}
              value={weekday}
              onChange={setWeekday}
              ariaLabel={t("kreis.pocketWeekdayAria")}
            />
          ) : (
            <ChoicePills
              options={["1", "15", "28"].map((d) => ({ value: d, label: dayOfMonthLabel(d) }))}
              value={dayOfMonth}
              onChange={setDayOfMonth}
              ariaLabel={t("kreis.pocketDayAria")}
            />
          )}
          {existing && (
            <label className="flex items-center justify-between gap-3 min-h-[44px]">
              <span className="text-sm text-fg">{t("kreis.pocketActiveLabel")}</span>
              <Toggle checked={active} onChange={setActive} aria-label={t("kreis.pocketActiveLabel")} />
            </label>
          )}
          <NoticeBox tone="accent">{t("kreis.pocketFromToday")}</NoticeBox>
          {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
          <InlineError id="pocket-save-error">{saveFailed ? t("kreis.pocketSaveFailed") : null}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!valid} onClick={save}>{t("common.save")}</Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/**
 * Voll-Verlauf des Kassenbuchs (beide Seiten). Für das KIND read-only; der
 * Verwalter kann hier jede Buchung richtigstellen, die er falsch eingetragen
 * hat — der Weg dorthin ist das Kassenbuch selbst, denn dort sieht er den
 * Fehler (Aras 1336g).
 */
function PocketMoneyLedgerSheet({
  target,
  onClose,
  onCorrect,
}: {
  target: { childId: string; childName: string; canCorrect: boolean } | null;
  onClose: () => void;
  onCorrect: (row: PocketMoneyLedgerRow) => void;
}) {
  const { t } = useTranslation();
  const rows = target ? loadPocketMoneyRows(target.childId) : [];
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="lg" className="[--sheet-max:80vh] overflow-y-auto">
      {target && (
        <div className="space-y-3">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.pocketLedgerTitle", { name: target.childName })}
          </DialogTitle>
          <p className="text-sm font-bold text-fg">{formatCents(pocketMoneyBalanceCents(target.childId))}</p>
          {rows.length === 0 ? (
            <p className="text-xs text-fg-muted">{t("kreis.pocketLedgerEmpty")}</p>
          ) : (
            <div className="divide-y divide-line">
              {rows.map((r) => (
                <div key={r.entry.id} className="py-2">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className={`truncate ${r.amountCents === 0 && r.correction ? "text-fg-muted line-through" : "text-fg-muted"}`}>
                      {new Date(r.entry.date + "T00:00:00").toLocaleDateString(appLocale())}
                      {" · "}
                      {pocketRowLabel(t, r)}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <PocketRowAmount row={r} />
                      {target.canCorrect && (
                        /* Leise Stufe (0.1.7): richtigstellen ist der Ausnahme-
                           fall, nicht die Haupt-Aktion des Kassenbuchs. */
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onCorrect(r)}
                          aria-label={t("kreis.pocketCorrectAria", {
                            date: new Date(r.entry.date + "T00:00:00").toLocaleDateString(appLocale()),
                            amount: formatCents(r.amountCents),
                          })}
                        >
                          {t("kreis.pocketCorrect")}
                        </Button>
                      )}
                    </div>
                  </div>
                  <PocketCorrectedHint row={r} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </AdaptiveSheet>
  );
}

/**
 * Eine falsch eingetragene Buchung richtigstellen (nur Verwalter). Betrag und
 * Notiz kommen vorbelegt — der Verwalter ändert das, was er falsch getippt
 * hat. „Streichen" setzt den Betrag auf null: die Buchung zählt dann nicht
 * mehr mit, bleibt aber durchgestrichen im Buch stehen. Es wird nie etwas
 * überschrieben und nie etwas gelöscht.
 */
function PocketCorrectionSheet({
  target,
  myDeviceId,
  onClose,
  onSaved,
}: {
  target: { childId: string; childName: string; row: PocketMoneyLedgerRow } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (entry: PocketMoneyEntry) => void;
}) {
  const { t } = useTranslation();
  // Betrag als Zahl in Euro (`NumberField`, 0.1.31/0.1.37) — leeres Feld = `null`.
  const [amount, setAmount] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    if (!target) return;
    setSaveFailed(false);
    // Bei einer schon gestrichenen Buchung den URSPRÜNGLICHEN Betrag anbieten:
    // wer sie wiederherstellen will, soll nicht neu nachschlagen müssen.
    const cents = target.row.amountCents || target.row.entry.amountCents;
    setAmount(cents / 100);
    setText(target.row.note ?? "");
  }, [target]);
  const parsedCents = Math.round((amount ?? 0) * 100);
  const amountOk = amount !== null && Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const commit = (cents: number) => {
    if (!target) return;
    const entry = addPocketMoneyCorrection({
      childId: target.childId,
      refId: target.row.entry.id,
      amountCents: cents,
      note: text.trim() || undefined,
      createdBy: myDeviceId,
    });
    // 2950c: NIRGENDS abgelegt ⇒ nichts verschickt, Blatt und Eingaben bleiben.
    if (!entry) { setSaveFailed(true); return; }
    onSaved(entry);
    onClose();
  };
  return (
    // delete-confirm-ok: Streichen bucht eine Korrektur, die alte Buchung bleibt im Kassenbuch stehen
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">{t("kreis.pocketCorrectTitle")}</DialogTitle>
          <NoticeBox tone="info">
            {t("kreis.pocketCorrectOriginal", {
              date: new Date(target.row.entry.date + "T00:00:00").toLocaleDateString(appLocale()),
              amount: formatCents(target.row.entry.amountCents),
            })}
          </NoticeBox>
          <div>
            <label htmlFor="pocket-correct-amount" className="block mb-1.5 text-sm font-medium text-fg">
              {t("kreis.pocketAmountLabel")}
            </label>
            <NumberField
              id="pocket-correct-amount"
              ariaLabel={t("kreis.pocketAmountLabel")}
              value={amount}
              onChange={setAmount}
              min={0}
              max={1000}
              decimal
              placeholder={amountExample(2.50)}
            />
          </div>
          <TextField
            id="pocket-correct-text"
            label={t("kreis.pocketNoteLabel")}
            value={text}
            onChange={setText}
            maxLength={120}
            placeholder={t("kreis.pocketNotePlaceholder")}
          />
          <NoticeBox tone="info">{t("kreis.pocketCorrectHint")}</NoticeBox>
          <InlineError id="pocket-correct-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!amountOk} onClick={() => commit(parsedCents)}>{t("common.save")}</Button>
          </div>
          {target.row.amountCents > 0 && (
            /* Streichen hat dieselbe Bedeutung, ist aber die NEBEN-Handlung
               dieses Blattes → weiche Stufe im Gefahr-Ton (0.1.7). */
            <Button variant="soft" tone="danger" block onClick={() => commit(0)}>
              {t("kreis.pocketVoid")}
            </Button>
          )}
        </div>
      )}
    </AdaptiveSheet>
  );
}


/**
 * EIN eigenständig ein-/ausblendbarer Extras-Bereich einer Gruppe (Termine
 * bzw. Aufgaben bzw. Listen). Standard-Shell + Kopf mit „ausblenden"-Knopf
 * (persönlich, lokal) + vorgerenderte Zeilen + „mehr"-Zeile + Anlege-Chip.
 */
function GroupAreaExtras({ title, icon, rows, moreCount, onOpenMore, addLabel, addAria, onAdd, onHide, groupName }: {
  title: string;
  icon: ReactNode;
  rows: ReactNode[];
  moreCount: number;
  onOpenMore: () => void;
  addLabel: string;
  addAria: string;
  /** Absent when I am no longer a member of the group (0.1.78). */
  onAdd?: () => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            {icon} {title}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={title} groupName={groupName} onOpen={onHide} />
      </div>
      {rows.length > 0 && <div className="space-y-1">{rows}</div>}
      {moreCount > 0 && (
        /* Leise Stufe wie „Alle Buchungen zeigen" (0.1.7) — kein Akzent ohne Fläche. */
        <Button variant="ghost" size="sm" block onClick={onOpenMore} className="justify-start">
          {t("kreis.childSharedMore", { count: moreCount })}
        </Button>
      )}
      {onAdd && <AddEntryButton size="sm" label={addLabel} ariaLabel={addAria} onClick={onAdd} />}
    </div>
  );
}

/** Der Momente-Bereich einer Gruppe (eigenständig ausblendbar). */
function GroupMomentsSection({ moments, likesBlocked, olderOnly, onOpenMoment, onOpenAll, canShare, onShare, onHide, groupName }: {
  moments: Moment[];
  likesBlocked: boolean;
  /** 1490bc: no moment in the warm feed, but older ones lie in the archive — „Noch keine" would be wrong. */
  olderOnly: boolean;
  onOpenMoment: (m: Moment) => void;
  /** 1490bc: opens the window „Alle Momente". */
  onOpenAll: () => void;
  canShare: boolean;
  onShare: () => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <Heart size={13} aria-hidden="true" /> {t("kreis.groupMoments")}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={t("kreis.areaMoments")} groupName={groupName} onOpen={onHide} />
      </div>
      {moments.length > 0 ? (
        <div className="grid grid-cols-2 gap-2">
          {moments.slice(0, 4).map((moment) => (
            <MomentTile key={moment.id} moment={moment} likesBlocked={likesBlocked} onOpen={() => onOpenMoment(moment)} />
          ))}
        </div>
      ) : !olderOnly ? (
        <p className="text-xs text-fg-muted">{t("kreis.groupMomentsEmpty")}</p>
      ) : null}
      {/* 1490bc (0.1.105): der Weg zu allen Momenten dieser Gruppe — auch zu
          denen, die schon im kalten Bestand liegen. */}
      {(moments.length > 0 || olderOnly) && (
        <Button variant="secondary" block className="mt-2" onClick={onOpenAll}>{t("kreis.momentsAll")}</Button>
      )}
      {canShare && <AddEntryButton className="mt-2" onClick={onShare} label={t("kreis.familyMomentsShare")} />}
    </div>
  );
}

/**
 * Zeigt ein Pinnwand-Foto aus IndexedDB. Liegt es hier nicht, trägt dieselbe
 * Fläche den Zustand aus 10.14a — Knopf, wo ein eigenes Gerät es hat, sonst den
 * Satz (0.1.69); solange nachgesehen wird, bleibt sie leer.
 */
function PinboardPhoto({ photoId, groupId }: { photoId: string; groupId: string }) {
  const { t } = useTranslation();
  const { url } = useAttachmentDataUrl(photoId);
  if (!url) {
    return (
      <MissingAttachmentNotice
        attachmentId={photoId}
        groupId={groupId}
        className="mt-1 min-h-20 rounded-lg bg-surface border border-line flex items-center justify-center p-2"
      />
    );
  }
  return <img src={url} alt={t("kreis.pinboardPhotoAlt")} className="mt-1 max-h-56 w-auto rounded-lg border border-line object-contain" />;
}

/** Der Pinnwand-Bereich einer Gruppe (angepinnte Infos/Links, 11.18). */
function GroupPinboardSection({ entries, myDeviceId, ownDeviceIds, canAdd, onAdd, onRemove, onHide, groupName }: {
  entries: PinboardEntry[];
  myDeviceId: string;
  /** All devices of my account — an entry from my second device is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  canAdd: boolean;
  onAdd: () => void;
  /** Absent when I am no longer a member — removing goes out to the others (0.1.78). */
  onRemove?: (id: string) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  // 838b: Pinboard-Links respektieren den „Links erlauben"-Schalter.
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <Pin size={13} aria-hidden="true" /> {t("kreis.areaPinboard")}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={t("kreis.areaPinboard")} groupName={groupName} onOpen={onHide} />
      </div>
      {entries.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.pinboardEmpty")}</p>
      ) : (
        <ul className="space-y-1.5">
          {entries.map((e) => {
            // Old stored entries may carry any scheme — only http(s) renders.
            const safeLink = safePinboardLink(e.link);
            return (
            <li key={e.id} className="rounded-xl bg-surface-2 border border-line px-3 py-2">
              {typeof e.text === "string" && e.text && <p className="text-sm text-fg whitespace-pre-wrap break-words">{e.text}</p>}
              {safeLink && (
                // ContentLink entscheidet beides: klickbar (838b) und gegen die
                // lokalen Gefahren-Listen geprüft (866b).
                <ContentLink
                  href={safeLink}
                  className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-accent break-all hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                  blockedClassName="mt-0.5 inline-flex items-center gap-1 text-xs text-fg-muted break-all"
                >
                  <LinkIcon size={12} aria-hidden="true" /> {safeLink}
                </ContentLink>
              )}
              {e.photoId && <PinboardPhoto photoId={e.photoId} groupId={e.groupId} />}
              <div className="mt-1 flex items-center justify-between gap-2">
                {/* 2828d: a non-contact author keeps the name the entry brought, not „Unbekannt“. */}
                <span className="text-[11px] text-fg-muted truncate">{resolveGroupSenderName({ groupId: e.groupId, senderDeviceId: e.authorDeviceId, wireName: e.authorName, myDeviceId })}</span>
                {(e.authorDeviceId === myDeviceId || !!ownDeviceIds?.has(e.authorDeviceId)) && onRemove && (
                  <button
                    type="button"
                    onClick={() => onRemove(e.id)}
                    aria-label={t("kreis.pinboardRemoveAria")}
                    className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                  >
                    {t("common.delete")}
                  </button>
                )}
              </div>
              {/* 2754 (0.1.68): the entry's own line, once I sent it. */}
              <CircleObjectLine object="pinboard" id={e.id} className="mt-1" />
            </li>
            );
          })}
        </ul>
      )}
      {canAdd && <AddEntryButton className="mt-2" onClick={onAdd} label={t("kreis.pinboardAdd")} />}
    </div>
  );
}

/** Compose-Sheet für einen Pinnwand-Eintrag (Text + Link; Foto folgt). */
function PinboardComposeSheet({ group, identity: pageIdentity, memberDeviceIds, audience, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  memberDeviceIds: string[];
  /** 4115t: the people ticked in „Pinnwand zuweisen" — `undefined` = the whole group. */
  audience?: string[];
  onClose: () => void;
}) {
  // 3301 (H5c): inside a group I am the identity it knows (a profile's group: the profile).
  const identity = kreisIdentity(group.id) ?? pageIdentity; // null only where `contribute` is off (renderGroupWindow)
  const { t } = useTranslation();
  // Support #91: angefangener Pinnwand-Eintrag überlebt das Schließen des
  // Blattes und einen Neuaufbau der Oberfläche — je Kreis ein eigener Entwurf.
  const [text, setText, clearTextDraft] = useDraft(`kreis-pinboard:${group.id}`);
  const [link, setLink, clearLinkDraft] = useDraft(`kreis-pinboard-link:${group.id}`);
  const [photo, setPhoto] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [linkInvalid, setLinkInvalid] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // 2950f: the photo step is asynchronous — while it runs the button is shut
  // (a second tap made a second entry), and a photo that cannot be read says so.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const canSave = text.trim().length > 0 || link.trim().length > 0 || photo !== null;
  const save = async () => {
    if (!canSave || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await saveNow(); } catch { setSaveFailed(true); } finally { busyRef.current = false; setBusy(false); }
  };
  const saveNow = async () => {
    // Only http(s) goes on the board; a bare "example.org" gets https:// first.
    let checkedLink: string | undefined;
    const rawLink = link.trim();
    if (rawLink) {
      checkedLink = safePinboardLink(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(rawLink) ? rawLink : `https://${rawLink}`);
      if (!checkedLink) { setLinkInvalid(true); saveStopped(); return; }
    }
    setLinkInvalid(false);
    setSaveFailed(false);
    let photoId: string | undefined;
    let photoMime: string | undefined;
    if (photo) {
      photoId = newAttachmentId();
      photoMime = photo.mime;
      // 2950f: the photo is not held here → nothing goes out (it would name a
      // picture this device cannot show); sheet, draft and photo stay.
      if (!(await putAttachment(photoId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id }))) { setSaveFailed(true); return; }
    }
    const entry = addOwnPinboardEntry(group.id, { text, link: checkedLink, photoId, photoMime, audience }, { deviceId: identity.deviceId, name: ownShareableNameAs(identity.deviceId) });
    // NIRGENDS abgelegt ⇒ nichts verschickt (auch das Foto nicht), Blatt und
    // Entwurf bleiben, die Absage steht unter dem Knopf.
    if (!entry) { setSaveFailed(true); return; }
    announcePinboardEntry(entry, memberDeviceIds);
    // The photo goes where the entry goes (4115t).
    if (photoId && photo) announceAttachment(photoId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id }, audienceRecipients(memberDeviceIds, entry.audience));
    // Abgeschickt → Entwurf abschließen, und zwar VOR `onClose`: das Blatt geht
    // im selben Zug zu, ein State-Setzer danach liefe auf einer ausgehängten
    // Komponente ins Leere und der Text käme beim nächsten Öffnen wieder hoch.
    clearTextDraft();
    clearLinkDraft();
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.pinboardComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.pinboardComposeTitle")}</DialogTitle>
        <TextField
          form="multiline"
          value={text}
          onChange={setText}
          rows={3}
          maxLength={2000}
          placeholder={t("kreis.pinboardTextPlaceholder")}
          ariaLabel={t("kreis.pinboardTextPlaceholder")}
        />
        <TextField
          value={link}
          onChange={(next) => { setLink(next); setLinkInvalid(false); }}
          inputMode="url"
          maxLength={500}
          error={linkInvalid ? t("kreis.pinboardLinkInvalid") : undefined}
          placeholder={t("kreis.pinboardLinkPlaceholder")}
          ariaLabel={t("kreis.pinboardLinkPlaceholder")}
        />
        {photo ? (
          <div className="flex items-center gap-2">
            <img src={photo.dataUrl} alt={t("kreis.pinboardPhotoAlt")} className="h-16 w-16 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => setPhoto(null)}
              className="min-h-[44px] px-2 text-xs font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.pinboardPhotoRemove")}
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent">
            <ImageIcon size={14} aria-hidden="true" /> {t("kreis.pinboardPhotoAdd")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label={t("kreis.pinboardPhotoAdd")}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                setPhotoFailed(false);
                try {
                  const dataUrl = await compressPhotoToDataUrl(file);
                  setPhoto({ dataUrl, mime: "image/jpeg" });
                } catch { setPhotoFailed(true); }
              }}
            />
          </label>
        )}
        <InlineError id="pinboard-photo-error">{photoFailed ? t("kreis.momentPhotoFailed") : null}</InlineError>
        <InlineError id="pinboard-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={() => void save()} disabled={!canSave || busy} className="flex-1">{t("kreis.pinboardAdd")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Eine „Wer bringt was"-Liste mit beanspruchbaren Posten (11.19). */
function BringListCard({ list, myDeviceId, ownDeviceIds, myName, onAnnounce, readOnly }: {
  list: BringList;
  myDeviceId: string;
  /** All devices of my account — what my second device made is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  myName: ShareableName;
  onAnnounce: (l: BringList | null) => void;
  /** 0.1.78: no longer a member — the list reads, nothing on it sends. */
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [newItem, setNewItem] = useState("");
  const isOwner = (list.createdBy === myDeviceId || !!ownDeviceIds?.has(list.createdBy)) && !readOnly;
  const claim = (itemId: string, on: boolean) =>
    onAnnounce(setBringClaim(list.id, itemId, on ? { deviceId: myDeviceId, name: myName } : null));
  // 2828d: a claimer who is no contact keeps the name the claim brought.
  const claimerName = (it: BringList["items"][number]) => resolveGroupSenderName({
    groupId: list.groupId, senderDeviceId: it.claimedByDeviceId ?? "", wireName: it.claimedByName, myDeviceId,
  });
  const addItem = () => {
    if (!newItem.trim()) return;
    onAnnounce(addBringItem(list.id, newItem));
    setNewItem("");
  };
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-fg truncate">{list.title}</span>
        {isOwner && (
          <button
            type="button"
            onClick={() => onAnnounce(removeBringList(list.id))}
            aria-label={t("kreis.bringRemoveListAria", { title: list.title })}
            className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            {t("common.delete")}
          </button>
        )}
      </div>
      {/* 2754 (0.1.68): the list's own line, once I sent it. */}
      <CircleObjectLine object="bring" id={list.id} className="mt-0.5" />
      <ul className="mt-1 divide-y divide-line/60">
        {list.items.length === 0 && <li className="py-1 text-xs text-fg-muted">{t("kreis.bringNoItems")}</li>}
        {list.items.map((it) => {
          const mine = it.claimedByDeviceId === myDeviceId;
          const claimed = !!it.claimedByDeviceId;
          return (
            <li key={it.id} className="flex items-center gap-2 min-h-[44px]">
              <span className="flex-1 min-w-0 text-sm text-fg">
                <span className="truncate">{it.label}</span>
                {claimed && it.claimedByDeviceId && (
                  <span className="text-xs text-fg-muted"> · {claimerName(it)}</span>
                )}
              </span>
              {readOnly ? (
                claimed && <Check size={16} className="shrink-0 text-accent" aria-label={t("kreis.bringClaimedAria", { name: it.claimedByDeviceId ? claimerName(it) : "" })} />
              ) : !claimed ? (
                /* Echte Neben-Aktion an der Zeile → grauer Standard-Knopf
                   (0.1.7). Vorher Akzent-Schrift, die erst beim Überfahren eine
                   Fläche bekam — auf dem Handy also nie. */
                <Button variant="secondary" size="sm" onClick={() => claim(it.id, true)}>
                  {t("kreis.bringClaim")}
                </Button>
              ) : mine ? (
                <button
                  type="button"
                  onClick={() => claim(it.id, false)}
                  className="shrink-0 min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  {t("kreis.bringRelease")}
                </button>
              ) : (
                <Check size={16} className="shrink-0 text-accent" aria-label={t("kreis.bringClaimedAria", { name: it.claimedByDeviceId ? claimerName(it) : "" })} />
              )}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => onAnnounce(removeBringItem(list.id, it.id))}
                  aria-label={t("kreis.bringRemoveItemAria", { label: it.label })}
                  className="shrink-0 w-11 h-11 -my-2 flex items-center justify-center text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!readOnly && (
      <div className="mt-1.5 flex gap-1.5">
        <TextField
          value={newItem}
          onChange={setNewItem}
          onKeyDown={(e) => { if (e.key === "Enter") addItem(); }}
          maxLength={80}
          placeholder={t("kreis.bringItemPlaceholder")}
          ariaLabel={t("kreis.bringItemPlaceholder")}
          className="flex-1 min-w-0"
        />
        <button
          type="button"
          onClick={addItem}
          disabled={!newItem.trim()}
          aria-label={t("kreis.bringAddItemAria")}
          className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg bg-surface border border-line text-fg-muted hover:text-accent disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
      )}
    </div>
  );
}

/** Der „Wer bringt was"-Bereich einer Gruppe (11.19). */
function GroupBringSection({ lists, myDeviceId, ownDeviceIds, myName, canAdd, readOnly, onCreate, onAnnounce, onHide, groupName }: {
  lists: BringList[];
  myDeviceId: string;
  /** All devices of my account — what my second device made is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  myName: ShareableName;
  canAdd: boolean;
  /** 0.1.78: no longer a member of this group. */
  readOnly?: boolean;
  onCreate: () => void;
  onAnnounce: (l: BringList | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <Package size={13} aria-hidden="true" /> {t("kreis.areaBring")}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={t("kreis.areaBring")} groupName={groupName} onOpen={onHide} />
      </div>
      {lists.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.bringEmpty")}</p>
      ) : (
        <div className="space-y-2">
          {lists.map((l) => (
            <BringListCard key={l.id} list={l} myDeviceId={myDeviceId} ownDeviceIds={ownDeviceIds} myName={myName} onAnnounce={onAnnounce} readOnly={readOnly} />
          ))}
        </div>
      )}
      {canAdd && <AddEntryButton className="mt-2" onClick={onCreate} label={t("kreis.bringAdd")} />}
    </div>
  );
}

/** Compose-Sheet für eine neue „Wer bringt was"-Liste (Titel + Posten). */
function BringComposeSheet({ group, identity: pageIdentity, memberDeviceIds, audience, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  memberDeviceIds: string[];
  /** 4115t: the people ticked in „Wer bringt was zuweisen" — `undefined` = the whole group. */
  audience?: string[];
  onClose: () => void;
}) {
  // 3301 (H5c): inside a group I am the identity it knows (a profile's group: the profile).
  const identity = kreisIdentity(group.id) ?? pageIdentity; // null only where `contribute` is off (renderGroupWindow)
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [items, setItems] = useState<string[]>(["", "", ""]);
  const canSave = title.trim().length > 0;
  const setItem = (i: number, v: string) => setItems((prev) => prev.map((x, idx) => (idx === i ? v : x)));
  const [saveFailed, setSaveFailed] = useState(false);
  const save = () => {
    if (!canSave) return;
    const list = createBringList(group.id, title, items, { deviceId: identity.deviceId }, audience);
    // NIRGENDS abgelegt ⇒ nichts verschickt, Blatt und Eingaben bleiben.
    if (!list) { setSaveFailed(true); return; }
    announceBringList(list, memberDeviceIds);
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.bringComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.bringComposeTitle")}</DialogTitle>
        <TextField
          value={title}
          onChange={setTitle}
          maxLength={60}
          placeholder={t("kreis.bringTitlePlaceholder")}
          ariaLabel={t("kreis.bringTitlePlaceholder")}
        />
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.bringItemsLabel")}</p>
          {items.map((it, i) => (
            <TextField
              key={i}
              value={it}
              onChange={(next) => setItem(i, next)}
              maxLength={80}
              placeholder={t("kreis.bringItemPlaceholder")}
              ariaLabel={t("kreis.bringItemPlaceholder")}
            />
          ))}
          {/* Noch eine Zeile anhängen — leichte Aktion, also `ghost` (0.1.7).
              Akzent-Schrift ohne Fläche ist keine erlaubte Stufe. */}
          <Button variant="ghost" size="sm" onClick={() => setItems((p) => [...p, ""])}>
            + {t("kreis.bringMoreItems")}
          </Button>
        </div>
        <InlineError id="bring-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} disabled={!canSave} className="flex-1">{t("kreis.bringCreate")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/** Eine Abstimmungs-Karte (Baustein 0.1.23): Frage, Optionen mit Anteils-Balken. */
function PollCard({ poll, myDeviceId, ownDeviceIds, myName, onAnnounce, readOnly }: {
  poll: Poll;
  myDeviceId: string;
  /** All devices of my account — what my second device made is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  myName: ShareableName;
  onAnnounce: (p: Poll | null) => void;
  /** 0.1.78: no longer a member — the result reads, voting is gone. */
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [showVoters, setShowVoters] = useState(false);
  const isOwner = (poll.createdBy === myDeviceId || !!ownDeviceIds?.has(poll.createdBy)) && !readOnly;
  const closed = isPollClosed(poll);
  const myChoice = myPollChoice(poll, myDeviceId);
  const voterTotal = pollVoterCount(poll);
  const vote = (optionId: string) => {
    if (closed) return;
    const has = myChoice.includes(optionId);
    const next = poll.multi
      ? (has ? myChoice.filter((id) => id !== optionId) : [...myChoice, optionId])
      : (has ? [] : [optionId]);
    onAnnounce(castVote(poll.id, next, { deviceId: myDeviceId, name: myName }));
  };
  return (
    <div className="rounded-xl bg-surface-2 border border-line px-3 py-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-fg">{poll.question}</p>
        {isOwner && (
          <button
            type="button"
            onClick={() => onAnnounce(removePoll(poll.id))}
            aria-label={t("kreis.pollRemoveAria", { question: poll.question })}
            className="shrink-0 min-h-[44px] -my-2 px-2 text-[11px] font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            {t("common.delete")}
          </button>
        )}
      </div>
      {/* 2754 (0.1.68): the poll's own line, once I sent it. */}
      <CircleObjectLine object="poll" id={poll.id} className="mt-0.5" />
      {poll.deadline && (
        <p className="mt-0.5 text-[11px] text-fg-muted">
          {closed ? t("kreis.pollClosedNote") : t("kreis.pollDeadlineNote", { date: new Date(poll.deadline).toLocaleDateString(appLocale()) })}
        </p>
      )}
      <div className="mt-2 space-y-1.5">
        {poll.options.map((o) => {
          const count = optionVoteCount(poll, o.id);
          const mine = myChoice.includes(o.id);
          const share = voterTotal > 0 ? Math.round((count / voterTotal) * 100) : 0;
          const shareLabel = t("kreis.pollOptionShare", { count, share });
          const inner = (
            <>
              <span className="flex items-center gap-1.5 text-sm text-fg">
                {mine && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                <span className="min-w-0 truncate">{o.label}</span>
              </span>
              {/* Der Stand steht in Worten neben dem Balken — der Baustein
                  rendert ihn selbst (0.1.41), darum keine zweite Zahl daneben. */}
              <ProgressBar className="mt-1" value={share} label={shareLabel} />
            </>
          );
          if (closed || readOnly) return <div key={o.id} className="px-2.5 py-1.5 rounded-lg border border-line">{inner}</div>;
          return (
            <button
              key={o.id}
              type="button"
              role={poll.multi ? "checkbox" : "radio"}
              aria-checked={mine}
              // Eigener Name statt Name-aus-Inhalt: der Balken trägt seinen Stand
              // sichtbar UND als `aria-label`, sonst käme er doppelt vorgelesen.
              aria-label={`${o.label} · ${shareLabel}`}
              onClick={() => vote(o.id)}
              className={`w-full text-start px-2.5 py-1.5 rounded-lg border transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${mine ? "border-accent bg-accent-soft" : "border-line hover:bg-surface"}`}
            >
              {inner}
            </button>
          );
        })}
      </div>
      {voterTotal > 0 && (
        <button
          type="button"
          onClick={() => setShowVoters((v) => !v)}
          aria-expanded={showVoters}
          className="mt-1.5 min-h-[44px] text-[11px] font-medium text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
        >
          {t("kreis.pollVoterCount", { count: voterTotal })}
        </button>
      )}
      {showVoters && (
        <ul className="mt-1 space-y-1">
          {poll.options.map((o) => {
            // 3005ai: a vote may come without its voter's name — resolved here.
            const names = optionVoterNames(poll, o.id, (id) => resolveMemberName(id, myDeviceId));
            if (names.length === 0) return null;
            return (
              <li key={o.id} className="text-[11px] text-fg-muted">
                <span className="font-semibold text-fg">{o.label}:</span> {names.join(", ")}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Der Abstimmungs-Bereich einer Gruppe (11.21). */
function GroupPollSection({ polls, myDeviceId, ownDeviceIds, myName, canAdd, readOnly, onCreate, onAnnounce, onHide, groupName }: {
  polls: Poll[];
  myDeviceId: string;
  /** All devices of my account — what my second device made is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  myName: ShareableName;
  canAdd: boolean;
  /** 0.1.78: no longer a member of this group. */
  readOnly?: boolean;
  onCreate: () => void;
  onAnnounce: (p: Poll | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <BarChart3 size={13} aria-hidden="true" /> {t("kreis.areaPolls")}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={t("kreis.areaPolls")} groupName={groupName} onOpen={onHide} />
      </div>
      {polls.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.pollEmpty")}</p>
      ) : (
        <div className="space-y-2">
          {polls.map((p) => (
            <PollCard key={p.id} poll={p} myDeviceId={myDeviceId} ownDeviceIds={ownDeviceIds} myName={myName} onAnnounce={onAnnounce} readOnly={readOnly} />
          ))}
        </div>
      )}
      {canAdd && <AddEntryButton className="mt-2" onClick={onCreate} label={t("kreis.pollAdd")} />}
    </div>
  );
}

/** Compose-Sheet für eine neue Abstimmung (Frage, Optionen, Einzel-/Mehrfachwahl, Frist). */
function PollComposeSheet({ group, identity: pageIdentity, memberDeviceIds, audience, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  memberDeviceIds: string[];
  /** 4115t: the people ticked in „Abstimmung zuweisen" — `undefined` = the whole group. */
  audience?: string[];
  onClose: () => void;
}) {
  // 3301 (H5c): inside a group I am the identity it knows (a profile's group: the profile).
  const identity = kreisIdentity(group.id) ?? pageIdentity; // null only where `contribute` is off (renderGroupWindow)
  const { t } = useTranslation();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [multi, setMulti] = useState(false);
  const [deadline, setDeadline] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const validOptions = options.map((o) => o.trim()).filter(Boolean);
  // 2950b: a deadline before today would close the poll the moment it opens.
  const deadlinePast = !!deadline && deadline < familyRewardToday();
  const canSave = question.trim().length > 0 && validOptions.length >= 2 && !deadlinePast;
  const setOption = (i: number, v: string) => setOptions((prev) => prev.map((x, idx) => (idx === i ? v : x)));
  const save = () => {
    if (!canSave) return;
    const poll = createPoll(
      group.id,
      { question, options, multi, deadline: deadline ? `${deadline}T23:59` : undefined, audience },
      { deviceId: identity.deviceId },
    );
    // NIRGENDS abgelegt ⇒ nichts verschickt, Blatt und Eingaben bleiben.
    if (!poll) { setSaveFailed(true); return; }
    announcePoll(poll, memberDeviceIds);
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.pollComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.pollComposeTitle")}</DialogTitle>
        <TextField
          value={question}
          onChange={setQuestion}
          maxLength={140}
          placeholder={t("kreis.pollQuestionPlaceholder")}
          ariaLabel={t("kreis.pollQuestionPlaceholder")}
        />
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.pollOptionsLabel")}</p>
          {options.map((o, i) => (
            <TextField
              key={i}
              value={o}
              onChange={(next) => setOption(i, next)}
              maxLength={80}
              placeholder={t("kreis.pollOptionPlaceholder")}
              ariaLabel={t("kreis.pollOptionPlaceholder")}
            />
          ))}
          {/* Noch eine Option anhängen — leichte Aktion, also `ghost` (0.1.7). */}
          <Button variant="ghost" size="sm" onClick={() => setOptions((p) => [...p, ""])}>
            + {t("kreis.pollMoreOptions")}
          </Button>
        </div>
        <SettingRow title={t("kreis.pollMultiLabel")} description={t("kreis.pollMultiDesc")} checked={multi} onChange={setMulti} />
        <TextField
          form="date"
          id="poll-deadline"
          label={t("kreis.pollDeadlineLabel")}
          value={deadline}
          onChange={setDeadline}
          error={deadlinePast ? t("kreis.pollDeadlinePast") : undefined}
        />
        <InlineError id="poll-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={save} disabled={!canSave} className="flex-1">{t("kreis.pollCreate")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Beleg-Anzeige einer Ausgabe (11.22) — kleines Symbol, Antippen zeigt groß.
 *
 * Liegt der Beleg hier nicht, gibt es nichts aufzuklappen und darum auch keinen
 * Knopf, der einen Aufklapp-Zustand behauptet (R5): an seiner Stelle steht das
 * Wort „Beleg", und die Zeile unter der Ausgabe trägt dauerhaft den Zustand aus
 * 10.14a (0.1.69). Solange nachgesehen wird, hält eine leere Fläche den Platz.
 */
function CostReceipt({ receiptId, groupId }: { receiptId: string; groupId: string }) {
  const { t } = useTranslation();
  const { url, checked } = useAttachmentDataUrl(receiptId);
  const [open, setOpen] = useState(false);
  if (!url) {
    if (!checked) return <span className="shrink-0 w-11 h-11 -my-1.5" aria-hidden="true" />;
    return (
      <>
        <span className="shrink-0 text-xs text-fg-muted">{t("kreis.costReceiptWord")}</span>
        <MissingAttachmentNotice attachmentId={receiptId} groupId={groupId} className="order-last basis-full" />
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("kreis.costReceiptView")}
        aria-expanded={open}
        className="shrink-0 w-11 h-11 -my-1.5 flex items-center justify-center rounded-lg text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <img loading="lazy" decoding="async" src={url} alt="" className="h-7 w-7 rounded object-cover border border-line" />
      </button>
      {open && (
        <img src={url} alt={t("kreis.costReceiptAlt")} className="mt-1 basis-full max-h-56 w-auto rounded-lg border border-line object-contain" />
      )}
    </>
  );
}

/** Der Kosten-teilen-Bereich einer Gruppe (11.22, Baustein 0.1.24). */
function GroupCostSection({ groupId, myDeviceId, ownDeviceIds, canAdd, readOnly, onCreate, onAnnounce, onHide, groupName }: {
  groupId: string;
  myDeviceId: string;
  /** All devices of my account — what my second device made is mine too. */
  ownDeviceIds?: ReadonlySet<string>;
  canAdd: boolean;
  /** 0.1.78: no longer a member — expenses and debts read, nothing settles. */
  readOnly?: boolean;
  onCreate: () => void;
  onAnnounce: (kind: "expense" | "settlement", item: Expense | import("@/app/lib/cost-split").Settlement | null) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  const expenses = loadExpenses(groupId);
  const debts = computeDebts(groupId);
  const claimed = claimedSettlements(groupId);
  // Wer kein Kontakt ist, heißt so, wie ihn die Posten mitbringen — nicht
  // „Unbekannt" (2828): sonst stehen mehrere Schuldner ununterscheidbar da.
  const costName = (deviceId: string) => resolveGroupSenderName({
    groupId, senderDeviceId: deviceId, wireName: costStoredName(groupId, deviceId) ?? undefined, myDeviceId,
  });
  // Der Ausgleich reist an alle Mitglieder: Namen aus der Sende-Fassung, nie
  // die Titel-Zeile darunter — die trägt meinen Spitznamen für den Gläubiger
  // (0.1.60).
  // A write the device refused is said here, not swallowed: nothing went out.
  const [actionFailed, setActionFailed] = useState(false);
  const act = (kind: "expense" | "settlement", item: Expense | import("@/app/lib/cost-split").Settlement | null) => {
    setActionFailed(item === null);
    onAnnounce(kind, item);
  };
  const claim = (toDeviceId: string, amount: number) =>
    act("settlement", claimSettlement(
      groupId,
      { deviceId: myDeviceId, name: ownShareableNameAs(myDeviceId) }, // 3301 (H5c)
      { deviceId: toDeviceId, name: resolveKnownShareableName(toDeviceId) ?? costStoredName(groupId, toDeviceId) ?? NO_NAME },
      amount,
      { deviceId: myDeviceId },
    ));
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <ShoppingCart size={13} aria-hidden="true" /> {t("kreis.areaCosts")}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={t("kreis.areaCosts")} groupName={groupName} onOpen={onHide} />
      </div>

      {expenses.length === 0 ? (
        <p className="text-xs text-fg-muted">{t("kreis.costEmpty")}</p>
      ) : (
        <ul className="space-y-1">
          {expenses.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-surface-2 border border-line px-2.5 py-1.5">
              {e.receiptId && <CostReceipt receiptId={e.receiptId} groupId={e.groupId} />}
              <span className="flex-1 min-w-0 text-sm text-fg">
                <span className="truncate">{e.note}</span>
                <span className="text-xs text-fg-muted"> · {costName(e.payerDeviceId)}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-fg tabular-nums">{formatCents(e.amountCents)}</span>
              {(e.createdBy === myDeviceId || !!ownDeviceIds?.has(e.createdBy)) && !readOnly && (
                <button
                  type="button"
                  onClick={() => act("expense", removeExpense(e.id))}
                  aria-label={t("kreis.costRemoveAria", { note: e.note })}
                  className="shrink-0 w-11 h-11 -my-1.5 flex items-center justify-center text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
              {/* 2754 (0.1.68): the expense's own line, once I sent it. */}
              <CircleObjectLine object="cost" id={e.id} className="basis-full" />
            </li>
          ))}
        </ul>
      )}

      {debts.length > 0 && (
        <div className="pt-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">{t("kreis.costDebtsTitle")}</p>
          <div className="divide-y divide-line/60">
            {debts.map((d) => {
              const fromName = costName(d.fromDeviceId);
              const toName = costName(d.toDeviceId);
              const title = `${fromName} → ${toName}: ${formatCents(d.amountCents)}`;
              const pending = claimed.find((s) => s.fromDeviceId === d.fromDeviceId && s.toDeviceId === d.toDeviceId);
              if (readOnly) {
                return (
                  <div key={`${d.fromDeviceId}-${d.toDeviceId}`} className="py-2 text-sm text-fg">{title}</div>
                );
              }
              if (d.fromDeviceId === myDeviceId) {
                if (pending) {
                  return (
                    <ActionRow key={`${d.fromDeviceId}-${d.toDeviceId}`} className="!px-0 !py-2" wrapTitle title={title}
                      subtitle={t("kreis.costWaitConfirm")} actionLabel={t("common.undo")}
                      actionAriaLabel={t("kreis.costUndoAria", { name: toName })}
                      onAction={() => act("settlement", removeSettlement(pending.id))} />
                  );
                }
                return (
                  <ActionRow key={`${d.fromDeviceId}-${d.toDeviceId}`} className="!px-0 !py-2" wrapTitle title={title}
                    actionLabel={t("kreis.costMarkPaid")} actionVariant="primary"
                    actionAriaLabel={t("kreis.costMarkPaidAria", { name: toName })}
                    onAction={() => claim(d.toDeviceId, d.amountCents)} />
                );
              }
              if (d.toDeviceId === myDeviceId && pending) {
                return (
                  <ActionRow key={`${d.fromDeviceId}-${d.toDeviceId}`} className="!px-0 !py-2" wrapTitle iconTone="accent" title={title}
                    subtitle={t("kreis.costMarkedPaid", { name: fromName })} actionLabel={t("kreis.costConfirmPaid")} actionVariant="primary"
                    actionAriaLabel={t("kreis.costConfirmPaidAria", { name: fromName })}
                    onAction={() => act("settlement", confirmSettlement(pending.id))} />
                );
              }
              return (
                <div key={`${d.fromDeviceId}-${d.toDeviceId}`} className="py-2 text-sm text-fg">{title}</div>
              );
            })}
          </div>
        </div>
      )}

      <InlineError>{actionFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
      {canAdd && <AddEntryButton className="mt-2" onClick={onCreate} label={t("kreis.costAdd")} />}
    </div>
  );
}

/**
 * „Mitglied zuweisen" (609dv): beim Anlegen eines Termins/einer Aufgabe/Liste in
 * einer Gruppe wählt der Nutzer die Empfänger. Default = ALLE vorausgewählt (=
 * bisheriges Verhalten, reibungsloses Anlegen), abwählbar auf einzelne Mitglieder
 * („nur für Kai"). Kanonische Ankreuz-Bausteine. Der Aufrufer expandiert die
 * gewählten Mitglieder-Ids zu Geräten. Bei jedem Öffnen frisch (Remount per key).
 *
 * Ganz oben steht der Ersteller als eigene, angehakte Zeile (5.66): wer „Zähne
 * putzen" für sein Kind anlegt, muss nicht selbst mit drinstehen. Abgewählt läuft
 * die Sache nur für die Gewählten — sie bleibt beim Ersteller sichtbar (er sieht
 * den Stand der Zuständigen), zählt aber nicht als seine.
 */
/**
 * What „… zuweisen“ assigns. Termin/Aufgabe/Liste invite the chosen ones;
 * the group areas (4115t, Aras 4115m) go only to them. Only the first three
 * know „Ich selbst“ — for a moment or an entry I post, I am its author anyway.
 */
// 4699: „Termin zuweisen" is gone — „+ Termin" opens „Neuer Termin" right away.
type AssignKind = "task" | "list" | "pinboard" | "poll" | "bring" | "food";
const ASSIGN_KNOWS_SELF: ReadonlySet<AssignKind> = new Set(["task", "list"]);

function AssignMembersSheet({ target, members, onClose, onConfirm }: {
  target: { chat: PersistedChat; kind: AssignKind } | null;
  members: AvatarPerson[];
  onClose: () => void;
  onConfirm: (memberIds: string[], includeSelf: boolean) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(members.map((m) => m.id)));
  const [includeSelf, setIncludeSelf] = useState(true);
  if (!target) return null;
  const kindLabel = t(`kreis.assignKind_${target.kind}`);
  const knowsSelf = ASSIGN_KNOWS_SELF.has(target.kind);
  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // Ankreuz-Zeile — gleiche Form für mich und für jedes Mitglied.
  const rowClass = (on: boolean) =>
    `w-full flex items-center gap-2 min-h-[44px] px-2.5 rounded-lg border text-start text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-muted hover:bg-surface"}`;
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.assignTitle", { kind: kindLabel }) as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.assignTitle", { kind: kindLabel })}</DialogTitle>
        <p className="text-xs text-fg-muted">{t(knowsSelf ? "kreis.assignHint" : "kreis.assignHintArea")}</p>
        <ul className="space-y-1">
          {knowsSelf && (<>
          {/* Ich selbst (5.66) — eigene Zeile, angehakt, abwählbar. */}
          <li>
            <button
              type="button"
              role="checkbox"
              aria-checked={includeSelf}
              onClick={() => setIncludeSelf((v) => !v)}
              className={rowClass(includeSelf)}
            >
              {includeSelf && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
              <span className="truncate">{t("kreis.assignSelf")}</span>
            </button>
          </li>
          </>)}
          {members.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={selected.has(m.id)}
                onClick={() => toggle(m.id)}
                className={rowClass(selected.has(m.id))}
              >
                {selected.has(m.id) && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                <span className="truncate">{m.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {members.length === 0 && (
          <p className="text-xs text-fg-muted">{t("kreis.assignNoMembers")}</p>
        )}
        {/* Ohne einen einzigen Zuständigen gibt es nichts anzulegen — meine
            eigene Zeile zählt dabei mit. */}
        <Button
          onClick={() => onConfirm(Array.from(selected), knowsSelf && includeSelf)}
          disabled={selected.size === 0 && !(knowsSelf && includeSelf)}
          className="w-full"
        >
          {t("kreis.assignConfirm")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Budget-Bereich (11.23) — der persönliche Frei-Betrag je Mitglied. Komponiert aus
 * denselben Bausteinen wie die Kosten-Karte (0.1.24): Kopfzeile mit Ausblenden,
 * Zeilen-Liste, `formatCents` rechts. Oben das EIGENE Budget (nur ich darf es
 * einstellen und bebuchen), darunter die Übersicht der anderen Mitglieder.
 */
function GroupBudgetSection({ groupId, myDeviceId, readOnly, onConfigure, onSpend, onOpenLedger, onRemove, onHide, groupName }: {
  groupId: string;
  myDeviceId: string;
  /** 0.1.78: no longer a member — the budget reads, nothing is booked. */
  readOnly?: boolean;
  onConfigure: () => void;
  onSpend: () => void;
  onOpenLedger: () => void;
  onRemove: (entry: BudgetEntry) => void;
  onHide: () => void;
  groupName: string;
}) {
  const { t } = useTranslation();
  const mine = getBudgetConfig(groupId, myDeviceId);
  // Auch PAUSIERTE Mitglieder zeigen (mit „· pausiert" in der Zeile) — sonst
  // verschwindet ein Mitglied kommentarlos aus der Übersicht.
  const others = listBudgetConfigs(groupId).filter((c) => c.memberDeviceId !== myDeviceId);
  const balance = mine ? budgetBalanceCents(groupId, myDeviceId) : 0;
  const ledger = mine ? loadBudgetLedger(groupId, myDeviceId) : [];
  const recent = ledger.slice(0, 2);
  return (
    <div className="border-t border-line px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 min-w-0">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
            <Wallet size={13} aria-hidden="true" /> {t("kreis.areaBudget")}
          </h4>
          <AreaNewsMark />
        </span>
        <AreaSettingsButton area={t("kreis.areaBudget")} groupName={groupName} onOpen={onHide} />
      </div>

      {!mine ? (
        <>
          <p className="text-xs text-fg-muted">{t("kreis.budgetEmpty")}</p>
          {!readOnly && <AddEntryButton className="mt-2" onClick={onConfigure} label={t("kreis.budgetSetUp")} />}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 border border-line px-2.5 py-2">
            <span className="min-w-0 text-xs text-fg-muted">
              {t("kreis.budgetFreeLeft")}
              <span className="block truncate">{budgetRhythmLine(t, mine)}</span>
            </span>
            <span className={`shrink-0 text-base font-bold tabular-nums ${balance < 0 ? "text-danger" : "text-fg"}`}>
              {formatCents(balance)}
            </span>
          </div>
          {/* 2754 (0.1.68): my budget setting's own line, once I sent it. */}
          <CircleObjectLine object="budget" id={budgetSendingKey({ kind: "config", item: mine })} className="px-2.5" />

          {recent.length > 0 && (
            <ul className="space-y-1">
              {recent.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-2 px-2.5 text-xs">
                  <span className="flex-1 min-w-0 truncate text-fg-muted">
                    {e.kind === "credit" ? t("kreis.budgetCredit") : (e.note || t("kreis.budgetExpense"))}
                  </span>
                  <span className={`shrink-0 tabular-nums ${e.kind === "credit" ? "text-icon-green" : "text-fg-muted"}`}>
                    {e.kind === "credit" ? "+" : "−"}{formatCents(e.amountCents)}
                  </span>
                  {e.kind === "expense" && !readOnly && (
                    <button
                      type="button"
                      onClick={() => onRemove(e)}
                      aria-label={t("kreis.budgetRemoveAria", { note: e.note || t("kreis.budgetExpense") })}
                      className="shrink-0 w-11 h-11 -my-3 flex items-center justify-center rounded-lg text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                  {/* 2754 (0.1.68): the budget line's own state, once I sent it. */}
                  <CircleObjectLine object="budget" id={budgetSendingKey({ kind: "entry", item: e })} className="basis-full" />
                </li>
              ))}
            </ul>
          )}

          {ledger.length > recent.length && (
            <button
              type="button"
              onClick={onOpenLedger}
              className="w-full min-h-[44px] px-2.5 text-xs font-medium text-fg-muted hover:text-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.budgetLedgerAll", { count: ledger.length })}
            </button>
          )}

          {!readOnly && (<>
          <AddEntryButton className="mt-2" onClick={onSpend} label={t("kreis.budgetAddExpense")} />
          <button
            type="button"
            onClick={onConfigure}
            className="w-full min-h-[44px] px-3 rounded-lg border border-line text-sm text-fg-muted hover:text-accent hover:border-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {t("kreis.budgetChangeAria")}
          </button>
          </>)}
        </>
      )}

      {others.length > 0 && (
        <ul className="space-y-1 pt-1 border-t border-line">
          {others.map((c) => (
            <li key={c.memberDeviceId} className="flex items-center gap-2 px-2.5 pt-1.5 text-xs">
              <span className="flex-1 min-w-0 truncate text-fg-muted">
                {resolveMemberName(c.memberDeviceId, myDeviceId)}
                {!c.active && ` · ${t("kreis.pocketPaused")}`}
              </span>
              <span className="shrink-0 tabular-nums text-fg-muted">
                {formatCents(budgetBalanceCents(groupId, c.memberDeviceId))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Eigenen Frei-Betrag einstellen (11.23). Nur fürs EIGENE Budget — der Sheet wird
 * nie für ein fremdes Mitglied geöffnet. Zäsur-Hinweis wie beim Taschengeld: ein
 * geänderter Betrag gilt ab heute, nicht rückwirkend.
 */
function BudgetConfigSheet({ target, myDeviceId, onClose, onSaved }: {
  target: { groupId: string; groupName: string } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (config: BudgetConfig) => void;
}) {
  const { t } = useTranslation();
  const existing = target ? getBudgetConfig(target.groupId, myDeviceId) : null;
  const [amount, setAmount] = useState<number | null>(null);
  const [rhythm, setRhythm] = useState<BudgetRhythm>("monthly");
  const [weekday, setWeekday] = useState("1");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [active, setActive] = useState(true);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    if (!target) return;
    setSaveFailed(false);
    const cfg = getBudgetConfig(target.groupId, myDeviceId);
    setAmount(cfg ? cfg.amountCents / 100 : null);
    setRhythm(cfg?.rhythm ?? "monthly");
    setWeekday(String(cfg?.weekday ?? 1));
    setDayOfMonth(String(cfg?.dayOfMonth ?? 1));
    setActive(cfg?.active ?? true);
  }, [target, myDeviceId]);
  const parsedCents = Math.round((amount ?? 0) * 100);
  const valid = Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const save = () => {
    if (!target || !valid) return;
    const config = setBudgetConfig({
      groupId: target.groupId,
      memberDeviceId: myDeviceId,
      amountCents: parsedCents,
      rhythm,
      weekday: Number(weekday),
      dayOfMonth: Number(dayOfMonth),
      active,
    });
    // 2950c: NIRGENDS abgelegt ⇒ nichts verschickt, Blatt und Eingaben bleiben
    // (wie `PocketMoneySheet`).
    if (!config) { setSaveFailed(true); return; }
    onSaved(config);
    onClose();
  };
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="md">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.budgetSheetTitle", { name: target.groupName })}
          </DialogTitle>
          <NoticeBox tone="info">{t("kreis.budgetNoRealMoney")}</NoticeBox>
          <div>
            <label htmlFor="budget-amount" className="block mb-1.5 text-sm font-medium text-fg">
              {t("kreis.budgetAmountLabel")}
            </label>
            <NumberField
              id="budget-amount"
              ariaLabel={t("kreis.budgetAmountLabel")}
              value={amount}
              onChange={setAmount}
              min={0}
              max={1000}
              decimal
              placeholder={amountExample(200.00)}
            />
          </div>
          <RadioCardGroup<string>
            options={[
              { value: "monthly", label: t("kreis.pocketRhythmMonthly") },
              { value: "weekly", label: t("kreis.pocketRhythmWeekly") },
            ]}
            value={rhythm}
            onChange={(v) => setRhythm(v as BudgetRhythm)}
            ariaLabel={t("kreis.pocketRhythmAria")}
          />
          {rhythm === "weekly" ? (
            <ChoicePills
              options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: t(`kreis.weekdayShort${d}`) }))}
              value={weekday}
              onChange={setWeekday}
              ariaLabel={t("kreis.pocketWeekdayAria")}
            />
          ) : (
            <ChoicePills
              options={["1", "15", "28"].map((d) => ({ value: d, label: dayOfMonthLabel(d) }))}
              value={dayOfMonth}
              onChange={setDayOfMonth}
              ariaLabel={t("kreis.pocketDayAria")}
            />
          )}
          {existing && (
            <label className="flex items-center justify-between gap-3 min-h-[44px]">
              <span className="text-sm text-fg">{t("kreis.budgetActiveLabel")}</span>
              <Toggle checked={active} onChange={setActive} aria-label={t("kreis.budgetActiveLabel")} />
            </label>
          )}
          <NoticeBox tone="accent">{t("kreis.pocketFromToday")}</NoticeBox>
          <InlineError id="budget-save-error">{saveFailed ? t("kreis.pocketSaveFailed") : null}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!valid} onClick={save}>{t("common.save")}</Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Eigene persönliche Ausgabe gegen den eigenen Frei-Betrag (11.23). */
function BudgetSpendSheet({ target, myDeviceId, onClose, onSaved }: {
  target: { groupId: string; groupName: string } | null;
  myDeviceId: string;
  onClose: () => void;
  onSaved: (entry: BudgetEntry) => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => { setAmount(null); setNote(""); setSaveFailed(false); }, [target]);
  const parsedCents = Math.round((amount ?? 0) * 100);
  const valid = Number.isFinite(parsedCents) && parsedCents > 0 && parsedCents <= 100000;
  const save = () => {
    if (!target || !valid) return;
    const entry = addBudgetExpense({ groupId: target.groupId, memberDeviceId: myDeviceId, amountCents: parsedCents, note });
    // 2950c: NIRGENDS abgelegt ⇒ nichts verschickt, Blatt und Eingaben bleiben.
    if (!entry) { setSaveFailed(true); return; }
    onSaved(entry);
    onClose();
  };
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="sm">
      {target && (
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">{t("kreis.budgetSpendTitle")}</DialogTitle>
          <div>
            <label htmlFor="budget-spend-amount" className="block mb-1.5 text-sm font-medium text-fg">
              {t("kreis.budgetAmountLabel")}
            </label>
            <NumberField
              id="budget-spend-amount"
              ariaLabel={t("kreis.budgetAmountLabel")}
              value={amount}
              onChange={setAmount}
              min={0}
              max={1000}
              decimal
              placeholder={amountExample(12.50)}
            />
          </div>
          <TextField
            id="budget-spend-note"
            label={t("kreis.budgetNoteLabel")}
            value={note}
            onChange={setNote}
            placeholder={t("kreis.budgetNotePlaceholder")}
          />
          <InlineError id="budget-spend-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
            <Button className="flex-1" disabled={!valid} onClick={save}>{t("common.save")}</Button>
          </div>
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Voll-Verlauf des eigenen Frei-Betrags (11.23, read-only) — Vorbild `PocketMoneyLedgerSheet`. */
function BudgetLedgerSheet({ target, myDeviceId, onClose }: {
  target: { groupId: string; groupName: string } | null;
  myDeviceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ledger = target ? loadBudgetLedger(target.groupId, myDeviceId) : [];
  return (
    <AdaptiveSheet open={target !== null} onClose={onClose} size="lg" className="[--sheet-max:80vh] overflow-y-auto">
      {target && (
        <div className="space-y-3">
          <DialogTitle className="text-lg font-bold text-fg">
            {t("kreis.budgetLedgerTitle", { name: target.groupName })}
          </DialogTitle>
          <p className="text-sm font-bold text-fg">{formatCents(budgetBalanceCents(target.groupId, myDeviceId))}</p>
          {ledger.length === 0 ? (
            <p className="text-xs text-fg-muted">{t("kreis.budgetLedgerEmpty")}</p>
          ) : (
            <div className="divide-y divide-line">
              {ledger.map((e) => (
                <div key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="text-fg-muted truncate">
                    {new Date(e.date + "T00:00:00").toLocaleDateString(appLocale())}
                    {" · "}
                    {e.kind === "credit" ? t("kreis.budgetCredit") : e.note ?? t("kreis.budgetExpense")}
                  </span>
                  <span className={`font-semibold ${e.kind === "credit" ? "text-icon-green" : "text-fg"}`}>
                    {e.kind === "credit" ? "+" : "−"}{formatCents(e.amountCents)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </AdaptiveSheet>
  );
}

/** Compose-Sheet für eine neue Ausgabe (Betrag, Zahler, Teilnehmer, Aufteilung, Beleg). */
function ExpenseComposeSheet({ group, identity: pageIdentity, members, memberDeviceIds, onClose }: {
  group: PersistedChat;
  identity: UserIdentity;
  members: AvatarPerson[];
  memberDeviceIds: string[];
  onClose: () => void;
}) {
  // 3301 (H5c): inside a group I am the identity it knows (a profile's group: the profile).
  const identity = kreisIdentity(group.id) ?? pageIdentity; // null only where `contribute` is off (renderGroupWindow)
  const { t } = useTranslation();
  const allMembers: AvatarPerson[] = [{ id: identity.deviceId, name: ownDisplayName() }, ...members];
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [payerId, setPayerId] = useState(identity.deviceId);
  const [participants, setParticipants] = useState<Set<string>>(() => new Set(allMembers.map((m) => m.id)));
  const [splitMode, setSplitMode] = useState<"equal" | "shares">("equal");
  // Anteile je Mitglied als Zahl (`NumberField`) — leeres Feld (`null`) zählt als 1.
  const [shares, setShares] = useState<Record<string, number | null>>({});
  const [photo, setPhoto] = useState<{ dataUrl: string; mime: string } | null>(null);
  // 2950f: busy while the receipt is stored (no second expense from a second
  // tap); a receipt that cannot be read or stored says so.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const amountCents = Math.round((amount ?? 0) * 100);
  // 2950b: the same upper bound every member checks on receive (`MAX_COST_CENTS`).
  const canSave = Number.isSafeInteger(amountCents) && amountCents > 0 && amountCents <= MAX_COST_CENTS && participants.size >= 1;
  const toggleParticipant = (id: string) =>
    setParticipants((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    if (!canSave || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSaveFailed(false);
    try { await saveNow(); } catch { setSaveFailed(true); } finally { busyRef.current = false; setBusy(false); }
  };
  const saveNow = async () => {
    let receiptId: string | undefined;
    let receiptMime: string | undefined;
    if (photo) {
      receiptId = newAttachmentId();
      receiptMime = photo.mime;
      if (!(await putAttachment(receiptId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id }))) { setSaveFailed(true); return; }
    }
    // `allMembers` ist die ANZEIGE (mein Spitzname vorn). Die Ausgabe reist an
    // alle Mitglieder — ihre Namen kommen aus der Sende-Fassung (0.1.60).
    const sendName = (id: string): ShareableName =>
      id === identity.deviceId ? ownShareableNameAs(identity.deviceId) : resolveKnownShareableName(id) ?? NO_NAME;
    const chosen: CostParticipant[] = allMembers
      .filter((m) => participants.has(m.id))
      .map((m) => ({ deviceId: m.id, name: sendName(m.id), shares: splitMode === "shares" ? Math.min(MAX_COST_SHARES, Math.max(1, Math.round(shares[m.id] ?? 1) || 1)) : undefined }));
    const payer = allMembers.find((m) => m.id === payerId) ?? allMembers[0];
    const expense = createExpense(group.id, {
      note, amountCents, payerDeviceId: payer.id, payerName: sendName(payer.id),
      participants: chosen, splitMode, receiptId, receiptMime,
    }, { deviceId: identity.deviceId });
    // 2950b: NIRGENDS abgelegt (oder außerhalb der Grenzen) ⇒ nichts verschickt,
    // Blatt und Eingaben bleiben, die Absage steht unter dem Knopf.
    if (!expense) { setSaveFailed(true); return; }
    announceCostItem("expense", expense, memberDeviceIds);
    if (receiptId && photo) announceAttachment(receiptId, { dataUrl: photo.dataUrl, mime: photo.mime, groupId: group.id }, memberDeviceIds);
    onClose();
  };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.costComposeTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.costComposeTitle")}</DialogTitle>
        <TextField
          value={note}
          onChange={setNote}
          maxLength={80}
          placeholder={t("kreis.costNotePlaceholder")}
          ariaLabel={t("kreis.costNotePlaceholder")}
        />
        <div>
          <label htmlFor="exp-amount" className="block mb-1.5 text-sm font-medium text-fg">{t("kreis.costAmountLabel")}</label>
          <NumberField
            id="exp-amount"
            ariaLabel={t("kreis.costAmountLabel")}
            value={amount}
            onChange={setAmount}
            min={0}
            max={MAX_COST_CENTS / 100}
            // 3393b: the field itself stops at the bound (11.48 P15).
            clampToMax
            decimal
            placeholder={amountExample(0.00)}
          />
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.costPayerLabel")}</p>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("kreis.costPayerLabel")}>
            {allMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={payerId === m.id}
                onClick={() => setPayerId(m.id)}
                className={`min-h-[44px] px-3 rounded-xl border text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${payerId === m.id ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-muted hover:bg-surface"}`}
              >
                {m.id === identity.deviceId ? t("kreis.costPayerMe") : m.name}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.costParticipantsLabel")}</p>
          <ul className="space-y-1">
            {allMembers.map((m) => (
              <li key={m.id} className="flex items-center gap-2">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={participants.has(m.id)}
                  onClick={() => toggleParticipant(m.id)}
                  className={`flex-1 flex items-center gap-2 min-h-[44px] px-2.5 rounded-lg border text-start text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${participants.has(m.id) ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-muted hover:bg-surface"}`}
                >
                  {participants.has(m.id) && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                  <span className="truncate">{m.id === identity.deviceId ? t("kreis.costPayerMe") : m.name}</span>
                </button>
                {splitMode === "shares" && participants.has(m.id) && (
                  <NumberField
                    // Leeres Feld bleibt leer und zählt beim Speichern als 1 —
                    // darum `null` statt einer 1, die sich beim Leeren sofort
                    // wieder hinschreibt und das Tippen stört. Die 1 steht als
                    // Platzhalter da.
                    value={shares[m.id] ?? null}
                    onChange={(next) => setShares((p) => ({ ...p, [m.id]: next }))}
                    ariaLabel={t("kreis.costSharesAria", { name: m.id === identity.deviceId ? t("kreis.costPayerMe") : m.name })}
                    placeholder="1"
                    min={1}
                    max={MAX_COST_SHARES}
                    className="w-20 shrink-0"
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-1">
          <p className="text-xs font-semibold text-fg-muted">{t("kreis.costSplitLabel")}</p>
          <ChoicePills
            options={[{ value: "equal", label: t("kreis.costSplitEqual") }, { value: "shares", label: t("kreis.costSplitShares") }]}
            value={splitMode}
            onChange={(v) => setSplitMode(v as "equal" | "shares")}
            ariaLabel={t("kreis.costSplitLabel")}
          />
        </div>
        {photo ? (
          <div className="flex items-center gap-2">
            <img src={photo.dataUrl} alt={t("kreis.costReceiptAlt")} className="h-16 w-16 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => setPhoto(null)}
              className="min-h-[44px] px-2 text-xs font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.costReceiptRemove")}
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent">
            <ImageIcon size={14} aria-hidden="true" /> {t("kreis.costReceiptAdd")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label={t("kreis.costReceiptAdd")}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                setPhotoFailed(false);
                try {
                  const dataUrl = await compressPhotoToDataUrl(file);
                  setPhoto({ dataUrl, mime: "image/jpeg" });
                } catch { setPhotoFailed(true); }
              }}
            />
          </label>
        )}
        <InlineError id="cost-photo-error">{photoFailed ? t("kreis.momentPhotoFailed") : null}</InlineError>
        <InlineError id="cost-save-error">{saveFailed ? t("kreis.composeSaveFailed") : null}</InlineError>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button onClick={() => void save()} disabled={!canSave || busy} className="flex-1">{t("kreis.costCreate")}</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Why no area stands in the group window (6582ck): all hidden by me, none on in
 * a group I am no longer in, none on as a member (the founder decides), none on
 * as the founder (who can switch). Until it is known whether I am the founder,
 * no sentence stands, so none is swapped a moment later.
 */
function GroupWindowEmptyText({ groupId, deviceId, ended }: { groupId: string; deviceId: string; ended: boolean }) {
  const { t } = useTranslation();
  const [founder, setFounder] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void groupOwnership(groupId, deviceId).then((v) => { if (alive) setFounder(v.mine === true); });
    return () => { alive = false; };
  }, [groupId, deviceId]);
  // Nothing is visible here, so an area that is on is one I have hidden.
  const text = enabledGroupAreas(groupId).length > 0 ? t("kreis.groupWindowAllHidden")
    : ended ? t("kreis.groupWindowEmptyEnded")
    : founder === null ? null
    : founder ? t("kreis.groupWindowEmpty") : t("kreis.groupWindowEmptyMember");
  return <p className="text-sm text-fg-muted min-h-5">{text}</p>;
}

/**
 * Verwalten-Blatt einer Gruppe (aus „Gruppe verwalten"): je Bereich
 * ein-/ausschalten (geteilt), die Reihenfolge per Ziehen & Ablegen ändern
 * (persönlich) + einen von MIR ausgeblendeten Bereich wieder einblenden
 * (persönlich) — und ganz unten, deutlich abgesetzt, „Gruppe entfernen"
 * (11.26). Nur die schon gebauten Bereiche erscheinen hier; die neuen
 * (Kosten/…) reihen sich ein, sobald sie gebaut sind.
 *
 * Sortiert wird an derselben Stelle wie geschaltet — es ist dieselbe Liste,
 * nur mit einem Griff davor. Die Reihenfolge gilt sofort für die Bereiche der
 * Gruppen-Karte (`visibleGroupAreas`) und nur für mich.
 */
function GroupAreaManagerSheet({ group, identity: pageIdentity, memberDeviceIds, onClose, onOpenMembers, onRemoveGroup, onMetaUpdated, membershipEnded }: {
  group: PersistedChat;
  identity: UserIdentity;
  /** Alle Mitglieder-Geräte (für den geteilten Fanout; eigenes Gerät wird übersprungen). */
  memberDeviceIds: string[];
  onClose: () => void;
  /** „Mitglieder" — führt ins Gruppen-Profil. Das Blatt schließt der Aufrufer. */
  onOpenMembers: () => void;
  /** „Gruppe entfernen" — bestätigt. Das Blatt schließt der Aufrufer. */
  onRemoveGroup: () => void;
  /** 2950s: name or picture changed here (owner) — on to the members. */
  onMetaUpdated?: (meta: GroupMeta) => void;
  /**
   * 0.1.78: I am no longer a member. The SHARED switches go (they would go
   * out to the others); hiding and sorting for myself stay, and so does
   * removing the group — without the sentence about the others being told.
   */
  membershipEnded?: boolean;
}) {
  // 3301 (H5c): inside a group I am the identity it knows (a profile's group: the profile).
  const identity = kreisIdentity(group.id) ?? pageIdentity; // null only where `contribute` is off (renderGroupWindow)
  const { t } = useTranslation();
  const [rev, setRev] = useState(0);
  const [removeConfirm, setRemoveConfirm] = useState(false);
  void rev;
  // 2950s: the same owner question as the group profile (11.41) — until it is
  // answered, the narrower state holds (no controls).
  const [iAmOwner, setIAmOwner] = useState(false);
  useEffect(() => {
    let alive = true;
    void groupOwnership(group.id, identity.deviceId).then((v) => { if (alive) setIAmOwner(v.mine === true); });
    return () => { alive = false; };
  }, [group.id, identity.deviceId]);
  // 2950f: people, not device rows — the same count as the group profile.
  const memberCount = countPersons(
    loadGroupMembers(group.id).map((m) => m.deviceId),
    new Set([identity.deviceId, ...(kreisIdentityId(group.id) ? [] : getAccountRoster().map((d) => d.deviceId))]),
    buildPersonIndex({ provenOnly: false, claimsOk: "Verwalten-Blatt: reine Anzeige der Mitglieder-Zahl — eine falsche Faltung ist ärgerlich, nicht gefährlich" }),
  );
  const enabled = new Set(enabledGroupAreas(group.id));
  const hidden = new Set(hiddenGroupAreas(group.id));
  const areaText: Record<GroupAreaKey, { label: string; desc: string }> = {
    events: { label: t("kreis.areaEvents"), desc: t("kreis.areaEventsDesc") },
    tasks: { label: t("kreis.areaTasks"), desc: t("kreis.areaTasksDesc") },
    lists: { label: t("kreis.areaLists"), desc: t("kreis.areaListsDesc") },
    moments: { label: t("kreis.areaMoments"), desc: t("kreis.areaMomentsDesc") },
    pinboard: { label: t("kreis.areaPinboard"), desc: t("kreis.areaPinboardDesc") },
    costs: { label: t("kreis.areaCosts"), desc: t("kreis.areaCostsDesc") },
    budget: { label: t("kreis.areaBudget"), desc: t("kreis.areaBudgetDesc") },
    polls: { label: t("kreis.areaPolls"), desc: t("kreis.areaPollsDesc") },
    bring: { label: t("kreis.areaBring"), desc: t("kreis.areaBringDesc") },
    food: { label: t("kreis.areaFood"), desc: t("kreis.areaFoodDesc") },
    timetable: { label: t("kreis.areaTimetable"), desc: t("kreis.areaTimetableDesc") },
  };
  // Gezeigt wird MEINE Reihenfolge (ohne eigenen Stand die kanonische).
  const order = groupAreaOrder(group.id);
  const areas = order.map((key) => ({ key, ...areaText[key] }));
  // Maus/Stift greifen nach 6 px Weg, der Finger nach 200 ms Langdruck (bis
  // dahin scrollt ein Wisch im Blatt ganz normal) — dieselben Werte wie in der
  // Startbildschirm-Kachelliste. Tastatur-Bedienung steckt in `SortableList`.
  const dragActivation = { distance: 6 };
  const dragTouchActivation = { delay: 200, tolerance: 5 };
  const reorder = (from: number, to: number) => {
    setGroupAreaOrder(group.id, moveItem(order, from, to));
    setRev((n) => n + 1);
  };
  const toggle = (area: GroupAreaKey, on: boolean) => {
    const config = setGroupAreaEnabled(group.id, area, on, identity.deviceId);
    // Einschalten hebt ein persönliches Ausblenden auf — „an" heißt sichtbar.
    if (on) setGroupAreaHidden(group.id, area, false);
    // Geteilte Eigenschaft → an die Mitglieder fächern (kein Server).
    announceGroupAreaConfig(config, memberDeviceIds);
    setRev((n) => n + 1);
  };
  const unhide = (area: GroupAreaKey) => { setGroupAreaHidden(group.id, area, false); setRev((n) => n + 1); };
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.areaManageTitle") as string}>
      <div className="p-4 space-y-3">
        {/* Schließen liegt im Kopf (0.1.8) — die Schalter greifen sofort, es gibt
            keine Fuß-Aktion und darum auch keinen Fuß-Knopf. */}
        <div className="flex items-start gap-2">
          <DialogTitle className="flex-1 text-base font-bold text-fg">{t("kreis.areaManageTitle")}</DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="shrink-0 min-h-[44px] min-w-[44px] -me-2 -mt-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {/* 2950s: the group's picture and name first — this sheet is the
            group's settings, so they are changed here, not only in the profile. */}
        <GroupIdentityEditor groupId={group.id} canEdit={iAmOwner && !membershipEnded} size="md" onMetaUpdated={onMetaUpdated} />
        {/* Mitglieder — GANZ OBEN, weil hier gesucht wird, was hier bisher nicht
            stand (1597). Das Blatt heißt „Gruppe verwalten"; wer es öffnet, will
            zuerst wissen, wer drin ist. Die Verwaltung selbst bleibt im
            Gruppen-Profil (4.15): ein zweiter Bau derselben Liste liefe
            unweigerlich auseinander — hier steht der WEG dorthin, beschriftet
            statt hinter einem unbeschrifteten Tipp auf den Chat-Kopf. */}
        <ActionRow
          icon={<UsersRound size={18} aria-hidden="true" />}
          title={t("kreis.membersRow")}
          subtitle={t("kreis.membersRowCount", { count: memberCount })}
          actionLabel={t("kreis.membersRowOpen")}
          actionAriaLabel={t("kreis.membersRowAria", { name: group.name })}
          onAction={onOpenMembers}
        />
        {/* Speaks of switches — a removed member has none (0.1.78). 3329at (Aras:
            „Das sollte nur der Gründer machen können, nicht egal wer"): only the
            owner switches the shared areas; a member sees which ones the group
            has and keeps hiding and sorting for himself. */}
        {!membershipEnded && <p className="text-xs text-fg-muted">{t(iAmOwner ? "kreis.areaManageHint" : "kreis.areaManageHintMember")}</p>}
        <p className="text-xs text-fg-muted">{t("kreis.areaOrderHint")}</p>
        {/* Steht nur da, wenn es etwas zurückzusetzen gibt — sonst wäre es ein
            Knopf ohne Wirkung. Leichte Aktion → `ghost` (0.1.7). */}
        {!isDefaultGroupAreaOrder(group.id) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { resetGroupAreaOrder(group.id); setRev((n) => n + 1); }}
          >
            {t("kreis.areaOrderReset")}
          </Button>
        )}
        <SortableList
          items={areas.map((a) => a.key)}
          onReorder={reorder}
          activation={dragActivation}
          touchActivation={dragTouchActivation}
        >
          <div className="space-y-2">
            {areas.map((a) => (
              <GroupAreaRow
                key={a.key}
                area={a.key}
                label={a.label}
                desc={a.desc}
                enabled={enabled.has(a.key)}
                hidden={hidden.has(a.key)}
                onToggle={membershipEnded || !iAmOwner ? undefined : (on) => toggle(a.key, on)}
                onUnhide={() => unhide(a.key)}
              />
            ))}
          </div>
        </SortableList>

        {/* „Gruppe entfernen" — ganz unten und durch Linie + Abstand deutlich von
            den Schaltern getrennt: es ist keine weitere Einstellung, sondern die
            eine Aktion, die das Blatt beendet. Wortlaut sagt genau, was passiert
            (bei mir, auf allen meinen Geräten) — nicht mehr. */}
        <div className="pt-4 mt-2 border-t border-line space-y-2">
          <p className="text-xs text-fg-muted">{t("kreis.groupRemoveHint")}</p>
          <Button variant="soft" tone="danger" block onClick={() => setRemoveConfirm(true)}>
            <LogOut size={16} aria-hidden="true" />
            {t("kreis.groupRemove")}
          </Button>
        </div>
      </div>

      {/* Rückfrage — `layer="stacked"`, sonst läge sie unter dem Blatt.
          Zweistufig (0.1.8, 3276). */}
      <ConfirmDialog
        open={removeConfirm}
        onOpenChange={setRemoveConfirm}
        size="md"
        layer="stacked"
        title={t("kreis.groupRemoveTitle", { name: group.name })}
        description={<>
          {membershipEnded ? t("kreis.groupRemoveDescEnded") : t("kreis.groupRemoveDesc")}
          {/* 2754 (0.1.68, 11.26): the leaving has no place for its state
              afterwards — the sentence stands before the act instead. */}
          {!membershipEnded && <span className="block mt-2">{t("kreis.leaveStillSending")}</span>}
        </>}
        confirmLabel={t("kreis.groupRemove")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("kreis.groupGoneFinal", { name: group.name })}
        onConfirm={() => { setRemoveConfirm(false); onRemoveGroup(); }}
      />
    </AdaptiveSheet>
  );
}

/**
 * Eine Bereichs-Zeile im Verwalten-Blatt: Griff (ziehen) + Schalter-Zeile
 * (0.1.5) + der „wieder einblenden"-Knopf, wenn ich den Bereich für mich
 * ausgeblendet habe. Der Griff ist ein EIGENES Element — der Schalter daneben
 * bleibt so mit einem Tipp erreichbar, ohne dass ein Druck versehentlich zum
 * Zug wird. Tastatur-Bedienung liefert `useSortableItem` (0.1.44) mit.
 */
function GroupAreaRow({ area, label, desc, enabled, hidden, onToggle, onUnhide }: {
  area: GroupAreaKey;
  label: string;
  desc: string;
  enabled: boolean;
  hidden: boolean;
  /** Absent when the shared switch is gone (0.1.78) — the row keeps its name. */
  onToggle?: (on: boolean) => void;
  onUnhide: () => void;
}) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(area);
  return (
    <div
      ref={setNodeRef}
      style={{ transform, transition, zIndex: isDragging ? 50 : undefined, opacity: isDragging ? 0.95 : 1 }}
      className={`flex items-center gap-1 rounded-xl border border-line ps-1 pe-3 py-1 ${isDragging ? "bg-surface" : "bg-surface-2"}`}
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("dragSort.handle", { name: label })}
        className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <div className="flex-1 min-w-0">
        {onToggle ? (
          <SettingRow title={label} description={desc} checked={enabled} onChange={onToggle} />
        ) : (
          <div className="min-w-0">
            <div className="text-sm font-medium text-fg">{label}</div>
            <div className="text-xs text-fg-muted mt-0.5 leading-snug">{desc}</div>
          </div>
        )}
        {hidden && (
          /* Leichte Aktion → `ghost` (0.1.7), nicht Akzent-Schrift ohne Fläche. */
          <Button variant="ghost" size="sm" onClick={onUnhide} className="mb-2">
            {t("kreis.areaUnhide")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Verknüpftes Kind (echt): Name; Direkt-Chat (normaler 1:1-Chat) + Verwalten. */
function RealChildCard({ child, onManage, money, reward }: { child: CachedLinkedChild; onManage: () => void; money?: ReactNode; reward?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl bg-surface-2 border border-line overflow-hidden">
      <div className="flex items-center gap-3 px-3 py-3">
        <InitialBubble name={child.displayName} tone={toneForId(child.childId)} />
        <div className="flex-1 min-w-0">
          <span className="block text-sm font-bold text-fg truncate">{child.displayName}</span>
        </div>
        {/* Nur noch „Verwalten" — der eigene Direkt-Chat je Kind fiel weg (757e):
            Chat/Momente/gemeinsame Runde laufen jetzt über die Familien-Gruppe. */}
        <button
          type="button"
          onClick={onManage}
          aria-label={t("kreis.childManageAria", { name: child.displayName })}
          className="shrink-0 flex items-center gap-1.5 rounded-full border border-line px-3 py-2 min-h-[44px] text-xs font-medium text-fg hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Settings2 size={16} aria-hidden="true" /> {t("kreis.childManage")}
        </button>
      </div>
      {money}
      {reward}
    </div>
  );
}

/**
 * Familien-Belohnung (11.24) — die gemeinsame Punkte-Tabelle eines Kindes:
 * Punkte + Serie + jüngste bestätigte Aufgaben. Read-only, gleicher Stand beim
 * Verwalter wie beim Kind (der Ledger reist P2P). Erscheint erst, wenn der erste
 * Punkt gefallen ist. Der Verwalter prägt die Punkte selbst (beim Bestätigen) —
 * daher kein „beruht auf Angaben"-Hinweis nötig.
 */
function FamilyRewardBlock({ childId, childName }: { childId: string; childName: string }) {
  const { t, i18n } = useTranslation();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const refresh = () => setTick((n) => n + 1);
    window.addEventListener(FAMILY_REWARD_EVENT, refresh);
    return () => window.removeEventListener(FAMILY_REWARD_EVENT, refresh);
  }, []);
  const bal = useMemo(() => familyRewardBalance(childId, familyRewardToday()), [childId, tick]);
  if (bal.count === 0) return null;
  const dayLabel = (day: string): string => {
    const d = new Date(`${day}T12:00:00`);
    if (Number.isNaN(d.getTime())) return day;
    return d.toLocaleDateString(i18n.language, { day: "numeric", month: "short" });
  };
  return (
    <div className="border-t border-line px-3 py-3 space-y-2">
      <div className="flex items-center gap-2">
        <Award size={16} className="text-warning shrink-0" aria-hidden="true" />
        <span className="text-xs font-semibold text-fg">{t("kreis.rewardHeading")}</span>
        <span className="ms-auto text-sm font-bold text-warning">{t("reward.points", { count: bal.points })}</span>
      </div>
      {bal.streak > 0 && (
        <p className="text-xs text-warning">{t("reward.streak", { count: bal.streak })}</p>
      )}
      <ul className="space-y-1" aria-label={t("kreis.rewardTableAria", { name: childName })}>
        {bal.awards.slice(0, 5).map((a) => (
          <li key={a.id} className="flex items-center gap-2 text-xs">
            <span className="flex-1 min-w-0 truncate text-fg">{a.taskTitle || t("kreis.rewardTaskFallback")}</span>
            <span className="shrink-0 text-warning font-medium">+{a.points}</span>
            <span className="shrink-0 text-fg-muted tabular-nums">{dayLabel(a.day)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Verwalter-Zeile in der Kind-Sicht (Name über den kanonischen Resolver). */
function GuardianRow({ deviceId, onOpen }: { deviceId: string; onOpen?: () => void }) {
  const { t } = useTranslation();
  const name = resolveSenderDisplayName(deviceId);
  const inner = (
    <>
      <InitialBubble name={name} tone={toneForId(deviceId)} />
      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate text-left">{name}</span>
      {onOpen && <MessageCircle size={16} className="text-fg-muted shrink-0" aria-hidden="true" />}
    </>
  );
  if (!onOpen) return <div className="flex items-center gap-3 py-2 min-h-[44px]">{inner}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.childDirectChatAria", { name })}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] rounded-xl hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {inner}
    </button>
  );
}



/** Avatar einer echten Person: Profilbild, sonst Initialen-Blase mit festem Palette-Ton. */
interface AvatarPerson { id: string; name: string; avatar?: string }

function PersonAvatar({ entry, size = "md", ring = false }: { entry: AvatarPerson; size?: "sm" | "md"; ring?: boolean }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  const ringCls = ring ? " ring-2 ring-surface" : "";
  // 2950f: only a picture the device holds (data:image/, blob:) — never a host a stranger chose.
  const src = localImageSrc(entry.avatar);
  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        className={`${cls}${ringCls} rounded-full object-cover shrink-0`}
      />
    );
  }
  return (
    <span aria-hidden="true" className={`${cls}${ringCls} rounded-full flex items-center justify-center font-bold shrink-0 ${toneForId(entry.id)}`}>
      {entry.name.charAt(0).toUpperCase()}
    </span>
  );
}


/** Initialen-Blase für einen Namen (Avatar-Fallback). */
/**
 * Der Autor eines Moments oder Kommentars fürs ANZEIGEN. Der mitgereiste
 * `authorName` ist ein Schnappschuss des Absenders, kein Name: aufgelöst wird
 * beim Rendern (0.1.60) — sonst greift mein Spitzname nicht, ein später
 * gelernter Name nie, und ein Absender ohne Namen stünde dauerhaft mit SEINEM
 * „Unbekannt" in SEINER Sprache da statt bei seiner AL-ID.
 */
function momentAuthorLabel(authorDeviceId: string, snapshot: string): string {
  return authorDeviceId === loadIdentity()?.deviceId ? ownDisplayName() : resolvePeerLabel(authorDeviceId, snapshot);
}

function InitialBubble({ name, tone, size = "md" }: { name: string; tone: string; size?: "sm" | "md" }) {
  const cls = size === "sm" ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-sm";
  return (
    <span aria-hidden="true" className={`${cls} rounded-full flex items-center justify-center font-bold shrink-0 ${tone}`}>
      {name.charAt(0)}
    </span>
  );
}

/** Reiche Gruppen-Karte: zuklappbar; oben Chat/Anruf/Video, darunter die
 *  gemeinsamen Termine/Aufgaben/Listen (shared) und die Momente (moments). */
/**
 * Eine Zeile der Kreis-Liste (3110): Bild, Name, leise zweite Zeile, Pfeil
 * nach rechts. Sie klappt nichts auf — ein Tippen öffnet das eigene Fenster
 * (Gruppe, „Kinder"/„Deine Familie"). Dieselben Maße wie die geschlossene
 * Karte davor, damit „+ Gruppe"/„+ Kind" (0.1.49 `form="card"`) darunter
 * gleich hoch stehen.
 */
function KreisRowCard({ leading, title, subtitle, extra, mark, onOpen, current = false }: {
  leading: ReactNode;
  title: string;
  subtitle?: string;
  /** 5042: a further line under the subtitle (a group's running call). */
  extra?: ReactNode;
  /** 3454: a feature badge before the chevron („Neu"). */
  mark?: ReactNode;
  onOpen: () => void;
  /** 4873 (0.1.120): its window stands open in the column to the right. */
  current?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={current ? "true" : undefined}
      className={`w-full flex items-center gap-3 p-3 min-h-[60px] text-start rounded-2xl border hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${current ? "bg-surface-2 border-accent" : "bg-surface border-line"}`}
    >
      <span className="shrink-0">{leading}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-medium text-fg truncate">{title}</span>
        {subtitle && <span className="block text-xs text-fg-muted truncate">{subtitle}</span>}
        {extra}
      </span>
      {mark && <span className="shrink-0">{mark}</span>}
      <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
    </button>
  );
}

/** 3454: what is new, named — „Neu: Momente, Pinnwand". */
function newsSubtitle(t: ReturnType<typeof useTranslation>["t"], areas: readonly KreisNewsArea[]): string {
  return t("kreis.newsSubtitle", { areas: areas.map((a) => t(KREIS_NEWS_AREA_LABEL[a])).join(", ") });
}

function GroupCard({ chat, news, onOpen, current = false }: { chat: PersistedChat; news?: KreisNewsArea[]; onOpen: () => void; current?: boolean }) {
  const { t } = useTranslation();
  const unread = chat.unreadCount;
  // Forgejo #98: Die Zeile sagt den Stand doppelt — als Zähler-Schildchen an
  // der Ecke des Bildchens (auf einen Blick sichtbar) UND als Text darunter.
  // Farbe/Position allein trägt die Bedeutung nie (0.3), und der kleine graue
  // Untertitel allein ging im Bild unter.
  // 3454: unread messages first (the chat has its own way in); else what is new.
  const subtitle = unread > 0
    ? t("kreis.groupUnread", { count: unread })
    : news?.length ? newsSubtitle(t, news) : (chat.lastMessage || undefined);
  const avatarSrc = localImageSrc(chat.avatarUrl); // 2950f: no remote fetch from a wire value
  const avatar = avatarSrc
    ? <img loading="lazy" decoding="async" src={avatarSrc} alt="" aria-hidden="true" className="w-9 h-9 rounded-full object-cover shrink-0" />
    : <InitialBubble name={chat.name} tone={toneForId(chat.id)} />;
  return (
    <KreisRowCard
      title={chat.name}
      subtitle={subtitle}
      // 5042 (11.1): „Anruf läuft" while the group's call runs without me.
      extra={<GroupCallLiveLine groupId={chat.id} />}
      mark={news?.length ? <NewsBadge /> : undefined}
      onOpen={onOpen}
      current={current}
      leading={
        unread > 0 ? (
          <span className="relative inline-flex">
            {avatar}
            <Badge
              form="count"
              tone="danger"
              count={unread}
              ariaLabel={t("kreis.groupUnread", { count: unread })}
              className="absolute -top-1 -end-1 shadow-lg"
            />
          </span>
        ) : avatar
      }
    />
  );
}

/**
 * 4220r: who a group row is for, measured against the group's people:
 * everybody → „Alle“, nobody but me → „Ich selbst“, else the people named
 * (5003: shown as pictures only, their names in the accessible label).
 */
type AudienceTag =
  | { kind: "all" }
  | { kind: "self" }
  | { kind: "person"; persons: AvatarPerson[] };

/** 5003 (0.1.121): end of an appointment's daily window and whether it is all-day. */
function eventEnd(ev: CalendarEvent): { endTime: string; allDay: boolean } {
  const total = toMinutes(ev.startTime) + Math.max(0, durationMinutesOf(ev.duration, ev.customDurationMinutes));
  return { endTime: fromMinutes(total > 24 * 60 ? total - 24 * 60 : total), allDay: ev.duration === "allday" };
}

/**
 * 5003 (Aras 5003g): how many pictures fit to the right of a group appointment
 * row — 2 at a 320 px window, one more for every further 26 px (360 → 3, 390 → 4).
 */
function audiencePlaces(windowWidth: number): number {
  return 2 + Math.max(0, Math.floor((windowWidth - 320) / 26));
}

/** 5003: up to the places every picture; more people → one picture fewer and „+N“ last. */
function audienceFit<T>(people: readonly T[], places: number): { shown: T[]; more: number } {
  if (people.length <= places) return { shown: [...people], more: 0 };
  const shown = people.slice(0, Math.max(0, places - 1));
  return { shown, more: people.length - shown.length };
}

function useWindowWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === "undefined" ? 360 : window.innerWidth));
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

function AudienceChip({ tag }: { tag: AudienceTag }) {
  const { t } = useTranslation();
  const places = audiencePlaces(useWindowWidth());
  if (tag.kind === "all") return <Badge className="shrink-0">{t("kreis.assignedAll")}</Badge>;
  if (tag.kind === "self") return <Badge className="shrink-0">{t("kreis.assignSelf")}</Badge>;
  const { shown, more } = audienceFit(tag.persons, places);
  return (
    <span className="flex items-center gap-0.5 shrink-0" data-audience="">
      {shown.map((p) => <PersonAvatar key={p.id} entry={p} size="sm" />)}
      {more > 0 && (
        <span aria-hidden="true" className="w-6 h-6 text-[10px] rounded-full flex items-center justify-center font-bold shrink-0 bg-surface-2 text-fg-muted">
          +{more}
        </span>
      )}
      <span className="sr-only">{tag.persons.map((p) => p.name).join(", ")}</span>
    </span>
  );
}

/** 5003 (0.1.121): the date tile — month short, day, the year only when it is not this year. */
function EventDateTile({ date }: { date: string }) {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return <span aria-hidden="true" className="w-11 shrink-0" />;
  const otherYear = d.getFullYear() !== new Date().getFullYear();
  return (
    <span aria-hidden="true" data-date-tile="" className="w-11 shrink-0 rounded-lg bg-surface-2 flex flex-col items-center justify-center py-1 leading-tight">
      <span className="text-[10px] font-bold uppercase text-fg-muted">{formatWireDate(d, { month: "short" })}</span>
      <span className="text-lg font-bold text-fg leading-none">{formatWireDate(d, { day: "numeric" })}</span>
      {otherYear && <span className="text-[10px] font-semibold text-accent">{formatWireDate(d, { year: "numeric" })}</span>}
    </span>
  );
}

/**
 * A real circle appointment (5003, card 0.1.121): the date tile on the left;
 * the title line ends with the audience (pictures or „Alle“/„Ich selbst“, 6516);
 * below it „Wed · 15:00 – 16:00“.
 */
export function CircleEventRow({ item, tag, onOpen }: { item: CircleEventItem; tag: AudienceTag; onOpen?: () => void }) {
  const { t } = useTranslation();
  const descId = useId();
  const audienceId = useId();
  const day = `${item.date}T00:00:00`;
  const time = item.allDay ? t("day.allDay") : `${item.startTime} – ${item.endTime}`;
  const when = `${formatWireDate(day, { weekday: "short" })} · ${time}`;
  // The tile is aria-hidden: the full date (with year) is read out instead.
  const fullDate = formatWireDate(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const body = (
    <>
      <EventDateTile date={item.date} />
      <span className="flex-1 min-w-0">
        {/* 6516 (0.1.121): the audience ends the title line, so the time line
            below has the full width beside the date tile and is read whole. */}
        <span className="flex items-center gap-2">
          <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{item.title}</span>
          <span id={audienceId} className="flex shrink-0"><AudienceChip tag={tag} /></span>
        </span>
        <span className="block text-xs text-fg-muted truncate" aria-hidden="true">{when}</span>
        <span id={descId} className="sr-only">{`${fullDate} · ${time}`}</span>
      </span>
    </>
  );
  // 4699 (card 0.1.121): only its creator may open it („Termin bearbeiten");
  // for everybody else the row is no button — nothing opens.
  if (!onOpen) {
    return (
      <div data-task-card="" className="w-full flex items-center gap-3 py-2 min-h-[44px]">
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-task-card=""
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      // The label replaces everything inside the button for a screen reader:
      // what else the row says is named here (5988bj).
      aria-label={t("kreis.openEventAria", { title: item.title })}
      aria-describedby={`${descId} ${audienceId}`}
    >
      {body}
    </button>
  );
}

/** Echte Kreis-Liste: Name + zusammengeführter Eintrags-Zähler. */
export function CircleListRow({ list, onOpen }: { list: TaskList; onOpen: () => void }) {
  const { t } = useTranslation();
  const countId = useId();
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-3 py-2 min-h-[44px] text-start rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={t("kreis.openListAria", { name: list.title })}
      aria-describedby={countId}
    >
      <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-surface-2 text-fg-muted shrink-0" aria-hidden="true">
        <ShoppingCart size={16} />
      </span>
      <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{list.title}</span>
      <span id={countId} className="text-xs text-fg-muted shrink-0">{t("kreis.listItems", { count: list.items.length })}</span>
    </button>
  );
}

/**
 * Die anzeigbare Adresse des Moment-Mediums. Die Bytes liegen seit 1461 im
 * Medien-Speicher (`moment-media.ts`, `11 Circle Module.md` 11.37), nicht mehr am Eintrag — geladen wird
 * darum erst hier, und nur was gebraucht wird (**P10**). `url: null` mit
 * `settled: false` heißt: wird noch gelesen, die Stelle bleibt leer; mit
 * `settled: true`: liegt hier nicht. Nie eine kaputte Bildfläche.
 *
 * Bestands-Momente, die ihre Bytes noch am Eintrag tragen (der Umzug ist im
 * Hintergrund noch nicht bei ihnen gewesen), kommen ohne Umweg durch.
 */
function useMomentMedia(moment: Moment, wanted = true): {
  url: string | null;
  settled: boolean;
  /** The device could not look (0.1.69) — then `url: null` does NOT mean „not here". */
  failure: StorageReadFailure | null;
  /** Looks again; `rechecking` while that read runs. */
  recheck: () => void;
  rechecking: boolean;
} {
  const inline = wanted ? (moment.photo ?? moment.video ?? moment.audio ?? null) : null;
  const mediaId = wanted ? (moment.mediaId ?? null) : null;
  // `settled`: nachgesehen. Erst dann heißt `url: null` „liegt hier nicht" statt
  // „wird noch gelesen" (0.1.69).
  const [read, setRead] = useState<{ id: string; url: string | null; failure: StorageReadFailure | null } | null>(null);
  const [arrived, setArrived] = useState(0);
  const [rechecking, setRechecking] = useState(false);
  useEffect(() => {
    if (inline || !mediaId) return;
    let alive = true;
    void readMomentMediaUrl(mediaId).then((next) => {
      if (!alive) return;
      setRead({ id: mediaId, url: next.value, failure: next.failure });
      setRechecking(false);
    });
    return () => { alive = false; };
  }, [inline, mediaId, arrived]);
  // Fehlt das Medium, horcht die Stelle, ob es nachträglich hier abgelegt wird —
  // sonst stünde der Satz noch da, wenn die Bytes längst liegen (P16).
  const absent = !inline && !!mediaId && read?.id === mediaId && read.url === null && !read.failure;
  useEffect(() => {
    if (!absent || !mediaId) return;
    const on = (e: Event) => {
      if ((e as CustomEvent<{ id?: string }>).detail?.id === mediaId) setArrived((n) => n + 1);
    };
    window.addEventListener(MOMENT_MEDIA_STORED_EVENT, on);
    return () => window.removeEventListener(MOMENT_MEDIA_STORED_EVENT, on);
  }, [absent, mediaId]);
  const recheck = useCallback(() => {
    setRechecking(true);
    setArrived((n) => n + 1);
  }, []);
  const base = { recheck, rechecking };
  if (inline) return { url: inline, settled: true, failure: null, ...base };
  if (!mediaId) return { url: null, settled: true, failure: null, ...base };
  return read?.id === mediaId
    ? { url: read.url, settled: true, failure: read.failure, ...base }
    : { url: null, settled: false, failure: null, ...base };
}

/**
 * 1490bd: the small version of a moment's medium — its own record, so a tile
 * or a waiting video shows it without loading the whole medium (**P10**).
 */
function useMomentSmall(moment: Moment, wanted = true): string | null {
  const [small, setSmall] = useState<{ key: string; url: string | null } | null>(null);
  const key = `${moment.mediaId ?? ""}|${moment.mediaSmall ? 1 : 0}`;
  useEffect(() => {
    if (!wanted || !moment.mediaId) return;
    let alive = true;
    void readMomentSmallUrl(moment).then((url) => { if (alive) setSmall({ key, url }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the moment's medium
  }, [key, wanted]);
  return small?.key === key ? small.url : null;
}

/** 1490bd: the size a video tile names — the original's where it waits, else what lies here. */
/** 5195: lengths of moment audios already read, by medium — a tile reads one once. */
const momentAudioLengths = new Map<string, number>();

/**
 * 5195 (design 5194): the length of a moment's audio for its tile („0:42"), read
 * from the medium once the tile is near the view. An audio is read for its
 * length because that is what the tile shows — unlike a video, whose tile shows
 * its still frame (P10). `null` until known, and where it cannot be read.
 */
function useMomentAudioLength(moment: Moment, wanted: boolean): number | null {
  const key = moment.mediaId ?? moment.id;
  const known = momentAudioLengths.get(key) ?? null;
  const { url } = useMomentMedia(moment, wanted && known === null);
  const [length, setLength] = useState<number | null>(known);
  useEffect(() => {
    if (known !== null || !url || typeof Audio === "undefined") return;
    let alive = true;
    const el = new Audio();
    el.preload = "metadata";
    const done = (seconds: number) => {
      el.removeAttribute("src");
      if (!alive || !isUsableDuration(seconds)) return;
      momentAudioLengths.set(key, seconds);
      setLength(seconds);
    };
    el.onloadedmetadata = () => { void resolveMediaDuration(el).then(done); };
    el.onerror = () => done(0);
    el.src = url;
    return () => { alive = false; el.onloadedmetadata = null; el.onerror = null; el.removeAttribute("src"); };
  }, [key, known, url]);
  return known ?? length;
}

/** 5195: „0:42" — minutes and seconds of an audio's length. */
function formatAudioLength(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * 5195 (design 5194): what an audio tile carries instead of a picture — the
 * sound waves on the media surface, and its length bottom right (the size while
 * the length is not known, as a video tile carries it).
 */
function MomentAudioTileSign({ moment, near }: { moment: Moment; near: boolean }) {
  const length = useMomentAudioLength(moment, near);
  const bytes = momentVideoBytes(moment);
  return (
    <>
      <span aria-hidden="true" className={`relative w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-sm ${MEDIA_SURFACE}`}>
        {momentVideoWaits(moment) ? <Download size={18} /> : <AudioLines size={18} />}
      </span>
      {length !== null
        ? <MediaLabel className="absolute bottom-1 end-1 text-[10px] font-medium">{formatAudioLength(length)}</MediaLabel>
        : bytes && <MediaLabel className="absolute bottom-1 end-1 text-[10px] font-medium">{formatBytes(bytes)}</MediaLabel>}
    </>
  );
}

function momentVideoBytes(moment: Moment): number | null {
  const waiting = moment.mediaWaiting?.bytes;
  if (waiting && waiting > 0) return waiting;
  if (!moment.mediaSmall && moment.mediaBytes && moment.mediaBytes > 0) return moment.mediaBytes;
  return null;
}

/** 1490bd: how far this moment's medium has come in (chunks), while it comes. */
function useMomentProgress(momentId: string): { received: number; total: number; at: number } | null {
  const [progress, setProgress] = useState<{ received: number; total: number; at: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ momentId?: string; received?: number; total?: number }>).detail;
      if (d?.momentId === momentId && typeof d.received === "number" && typeof d.total === "number" && d.total > 0) {
        setProgress({ received: d.received, total: d.total, at: Date.now() });
      }
    };
    window.addEventListener(MOMENT_MEDIA_PROGRESS_EVENT, on);
    return () => window.removeEventListener(MOMENT_MEDIA_PROGRESS_EVENT, on);
  }, [momentId]);
  return progress;
}

/**
 * Foto/Video in der Vollansicht — lädt aus dem Medien-Speicher (1461). Liegt es
 * hier nicht, sagt dieselbe Fläche das (0.1.69); einen Weg zurück gibt es für
 * diesen Speicher nicht, also steht dort kein Knopf. Solange nachgesehen wird,
 * bleibt die Fläche leer. Could the device not look at all, the same surface
 * says that and why, with „Noch einmal nachsehen" where a new read can change
 * something (0.1.69, „Wenn das Gerät nicht nachsehen konnte").
 */
function MomentFullMedia({ moment }: { moment: Moment }) {
  const { t } = useTranslation();
  const { url, settled, failure, recheck, rechecking } = useMomentMedia(moment);
  const kind = momentMediaKind(moment);
  const poster = useMomentSmall(moment, kind === "video" && !moment.mediaSmall);
  const inCloud = useMomentInCloud(moment);
  if (!kind) return null;
  // 1490bq: the cleanup rule moved the original to the own cloud — the small version shows, „Original laden" fetches it.
  // An audio never moves to the cloud (it has no small version to stay here, 5195).
  if (inCloud && url && kind !== "audio") return <MomentCloudOriginal moment={moment} kind={kind} small={url} />;
  // 1490be/bd: a small version is a picture. For a video its still frame, blurred
  // in the video's own shape — it does not play; the box below fetches it.
  if (moment.mediaSmall && url) {
    if (kind === "video") {
      return (
        <div className="w-full rounded-2xl overflow-hidden bg-surface-2">
          <img src={url} alt={t("kreis.momentVideoStillAlt", { author: momentAuthorLabel(moment.authorDeviceId, moment.authorName) })} className="w-full h-auto max-h-[50vh] object-cover blur-md scale-110" />
        </div>
      );
    }
    return (
      <img src={url} alt={t("kreis.momentPhotoAlt", { author: momentAuthorLabel(moment.authorDeviceId, moment.authorName) })} className="w-full rounded-2xl object-contain max-h-[50vh] bg-surface-2" />
    );
  }
  if (!url) {
    return (
      <div className="w-full rounded-2xl bg-surface-2 aspect-video flex items-center justify-center px-4 py-3">
        {settled && (
          <StorageCheckNotice
            failure={failure}
            question={t(`common.notChecked.${kind}`)}
            notThere={t(`common.notOnDevice.${kind}`)}
            busy={rechecking}
            onRetry={recheck}
          />
        )}
      </div>
    );
  }
  if (kind === "audio") {
    // 5195 (design 5194): the player of a voice message, no picture.
    return (
      <div role="group" aria-label={t("kreis.momentAudioAria", { author: momentAuthorLabel(moment.authorDeviceId, moment.authorName) })} className="w-full rounded-2xl bg-surface-2 text-fg px-3 py-2">
        <VoicePlayer src={url} />
      </div>
    );
  }
  if (kind === "video") {
    // 1490bd: plays only on tap — the still frame stands until then.
    return (
      <video src={url} poster={poster ?? undefined} controls playsInline preload="metadata" aria-label={t("kreis.momentVideoAria", { author: momentAuthorLabel(moment.authorDeviceId, moment.authorName) })} className="w-full rounded-2xl max-h-[50vh] bg-surface-2" />
    );
  }
  return (
    <img src={url} alt={t("kreis.momentPhotoAlt", { author: momentAuthorLabel(moment.authorDeviceId, moment.authorName) })} className="w-full rounded-2xl object-contain max-h-[50vh] bg-surface-2" />
  );
}

/** 1490bq: did the cleanup rule move this moment's original to the own cloud? */
function useMomentInCloud(moment: Moment): boolean {
  const mediaId = moment.mediaSmall ? null : (moment.mediaId ?? null);
  const [read, setRead] = useState<{ id: string; inCloud: boolean } | null>(null);
  useEffect(() => {
    if (!mediaId) return;
    let alive = true;
    void isMomentOriginalInCloud(mediaId).then((inCloud) => { if (alive) setRead({ id: mediaId, inCloud }); });
    return () => { alive = false; };
  }, [mediaId]);
  return !!mediaId && read?.id === mediaId && read.inCloud;
}

/**
 * 1490bq: a moment whose original lies in the own cloud — the small version
 * here (for a video its still frame, blurred in its shape), the sentence where
 * the original is, and „Original laden". The original is fetched for display
 * only and not stored again; if the cloud cannot be reached, the line says so
 * and the small version stays.
 */
function MomentCloudOriginal({ moment, kind, small }: { moment: Moment; kind: "photo" | "video"; small: string }) {
  const { t } = useTranslation();
  const [original, setOriginal] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const author = momentAuthorLabel(moment.authorDeviceId, moment.authorName);
  const load = async () => {
    if (!moment.mediaId) return;
    setLoading(true);
    setError(null);
    const url = await fetchMomentOriginalFromCloud(moment.mediaId);
    setLoading(false);
    if (url) setOriginal(url); else setError(t("kreis.momentOriginalLoadFailed"));
  };
  if (original) {
    return kind === "video"
      ? <video src={original} poster={small} controls playsInline preload="metadata" aria-label={t("kreis.momentVideoAria", { author })} className="w-full rounded-2xl max-h-[50vh] bg-surface-2" />
      : <img src={original} alt={t("kreis.momentPhotoAlt", { author })} className="w-full rounded-2xl object-contain max-h-[50vh] bg-surface-2" />;
  }
  return (
    <div className="space-y-2">
      {kind === "video" ? (
        <div className="w-full rounded-2xl overflow-hidden bg-surface-2">
          <img src={small} alt={t("kreis.momentVideoStillAlt", { author })} className="w-full h-auto max-h-[50vh] object-cover blur-md scale-110" />
        </div>
      ) : (
        <img src={small} alt={t("kreis.momentPhotoAlt", { author })} className="w-full rounded-2xl object-contain max-h-[50vh] bg-surface-2" />
      )}
      <div className="w-full rounded-2xl bg-surface-2 px-3 py-3 space-y-1">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-fg">{t("kreis.momentOriginalInCloud")}</p>
          <Button variant="soft" size="sm" className="shrink-0" disabled={loading} onClick={() => void load()}>
            {t("kreis.momentOriginalLoad")}
          </Button>
        </div>
        <InlineError>{error}</InlineError>
      </div>
    </div>
  );
}

/**
 * 1490af: a medium announced but not taken in — above this device's value, or
 * a video on mobile data. The full view says what it is and how big, and
 * offers „laden" (the pattern of the house chat's „Datei laden", 6.85). On
 * mobile data it asks once more. After the yes the line says what happens
 * next, not „wird geladen": the bytes come when the device that has them is
 * reachable, and that can be later (P16). Under it a moving bar (3613) — a
 * line of small text alone was taken for „nothing happens".
 */
function MomentWaitingMedia({ moment, failText }: { moment: Moment; failText: string }) {
  const { t } = useTranslation();
  const [confirmCellular, setConfirmCellular] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = moment.mediaWaiting;
  const progress = useMomentProgress(moment.id);
  // 3892: since when this view waits for bytes — the tap, a retry, or opening
  // an already asked medium. No byte for the stall time (momentMediaNumbers) from the later
  // of this and the last chunk = the load did not come; the box says so.
  const [askedAt, setAskedAt] = useState(() => Date.now());
  const [, setTick] = useState(0);
  const askedNow = !!(waiting?.asked || waiting?.autoAsk);
  const lastSign = Math.max(askedAt, progress?.at ?? 0);
  const stallMs = momentMediaNumbers().stallMs;
  const stalled = askedNow && Date.now() - lastSign >= stallMs;
  useEffect(() => {
    if (!askedNow || stalled) return;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, lastSign + stallMs - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [askedNow, stalled, lastSign, stallMs]);
  if (!waiting) return null;
  // 5195: an audio waits like a video — the download sign, its own words.
  const video = waiting.kind === "video" || waiting.kind === "audio";
  const what = waiting.kind === "audio" ? "Audio" : waiting.kind === "video" ? "Video" : "Photo";
  const size = formatBytes(waiting.bytes);
  const ask = () => {
    if (!askMomentMedia(moment.id)) { setError(failText); return; }
    setError(null);
    setAskedAt(Date.now());
    window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_ASK_EVENT, { detail: { momentId: moment.id } }));
  };
  // 3892: the load stopped — what happened, and the way to ask again (0.1.56: the refusal under the action).
  const stalledRow = (
    <>
      <InlineError>{stalled ? t(progress ? "kreis.momentMediaTransferStalled" : "kreis.momentMediaStalled") : null}</InlineError>
      {stalled && <Button variant="soft" size="sm" onClick={ask}>{t("common.retry")}</Button>}
    </>
  );
  // 1490bd: the third state — the bytes are coming in; a bar, no spinner (0.1.41).
  if (progress && progress.received < progress.total) {
    const done = waiting.bytes > 0 ? formatBytes(Math.round((progress.received / progress.total) * waiting.bytes)) : null;
    const percent = Math.round((progress.received / progress.total) * 100);
    return (
      <div className="w-full rounded-2xl bg-surface-2 px-3 py-3 space-y-1">
        <ProgressBar
          value={percent}
          label={done ? t("kreis.momentMediaTransferring", { done, total: size }) : t("kreis.momentMediaTransferringPercent", { percent })}
          ariaLabel={t(`kreis.moment${what}TransferAria`)}
        />
        {stalledRow}
      </div>
    );
  }
  return (
    <div className="w-full rounded-2xl bg-surface-2 px-3 py-3 space-y-1">
      <div className="flex items-center gap-2">
        {video
          ? <Download size={18} className="shrink-0 text-fg-muted" aria-hidden="true" />
          : <ImageIcon size={18} className="shrink-0 text-fg-muted" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <p className="text-sm text-fg">
            {!video && waiting.cause === "small"
              ? t("kreis.momentSmallPhotoTitle")
              : waiting.bytes > 0
                ? t(`kreis.moment${what}Waiting`, { size })
                : t(`kreis.moment${what}WaitingNoSize`)}
          </p>
          <p className="text-[11px] text-fg-muted">
            {waiting.asked || waiting.autoAsk
              ? t("kreis.momentMediaAsked")
              : t(waiting.cause === "cellular" ? "kreis.momentMediaHeldCellular" : waiting.cause === "small" ? "kreis.momentMediaHeldSmall" : "kreis.momentMediaHeldSize")}
          </p>
        </div>
        {!waiting.asked && !waiting.autoAsk && (
          <Button variant="soft" size="sm" className="shrink-0" onClick={() => (isOnCellular() ? setConfirmCellular(true) : ask())}>
            {t(video ? `kreis.moment${what}Load` : waiting.cause === "small" ? "kreis.momentOriginalAsk" : "kreis.momentPhotoLoad")}
          </Button>
        )}
      </div>
      {/* 3613: from the tap on, a bar shows that the load is under way — moving, because
          until the first bytes come nobody knows how far it is (0.1.41, indeterminate). */}
      {askedNow && !stalled && (
        <ProgressBar
          form="indeterminate"
          className="pt-1"
          label={t("kreis.momentMediaAskedBar")}
          ariaLabel={t(`kreis.moment${what}TransferAria`)}
        />
      )}
      {stalledRow}
      <InlineError>{error}</InlineError>
      <ConfirmDialog
        open={confirmCellular}
        onOpenChange={setConfirmCellular}
        layer="stacked"
        title={t("kreis.momentMediaCellularTitle")}
        description={t("kreis.momentMediaCellularBody", { size })}
        confirmLabel={t("kreis.momentMediaCellularConfirm")}
        cancelLabel={t("common.cancel")}
        onConfirm={ask}
      />
    </div>
  );
}

/**
 * 3892: the video still has to be loaded here — its original waits at the
 * sender (only the still frame lies here, or nothing). The tile then carries
 * the download sign instead of play: play promised a video that is not here.
 */
function momentVideoWaits(moment: Moment): boolean {
  return !!moment.mediaWaiting && (!momentHasMedia(moment) || !!moment.mediaSmall);
}

/**
 * The tile of a moment whose medium waits (1490af): the sign of what it is and
 * its size, on the media label (0.1.27) — no picture, because none is here.
 */
function MomentTileWaiting({ moment, square }: { moment: Moment; square?: boolean }) {
  const waiting = moment.mediaWaiting;
  if (!waiting) return null;
  return (
    <span className={`relative ${square ? "w-full h-full" : "aspect-video"} bg-surface flex items-center justify-center`}>
      {waiting.kind === "video" || waiting.kind === "audio" ? (
        <span aria-hidden="true" className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-sm ${MEDIA_SURFACE}`}>
          <Download size={18} />
        </span>
      ) : (
        <ImagePlaceholder decorative className="w-full h-full" />
      )}
      <MediaLabel className="absolute bottom-1 end-1 text-[10px] font-medium">{formatBytes(waiting.bytes)}</MediaLabel>
    </span>
  );
}

/**
 * Die Vorschau-Fläche einer Moment-Kachel. Ein VIDEO wird dabei nie geladen —
 * die Kachel zeigt ohnehin nur das Play-Zeichen, und `mediaKind` steht am
 * Eintrag, damit genau dafür kein Byte angefasst werden muss (**P10**).
 */
function MomentTileMedia({ moment }: { moment: Moment }) {
  const kind = momentMediaKind(moment);
  // 4433d (0.1.117): the bytes are read only once the tile is near the view.
  const [nearRef, near] = useNearView<HTMLSpanElement>(kind !== null);
  if (!kind) return null;
  return (
    <span ref={nearRef} className="block">
      <MomentTileMediaInner moment={moment} kind={kind} near={near} />
    </span>
  );
}

function MomentTileMediaInner({ moment, kind, near }: { moment: Moment; kind: ReturnType<typeof momentMediaKind>; near: boolean }) {
  // `wanted: false` beim Video — der Haken läuft (Regeln der Haken), lädt aber
  // nichts. Für ein Play-Zeichen ein 3-MB-Video aus dem Speicher zu holen wäre
  // genau das, was **P10** verbietet. Not near yet (4433d) is „still read",
  // never „not here" — so `settled` waits for `near` too (0.1.69).
  const media = useMomentMedia(moment, near && kind === "photo");
  const url = media.url;
  const settled = near && media.settled;
  const videoStill = useMomentSmall(moment, near && kind === "video");
  const videoBytes = momentVideoBytes(moment);
  // 1490bd (0.1.27): a video tile carries its still frame blurred, the play sign and the size.
  // 3892: the download sign while the video still has to be loaded — play only once it is here.
  if (kind === "audio") {
    return (
      <span className="relative aspect-video bg-surface flex items-center justify-center overflow-hidden">
        <MomentAudioTileSign moment={moment} near={near} />
      </span>
    );
  }
  if (kind === "video") {
    return (
      <span className="relative aspect-video bg-surface flex items-center justify-center overflow-hidden">
        {videoStill && <img loading="lazy" decoding="async" src={videoStill} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover blur-sm scale-110" />}
        {videoBytes && <MediaLabel className="absolute bottom-1 end-1 text-[10px] font-medium">{formatBytes(videoBytes)}</MediaLabel>}
        {/* Aufschrift auf Medien (0.1.27): eigene Fläche statt Theme-Rolle —
            `text-fg` wäre im Hellmodus dunkel auf dunklem Schleier. */}
        <span aria-hidden="true" className={`relative w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-sm ${MEDIA_SURFACE}`}>
          {momentVideoWaits(moment) ? <Download size={18} /> : <Play size={18} className="ms-0.5" />}
        </span>
      </span>
    );
  }
  if (kind === "photo" && url) {
    return <img src={url} alt="" aria-hidden="true" decoding="async" className="w-full aspect-video object-cover" />;
  }
  if (kind === "photo" && settled) {
    // Nachgesehen, liegt hier nicht: der Platzhalter sagt, dass dort ein Bild
    // war — eine leere Fläche sagte „gleich kommt etwas". Kein Satz: der steht
    // einen Tipp weiter in der Vollansicht, wo er eine Folge hat (0.1.69).
    return <ImagePlaceholder decorative className="w-full aspect-video" />;
  }
  if (kind === "photo") {
    // Wird noch gelesen: eine ruhige Fläche in der Größe, die das Bild
    // einnehmen wird — kein Springen, keine Behauptung.
    return <span aria-hidden="true" className="block w-full aspect-video bg-surface" />;
  }
  return null;
}

/**
 * 1490bc (0.1.105): ab welcher Kachel-Größe das Fenster „Alle Momente" zeigt —
 * eine Ansicht dieses Geräts, kein Inhalt.
 */
const MOMENTS_TILE_SIZE_KEY = localKey("aregoland_moments_tile_size", {
  stays: "device",
  why: "Wie groß die Kacheln im Fenster „Alle Momente“ sind, ist eine Ansicht dieses Geräts.",
});
/** 1490bc: wie das Fenster „Alle Momente" ordnet — dieselbe Lage wie die Kachel-Größe. */
const MOMENTS_ORDER_KEY = localKey("aregoland_moments_order", {
  stays: "device",
  why: "Wonach das Fenster „Alle Momente“ ordnet, ist eine Ansicht dieses Geräts.",
});

type MomentsFilter = "all" | "albums" | "people" | "tags";
/** 1490bg: where the window opens — a filter and the album, person key or tag inside it. */
type MomentsOpenAt = { filter: MomentsFilter; key: string; nonce: number };
type MomentsOrder = "years" | "months" | "weeks";
type MomentsLevel = null | { year: number } | { year: number; month: number } | { weekKey: string };

/** ISO-Woche (Montag bis Sonntag) — „42. KW 2026" nennt das Jahr der Woche, nicht des Tages. */
function isoWeekOf(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return { year, week };
}

interface MomentPeriod {
  key: string;
  label: string;
  moments: Moment[];
  open: () => void;
}

/** So viele Einträge kommen auf einmal; der Rest, wenn der Mensch dorthin scrollt (**P10**). */
const MOMENTS_PIECE = 24;

/**
 * Wächst, sobald sein Ende in Sicht kommt — die Monats- und Wochen-Listen und
 * das Raster laden so Stück für Stück (**P10**).
 */
function useGrowingCount(total: number, resetKey: string): [number, (el: HTMLElement | null) => void] {
  const [shown, setShown] = useState(MOMENTS_PIECE);
  useEffect(() => { setShown(MOMENTS_PIECE); }, [resetKey]);
  const [sentinel, setSentinel] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!sentinel || shown >= total) return;
    if (typeof IntersectionObserver === "undefined") { setShown(total); return; }
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setShown((n) => Math.min(total, n + MOMENTS_PIECE));
    }, { rootMargin: "600px 0px" });
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [sentinel, shown, total]);
  return [Math.min(shown, total), setSentinel];
}

/**
 * Das Fenster „Alle Momente" einer Gruppe (1490bc, 0.1.105): alle ihre Momente,
 * die warmen und die im kalten Bestand, nach Jahren, Monaten oder Wochen.
 * Nichts davon geht an einen Server — der kalte Bestand liegt auf diesem Gerät
 * (und in der eigenen Wolke, 11.39).
 */
function MomentsWindow({ warm, archived, archiveFailed, onOpenMoment, openAt }: {
  warm: Moment[];
  /** `null` = wird noch gelesen. */
  archived: Moment[] | null;
  archiveFailed: boolean;
  onOpenMoment: (m: Moment, archived: boolean) => void;
  /** 1490bg: open at an album, a person or a tag (the full view's „Nur bei dir"). */
  openAt?: MomentsOpenAt | null;
}) {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<MomentsFilter>(openAt?.filter ?? "all");
  // 1490bg: the album, person or tag opened inside a filter.
  const [filterKey, setFilterKey] = useState<string | null>(openAt?.key ?? null);
  useEffect(() => {
    if (!openAt) return;
    setFilter(openAt.filter);
    setFilterKey(openAt.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new jump comes with a new nonce
  }, [openAt?.nonce]);
  const labelsTick = useMomentLabelsTick();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the tick is the change signal of the labels
  const labels = useMemo(() => loadMomentLabelsState(), [labelsTick]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  // 1490bg: „Auswählen" — `null` when not choosing; insertion order keeps the last tapped one last.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [labelSheet, setLabelSheet] = useState<"album" | "tag" | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const toggleSelected = (id: string) => setSelected((cur) => {
    const next = new Set(cur ?? []);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const go = (f: MomentsFilter, key: string | null) => { setFilter(f); setFilterKey(key); setLevel(null); setSearchOpen(false); setQuery(""); };
  const [size, setSizeState] = useState<"large" | "small">(() => (readLocal(MOMENTS_TILE_SIZE_KEY) === "small" ? "small" : "large"));
  const setSize = (v: "large" | "small") => { setSizeState(v); writeLocal(MOMENTS_TILE_SIZE_KEY, v); };
  const [order, setOrderState] = useState<MomentsOrder>(() => {
    const raw = readLocal(MOMENTS_ORDER_KEY);
    return raw === "months" || raw === "weeks" ? raw : "years";
  });
  const setOrder = (v: MomentsOrder) => { setOrderState(v); writeLocal(MOMENTS_ORDER_KEY, v); setLevel(null); };
  const [level, setLevel] = useState<MomentsLevel>(null);

  // Warm gewinnt: liegt ein Moment (wieder) im Feed, gilt der Feed.
  const all = useMemo(() => {
    const warmIds = new Set(warm.map((m) => m.id));
    const merged = [...warm, ...(archived ?? []).filter((m) => !warmIds.has(m.id))];
    return merged
      .map((m) => ({ m, at: Date.parse(m.createdAt) }))
      .filter((x) => Number.isFinite(x.at))
      .sort((a, b) => b.at - a.at);
  }, [warm, archived]);
  const allMoments = useMemo(() => all.map((x) => x.m), [all]);
  const archivedIds = useMemo(() => new Set((archived ?? []).map((m) => m.id)), [archived]);
  const warmIds = useMemo(() => new Set(warm.map((m) => m.id)), [warm]);
  const openOne = (m: Moment) => onOpenMoment(m, !warmIds.has(m.id) && archivedIds.has(m.id));
  // In „Auswählen" a tap chooses instead of opening.
  const tapTile = (m: Moment) => (selected ? toggleSelected(m.id) : openOne(m));
  const wholeDay = () => {
    const last = selected ? [...selected].pop() : undefined;
    const ref = last ? all.find((x) => x.m.id === last) : undefined;
    if (!ref) return;
    const day = new Date(ref.at).toDateString();
    setSelected((cur) => {
      const next = new Set(cur ?? []);
      for (const x of all) if (new Date(x.at).toDateString() === day) next.add(x.m.id);
      return next;
    });
  };

  const monthName = useMemo(() => new Intl.DateTimeFormat(i18n.language, { month: "long" }), [i18n.language]);
  const monthYear = useMemo(() => new Intl.DateTimeFormat(i18n.language, { month: "long", year: "numeric" }), [i18n.language]);

  const years = useMemo(() => {
    const map = new Map<number, Moment[]>();
    for (const { m, at } of all) {
      const y = new Date(at).getFullYear();
      (map.get(y) ?? map.set(y, []).get(y)!).push(m);
    }
    return [...map.entries()];
  }, [all]);
  const monthsOf = useCallback((year: number | null) => {
    const map = new Map<string, { year: number; month: number; moments: Moment[] }>();
    for (const { m, at } of all) {
      const d = new Date(at);
      if (year !== null && d.getFullYear() !== year) continue;
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      let e = map.get(key);
      if (!e) { e = { year: d.getFullYear(), month: d.getMonth(), moments: [] }; map.set(key, e); }
      e.moments.push(m);
    }
    return [...map.values()];
  }, [all]);
  const weeks = useMemo(() => {
    const map = new Map<string, { year: number; week: number; moments: Moment[] }>();
    for (const { m, at } of all) {
      const w = isoWeekOf(new Date(at));
      const key = `${w.year}-${w.week}`;
      let e = map.get(key);
      if (!e) { e = { ...w, moments: [] }; map.set(key, e); }
      e.moments.push(m);
    }
    return map;
  }, [all]);

  const count = (n: number) => t("kreis.momentsCount", { count: n });
  const weekLabel = (year: number, week: number) => t("kreis.momentsWeekLabel", { week, year });
  const monthLabel = (year: number, month: number) => monthYear.format(new Date(year, month, 1));

  // Was gerade zu sehen ist: Zeitraum-Kacheln oder das Raster eines Zeitraums.
  let periods: MomentPeriod[] | null = null;
  let grid: Moment[] | null = null;
  let crumbs: { label: string; go: () => void }[] = [];
  let periodCols = 3;
  if (level && "weekKey" in level) {
    const w = weeks.get(level.weekKey);
    grid = w?.moments ?? [];
    crumbs = [{ label: t("kreis.momentsAllWeeks"), go: () => setLevel(null) }, { label: w ? weekLabel(w.year, w.week) : "", go: () => {} }];
  } else if (level && "month" in level) {
    grid = monthsOf(level.year).find((e) => e.month === level.month)?.moments ?? [];
    const here = order === "months" ? monthLabel(level.year, level.month) : monthName.format(new Date(level.year, level.month, 1));
    crumbs = order === "months"
      ? [{ label: t("kreis.momentsAllMonths"), go: () => setLevel(null) }, { label: here, go: () => {} }]
      : [{ label: t("kreis.momentsAllYears"), go: () => setLevel(null) }, { label: String(level.year), go: () => setLevel({ year: level.year }) }, { label: here, go: () => {} }];
  } else if (level && "year" in level) {
    periods = monthsOf(level.year).map((e) => ({
      key: `${e.year}-${e.month}`, label: monthName.format(new Date(e.year, e.month, 1)), moments: e.moments,
      open: () => setLevel({ year: e.year, month: e.month }),
    }));
    crumbs = [{ label: t("kreis.momentsAllYears"), go: () => setLevel(null) }, { label: String(level.year), go: () => {} }];
  } else if (order === "years") {
    periods = years.map(([y, ms]) => ({ key: String(y), label: String(y), moments: ms, open: () => setLevel({ year: y }) }));
    periodCols = 2;
  } else if (order === "months") {
    periods = monthsOf(null).map((e) => ({
      key: `${e.year}-${e.month}`, label: monthLabel(e.year, e.month), moments: e.moments,
      open: () => setLevel({ year: e.year, month: e.month }),
    }));
  } else {
    periods = [...weeks.entries()].map(([key, e]) => ({ key, label: weekLabel(e.year, e.week), moments: e.moments, open: () => setLevel({ weekKey: key }) }));
  }

  // 4433ae (0.1.116): the archive is read from this device; while nothing stands
  // yet and it still reads, grey tiles in the period grid's form, after 10 s the notice.
  const readPhase = useReadPhase(archived === null && all.length === 0);
  const topPeriods = !level ? periods?.length ?? null : null;
  useEffect(() => {
    if (archived !== null && topPeriods !== null) rememberRows("moments-window", topPeriods);
  }, [archived, topPeriods]);
  const placeholderTiles = (() => {
    const cols = periodCols;
    const side = (typeof window === "undefined" ? 360 : window.innerWidth) / cols;
    const fitting = Math.ceil((typeof window === "undefined" ? 640 : window.innerHeight) / Math.max(1, side)) * cols;
    return placeholderCount(rememberedRows("moments-window"), fitting);
  })();

  // 1490bg: the label views — albums, people, tags, each with its moments in this group.
  const momentsWith = (ids: Set<string>) => allMoments.filter((m) => ids.has(m.id));
  let labelGrid: Moment[] | null = null;
  let labelCrumb: { root: string; here: string; line?: string } | null = null;
  const albums = filter === "albums" ? labels.albums
    .map((a) => ({ album: a, moments: momentsWith(idsWithTag(a.name, labels)) }))
    .filter((x) => x.moments.length > 0) : [];
  const people = filter === "people" ? markedPeople(labels)
    .map((p) => ({ person: p, moments: momentsWith(idsWithPerson(personKey(p), labels)) }))
    .filter((x) => x.moments.length > 0) : [];
  const tags = filter === "tags" ? usedTags(labels)
    .map((tag) => ({ tag, moments: momentsWith(idsWithTag(tag, labels)) }))
    .filter((x) => x.moments.length > 0) : [];
  if (filter === "albums" && filterKey) {
    const a = albums.find((x) => x.album.name === filterKey);
    labelGrid = a?.moments ?? [];
    labelCrumb = { root: t("kreis.momentsFilterAlbums"), here: filterKey, line: a ? `${monthYear.format(new Date(a.moments[0].createdAt))} · ${count(a.moments.length)}` : undefined };
  } else if (filter === "people" && filterKey) {
    const p = people.find((x) => personKey(x.person) === filterKey);
    const name = p ? personLabel(p.person) : "";
    labelGrid = p?.moments ?? [];
    labelCrumb = { root: t("kreis.momentsFilterPeople"), here: name, line: t("kreis.peopleViewLine", { name }) };
  } else if (filter === "tags" && filterKey) {
    labelGrid = tags.find((x) => x.tag === filterKey)?.moments ?? [];
    labelCrumb = { root: t("kreis.momentsFilterTags"), here: filterKey };
  }
  const found = searchOpen ? searchMomentLabels(query, labels) : null;

  const listKey = `${filter}|${filterKey}|${order}|${JSON.stringify(level)}`;
  const [shownPeriods, periodSentinel] = useGrowingCount(periods?.length ?? 0, listKey);
  const [shownGrid, gridSentinel] = useGrowingCount(grid?.length ?? 0, listKey);
  const [shownLabelGrid, labelGridSentinel] = useGrowingCount(labelGrid?.length ?? 0, listKey);
  const filterEmpty = filter === "albums" ? t("kreis.momentsAlbumsEmpty") : filter === "people" ? t("kreis.momentsPeopleEmpty") : t("kreis.momentsTagsEmpty");
  const filterHint = filter === "albums" ? t("kreis.albumsHint") : filter === "people" ? t("kreis.peopleHint") : t("kreis.tagsHint");
  const gridClass = `grid gap-1 ${size === "large" ? "grid-cols-2" : "grid-cols-4"}`;
  const tile = (m: Moment) => (
    <MomentSquareTile key={m.id} moment={m} onOpen={() => tapTile(m)} selected={selected ? selected.has(m.id) : undefined} />
  );
  const selectedIds = selected ? [...selected] : [];

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className={`flex-none border-b border-line ${SCREEN_EDGE} py-2 space-y-2`}>
        {selected ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-fg" aria-live="polite">{t("kreis.selectedCount", { count: selected.size })}</span>
            <Button variant="secondary" size="sm" onClick={() => setSelected(null)}>{t("kreis.selectDone")}</Button>
          </div>
        ) : (
        <div className="flex items-center gap-2 overflow-x-auto">
          <ChoicePills<MomentsFilter>
            ariaLabel={t("kreis.momentsFilterAria")}
            value={filter}
            onChange={(v) => go(v, null)}
            options={[
              { value: "all", label: t("kreis.momentsFilterAll") },
              { value: "albums", label: t("kreis.momentsFilterAlbums") },
              { value: "people", label: t("kreis.momentsFilterPeople") },
              { value: "tags", label: t("kreis.momentsFilterTags") },
            ]}
          />
          {/* Nur der Platz für die Karte (Q213) — sie ist nicht entworfen, darum kein Knopf. */}
          <span className="shrink-0 inline-flex items-center min-h-[36px] px-3 rounded-full border border-dashed border-line-strong text-xs text-fg-muted whitespace-nowrap">
            {t("kreis.momentsMapLater")}
          </span>
          {/* 1490bq: das Zahnrad — Einstellungen › Kreis mit „Momente aufbewahren" offen (0.1.61). */}
          {/* 1490bg: Suchen und Auswählen, dann das Zahnrad (0.1.105). */}
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 ms-auto"
            aria-label={t("kreis.momentsSearchAria")}
            aria-expanded={searchOpen}
            onClick={() => { setSearchOpen((v) => !v); setQuery(""); }}
          >
            <Search size={18} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={t("kreis.momentsSelectAria")}
            onClick={() => { setSelected(new Set()); setSearchOpen(false); }}
          >
            <SquareCheck size={18} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={t("kreis.momentsKeepSettingsAria")}
            onClick={() => window.dispatchEvent(new Event(OPEN_MOMENT_KEEP_EVENT))}
          >
            <Settings2 size={18} aria-hidden="true" />
          </Button>
        </div>
        )}
        {searchOpen && !selected && (
          <div className="space-y-2">
            <TextField form="search" ariaLabel={t("kreis.momentsSearchAria")} value={query} onChange={setQuery} placeholder={t("kreis.momentsSearchPlaceholder")} autoFocus />
            {found && query.trim() && (
              found.albums.length + found.people.length + found.tags.length === 0 ? (
                <p className="text-xs text-fg-muted">{t("kreis.momentsSearchNothing")}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {found.albums.map((a) => (
                    <Button key={`a:${a.name}`} variant="secondary" size="sm" onClick={() => go("albums", a.name)}><BookImage size={14} aria-hidden="true" />{a.name}</Button>
                  ))}
                  {found.people.map((p) => (
                    <Button key={`p:${personKey(p)}`} variant="secondary" size="sm" onClick={() => go("people", personKey(p))}><UsersRound size={14} aria-hidden="true" />{personLabel(p)}</Button>
                  ))}
                  {found.tags.map((tag) => (
                    <Button key={`t:${tag}`} variant="secondary" size="sm" onClick={() => go("tags", tag)}><Tag size={14} aria-hidden="true" />{tag}</Button>
                  ))}
                </div>
              )
            )}
          </div>
        )}
        {filter === "all" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!level ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-fg-muted">{t("kreis.momentsOrderLabel")}</span>
                <ChoicePills<MomentsOrder>
                  ariaLabel={t("kreis.momentsOrderLabel")}
                  value={order}
                  onChange={setOrder}
                  options={[
                    { value: "years", label: t("kreis.momentsOrderYears") },
                    { value: "months", label: t("kreis.momentsOrderMonths") },
                    { value: "weeks", label: t("kreis.momentsOrderWeeks") },
                  ]}
                />
              </div>
            ) : <span />}
            <ChoicePills<"large" | "small">
              ariaLabel={t("kreis.momentsSizeAria")}
              value={size}
              onChange={setSize}
              options={[
                { value: "large", label: t("kreis.momentsSizeLarge") },
                { value: "small", label: t("kreis.momentsSizeSmall") },
              ]}
            />
          </div>
        )}
      </div>
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-6 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3">
          <LiveRegion tone="polite">
            {archiveFailed && <NoticeBox tone="warning">{t("kreis.momentsArchiveFailed")}</NoticeBox>}
          </LiveRegion>
          {filter === "all" && !level && !selected && <MomentKeepNoticeCard />}
          {filter === "all" && !level && !selected && <OnThisDayCard moments={allMoments} onOpenMoment={openOne} />}
          {filter !== "all" && labelCrumb ? (
            <>
              <Breadcrumb
                ariaLabel={t("kreis.momentsPathAria")}
                items={[{ id: "root", label: labelCrumb.root }, { id: "here", label: labelCrumb.here }]}
                onNavigate={(i) => { if (i === 0) setFilterKey(null); }}
              />
              {labelCrumb.line && <p className="text-xs text-fg-muted">{labelCrumb.line}</p>}
              <div className={gridClass}>{(labelGrid ?? []).slice(0, shownLabelGrid).map(tile)}</div>
              {labelGrid && shownLabelGrid < labelGrid.length && <div ref={labelGridSentinel} className="h-px" aria-hidden="true" />}
            </>
          ) : filter !== "all" ? (
            <>
              {filter === "albums" && albums.length > 0 && (
                <div className="grid grid-cols-2 gap-3">
                  {albums.map(({ album, moments }) => (
                    <MomentPeriodTile
                      key={album.name}
                      label={album.name}
                      countLabel={`${monthYear.format(new Date(moments[0].createdAt))} · ${count(moments.length)}`}
                      moments={moments}
                      onOpen={() => setFilterKey(album.name)}
                    />
                  ))}
                </div>
              )}
              {filter === "people" && people.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {people.map(({ person, moments }) => (
                    <button
                      key={personKey(person)}
                      type="button"
                      onClick={() => setFilterKey(personKey(person))}
                      className="flex flex-col items-center gap-1 rounded-xl p-2 text-xs text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
                    >
                      <InitialBubble name={personLabel(person)} tone={toneForId(person.deviceId ?? person.name)} />
                      <span className="truncate max-w-full">{personLabel(person)}</span>
                      <span className="text-[11px] text-fg-muted">{count(moments.length)}</span>
                    </button>
                  ))}
                </div>
              )}
              {filter === "tags" && tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map(({ tag, moments }) => (
                    <Button key={tag} variant="secondary" onClick={() => setFilterKey(tag)} aria-label={`${tag}, ${count(moments.length)}`}>
                      <Tag size={14} aria-hidden="true" />
                      {tag}
                    </Button>
                  ))}
                </div>
              )}
              {((filter === "albums" && !albums.length) || (filter === "people" && !people.length) || (filter === "tags" && !tags.length)) && (
                <p className="text-sm text-fg-muted">{filterEmpty}</p>
              )}
              <p className="flex items-center gap-1.5 text-xs text-fg-muted"><Lock size={12} aria-hidden="true" />{filterHint}</p>
            </>
          ) : all.length === 0 ? (
            archived === null
              // live-region-ok: the placeholder enters grey and silent; its late notice comes later inside its own standing root (ReadingPlaceholder, 5969).
              ? readPhase === "idle" ? null : <ReadingPlaceholder phase={readPhase} shape="tiles" count={placeholderTiles} gridClassName={`grid gap-3 ${periodCols === 2 ? "grid-cols-2" : "grid-cols-3"}`} />
              : <p className="text-sm text-fg-muted">{t("kreis.momentsEmpty")}</p>
          ) : (
            <>
              {crumbs.length > 0 && (
                <Breadcrumb
                  ariaLabel={t("kreis.momentsPathAria")}
                  items={crumbs.map((c, i) => ({ id: String(i), label: c.label }))}
                  onNavigate={(i) => crumbs[i]?.go()}
                />
              )}
              {periods && (
                <div className={`grid gap-3 ${periodCols === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                  {periods.slice(0, shownPeriods).map((p) => (
                    <MomentPeriodTile key={p.key} label={p.label} countLabel={count(p.moments.length)} moments={p.moments} onOpen={p.open} />
                  ))}
                </div>
              )}
              {periods && shownPeriods < periods.length && <div ref={periodSentinel} className="h-px" aria-hidden="true" />}
              {grid && (
                <div className={`grid gap-1 ${size === "large" ? "grid-cols-2" : "grid-cols-4"}`}>
                  {grid.slice(0, shownGrid).map(tile)}
                </div>
              )}
              {grid && shownGrid < grid.length && <div ref={gridSentinel} className="h-px" aria-hidden="true" />}
            </>
          )}
        </div>
      </div>
      {/* 1490bg: „Auswählen" — the bar for the chosen moments (0.1.105). */}
      {selected && (
        <div className={`flex-none border-t border-line bg-surface ${SCREEN_EDGE} py-2 space-y-2`}>
          <Button variant="secondary" size="sm" disabled={!selected.size} onClick={wholeDay}>{t("kreis.selectWholeDay")}</Button>
          <div className="flex gap-2">
            <Button variant="primary" block disabled={!selected.size} onClick={() => setLabelSheet("album")}>
              <BookImage size={16} aria-hidden="true" />
              {t("kreis.selectAsAlbum")}
            </Button>
            <Button variant="secondary" block disabled={!selected.size} onClick={() => setLabelSheet("tag")}>
              <Tag size={16} aria-hidden="true" />
              {t("kreis.ownBoxTag")}
            </Button>
          </div>
          <InlineError>{labelError}</InlineError>
        </div>
      )}
      <MomentTagSheet
        open={labelSheet !== null}
        album={labelSheet === "album"}
        title={labelSheet === "album" ? t("kreis.albumSheetTitle", { count: selectedIds.length }) : t("kreis.tagSheetTitle", { count: selectedIds.length })}
        hint={labelSheet === "album" ? t("kreis.albumSheetHint") : t("kreis.tagSheetHint")}
        onClose={() => setLabelSheet(null)}
        onSet={(word) => {
          if (labelSheet === "album") {
            const album = createMomentAlbum(word, selectedIds);
            if (!album) { setLabelError(t("kreis.settings.keepNotSaved")); return; }
            setLabelError(null); setLabelSheet(null); setSelected(null);
            go("albums", album.name);
          } else {
            if (!addMomentTag(selectedIds, word)) { setLabelError(t("kreis.settings.keepNotSaved")); return; }
            const tag = usedTags().find((x) => x.trim().toLocaleLowerCase() === word.trim().toLocaleLowerCase()) ?? word.trim();
            setLabelError(null); setLabelSheet(null); setSelected(null);
            go("tags", tag);
          }
        }}
      />
    </div>
  );
}

/**
 * 1490bq (0.1.105, Q210/Q217): the announced cleanup — a warning StatusCard on
 * top of „Alle Momente" with „Ansehen" (the sheet: the years, „Behalten" each,
 * „Diesmal nicht", „Jetzt schon") and „Diesmal nicht". Only with the own cloud
 * (`readMomentKeepNotice` gives `null` without one). Opening the window also
 * tends the rule: a round due today runs, the next is announced.
 */
function MomentKeepNoticeCard() {
  const { t } = useTranslation();
  const [notice, setNotice] = useState<MomentKeepNotice | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => { void readMomentKeepNotice().then((n) => { if (alive) setNotice(n); }); };
    void tendMomentKeep().then(read);
    window.addEventListener(MOMENT_KEEP_EVENT, read);
    return () => { alive = false; window.removeEventListener(MOMENT_KEEP_EVENT, read); };
  }, []);
  if (!notice) return null;
  const date = formatWireDate(`${notice.day}T12:00:00`, { day: "numeric", month: "long" });
  const total = notice.years.reduce((n, y) => n + y.count, 0);
  const newest = notice.years[0].year;
  const oldest = notice.years[notice.years.length - 1].year;
  const years = newest === oldest ? String(newest) : t("kreis.keepNoticeYears", { from: oldest, to: newest });
  const act = async (job: () => Promise<unknown>, close = true) => {
    setBusy(true);
    setError(null);
    try {
      await job();
      if (close) setSheetOpen(false);
    } catch {
      setError(t("kreis.keepFailed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <StatusCard
        tone="warning"
        icon={<Archive size={18} />}
        title={t("kreis.keepNoticeTitle", { date })}
        description={t("kreis.keepNoticeBody", { count: total, years })}
        action={(
          <div className="flex flex-col gap-1.5">
            <Button variant="soft" size="sm" onClick={() => setSheetOpen(true)}>{t("kreis.keepNoticeView")}</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => stopMomentKeepRound())}>{t("kreis.keepNoticeStop")}</Button>
          </div>
        )}
      />
      <InlineError>{sheetOpen ? null : error}</InlineError>
      <AdaptiveSheet open={sheetOpen} onClose={() => setSheetOpen(false)} size="md">
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">{t("kreis.keepSheetTitle", { date })}</DialogTitle>
          <NoticeBox tone="info">{t("kreis.keepSheetBody")}</NoticeBox>
          <div className="rounded-2xl border border-line divide-y divide-line">
            {notice.years.map((y) => (
              <div key={y.year} className="flex items-center gap-3 px-3 py-2.5">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-fg">{y.year}</p>
                  <p className="text-xs text-fg-muted">{t("kreis.keepSheetYearCount", { count: y.count })}</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  aria-label={t("kreis.keepSheetKeepAria", { year: y.year })}
                  onClick={() => void act(() => keepMomentKeepYear(y.year), false)}
                >
                  {t("kreis.keepSheetKeep")}
                </Button>
              </div>
            ))}
          </div>
          <InlineError>{error}</InlineError>
          <div className="flex gap-2">
            <Button variant="secondary" block disabled={busy} onClick={() => void act(() => stopMomentKeepRound())}>{t("kreis.keepNoticeStop")}</Button>
            <Button variant="primary" block disabled={busy} onClick={() => void act(() => runMomentKeepRound({ now: true }))}>{t("kreis.keepSheetNow")}</Button>
          </div>
        </div>
      </AdaptiveSheet>
    </>
  );
}

/** 1490bg: re-reads the labels whenever they change. */
function useMomentLabelsTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((n) => n + 1);
    window.addEventListener(MOMENT_LABELS_EVENT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(MOMENT_LABELS_EVENT, on); window.removeEventListener("storage", on); };
  }, []);
  return tick;
}

/** The name a marked person shows: a contact by the label the app gives it, a free name as written. */
function personLabel(p: MomentPerson): string {
  return p.deviceId ? momentAuthorLabel(p.deviceId, p.name) : p.name;
}

/**
 * 1490bg (0.1.105): the box „Nur bei dir" in the full view — Personen (by
 * hand: a contact or a free name), Stichwort, Album (leads to it), Datum. All of
 * it stays on this phone and in the own cloud's backup; nobody else sees it.
 * Place and „aus der Aufnahme" come with the share sheet's piece (1490bu).
 */
function MomentOwnBox({ moment, onOpenAlbum }: { moment: Moment; onOpenAlbum: (name: string) => void }) {
  const { t, i18n } = useTranslation();
  const tick = useMomentLabelsTick();
  const [sheet, setSheet] = useState<"people" | "tag" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the tick is the change signal of the labels
  const state = useMemo(() => loadMomentLabelsState(), [tick]);
  const people = momentLabels(moment.id, state).people ?? [];
  const tags = momentPlainTags(moment.id, state);
  const album = momentAlbum(moment.id, state);
  // 1490bu: the photo's own capture time and place, read before the metadata went — else the moment's day.
  const own = momentLabels(moment.id, state);
  const date = formatWireDate(own.takenAt ?? moment.createdAt, { day: "numeric", month: "long", year: "numeric" });
  const place = own.place ?? moment.place ?? null;
  const placeSent = !own.place && !!moment.place;
  // 1490bv: tags the author sent along — a suggestion while „Von anderen annehmen" is on; one's own only on a tap.
  const authorName = momentAuthorLabel(moment.authorDeviceId, moment.authorName);
  const ownTagsNow = momentLabels(moment.id, state).tags ?? [];
  const suggestions = loadTakeTags()
    ? (moment.tags ?? []).filter((tag) => !ownTagsNow.some((x) => x.toLocaleLowerCase() === tag.toLocaleLowerCase()))
    : [];
  const done = (ok: boolean) => { setError(ok ? null : t("kreis.settings.keepNotSaved")); return ok; };
  const row = (label: string, children: ReactNode) => (
    <div className="flex items-start gap-3">
      <span className="w-20 shrink-0 pt-1.5 text-xs text-fg-muted">{label}</span>
      <div className="min-w-0 flex-1 flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
  return (
    <div className="rounded-2xl border border-line bg-surface-2 p-3 space-y-2">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-fg-muted">
        <Lock size={12} aria-hidden="true" />
        {t("kreis.ownBoxTitle")}
      </p>
      {row(t("kreis.ownBoxPeople"), (
        <>
          {people.map((p) => (
            <Button key={personKey(p)} variant="soft" size="sm" aria-label={t("kreis.ownBoxRemoveAria", { name: personLabel(p) })} onClick={() => done(removeMomentPerson(moment.id, p))}>
              {personLabel(p)}
              <X size={14} aria-hidden="true" />
            </Button>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setSheet("people")}>
            <Plus size={14} aria-hidden="true" />
            {t("kreis.ownBoxWho")}
          </Button>
        </>
      ))}
      {row(t("kreis.ownBoxTag"), (
        <>
          {tags.map((tag) => (
            <Button key={tag} variant="soft" size="sm" aria-label={t("kreis.ownBoxRemoveAria", { name: tag })} onClick={() => done(removeMomentTag(moment.id, tag))}>
              {tag}
              <X size={14} aria-hidden="true" />
            </Button>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setSheet("tag")}>
            <Plus size={14} aria-hidden="true" />
            {t("kreis.ownBoxTag")}
          </Button>
        </>
      ))}
      {album && row(t("kreis.ownBoxAlbum"), (
        <Button variant="secondary" size="sm" onClick={() => onOpenAlbum(album.name)}>
          <BookImage size={14} aria-hidden="true" />
          {album.name}
        </Button>
      ))}
      {suggestions.length > 0 && row(t("kreis.ownBoxSuggest"), (
        <>
          {suggestions.map((tag) => (
            <Button
              key={tag}
              variant="secondary"
              size="sm"
              aria-label={t("kreis.ownBoxSuggestAria", { tag, name: authorName })}
              onClick={() => done(addMomentTag([moment.id], tag))}
            >
              <Plus size={14} aria-hidden="true" />
              {tag}
              <span className="text-[11px] text-fg-muted">{t("kreis.ownBoxSuggestFrom", { name: authorName })}</span>
            </Button>
          ))}
        </>
      ))}
      {date && row(t("kreis.ownBoxDate"), (
        <span className="pt-1.5 text-sm text-fg">
          {date}
          {own.takenAt && <span className="text-xs text-fg-muted"> · {t("kreis.ownBoxFromCapture")}</span>}
        </span>
      ))}
      {place && row(t("kreis.ownBoxPlace"), (
        <span className="pt-1.5 text-sm text-fg">
          {formatPlace(place, i18n.language, placeWords(t))}
          <span className="text-xs text-fg-muted"> · {t(placeSent ? "kreis.ownBoxFromPhotoSent" : "kreis.ownBoxFromPhoto")}</span>
        </span>
      ))}
      <InlineError>{error}</InlineError>
      <MomentPeopleSheet
        open={sheet === "people"}
        onClose={() => setSheet(null)}
        onPick={(p) => { if (done(addMomentPerson(moment.id, p))) setSheet(null); }}
      />
      <MomentTagSheet
        open={sheet === "tag"}
        title={t("kreis.ownBoxTag")}
        onClose={() => setSheet(null)}
        onSet={(tag) => { if (done(addMomentTag([moment.id], tag))) setSheet(null); }}
      />
    </div>
  );
}

/** 1490bu: what the share sheet hands over beside text and medium. */
interface MomentShareExtra {
  /** 5195: the picked audio (voice message or audio file) — the third medium beside photo and video. */
  audio?: string;
  takenAt?: string;
  place?: { lat: number; lon: number };
  /** „Ort mitschicken" was on for this moment. */
  sendPlace?: boolean;
  album?: string;
  tags?: string[];
  /** 1490bv: the tags that go WITH the moment („Stichwörter mitgeben") — album name first. */
  giveTags?: string[];
}

/** 1490bu: the compass words of a place, in the app language. */
function placeWords(t: (key: string) => string) {
  return { n: t("kreis.placeN"), s: t("kreis.placeS"), e: t("kreis.placeE"), w: t("kreis.placeW") };
}

/**
 * 1490bu: „In welches Album?" — the albums as RadioCards with „Kein Album" on
 * top, and a new name below. The album is the person's own (0.1.105).
 */
function MomentAlbumPickSheet({ open, value, onClose, onPick }: {
  open: boolean; value: string | null; onClose: () => void; onPick: (name: string | null) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const albums = useMemo(() => (open ? loadMomentLabelsState().albums.map((a) => a.name) : []), [open]);
  // An album name is never empty, so the empty value is „Kein Album".
  const NONE = "";
  const options = [NONE, ...albums, ...(value && !albums.some((a) => a.toLocaleLowerCase() === value.toLocaleLowerCase()) ? [value] : [])];
  return (
    <AdaptiveSheet open={open} onClose={onClose} size="md" layer="stacked">
      <div className="space-y-4">
        <DialogTitle className="text-lg font-bold text-fg">{t("kreis.albumPickTitle")}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("kreis.albumPickHint")}</p>
        <RadioCardGroup<string>
          ariaLabel={t("kreis.albumPickTitle")}
          value={value ?? NONE}
          onChange={(v) => onPick(v === NONE ? null : v)}
          options={options.map((o) => ({ value: o, label: o === NONE ? t("kreis.composeNoAlbum") : o }))}
        />
        <TextField label={t("kreis.albumName")} value={name} onChange={setName} maxLength={60} placeholder={t("kreis.albumNamePlaceholder")} />
        <Button variant="primary" block disabled={!name.trim()} onClick={() => { onPick(name.trim()); setName(""); }}>
          {t("kreis.albumPickNew")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

/** 1490bg: „Wer ist drauf?" — tap a contact, or write a name (someone without Aregoland). */
function MomentPeopleSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (p: MomentPerson) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const contacts = useMemo(() => (open ? loadContacts() : []), [open]);
  return (
    <AdaptiveSheet open={open} onClose={onClose} size="md" layer="stacked">
      <div className="space-y-4">
        <DialogTitle className="text-lg font-bold text-fg">{t("kreis.ownBoxWho")}</DialogTitle>
        <p className="text-xs text-fg-muted">{t("kreis.peopleSheetHint")}</p>
        {contacts.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {contacts.map((c) => {
              const label = momentAuthorLabel(c.deviceId, c.displayName);
              return (
                <button
                  key={c.deviceId}
                  type="button"
                  onClick={() => onPick({ deviceId: c.deviceId, name: label })}
                  className="flex flex-col items-center gap-1 rounded-xl p-2 text-xs text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
                >
                  <InitialBubble name={label} tone={toneForId(c.deviceId)} />
                  <span className="truncate max-w-full">{label}</span>
                </button>
              );
            })}
          </div>
        )}
        <TextField label={t("kreis.peopleSheetOther")} value={name} onChange={setName} maxLength={60} placeholder={t("kreis.peopleSheetOtherPlaceholder")} />
        <Button variant="primary" block disabled={!name.trim()} onClick={() => { onPick({ name }); setName(""); }}>
          {t("kreis.peopleSheetAdd")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * 1490bg: set a tag — or, with `album`, make an album. A new word, or one of
 * the tags already used. Used by the full view (one moment) and by the
 * selection in „Alle Momente" (many).
 */
function MomentTagSheet({ open, title, hint, album, onClose, onSet }: {
  open: boolean; title: string; hint?: string; album?: boolean; onClose: () => void; onSet: (tag: string) => void;
}) {
  const { t } = useTranslation();
  const [word, setWord] = useState("");
  const known = useMemo(() => (open && !album ? usedTags() : []), [open, album]);
  const submit = (value: string) => { if (!value.trim()) return; onSet(value); setWord(""); };
  return (
    <AdaptiveSheet open={open} onClose={onClose} size="md" layer="stacked">
      <div className="space-y-4">
        <DialogTitle className="text-lg font-bold text-fg">{title}</DialogTitle>
        {hint && <p className="text-xs text-fg-muted">{hint}</p>}
        <TextField
          label={t(album ? "kreis.albumName" : "kreis.tagNew")}
          value={word}
          onChange={setWord}
          maxLength={60}
          placeholder={t(album ? "kreis.albumNamePlaceholder" : "kreis.tagNewPlaceholder")}
        />
        {known.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {known.map((k) => (
              <Button key={k} variant="secondary" size="sm" onClick={() => submit(k)}>
                <Tag size={14} aria-hidden="true" />
                {k}
              </Button>
            ))}
          </div>
        )}
        <p className="flex items-center gap-1.5 text-xs text-fg-muted"><Lock size={12} aria-hidden="true" />{t("kreis.onlyOnYourPhone")}</p>
        <Button variant="primary" block disabled={!word.trim()} onClick={() => submit(word)}>
          {t(album ? "kreis.albumCreate" : "kreis.tagSet")}
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

/** 1490bh: a picture of the look back — a photo itself, a video its still frame (never the video). */
function OnThisDayThumb({ moment }: { moment: Moment }) {
  const kind = momentMediaKind(moment);
  // 4433d (0.1.117): read only near the view; before that the box stays empty.
  const [nearRef, near] = useNearView<HTMLSpanElement>();
  const { url } = useMomentMedia(moment, near && kind === "photo");
  const still = useMomentSmall(moment, near && kind === "video");
  const src = kind === "video" ? still : url;
  return (
    <span ref={nearRef} className="block w-full h-full">
      {kind === "audio"
        // 5195: an audio has no picture — its sound waves stand for it.
        ? <span aria-hidden="true" className="w-full h-full flex items-center justify-center bg-surface-2 text-fg-muted"><AudioLines size={18} /></span>
        : src
          ? <img src={src} alt="" aria-hidden="true" decoding="async" className="w-full h-full object-cover" />
          : near && <ImagePlaceholder decorative className="w-full h-full" />}
    </span>
  );
}

/**
 * 1490bh (0.1.105, Q216): „An diesem Tag" — a large card on top of the period
 * list: a 16:9 picture with the media veil, the day, the years and the count,
 * a row of six thumbnails. It opens a sheet with the pictures per year; each
 * picture carries „Dieses Bild nie mehr zeigen", each year „Tag nie mehr
 * zeigen" (an album's „Ordner nie mehr zeigen" comes with the albums, 1490bg).
 * On by default, never a notification; switch and list on Einstellungen › Kreis.
 * Reads warm and cold together, like the window.
 */
function OnThisDayCard({ moments, onOpenMoment }: { moments: Moment[]; onOpenMoment: (m: Moment) => void }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setTick((n) => n + 1);
    window.addEventListener(ON_THIS_DAY_EVENT, on);
    return () => window.removeEventListener(ON_THIS_DAY_EVENT, on);
  }, []);
  const today = useMemo(() => new Date(), []);
  const labelsTick = useMomentLabelsTick();
  const years = useMemo(
    () => {
      if (!loadOnThisDayOn()) return [];
      const labels = loadMomentLabelsState();
      return momentsOnThisDay(moments, today, loadOnThisDayHidden(), (id) => momentAlbum(id, labels)?.name ?? null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick`/`labelsTick` re-read the switch, the list and the albums
    [moments, today, tick, labelsTick],
  );
  // An open sheet stays when its last picture was hidden: it then says so.
  if (!years.length && !open) return null;
  const day = formatWireDate(today, { day: "numeric", month: "long" });
  const count = years.reduce((n, y) => n + y.moments.length, 0);
  const firstPhoto = years.flatMap((y) => y.moments).find((m) => momentMediaKind(m) === "photo");
  const thumbs = years.flatMap((y) => y.moments).slice(0, 6);
  const hide = (entry: OnThisDayHidden) => {
    if (hideOnThisDay(entry)) setError(null);
    else setError(t("kreis.settings.keepNotSaved"));
  };
  return (
    <>
      {years.length > 0 && <button
        type="button"
        onClick={() => setOpen(true)}
        className="block w-full overflow-hidden rounded-2xl border border-line bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="relative block aspect-video bg-surface-2">
          {firstPhoto ? <MomentCoverImage moment={firstPhoto} /> : <OnThisDayThumb moment={thumbs[0]} />}
          <OnThisDayCaption day={day} count={count} years={years.map((y) => y.year)} />
        </span>
        <span className="grid grid-cols-6 gap-0.5 p-0.5" aria-hidden="true">
          {thumbs.map((m) => (
            <span key={m.id} className="relative block aspect-square overflow-hidden bg-surface-2"><OnThisDayThumb moment={m} /></span>
          ))}
        </span>
      </button>}
      <InlineError>{open ? null : error}</InlineError>
      <AdaptiveSheet open={open} onClose={() => setOpen(false)} size="md">
        <div className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">{t("kreis.onThisDaySheetTitle", { date: day })}</DialogTitle>
          <p className="text-xs text-fg-muted">{t("kreis.onThisDaySheetHint")}</p>
          <InlineError>{error}</InlineError>
          {years.map((y) => {
            // 1490bg: a day that lies in an album is hidden as its album („Ordner nie mehr zeigen").
            const album = momentAlbum(y.moments[0].id)?.name ?? null;
            return (
            <div key={y.year} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-fg">
                  {y.year}
                  {album && <span className="font-normal text-fg-muted"> · <BookImage size={12} className="inline align-[-1px]" aria-hidden="true" /> {album}</span>}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={album ? t("kreis.onThisDayHideAlbumAria", { name: album }) : t("kreis.onThisDayHideDayAria", { year: y.year })}
                  onClick={() => hide(album ? { kind: "album", name: album } : { kind: "day", date: y.date })}
                >
                  <EyeOff size={14} aria-hidden="true" />
                  {t(album ? "kreis.onThisDayHideAlbum" : "kreis.onThisDayHideDay")}
                </Button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {y.moments.map((m) => (
                  <div key={m.id} className="relative">
                    <MomentSquareTile moment={m} onOpen={() => { setOpen(false); onOpenMoment(m); }} />
                    <button
                      type="button"
                      aria-label={t("kreis.onThisDayHidePicture")}
                      onClick={() => hide({ kind: "moment", id: m.id, year: y.year })}
                      className={`absolute top-1 end-1 w-8 h-8 rounded-full flex items-center justify-center backdrop-blur-sm ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER}`}
                    >
                      <EyeOff size={14} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            );
          })}
          {!years.length && <p className="text-sm text-fg">{t("kreis.onThisDayEmpty")}</p>}
        </div>
      </AdaptiveSheet>
    </>
  );
}

/** Eine Zeitraum-Kachel (0.1.105): 2×2-Deckbild aus den ersten Fotos, darunter Name und Anzahl. */
function MomentPeriodTile({ label, countLabel, moments, onOpen }: { label: string; countLabel: string; moments: Moment[]; onOpen: () => void }) {
  const cover = moments.filter((m) => momentHasMedia(m) && momentMediaKind(m) === "photo").slice(0, 4);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="text-start rounded-2xl overflow-hidden bg-surface border border-line hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className="grid grid-cols-2 grid-rows-2 aspect-square gap-px bg-line" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="block bg-surface-2 overflow-hidden">
            {cover[i] && <MomentCoverImage moment={cover[i]} />}
          </span>
        ))}
      </span>
      <span className="block px-2.5 py-2">
        <span className="block text-sm font-semibold text-fg truncate">{label}</span>
        <span className="block text-[11px] text-fg-muted truncate">{countLabel}</span>
      </span>
    </button>
  );
}

function MomentCoverImage({ moment }: { moment: Moment }) {
  // 4433d (0.1.117): a period tile's cover is read only near the view.
  const [nearRef, near] = useNearView<HTMLSpanElement>();
  const { url } = useMomentMedia(moment, near);
  return (
    <span ref={nearRef} className="block w-full h-full">
      {url && <img src={url} alt="" decoding="async" className="w-full h-full object-cover" />}
    </span>
  );
}

/** What a moment's tile shows, in words: its name there says only whose it is (7088). */
function momentReadOut(moment: Moment, t: ReturnType<typeof useTranslation>["t"], counts?: { hearts: number; comments: number }): string {
  if (isMomentRemoved(moment)) {
    return moment.removedBy?.name ? t("kreis.momentRemovedBy", { name: moment.removedBy.name }) : t("kreis.momentRemovedByUnknown");
  }
  const kind = momentMediaKind(moment) ?? moment.mediaWaiting?.kind;
  return [
    kind && t(kind === "video" ? "kreis.composeCaptureVideo" : kind === "audio" ? "kreis.composeCaptureVoice" : "kreis.composeCapturePhoto"),
    moment.text,
    counts && counts.hearts > 0 && `${t("kreis.momentLikeAria")}: ${counts.hearts}`,
    counts && counts.comments > 0 && t("kreis.commentsHeading", { count: counts.comments }),
  ].filter(Boolean).join(" · ");
}

/**
 * Die dichte Kachel des Fensters (0.1.105, Q211): nur das Bild, quadratisch —
 * kein Name, keine Zähler; die Worte stehen in der Vollansicht.
 */
export function MomentSquareTile({ moment, onOpen, selected }: {
  moment: Moment;
  onOpen: () => void;
  /** 1490bg: set while choosing („Auswählen") — the tile then chooses instead of opening. */
  selected?: boolean;
}) {
  const { t } = useTranslation();
  const saidId = useId();
  const kind = momentMediaKind(moment);
  // 4433d (0.1.117): the bytes are read only once the tile is near the view;
  // until then it is „still read", never „not here" (0.1.69).
  const [nearRef, near] = useNearView<HTMLButtonElement>(kind !== null);
  const media = useMomentMedia(moment, near && kind === "photo");
  const url = media.url;
  const settled = near && media.settled;
  const videoStill = useMomentSmall(moment, near && kind === "video");
  const videoBytes = momentVideoBytes(moment);
  let inner: ReactNode;
  if (isMomentRemoved(moment)) {
    inner = <Trash2 size={18} className="text-fg-muted" aria-hidden="true" />;
  } else if (!momentHasMedia(moment) && moment.mediaWaiting) {
    inner = <MomentTileWaiting moment={moment} square />;
  } else if (kind === "audio") {
    // 5195 (design 5194): sound waves instead of a picture, the length bottom right.
    inner = <MomentAudioTileSign moment={moment} near={near} />;
  } else if (kind === "video") {
    // 1490bd (0.1.27): the still frame blurred, the play sign and the size; 3892: download sign while it waits.
    inner = (
      <>
        {videoStill && <img loading="lazy" decoding="async" src={videoStill} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover blur-sm scale-110" />}
        <span aria-hidden="true" className={`relative w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-sm ${MEDIA_SURFACE}`}>
          {momentVideoWaits(moment) ? <Download size={18} /> : <Play size={18} className="ms-0.5" />}
        </span>
        {videoBytes && <MediaLabel className="absolute bottom-1 end-1 text-[10px] font-medium">{formatBytes(videoBytes)}</MediaLabel>}
      </>
    );
  } else if (kind === "photo" && url) {
    inner = <img src={url} alt="" aria-hidden="true" decoding="async" className="w-full h-full object-cover" />;
  } else if (kind === "photo" && settled) {
    inner = <ImagePlaceholder decorative className="w-full h-full" />;
  } else if (kind === "photo") {
    inner = null;
  } else {
    inner = <span className="text-xs text-fg line-clamp-4 text-center px-2">{moment.text}</span>;
  }
  const author = momentAuthorLabel(moment.authorDeviceId, moment.authorName);
  return (
    <button
      ref={nearRef}
      type="button"
      onClick={onOpen}
      aria-label={selected === undefined ? t("kreis.openPostAria", { author }) : t("kreis.selectPostAria", { author })}
      aria-describedby={saidId}
      // Selecting is a checkbox, not a pressed toggle: Android drops an
      // aria-label on a toggle button, a checkbox keeps it (3636).
      role={selected === undefined ? undefined : "checkbox"}
      aria-checked={selected === undefined ? undefined : selected}
      className={`relative aspect-square overflow-hidden bg-surface-2 flex items-center justify-center hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? "ring-2 ring-inset ring-accent" : ""}`}
    >
      {inner}
      <span id={saidId} hidden>{momentReadOut(moment, t)}</span>
      {selected !== undefined && (
        <span aria-hidden="true" className={`absolute top-1 end-1 w-6 h-6 rounded-full flex items-center justify-center ${selected ? "bg-accent text-accent-fg" : MEDIA_SURFACE}`}>
          {selected && <Check size={14} />}
        </span>
      )}
    </button>
  );
}

/** Echter Moment als Raster-Kachel: Foto/Video bzw. Text, darunter Autor + Zähler. */
export function MomentTile({ moment, onOpen, likesBlocked }: { moment: Moment; onOpen: () => void; likesBlocked: boolean }) {
  const { t } = useTranslation();
  const saidId = useId();
  const hearts = activeHearts(moment).length;
  const comments = (moment.comments ?? []).length;
  // Vom Gründer entfernt (1323): die Kachel bleibt an ihrer Stelle, trägt aber
  // nur noch die Zeile. Sie steht ausschließlich beim Verfasser — bei allen
  // anderen ist der Moment weg.
  if (isMomentRemoved(moment)) {
    const line = moment.removedBy?.name
      ? t("kreis.momentRemovedBy", { name: moment.removedBy.name })
      : t("kreis.momentRemovedByUnknown");
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={line}
        className="text-start rounded-2xl overflow-hidden bg-surface-2 border border-line border-dashed hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="aspect-video bg-surface flex items-center justify-center p-2">
          <Trash2 size={18} className="text-fg-muted" aria-hidden="true" />
        </span>
        <span className="block p-2.5">
          <span className="block text-[11px] text-fg-muted line-clamp-2">{line}</span>
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("kreis.openPostAria", { author: momentAuthorLabel(moment.authorDeviceId, moment.authorName) })}
      aria-describedby={saidId}
      className="text-start rounded-2xl overflow-hidden bg-surface-2 border border-line hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span id={saidId} hidden>{momentReadOut(moment, t, { hearts: likesBlocked ? 0 : hearts, comments })}</span>
      {momentHasMedia(moment) ? (
        <MomentTileMedia moment={moment} />
      ) : moment.mediaWaiting ? (
        <MomentTileWaiting moment={moment} />
      ) : (
        <span className="aspect-video bg-surface flex items-center justify-center p-2">
          <span className="text-xs text-fg line-clamp-3 text-center">{moment.text}</span>
        </span>
      )}
      <span className="block p-2.5">
        <span className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-fg truncate">{momentAuthorLabel(moment.authorDeviceId, moment.authorName)}</span>
          <span className="flex items-center gap-2 text-[10px] text-fg-muted shrink-0">
            {!likesBlocked && hearts > 0 && (
              <span className="flex items-center gap-0.5"><Heart size={11} aria-hidden="true" /> {hearts}</span>
            )}
            {comments > 0 && (
              <span className="flex items-center gap-0.5"><MessageCircle size={11} aria-hidden="true" /> {comments}</span>
            )}
          </span>
        </span>
        {(momentHasMedia(moment) || moment.mediaWaiting) && moment.text && <span className="block text-[11px] text-fg-muted truncate">{moment.text}</span>}
      </span>
    </button>
  );
}

/** Kommentar-Eingabe der Vollansicht (Enter oder Knopf sendet; Smiley-Knopf wie im Chat, 4118). */
function MomentCommentInput({ onSend }: { onSend: (text: string) => boolean | Promise<boolean> }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const inputRef = useRef<TextFieldElement>(null);
  const insertEmoji = (emoji: { native: string }) => {
    const native = emoji.native;
    const el = inputRef.current;
    // An der Schreibmarke einsetzen; ohne Feld (oder ohne Marke) ans Ende.
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = (text.slice(0, start) + native + text.slice(end)).slice(0, 500);
    setText(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.selectionStart = el.selectionEnd = Math.min(start + native.length, next.length);
      el.focus();
    });
  };
  const send = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // Nur leeren, wenn der Kommentar wirklich liegt — sonst wäre der Text weg
    // UND nirgends angekommen (1381).
    void Promise.resolve(onSend(trimmed)).then((ok) => { if (ok) setText(""); });
  };
  return (
    <div className="space-y-2">
      {showEmojiPicker && (
        <div className="flex justify-center">
          <Suspense fallback={<div className="h-80 w-full max-w-sm rounded-2xl bg-surface" aria-hidden="true" />}>
            <EmojiPicker onEmojiSelect={insertEmoji} />
          </Suspense>
        </div>
      )}
      <div className="flex items-center gap-2">
        <TextField
          ref={inputRef}
          value={text}
          onChange={setText}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); send(); }
            if (e.key === "Escape") setShowEmojiPicker(false);
          }}
          onFocus={() => setShowEmojiPicker(false)}
          placeholder={t("kreis.commentPlaceholder")}
          ariaLabel={t("kreis.commentPlaceholder")}
          maxLength={500}
          buttons={[{
            icon: Smile,
            label: t("chat.emoji.insert"),
            onClick: () => setShowEmojiPicker((v) => !v),
            pressed: showEmojiPicker,
            side: "start",
          }]}
          className="flex-1 min-w-0"
        />
        <Button size="sm" disabled={!text.trim()} onClick={send} aria-label={t("kreis.commentSendAria")}>
          {t("kreis.commentSend")}
        </Button>
      </div>
    </div>
  );
}

/**
 * „Neuer Moment" (5358, card 0.1.105 / 11.8): the page „Moment teilen" opens in
 * place of the group window, built like „Neue Aufgabe" — „Was" (text, Aufnehmen,
 * Auswählen, the preview), „Für wen" (the group's members, all ticked), the
 * closed card „Weitere Angaben" and „Teilen" pinned at the bottom. The page
 * draws the body and the bottom bar; its head is the Kreis level's head.
 * Recipients are exactly the chosen members of this group (R5): persons as
 * recipients, their devices as fan-out targets.
 */
function MomentComposePage({
  circleId,
  circleLabel,
  members,
  onShare,
}: {
  /** Kreis, für den geschrieben wird — hält den Entwurf an der richtigen Runde. */
  circleId: string;
  circleLabel: string;
  /** Every member of the group but me — the rows of „Für wen". */
  members: AvatarPerson[];
  /**
   * Teilen. Gibt die ABSAGE zurück, wenn nichts abgelegt wurde (`null` = ging
   * durch, 1381) — dann bleibt die Seite offen und der Entwurf steht noch da.
   * Ein Toast nach dem Schließen wäre weg, bevor der Mensch das nächste Mal
   * hinschaut (0.1.56). `assigned` = the ticked members under „Für wen".
   */
  onShare: (text: string, photo: string | undefined, video: string | undefined, keepSmall: boolean, extra: MomentShareExtra, assigned: string[]) => Promise<string | null>;
}) {
  const { t, i18n } = useTranslation();
  // 5358 (was „Moment zuweisen", 4115t): whom the moment goes to — every member
  // ticked by default (Aras 4115m), no row for me (I am the author).
  const peopleRows: PersonRow[] = useMemo(() => members.map((m) => ({ value: m.id, label: m.name, short: m.name })), [members]);
  const [picked, setPicked] = useState<string[]>(() => members.map((m) => m.id));
  // „Weitere Angaben" stands closed until opened, as on „Neue Aufgabe".
  const [moreOpen, setMoreOpen] = useState(false);
  // 1490bu: when and where the picked photo was taken — read before its metadata goes (3405).
  const [captured, setCaptured] = useState<PhotoCaptureInfo | null>(null);
  // „Ort mitschicken" for this moment — its default from Einstellungen › Kreis › Teilen (off unless set there).
  const [sendPlace, setSendPlace] = useState(() => loadSendPlaceDefault());
  const [album, setAlbum] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [labelSheet, setLabelSheet] = useState<"album" | "tag" | null>(null);
  // 1490bv: „Stichwörter mitgeben" for this moment — offered only with „Meine mitgeben" on, then on by default.
  const giveOffered = useMemo(() => loadGiveTags(), []);
  const [giveTags, setGiveTags] = useState(true);
  // 1490be/bf: „Bleibt klein" for this moment — its default from Einstellungen › Kreis › Teilen (off unless set there).
  const [keepSmall, setKeepSmall] = useState(() => loadKeepSmallDefault());
  const [confirmKeepSmall, setConfirmKeepSmall] = useState(false);
  // Support #91: angefangener Moment-Text überlebt das Schließen des Blattes
  // und einen Neuaufbau der Oberfläche — je Kreis ein eigener Entwurf, sonst
  // stünde der für Runde A gedachte Text im Feld für Runde B.
  const [text, setText, clearTextDraft] = useDraft(`kreis-moment:${circleId}`);
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  const [video, setVideo] = useState<string | undefined>(undefined);
  // 5195: the third medium — a voice message or an audio file, no small version.
  const [audio, setAudio] = useState<string | undefined>(undefined);
  // 5195: the two hidden pickers behind „Auswählen" — the menu taps them.
  const pickPhotoVideoRef = useRef<HTMLInputElement>(null);
  const pickAudioRef = useRef<HTMLInputElement>(null);
  // 5196: the two hidden camera inputs behind „Aufnehmen" › Foto / Video — the
  // phone opens its own camera for them (`capture`), then the shot comes back
  // through `pickMedia` like a picked one.
  const capturePhotoRef = useRef<HTMLInputElement>(null);
  const captureVideoRef = useRef<HTMLInputElement>(null);
  // „Aufnehmen" › Foto / Video through the phone's camera app where there is
  // one: a desktop takes `capture` as a plain file dialog, which would be
  // „Auswählen" under another name.
  const cameraAppHere = useMemo(() => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches, []);
  // 5365 (design 5365f): a device without a camera app (PC, Mac, Linux) opens
  // the app's own viewfinder instead — offered only while it names a camera,
  // asked again when one is plugged in or pulled. The shot or recording comes
  // back through `pickMedia` like a picked one; nothing goes before „Teilen".
  const pcCameraHere = useCameraHere(!cameraAppHere);
  const camera = useCameraCapture((file) => { void pickMedia(file); });
  const voice = useVoiceCapture();
  // Absage zum gewählten Bild/Video — im Blatt, wo ausgewählt wird (0.1.56).
  const [mediaError, setMediaError] = useState<string | null>(null);
  // Absage zum Teilen selbst — steht unter dem Teilen-Knopf (1381).
  const [shareError, setShareError] = useState<string | null>(null);
  // 5227: what the sheet is busy with — reading a picked photo/video/audio, or
  // sharing after the tap. One phase at a time; `busy` is simply „any phase".
  const [busyPhase, setBusyPhase] = useState<"photo" | "video" | "audio" | "share" | null>(null);
  const busy = busyPhase !== null;
  // 5227: bytes of the picked video/audio read so far, in whole percent — measured
  // from the FileReader's progress. `null` while the metadata strip runs: that
  // part is not measured, so the bar runs indeterminate instead of a made-up number.
  const [readPercent, setReadPercent] = useState<number | null>(null);
  // 5358: nobody ticked under „Für wen" — nothing to share to.
  const canShare = !busy && !voice.recording && camera.mode === null && picked.length > 0 && (text.trim().length > 0 || !!photo || !!video || !!audio);

  // 5196: a finished voice message stands in the sheet as the moment's audio —
  // to listen to, discard with the X, and only „Teilen" sends it (design 5194).
  const startVoice = async () => {
    setMediaError(null);
    const refused = await voice.start();
    if (refused) setMediaError(t("kreis.composeMicError"));
  };
  const stopVoice = async () => {
    const dataUrl = await voice.stop();
    if (!dataUrl) return;
    setAudio(dataUrl);
    setPhoto(undefined);
    setVideo(undefined);
    setCaptured(null);
  };

  // 5365: a refused camera leaves the viewfinder shut and says why under the buttons.
  const openPcCamera = async (mode: "photo" | "video") => {
    setMediaError(null);
    const refusal = await camera.open(mode);
    if (refusal) setMediaError(t(refusal));
  };

  const pickMedia = async (picked: File | undefined) => {
    if (!picked) return;
    setMediaError(null);
    // 2067: the Android picker can hand a video over with an empty MIME. Read
    // by `file.type` alone it fell into the photo branch and failed there as
    // „Foto" — the MIME is resolved from the extension first, and the data URL
    // then says `data:video/…`, which is what `mediaKind` is read from.
    const file = withPickedFileMime(picked);
    // 5195: a moment holds a photo, a video or an audio — anything else gets the
    // honest sentence (other files go through the cloud), not „Foto"/„Video" failed.
    const kind = momentPickKind(file.type);
    if (!kind) {
      setMediaError(t("kreis.momentFileNotFit"));
      return;
    }
    if (kind === "video" || kind === "audio") {
      // 11.9: no size limit (1490l) — a video or an audio of any size is taken.
      setBusyPhase(kind);
      setReadPercent(null);
      try {
        // 3405: the photo is redrawn and carries nothing; the video is read
        // as it is — its location, capture time and device are taken out
        // first, before it goes to every member.
        const clean = await stripMediaMetadata(file);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onprogress = (ev) => {
            if (!ev.lengthComputable || ev.total <= 0) return;
            const pct = Math.min(100, Math.floor((ev.loaded / ev.total) * 100));
            setReadPercent((cur) => (cur === pct ? cur : pct));
          };
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(clean);
        });
        if (kind === "audio") { setAudio(dataUrl); setVideo(undefined); } else { setVideo(dataUrl); setAudio(undefined); }
        setPhoto(undefined);
        setCaptured(null);
      } catch {
        setMediaError(t(kind === "audio" ? "kreis.momentAudioFailed" : "kreis.momentVideoFailed"));
      } finally {
        setBusyPhase(null);
        setReadPercent(null);
      }
      return;
    }
    setBusyPhase("photo");
    try {
      // 1490bu: read on the device before the redraw drops it; kept only in „Nur bei dir".
      const info = await readPhotoCaptureInfo(file);
      setPhoto(await compressPhotoToDataUrl(file));
      setVideo(undefined);
      setAudio(undefined);
      setCaptured(info);
    } catch {
      setMediaError(t("kreis.momentPhotoFailed"));
    } finally {
      setBusyPhase(null);
    }
  };

  // delete-confirm-ok: the red button on this page ends a voice recording (design 5194); it deletes nothing and asks nothing.
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-moment-page="">
    <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
      <div className="max-w-lg mx-auto space-y-3">
        {/* ── Was: the text, Aufnehmen / Auswählen, the preview ── */}
        <FormGroup title={t("day.taskGroupWhat")}>
        <TextField
          form="multiline"
          value={text}
          onChange={setText}
          placeholder={t("kreis.composePlaceholder")}
          ariaLabel={t("kreis.composePlaceholder")}
          rows={3}
          maxLength={1000}
        />
        {audio ? (
          // 5195 (design 5194): the audio stands to listen to in the chat's voice
          // player; the X beside it discards it. Nothing goes before „Teilen".
          <div className="flex items-center gap-1 rounded-2xl bg-surface-2 text-fg ps-2 pe-1 py-1">
            <div className="flex-1 min-w-0">
              <VoicePlayer src={audio} />
            </div>
            <Button variant="ghost" size="icon" onClick={() => setAudio(undefined)} aria-label={t("kreis.composeRemoveAudio")}>
              <X size={18} aria-hidden="true" />
            </Button>
          </div>
        ) : photo || video ? (
          <div className="relative">
            {photo ? (
              <img src={photo} alt={t("kreis.composePhotoAlt")} className="w-full rounded-2xl object-cover max-h-56" />
            ) : (
              <video src={video} controls playsInline aria-label={t("kreis.composeVideoAlt")} className="w-full rounded-2xl max-h-56 bg-surface-2" />
            )}
            <button
              type="button"
              onClick={() => { setPhoto(undefined); setVideo(undefined); setAudio(undefined); setCaptured(null); }}
              aria-label={t(photo ? "kreis.composeRemovePhoto" : "kreis.composeRemoveVideo")}
              className={`absolute top-2 end-2 w-11 h-11 flex items-center justify-center rounded-full backdrop-blur-sm ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
            >
              <Plus size={18} className="rotate-45" aria-hidden="true" />
            </button>
          </div>
        ) : voice.recording ? (
          // 5196 (design 5194): the chat's red recording line; the right button ends
          // the recording instead of sending it, the X cancels and leaves nothing.
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={voice.cancel}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-muted hover:text-fg bg-surface-2 hover:bg-surface rounded-full transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t("chat.recording.cancel")}
            >
              <X size={20} aria-hidden="true" />
            </button>
            <div className="flex-1 bg-danger-soft rounded-2xl flex items-center min-h-[48px] border border-danger/30 px-4 gap-3">
              <div className="w-2.5 h-2.5 rounded-full bg-danger animate-pulse shrink-0" aria-hidden="true" />
              <span className="text-danger text-sm font-mono font-medium">
                {Math.floor(voice.seconds / 60).toString().padStart(2, "0")}:{(voice.seconds % 60).toString().padStart(2, "0")}
              </span>
              <span className="text-danger text-xs">{t("chat.recording.running")}</span>
            </div>
            <Button variant="danger" size="icon" onClick={() => void stopVoice()} className="shadow-lg animate-pulse" aria-label={t("kreis.composeStopRecording")}>
              <Square size={18} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          // 5195/5196 (design 5194, Aras 5194e): two buttons side by side —
          // „Aufnehmen" (Foto, Video, Sprachnachricht) and „Auswählen" (Foto oder
          // Video, Audiodatei).
          <>
            <div className="grid grid-cols-2 gap-2">
            <AppMenu
              align="start"
              label={t("kreis.composeCapture")}
              actions={[
                ...(cameraAppHere
                  ? [
                      { id: "photo", label: t("kreis.composeCapturePhoto"), icon: Camera, onClick: () => capturePhotoRef.current?.click() },
                      { id: "video", label: t("kreis.composeCaptureVideo"), icon: Video, onClick: () => captureVideoRef.current?.click() },
                    ]
                  : pcCameraHere
                    ? [
                        { id: "photo", label: t("kreis.composeCapturePhoto"), icon: Camera, onClick: () => void openPcCamera("photo") },
                        { id: "video", label: t("kreis.composeCaptureVideo"), icon: Video, onClick: () => void openPcCamera("video") },
                      ]
                    : []),
                { id: "voice", label: t("kreis.composeCaptureVoice"), icon: Mic, onClick: () => void startVoice() },
              ]}
              trigger={
                <button
                  type="button"
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-line text-sm font-semibold text-accent hover:bg-surface-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Camera size={18} aria-hidden="true" /> {t("kreis.composeCapture")}
                </button>
              }
            />
            <AppMenu
              align="start"
              label={t("kreis.composePick")}
              actions={[
                { id: "photoVideo", label: t("kreis.composePickPhotoVideo"), icon: ImageIcon, onClick: () => pickPhotoVideoRef.current?.click() },
                { id: "audio", label: t("kreis.composePickAudio"), icon: FileAudio, onClick: () => pickAudioRef.current?.click() },
              ]}
              trigger={
                <button
                  type="button"
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-2xl border border-dashed border-line text-sm font-semibold text-accent hover:bg-surface-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <ImageIcon size={18} aria-hidden="true" /> {t("kreis.composePick")}
                </button>
              }
            />
            </div>
            <input
              ref={pickPhotoVideoRef}
              type="file"
              accept="image/*,video/*"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => { void pickMedia(e.target.files?.[0]); e.target.value = ""; }}
            />
            <input
              ref={pickAudioRef}
              type="file"
              accept="audio/*"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => { void pickMedia(e.target.files?.[0]); e.target.value = ""; }}
            />
            <input
              ref={capturePhotoRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => { void pickMedia(e.target.files?.[0]); e.target.value = ""; }}
            />
            <input
              ref={captureVideoRef}
              type="file"
              accept="video/*"
              capture="environment"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => { void pickMedia(e.target.files?.[0]); e.target.value = ""; }}
            />
          </>
        )}
        {/* Die Absage zum gewählten Bild/Video steht dort, wo ausgewählt wird,
            und bleibt bis zur nächsten Wahl. Der Bereich steht immer (1745),
            sonst bleibt sie stumm. */}
        <InlineError>{mediaError}</InlineError>
        {/* 5365: the app's viewfinder for „Aufnehmen" › Foto / Video on a device without a camera app. */}
        <CameraViewfinder
          open={camera.mode !== null}
          stream={camera.stream}
          mode={camera.mode ?? "photo"}
          recording={camera.recording}
          seconds={camera.seconds}
          onShutter={camera.shutter}
          onClose={camera.close}
        />
        </FormGroup>

        {/* ── Für wen (5358): the group's members as on „Neue Aufgabe"; it
            replaces „Moment zuweisen" and the „Geht an:" row. ── */}
        <FormGroup title={t("day.taskGroupFor")}>
          <p className="text-xs text-fg-muted">{t("day.peopleFromGroup", { name: circleLabel })}</p>
          <PeoplePart rows={peopleRows} picked={picked} onChange={setPicked} placeName={circleLabel} readOnly={false} />
        </FormGroup>

        {/* ── Weitere Angaben (5358): everything else of the old sheet, closed by default ── */}
        <CollapsibleSection
          variant="card"
          title={t("calendar.form.more")}
          leading={<SectionTile icon={SlidersHorizontal} tone="indigo" />}
          isOpen={moreOpen}
          onToggle={() => setMoreOpen((v) => !v)}
        >
          <div className="p-3 space-y-3">
        {/* 1490be (0.1.105): alle bekommen zuerst die kleine Fassung; „Bleibt
            klein" heißt, das Original gibt es danach nirgends mehr — darum die
            Rückfrage vor dem Einschalten, nicht danach. */}
        {(photo || video) && (
          <>
            <NoticeBox tone="info">{t("kreis.composeSmallFirst")}</NoticeBox>
            <SettingRow
              title={t("kreis.composeKeepSmall")}
              hint={t("kreis.composeKeepSmallHint")}
              checked={keepSmall}
              onChange={(next) => { if (next) setConfirmKeepSmall(true); else setKeepSmall(false); }}
            />
            <ConfirmDialog
              open={confirmKeepSmall}
              onOpenChange={setConfirmKeepSmall}
              layer="stacked"
              variant="delete"
              title={t("kreis.composeKeepSmallConfirmTitle")}
              description={t("kreis.composeKeepSmallConfirmBody")}
              confirmLabel={t("kreis.composeKeepSmallConfirm")}
              cancelLabel={t("common.cancel")}
              onConfirm={() => setKeepSmall(true)}
            />
          </>
        )}
        {/* 1490bu (0.1.105): „Ort mitschicken" — only where the photo has a place;
            3444: never for a child account. The hint names the place as it would go (≈ 100 m). */}
        {photo && captured?.place && !isChildAccount() && (
          <SettingRow
            title={t("kreis.composeSendPlace")}
            hint={t("kreis.composeSendPlaceHint", { place: formatPlace(sendablePlace(captured.place), i18n.language, placeWords(t)) })}
            checked={sendPlace}
            onChange={setSendPlace}
          />
        )}
        {/* 1490bu: album and tags of this moment — the person's own, nobody else sees them. */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => setLabelSheet("album")} aria-label={t("kreis.composeAlbumAria", { album: album ?? t("kreis.composeNoAlbum") })}>
            <BookImage size={14} aria-hidden="true" />
            {album ?? t("kreis.composeAlbum")}
          </Button>
          {tags.map((tag) => (
            <Button key={tag} variant="soft" size="sm" aria-label={t("kreis.ownBoxRemoveAria", { name: tag })} onClick={() => setTags((cur) => cur.filter((x) => x !== tag))}>
              {tag}
              <X size={14} aria-hidden="true" />
            </Button>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setLabelSheet("tag")}>
            <Tag size={14} aria-hidden="true" />
            {t("kreis.ownBoxTag")}
          </Button>
        </div>
        {giveOffered && (album || tags.length > 0) && (
          <SettingRow
            title={t("kreis.composeGiveTags")}
            hint={[album, ...tags].filter(Boolean).join(" · ")}
            checked={giveTags}
            onChange={setGiveTags}
          />
        )}
        <MomentAlbumPickSheet
          open={labelSheet === "album"}
          value={album}
          onClose={() => setLabelSheet(null)}
          onPick={(name) => { setAlbum(name); setLabelSheet(null); }}
        />
        <MomentTagSheet
          open={labelSheet === "tag"}
          title={t("kreis.ownBoxTag")}
          onClose={() => setLabelSheet(null)}
          onSet={(tag) => {
            const clean = tag.trim();
            setTags((cur) => (cur.some((x) => x.toLocaleLowerCase() === clean.toLocaleLowerCase()) ? cur : [...cur, clean]));
            setLabelSheet(null);
          }}
        />
          </div>
        </CollapsibleSection>
      </div>
    </div>
    {/* The one main action stays in sight, outside the scrolling page, as on „Neue Aufgabe". */}
    <div className={`shrink-0 border-t border-line bg-background ${SCREEN_EDGE} py-3`}>
      <div className="max-w-lg mx-auto space-y-2">
        <Button
          block
          disabled={!canShare}
          aria-describedby={shareError ? "moment-share-error" : undefined}
          onClick={() => {
            // Die Absage geht weg, BEVOR es erneut versucht wird (0.1.56).
            setShareError(null);
            // Seit 1461 asynchron: die Bytes gehen erst in den Medien-Speicher.
            // `busy` hält den Knopf dabei zu — sonst legte ein zweiter Tipper
            // denselben Moment ein zweites Mal an.
            setBusyPhase("share");
            void onShare(text.trim(), photo, video, keepSmall && !!(photo || video), {
              ...(audio ? { audio } : {}),
              ...(photo && captured?.takenAt ? { takenAt: captured.takenAt } : {}),
              ...(photo && captured?.place ? { place: captured.place, sendPlace } : {}),
              ...(album ? { album } : {}),
              ...(tags.length ? { tags } : {}),
              ...(giveOffered && giveTags && (album || tags.length) ? { giveTags: [...(album ? [album] : []), ...tags] } : {}),
            }, picked)
              .then((failed) => {
                if (failed) { setShareError(failed); return; }
                // Erst jetzt: der Entwurf ist verzichtbar, wenn der Moment liegt.
                clearTextDraft();
              })
              // 2950f: a throw (media store, encryption) said nothing before — the
              // draft stays and the refusal stands under the button.
              .catch(() => setShareError(t("kreis.composeShareFailed")))
              .finally(() => setBusyPhase(null));
          }}
        >
          {busyPhase === "photo"
            ? t("kreis.composeBusy")
            : busyPhase === "video"
              ? t("kreis.composeBusyVideo")
              : busyPhase === "audio"
                ? t("kreis.composeBusyAudio")
                : busyPhase === "share"
                  ? t("kreis.composeBusyShare")
                  : t("kreis.composeShare")}
        </Button>
        {/* 5227: the bar under the button, only while busy. Reading a video or an
            audio shows the measured share of bytes read; a photo, sharing and the
            unmeasured strip before the read run indeterminate. */}
        {busy && ((busyPhase === "video" || busyPhase === "audio") && readPercent !== null ? (
          <ProgressBar value={readPercent} label={t("cloud.providers.storagePercent", { percent: readPercent })} ariaLabel={t(busyPhase === "audio" ? "kreis.composeBusyAudio" : "kreis.composeBusyVideo")} />
        ) : (
          <ProgressBar form="indeterminate" label={t("kreis.composeBusyRunning")} />
        ))}
        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError id="moment-share-error">{shareError}</InlineError>
      </div>
    </div>
    </div>
  );
}

/**
 * 4393 (0.1.68 „It says what did not arrive and to whom"): the lines under
 * „Nicht zugestellt" — one per not-delivered Sendung, „‹what› · an ‹names›".
 * Up to three all stand; from four, two stand and „‹n› weitere zeigen" opens
 * the rest („Weniger zeigen"). The row's two buttons act on all of them.
 */
function SendingLinesList({ lines, open, onToggle }: { lines: CircleSendingLine[]; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  if (lines.length === 0) return null;
  const folds = lines.length >= 4;
  const shown = folds && !open ? lines.slice(0, 2) : lines;
  return (
    <div className="flex flex-col gap-0.5 mt-1">
      <ul className="flex flex-col gap-0.5 text-xs leading-snug" data-sending-lines={lines.length}>
        {shown.map((line) => (
          <li key={line.id} className="text-fg">
            {line.what}
            {line.names.length > 0 && (
              <span className="text-fg-muted"> · {t("kreis.sendingLineTo", { names: circleSendingNames(line.names, t) })}</span>
            )}
          </li>
        ))}
      </ul>
      {folds && (
        <button
          type="button"
          className="self-start inline-flex items-center gap-1 text-xs font-medium text-accent min-h-[44px] -my-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          aria-expanded={open}
          onClick={onToggle}
        >
          {open ? t("kreis.sendingShowLess") : t("kreis.sendingShowMore", { count: lines.length - 2 })}
          <ChevronDown size={14} aria-hidden="true" className={open ? "rotate-180" : undefined} />
        </button>
      )}
    </div>
  );
}
