/**
 * DayView — Inhalts-Komponente für die Wochenansicht im Alltag-Modul.
 *
 * Drei Sektionen pro ausgewähltem Tag:
 *   1. Termine + Geburtstage  — Events aus aregoland_calendar_events
 *      (mit Recurrence-Expansion) + Birthdays aus aregoland_calendar_birthdays.
 *   2. Offene Aufgaben         — eigener Tagesfilter `dayTaskItems` (einmalige
 *      offene rollen heute mit, Serien nur das Vorkommen des Tages),
 *      mit Checkbox zum Abhaken, Long-Press zum Snoozen. Tap öffnet den
 *      TaskEditorModal (1108b) zum Bearbeiten; Neu-Anlegen öffnet der Stift am
 *      Aufgaben-Container die Erstellungs-Maske DIREKT (Forgejo #53), gerendert
 *      vom CalendarScreen.
 *   3. Tages-Listen            — TaskLists aus tasks.ts; Klick auf Listen-
 *      Header öffnet den TaskListEditorModal, Tap auf Listen-Item öffnet den
 *      TaskEditorModal. Bearbeiten + Löschen laufen ausschließlich über
 *      den Editor — Aktions-Icons in den Zeilen sind mit 1113 entfallen.
 *
 * Wird von CalendarScreen im Tage-Tab eingebettet — kein eigener AppHeader,
 * Termin-Klick öffnet den vollen Termin-Detail-Modal des CalendarScreen.
 */

import { itemSpeakerOf } from "@/app/lib/identities/item-identity";
import { hausDeviceId } from "@/app/lib/identities/haus-identity";
import { appLocale, clockStamp, formatClockStamp } from "@/app/lib/clock-format";
import { loadCalendarEvents, inMyCalendar } from "@/app/lib/calendar-events-store";
import { dayTasksShownText, logShownOnce } from "@/app/lib/day-shown-diag";
import { birthdayDateInYear } from "@/app/lib/calendar-birthdays";
import { Fragment, createContext, useContext, useState, useEffect, useMemo, useRef, useCallback } from "react";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import { useTranslation } from "@/i18n/react";
import { AnimatePresence } from "@/app/components/ui/motion";
import {
  Plus,
  Minus,
  Check,
  Clock,
  Cake,
  CalendarDays,
  CheckSquare,
  ListChecks,
  AlarmClock,
  Pencil,
  Eye,
  CornerDownRight,
  Sparkles,
  Award,
  Building2,
  ClipboardList,
  Repeat,
  Clock3,
  Utensils,
  Trash2,
  Undo2,
  AlertTriangle,
  CalendarRange,
  Home,
  Users,
  User as UserIcon,
} from "lucide-react";
import type {
  CalendarEvent,
  CalendarBirthday,
  Task,
  TaskList,
  TaskInvitedMember,
  TaskListInvitedMember,
  TaskStatus,
  RoomTaskStatus,
  TimeBlock,
  BlockTypeDef,
  MealPlanEntry,
  Recipe,
} from "@/app/types";
import { durationMinutesOf, expandEventSegments, fromMinutes, segmentToDisplayEvent, toMinutes } from "@/app/lib/event-span";
import {
  loadTasks,
  addTask,
  updateTask,
  removeTask,
  markTaskDone,
  unmarkTaskDone,
  isMultiTapTask,
  taskTicksNeeded,
  taskDeadlinePassed,
  taskTurn,
  clearTaskOccurrence,
  snoozeTask,
  cancelTask,
  reopenTask,
  applyTaskCancelMark,
  CANCEL_MARK_ONE_OFF,
  loadTaskLists,
  updateTaskList,
  removeTaskList,
  keepRevokedList,
  deleteRevokedList,
  keepRevokedTask,
  deleteRevokedTask,
  expandTaskOccurrences,
  parseTaskOccurrenceId,
  isTaskVisible,
  getTaskBecameVisibleDate,
  taskDependencies,
  isTaskDependencyMet,
  isInvitedTask,
  isContentLockedFor,
  ownDeviceIds,
  ownMemberIndex,
  memberStatusOn,
  setLocalMemberStatus,
  setListMembers,
  effectiveTaskPriority,
  reportLocalApproval,
  decideLocalApproval,
} from "@/app/lib/tasks";
import { taskViewOnly, taskViewerTargets } from "@/app/lib/task-invitations";
import {
  DAY_LAYOUT_EVENT,
  loadDayLayout,
  type DayCardKey,
  type DayCooking,
  type DayLayout,
} from "@/app/lib/day-layout";
import { COOKING_SETTINGS_EVENT, loadCookingSettings } from "@/app/lib/cooking-settings";
import { mealName } from "@/app/lib/cooking-labels";
import { openCooking } from "@/app/lib/cooking-nav";
import { shownBirthdays, subscribeBirthdaySources } from "@/app/lib/calendar-birthday-sources";
import { loadTimeBlocksRaw } from "@/app/lib/block-dnd";
import {
  getBlockTypeDef,
  blockTypeIconComponent,
  loadBlockTypeCatalog,
} from "@/app/lib/block-types";
import { loadMealPlan, addMeal, removeMeal, mealDisplayName } from "@/app/lib/meal-plan";
import { loadRecipes, findRecipeByName } from "@/app/lib/recipes";
import {
  isWeekPlanImpulseDue,
  markWeekHandled,
  WEEK_PLAN_CHANGED_EVENT,
} from "@/app/lib/week-plan";
import WeekPlanDialog, { WeekPlanImpulse } from "./WeekPlanDialog";
import MealSuggestionCards from "./MealSuggestionCard";
import { loadIdentity } from "@/app/auth/identity";
import { contactPersonRows } from "@/app/lib/person-picker";
import { resolveMemberName, resolveKnownMemberName, resolvePeerName, resolvePeerLabel, ownShareableName, ownShareableNameAs, ownDisplayName } from "@/app/lib/app-helpers";
import type { ShareableName } from "@/app/lib/shareable-name";
import { TaskPersonLine, TaskPhotoStrip } from "./TaskCardParts";
import FixedTaskList from "./FixedTaskList";
import { storeAndSendTaskPhotos, taskPhotoRefs } from "./task-photos";
import { isDeviceId } from "@/app/auth/crypto";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import CollapsibleSection from "./CollapsibleSection";
import { splitAtCap, includesTask } from "@/app/lib/day-task-cap";
import TextField from "./TextField";
import { PALETTE_BORDER_CLASS, PALETTE_TEXT_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import { eventColorSurface, isFreeColor, toEventColor } from "@/app/lib/event-colors";
import { spaceSurfacePaint } from "@/app/lib/space-text-color";
import SelectField from "./SelectField";
import { AppContextMenu, type AppMenuAction } from "./AppMenu";
import { createPortal } from "react-dom";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import ShoppingListBlock from "./ShoppingListBlock";
import { isShoppingListShown } from "@/app/lib/shopping-list-place";
import { SHOPPING_CHANGED_EVENT, listShoppingScopes, shoppingSelfId } from "@/app/lib/shopping-list";
import { isIdentityHidden } from "@/app/lib/identities/hidden-identities";
import NoticeBox from "./NoticeBox";
import StatusCard from "./StatusCard";
import {
  loadRewardConfig,
  rewardActivityByDay,
  computeReward,
  settleRewardWeeks,
  REWARD_EVENT,
  type RewardConfig,
} from "@/app/lib/task-rewards";
import { mintFamilyRewardOnConfirm, announceFamilyReward } from "@/app/lib/family-rewards";
import type {
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  TaskInviteRevokeMessage,
  TaskListInviteRevokeMessage,
  TaskApprovalReportMessage,
  TaskApprovalDecisionMessage,
} from "@/app/lib/p2p-manager";
import TaskEditorModal, {
  type TaskEditorPatch,
  type ContactPickerEntry,
} from "./TaskEditorModal";
import TaskListEditorModal, {
  type TaskListEditorPatch,
} from "./TaskListEditorModal";
import {
  TaskApprovalReportDialog,
  TaskApprovalDecideDialog,
  type ApprovalPhoto,
} from "./TaskApprovalDialogs";
import {
  putAttachment,
  announceAttachment,
  newAttachmentId,
} from "@/app/lib/group-attachments";
import { loadHistory, saveHistory, loadPersistedChats, type StoredMessage } from "@/app/lib/chats";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { getAccountRoster } from "@/app/lib/account-devices";
import { onePerPerson } from "@/app/lib/person-picker";
import { currentGroupId } from "@/app/lib/group-move";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { eventShownInAlltag, loadTaskPlaces, TASK_PLACES_EVENT, TASKS_AT_ONCE_DEFAULT } from "@/app/lib/task-places";
import MiniChat from "./MiniChat";
import { WithdrawnEventRow, WithdrawnListHead, WithdrawnTaskRow } from "./WithdrawnRows";
import { TaskRowSendingState } from "./SendingLine";
import { useSendingRead, useWithdrawalEchoes } from "@/app/hooks/use-sending-state";
import { readDeclinedAnswersOnTheirWay } from "@/app/lib/sending-read";
import { loadInvitations, invitationsToEvents, type ReceivedInvitation } from "@/app/lib/calendar-invitations";
import { withdrawnFreeTaskStandsOn, type EventEcho, type ShownEcho, type TaskEcho, type TaskListEcho } from "@/app/lib/withdrawal-echo";
import StatusDot from "./StatusDot";
import { deriveRoomId } from "@/app/auth/share";
import {
  loadMyAssignedRoomTasks,
  loadChildrenAssignedRoomTasks,
  type AggregatedRoomTask,
  type ChildRoomTasksBundle,
} from "@/app/lib/room-tasks-aggregator";
import {
  updateRoomTask,
  addRoomTaskComment,
  loadRoomMemberIds,
  fanOutRoomTaskUpsert,
  completeRoomTaskOccurrence,
  aggregateRewardBalanceForChild,
  awardRoomTaskCompletion,
  getRoomTask,
  loadRoomTasks,
  loadRoomTaskOwn,
} from "@/app/lib/room-tasks";

// The shared, shelf-aware event loader (2944b #8) — no own copy of it here.
const readEvents: () => CalendarEvent[] = loadCalendarEvents;


function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function shiftDay(iso: string, offset: number): string {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + offset);
  return toIsoDate(d);
}

interface DayEventInstance {
  id: string;
  source: CalendarEvent;
  occurrenceDate: string;
  startTime: string;
  /** Until when, as the opened appointment says it (4927): over midnight the next day's time. */
  endTime: string;
  duration: CalendarEvent["duration"];
}

/** End of an appointment's daily window from its start — 20:00 + 10 h is „06:00". */
function windowEndTime(ev: CalendarEvent): string {
  const total = toMinutes(ev.startTime) + Math.max(0, durationMinutesOf(ev.duration, ev.customDurationMinutes));
  return fromMinutes(total > 24 * 60 ? total - 24 * 60 : total);
}

function getEventsForDay(events: CalendarEvent[], day: string, shown: (ev: CalendarEvent) => boolean = inMyCalendar): DayEventInstance[] {
  const out: DayEventInstance[] = [];
  for (const ev of events) {
    // Nur für andere gestellt (5.66, 3336): steht nur in der Gruppe. 4699: a
    // group's appointment only by the stage („Im Alltag anzeigen").
    if (!shown(ev)) continue;
    // Wiederholung und Spanne (5.4.4) in einem: ein mehrtägiger Termin liegt an
    // jedem Tag seiner Spanne, ein Fenster über Mitternacht auch am Folgetag.
    // Mehrere Stücke am selben Tag (20–24 Uhr und 00–06 Uhr) sind zwei Zeilen.
    for (const seg of expandEventSegments(ev, day, day)) {
      const disp = segmentToDisplayEvent(ev, seg);
      out.push({
        id: seg.date === ev.date && seg.startsHere && seg.endsHere
          ? ev.id
          : `${ev.id}@${seg.date}#${seg.startMin}`,
        source: ev,
        occurrenceDate: seg.date,
        startTime: disp.startTime,
        endTime: windowEndTime(ev),
        duration: disp.duration,
      });
    }
  }
  out.sort((a, b) => {
    if (a.duration === "allday" && b.duration !== "allday") return -1;
    if (b.duration === "allday" && a.duration !== "allday") return 1;
    return a.startTime.localeCompare(b.startTime);
  });
  return out;
}

/**
 * Geburtstage dieses Tages. Über `birthdayDateInYear` (2944b #20): der 29.02.
 * steht in Nicht-Schaltjahren am 28.02. statt nirgends. Vor dem Geburtsjahr steht
 * er gar nicht (kein negatives Alter).
 */
function getBirthdaysForDay(birthdays: CalendarBirthday[], day: string): CalendarBirthday[] {
  const year = Number(day.slice(0, 4));
  return birthdays.filter((b) => {
    if (b.year && year < b.year) return false;
    return birthdayDateInYear(b.date, year) === day;
  });
}

/**
 * Open or closed, per card (3300e): the starting state comes from Settings →
 * Alltag → Tagesansicht („Zu"/„Offen"). A tap on the card changes it for
 * this view only; until the person taps, a changed setting is followed.
 * Returns `[open, toggle, setOpen]`.
 */
function useCardOpen(defaultOpen: boolean): [boolean, () => void, (open: boolean) => void] {
  const [open, setOpen] = useState(defaultOpen);
  const touched = useRef(false);
  const last = useRef(defaultOpen);
  useEffect(() => {
    if (defaultOpen === last.current) return;
    last.current = defaultOpen;
    if (!touched.current) setOpen(defaultOpen);
  }, [defaultOpen]);
  const toggle = useCallback(() => {
    touched.current = true;
    setOpen((v) => !v);
  }, []);
  return [open, toggle, setOpen];
}

/** The stored Alltag layout, following every change (also from the other devices). */
function useDayLayoutState(): DayLayout {
  const [layout, setLayout] = useState<DayLayout>(loadDayLayout);
  useEffect(() => {
    const refresh = () => setLayout(loadDayLayout());
    window.addEventListener(DAY_LAYOUT_EVENT, refresh);
    return () => window.removeEventListener(DAY_LAYOUT_EVENT, refresh);
  }, []);
  return layout;
}

interface DayViewProps {
  /** Wird aufgerufen, wenn der Nutzer auf eine Termin-Karte tippt — soll
   *  den Termin-Detail-Modal des CalendarScreen öffnen. Empfangen wird
   *  ein synthetisierter Display-Event mit `date = occurrenceDate`. */
  onOpenEvent: (displayEv: CalendarEvent) => void;
  /** Tag im ISO-Format (YYYY-MM-DD). Wird vom CalendarScreen gehalten,
   *  damit der Datums-Switcher in der Tab-Bar daneben leben kann (1112). */
  day: string;
  /**
   * 1155d: Deep-Link aus einer Hauptchat-Diskussions-Pille zur passenden
   * Container-Bubble. CalendarScreen reicht den von App.tsx erhaltenen
   * Zustand durch; DayView leitet ihn an die richtige Bubble weiter, die
   * sich öffnet und im Mini-Chat den Kommentar markiert.
   */
  miniChatDeepLink?: { containerId: string; messageId: string } | null;
  onMiniChatDeepLinkConsumed?: () => void;
  /**
   * 1155d: Öffnet den 1:1-Chat eines Mitglieds (Link „Im Chat öffnen"-Pfeil
   * im Mini-Chat-Header). Empfänger ist die andere Aregoland-ID; App.tsx
   * wired das auf die normale `openChat`-Funktion.
   */
  onOpenContainerChat?: (peerDeviceId: string) => void;
  /**
   * 1158c: Sprung in den Aufgaben-Tab des Raums. Die „Aus Räumen"-Sektion
   * im Alltag listet alle mir zugewiesenen RoomTasks aller meiner Räume —
   * Tap auf eine Reihe ruft diesen Handler mit der `spaceId`. App.tsx setzt
   * den `spaceDeepLink` (`tab: 'tasks'`) und schaltet auf den Räume-Screen.
   */
  onOpenSpaceTasks?: (spaceId: string) => void;
  /**
   * Legt eine NEUE Aufgabe an (öffnet die Aufgaben-Erstellungs-Maske direkt).
   * Gerufen vom „+ Neue Aufgabe"-Knopf unter dem freistehenden Aufgaben-Topf
   * (Anlege-Muster: „+ hinzufügen" unten, siehe 0 App Modul 0.4). Der Stift
   * bleibt reserviert fürs Bearbeiten und fehlt am Aufgaben-Topf, weil es kein
   * Topf-Objekt zum Bearbeiten gibt.
   */
  onCreateTask?: () => void;
  /** 4894: „Duplizieren" in the task editor — makes the copy as a new task. */
  onCreateTaskFrom?: (patch: TaskEditorPatch) => void;
  /** The task `onCreateTask` just made (3576) — shown even behind the cap. */
  revealTaskId?: string;
  /**
   * Legt einen NEUEN Termin an (öffnet die Termin-Erstellungs-Maske direkt).
   * Gerufen vom „+ Neuer Termin"-Knopf unter der Termine-Bubble — kein
   * Stift-Anlegen mehr (Anlege-Muster 0.4).
   */
  onCreateEvent?: () => void;
  /**
   * Legt eine NEUE Liste an (öffnet die Listen-Erstellungs-Maske direkt).
   * Gerufen vom dauerhaft sichtbaren „+ Neue Liste"-Knopf unter den Listen —
   * getrennt vom Stift jeder Listen-Bubble, der NUR diese eine Liste bearbeitet
   * (Anlege-Muster 0.4). So kann ein Nutzer beliebig viele Listen halten.
   */
  onCreateList?: () => void;
  /**
   * Neue Liste bzw. neuer Zeitblock AUS dem Aufgaben-Editor heraus
   * (Support #103). Beides gehört CalendarScreen — die Liste, weil dort der
   * Einladungs-Pfad liegt; der Zeitblock, weil dort seine Verwaltungs-Maske
   * lebt. DayView reicht die beiden nur durch.
   */
  onCreateTaskList?: (input: TaskListEditorPatch) => TaskList | undefined;
  onCreateTimeBlock?: (onCreated: (blockId: string) => void) => void;
  /**
   * 842: Deep-Link aus einer Gesamt-Liste (5.65). Tippt der Nutzer dort eine
   * Aufgabe/Liste an, reicht CalendarScreen deren ID durch — DayView öffnet die
   * passende Bearbeiten-Maske (`editingTask`/`editingList`) und meldet den
   * Verbrauch über den `…Consumed`-Callback zurück (einmalig, kein Re-Trigger).
   */
  openTaskId?: string | null;
  onOpenTaskConsumed?: () => void;
  openListId?: string | null;
  onOpenListConsumed?: () => void;
  /**
   * Meldet, ob gerade ein Dialog/Blatt dieser Ansicht offen ist (Editor,
   * Melde-/Prüf-Dialog, Wochenplan). Der Kalender blättert dann bei einem Wisch
   * nicht (5.68, 2944b #14) — wie bei seinen eigenen Dialogen.
   */
  /** The task or list page (3694, 3695) is open — the screen around goes inert under it. */
  onTaskPageOpenChange?: (open: boolean) => void;
  /** 5812: „Woche planen" is a page over the screen (0.1.124) — the screen under it goes inert. */
  onWeekPlanOpenChange?: (open: boolean) => void;
  /** 4873n: the task page alone (not the list page) — it may stand as a column (0.1.120). */
  onTaskEditorOpenChange?: (open: boolean) => void;
  /** 4873ag: opening another page in Alltag closes this view's task/list page (one at a time, 0.1.120). */
  closePages?: { n: number; keep: "task" | "list" | null };
  /** 4873ag: the appointment whose page stands open beside the day view — its row is marked. */
  openEventId?: string | null;
  /** 4873aj: replacing an open task/list page by another one asks first when it holds unsaved input. */
  guardReplace?: (ids: readonly string[], proceed: () => void) => void;
  /** The one app header's account menu, for the task page (0.1.1). */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  onOpenHelp?: () => void;
  onDialogOpenChange?: (open: boolean) => void;
  /** Settings → Alltag → Tagesansicht — the way back when every card is off (3300e). */
  onOpenDaySettings?: () => void;
  /**
   * 3382as: the shown house layers, built by the
   * calendar with the same builder as „Monat" and „Tage"
   * (`buildSpaceEvents`) — the day lists them beside its own events.
   */
  layerEvents?: CalendarEvent[];
}

/** 4873n (0.1.120): the task whose page stands open beside the day view — its row is marked. */
const OpenTaskContext = createContext<string | null>(null);

export default function DayView({
  onOpenEvent,
  day,
  miniChatDeepLink = null,
  onMiniChatDeepLinkConsumed,
  onOpenContainerChat,
  onOpenSpaceTasks,
  onCreateTask,
  onCreateTaskFrom,
  revealTaskId,
  onCreateEvent,
  onCreateList,
  onCreateTaskList,
  onCreateTimeBlock,
  openTaskId = null,
  onOpenTaskConsumed,
  openListId = null,
  onOpenListConsumed,
  onDialogOpenChange,
  onTaskPageOpenChange,
  onWeekPlanOpenChange,
  onTaskEditorOpenChange,
  closePages,
  openEventId = null,
  guardReplace,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenDaySettings,
  layerEvents,
}: DayViewProps) {
  const { t } = useTranslation();

  const [events, setEvents] = useState<CalendarEvent[]>(readEvents);
  // 3192f: empfangene Einladungen stehen am Tag wie in „Monat" und „Tage" —
  // mit derselben Regel: abgesagte nur, solange ihre Antwort unterwegs ist.
  const [invitations, setInvitations] = useState<ReceivedInvitation[]>(loadInvitations);
  // Geburtstage (3300f): aus den Kontakten und selbst eingetragen, aus wenn abgeschaltet.
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(shownBirthdays);
  useEffect(() => subscribeBirthdaySources(() => setBirthdays(shownBirthdays())), []);
  const layout = useDayLayoutState();
  const [shoppingShown, setShoppingShown] = useState(isShoppingListShown);
  useEffect(() => {
    const refresh = () => setShoppingShown(isShoppingListShown());
    window.addEventListener(DAY_LAYOUT_EVENT, refresh);
    window.addEventListener(SHOPPING_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener(DAY_LAYOUT_EVENT, refresh);
      window.removeEventListener(SHOPPING_CHANGED_EVENT, refresh);
    };
  }, []);
  const [tasks, setTasks] = useState<Task[]>(loadTasks);
  const [taskLists, setTaskLists] = useState<TaskList[]>(loadTaskLists);
  // Belohnung (5.60): die Einstellung (welches Beispiel) reagiert auf lokale
  // Änderungen UND Sync-Empfang anderer Geräte (beide feuern REWARD_EVENT).
  const [rewardConfig, setRewardConfig] = useState<RewardConfig>(loadRewardConfig);
  const [contactsVersion, setContactsVersion] = useState(0);
  // Zeitblock-Zuordnung (5.58): Blöcke + Typ-Katalog read-only für die
  // Block-Pille an Aufgaben und den Picker im Editor.
  const [timeBlocks, setTimeBlocks] = useState<TimeBlock[]>(loadTimeBlocksRaw);
  const [blockTypeCatalog, setBlockTypeCatalog] = useState<BlockTypeDef[]>(loadBlockTypeCatalog);
  // Essensplan + Kochbuch (5.61): Essen des Tages + Rezepte für Anzeige/Vorschläge.
  const [meals, setMeals] = useState<MealPlanEntry[]>(loadMealPlan);
  const [recipes, setRecipes] = useState<Recipe[]>(loadRecipes);
  // Wochenplan-Hilfe (5.63): geführter Dialog + Impuls-Banner. `weekPlanTick`
  // erzwingt die Neu-Bewertung des „behandelt"-Merkers nach markWeekHandled.
  const [weekPlanOpen, setWeekPlanOpen] = useState(false);
  const [weekPlanTick, setWeekPlanTick] = useState(0);

  // Identitäts-Daten (für Mitglieder-Synchronisation, 1108d).
  const identity = useMemo(() => loadIdentity(), []);
  const myDeviceId = identity?.deviceId ?? "";
  // Konto-weites „ich" (2944 e5): dieses + meine verknüpften Geräte.
  const ownIds = useOwnIds(myDeviceId);
  // 3301 (H5c): the profiles' own shopping lists — those whose keys are here
  // and that are not hidden (a hidden identity's list stays out of sight).
  const [shoppingRev, setShoppingRev] = useState(0);
  useEffect(() => {
    const bump = () => setShoppingRev((n) => n + 1);
    window.addEventListener(SHOPPING_CHANGED_EVENT, bump);
    return () => window.removeEventListener(SHOPPING_CHANGED_EVENT, bump);
  }, []);
  const profileShoppingScopes = useMemo(() => {
    void shoppingRev;
    return listShoppingScopes().filter((sc) => !!shoppingSelfId(sc) && !isIdentityHidden(sc));
  }, [shoppingRev]);
  // 1187: der eigene Name für alles, was mitreist — sonst die AL-ID. Der rohe
  // Blob-Wert ist bei einem Konto ohne Namen leer (961), und leer stünde beim
  // Empfänger als namenlose Zeile.
  const myName = ownShareableName();

  // Kontakt-Picker für Mitglieder-Auswahl (1108d).
  //
  // 732 (Forgejo #70): ZWEI Namen, und das ist Absicht. `displayName` ist der
  // Name, den `buildInvitedMembers` als `TaskInvitedMember.name` in die Aufgabe
  // schreibt — die geht per Sync an alle Mitglieder, dort darf mein rein lokaler
  // Spitzname nicht hinein (`contact-notes.ts`). `label` ist die reine Anzeige im
  // Picker, dort gewinnt der Spitzname.
  // Eine Zeile je MENSCH, nicht je Gerät (1967b) — dieselbe Faltung wie in der
  // Neu-Anlage (`CalendarScreen`); `samePerson` gehört dazu, weil eine ältere
  // Mitglieder-Auswahl noch eine Geschwister-Kennung tragen kann.
  const contactPeople = useMemo(() => {
    void contactsVersion;
    return contactPersonRows();
  }, [contactsVersion]);
  const contactPicker: ContactPickerEntry[] = useMemo(() => {
    // 1187: beide Namen laufen durch die Auflösung — der gespeicherte
    // Kontakt-Name kann leer sein (Konto ohne Namen auf der Gegenseite) und trug
    // früher die rohe Kennung. Ende der Kaskade: AL-ID, sonst Platzhalter.
    return contactPeople.rows.map((c) => ({
      deviceId: c.deviceId,
      displayName: resolvePeerName(c.deviceId, c.displayName),
      label: resolvePeerLabel(c.deviceId, c.displayName),
    }));
  }, [contactPeople]);
  /**
   * 4699aj (card 0.1.119): a saved group task opens with ITS group's members
   * (one row per person, my own devices out) and the group's line, as „Neue
   * Aufgabe" from the group — before it offered every contact („3 von 10").
   */
  const groupPicker = (groupId: string | undefined): { contacts: ContactPickerEntry[]; hint: string } | null => {
    if (!groupId) return null;
    const own = new Set(getAccountRoster().map((d) => d.deviceId));
    if (myDeviceId) own.add(myDeviceId);
    const members = loadGroupMembers(groupId).filter((m) => !!m.deviceId && !own.has(m.deviceId));
    const ids = onePerPerson(members.map((m) => m.deviceId), contactPeople.samePerson);
    const name = loadPersistedChats().find((c) => c.id === groupId)?.name;
    return {
      contacts: ids.map((id) => {
        const m = members.find((x) => x.deviceId === id)!;
        return { deviceId: id, displayName: resolvePeerName(id, m.displayName), label: resolvePeerLabel(id, m.displayName) };
      }),
      hint: t("day.peopleFromGroup", { name: name ?? t("kreis.areaGroupTasks") }),
    };
  };

  // Editor-State (1108b) — Bearbeiten via Tap im DayView; Neu-Anlegen öffnet
  // der CalendarScreen als direkte Erstellungs-Maske (Forgejo #53).
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editingList, setEditingList] = useState<TaskList | null>(null);

  // 842: Deep-Link aus einer Gesamt-Liste — die angetippte Aufgabe/Liste zum
  // Bearbeiten öffnen. Einmalig verbrauchen (Callback räumt die ID im Parent auf,
  // sonst risse ein Storage-Refresh den Editor immer wieder auf).
  useEffect(() => {
    if (!openTaskId) return;
    const task = tasks.find((tk) => tk.id === openTaskId);
    if (task) setEditingTask(task);
    onOpenTaskConsumed?.();
  }, [openTaskId, tasks, onOpenTaskConsumed]);
  useEffect(() => {
    if (!openListId) return;
    const list = taskLists.find((l) => l.id === openListId);
    if (list) setEditingList(list);
    onOpenListConsumed?.();
  }, [openListId, taskLists, onOpenListConsumed]);

  // Freigabe-Aufgaben (5.60): Melde-Dialog (Mitglied) + Prüf-Dialog (Urheber).
  // occDate gesetzt = Vorkommen einer WIEDERKEHRENDEN Freigabe-Aufgabe (11.24).
  const [reportingTask, setReportingTask] = useState<{ task: Task; occDate?: string } | null>(null);
  const [decidingApproval, setDecidingApproval] = useState<{
    task: Task;
    member: TaskInvitedMember;
    occDate?: string;
  } | null>(null);

  // 1158c — Cross-Raum-Aggregator. Alle mir zugewiesenen, offenen RoomTasks
  // über alle Räume hinweg; raum-übergreifend und tag-unabhängig (Sortierung
  // nach Fälligkeit). Refresh bei lokalen Mutationen (`aregoland:room-tasks-
  // changed`), Sync-Updates aus App.tsx und Raum-Änderungen.
  // Offener Dialog → der Kalender dahinter blättert nicht (2944b #14).
  const dialogOpen = !!editingTask || !!editingList || !!reportingTask || !!decidingApproval || weekPlanOpen;
  useEffect(() => {
    onDialogOpenChange?.(dialogOpen);
  }, [dialogOpen, onDialogOpenChange]);
  useEffect(() => () => onDialogOpenChange?.(false), [onDialogOpenChange]);
  const taskPageOpen = !!editingTask || !!editingList;
  useEffect(() => {
    onTaskPageOpenChange?.(taskPageOpen);
  }, [taskPageOpen, onTaskPageOpenChange]);
  useEffect(() => () => onTaskPageOpenChange?.(false), [onTaskPageOpenChange]);
  useEffect(() => {
    onWeekPlanOpenChange?.(weekPlanOpen);
  }, [weekPlanOpen, onWeekPlanOpenChange]);
  useEffect(() => () => onWeekPlanOpenChange?.(false), [onWeekPlanOpenChange]);
  useEffect(() => {
    onTaskEditorOpenChange?.(!!editingTask);
  }, [editingTask, onTaskEditorOpenChange]);
  useEffect(() => () => onTaskEditorOpenChange?.(false), [onTaskEditorOpenChange]);
  const closeN = closePages?.n ?? 0;
  useEffect(() => {
    if (!closeN) return;
    if (closePages?.keep !== "task") setEditingTask(null);
    if (closePages?.keep !== "list") setEditingList(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closeN]);

  const [fromSpacesTasks, setFromSpacesTasks] = useState<AggregatedRoomTask[]>(() =>
    loadMyAssignedRoomTasks(loadIdentity()?.deviceId ?? ""),
  );
  // 1158f — Eltern-Sicht: RoomTasks der verknüpften Kinder, pro Kind gebündelt.
  const [childrenTaskBundles, setChildrenTaskBundles] = useState<ChildRoomTasksBundle[]>(() =>
    loadChildrenAssignedRoomTasks(loadIdentity()?.deviceId ?? ""),
  );

  useEffect(() => {
    const refresh = () => {
      setEvents(readEvents());
      setTasks(loadTasks());
      setTaskLists(loadTaskLists());
    };
    const refreshFromSpaces = () => {
      setFromSpacesTasks(loadMyAssignedRoomTasks(myDeviceId));
      setChildrenTaskBundles(loadChildrenAssignedRoomTasks(myDeviceId));
    };
    const refreshContacts = () => setContactsVersion((v) => v + 1);
    // Zeitblöcke + Typ-Katalog (5.58): lokale Edits im Zeitblock-Editor und
    // Sync-Empfang anderer Geräte feuern dieselben Events (calendar-sync.ts).
    const refreshBlocks = () => {
      setTimeBlocks(loadTimeBlocksRaw());
      setBlockTypeCatalog(loadBlockTypeCatalog());
    };
    // Essensplan + Kochbuch (5.61): lokale Edits und Sync-Empfang anderer Geräte.
    const refreshMeals = () => {
      setMeals(loadMealPlan());
      setRecipes(loadRecipes());
    };
    // Wochenplan-Hilfe (5.63): der „behandelt"-Merker wechselte → Banner neu bewerten.
    const refreshWeekPlan = () => setWeekPlanTick((n) => n + 1);
    const refreshReward = () => setRewardConfig(loadRewardConfig());
    const refreshInvitations = () => setInvitations(loadInvitations());
    window.addEventListener("storage", refresh);
    window.addEventListener("storage", refreshInvitations);
    // 3382as: an invitation received or answered in this tab (the calendar's
    // own listener) — `storage` only fires for OTHER tabs.
    window.addEventListener("aregoland-calendar-invitations-changed", refreshInvitations);
    window.addEventListener(REWARD_EVENT, refreshReward);
    window.addEventListener("storage", refreshFromSpaces);
    window.addEventListener("storage", refreshBlocks);
    window.addEventListener("storage", refreshMeals);
    window.addEventListener("aregoland-tasks-changed", refresh);
    window.addEventListener("aregoland-task-lists-changed", refresh);
    window.addEventListener("aregoland-calendar-changed", refresh);
    // Support #99: the store and the sync from the other devices signal under
    // this name — without it an appointment that arrived while Alltag stood
    // open showed only after leaving and reopening the view.
    window.addEventListener("aregoland-calendar-events-changed", refresh);
    // Geburtstage vom anderen Gerät (calendar-sync.ts) feuern ein eigenes Ereignis.
    window.addEventListener("aregoland-calendar-birthdays-changed", refresh);
    window.addEventListener("aregoland-calendar-time-blocks-changed", refreshBlocks);
    window.addEventListener("aregoland-calendar-block-types-changed", refreshBlocks);
    window.addEventListener("aregoland-meal-plan-changed", refreshMeals);
    window.addEventListener("aregoland-recipes-changed", refreshMeals);
    window.addEventListener(WEEK_PLAN_CHANGED_EVENT, refreshWeekPlan);
    window.addEventListener("aregoland-calendar-invitations-changed", refreshInvitations);
    window.addEventListener("aregoland-contacts-changed", refreshContacts);
    // 732: Der eigene lokale Spitzname überlagert den Picker-Namen.
    window.addEventListener("aregoland-contact-notes-changed", refreshContacts);
    window.addEventListener("aregoland:room-tasks-changed", refreshFromSpaces);
    window.addEventListener("aregoland:spaces-changed", refreshFromSpaces);
    window.addEventListener("aregoland-linked-children-updated", refreshFromSpaces);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("storage", refreshInvitations);
      window.removeEventListener("aregoland-calendar-invitations-changed", refreshInvitations);
      window.removeEventListener(REWARD_EVENT, refreshReward);
      window.removeEventListener("storage", refreshFromSpaces);
      window.removeEventListener("storage", refreshBlocks);
      window.removeEventListener("storage", refreshMeals);
      window.removeEventListener("aregoland-tasks-changed", refresh);
      window.removeEventListener("aregoland-task-lists-changed", refresh);
      window.removeEventListener("aregoland-calendar-changed", refresh);
      window.removeEventListener("aregoland-calendar-events-changed", refresh);
      window.removeEventListener("aregoland-calendar-birthdays-changed", refresh);
      window.removeEventListener("aregoland-calendar-time-blocks-changed", refreshBlocks);
      window.removeEventListener("aregoland-calendar-block-types-changed", refreshBlocks);
      window.removeEventListener("aregoland-meal-plan-changed", refreshMeals);
      window.removeEventListener("aregoland-recipes-changed", refreshMeals);
      window.removeEventListener(WEEK_PLAN_CHANGED_EVENT, refreshWeekPlan);
      window.removeEventListener("aregoland-calendar-invitations-changed", refreshInvitations);
      window.removeEventListener("aregoland-contacts-changed", refreshContacts);
      window.removeEventListener("aregoland-contact-notes-changed", refreshContacts);
      window.removeEventListener("aregoland:room-tasks-changed", refreshFromSpaces);
      window.removeEventListener("aregoland:spaces-changed", refreshFromSpaces);
      window.removeEventListener("aregoland-linked-children-updated", refreshFromSpaces);
    };
  }, [myDeviceId]);

  /** Block-Lookup für die Aufgaben-Pille (5.58) — O(1) je Item-Reihe. */
  const timeBlockById = useMemo(
    () => new Map(timeBlocks.map((b) => [b.id, b] as const)),
    [timeBlocks],
  );

  /** Hilfs-Helfer: Mitglieder-Liste aus IDs + eigenem Eintrag bauen (1108d). */
  const buildInvitedMembers = useCallback(
    (memberIds: string[], existing?: TaskInvitedMember[], includeSelf: boolean = true): TaskInvitedMember[] => {
      const stamp = new Date().toISOString();
      const existingMap = new Map<string, TaskInvitedMember>();
      for (const m of existing ?? []) existingMap.set(m.deviceId, m);
      const out: TaskInvitedMember[] = [];
      // Sender nur aufnehmen, wenn er selbst mitmacht (5.66). Aus = er stellt die
      // Aufgabe nur (bleibt Urheber), ist aber kein Erlediger.
      // Mein Eintrag konto-weit (2944 e5): steht er unter der Kennung meines
      // anderen Geräts, bleibt er das — keine zweite Zeile für dieselbe Person.
      if (includeSelf) {
        const mine = (existing ?? []).find((m) => m.deviceId === myDeviceId)
          ?? (existing ?? []).find((m) => isMineId(m.deviceId, myDeviceId, ownIds));
        const me = mine ?? {
          deviceId: myDeviceId,
          name: myName,
          status: 'open' as TaskStatus,
          updatedAt: stamp,
        };
        out.push(me);
      }
      for (const id of memberIds) {
        if (isMineId(id, myDeviceId, ownIds)) continue;
        const prev = existingMap.get(id);
        const contact = contactPicker.find((c) => c.deviceId === id);
        out.push(prev ?? {
          // 1187: nie der Anfang einer Geräte-Kennung als Name — diese Zeile
          // reist mit der Aufgabe an alle Mitglieder. Ein leerer Kontakt-Name
          // fällt in `resolvePeerName` auf die Auflösung.
          deviceId: id,
          name: resolvePeerName(id, contact?.displayName),
          status: 'open',
          updatedAt: stamp,
        });
      }
      return out;
    },
    [contactPicker, myDeviceId, myName, ownIds],
  );

  /** Sendet `task_invite` an alle frischen Mitglieder (1108d). */
  const dispatchTaskInvites = useCallback(
    (task: Task, freshMemberIds: string[]) => sendTaskContent(task, freshMemberIds, myDeviceId, myName),
    [myDeviceId, myName],
  );


  const declinedIds = invitations.filter((i) => i.myStatus === "declined").map((i) => i.eventId).sort().join(",");
  const declinedOnTheirWay = useSendingRead(
    `declined|${declinedIds}`,
    (now) => readDeclinedAnswersOnTheirWay(declinedIds ? declinedIds.split(",") : [], now),
    { eventIds: [] as string[], nextChangeAt: null as number | null },
  );
  const keepDeclinedKey = declinedOnTheirWay.eventIds.join(",");
  // 4699 (card 0.1.121): group appointments only by the person's stage, each
  // group under its name, the rest under „Eigene Termine".
  const [eventPlaces, setEventPlaces] = useState(loadTaskPlaces);
  useEffect(() => {
    const reload = () => setEventPlaces(loadTaskPlaces());
    window.addEventListener(TASK_PLACES_EVENT, reload);
    return () => window.removeEventListener(TASK_PLACES_EVENT, reload);
  }, []);
  const dayEvents = useMemo(() => {
    const keepDeclined = new Set(keepDeclinedKey ? keepDeclinedKey.split(",") : []);
    return getEventsForDay(
      [...events, ...invitationsToEvents(invitations, (id) => keepDeclined.has(id)), ...(layerEvents ?? [])],
      day,
      (ev) => eventShownInAlltag(ev, eventPlaces, currentGroupId),
    );
  }, [events, invitations, keepDeclinedKey, day, layerEvents, eventPlaces]);
  const eventSections = useMemo((): TaskCardSection[] => {
    const keys: string[] = [];
    for (const inst of dayEvents) {
      const g = inst.source.groupId ? currentGroupId(inst.source.groupId) : null;
      if (g && !keys.includes(g)) keys.push(g);
    }
    if (keys.length === 0) return [];
    const names = new Map(loadPersistedChats().filter((c) => c.isGroup).map((c) => [c.id, c.name]));
    return [
      { key: "own", title: t("day.ownEventsHeading"), icon: "user" },
      ...keys.map((g) => ({ key: `g:${g}`, title: names.get(g) ?? t("kreis.areaGroupEvents"), icon: "users" as const })),
    ];
  }, [dayEvents, t]);

  const dayBirthdays = useMemo(() => getBirthdaysForDay(birthdays, day), [birthdays, day]);

  // Essensplan (5.61): Essen dieses Tages + Mahlzeit-Blöcke für den Slot-Picker.
  const dayMeals = useMemo(() => meals.filter((m) => m.date === day), [meals, day]);
  const mealBlocks = useMemo(
    () => timeBlocks.filter((b) => b.blockType === "meal"),
    [timeBlocks],
  );

  const todayIsoStr = toIsoDate(new Date());
  // 3634: what the task store holds and what a day leaves out — counts only (day probe).
  useEffect(() => {
    logShownOnce("day tasks shown", dayTasksShownText({ tasks, lists: taskLists.length, today: todayIsoStr }));
  }, [tasks, taskLists, todayIsoStr]);
  const isToday = day === todayIsoStr;
  // 2076 (0.1.68): what I withdrew and is not over there yet stays at its place
  // as a Nachklang — the cancelled appointment at its day, the withdrawn task
  // where it stood (its list, or the free tasks of the day it would show on),
  // the withdrawn list in the lists section.
  const echoes = useWithdrawalEchoes();
  const withdrawnEvents = useMemo(
    () => echoes.filter((e): e is ShownEcho<EventEcho> => e.object === "event" && e.date === day),
    [echoes, day],
  );
  const withdrawnTasks = useMemo(
    () => echoes.filter((e): e is ShownEcho<TaskEcho> => e.object === "task"),
    [echoes],
  );
  const withdrawnFreeTasks = useMemo(
    () => {
      const liveListIds = new Set(taskLists.map((l) => l.id));
      return withdrawnTasks.filter((e) => withdrawnFreeTaskStandsOn(e, day, todayIsoStr, liveListIds));
    },
    [withdrawnTasks, todayIsoStr, day, taskLists],
  );
  // Only the heads of lists that are really gone — a live list with that id
  // stands as itself.
  const withdrawnLists = useMemo(
    () => echoes.filter((e): e is ShownEcho<TaskListEcho> => e.object === "task-list" && !taskLists.some((l) => l.id === e.id)),
    [echoes, taskLists],
  );

  // Belohnung (5.60): Punkte + Wochen-Serie aus den erledigten Aufgaben
  // abgeleitet; vergangene Wochen sind festgeschrieben (`ledger`, 2944d #22).
  // Nur heute gezeigt — es ist ein laufender Gesamtstand, kein Tages-Wert.
  // `todayIsoStr` ist der lokale Heute-Tag.
  const rewardActivity = useMemo(() => rewardActivityByDay(tasks, myDeviceId), [tasks, myDeviceId]);
  const rewardStats = useMemo(
    () => computeReward(rewardActivity, rewardConfig.scheme, todayIsoStr, rewardConfig.ledger),
    [rewardActivity, rewardConfig, todayIsoStr],
  );
  // Abgeschlossene Wochen festschreiben (schreibt nur bei Änderung; das
  // REWARD_EVENT lädt `rewardConfig` dann neu).
  useEffect(() => {
    settleRewardWeeks(rewardActivity, todayIsoStr);
  }, [rewardActivity, todayIsoStr]);
  const rewardDescription = (() => {
    if (rewardStats.totalPoints === 0 && rewardStats.thisWeekActiveDays === 0) {
      return t("reward.emptyHint");
    }
    const parts: string[] = [];
    if (rewardConfig.scheme.weeklyBonus > 0) {
      parts.push(t("reward.weekProgress", {
        active: rewardStats.thisWeekActiveDays,
        goal: rewardStats.thisWeekGoalDays,
      }));
      if (rewardStats.weekStreak > 0) {
        parts.push(t("reward.streak", { count: rewardStats.weekStreak }));
      }
    }
    if (parts.length === 0 && rewardStats.todayCount > 0) {
      parts.push(t("reward.todayCount", { count: rewardStats.todayCount }));
    }
    return parts.join(" · ");
  })();

  // Wochenplan-Hilfe (5.63): Impuls in der Kachel — einmal pro Woche, solange die
  // Woche nicht behandelt ist und nicht ganz vergangen ist. `weekPlanTick` fließt
  // ein, damit markWeekHandled das Banner sofort ausblendet.
  const showWeekImpulse = useMemo(
    () => isWeekPlanImpulseDue(day, todayIsoStr),
    [day, todayIsoStr, weekPlanTick],
  );
  const handleWeekPlanLater = () => markWeekHandled(day);
  const handleWeekPlanStart = () => {
    markWeekHandled(day);
    setWeekPlanOpen(true);
  };

  // Container-Bubble-Refactor (1155c): liefert pro Tag **alle** relevanten Top-Level-
  // Aufgaben ohne `listId` — offen UND an diesem Tag erledigt — damit der Bubble-
  // Counter „X offen · Y insgesamt" beide Zahlen ausweisen kann.
  const dayTaskItems = useMemo(() => {
    const out: Task[] = [];
    for (const t of tasks) {
      if (t.listId || t.parentTaskId || t.recurrence) continue;
      // The owner who deselected themselves (5.66) never gets the master status
      // mirrored: done is when all members are done, on the last one's stamp (P8-4).
      const ownerOnly = ownerNotParticipating(t, myDeviceId, ownIds);
      const status = ownerOnly ? effectiveStatus(t, myDeviceId, ownIds) : t.status;
      if (status === "done") {
        // Erledigte hängen am ERLEDIGUNGSTAG — auf jedem Tag, nicht nur heute
        // (Forgejo #63: „wie die Termine", sonst verschwinden sie nach dem
        // Tageswechsel komplett aus der Ansicht). Erledigungs-Anker `completedAt`
        // (Rückfall `updatedAt` für Bestand) ist ein UTC-Zeitstempel — in lokales
        // Kalenderdatum umrechnen und gegen `day` (ebenfalls lokal via
        // `toIsoDate`) prüfen, statt die UTC-ISO-Zeichenkette zu schneiden.
        // Sonst fällt eine heute erledigte Aufgabe im Fenster, in dem lokales
        // Datum ≠ UTC-Datum ist, fälschlich aus dem Topf (Bug 174b).
        const doneStamp = ownerOnly
          ? (t.invitedMembers ?? []).map((m) => m.updatedAt).reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
          : t.completedAt ?? t.updatedAt;
        if (doneStamp) {
          if (toIsoDate(new Date(doneStamp)) === day) out.push(t);
        } else if (t.dueDate === day) {
          // Altbestand ganz ohne Zeitstempel: am dueDate zeigen statt nirgends.
          out.push(t);
        }
      } else if (isToday) {
        if (status === "open") {
          if (!t.dueDate || t.dueDate <= day) out.push(t);
        } else if (status === "snoozed") {
          if (t.snoozedUntil && t.snoozedUntil.slice(0, 10) <= day) out.push(t);
        }
      } else if (t.dueDate === day) {
        out.push(t);
      }
    }
    const recurring = expandTaskOccurrences(
      tasks.filter((t) => !t.parentTaskId && !t.listId),
      day,
      day,
    );
    // 5267x (Aras Q1141): a task taken in turns stands in Alltag only for the
    // one up — and for its creator; the others see it in „Gruppen-Aufgaben".
    out.push(...recurring.filter((occ) => {
      const id = parseTaskOccurrenceId(occ.id);
      const master = id ? tasks.find((t) => t.id === id.masterId) : undefined;
      if (!id || !master?.turns || !isContentLockedFor(master, myDeviceId)) return true;
      const turn = taskTurn(master, id.date);
      return !turn || isMineId(turn.up, myDeviceId, ownIds);
    }));

    // Sortierung nach Priorität (803): Offene zuerst, absteigend nach der
    // EFFEKTIVEN Priorität (Basis + „mit Prio"-Steigerung, siehe
    // `effectiveTaskPriority`); bei gleicher Priorität bleibt die bisherige
    // Reihenfolge (Array.sort ist stabil). Erledigte hängen dahinter in ihrer
    // bisherigen Reihenfolge — sie sind Historie des Tages (5.57), kein Fokus.
    // Vorkommen (`master@datum`) rechnen über den Master — das Vorkommen selbst
    // trägt weder `recurrence` noch `completedDates`.
    const prioById = new Map<string, number>();
    for (const item of out) {
      const masterId = parseTaskOccurrenceId(item.id)?.masterId;
      const master = masterId ? tasks.find((t) => t.id === masterId) : undefined;
      prioById.set(item.id, effectiveTaskPriority(master ?? item, todayIsoStr));
    }
    // Gleiche Done-Sicht wie Bubble-Zähler und Anzeige-Deckel (effectiveStatus:
    // bei geteilten Aufgaben zählt der eigene Mitglieder-Status).
    const isDoneItem = (item: Task) => effectiveStatus(item, myDeviceId, ownIds) === "done";
    const open = out.filter((item) => !isDoneItem(item));
    const done = out.filter((item) => isDoneItem(item));
    open.sort((a, b) => (prioById.get(b.id) ?? 0) - (prioById.get(a.id) ?? 0));
    return [...open, ...done];
  }, [tasks, day, isToday, todayIsoStr, myDeviceId, ownIds]);

  // 4698 (0.1.119): three kinds of task. Own ones stand in Alltag; group and
  // house tasks only by the stage the person set for that group / house
  // („Keine" · „Nur meine" · „Alle", default „Keine"), each under its name.
  const [taskPlaces, setTaskPlaces] = useState(loadTaskPlaces);
  useEffect(() => {
    const reload = () => setTaskPlaces(loadTaskPlaces());
    window.addEventListener(TASK_PLACES_EVENT, reload);
    return () => window.removeEventListener(TASK_PLACES_EVENT, reload);
  }, []);
  const alltagTasks = useMemo(() => {
    const masterOf = (item: Task) => {
      const id = parseTaskOccurrenceId(item.id)?.masterId ?? item.id;
      return tasks.find((tk) => tk.id === id) ?? item;
    };
    const groupNames = new Map(loadPersistedChats().filter((c) => c.isGroup).map((c) => [c.id, c.name]));
    const sectionOfId = new Map<string, string>();
    const groupKeys: string[] = [];
    const items: Task[] = [];
    for (const item of dayTaskItems) {
      const master = masterOf(item);
      if (!master.groupId) {
        sectionOfId.set(item.id, "own");
        items.push(item);
        continue;
      }
      const g = currentGroupId(master.groupId);
      const stage = taskPlaces.groups[g]?.stage ?? "none";
      if (stage === "none") continue;
      const members = master.invitedMembers ?? [];
      if (stage === "mine" && members.length > 0 && !ownEntryOf(master, myDeviceId, ownIds)) continue;
      const key = `g:${g}`;
      if (!groupKeys.includes(key)) groupKeys.push(key);
      sectionOfId.set(item.id, key);
      items.push(item);
    }
    const sections: TaskCardSection[] = [
      { key: "own", title: t("day.ownTasksHeading"), icon: "user" },
      ...groupKeys.map((key) => ({ key, title: groupNames.get(key.slice(2)) ?? t("kreis.areaGroupTasks"), icon: "users" as const })),
    ];
    // Houses: „Nur meine" = what is assigned to me (and still open), „Alle" = every open task of that house.
    const spaces = loadSpaces();
    const houses: { space: AggregatedRoomTask["space"]; items: AggregatedRoomTask[] }[] = [];
    const houseInList: Record<string, AggregatedRoomTask[]> = {};
    for (const space of spaces) {
      const stage = taskPlaces.houses[space.id]?.stage ?? "none";
      if (stage === "none") continue;
      const lite = { id: space.id, name: space.name, color: space.color, template: space.template };
      const list = stage === "mine"
        ? fromSpacesTasks.filter((e) => e.space.id === space.id)
        : loadRoomTasks(space.id).filter((task) => task.status !== "done").map((task) => ({ task, space: lite }));
      // 4894u: this device's own choices on a house task act as on a group
      // task — „Wartet auf …" holds it back until met, an own list takes it
      // into that list's card, its time block shows on the card.
      const own = loadRoomTaskOwn(space.id);
      const shown: AggregatedRoomTask[] = [];
      for (const e of list) {
        const mine = own[e.task.id];
        if (mine?.dependsOn?.length && !isTaskVisible({ id: e.task.id, dependsOn: mine.dependsOn } as Task, tasks, day, events)) continue;
        if (mine?.listId && taskLists.some((l) => l.id === mine.listId)) {
          (houseInList[mine.listId] ??= []).push(e);
          continue;
        }
        shown.push(e);
      }
      if (shown.length) houses.push({ space: lite, items: shown });
    }
    return { items, sections, sectionOf: (item: Task) => sectionOfId.get(item.id) ?? "own", houses, houseInList };
  }, [dayTaskItems, tasks, taskPlaces, myDeviceId, ownIds, fromSpacesTasks, t, taskLists, day, events]);
  const houseTaskCount = alltagTasks.houses.reduce((n, h) => n + h.items.length, 0);
  // 4894u: a house task's own time block (this device's choice) as the task card's pill.
  const houseBlockOf = (entry: AggregatedRoomTask) => {
    const id = loadRoomTaskOwn(entry.space.id)[entry.task.id]?.timeBlockId;
    const block = id ? timeBlockById.get(id) : undefined;
    return block ? <TimeBlockPill block={block} catalog={blockTypeCatalog} /> : null;
  };

  const refreshTasksAndLists = () => {
    setTasks(loadTasks());
    setTaskLists(loadTaskLists());
  };

  const handleUpdateTask = (id: string, patch: TaskEditorPatch) => {
    // Recurrence-Vorkommen-IDs (`master@date`) bearbeiten den Master.
    const occ = parseTaskOccurrenceId(id);
    const targetId = occ ? occ.masterId : id;
    const existing = tasks.find((t) => t.id === targetId);
    // Defense-in-depth (163b): eingeladene Aufgaben sind inhaltlich gesperrt.
    // Der Editor blendet Speichern bei readOnly aus — falls dieser Pfad trotzdem
    // erreicht wird, hier hart abbrechen, damit kein fremder Stand per LWW an
    // alle Mitglieder broadcastet wird. Status pflegt der Empfänger separat.
    if (existing && isContentLockedFor(existing, myDeviceId)) return;
    const memberIds = patch.invitedMemberIds ?? [];
    const previousIds = (existing?.invitedMembers ?? [])
      .filter((m) => !isMineId(m.deviceId, myDeviceId, ownIds))
      .map((m) => m.deviceId);
    const list = patch.listId
      ? taskLists.find((l) => l.id === patch.listId)
      : undefined;
    const inheritedIds = list?.invitedMembers
      ?.filter((m) => !isMineId(m.deviceId, myDeviceId, ownIds))
      .map((m) => m.deviceId) ?? [];
    const allMemberIds = Array.from(new Set([...memberIds, ...inheritedIds]));
    // Selbst-Teilnahme (5.66): der Schalter erscheint nur bei selbst gewählten
    // Mitgliedern. Fehlt seine Angabe, bleibt der bestehende Stand stehen — und
    // bei einer erst geerbten Mitgliedschaft entscheidet die Liste.
    const existingMembers = existing?.invitedMembers ?? [];
    const listMembers = list?.invitedMembers ?? [];
    const includeSelf = patch.includeSelf ?? (
      existingMembers.length > 0
        ? existingMembers.some((m) => isMineId(m.deviceId, myDeviceId, ownIds))
        : listMembers.length === 0 || listMembers.some((m) => isMineId(m.deviceId, myDeviceId, ownIds))
    );
    const invitedMembers = allMemberIds.length > 0
      ? buildInvitedMembers(allMemberIds, existing?.invitedMembers, includeSelf)
      : undefined;

    // 4115t: the viewers of a group task (one id per person, never invited).
    const viewers = patch.viewerIds?.length ? patch.viewerIds : undefined;
    const updated = updateTask(targetId, {
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      photos: patch.photos ? taskPhotoRefs(patch.photos) : existing?.photos,
      color: patch.color,
      reminder: patch.reminder,
      reminders: patch.reminders,
      recurrence: patch.recurrence,
      invitedMembers,
      invitedBy: invitedMembers || viewers ? (existing?.invitedBy ?? myDeviceId) : undefined,
      groupId: patch.groupId ?? existing?.groupId,
      viewers,
      dependsOn: patch.dependsOn === null ? undefined : patch.dependsOn,
      // 5267: a one-off task keeps the switch with its count („Wie oft am Tag").
      allowMultiTap: patch.recurrence || patch.timesPerDay ? patch.allowMultiTap : undefined,
      timesPerDay: patch.timesPerDay,
      dueTime: patch.dueTime,
      turns: patch.recurrence ? patch.turns : undefined,
      timeBlockId: patch.timeBlockId,
      priority: patch.priority,
      priorityEscalation: patch.recurrence ? patch.priorityEscalation : undefined,
      // Freigabe-Schalter (5.60): nur geteilt; wiederkehrend pro Vorkommen (11.24).
      requiresApproval:
        invitedMembers ? patch.requiresApproval : undefined,
    });
    setEditingTask(null);
    refreshTasksAndLists();

    // Inhalts-Edit an alle Eingeladenen broadcasten (1108d). Wir senden bewusst
    // immer an alle aktuellen Mitglieder, damit Bestand und Frische denselben
    // Stand sehen — Empfänger mergen via LWW über `updatedAt`.
    // 4115t: the viewers who are no member get it too, view only.
    const viewerIds = updated ? taskViewerTargets(updated, myDeviceId) : [];
    const reachedIds = [...(invitedMembers ? allMemberIds : []), ...viewerIds];
    if (updated && reachedIds.length > 0) {
      dispatchTaskInvites(updated, reachedIds);
    }
    // 4698: the photos after the task (new ones stored here first).
    if (updated) storeAndSendTaskPhotos(updated, patch.photos, reachedIds.filter((id) => !isMineId(id, myDeviceId, ownIds)), itemSpeakerOf(updated, myDeviceId));

    // 817g: Aus einer geteilten Aufgabe entfernte Mitglieder (vorher drin, jetzt
    // nicht mehr) bekommen ein `task_invite_revoke` mit origin 'removed' — bei
    // ihnen erscheint der Behalten/Löschen-Banner. Vorher erfuhr der
    // Rausgeworfene den Rauswurf nie (Diff-Logik war ungenutzt). Nur der Ersteller
    // wirft raus (Guard oben), `senderDeviceId` = das stabile Ersteller-Gerät.
    if (myDeviceId && existing?.invitedBy && isMineId(existing.invitedBy, myDeviceId, ownIds)) {
      // 4115t: an unticked viewer gets the same as a member taken out.
      const reachedBefore = [...previousIds, ...taskViewerTargets(existing, myDeviceId)];
      const removedIds = [...new Set(reachedBefore)].filter((id) => !reachedIds.includes(id));
      if (removedIds.length > 0) {
        const revokeMsg: TaskInviteRevokeMessage = {
          _t: 'task_invite_revoke',
          taskId: targetId,
          senderDeviceId: existing.invitedBy,
          origin: 'removed',
          deletedAt: new Date().toISOString(),
        };
        window.dispatchEvent(new CustomEvent('aregoland-send-task-invite-revoke', {
          detail: { msg: revokeMsg, recipientDeviceIds: removedIds },
        }));
      }
    }
  };

  const handleDeleteTaskFromEditor = (id: string) => {
    // Der Editor bearbeitet immer den Master (siehe handleUpdateTask) — also
    // löscht „Löschen" hier auch die ganze Serie. Mit der Vorkommen-ID würde
    // removeTask nur das Tages-Vorkommen abhaken und die Aufgabe käme wieder.
    const occ = parseTaskOccurrenceId(id);
    removeTask(occ ? occ.masterId : id);
    setEditingTask(null);
    refreshTasksAndLists();
  };

  const handleUpdateList = (id: string, patch: TaskListEditorPatch) => {
    // Defense-in-depth (163b): eingeladene Listen sind inhaltlich gesperrt — kein
    // Titel-/Mitglieder-Broadcast durch einen Empfänger (LWW). Item-Status pflegt
    // der Empfänger separat über broadcastListItemStatus.
    const existingList = taskLists.find((l) => l.id === id);
    if (existingList && isContentLockedFor(existingList, myDeviceId)) return;
    // 4115t: the group it was made in, and its viewers (view only).
    const afterTitle = updateTaskList(id, {
      title: patch.title,
      ...(patch.groupId ? { groupId: patch.groupId } : {}),
      viewers: patch.viewerIds?.length ? patch.viewerIds : undefined,
    });
    const memberIds = patch.invitedMemberIds ?? [];
    const listViewerIds = afterTitle && myDeviceId
      ? taskViewerTargets({ ...afterTitle, invitedMembers: memberIds.map((deviceId) => ({ deviceId, name: "", role: "editor" as const })) }, myDeviceId)
      : [];
    // 4115t: unticked viewers who are no member now hear of it as a member
    // taken out does.
    const viewersBefore = existingList && myDeviceId ? taskViewerTargets(existingList, myDeviceId) : [];
    const goneViewers = viewersBefore.filter((v) => !listViewerIds.includes(v) && !memberIds.includes(v));
    const listSender = existingList && myDeviceId ? itemSpeakerOf(existingList, myDeviceId) : myDeviceId;
    if (goneViewers.length > 0 && listSender) {
      const revoke: TaskListInviteRevokeMessage = {
        _t: 'task_list_invite_revoke',
        listId: id,
        senderDeviceId: existingList?.invitedBy ?? listSender,
        origin: 'removed',
        deletedAt: new Date().toISOString(),
      };
      window.dispatchEvent(new CustomEvent('aregoland-send-task-list-invite-revoke', {
        detail: { msg: revoke, recipientDeviceIds: goneViewers },
      }));
    }
    if ((memberIds.length > 0 || listViewerIds.length > 0) && myDeviceId) {
      const members: TaskListInvitedMember[] = [];
      // Selbst-Teilnahme (5.66): abwählen entfernt meine eigene Mitglieds-Zeile,
      // anwählen fügt sie wieder ein. Urheber (`invitedBy`) bleibe ich.
      if (patch.includeSelf !== false) {
        // Meine Zeile behält die Kennung, unter der sie steht (2944 e5 — evtl.
        // die meines anderen Geräts), statt eine zweite für mich anzulegen.
        const ownRow = existingList?.invitedMembers?.find((m) => isMineId(m.deviceId, myDeviceId, ownIds));
        members.push({ deviceId: ownRow?.deviceId ?? myDeviceId, name: myName, role: 'editor' });
      }
      for (const memberId of memberIds) {
        if (isMineId(memberId, myDeviceId, ownIds)) continue;
        const c = contactPicker.find((cp) => cp.deviceId === memberId);
        // 1101a: Auflösung statt des Geräte-ID-Anfangs. Diese Zeile reist mit
        // der Einladung an alle Listen-Mitglieder — der Anfang einer Geräte-ID
        // stand dort sonst dauerhaft als „Name" (und damit in jeder Anzeige).
        // Die Kaskade endet bei AL-ID bzw. Platzhalter, und `resolvePeerName`
        // hält meinen rein lokalen Spitznamen aus dem Versand raus.
        // 1187: ein Kontakt ohne Namen liefert den leeren String — der fällt
        // in `resolvePeerName` auf die Auflösung.
        members.push({ deviceId: memberId, name: resolvePeerName(memberId, c?.displayName), role: 'editor' });
      }
      // 4115t: only viewers — the list keeps no member row of mine either.
      const updatedList = setListMembers(id, memberIds.length > 0 ? members : []);
      const listMe = existingList ? itemSpeakerOf(existingList, myDeviceId) : myDeviceId; // 3301 (H5c)
      const listMsg: TaskListInviteMessage = {
        _t: 'task_list_invite',
        listId: id,
        senderDeviceId: listMe,
        senderName: listMe === myDeviceId ? myName : ownShareableNameAs(listMe),
        list: updatedList ?? {
          id, title: patch.title, items: [], createdAt: new Date().toISOString(),
          invitedMembers: members, invitedBy: myDeviceId,
        },
      };
      const recipientIds = [...memberIds.filter((rid) => !isMineId(rid, myDeviceId, ownIds)), ...listViewerIds];
      window.dispatchEvent(new CustomEvent('aregoland-send-task-list-invite', {
        detail: { msg: listMsg, recipientDeviceIds: recipientIds },
      }));
    } else if (myDeviceId) {
      // Keine Mitglieder mehr — Listen-Mitglieder leeren.
      setListMembers(id, []);
    }
    setEditingList(null);
    setTaskLists(loadTaskLists());
  };

  const handleDeleteListFromEditor = (id: string) => {
    removeTaskList(id);
    setEditingList(null);
    refreshTasksAndLists();
  };

  // Banner-Entscheidung auf einer zurückgezogenen Liste (817b): Behalten =
  // eigene, entkoppelte Kopie; Löschen = lokal weg (Tombstone gegen Nachzügler).
  const handleKeepRevokedList = (id: string) => {
    keepRevokedList(id);
    refreshTasksAndLists();
  };

  const handleDeleteRevokedList = (id: string) => {
    deleteRevokedList(id);
    refreshTasksAndLists();
  };

  // Banner-Entscheidung auf einer zurückgezogenen Aufgabe (817g) — analog Listen.
  const handleKeepRevokedTask = (id: string) => {
    keepRevokedTask(id);
    refreshTasksAndLists();
  };

  const handleDeleteRevokedTask = (id: string) => {
    deleteRevokedTask(id);
    refreshTasksAndLists();
  };

  /** Editor öffnen — Vorkommen-IDs werden zum Master aufgelöst. */
  const handleOpenItemEditor = (task: Task) => {
    const occ = parseTaskOccurrenceId(task.id);
    const target = (occ && tasks.find((t) => t.id === occ.masterId)) || task;
    // 4873aj: another task in place of an open one with unsaved input — ask first.
    if (editingTask && editingTask.id !== target.id && guardReplace) {
      guardReplace(["task"], () => setEditingTask(target));
      return;
    }
    setEditingTask(target);
  };

  // 5261: the report sheet and the owner's decision of a confirmation task —
  // the same ones a group's task card uses (useTaskApprovalActions).
  const approvalActions = useTaskApprovalActions({ myDeviceId, myName, ownIds, todayIsoStr, refresh: refreshTasksAndLists });
  const handleSubmitApprovalReport = (task: Task, photo: ApprovalPhoto | null, occDate?: string) => {
    setReportingTask(null);
    approvalActions.submitReport(task, photo, occDate);
  };
  const handleApprovalDecision = (
    task: Task,
    member: TaskInvitedMember,
    decision: 'approved' | 'rejected',
    rejectText?: string,
    occDate?: string,
  ) => {
    setDecidingApproval(null);
    approvalActions.decide(task, member, decision, rejectText, occDate);
  };

  // 4698: the task card's buttons — one source for Alltag and the group (card 0.1.119).
  const {
    handleToggleItem,
    handleIncrementCounter,
    handleDecrementCounter,
    handleSnoozeItem,
    handleCancelItem,
    handleReopenItem,
  } = useTaskCardActions({
    tasks,
    taskLists,
    myDeviceId,
    myName,
    ownIds,
    todayIsoStr,
    refresh: refreshTasksAndLists,
    onReport: setReportingTask,
  });

  const handleAddListItem = (listId: string, title: string) => {
    const list = taskLists.find((l) => l.id === listId);
    // 4115t: a viewer adds nothing to a list it only looks at.
    if (taskViewOnly(list)) return undefined;
    const inheritedIds = list?.invitedMembers
      ?.filter((m) => !isMineId(m.deviceId, myDeviceId, ownIds))
      .map((m) => m.deviceId) ?? [];
    // Selbst-Teilnahme (5.66): der Eintrag erbt die Liste — wer sich aus ihr
    // ausgetragen hat, steht auch in ihren neuen Einträgen nicht als Erlediger.
    const includeSelf = !list?.invitedMembers?.length
      || list.invitedMembers.some((m) => isMineId(m.deviceId, myDeviceId, ownIds));
    const invitedMembers = inheritedIds.length > 0
      ? buildInvitedMembers(inheritedIds, undefined, includeSelf)
      : undefined;
    // 4115t: an entry of a group list is seen by the list's viewers too.
    const viewers = list?.viewers?.length ? list.viewers : undefined;
    const created = addTask({
      title,
      listId,
      invitedMembers,
      invitedBy: invitedMembers || viewers ? myDeviceId : undefined,
      ...(list?.groupId ? { groupId: list.groupId } : {}),
      ...(viewers ? { viewers } : {}),
    });
    refreshTasksAndLists();
    const reached = [...(invitedMembers ? inheritedIds : []), ...taskViewerTargets(created, myDeviceId)];
    if (reached.length > 0) dispatchTaskInvites(created, reached);
    return created;
  };

  // Schnell-Anlage aus dem Blocker-Picker (805): „Hammer bei Bauhaus" landet
  // als Eintrag in der Ziel-Liste (mit Mitglieder-Vererbung geteilter Listen,
  // gleicher Pfad wie „+ Eintrag") bzw. als freistehende Aufgabe — und der
  // Editor verknüpft ihn als Blocker der gerade bearbeiteten Aufgabe.
  const handleCreateBlockerTask = (draft: { title: string; listId?: string }) => {
    if (draft.listId) return handleAddListItem(draft.listId, draft.title);
    const created = addTask({ title: draft.title });
    refreshTasksAndLists();
    return created;
  };

  /**
   * 1158c — Status-Aktion auf eine RoomTask aus der „Aus Räumen"-Sektion.
   * Mutiert lokal über `updateRoomTask` und feuert Fan-Out via App.tsx-Listener
   * (`aregoland-send-room-task-upsert`). Optionaler Begründungs-Kommentar wird
   * als RoomTaskComment angehängt und ebenfalls fan-outed. Zum Schluss wird
   * `aregoland:room-tasks-changed` dispatched, damit Aggregator und ggf.
   * geöffnete Raum-Sektionen sich auffrischen.
   *
   * 1172b — bei `done` auf einer wiederkehrenden Aufgabe rückt
   * `completeRoomTaskOccurrence` `dueDate` auf das nächste Vorkommen vor;
   * die Serie bleibt damit `open` und erscheint sofort wieder im Alltag.
   */
  const handleRoomTaskStatusChange = useCallback(
    (
      spaceId: string,
      taskId: string,
      next: RoomTaskStatus,
      reason?: string,
    ) => {
      let updated;
      if (next === "done") {
        // 1172c: Vor dem Vorrücken die alte Task lesen, damit `rewardPoints`
        // und `assignedTo` für die Punkte-Gutschrift verfügbar sind. Beim
        // Recurrence-Advance bleiben beide Felder erhalten, beim einfachen
        // `done` ebenfalls — wir lesen `prev` trotzdem, um den Pfad symmetrisch
        // zum Raum-Tab (`RoomTaskManagerSection.handleStatusChange`) zu halten.
        const prev = getRoomTask(spaceId, taskId);
        const result = completeRoomTaskOccurrence(spaceId, taskId);
        updated = result?.task;
        // 6.34a: `result.awarded` ist false beim Reopen-Zyklus (Vorkommen
        // wurde schon einmal gutgeschrieben) — dann keine Doppel-Vergabe.
        if (result?.awarded && prev?.rewardPoints && prev.assignedTo.length > 0) {
          awardRoomTaskCompletion(spaceId, prev.assignedTo, prev.rewardPoints, result.occurrenceId);
        }
      } else {
        updated = updateRoomTask(spaceId, taskId, { status: next });
      }
      if (!updated) return;
      // 1158e: visibility-aware Split — bei Nachweis-Restriction reisen
      // proofAttachment-Felder nur zu Aufgabensteller + Zugewiesenen.
      fanOutRoomTaskUpsert(spaceId, updated);
      const recipients = loadRoomMemberIds(spaceId);
      if (reason && reason.trim().length > 0 && myDeviceId) {
        const comment = addRoomTaskComment(spaceId, {
          roomTaskId: taskId,
          authorId: hausDeviceId(spaceId) ?? myDeviceId, // 3301 (H5c): as the identity this Haus knows
          text: reason.trim(),
        });
        window.dispatchEvent(
          new CustomEvent("aregoland-send-room-task-comment", {
            detail: {
              msg: { _t: "room_task_comment", spaceId, comment },
              recipientDeviceIds: recipients,
            },
          }),
        );
      }
      window.dispatchEvent(
        new CustomEvent("aregoland:room-tasks-changed", {
          detail: { spaceId, taskId, kind: "upsert" },
        }),
      );
      setFromSpacesTasks(loadMyAssignedRoomTasks(myDeviceId));
      setChildrenTaskBundles(loadChildrenAssignedRoomTasks(myDeviceId));
    },
    [myDeviceId],
  );

  /** Map aller Sub-Aufgaben (parentTaskId → Liste der Subs). Wird einmal pro
   *  Render aus dem flachen Tasks-Array abgeleitet, damit jeder ItemRow die
   *  Subs seines Items in O(1) findet. */
  const subsByParentId = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.parentTaskId) continue;
      const list = map.get(t.parentTaskId);
      if (list) list.push(t);
      else map.set(t.parentTaskId, [t]);
    }
    return map;
  }, [tasks]);

  return (
    <OpenTaskContext.Provider value={editingTask?.id ?? editingList?.id ?? openEventId ?? null}>
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 pb-24">
        {/* Wochenplan-Hilfe (5.63): Impuls in der Kachel — einmal pro Woche, oben
            angesetzt. Öffnet den geführten Dialog oder legt sich bis nächste
            Woche weg. */}
        {showWeekImpulse && layout.weekPlan && (
          <WeekPlanImpulse onStart={handleWeekPlanStart} onLater={handleWeekPlanLater} />
        )}
        {/* „Mahlzeiten teilen" (0.1.106): someone's meals as a suggestion for my blocks. */}
        <MealSuggestionCards />
        {/* Belohnung (5.60): laufender Gesamtstand (Punkte + Wochen-Serie) —
            nur heute, denn es ist kein Tages-Wert. Abgeleitet aus den erledigten
            Aufgaben, keine Popup-Effekte (ruhige Status-Karte, amber = Belohnung). */}
        {isToday && rewardConfig.enabled && (
          <StatusCard
            tone="warning"
            icon={<Award size={20} />}
            title={t("reward.points", { count: rewardStats.totalPoints })}
            description={rewardDescription || undefined}
          />
        )}
        {/* Anlege-Muster (0 App Modul 0.4): Neu anlegen läuft über einen
            „+ hinzufügen"-Knopf. Er sitzt IN der zuklappbaren Sektion, damit er
            beim Zuklappen mit deren Inhalt verschwindet (Support #67). Der Stift
            bleibt reserviert fürs Bearbeiten (Forgejo #53). */}
        {/* Die Karten in der Reihenfolge und im Zustand aus Einstellungen →
            Alltag → Tagesansicht (3300e): „Aus" fehlt, „Zu"/„Offen" ist der
            Anfangs-Zustand. */}
        {(() => {
          const cards: Record<DayCardKey, React.ReactNode> = {
            events: (
                <EventsSection
                  events={dayEvents}
                  sections={eventSections}
                  withdrawn={withdrawnEvents}
                  birthdays={dayBirthdays}
                  day={day}
                  onOpenEvent={onOpenEvent}
                  onCreateEvent={onCreateEvent}
                  defaultOpen={layout.cards.events === "open"}
                />
            ),
            meals: (
                <MealsSection
                  day={day}
                  meals={dayMeals}
                  recipes={recipes}
                  mealBlocks={mealBlocks}
                  timeBlockById={timeBlockById}
                  defaultOpen={layout.cards.meals === "open"}
                  cooking={layout.cooking}
                />
            ),
            // 4698 (0.1.119): house tasks are no card of their own any more —
            // they stand in „Aufgaben" under the house's name, by its stage.
            fromSpaces: null,
            children: childrenTaskBundles.length > 0 ? (
              <>
                {childrenTaskBundles.map((bundle) => (
                  <ChildFromSpacesSection
                    key={bundle.child.childId}
                    bundle={bundle}
                    onOpenSpaceTasks={onOpenSpaceTasks}
                    defaultOpen={layout.cards.children === "open"}
                  />
                ))}
              </>
            ) : null,
            tasks: (
                <ContainerBubble
                  kind="freestanding"
                  title={t('day.freestandingTasksTitle')}
                  icon={<CheckSquare size={18} className="text-accent" />}
                  items={alltagTasks.items}
                  withdrawnTasks={withdrawnFreeTasks}
                  // 4698 (0.1.119): the list is as high as „Aufgaben auf einmal"
                  // cards without photos (Einstellungen › Alltag › Eigene
                  // Aufgaben); the rest scrolls inside the card.
                  atOnce={taskPlaces.alltagAtOnce ?? TASKS_AT_ONCE_DEFAULT}
                  sections={alltagTasks.sections}
                  sectionOf={alltagTasks.sectionOf}
                  extraOpen={houseTaskCount}
                  extraTotal={houseTaskCount}
                  afterCards={alltagTasks.houses.map((h) => (
                    <Fragment key={`house-${h.space.id}`}>
                      <TaskSectionHeading section={{ key: `h:${h.space.id}`, title: h.space.name, icon: "home" }} />
                      <FromSpacesSection
                        bare
                        items={h.items}
                        myDeviceId={myDeviceId}
                        onOpenSpaceTasks={onOpenSpaceTasks}
                        onStatusChange={handleRoomTaskStatusChange}
                        blockOf={houseBlockOf}
                        defaultOpen
                      />
                    </Fragment>
                  ))}
                  revealItemId={revealTaskId}
                  allTasks={tasks}
                  calendarEvents={events}
                  subsByParentId={subsByParentId}
                  timeBlockById={timeBlockById}
                  blockTypeCatalog={blockTypeCatalog}
                  myDeviceId={myDeviceId}
                  myName={myName}
                  day={day}
                  todayIso={todayIsoStr}
                  onToggleItem={handleToggleItem}
                  onIncrementCounter={handleIncrementCounter}
                  onDecrementCounter={handleDecrementCounter}
                  onSnoozeItem={handleSnoozeItem}
                  onOpenItem={handleOpenItemEditor}
                  onOpenApproval={(task, member, occDate) => setDecidingApproval({ task, member, occDate })}
                  onKeepRevokedTask={handleKeepRevokedTask}
                  onDeleteRevokedTask={handleDeleteRevokedTask}
                  onCreateEntry={onCreateTask}
                  createEntryLabel={t('day.taskNew')}
                  defaultOpen={layout.cards.tasks === "open"}
                  cardMode
                  onReopenItem={handleReopenItem}
                  onCancelItem={handleCancelItem}
                />
            ),
            lists: (
                <ListsSection count={taskLists.length + (shoppingShown ? 1 + profileShoppingScopes.length : 0)} withdrawnCount={withdrawnLists.length} onCreateList={onCreateList} defaultOpen={layout.cards.lists === "open"}>
                  {/* Die Einkaufsliste ist eine Listen-Art (3240u, 3300b). */}
                  {shoppingShown && <ShoppingListBlock myDeviceId={myDeviceId} />}
                  {/* 3301 (H5c): a profile's own household list beside it. */}
                  {shoppingShown && profileShoppingScopes.map((sc) => <ShoppingListBlock key={sc} myDeviceId={myDeviceId} scope={sc} />)}
                  {taskLists.map((list) => (
                  <ContainerBubble
                    key={list.id}
                    nested
                    kind="list"
                    list={list}
                    title={list.title}
                    icon={<ListChecks size={18} className="text-warning" />}
                    items={[
                      // Nicht-wiederkehrende Listen-Items zeigen wir tag-unabhängig (eine
                      // Liste ist eine persistente Sammlung). Wiederkehrende werden — wie
                      // im freistehenden Topf — zu Vorkommen für `day` expandiert, sonst
                      // erscheint der Serien-Master roh und ein Tap läuft an Nicht-Serien-
                      // tagen in den markTaskDone-Guard (Häkchen reagiert nicht, 174c).
                      ...tasks.filter(
                        (t) => t.listId === list.id && !t.parentTaskId && !t.recurrence,
                      ),
                      ...expandTaskOccurrences(
                        tasks.filter((t) => t.listId === list.id && !t.parentTaskId),
                        day,
                        day,
                      ),
                    ]}
                    allTasks={tasks}
                    calendarEvents={events}
                    subsByParentId={subsByParentId}
                    timeBlockById={timeBlockById}
                    blockTypeCatalog={blockTypeCatalog}
                    myDeviceId={myDeviceId}
                    myName={myName}
                    day={day}
                    todayIso={todayIsoStr}
                    onToggleItem={handleToggleItem}
                    onIncrementCounter={handleIncrementCounter}
                    onDecrementCounter={handleDecrementCounter}
                    onSnoozeItem={handleSnoozeItem}
                    onOpenItem={handleOpenItemEditor}
                    onOpenApproval={(task, member, occDate) => setDecidingApproval({ task, member, occDate })}
                    // Withdrawn (removed me / deleted): its members are still on it until
                    // „Behalten"/„Löschen", so a new entry would reach them as a fresh
                    // share question — no add row, no editor there (P8-6).
                    // 4115t: a list I only look at has no add row either.
                    onAddItem={list.revoked || taskViewOnly(list) ? undefined : (title) => handleAddListItem(list.id, title)}
                    withdrawnTasks={withdrawnTasks.filter((e) => e.listId === list.id)}
                    // 4894u: house tasks this device put into the list.
                    // 5432: counted in the list's head as „Aufgaben" counts its
                    // house tasks — every one handed in here is open.
                    extraOpen={alltagTasks.houseInList[list.id]?.length ?? 0}
                    extraTotal={alltagTasks.houseInList[list.id]?.length ?? 0}
                    afterCards={alltagTasks.houseInList[list.id]?.length ? (
                      <FromSpacesSection
                        bare
                        items={alltagTasks.houseInList[list.id]}
                        myDeviceId={myDeviceId}
                        onOpenSpaceTasks={onOpenSpaceTasks}
                        onStatusChange={handleRoomTaskStatusChange}
                        blockOf={houseBlockOf}
                        defaultOpen
                      />
                    ) : undefined}
                    onOpenEditContainer={list.revoked ? undefined : () => {
                      if (editingList && editingList.id !== list.id && guardReplace) guardReplace(["list"], () => setEditingList(list));
                      else setEditingList(list);
                    }}
                    editOpen={editingList?.id === list.id}
                    onKeepRevoked={() => handleKeepRevokedList(list.id)}
                    onDeleteRevoked={() => handleDeleteRevokedList(list.id)}
                    onKeepRevokedTask={handleKeepRevokedTask}
                    onDeleteRevokedTask={handleDeleteRevokedTask}
                    miniChatDeepLink={miniChatDeepLink}
                    onMiniChatDeepLinkConsumed={onMiniChatDeepLinkConsumed}
                    onOpenContainerChat={onOpenContainerChat}
                    contacts={contactPicker}
                  />
                  ))}
                  {withdrawnLists.map((echo) => <WithdrawnListHead key={`withdrawn-list-${echo.id}`} echo={echo} />)}
                </ListsSection>
            ),
          };
          const shown = layout.order.filter((key) => layout.cards[key] !== "off");
          if (shown.length === 0) {
            return (
              <NoticeBox tone="info">
                <p>{t("day.allCardsOff")}</p>
                {onOpenDaySettings && (
                  <Button variant="secondary" size="sm" className="mt-2" onClick={onOpenDaySettings}>
                    {t("day.allCardsOffOpen")}
                  </Button>
                )}
              </NoticeBox>
            );
          }
          return shown.map((key) => <Fragment key={key}>{cards[key]}</Fragment>);
        })()}
      </div>

      {/* Wochenplan-Hilfe (5.63): die geführte Seite (0.1.124, 5812) — über
          `open` gesteuert (hängt per Portal am Dokument), darum außerhalb der
          AnimatePresence-Gruppe. */}
      <WeekPlanDialog
        open={weekPlanOpen}
        onClose={() => setWeekPlanOpen(false)}
        day={day}
        timeBlocks={timeBlocks}
        blockTypeCatalog={blockTypeCatalog}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <AnimatePresence>
        {editingTask && (
          <TaskEditorModal
            // 4873n/aj: beside the day view another task can replace this one — a fresh page for it.
            key={editingTask.id}
            initial={editingTask}
            lists={taskLists}
            timeBlocks={timeBlocks}
            myDeviceId={myDeviceId}
            contacts={groupPicker(editingTask.groupId)?.contacts ?? contactPicker}
            peopleHint={groupPicker(editingTask.groupId)?.hint ?? t("day.peopleFromContacts")}
            samePerson={contactPeople.samePerson}
            allTasks={tasks}
            calendarEvents={events}
            onCreateBlockerTask={handleCreateBlockerTask}
            onCreateTaskList={onCreateTaskList}
            onCreateTimeBlock={onCreateTimeBlock}
            onAddSubtask={(title) => {
              const occ = parseTaskOccurrenceId(editingTask.id);
              const parentId = occ ? occ.masterId : editingTask.id;
              addTask({ title, parentTaskId: parentId });
              refreshTasksAndLists();
            }}
            onOpenSubtask={(sub) => setEditingTask(sub)}
            readOnly={isContentLockedFor(editingTask, myDeviceId)}
            onOpenProfile={onOpenProfile}
            onOpenQRCode={onOpenQRCode}
            onOpenSettings={onOpenSettings}
            onOpenHelp={onOpenHelp}
            onSave={(patch) => handleUpdateTask(editingTask.id, patch)}
            onSaveAsNew={onCreateTaskFrom ? (patch) => { onCreateTaskFrom(patch); setEditingTask(null); } : undefined}
            onDelete={() => handleDeleteTaskFromEditor(editingTask.id)}
            onClose={() => setEditingTask(null)}
          />
        )}
        {editingList && (
          <TaskListEditorModal
            key={editingList.id}
            initial={editingList}
            myDeviceId={myDeviceId}
            contacts={contactPicker}
            samePerson={contactPeople.samePerson}
            readOnly={isContentLockedFor(editingList, myDeviceId)}
            onOpenProfile={onOpenProfile}
            onOpenQRCode={onOpenQRCode}
            onOpenSettings={onOpenSettings}
            onOpenHelp={onOpenHelp}
            onSave={(patch) => handleUpdateList(editingList.id, patch)}
            onDelete={() => handleDeleteListFromEditor(editingList.id)}
            onClose={() => setEditingList(null)}
          />
        )}
        {/* Freigabe-Aufgaben (5.60): Erledigung melden (Mitglied) … */}
        {reportingTask && (
          <TaskApprovalReportDialog
            task={reportingTask.task}
            onSubmit={(photo) => handleSubmitApprovalReport(reportingTask.task, photo, reportingTask.occDate)}
            onClose={() => setReportingTask(null)}
          />
        )}
        {/* … und Meldung prüfen (Urheber). */}
        {decidingApproval && (
          <TaskApprovalDecideDialog
            task={decidingApproval.task}
            member={decidingApproval.member}
            onApprove={() =>
              handleApprovalDecision(decidingApproval.task, decidingApproval.member, 'approved', undefined, decidingApproval.occDate)}
            onReject={(text) =>
              handleApprovalDecision(decidingApproval.task, decidingApproval.member, 'rejected', text, decidingApproval.occDate)}
            onClose={() => setDecidingApproval(null)}
          />
        )}
      </AnimatePresence>

    </div>
    </OpenTaskContext.Provider>
  );
}

/**
 * Termine-Sektion als Akkordeon-Bubble — gleiche Container-Darstellung wie die
 * Aufgaben- und Listen-Bubbles (5.50), damit alle drei Sektionen im Alltag-Tab
 * einheitlich aussehen (Aufgabe 474). Header: Icon + Titel + Anzahl-Zeile +
 * aufklappbarer Body + optionaler Stift (öffnet den Termine-Manager).
 * Default-Zustand und das Setting-Nachziehen verhalten sich identisch zu
 * `ContainerBubble`.
 */
function EventsSection({
  day,
  events,
  sections,
  withdrawn,
  birthdays,
  onOpenEvent,
  onCreateEvent,
  defaultOpen,
}: {
  /** Settings → Alltag → Tagesansicht: „Offen" or „Zu" (3300e). */
  defaultOpen: boolean;
  /** Der angezeigte Tag (YYYY-MM-DD) — für das Alter am Geburtstag. */
  day: string;
  events: DayEventInstance[];
  /**
   * 4699: „Eigene Termine" and one heading per group whose appointments stand
   * here (by its stage) — empty while there is none of a group.
   */
  sections: TaskCardSection[];
  /** 2076: cancelled appointments of this day whose cancellation is on its way. */
  withdrawn: ShownEcho<EventEcho>[];
  birthdays: CalendarBirthday[];
  onOpenEvent: (displayEv: CalendarEvent) => void;
  onCreateEvent?: () => void;
}) {
  const openTaskId = useContext(OpenTaskContext);
  const { t } = useTranslation();
  const empty = events.length === 0 && birthdays.length === 0 && withdrawn.length === 0;
  const count = events.length + birthdays.length;

  const [expanded, handleAccordionToggle] = useCardOpen(defaultOpen);

  return (
    <CollapsibleSection
      variant="card"
      title={t("day.eventsTitle")}
      subtitle={t("day.eventsCount", { count })}
      leading={<CalendarDays size={18} className="text-icon-violet" aria-hidden="true" />}
      isOpen={expanded}
      onToggle={handleAccordionToggle}
    >
            <div className="px-2 py-2 space-y-1">
              {birthdays.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center gap-3 px-4 py-3 bg-icon-pink-soft border border-icon-pink/30 rounded-2xl"
                >
                  <div className="p-2 bg-icon-pink-soft rounded-xl text-icon-pink">
                    <Cake size={18} aria-hidden="true" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-fg truncate">{b.name}</div>
                    <div className="text-xs text-icon-pink">
                      {ageOn(b, day) > 0 ? t("day.birthdayAge", { age: ageOn(b, day) }) : t("day.birthdayToday")}
                    </div>
                  </div>
                </div>
              ))}
              {(() => {
                const eventRow = (inst: DayEventInstance) => (
                <button
                  key={inst.id}
                  onClick={() => onOpenEvent({ ...inst.source, date: inst.occurrenceDate })}
                  aria-current={openTaskId === inst.source.id ? "true" : undefined}
                  className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-2 border rounded-2xl text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${openTaskId === inst.source.id ? "bg-surface-2 border-accent" : "bg-surface border-line"}`}
                >
                  <div
                    className={`w-1 self-stretch min-h-10 rounded-full shrink-0 ${eventColorSurface(inst.source.color).className}`}
                    style={eventColorSurface(inst.source.color).style}
                  />
                  <div className="flex-1 min-w-0">
                    {/* 4927 (Q794): the name is never cut, the time says until
                        when („17:00 – 18:00", as in the opened appointment),
                        and a place stands below when one is set. */}
                    <div className="text-sm font-semibold text-fg break-words">{inst.source.title}</div>
                    <div className="text-xs text-fg-muted flex items-center gap-1.5 tabular-nums">
                      <Clock size={12} aria-hidden="true" />
                      {inst.duration === "allday" ? t("day.allDay") : `${inst.startTime} – ${inst.endTime}`}
                    </div>
                    {inst.source.address?.trim() && (
                      <div className="text-xs text-fg-muted break-words">📍 {inst.source.address.trim()}</div>
                    )}
                  </div>
                </button>);
                if (sections.length === 0) return events.map(eventRow);
                // 4699: own ones first under „Eigene Termine", then each group under its name.
                const sectionOf = (inst: DayEventInstance) => (inst.source.groupId ? `g:${currentGroupId(inst.source.groupId)}` : "own");
                return sections.flatMap((sec) => {
                  const rows = events.filter((inst) => sectionOf(inst) === sec.key);
                  if (rows.length === 0 && sec.key !== "own") return [];
                  return [<TaskSectionHeading key={`evsec-${sec.key}`} section={sec} />, ...rows.map(eventRow)];
                });
              })()}
              {withdrawn.map((echo) => (
                <WithdrawnEventRow
                  key={`withdrawn-${echo.id}`}
                  echo={echo}
                  // The calendar opens the Nachklang card for this id prefix.
                  onOpen={() => onOpenEvent({
                    id: `withdrawn-event:${echo.id}`,
                    title: echo.title,
                    date: echo.date,
                    startTime: echo.startTime,
                    duration: echo.duration,
                    reminder: "none",
                    color: "",
                  })}
                />
              ))}
              {empty && (
                <div className="text-sm text-fg-muted italic px-2 py-2">
                  {t("day.eventsEmpty")}
                </div>
              )}
              {onCreateEvent && (
                <AddEntryButton label={t("day.eventNew")} onClick={onCreateEvent} />
              )}
            </div>
    </CollapsibleSection>
  );
}

/**
 * Das Alter, das an diesem (angezeigten) Tag erreicht wird — vom Jahr des
 * ANGEZEIGTEN Tages aus, nicht vom heutigen (2944b #20: wer in den Dezember des
 * Vorjahrs blätterte, sah das Alter von heute). 0 ohne Geburtsjahr oder am Tag
 * der Geburt selbst; nie negativ.
 */
function ageOn(b: CalendarBirthday, day: string): number {
  if (!b.year) return 0;
  return Math.max(0, Number(day.slice(0, 4)) - b.year);
}

/**
 * Essensplan-Sektion (5.61) — Akkordeon-Bubble wie EventsSection: zeigt das Essen
 * dieses Tages („Mittwoch Spaghetti") und legt inline neues an. Der Name kann
 * frei getippt werden (kein Kochbuch-Vorlauf nötig); tippt/wählt man einen
 * bestehenden Rezept-Namen, wird das Rezept verknüpft. Ein optionaler
 * Mahlzeit-Slot (Zeitblock vom Typ „Essen", 5.58) legt das Essen in eine
 * Mahlzeit.
 */
function MealsSection({
  day,
  meals,
  recipes,
  mealBlocks,
  timeBlockById,
  defaultOpen,
  cooking,
}: {
  defaultOpen: boolean;
  day: string;
  meals: MealPlanEntry[];
  recipes: Recipe[];
  mealBlocks: TimeBlock[];
  timeBlockById: Map<string, TimeBlock>;
  /** Einstellungen › Alltag › Kochen (0.1.106): on = this card is the day of Kochen's Wochenplan. */
  cooking: DayCooking;
}) {
  const { t } = useTranslation();
  const count = meals.length;
  const [cookingSettings, setCookingSettings] = useState(() => loadCookingSettings());
  useEffect(() => {
    const reload = () => setCookingSettings(loadCookingSettings());
    window.addEventListener(COOKING_SETTINGS_EVENT, reload);
    return () => window.removeEventListener(COOKING_SETTINGS_EVENT, reload);
  }, []);

  const [expanded, handleAccordionToggle] = useCardOpen(defaultOpen);

  // Anlege-Form-State (inline). `slotId` nur relevant, wenn Mahlzeit-Blöcke da sind.
  const [name, setName] = useState("");
  const [slotId, setSlotId] = useState("");
  const mealLabelOf = (m: MealPlanEntry): string | undefined => {
    const meal = m.meal ? cookingSettings.meals.find((x) => x.id === m.meal) : undefined;
    return meal ? mealName(meal, t) : undefined;
  };

  // Kochbuch-Rezepte als Vorschläge (0.1.37). Die Herkunft steht als leise
  // Zweitzeile daneben, damit erkennbar ist, woher der Vorschlag kommt.
  // „Rezepte vorschlagen" (Einstellungen › Alltag › Kochen); off = Alltag's own list.
  const suggest = cooking.use && cooking.suggest;
  const mealSuggestions = useMemo(
    () => (suggest ? recipes.map((r) => ({ value: r.name, hint: t("dashboard.cooking") })) : []),
    [recipes, t, suggest],
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    // Freitext ODER Rezept-Verknüpfung: exakter (Groß/Klein-egal) Namenstreffer
    // im Kochbuch verknüpft das Rezept und übernimmt dessen Schreibweise —
    // nur, solange Alltag Kochen nutzt.
    const matched = cooking.use ? findRecipeByName(recipes, trimmed) : undefined;
    addMeal({
      date: day,
      title: matched ? matched.name : trimmed,
      recipeId: matched?.id,
      timeBlockId: slotId || undefined,
    });
    setName("");
    setSlotId("");
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t("day.mealsTitle")}
      subtitle={cooking.use ? t("day.mealsCountFromWeek", { count }) : t("day.mealsCount", { count })}
      leading={<Utensils size={18} className="text-icon-amber" aria-hidden="true" />}
      isOpen={expanded}
      onToggle={handleAccordionToggle}
    >
            <div className="px-2 py-2 space-y-1">
              {meals.map((m) => (
                <MealRow
                  key={m.id}
                  meal={m}
                  recipes={recipes}
                  block={m.timeBlockId ? timeBlockById.get(m.timeBlockId) : undefined}
                  mealLabel={cooking.use ? mealLabelOf(m) : undefined}
                  onOpenRecipe={cooking.use && m.recipeId && recipes.some((r) => r.id === m.recipeId) ? () => openCooking({ recipeId: m.recipeId }) : undefined}
                  onDelete={() => removeMeal(m.id)}
                />
              ))}
              {count === 0 && (
                <div className="text-sm text-fg-muted italic px-2 py-2">
                  {t("day.mealsEmpty")}
                </div>
              )}

              <form onSubmit={handleAdd} className="px-1 pt-1 space-y-2">
                <div className="flex gap-2">
                  {/* Vorschläge aus dem Kochbuch (0.1.37): getippt wird frei,
                      die Liste bietet nur an — ein Gericht muss nicht im
                      Kochbuch stehen. */}
                  <TextField
                    value={name}
                    onChange={setName}
                    suggestions={mealSuggestions}
                    placeholder={t("day.mealPlaceholder")}
                    ariaLabel={t("day.mealPlaceholder")}
                    className="flex-1 min-w-0"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="icon"
                    disabled={!name.trim()}
                    aria-label={t("day.mealAdd")}
                    className="shrink-0"
                  >
                    <Plus size={18} aria-hidden="true" />
                  </Button>
                </div>
                {mealBlocks.length > 0 && (
                  <SelectField
                    value={slotId}
                    onChange={setSlotId}
                    ariaLabel={t("day.mealSlotLabel")}
                    options={[
                      { value: "", label: t("day.mealSlotNone") },
                      ...mealBlocks.map((b) => ({ value: b.id, label: b.name })),
                    ]}
                  />
                )}
              </form>
              {cooking.use && (
                <Button variant="ghost" size="sm" className="ms-1" onClick={() => openCooking({ view: "week" })}>
                  <CalendarRange size={14} aria-hidden="true" />
                  {t("day.mealsWholeWeek")}
                </Button>
              )}
            </div>
    </CollapsibleSection>
  );
}

/**
 * Eine Essens-Zeile im Essensplan (5.61). Zeigt den Namen (lebendiger Rezept-Name,
 * wenn `recipeId` auflösbar, sonst den `title`-Schnappschuss), optional die
 * Mahlzeit-Slot-Pille, und löscht zweistufig (erster Tap markiert, zweiter löscht).
 */
function MealRow({
  meal,
  recipes,
  block,
  mealLabel,
  onOpenRecipe,
  onDelete,
}: {
  meal: MealPlanEntry;
  recipes: Recipe[];
  block?: TimeBlock;
  /** The meal from Kochen's Wochenplan („Frühstück"), while Alltag uses Kochen. */
  mealLabel?: string;
  /** Opens the recipe in Kochen. */
  onOpenRecipe?: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  // 3276: statt des 3-Sekunden-Scharfstellens fragt Löschen zweimal (0.1.8).
  const [confirming, setConfirming] = useState(false);

  const displayName = mealDisplayName(meal, recipes);

  return (
    <div className="flex items-center gap-3 px-4 py-3 bg-surface border border-line rounded-2xl">
      <div className="p-2 bg-icon-amber-soft rounded-xl text-icon-amber shrink-0">
        <Utensils size={16} aria-hidden="true" />
      </div>
      <div className="flex-1 min-w-0">
        {mealLabel && <div className="text-xs text-fg-muted truncate">{mealLabel}</div>}
        <div className="text-sm font-semibold text-fg truncate">{displayName}</div>
        {block && (
          <div className="text-xs text-fg-muted truncate flex items-center gap-1">
            <Clock3 size={11} aria-hidden="true" />
            {block.name}
          </div>
        )}
      </div>
      {onOpenRecipe && (
        <Button variant="ghost" size="sm" onClick={onOpenRecipe}>{t("day.mealRecipe")}</Button>
      )}
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={t("common.delete")}
        className="shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent text-fg-muted hover:text-danger"
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("cooking.week.removeConfirm", { name: displayName })}
        confirmLabel={t("cooking.week.remove")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("cooking.week.removeFinal")}
        finalLabel={t("cooking.week.removeYes")}
        onConfirm={onDelete}
      />
    </div>
  );
}

/**
 * Support #68 — EINE zuklappbare „Listen"-Sektion als Akkordeon-Bubble, gleiche
 * Darstellung wie die Termine-Sektion (EventsSection). Der Kopf trägt Icon +
 * „Listen" + Anzahl-Zeile + Chevron; der aufgeklappte Body rendert alle Listen
 * als Untergruppen untereinander (je Liste Name + Punkte, via `ContainerBubble
 * nested`) und darunter EINEN „+ Neue Liste"-Knopf. Default-Zustand und das
 * Setting-Nachziehen verhalten sich identisch zu EventsSection/ContainerBubble.
 */
function ListsSection({
  count,
  withdrawnCount = 0,
  onCreateList,
  children,
  defaultOpen,
}: {
  defaultOpen: boolean;
  count: number;
  /**
   * 2076s: withdrawn lists standing as Nachklang. They are no lists any more,
   * so the count leaves them out — but the section renders them, and the empty
   * text does not stand beside them.
   */
  withdrawnCount?: number;
  onCreateList?: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();

  const [expanded, handleAccordionToggle] = useCardOpen(defaultOpen);

  return (
    <CollapsibleSection
      variant="card"
      title={t("day.listsTitle")}
      subtitle={t("day.listsCount", { count })}
      leading={<ListChecks size={18} className="text-warning" aria-hidden="true" />}
      isOpen={expanded}
      onToggle={handleAccordionToggle}
    >
            {(count > 0 || withdrawnCount > 0) && (
              <div className="divide-y divide-line">{children}</div>
            )}
            <div className="px-2 py-2 space-y-1">
              {count === 0 && withdrawnCount === 0 && (
                <div className="text-sm text-fg-muted italic px-2 py-2">
                  {t("day.listsEmpty")}
                </div>
              )}
              {onCreateList && (
                <AddEntryButton label={t("day.listNew")} onClick={onCreateList} />
              )}
            </div>
    </CollapsibleSection>
  );
}

/**
 * 1158c — „Aus Räumen"-Sektion. Listet alle mir zugewiesenen, offenen
 * RoomTasks aller Räume, in denen ich Mitglied bin (raum-übergreifend,
 * tag-unabhängig, sortiert nach Fälligkeit). Visuell klar getrennt von
 * den freistehenden / Listen-Aufgaben (Aras-Vision der bewussten Trennung).
 *
 * Tap auf eine Reihe springt in den Aufgaben-Tab des Raums (Edit lebt dort,
 * nicht hier). Status-Aktionen sind direkt aus dem Alltag möglich:
 * Annehmen, Erledigt-melden, Ablehnen (Reject mit optionalem Grund-Kommentar).
 * Negativ-Liste laut Spec: kein Editier-Pfad, keine Cross-Raum-Filter,
 * keine Anbindung an die persönlichen Aufgaben (1155-Cluster).
 */
function FromSpacesSection({
  items,
  myDeviceId,
  onOpenSpaceTasks,
  onStatusChange,
  defaultOpen,
  bare = false,
  blockOf,
}: {
  /** 4894u: this device's own time block of a house task, shown as on a task card. */
  blockOf?: (entry: AggregatedRoomTask) => React.ReactNode;
  /** Settings → Alltag → Tagesansicht (3300e). */
  defaultOpen: boolean;
  /** 4698: only the cards, inside the card „Aufgaben" under the house's name. */
  bare?: boolean;
  items: AggregatedRoomTask[];
  myDeviceId: string;
  onOpenSpaceTasks?: (spaceId: string) => void;
  onStatusChange: (
    spaceId: string,
    taskId: string,
    next: RoomTaskStatus,
    reason?: string,
  ) => void;
}) {
  const { t, i18n } = useTranslation();
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [expanded, toggleExpanded] = useCardOpen(defaultOpen);

  if (items.length === 0) return null;
  const openCount = items.filter((e) => e.task.status === "open" || e.task.status === "in_progress").length;

  // 3240i: eine zuklappbare Karte wie die anderen; eine erledigte Haus-Aufgabe
  // steht blass und durchgestrichen da (Text in der leisen Rolle, keine
  // Deckkraft — 0.1.2).
  const cards = (
      <div className={bare ? "space-y-2" : "px-2 py-2 space-y-2"}>
        {items.map((entry) => {
          const { task, space } = entry;
          const isAssignee = task.assignedTo.includes(myDeviceId);
          const inReject = rejectingId === task.id;
          const finished = task.status === "done";
          return (
            <div
              key={`${space.id}:${task.id}`}
              data-task-card=""
              className="bg-surface border border-line rounded-2xl overflow-hidden"
            >
              <button
                type="button"
                onClick={() => onOpenSpaceTasks?.(space.id)}
                className="w-full flex items-center gap-3 px-4 py-3 text-start hover:bg-surface-2 transition-colors"
                aria-label={t("day.fromSpacesOpenInSpace", { space: space.name })}
              >
                <SpaceMarker space={space} />
                <div className="flex-1 min-w-0">
                  <div className={`text-sm font-semibold truncate flex items-center gap-1.5 ${finished ? "text-fg-muted line-through" : "text-fg"}`}>
                    <span className="truncate">{task.title}</span>
                    {task.recurrence && (
                      <Repeat
                        size={12}
                        className="text-icon-teal shrink-0"
                        aria-label={t("spaces.roomTasks.recurringBadge")}
                      />
                    )}
                  </div>
                  <div className="text-xs text-fg-muted flex items-center gap-2 flex-wrap mt-0.5">
                    <span className="truncate text-icon-teal">{space.name}</span>
                    {task.dueDate && (
                      <span className="flex items-center gap-1">
                        <Clock size={11} />
                        {formatDueDate(task.dueDate, i18n.language)}
                      </span>
                    )}
                    <StatusBadge status={task.status} />
                    {blockOf?.(entry)}
                  </div>
                </div>
                <ClipboardList size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
              </button>
              {isAssignee && !inReject && (
                <div className="flex flex-wrap gap-2 px-4 pb-3">
                  {task.status === "open" && (
                    <Button
                      size="sm"
                      onClick={() => onStatusChange(space.id, task.id, "in_progress")}
                      className="text-xs"
                    >
                      {t("spaces.roomTasks.actionAccept")}
                    </Button>
                  )}
                  {/* Wie im Raum-Tab (RoomTaskManagerSection StatusActions): "Erledigt"
                      erst nach "Annehmen" (in_progress) und nie bei Nachweis-Pflicht —
                      bei proofRequired läuft der Abschluss über Nachweis-Upload +
                      Verwalter-Akzeptanz, nicht über direktes Abhaken. */}
                  {task.status === "in_progress" && !task.proofRequired && (
                    /* Fläche, Hover und Fokus-Ring kommen aus der Variante
                       (`primary` ist die Vorgabe, 0.1.7) — vorher stand dieselbe
                       Akzent-Fläche noch einmal von Hand daneben und hätte einen
                       Umbau am Baustein nicht mitgemacht. */
                    <Button
                      size="sm"
                      onClick={() => onStatusChange(space.id, task.id, "done")}
                      className="text-xs"
                    >
                      {t("spaces.roomTasks.actionDone")}
                    </Button>
                  )}
                  {task.status === "open" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setRejectingId(task.id);
                        setRejectReason("");
                      }}
                      className="text-fg-muted text-xs"
                    >
                      {t("spaces.roomTasks.actionDecline")}
                    </Button>
                  )}
                </div>
              )}
              {isAssignee && inReject && (
                <div className="px-4 pb-3">
                  <div className="rounded-lg border border-danger/30 bg-danger-soft p-3 space-y-2">
                    <div className="text-xs text-danger font-semibold">
                      {t("spaces.roomTasks.rejectReasonTitle")}
                    </div>
                    <TextField
                      size="sm"
                      ariaLabel={t("spaces.roomTasks.rejectReasonPlaceholder")}
                      value={rejectReason}
                      onChange={setRejectReason}
                      placeholder={t("spaces.roomTasks.rejectReasonPlaceholder")}
                    />
                    <div className="flex gap-2">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          onStatusChange(space.id, task.id, "rejected", rejectReason);
                          setRejectingId(null);
                          setRejectReason("");
                        }}
                        className="flex-1 text-xs"
                      >
                        {t("spaces.roomTasks.rejectConfirm")}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setRejectingId(null);
                          setRejectReason("");
                        }}
                        className="text-fg-muted text-xs"
                      >
                        {t("common.cancel")}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
  );
  if (bare) return cards;
  return (
    <CollapsibleSection
      variant="card"
      title={t("day.fromSpacesTitle")}
      subtitle={t("day.bubbleCount", { open: openCount, total: items.length })}
      leading={<Building2 size={18} className="text-icon-teal" aria-hidden="true" />}
      isOpen={expanded}
      onToggle={toggleExpanded}
    >
      {cards}
    </CollapsibleSection>
  );
}

/**
 * 1158f — „Aufgaben für [Kindname]"-Sektion. Eltern sehen die offenen
 * RoomTasks ihres Kindes über alle Räume, in denen beide Mitglied sind
 * (Kind-in-Raum-Schutz 4.10/4.11). Read-only Liste: Status ändert das
 * Kind selbst; Tap springt in den Aufgaben-Tab des Raums (dort kann der
 * Verwalter kommentieren).
 */
function ChildFromSpacesSection({
  bundle,
  onOpenSpaceTasks,
  defaultOpen,
}: {
  bundle: ChildRoomTasksBundle;
  onOpenSpaceTasks?: (spaceId: string) => void;
  /** Settings → Alltag → Tagesansicht (3300e). */
  defaultOpen: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [expanded, toggleExpanded] = useCardOpen(defaultOpen);
  if (bundle.items.length === 0) return null;
  // 1172c: Bilanz pro Kind über alle Räume, in denen das Kind Aufgaben hat.
  const spaceIds = Array.from(new Set(bundle.items.map((it) => it.space.id)));
  const childBalance = aggregateRewardBalanceForChild(bundle.child.childId, spaceIds);
  const hasRewardActivity = childBalance.points > 0 || childBalance.streak > 0;
  return (
    <CollapsibleSection
      variant="card"
      title={t("day.fromSpacesChildTitle", { name: bundle.child.displayName })}
      subtitle={t("day.fromSpacesChildCount", { count: bundle.items.length })}
      leading={<Building2 size={18} className="text-icon-violet" aria-hidden="true" />}
      isOpen={expanded}
      onToggle={toggleExpanded}
    >
      <div className="px-2 py-2">
      {hasRewardActivity && (
        <div className="flex items-center gap-3 px-4 py-2 bg-warning-soft border border-warning/30 rounded-2xl text-xs">
          <span className="text-warning font-semibold flex items-center gap-1" aria-hidden="true">
            ⭐ {childBalance.stars}
          </span>
          <span className="text-warning">
            {t("day.fromSpacesChildPoints", { points: childBalance.points })}
          </span>
          {childBalance.streak > 0 && (
            <span className="text-warning font-semibold flex items-center gap-1 ms-auto" aria-hidden="true">
              🔥 {t("day.fromSpacesChildStreak", { count: childBalance.streak })}
            </span>
          )}
        </div>
      )}
      <div className={`${hasRewardActivity ? "mt-2 " : ""}space-y-2`}>
        {bundle.items.map((entry) => {
          const { task, space } = entry;
          return (
            <button
              key={`${space.id}:${task.id}`}
              type="button"
              onClick={() => onOpenSpaceTasks?.(space.id)}
              className="w-full flex items-center gap-3 px-4 py-3 text-start bg-surface border border-line rounded-2xl hover:bg-surface-2 transition-colors"
              aria-label={t("day.fromSpacesOpenInSpace", { space: space.name })}
            >
              <SpaceMarker space={space} />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-fg truncate flex items-center gap-1.5">
                  <span className="truncate">{task.title}</span>
                  {task.recurrence && (
                    <Repeat
                      size={12}
                      className="text-icon-teal shrink-0"
                      aria-label={t("spaces.roomTasks.recurringBadge")}
                    />
                  )}
                </div>
                <div className="text-xs text-fg-muted flex items-center gap-2 flex-wrap mt-0.5">
                  <span className="truncate text-icon-teal">{space.name}</span>
                  <span className="text-icon-violet truncate">
                    {t("day.fromSpacesForChild", { name: bundle.child.displayName })}
                  </span>
                  {task.dueDate && (
                    <span className="flex items-center gap-1">
                      <Clock size={11} />
                      {formatDueDate(task.dueDate, i18n.language)}
                    </span>
                  )}
                  <StatusBadge status={task.status} />
                </div>
              </div>
              <ClipboardList size={16} className="text-fg-muted shrink-0" />
            </button>
          );
        })}
      </div>
      </div>
    </CollapsibleSection>
  );
}

function SpaceMarker({
  space,
}: {
  space: AggregatedRoomTask["space"];
}) {
  const initial = (space.name || "?").trim().slice(0, 1).toUpperCase();
  // Haus-Farbe ist Inhalt und bleibt es — gespeichert wird sie seit der
  // Farb-Auswahl aber als Ton-Name, nicht mehr als Verlauf (0.1.42). Als
  // `bg-gradient-to-br blue` gab es die Klasse nicht und der Marker blieb leer.
  // Ohne eigene Farbe bleibt er neutral, statt über den Rückfall des Ton-
  // Umrechners still blau zu werden. Auf dem satten Ton ist die Aufschrift
  // weiss (0.1.2) — es sei denn, das Haus hat für seine Farb-Fläche eine
  // eigene Schriftfarbe gewählt (0.1.42); auf der neutralen Fläche gilt
  // weiterhin die Text-Rolle, denn die Farbe dort stammt nicht vom Haus.
  const paint = space.color ? spaceSurfacePaint(space.color, space.textColor) : undefined;
  const surface = paint ? paint.className : "bg-surface-2 text-fg";
  return (
    <div
      style={paint?.style}
      className={`w-9 h-9 rounded-xl shrink-0 ${surface} flex items-center justify-center text-sm font-bold shadow-inner`}
      aria-hidden="true"
      title={space.name}
    >
      {initial}
    </div>
  );
}

function StatusBadge({ status }: { status: RoomTaskStatus }) {
  const { t } = useTranslation();
  // 3240i: „In Arbeit" blau mit Uhr, „Erledigt" grau mit Haken (Umriss),
  // „Offen" neutral, „Abgelehnt" in der Gefahr-Rolle.
  const map: Record<RoomTaskStatus, { label: string; color: string; icon?: typeof Clock }> = {
    open: { label: t("spaces.roomTasks.statusOpen"), color: "bg-surface-2 text-fg-muted border-transparent" },
    in_progress: {
      label: t("spaces.roomTasks.statusInProgress"),
      color: "bg-accent-soft text-accent border-transparent",
      icon: Clock,
    },
    done: { label: t("spaces.roomTasks.statusDone"), color: "bg-transparent text-fg-muted border-line-strong", icon: Check },
    rejected: { label: t("spaces.roomTasks.statusRejected"), color: "bg-danger-soft text-danger border-transparent" },
  };
  const entry = map[status];
  const Icon = entry.icon;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[10px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded border ${entry.color}`}
    >
      {Icon && <Icon size={10} aria-hidden="true" />}
      {entry.label}
    </span>
  );
}

function formatDueDate(iso: string, locale: string): string {
  try {
    return new Date(iso + "T00:00:00").toLocaleDateString(locale, {
      day: "2-digit",
      month: "short",
    });
  } catch {
    return iso;
  }
}


/**
 * Schlummern-Einträge für das Halte-Menü einer Aufgaben-Zeile (0.1.33). Früher
 * ein seiten-eigenes Aufklapp-Panel mit eigenem Grau, eigener Rundung, eigenem
 * Schatten und einem selbst gebauten 600-ms-Drück-Zähler; das Halte-Menü des
 * Bausteins bringt beides mit (langes Drücken auf dem Finger, Rechtsklick am
 * Rechner) und misst 44 px pro Zeile.
 */
export function snoozeActions(
  baseDay: string,
  t: (key: string) => string,
  onPick: (until: string) => void,
): AppMenuAction[] {
  return [
    { key: "tomorrow", label: t("day.snoozeTomorrow"), offset: 1 },
    { key: "weekend", label: t("day.snoozeWeekend"), offset: daysUntilWeekend(baseDay) },
    { key: "nextWeek", label: t("day.snoozeNextWeek"), offset: 7 },
  ].map((opt) => ({
    id: opt.key,
    label: opt.label,
    icon: AlarmClock,
    onClick: () => onPick(shiftDay(baseDay, opt.offset)),
  }));
}

/**
 * „Verschieben" as a page of its own (5812ar, 0 App Module 0.1.124): the one
 * header „Verschieben" (back closes), the heading „Verschieben auf" over one
 * card with a row per choice — Auf morgen, Aufs Wochenende, Nächste Woche —
 * and no bar: a row is the act. Portalled to the body over the screen. The
 * card opening it has no account menu at hand — the header's menu is a noop.
 */
function SnoozePage({ actions, onClose }: { actions: AppMenuAction[]; onClose: () => void }) {
  const { t } = useTranslation();
  const noop = () => {};
  return createPortal(
    <div className="inset-visible z-40 flex flex-col bg-background text-fg font-sans safe-edges" data-snooze-page="">
      <AppHeader title={t("day.cardSnooze")} onBack={onClose} onOpenProfile={noop} onOpenQRCode={noop} onOpenSettings={noop} />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <section className="max-w-lg mx-auto">
          <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t("day.snoozeTo")}</h3>
          <div className="bg-surface rounded-2xl border border-line divide-y divide-line overflow-hidden">
            {actions.map((a) => {
              const Icon = a.icon;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={a.onClick}
                  className="w-full min-h-[44px] p-3 flex items-center gap-3 text-start text-sm text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                >
                  {Icon && <Icon size={16} className="shrink-0 text-fg-muted" aria-hidden="true" />}
                  {a.label}
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}

function daysUntilWeekend(iso: string): number {
  const d = parseIsoDate(iso);
  const dow = d.getDay();
  if (dow === 6) return 1;
  if (dow === 0) return 6;
  return 6 - dow;
}

/**
 * Container-Bubble (1155c) — eine Akkordeon-Karte pro „Container" (freistehende
 * Aufgaben oder eine Liste). Header rendert Icon, User-Titel, Counter-Pille
 * „X offen · Y insgesamt", optional Stift-Icon (Lists), Chevron + Toggle für
 * blockierte Items. Body rendert die Items als Checkbox-Reihen mit Sub-Aufgaben
 * eingerückt darunter, plus optional die ausgeblendeten (Trigger-blockierten)
 * Items in einem ausgegrauten Abschnitt.
 *
 *  Default-Zustand kommt aus `defaultOpen` (Einstellungen → Alltag →
 *  Tagesansicht, `day-layout.ts`). Der Toggle wechselt nur den Container
 *  lokal — andere Container und die Einstellung bleiben unberührt.
 */
function ContainerBubble({
  kind,
  nested = false,
  list,
  title,
  icon,
  items,
  allTasks,
  calendarEvents,
  subsByParentId,
  timeBlockById,
  blockTypeCatalog,
  myDeviceId,
  myName,
  day,
  todayIso,
  onToggleItem,
  onIncrementCounter,
  onDecrementCounter,
  onSnoozeItem,
  onOpenItem,
  onOpenApproval,
  onAddItem,
  onOpenEditContainer,
  editOpen = false,
  onKeepRevoked,
  onDeleteRevoked,
  onKeepRevokedTask,
  onDeleteRevokedTask,
  onCreateEntry,
  createEntryLabel,
  subtitleOverride,
  emptyLabel,
  maxOpenItems,
  revealItemId,
  miniChatDeepLink,
  onMiniChatDeepLinkConsumed,
  onOpenContainerChat,
  contacts,
  withdrawnTasks = [],
  defaultOpen = true,
  cardMode = false,
  onReopenItem,
  onCancelItem,
  atOnce,
  sections,
  sectionOf,
  afterCards,
  extraOpen = 0,
  extraTotal = 0,
}: {
  /** Settings → Alltag → Tagesansicht: „Offen" or „Zu" (3300e). Nested lists follow their section. */
  defaultOpen?: boolean;
  /**
   * 4698 (0.1.119): the list is as high as this many cards without photos, the
   * rest scrolls inside — no „+N weitere" row then.
   */
  atOnce?: number;
  /** 4698: the sub-headings of the cards, in order („Eigene Aufgaben", a group). */
  sections?: TaskCardSection[];
  /** 4698: which section a card stands in (the key of one of `sections`). */
  sectionOf?: (item: Task) => string;
  /** 4698: more cards after the task cards inside the same list (a house's). */
  afterCards?: React.ReactNode;
  /** 4698: open / all of `afterCards`, counted in the header line. */
  extraOpen?: number;
  extraTotal?: number;
  /**
   * The task cards (3300c): every task a card with „Erledigt · Verschieben ·
   * Absagen" instead of a tick row; what is finished leaves the list (with
   * „Rückgängig" at its place) for „Erledigte Aufgaben" under „Blockierte
   * Aufgaben". Lists keep their tick rows.
   */
  cardMode?: boolean;
  /** „Wieder öffnen" / „Rückgängig" on a finished task (3300c). */
  onReopenItem?: (id: string) => void;
  /** „Absagen" (3300c). */
  onCancelItem?: (id: string) => void;
  /** 2076: withdrawn tasks of this bubble whose withdrawal is on its way (Nachklang). */
  withdrawnTasks?: ShownEcho<TaskEcho>[];
  kind: "freestanding" | "list";
  /** Rendert die Bubble ohne eigene Karte/Akkordeon als Untergruppe INNERHALB
   *  der „Listen"-Sektion (Support #68): Kopf-Zeile (Name + Zähler + Stift) und
   *  darunter dauerhaft die Items. Das Auf-/Zuklappen übernimmt die umgebende
   *  Listen-Sektion. */
  nested?: boolean;
  list?: TaskList;
  title: string;
  icon: React.ReactNode;
  items: Task[];
  /** Ersetzt den „X offen · Y insgesamt"-Untertitel (z.B. „0 Listen" für die
   *  leere Listen-Karte, 477). */
  subtitleOverride?: string;
  /** Ersetzt den Standard-Leertext `day.bubbleEmpty` (z.B. Listen-Hinweis, 477). */
  emptyLabel?: string;
  /** Anzeige-Deckel für OFFENE Items (803): es werden höchstens so viele offene
   *  Items gerendert (die Items kommen vorsortiert nach Priorität, siehe
   *  `dayTaskItems`); die übrigen fasst eine „+N weitere"-Zeile zusammen.
   *  Erledigte und blockierte Items zählen nicht gegen den Deckel. Ohne Prop
   *  wird alles gezeigt (Listen). Die Zeile klappt die übrigen auf (3576). */
  maxOpenItems?: number;
  /** The task just created here (3576): falls it behind the cap, the
   *  „+N weitere" row opens by itself — a new task never vanishes into a count. */
  revealItemId?: string;
  allTasks: Task[];
  /** Termine für die Blocker-Auswertung (805) — Termin-Quellen in `dependsOn`
   *  („wartet auf Termin X") und den Termin-Picker im Item-Editor. */
  calendarEvents: CalendarEvent[];
  subsByParentId: Map<string, Task[]>;
  /** Zeitblock-Lookup für die Block-Pille an zugeordneten Aufgaben (5.58). */
  timeBlockById: Map<string, TimeBlock>;
  /** Gespeicherte Block-Typ-Einträge (Overrides + eigene) für die Icon-Auflösung. */
  blockTypeCatalog: BlockTypeDef[];
  myDeviceId: string;
  myName: string;
  contacts?: ContactPickerEntry[];
  day: string;
  todayIso: string;
  onToggleItem: (id: string) => void;
  onIncrementCounter: (id: string) => void;
  onDecrementCounter: (id: string) => void;
  onSnoozeItem: (id: string, untilDay: string) => void;
  onOpenItem: (task: Task) => void;
  /** Prüf-Dialog des Urhebers für gemeldete Erledigungen (5.60). */
  onOpenApproval?: (task: Task, member: TaskInvitedMember, occDate?: string) => void;
  onAddItem?: (title: string) => void;
  onOpenEditContainer?: () => void;
  /** 4873ag: this list's page stands open beside the day view (0.1.120) — its pencil is marked. */
  editOpen?: boolean;
  /** „Behalten" auf einer vom Ersteller zurückgezogenen Liste (817b) — Liste
   *  wird zur eigenen, entkoppelten Kopie. */
  onKeepRevoked?: () => void;
  /** „Löschen" auf einer zurückgezogenen Liste (817b) — Liste lokal weg. */
  onDeleteRevoked?: () => void;
  /** „Behalten"/„Löschen" auf einer zurückgezogenen einzelnen Aufgabe (817g) —
   *  pro Item-ID; durchgereicht an die ItemRow-Banner. */
  onKeepRevokedTask?: (id: string) => void;
  onDeleteRevokedTask?: (id: string) => void;
  /** Öffnet die Erstellungs-Maske für einen neuen Eintrag dieses Topfs
   *  (z.B. „+ Neue Aufgabe" beim freistehenden Aufgaben-Topf). Der Knopf sitzt
   *  IN der zuklappbaren Sektion, verschwindet also mit ihr (Support #67). */
  onCreateEntry?: () => void;
  createEntryLabel?: string;
  miniChatDeepLink?: { containerId: string; messageId: string } | null;
  onMiniChatDeepLinkConsumed?: () => void;
  onOpenContainerChat?: (peerDeviceId: string) => void;
}) {
  const { t } = useTranslation();
  const containerId = kind === "list" ? list?.id ?? "" : "";
  const ownIds = useOwnIds(myDeviceId);

  // 1155d: Routing-Modus aus der Mitglieder-Liste herleiten. Nur Listen mit
  // mindestens einem *anderen* Mitglied bekommen einen Mini-Chat. Freistehende
  // Aufgaben-Töpfe haben keine Container-Mitgliedschaft → kein Mini-Chat.
  const otherMembers = useMemo(() => {
    if (kind !== "list") return [] as { deviceId: string; name: string }[];
    const seen = new Set<string>();
    const out: { deviceId: string; name: string }[] = [];
    const collect = (id: string | undefined, name: string | undefined) => {
      if (!id || !name) return;
      if (isMineId(id, myDeviceId, ownIds)) return;
      if (seen.has(id)) return;
      seen.add(id);
      out.push({ deviceId: id, name });
    };
    for (const m of list?.invitedMembers ?? []) {
      collect(m.deviceId, m.name);
    }
    // Sender (invitedBy) als zusätzliches Gegenüber, wenn nicht selbst Sender.
    // Echten Anzeige-Namen auflösen (Kontakt → Mitglieder-Eintrag → gekürzte ID)
    // statt die rohe Aregoland-ID als Name zu verwenden (175c).
    if (list?.invitedBy && !isMineId(list.invitedBy, myDeviceId, ownIds)) {
      const inviterId = list.invitedBy;
      const fromContacts = contacts?.find((c) => c.deviceId === inviterId)?.displayName;
      const fromMembers = list.invitedMembers?.find((m) => m.deviceId === inviterId)?.name;
      // 1187: statt des Kennungs-Anfangs die volle Auflösung (AL-ID, sonst
      // Platzhalter). `||` statt `??` — beide Quellen können leer sein.
      collect(inviterId, fromContacts || fromMembers || resolvePeerLabel(inviterId));
    }
    return out;
  }, [kind, list, myDeviceId, contacts, ownIds]);

  // Multi-Member-Container (≥ 2 weitere Mitglieder) zeigen den Mini-Chat als
  // Read-Only-Hinweis — der Gruppen-Chat-Sende-Pfad existiert im aktuellen
  // Stand nicht (1167b: 1160er-Räume-Konsolidierung zurückgerollt, echte
  // Gruppen-Chat-Send-Infrastruktur kommt separat).
  const miniChatMode: "none" | "one_to_one" | "multi_readonly" = useMemo(() => {
    if (kind !== "list" || !containerId) return "none";
    if (otherMembers.length === 0) return "none";
    if (otherMembers.length === 1) return "one_to_one";
    return "multi_readonly";
  }, [kind, containerId, otherMembers]);

  const miniChatRoomId = useMemo(() => {
    if (miniChatMode !== "one_to_one") return null;
    return deriveRoomId(myDeviceId, otherMembers[0].deviceId);
  }, [miniChatMode, myDeviceId, otherMembers]);

  const deepLinkForThisBubble =
    miniChatDeepLink && miniChatDeepLink.containerId === containerId
      ? miniChatDeepLink
      : null;

  const [expanded, handleAccordionToggle, setExpanded] = useCardOpen(defaultOpen);
  const [showBlocked, setShowBlocked] = useState(false);
  const [adding, setAdding] = useState(false);
  const [itemDraft, setItemDraft] = useState("");

  // Deep-Link aus dem Hauptchat: Bubble auf jeden Fall aufklappen.
  useEffect(() => {
    if (deepLinkForThisBubble && !expanded) {
      setExpanded(true);
    }
    // expanded NICHT in deps — wir wollen nicht im Re-Render Schleifen erzeugen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkForThisBubble?.messageId]);


  // Trigger-Filter: blockierte Items werden über `dependsOn` ausgewertet (1155a).
  const { visibleItems, blockedItems } = useMemo(() => {
    const vis: Task[] = [];
    const blocked: Task[] = [];
    for (const item of items) {
      const masterId = parseTaskOccurrenceId(item.id)?.masterId ?? item.id;
      const master = allTasks.find((t) => t.id === masterId) ?? item;
      if (isTaskVisible(master, allTasks, day, calendarEvents)) vis.push(item);
      else blocked.push(item);
    }
    return { visibleItems: vis, blockedItems: blocked };
  }, [items, allTasks, day, calendarEvents]);

  // Counter sieht nur den freigeschalteten Topf — blockierte sind nicht „im
  // Spiel". Eigener Status (oder Member-Status bei eingeladenen Aufgaben).
  const openCount = useMemo(() => {
    let n = 0;
    for (const item of visibleItems) {
      const ownStatus = effectiveStatus(item, myDeviceId, ownIds);
      // A called-off task (3300c/n) is not open, whatever its member state says.
      if (ownStatus !== 'done' && !item.cancelledAt) n += 1;
    }
    return n;
  }, [visibleItems, myDeviceId, ownIds]);
  const totalCount = visibleItems.length;

  // Anzeige-Deckel (803): höchstens `maxOpenItems` OFFENE Items rendern — die
  // Items kommen nach Priorität vorsortiert (dayTaskItems), gezeigt werden also
  // die wichtigsten. Erledigte bleiben vollständig sichtbar (Erledigungstag-
  // Historie, 5.57) und rendern als eigene Gruppe HINTER der „+N weitere"-Zeile,
  // damit der Hinweis direkt an den offenen hängt. Der Kopf-Zähler zählt weiter
  // den echten Stand. Ohne Deckel (Listen) bleibt alles eine Gruppe in
  // Original-Reihenfolge.
  // Task cards (3300c): what is finished today leaves the list for
  // „Erledigte Aufgaben"; a multi-tap habit stays and counts on.
  const finishedItems = useMemo(
    () => (cardMode ? visibleItems.filter((item) => isFinishedForCard(item, allTasks, myDeviceId, ownIds)) : []),
    [cardMode, visibleItems, allTasks, myDeviceId, ownIds],
  );
  const activeItems = useMemo(() => {
    if (!cardMode) return visibleItems;
    const finished = new Set(finishedItems.map((i) => i.id));
    return visibleItems.filter((item) => !finished.has(item.id));
  }, [cardMode, visibleItems, finishedItems]);
  // Finished by a tap in this view: their „Rückgängig" line stands at their
  // place until the view is left (a new day starts without).
  // Each keeps where its card stood and how tall it was (3300j): the line takes
  // the card's place and height, so nothing below it moves.
  type FinishedMark = { id: string; at: number; height?: number };
  const [finishedHere, setFinishedHere] = useState<{ day: string; marks: FinishedMark[] }>({ day, marks: [] });
  const justFinished = finishedHere.day === day ? finishedHere.marks : [];
  const setJustFinished = (change: (marks: FinishedMark[]) => FinishedMark[]) =>
    setFinishedHere((prev) => ({ day, marks: change(prev.day === day ? prev.marks : []) }));
  const undoRows = justFinished
    .map((mark) => ({ mark, item: finishedItems.find((i) => i.id === mark.id) }))
    .filter((r): r is { mark: FinishedMark; item: Task } => !!r.item);

  const { displayItems, displayTrailingDone, cappedItems } = useMemo(() => {
    if (maxOpenItems == null || maxOpenItems < 0) {
      return { displayItems: activeItems, displayTrailingDone: [] as Task[], cappedItems: [] as Task[] };
    }
    const open = activeItems.filter((item) => cardMode || effectiveStatus(item, myDeviceId, ownIds) !== 'done');
    const done = cardMode ? [] : activeItems.filter((item) => effectiveStatus(item, myDeviceId, ownIds) === 'done');
    const { shown, behind } = splitAtCap(open, maxOpenItems);
    return { displayItems: shown, displayTrailingDone: done, cappedItems: behind };
  }, [activeItems, maxOpenItems, myDeviceId, ownIds, cardMode]);
  const cappedOpenCount = cappedItems.length;

  // „+N weitere" unfolds the rest (3576): until then a task behind the cap was
  // reachable nowhere in Alltag — a freshly made one looked as if it had never
  // been saved („Ich kann keine Aufgabe erstellen", Support #115). Folded again
  // on another day, like the undo rows.
  const [moreOpenOn, setMoreOpenOn] = useState<string | null>(null);
  const moreOpen = moreOpenOn === day;
  const revealedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!revealItemId || revealedRef.current === revealItemId) return;
    if (includesTask(displayItems, revealItemId)) { revealedRef.current = revealItemId; return; }
    if (includesTask(cappedItems, revealItemId)) { revealedRef.current = revealItemId; setMoreOpenOn(day); }
  }, [revealItemId, displayItems, cappedItems, day]);

  /** Remember a card finished by a tap: its place among the shown cards and its height. */
  const markFinished = (id: string, height?: number) => {
    const at = displayItems.findIndex((i) => i.id === id);
    setJustFinished((prev) => [...prev.filter((m) => m.id !== id), { id, at: at < 0 ? displayItems.length : at, height }]);
  };

  /** The shown cards with the undo lines at the places their cards stood. */
  const cardsWithUndo = (): React.ReactNode[] => {
    // 4698: each node with the section it stands in — the sub-headings go in
    // where the section changes.
    const keyOf = (item: Task) => (sectionOf ? sectionOf(item) : "");
    const out: { node: React.ReactNode; section: string }[] = displayItems.map((item) => ({ node: renderTaskCard(item), section: keyOf(item) }));
    const rows = [...undoRows].sort((a, b) => a.mark.at - b.mark.at);
    for (const { mark, item } of rows) {
      out.splice(Math.min(mark.at, out.length), 0, { section: keyOf(item), node: (
        <FinishedUndoRow
          key={`undo-${item.id}`}
          item={item}
          height={mark.height}
          onUndo={() => {
            onReopenItem?.(item.id);
            setJustFinished((prev) => prev.filter((m) => m.id !== item.id));
          }}
        />
      ) });
    }
    if (!sections?.length) return out.map((o) => o.node);
    const order = new Map(sections.map((sec, i) => [sec.key, i]));
    const sorted = out
      .map((o, i) => ({ ...o, i }))
      .sort((a, b) => (order.get(a.section) ?? 0) - (order.get(b.section) ?? 0) || a.i - b.i);
    const nodes: React.ReactNode[] = [];
    let last: string | null = null;
    for (const o of sorted) {
      if (o.section !== last) {
        const sec = sections[order.get(o.section) ?? 0];
        nodes.push(<TaskSectionHeading key={`sec-${o.section}`} section={sec} />);
        last = o.section;
      }
      nodes.push(o.node);
    }
    // „Eigene Aufgaben" stands even when it has none of its own today.
    if (sections[0] && !sorted.some((o) => o.section === sections[0].key)) {
      nodes.unshift(<TaskSectionHeading key={`sec-${sections[0].key}`} section={sections[0]} />);
    }
    return nodes;
  };

  const renderTaskCard = (item: Task) => {
    const masterId = parseTaskOccurrenceId(item.id)?.masterId ?? item.id;
    const master = allTasks.find((tk) => tk.id === masterId) ?? item;
    const multiTap = isMultiTapTask(master);
    return (
      <TaskCard
        key={item.id}
        item={item}
        allTasks={allTasks}
        calendarEvents={calendarEvents}
        subs={subsByParentId.get(masterId) ?? []}
        timeBlockById={timeBlockById}
        blockTypeCatalog={blockTypeCatalog}
        myDeviceId={myDeviceId}
        day={day}
        todayIso={todayIso}
        onDone={(id, height) => {
          if (multiTap) { onIncrementCounter(id); return; }
          onToggleItem(id);
          markFinished(id, height);
        }}
        onIncrement={onIncrementCounter}
        onDecrement={onDecrementCounter}
        onSnooze={onSnoozeItem}
        onCancel={onCancelItem ? (id, height) => {
          onCancelItem(id);
          markFinished(id, height);
        } : undefined}
        onWithdrawReport={onToggleItem}
        onOpenItem={onOpenItem}
        onOpenApproval={onOpenApproval}
        onKeepRevoked={onKeepRevokedTask}
        onDeleteRevoked={onDeleteRevokedTask}
        onSubDone={onToggleItem}
      />
    );
  };

  const submitNewItem = () => {
    const trimmed = itemDraft.trim();
    if (trimmed && onAddItem) onAddItem(trimmed);
    setItemDraft("");
    setAdding(false);
  };

  const listMembers = kind === "list" ? list?.invitedMembers ?? [] : [];
  const listInvitedBy = kind === "list" ? list?.invitedBy : undefined;
  const showMiniInfo = (nested || expanded) && listMembers.length > 0;

  // Gemeinsamer Renderer für Haupt-Gruppe und (im Deckel-Fall) die Erledigt-
  // Gruppe hinter der „+N weitere"-Zeile — identische Props, eine Quelle.
  const renderItemRow = (item: Task) => (
    <ItemRow
      key={item.id}
      item={item}
      allTasks={allTasks}
      calendarEvents={calendarEvents}
      // Sub-Aufgaben sind nach Master-ID indiziert; ein Recurrence-
      // Vorkommen hat die ID `master@datum`. Erst zum Master auflösen,
      // sonst verfehlt der Lookup und die Subs rendern nicht (174c).
      subs={
        subsByParentId.get(
          parseTaskOccurrenceId(item.id)?.masterId ?? item.id,
        ) ?? []
      }
      timeBlockById={timeBlockById}
      blockTypeCatalog={blockTypeCatalog}
      myDeviceId={myDeviceId}
      day={day}
      todayIso={todayIso}
      onToggle={onToggleItem}
      onIncrement={onIncrementCounter}
      onDecrement={onDecrementCounter}
      onSnooze={onSnoozeItem}
      onOpenItem={onOpenItem}
      onOpenApproval={onOpenApproval}
      onKeepRevoked={onKeepRevokedTask}
      onDeleteRevoked={onDeleteRevokedTask}
    />
  );

  const bodyContent = (
    <>
      {showMiniInfo && (
              <div className="px-4 py-2 border-b border-line bg-surface">
                <ListMemberStrip
                  members={listMembers}
                  myDeviceId={myDeviceId}
                  invitedBy={listInvitedBy}
                />
              </div>
            )}

            <div className={`px-2 py-2 ${cardMode ? "space-y-2" : "space-y-1"}`}>
              {activeItems.length === 0 && blockedItems.length === 0 && withdrawnTasks.length === 0 && undoRows.length === 0 && !afterCards && (
                <div className="text-sm text-fg-muted italic px-2 py-2">
                  {cardMode && finishedItems.length > 0 ? t("day.allDoneToday") : (emptyLabel ?? t("day.bubbleEmpty"))}
                </div>
              )}
              {cardMode && atOnce ? (
                <FixedTaskList atOnce={atOnce} label={title}>
                  {cardsWithUndo()}
                  {afterCards}
                </FixedTaskList>
              ) : cardMode ? <>{cardsWithUndo()}{afterCards}</> : <>{displayItems.map(renderItemRow)}{afterCards}</>}

              {cappedOpenCount > 0 && (
                <CollapsibleSection
                  variant="inline"
                  title={t("day.bubbleMoreOpen", { count: cappedOpenCount })}
                  isOpen={moreOpen}
                  onToggle={() => setMoreOpenOn(moreOpen ? null : day)}
                >
                  <div className={cardMode ? "space-y-2" : "space-y-1"}>
                    {cappedItems.map(cardMode ? renderTaskCard : renderItemRow)}
                  </div>
                </CollapsibleSection>
              )}

              {displayTrailingDone.map(renderItemRow)}

              {withdrawnTasks.map((echo) => <WithdrawnTaskRow key={`withdrawn-${echo.id}`} echo={echo} />)}

              {onAddItem && (
                adding ? (
                  <div className="flex items-center gap-2 px-2 py-1.5">
                    <div className="w-4 h-4 rounded border-2 border-line shrink-0" />
                    <TextField
                      size="sm"
                      ariaLabel={t("day.itemPlaceholder")}
                      autoFocus
                      value={itemDraft}
                      onChange={setItemDraft}
                      onBlur={submitNewItem}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") submitNewItem();
                        if (e.key === "Escape") {
                          setItemDraft("");
                          setAdding(false);
                        }
                      }}
                      placeholder={t("day.itemPlaceholder")}
                      className="flex-1 min-w-0"
                    />
                  </div>
                ) : (
                  /* Eine Zeile anhängen ist eine leichte Aktion → `ghost`
                     (0.1.7). Vorher nackte Akzent-Schrift ohne Fläche, deren
                     `hover:text-accent` sich selbst setzte und darum nirgends
                     eine Rückmeldung gab. Der gestrichelte Anlege-Knopf darunter
                     (`AddEntryButton`, 0.4) ist eine andere Form und bleibt. */
                  <Button
                    variant="ghost"
                    size="sm"
                    block
                    onClick={() => setAdding(true)}
                    className="justify-start"
                  >
                    <Plus size={14} aria-hidden="true" /> {t("day.addItem")}
                  </Button>
                )
              )}
              {onCreateEntry && createEntryLabel && (
                <AddEntryButton label={createEntryLabel} onClick={onCreateEntry} />
              )}
            </div>

            {/* Blockierte Aufgaben — Aufklapper (0.1.36). Vorher ein
                seiten-eigener Knopf ohne `aria-expanded`, ohne Verbindung zum
                Inhalt, ohne Auf-/Zu-Geste und unter 44 px hoch; die Aufschrift
                wechselte („anzeigen"/„verbergen"), was neben dem Pfeil doppelt
                gemoppelt ist — den Stand sagt jetzt `aria-expanded`. */}
            {blockedItems.length > 0 && (
              <div className="border-t border-line px-2 py-2 bg-background">
                <CollapsibleSection
                  variant="inline"
                  title={t("day.bubbleBlockedTitle")}
                  summary={t("day.bubbleBlockedCountHint", { count: blockedItems.length })}
                  isOpen={showBlocked}
                  onToggle={() => setShowBlocked((v) => !v)}
                  leading={<Eye size={12} aria-hidden="true" />}
                >
                  <div className="space-y-1">
                    {blockedItems.map((item) => (
                      <BlockedItemRow
                        key={item.id}
                        item={item}
                        allTasks={allTasks}
                        calendarEvents={calendarEvents}
                        day={day}
                        onOpenItem={onOpenItem}
                      />
                    ))}
                  </div>
                </CollapsibleSection>
              </div>
            )}

            {cardMode && onReopenItem && (
              <FinishedTasksFold items={finishedItems} allTasks={allTasks} myDeviceId={myDeviceId} onReopen={onReopenItem} />
            )}

            {miniChatMode !== "none" && (
              <MiniChat
                containerId={containerId}
                containerTitle={title}
                roomId={miniChatRoomId}
                peerDeviceId={
                  miniChatMode === "one_to_one" ? otherMembers[0].deviceId : null
                }
                peerName={miniChatMode === "one_to_one" ? otherMembers[0].name : null}
                myDeviceId={myDeviceId}
                myName={myName}
                multiMemberReadOnly={miniChatMode === "multi_readonly"}
                onOpenChat={
                  miniChatMode === "one_to_one" && onOpenContainerChat
                    ? () => onOpenContainerChat(otherMembers[0].deviceId)
                    : undefined
                }
                highlightMessageId={deepLinkForThisBubble?.messageId ?? null}
                onHighlightConsumed={onMiniChatDeepLinkConsumed}
              />
            )}
    </>
  );

  // Support #68 — Untergruppe innerhalb der „Listen"-Sektion: keine eigene Karte,
  // kein eigenes Akkordeon. Kopf-Zeile (Name + Zähler + Stift), darunter dauerhaft
  // die Items. Das Auf-/Zuklappen macht die umgebende ListsSection.
  if (nested) {
    return (
      <div>
        <div className="flex items-stretch">
          <div className="flex-1 min-w-0 flex items-center gap-2 px-4 py-2.5">
            <span className="shrink-0">{icon}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-semibold text-fg truncate">{title}</span>
              <span className="block text-xs text-fg-muted">
                {subtitleOverride ??
                  t("day.bubbleCount", { open: openCount + extraOpen, total: totalCount + extraTotal })}
              </span>
            </span>
          </div>
          {onOpenEditContainer && (
            <button
              type="button"
              onClick={onOpenEditContainer}
              aria-label={t("day.bubbleEdit")}
              aria-current={editOpen ? "true" : undefined}
              className={`px-3 text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${editOpen ? "bg-surface-2" : ""}`}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {/* 2754 (0.1.68): the list's bubble head carries the X of its own
            invitation, as the task row does — the owner's only. */}
        {list && (list.invitedMembers?.length ?? 0) > 0 && !list.revoked && !isContentLockedFor(list, myDeviceId) && (
          <div className="px-4 pb-2">
            <TaskRowSendingState
              object="task-list"
              id={list.id}
              title={title}
              members={(list.invitedMembers ?? []).map((m) => m.deviceId)}
              myDeviceId={myDeviceId}
            />
          </div>
        )}
        {list?.revoked && (
          <div className="px-4 pt-1 pb-2">
            <NoticeBox tone="warning" icon={<AlertTriangle size={16} aria-hidden="true" />}>
              <p className="font-semibold">
                {list.revoked.origin === "removed"
                  ? t("day.listRevokedRemovedTitle")
                  : t("day.listRevokedDeletedTitle")}
              </p>
              <p className="mt-0.5">
                {list.revoked.origin === "removed"
                  ? t("day.listRevokedRemovedBody")
                  : t("day.listRevokedDeletedBody")}
              </p>
              <div className="flex flex-wrap gap-2 mt-2.5">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onKeepRevoked}
                  aria-label={t("day.listRevokedKeepAria", { list: title })}
                >
                  {t("day.listRevokedKeep")}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={onDeleteRevoked}
                  aria-label={t("day.listRevokedDeleteAria", { list: title })}
                >
                  {t("day.listRevokedDelete")}
                </Button>
              </div>
            </NoticeBox>
          </div>
        )}
        {bodyContent}
      </div>
    );
  }

  return (
    /* Aufklapp-Bereich (0.1.36) statt eines selbst gebauten Klapp-Kopfes: eigener
       Auf/Zu-Zustand, eigene Höhen-Animation und selbst gedrehter Pfeil sind damit
       weg. Der Baustein bringt dasselbe mit — Container, Trennstrich und die 0,18 s
       stimmen Klasse für Klasse mit dem überein, was hier von Hand stand, und die
       Animation klemmt bei „Animationen aus".

       Der Stift-Knopf saß vorher als Geschwister NEBEN dem Klapp-Knopf; genau
       dafür hat der Baustein die Rand-Zone `headerEnd`, in der er sein eigenes
       Tap-Ziel und seinen eigenen Namen behält (ein Knopf IM Knopf wäre ungültig).

       Kein `ariaLabel` mehr: der frühere Name „Aufklappen"/„Zuklappen" ersetzte
       den Titel und sagte damit nicht, WAS sich da auf- und zuklappt. Der Titel
       ist reiner Text, also ist er der Name — den Zustand trägt `aria-expanded`. */
    <CollapsibleSection
      variant="card"
      leading={icon}
      title={title}
      subtitle={
        subtitleOverride ??
        t("day.bubbleCount", { open: openCount + extraOpen, total: totalCount + extraTotal })
      }
      isOpen={expanded}
      onToggle={handleAccordionToggle}
      headerEnd={
        onOpenEditContainer ? (
          <button
            type="button"
            onClick={onOpenEditContainer}
            aria-label={t("day.bubbleEdit")}
            aria-current={editOpen ? "true" : undefined}
            className={`h-full min-h-[44px] min-w-[44px] px-3 border-s border-line text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${editOpen ? "bg-surface-2" : ""}`}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
        ) : undefined
      }
    >
      {bodyContent}
    </CollapsibleSection>
  );
}

/**
 * 5261: a confirmation task's report (member) and the owner's decision (5.60)
 * — for every place that shows task cards: Alltag and a group's card and page
 * (card 0.1.119). The caller shows the two sheets and closes them; this sends.
 */
export function useTaskApprovalActions({
  myDeviceId,
  myName,
  ownIds,
  todayIsoStr,
  refresh: refreshTasksAndLists,
}: {
  myDeviceId: string;
  myName: ShareableName;
  ownIds: Set<string>;
  todayIsoStr: string;
  refresh: () => void;
}) {
  /** Empfänger einer Freigabe-Nachricht (5.60): alle Mitglieder + Urheber, ohne
   *  mein Konto (2944 e5 — meine anderen Geräte gleicht der Geräte-Abgleich ab). */
  const approvalRecipients = useCallback(
    (task: Task): string[] => {
      const recipients = new Set<string>();
      for (const m of task.invitedMembers ?? []) {
        if (!isMineId(m.deviceId, myDeviceId, ownIds)) recipients.add(m.deviceId);
      }
      if (task.invitedBy && !isMineId(task.invitedBy, myDeviceId, ownIds)) recipients.add(task.invitedBy);
      return Array.from(recipients);
    },
    [myDeviceId, ownIds],
  );

  /** Meldet die eigene Erledigung einer Freigabe-Aufgabe (5.60) — mit optionalem
   *  Foto-Beweis: Blob in die Anhang-Ablage, Chunk-Fanout an die Empfänger, am
   *  Task reist nur der Verweis. Das Foto geht an JEDES belegte Gerät der
   *  Empfänger, nicht nur an die hinterlegte Kennung — die Auffächerung macht
   *  `announceAttachment` selbst (der Urheber entscheidet auch am Zweitgerät). */
  const handleSubmitApprovalReport = (task: Task, photo: ApprovalPhoto | null, occDate?: string) => {
    // 4115t: a viewer reports nothing — the task is only to look at.
    if (!myDeviceId || taskViewOnly(task)) return;
    const report = {
      reportedAt: new Date().toISOString(),
      ...(photo
        ? { attachmentId: newAttachmentId(), attachmentMime: photo.mime }
        : {}),
    };
    const updated = reportLocalApproval(task.id, myDeviceId, myName, report, occDate);
    if (!updated) return;
    const recipients = approvalRecipients(updated);
    const me = itemSpeakerOf(task, myDeviceId); // 3301 (H5c)
    if (photo && report.attachmentId) {
      void putAttachment(report.attachmentId, {
        dataUrl: photo.dataUrl,
        mime: photo.mime,
        groupId: task.id,
        scope: 'task',
      });
      // 3347g: the proof goes as the same identity as the report — and not at
      // all where the report does not go.
      if (me) {
        announceAttachment(report.attachmentId, {
          dataUrl: photo.dataUrl,
          mime: photo.mime,
          groupId: task.id,
          scope: 'task',
        }, recipients, me);
      }
    }
    if (!me) return;
    const msg: TaskApprovalReportMessage = {
      _t: 'task_approval_report',
      taskId: task.id,
      deviceId: me,
      name: me === myDeviceId ? myName : ownShareableNameAs(me),
      reportedAt: report.reportedAt,
      attachmentId: report.attachmentId,
      attachmentMime: report.attachmentMime,
      updatedAt: report.reportedAt,
      date: occDate,
    };
    window.dispatchEvent(new CustomEvent('aregoland-send-task-approval-report', {
      detail: { msg, recipientDeviceIds: recipients },
    }));
    refreshTasksAndLists();
  };

  /** Entscheidung des Urhebers (5.60): bestätigen oder ablehnen. Der optionale
   *  Ablehnungs-Text geht als normale 1:1-Nachricht mit Aufgaben-Pille in den
   *  Chat des Mitglieds (5.51-Mechanik). */
  const handleApprovalDecision = (
    task: Task,
    member: TaskInvitedMember,
    decision: 'approved' | 'rejected',
    rejectText?: string,
    occDate?: string,
  ) => {
    if (!myDeviceId) return;
    const updated = decideLocalApproval(task.id, member.deviceId, decision, occDate);
    if (!updated) { refreshTasksAndLists(); return; }
    // Familien-Belohnung (11.24): bestätigt der Verwalter die Freigabe eines
    // VERKNÜPFTEN Kindes, fällt EIN Punkt — pro VORKOMMEN bei wiederkehrenden
    // Aufgaben (occDate im Schlüssel + als Serien-Tag). Kein Punkt für ein Nicht-Kind.
    if (decision === 'approved') {
      const award = mintFamilyRewardOnConfirm(member.deviceId, task, occDate ?? todayIsoStr, occDate);
      if (award) announceFamilyReward(award);
    }
    const msg: TaskApprovalDecisionMessage = {
      _t: 'task_approval_decision',
      taskId: task.id,
      senderDeviceId: updated.invitedBy ?? itemSpeakerOf(updated, myDeviceId),
      memberDeviceId: member.deviceId,
      decision,
      updatedAt: updated.invitedMembers?.find((m) => m.deviceId === member.deviceId)?.updatedAt
        ?? new Date().toISOString(),
      date: occDate,
    };
    window.dispatchEvent(new CustomEvent('aregoland-send-task-approval-decision', {
      detail: { msg, recipientDeviceIds: approvalRecipients(updated) },
    }));
    if (decision === 'rejected' && rejectText) {
      // Ablehnungs-Text als normale 1:1-Nachricht mit Aufgaben-Pille (5.51):
      // lokal in den Verlauf, dann über den bestehenden task_discussion-Sendepfad.
      // 3301 (H5c): in the conversation of the identity the task belongs to.
      const me = itemSpeakerOf(updated, myDeviceId);
      if (!me) { refreshTasksAndLists(); return; }
      const roomId = deriveRoomId(me, member.deviceId);
      const msgId = `tdm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const stored: StoredMessage = {
        id: msgId,
        text: rejectText,
        sender: "me",
        timestamp: clockStamp(),
        // „Wartet", bis der Versand gelingt (2944 e20, wie im Mini-Chat).
        status: "pending",
        type: "task_discussion_marker",
        relatedTaskId: task.id,
        relatedTaskTitle: task.title,
      };
      saveHistory(roomId, [...loadHistory(roomId), stored]);
      window.dispatchEvent(new CustomEvent("aregoland-chat-history-changed", {
        detail: { roomId },
      }));
      window.dispatchEvent(new CustomEvent("aregoland-send-task-discussion", {
        detail: {
          peerDeviceId: member.deviceId,
          fromDeviceId: me,
          msgId,
          text: rejectText,
          relatedTaskId: task.id,
          relatedTaskTitle: task.title,
        },
      }));
    }
    refreshTasksAndLists();
  };

  return { submitReport: handleSubmitApprovalReport, decide: handleApprovalDecision };
}

/**
 * The buttons of a task card — Erledigt, Verschieben, Absagen, Wieder öffnen,
 * the multi-tap counter — for every place that shows task cards (Alltag, a
 * group's card and its tasks page; card 0.1.119, 4698). The member status of a
 * shared task goes to its members and owner from here, as it always did from
 * Alltag. `onReport` is asked when a confirmation task needs its report sheet.
 */
/**
 * The task's content to its people (1108d) — a new task, or an edit; the
 * receivers merge by `updatedAt`. 3301 (H5c): sent as the own identity the
 * task belongs to (a profile's: the profile).
 */
function sendTaskContent(task: Task, recipientDeviceIds: string[], myDeviceId: string, myName: ShareableName): void {
  if (recipientDeviceIds.length === 0 || !myDeviceId) return;
  const me = itemSpeakerOf(task, myDeviceId);
  if (!me) return;
  const msg: TaskInviteMessage = {
    _t: 'task_invite',
    taskId: task.id,
    senderDeviceId: me,
    senderName: me === myDeviceId ? myName : ownShareableNameAs(me),
    task,
    members: task.invitedMembers ?? [],
  };
  window.dispatchEvent(new CustomEvent('aregoland-send-task-invite', {
    detail: { msg, recipientDeviceIds },
  }));
}

export function useTaskCardActions({
  tasks,
  taskLists,
  myDeviceId,
  myName,
  ownIds,
  todayIsoStr,
  refresh: refreshTasksAndLists,
  onReport: setReportingTask,
}: {
  tasks: Task[];
  taskLists: TaskList[];
  myDeviceId: string;
  myName: ShareableName;
  ownIds: Set<string>;
  todayIsoStr: string;
  refresh: () => void;
  onReport: (r: { task: Task; occDate?: string }) => void;
}) {
  /** Broadcastet eigenen Status-Wechsel an alle Eingeladenen + Sender (1108d). */
  const dispatchTaskStatusUpdate = useCallback(
    (
      task: Task,
      status: TaskStatus,
      occDate?: string,
      snoozedUntil?: string,
      cancel?: { cancel: 'set' | 'lift'; cancelAt: string },
    ) => {
      if (!myDeviceId || !task.invitedMembers) return;
      // Meine anderen Geräte bekommen den Stand über den Geräte-Abgleich, nicht
      // als „Mitglied" (2944 e5).
      const recipients = new Set<string>();
      for (const m of task.invitedMembers) {
        if (!isMineId(m.deviceId, myDeviceId, ownIds)) recipients.add(m.deviceId);
      }
      if (task.invitedBy && !isMineId(task.invitedBy, myDeviceId, ownIds)) recipients.add(task.invitedBy);
      if (recipients.size === 0) return;
      // Der Stempel des eigenen Eintrags (bzw. Vorkommens) — derselbe Wert, den
      // `setLocalMemberStatus` lokal gesetzt hat, damit beide Seiten gleich ordnen.
      const own = ownEntryOf(task, myDeviceId, ownIds);
      const stamp = (occDate ? own?.occurrences?.[occDate]?.updatedAt : own?.updatedAt)
        ?? new Date().toISOString();
      const me = itemSpeakerOf(task, myDeviceId); // 3301 (H5c)
      if (!me) return;
      const msg: TaskStatusUpdateMessage = {
        _t: 'task_status_update',
        taskId: task.id,
        deviceId: me,
        name: me === myDeviceId ? myName : ownShareableNameAs(me),
        status,
        updatedAt: stamp,
        // Wiederkehrend (2944 e6): der Stand gilt für DIESES Vorkommen. Ohne
        // `date` (ältere Version) gilt er für die ganze Aufgabe.
        ...(occDate && task.recurrence ? { date: occDate } : {}),
        ...(status === 'snoozed' && snoozedUntil ? { snoozedUntil } : {}),
        // 3300n: „Absagen"/„Rückgängig" on a shared task, for everyone.
        ...(cancel ?? {}),
      };
      window.dispatchEvent(new CustomEvent('aregoland-send-task-status-update', {
        detail: { msg, recipientDeviceIds: Array.from(recipients) },
      }));
    },
    [myDeviceId, myName, ownIds],
  );

  /** Sendet Listen-Item-Status an Listen-Mitglieder (für reine Listen-Mitglieder,
   *  die das Item selbst nicht direkt eingeladen sind — siehe 5.41). */
  const broadcastListItemStatus = (target: Task, next: TaskStatus, occDate?: string, snoozedUntil?: string) => {
    if (!target.listId || !myDeviceId) return;
    const list = taskLists.find((l) => l.id === target.listId);
    if (!list?.invitedMembers || list.invitedMembers.length === 0) return;
    const recipients = list.invitedMembers
      .map((m) => m.deviceId)
      .filter((id) => !isMineId(id, myDeviceId, ownIds));
    if (list.invitedBy && !isMineId(list.invitedBy, myDeviceId, ownIds)) {
      recipients.push(list.invitedBy);
    }
    if (recipients.length === 0) return;
    const own = ownEntryOf(target, myDeviceId, ownIds);
    const me = itemSpeakerOf(list, myDeviceId); // 3301 (H5c)
    if (!me) return;
    const msg: TaskListItemStatusMessage = {
      _t: 'task_list_item_status',
      listId: target.listId,
      taskId: target.id,
      deviceId: me,
      name: me === myDeviceId ? myName : ownShareableNameAs(me),
      status: next,
      updatedAt: (occDate ? own?.occurrences?.[occDate]?.updatedAt : own?.updatedAt) ?? new Date().toISOString(),
      ...(occDate && target.recurrence ? { date: occDate } : {}),
      ...(next === 'snoozed' && snoozedUntil ? { snoozedUntil } : {}),
    };
    window.dispatchEvent(new CustomEvent('aregoland-send-task-list-item-status', {
      detail: { msg, recipientDeviceIds: Array.from(new Set(recipients)) },
    }));
  };

  /** Gemeinsamer Toggle-Pfad für Bubble-Items — deckt freistehende Aufgaben,
   *  Listen-Items, Sub-Aufgaben und Recurrence-Vorkommen ab. */
  const handleToggleItem = (taskId: string) => {
    const occ = parseTaskOccurrenceId(taskId);
    const masterId = occ ? occ.masterId : taskId;
    const master = tasks.find((t) => t.id === masterId);
    if (!master) return;
    // 5267x (Aras Q1142): on a task taken in turns the creator's tick counts
    // for the one up — an approval mark on their entry, sent to the task's people.
    const turn = occ && master.turns ? taskTurn(master, occ.date) : null;
    if (turn && occ && !isMineId(turn.up, myDeviceId, ownIds) && !isContentLockedFor(master, myDeviceId)) {
      if (turn.done) return;
      const updated = decideLocalApproval(master.id, turn.up, 'approved', occ.date);
      refreshTasksAndLists();
      if (!updated || !myDeviceId) return;
      const recipients = new Set<string>();
      for (const m of updated.invitedMembers ?? []) if (!isMineId(m.deviceId, myDeviceId, ownIds)) recipients.add(m.deviceId);
      const msg: TaskApprovalDecisionMessage = {
        _t: 'task_approval_decision',
        taskId: updated.id,
        senderDeviceId: updated.invitedBy ?? itemSpeakerOf(updated, myDeviceId),
        memberDeviceId: turn.up,
        decision: 'approved',
        updatedAt: updated.invitedMembers?.find((m) => m.deviceId === turn.up)?.updatedAt ?? new Date().toISOString(),
        date: occ.date,
      };
      window.dispatchEvent(new CustomEvent('aregoland-send-task-approval-decision', {
        detail: { msg, recipientDeviceIds: [...recipients] },
      }));
      return;
    }
    // Selbst-Deselektion (5.66): der Urheber, der NICHT mitmacht, hat keinen
    // eigenen Erledigungs-Status — ein Tap darf ihn nicht als Mitglied wieder
    // einfügen (setLocalMemberStatus legt sonst eine Zeile an). Nichts tun.
    if (ownerNotParticipating(master, myDeviceId, ownIds)) return;
    // 4115t: a viewer only looks — no tick of its own.
    if (taskViewOnly(master)) return;
    const ownMember = ownEntryOf(master, myDeviceId, ownIds);
    const currentStatus: TaskStatus =
      isInvitedTask(master) ? (ownMember?.status ?? 'open') : (master.status ?? 'open');
    const isRecOcc = !!occ && !!master.recurrence;
    // 5267: with „Wie oft am Tag" the day is done at its count.
    const occStatus = isRecOcc && master.completedDates && (master.completedDates[occ!.date] ?? 0) >= taskTicksNeeded(master)
      && (master.completedDates[occ!.date] ?? 0) > 0
      ? 'done'
      : 'open';
    const effective = isRecOcc ? occStatus : currentStatus;
    const nextStatus: TaskStatus = effective === 'done' ? 'open' : 'done';
    // Multi-Tap ist seit 1161d Opt-in (Default aus): nur aktiv, wenn der Nutzer
    // `allowMultiTap` ausdrücklich eingeschaltet hat.
    const multiTap = isMultiTapTask(master) || (!!master.recurrence && master.allowMultiTap === true);

    if (isInvitedTask(master) && myDeviceId) {
      // Freigabe-Aufgabe (5.60): als Mitglied (nicht Urheber) läuft „erledigt"
      // über den Melde-Weg — der Status bleibt offen, bis der Urheber bestätigt.
      // Tap im Schwebe-Zustand zieht die Meldung zurück (Status-Update `open`
      // räumt sie auf beiden Seiten). Der Urheber selbst hakt normal ab.
      const ownEntry = ownMember;
      // Konto-weit (2944 e5): am Zweitgerät des Urhebers ist es MEINE Aufgabe —
      // dort hake ich normal ab statt zu melden.
      const isApprovalMember =
        master.requiresApproval &&
        !!master.invitedBy && !isMineId(master.invitedBy, myDeviceId, ownIds);
      // Wiederkehrende Freigabe-Aufgabe (11.24): pro Vorkommen melden. Bestätigt
      // → nichts mehr zu tun; gemeldet → der Tap zieht die Meldung dieses
      // Vorkommens zurück (wie beim Einzel-Slot, P8-3).
      if (isApprovalMember && master.recurrence && occ) {
        const d = occ.date;
        if (ownEntry?.approvedDates?.[d]) return;
        if (ownEntry?.pendingApprovals?.[d]) {
          const updated = setLocalMemberStatus(taskId, myDeviceId, myName, 'open');
          if (updated) {
            dispatchTaskStatusUpdate(updated, 'open', d);
            if (master.listId) broadcastListItemStatus(updated, 'open', d);
          }
          refreshTasksAndLists();
          return;
        }
        setReportingTask({ task: master, occDate: d });
        return;
      }
      if (isApprovalMember && !master.recurrence && ownEntry?.pendingApproval) {
        const updated = setLocalMemberStatus(taskId, myDeviceId, myName, 'open');
        if (updated) {
          dispatchTaskStatusUpdate(updated, 'open');
          if (master.listId) broadcastListItemStatus(updated, 'open');
        }
        refreshTasksAndLists();
        return;
      }
      if (isApprovalMember && !master.recurrence && nextStatus === 'done') {
        setReportingTask({ task: master });
        return;
      }
      const updated = setLocalMemberStatus(taskId, myDeviceId, myName, nextStatus);
      if (updated) {
        // Wiederkehrend: der Stand gilt nur für dieses Vorkommen (2944 e6).
        const occDate = isRecOcc ? occ!.date : undefined;
        dispatchTaskStatusUpdate(updated, nextStatus, occDate);
        if (master.listId) broadcastListItemStatus(updated, nextStatus, occDate);
      }
    } else if (multiTap) {
      // Multi-Tap-Pfad (Variante B, 1161d): das Häkchen togglet. Ist das Vorkommen
      // schon erledigt (Zähler ≥ 1), wählt ein Tap es komplett wieder ab (Zähler 0);
      // sonst markiert er +1. Weiter hochzählen läuft über die Counter-Pille (+1),
      // -1-Korrektur über deren Long-Press.
      if (!master.recurrence) {
        // 5267: a one-off task with „Wie oft am Tag" — done takes one tick back.
        if (effective === 'done') unmarkTaskDone(taskId);
        else markTaskDone(taskId);
      } else if (effective === 'done') {
        clearTaskOccurrence(masterId, occ ? occ.date : todayIsoStr);
      } else {
        markTaskDone(taskId);
      }
    } else if (effective === 'done') {
      updateTask(taskId, { status: 'open', snoozedUntil: undefined });
    } else {
      markTaskDone(taskId);
    }
    refreshTasksAndLists();
  };

  /** Multi-Tap-Counter-Pille +1 — explizit nur Increment (egal welcher Status). */
  const handleIncrementCounter = (taskId: string) => {
    const masterId = parseTaskOccurrenceId(taskId)?.masterId ?? taskId;
    if (taskViewOnly(tasks.find((t) => t.id === masterId))) return; // 4115t
    markTaskDone(taskId);
    refreshTasksAndLists();
  };

  /** Counter-Korrektur -1 — Long-Press auf der Multi-Tap-Counter-Pille (1155c).
   *  Eingeladene Aufgaben nicht betroffen (deren Status lebt im Member-Eintrag). */
  const handleDecrementCounter = (taskId: string) => {
    const occ = parseTaskOccurrenceId(taskId);
    const masterId = occ ? occ.masterId : taskId;
    const master = tasks.find((t) => t.id === masterId);
    if (!master) return;
    if (isInvitedTask(master) || taskViewOnly(master)) return;
    unmarkTaskDone(taskId);
    refreshTasksAndLists();
  };

  const handleSnoozeItem = (taskId: string, untilDay: string) => {
    const occ = parseTaskOccurrenceId(taskId);
    const masterId = occ ? occ.masterId : taskId;
    const master = tasks.find((t) => t.id === masterId);
    // Same as the tick (5.66): the owner who deselected themselves has no own
    // status to snooze — setLocalMemberStatus would add them back (P8-2).
    // 5267w (Aras 5267am): a task with „Muss bis …" its creator moves is moved
    // for everybody — the new day becomes its due day, open again, with the
    // same „Bis"; it travels as an edit of the task.
    if (master && !occ && !master.recurrence && master.dueTime && master.dueDate && !isContentLockedFor(master, myDeviceId)) {
      const moved = updateTask(master.id, { dueDate: untilDay, status: 'open', snoozedUntil: undefined });
      refreshTasksAndLists();
      if (moved) {
        const reached = [
          ...(moved.invitedMembers ?? []).map((m) => m.deviceId).filter((id) => !isMineId(id, myDeviceId, ownIds)),
          ...taskViewerTargets(moved, myDeviceId),
        ];
        sendTaskContent(moved, [...new Set(reached)], myDeviceId, myName);
      }
      return;
    }
    if (master && ownerNotParticipating(master, myDeviceId, ownIds)) return;
    if (taskViewOnly(master)) return; // 4115t: a viewer snoozes nothing
    if (master && isInvitedTask(master) && myDeviceId) {
      const updated = setLocalMemberStatus(taskId, myDeviceId, myName, 'snoozed', untilDay);
      if (updated) {
        const occDate = occ && master.recurrence ? occ.date : undefined;
        dispatchTaskStatusUpdate(updated, 'snoozed', occDate, untilDay);
        if (master.listId) broadcastListItemStatus(updated, 'snoozed', occDate, untilDay);
      }
    } else {
      snoozeTask(taskId, untilDay);
    }
    refreshTasksAndLists();
  };

  /** „Absagen" (3300c) — an own task only for me; a shared one for everyone (3300n). */
  const handleCancelItem = (taskId: string) => {
    const occ = parseTaskOccurrenceId(taskId);
    const masterId = occ?.masterId ?? taskId;
    const master = tasks.find((t) => t.id === masterId);
    if (!master) return;
    if (taskViewOnly(master)) return; // 4115t: a viewer calls nothing off
    if (isInvitedTask(master)) {
      // Geteilt (Aras 3300m): abgesagt ist sie für ALLE — die Marke hier, und
      // dieselbe geht an jedes Mitglied und den Urheber.
      sendSharedCancel(master, occ?.date, false);
      return;
    }
    cancelTask(taskId);
    refreshTasksAndLists();
  };

  /** Call a shared task (or one occurrence) off for everyone, or lift that (3300n). */
  const sendSharedCancel = (master: Task, occDate: string | undefined, lift: boolean) => {
    if (!myDeviceId) return;
    const key = master.recurrence ? occDate : CANCEL_MARK_ONE_OFF;
    if (!key) return;
    const at = new Date().toISOString();
    const updated = applyTaskCancelMark(master.id, key, {
      by: myDeviceId,
      name: myName,
      at,
      ...(lift ? { lifted: true as const } : {}),
    });
    if (updated) {
      // Der eigene Stand bleibt, wie er ist — mitgeschickt wird er nur, weil das
      // Paket ihn trägt (eine ältere Gegenseite ändert dann nichts).
      const own = ownEntryOf(updated, myDeviceId, ownIds);
      const ownStatus: TaskStatus = own ? memberStatusOn(own, master.recurrence ? occDate : undefined) : 'open';
      dispatchTaskStatusUpdate(updated, ownStatus, master.recurrence ? occDate : undefined, undefined, {
        cancel: lift ? 'lift' : 'set',
        cancelAt: at,
      });
    }
    refreshTasksAndLists();
  };

  /** „Wieder öffnen" / „Rückgängig" (3300c): back to open, whatever finished it. */
  const handleReopenItem = (taskId: string) => {
    const masterId = parseTaskOccurrenceId(taskId)?.masterId ?? taskId;
    const master = tasks.find((t) => t.id === masterId);
    if (!master) return;
    if (taskViewOnly(master)) return; // 4115t
    if (isInvitedTask(master)) {
      const occ = parseTaskOccurrenceId(taskId);
      const cancelled = occ ? !!master.cancelledDates?.[occ.date] : !!master.cancelledAt;
      // Abgesagt: „Rückgängig"/„Wieder öffnen" holt sie für ALLE zurück (3300n).
      if (cancelled) {
        sendSharedCancel(master, occ?.date, true);
        return;
      }
      // Erledigt: der eigene Mitglieds-Stand geht zurück auf offen — derselbe
      // Weg wie das frühere Abwählen des Häkchens.
      handleToggleItem(taskId);
      return;
    }
    reopenTask(taskId);
    refreshTasksAndLists();
  };

  return {
    dispatchTaskStatusUpdate,
    handleToggleItem,
    handleIncrementCounter,
    handleDecrementCounter,
    handleSnoozeItem,
    handleCancelItem,
    handleReopenItem,
  };
}

/**
 * „Ich" konto-weit (2944 e5): dieses Gerät ODER eines meiner verknüpften Geräte.
 * Eine auf dem Erstgerät angelegte geteilte Aufgabe trägt dessen Kennung als
 * `invitedBy` — am Zweitgerät ist sie trotzdem MEINE (bearbeiten, prüfen,
 * zurückziehen), und mein Mitglieder-Eintrag kann unter der anderen Kennung stehen.
 */
function isMineId(id: string | undefined, myDeviceId: string, own: Set<string>): boolean {
  return !!id && (id === myDeviceId || own.has(id));
}

/** Konto-weite eigene Geräte-Kennungen, einmal pro Gerät gelesen (2944 e5). */
export function useOwnIds(myDeviceId: string): Set<string> {
  return useMemo(() => {
    const own = ownDeviceIds();
    if (myDeviceId) own.add(myDeviceId);
    return own;
  }, [myDeviceId]);
}

/** Mein Mitglieder-Eintrag, konto-weit gesucht (2944 e5). */
function ownEntryOf(task: Task, myDeviceId: string, own: Set<string>): TaskInvitedMember | undefined {
  const i = ownMemberIndex(task.invitedMembers, myDeviceId, own);
  return i >= 0 ? task.invitedMembers![i] : undefined;
}

/** Datum des Vorkommens (`master@YYYY-MM-DD`) — sonst `undefined`. */
function occurrenceDateOf(item: Task): string | undefined {
  return parseTaskOccurrenceId(item.id)?.date;
}

function effectiveStatus(item: Task, myDeviceId: string, own: Set<string>): TaskStatus {
  const members = item.invitedMembers ?? [];
  const invited = members.length > 0;
  if (!invited) return item.status;
  // Vorkommen einer geteilten Serie (2944 e6): pro Tag. Mein Stand liegt in den
  // eigenen Vorkommen-Maps (das Vorkommen trägt ihn als `status`), bei einer
  // Freigabe-Serie im Bestätigt-Stand des Tages.
  const date = occurrenceDateOf(item);
  const ownMember = ownEntryOf(item, myDeviceId, own);
  if (ownMember) {
    if (!date) return ownMember.status;
    // Only a member's done waits for the owner; the owner's own entry carries
    // its tick like any shared series (5.60, audit P8-1).
    if (item.requiresApproval && !isMineId(item.invitedBy, myDeviceId, own)) {
      return ownMember.approvedDates?.[date] ? 'done' : 'open';
    }
    return item.status;
  }
  // Urheber ohne eigene Teilnahme (5.66): kein eigener Status → aus den
  // Teilnehmern ableiten (erledigt, sobald ALLE Teilnehmer erledigt sind).
  return members.every((m) => memberStatusOn(m, date) === 'done') ? 'done' : 'open';
}

/** Urheber (`invitedBy`) einer geteilten Aufgabe, der selbst KEIN Teilnehmer ist
 *  (5.66) — er stellt die Aufgabe nur, hat keinen eigenen Erledigungs-Status.
 *  Konto-weit (2944 e5): auch am Zweitgerät des Urhebers. */
function ownerNotParticipating(item: Task, myDeviceId: string, own: Set<string>): boolean {
  const members = item.invitedMembers ?? [];
  return members.length > 0
    && isMineId(item.invitedBy, myDeviceId, own)
    && !members.some((m) => isMineId(m.deviceId, myDeviceId, own));
}

/**
 * Eine Item-Reihe innerhalb einer Container-Bubble — deckt Top-Level-Items,
 * Sub-Aufgaben (nested) und Recurrence-Vorkommen ab. Long-Press auf der Reihe
 * öffnet das Snooze-Menü. Multi-Tap-Counter-Pille rechts neben der Checkbox
 * erscheint, wenn `completedDates[day] > 0` — Tap auf die Pille = +1, Long-Press
 * auf die Pille = -1 (Counter-Korrektur, 1155c; ab Zähler 1 seit 1161d).
 */
function ItemRow({
  item,
  allTasks,
  subs,
  timeBlockById,
  blockTypeCatalog,
  myDeviceId,
  day,
  todayIso,
  onToggle,
  onIncrement,
  onDecrement,
  onSnooze,
  onOpenItem,
  onOpenApproval,
  onKeepRevoked,
  onDeleteRevoked,
  nested = false,
  calendarEvents,
}: {
  item: Task;
  allTasks: Task[];
  /** Termine für die Blocker-Auswertung „Neu für dich" (805). */
  calendarEvents: CalendarEvent[];
  subs: Task[];
  /** Zeitblock-Lookup für die Block-Pille (5.58). */
  timeBlockById: Map<string, TimeBlock>;
  blockTypeCatalog: BlockTypeDef[];
  myDeviceId: string;
  day: string;
  todayIso: string;
  onToggle: (id: string) => void;
  onIncrement: (id: string) => void;
  onDecrement: (id: string) => void;
  onSnooze: (id: string, until: string) => void;
  onOpenItem: (task: Task) => void;
  /** Öffnet den Prüf-Dialog des Urhebers für eine gemeldete Erledigung (5.60). */
  onOpenApproval?: (task: Task, member: TaskInvitedMember, occDate?: string) => void;
  /** „Behalten"/„Löschen" auf einer zurückgezogenen geteilten Aufgabe (817g). */
  onKeepRevoked?: (id: string) => void;
  onDeleteRevoked?: (id: string) => void;
  nested?: boolean;
}) {
  const openTaskId = useContext(OpenTaskContext);
  const { t } = useTranslation();

  const occ = parseTaskOccurrenceId(item.id);
  const masterId = occ ? occ.masterId : item.id;
  const master = allTasks.find((t) => t.id === masterId) ?? item;

  const ownIds = useOwnIds(myDeviceId);
  const ownMember = ownEntryOf(master, myDeviceId, ownIds);
  const isInvited = (master.invitedMembers?.length ?? 0) > 0;
  // Urheber, der selbst nicht mitmacht (5.66): kein eigener Erledigungs-Status —
  // statt einer Checkbox nur eine „zugewiesen"-Markierung; das Prüfen läuft über
  // den Freigabe-Knopf (5.60). „Erledigt", wenn ALLE Teilnehmer erledigt sind.
  // 4115t: a viewer of a group task has no own state either — it reads like
  // the owner who does not take part, and has no box to tick.
  const viewOnly = taskViewOnly(master);
  const ownerAssignedOnly = ownerNotParticipating(master, myDeviceId, ownIds) || (viewOnly && isInvited);
  const noTick = ownerAssignedOnly || viewOnly;
  // Wiederkehrende Freigabe-Aufgabe (11.24): der Bestätigt-Stand eines Vorkommens
  // lebt in `approvedDates[day]` (nicht in `completedDates`). Eigene Sicht = eigener
  // Eintrag; Urheber-Sicht (nicht teilnehmend) = alle Teilnehmer haben bestätigt.
  const isRecApproval = !!master.requiresApproval && isInvited && !!master.recurrence && !!occ;
  const nonOwnerMembers = (master.invitedMembers ?? []).filter((m) => m.deviceId !== master.invitedBy);
  // Vorkommen einer geteilten Serie (2944 e6): Stand PRO TAG — der eigene aus den
  // eigenen Vorkommen-Maps (das Vorkommen `item` trägt ihn), der der anderen aus
  // ihren `occurrences[day]`.
  const occDate = occ?.date;
  const ownStatus = ownerAssignedOnly
    ? ((master.invitedMembers ?? []).every((m) => memberStatusOn(m, occDate) === "done") ? "done" : "open")
    : occDate
      ? item.status
      : (ownMember?.status ?? master.status);
  // The owner who takes part ticks their own occurrence directly (5.60): their
  // entry never gets `approvedDates`, so it reads like any shared series (P8-1).
  const readsApproval = isRecApproval && !isMineId(master.invitedBy, myDeviceId, ownIds);
  const isDone = isRecApproval && ownerAssignedOnly
    ? (nonOwnerMembers.length > 0 && nonOwnerMembers.every((m) => !!m.approvedDates?.[day]))
    : readsApproval
      ? !!ownMember?.approvedDates?.[day]
      : (isInvited ? ownStatus : item.status) === "done";
  const isSnoozed = !readsApproval && (isInvited ? ownStatus : item.status) === "snoozed";
  const isRecurrenceInstance = !!occ;
  const hasReminder = !!master.reminder;
  // Multi-Tap seit 1161d Opt-in (Default aus) — nur bei ausdrücklich gesetztem Flag.
  const allowMultiTap = isMultiTapTask(master) && !isInvited;
  const completedCount = master.completedDates?.[day] ?? 0;
  // Pille schon ab Zähler 1: das Häkchen togglet (Variante B), Hochzählen läuft
  // über die Pille — also muss sie erscheinen, sobald das Vorkommen erledigt ist.
  const showCounterPill = allowMultiTap && completedCount > 0;
  const becameVisibleDate = getTaskBecameVisibleDate(master, allTasks, calendarEvents);
  const isNew =
    taskDependencies(master).length > 0 && becameVisibleDate === todayIso && day === todayIso;
  // Zeitblock-Zuordnung (5.58): Verweis ins Leere (gelöschter Block, geteilte
  // Aufgabe mit fremder Block-ID) → keine Pille.
  const assignedBlock = master.timeBlockId
    ? timeBlockById.get(master.timeBlockId)
    : undefined;

  // Freigabe-Aufgabe (5.60): eigener Schwebe-Zustand (gemeldet, wartet auf den
  // Urheber) + als Urheber die gemeldeten Mitglieder zum Prüfen.
  const isApprovalTask = !!master.requiresApproval && isInvited;
  // Schwebe: wiederkehrend pro Vorkommen (pendingApprovals[day]), sonst Einzel-Slot.
  const ownPendingApproval = !isApprovalTask
    ? undefined
    : (master.recurrence ? ownMember?.pendingApprovals?.[day] : ownMember?.pendingApproval);
  return (
    <div className={`relative ${nested ? "ps-6" : ""}`}>
      <AppContextMenu actions={noTick ? [] : snoozeActions(day, t, (until) => onSnooze(item.id, until))}>
      <div
        /* 0.1.83: `gap-1` and no negative side margin on any control in the
           row — three 44-px targets side by side leave no gap to pull a
           transparent extension out of. No `opacity-70` on a done row either:
           every control in it stays live, and done-ness is said by the ticked
           box, `line-through` and `text-fg-muted` (0.1.2). */
        className={`flex items-start gap-1 px-2 py-1.5 rounded-xl ${nested ? "" : "hover:bg-surface-2"}`}
      >
        {nested && (
          <CornerDownRight size={12} className="mt-1.5 text-fg-muted shrink-0" aria-hidden="true" />
        )}
        {!nested && master.color && (
          <div
            className={`mt-1 w-1 h-6 rounded-full shrink-0 ${eventColorSurface(master.color).className}`}
            style={eventColorSurface(master.color).style}
            aria-hidden="true"
          />
        )}
        {noTick ? (
          // Nicht interaktiv: der Urheber hakt nicht ab, er stellt + bestätigt nur.
          <span
            className={`mt-0.5 w-4 h-4 rounded border-2 shrink-0 flex items-center justify-center ${
              isDone ? "bg-accent border-accent text-accent-fg" : "border-line text-fg-muted"
            }`}
            aria-label={viewOnly ? t("day.taskViewOnly") : t("day.taskAssignedByMe")}
          >
            {isDone ? <Check size={10} aria-hidden="true" /> : <CornerDownRight size={9} aria-hidden="true" />}
          </span>
        ) : (
          /* 1172g: Ziel 44, Bild 16. Das Haekchen SIEHT aus wie vorher (16 px
             Kasten), aber der Knopf darum misst volle 44 × 44 — vorher war er
             selbst nur 16 × 16 und riss damit das EAA-Ziel (R5) um fast das
             Dreifache. Dieselbe Form wie beim Loesch-Abzeichen am Profilbild
             (0.1.7): der Knopf traegt die Trefferflaeche, der innere Kasten die
             Optik. Gefunden vom Ansichts-Modus des UI-Standard-Pruefers.
             0.1.83: the former `-ms-3.5 -me-3.5` pulled the extra width back
             out of the row's 8-px gap and handed 7 px of this box to the title
             button (2151j) — the button now owns its full 44 px of layout. */
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggle(item.id); }}
            className="w-11 h-11 shrink-0 flex items-center justify-center"
            aria-label={
              ownPendingApproval
                ? t("day.approvalWithdraw")
                : isDone ? t("day.taskUncheck") : t("day.taskCheck")
            }
          >
            <span
              className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${
                isDone
                  ? "bg-accent border-accent text-accent-fg"
                  : ownPendingApproval
                    ? "border-warning text-warning"
                    : "border-line"
              }`}
              aria-hidden="true"
            >
              {isDone && <Check size={10} aria-hidden="true" />}
              {!isDone && ownPendingApproval && <Clock3 size={10} aria-hidden="true" />}
            </span>
          </button>
        )}
        {showCounterPill && (
          <MultiTapCounter
            count={completedCount}
            onIncrement={() => onIncrement(item.id)}
            onDecrement={() => onDecrement(item.id)}
          />
        )}
        <button
          type="button"
          onClick={() => onOpenItem(item)}
          aria-label={t("day.taskOpenEditor")}
          aria-current={openTaskId === item.id ? "true" : undefined}
          /* 1172g: `min-h-[44px]` ist das EAA-Tap-Ziel (R5). Die Hoehe kam
             vorher allein vom Text — die Zeile mass 300 × 20 px. */
          className={`flex-1 min-w-0 min-h-[44px] flex flex-col justify-center text-start ${openTaskId === item.id ? "bg-surface-2 rounded-lg" : ""}`}
        >
          <div className={`text-sm flex items-center gap-1.5 ${
            isDone ? "line-through text-fg-muted" : nested ? "text-fg-muted" : "text-fg"
          }`}>
            <span className="truncate">{item.title}</span>
            {isRecurrenceInstance && (
              <span className="text-[10px] text-accent shrink-0" title={t("day.taskRecurring")}>↻</span>
            )}
            {hasReminder && (
              <AlarmClock size={11} className="text-warning shrink-0" aria-label={t("day.taskHasReminder")} />
            )}
            {assignedBlock && (
              <TimeBlockPill block={assignedBlock} catalog={blockTypeCatalog} />
            )}
            {isInvited && (
              <InlineMemberStatus
                members={master.invitedMembers ?? []}
                myDeviceId={myDeviceId}
                ownIds={ownIds}
                date={occDate}
              />
            )}
            {ownPendingApproval && (
              <span className="inline-flex items-center gap-1 h-4 px-1.5 rounded-full text-[10px] font-semibold bg-warning-soft border border-warning/30 text-warning shrink-0">
                <Clock3 size={9} aria-hidden="true" />
                {t("day.approvalPendingPill")}
              </span>
            )}
            {isNew && (
              <span className="inline-flex items-center gap-1 h-4 px-1.5 rounded-full text-[10px] font-semibold bg-icon-cyan-soft border border-icon-cyan/30 text-icon-cyan shrink-0">
                <Sparkles size={9} />
                {t("day.newForYou")}
              </span>
            )}
          </div>
          {isSnoozed && (item.snoozedUntil || master.snoozedUntil) && (
            <div className="text-xs text-warning flex items-center gap-1 mt-0.5">
              <AlarmClock size={12} />
              {t("day.snoozedUntil", { date: (item.snoozedUntil ?? master.snoozedUntil ?? '').slice(0, 10) })}
            </div>
          )}
          {isInvited && (
            <MemberRow
              members={master.invitedMembers ?? []}
              myDeviceId={myDeviceId}
              ownIds={ownIds}
              invitedBy={master.invitedBy}
              date={occDate}
            />
          )}
        </button>
      </div>
      </AppContextMenu>
      {!nested && (
        <TaskRowExtras
          master={master}
          myDeviceId={myDeviceId}
          day={day}
          indentClass="ms-8"
          onOpenApproval={onOpenApproval}
          onKeepRevoked={onKeepRevoked}
          onDeleteRevoked={onDeleteRevoked}
        />
      )}
      {subs.length > 0 && (
        <div className="space-y-1">
          {subs.map((sub) => (
            <ItemRow
              key={sub.id}
              item={sub}
              allTasks={allTasks}
              calendarEvents={calendarEvents}
              subs={[]}
              timeBlockById={timeBlockById}
              blockTypeCatalog={blockTypeCatalog}
              myDeviceId={myDeviceId}
              day={day}
              todayIso={todayIso}
              onToggle={onToggle}
              onIncrement={onIncrement}
              onDecrement={onDecrement}
              onSnooze={onSnooze}
              onOpenItem={onOpenItem}
              onOpenApproval={onOpenApproval}
              onKeepRevoked={onKeepRevoked}
              onDeleteRevoked={onDeleteRevoked}
              nested
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What stands under a task row or card (3300c: shared by both): the X of its
 * own invitation (0.1.68), the notice when the creator withdrew it (817g), and
 * — for the creator — one „prüfen" button per reported member (5.60).
 */
function TaskRowExtras({
  master,
  myDeviceId,
  day,
  indentClass = "",
  onOpenApproval,
  onKeepRevoked,
  onDeleteRevoked,
}: {
  master: Task;
  myDeviceId: string;
  day: string;
  indentClass?: string;
  onOpenApproval?: (task: Task, member: TaskInvitedMember, occDate?: string) => void;
  onKeepRevoked?: (id: string) => void;
  onDeleteRevoked?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const ownIds = useOwnIds(myDeviceId);
  const isInvited = (master.invitedMembers?.length ?? 0) > 0;
  const isApprovalTask = !!master.requiresApproval && isInvited;
  // Konto-weit (2944 e5): auch am Zweitgerät des Urhebers wird geprüft.
  const reportedMembers = isApprovalTask && isMineId(master.invitedBy, myDeviceId, ownIds)
    ? (master.invitedMembers ?? []).filter(
        (m) => !isMineId(m.deviceId, myDeviceId, ownIds) &&
          (master.recurrence ? !!m.pendingApprovals?.[day] : !!m.pendingApproval),
      )
    : [];
  return (
    <>
      {/* 2754 (0.1.68): the task row carries the X of its own invitation —
          level 2, danger role, with „Erneut senden" beside it: the row stands
          for exactly one task and so for exactly one invitation. Only the
          owner's, and outside the title button (no button in a button). */}
      {isInvited && !master.revoked && !isContentLockedFor(master, myDeviceId) && (
        <div className={`${indentClass} mb-1`}>
          <TaskRowSendingState
            object="task"
            id={master.id}
            title={master.title}
            members={(master.invitedMembers ?? []).map((m) => m.deviceId)}
            myDeviceId={myDeviceId}
          />
        </div>
      )}
      {/* Rückzugs-Banner (817g): der Ersteller hat die geteilte Aufgabe gelöscht
          oder mich entfernt → Behalten (eigene, entkoppelte Aufgabe) / Löschen.
          Außerhalb des Titel-Buttons (kein Button im Button), eingerückt wie der
          Prüf-Streifen. */}
      {master.revoked && (
        <div className={`${indentClass} mb-1`}>
          <NoticeBox tone="warning" icon={<AlertTriangle size={16} aria-hidden="true" />}>
            <p className="font-semibold">
              {master.revoked.origin === "removed"
                ? t("day.taskRevokedRemovedTitle")
                : t("day.taskRevokedDeletedTitle")}
            </p>
            <p className="mt-0.5">
              {master.revoked.origin === "removed"
                ? t("day.taskRevokedRemovedBody")
                : t("day.taskRevokedDeletedBody")}
            </p>
            <div className="flex flex-wrap gap-2 mt-2.5">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onKeepRevoked?.(master.id)}
                aria-label={t("day.taskRevokedKeepAria", { task: master.title })}
              >
                {t("day.taskRevokedKeep")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => onDeleteRevoked?.(master.id)}
                aria-label={t("day.taskRevokedDeleteAria", { task: master.title })}
              >
                {t("day.taskRevokedDelete")}
              </Button>
            </div>
          </NoticeBox>
        </div>
      )}
      {/* Prüf-Streifen (5.60) — nur beim Urheber: pro gemeldetem Mitglied ein
          eigener Knopf, öffnet den Bestätigen/Ablehnen-Dialog. Außerhalb des
          Titel-Buttons (kein Button im Button). */}
      {onOpenApproval && reportedMembers.map((m) => (
        <Button
          key={m.deviceId}
          variant="soft"
          tone="warning"
          size="sm"
          onClick={() => onOpenApproval(master, m, master.recurrence ? day : undefined)}
          className={`${indentClass} mb-1 text-xs`}
        >
          <Clock3 size={12} aria-hidden="true" />
          {t("day.approvalReviewButton", { name: m.name })}
        </Button>
      ))}
    </>
  );
}

/**
 * Is this task out of today's list (3300c)? Done or called off — except a
 * multi-tap habit: that one stays and counts on with its pill („2× | −1")
 * until it is called off.
 */
export function isFinishedForCard(item: Task, allTasks: Task[], myDeviceId: string, own: Set<string>): boolean {
  if (item.cancelledAt) return true;
  const masterId = parseTaskOccurrenceId(item.id)?.masterId ?? item.id;
  const master = allTasks.find((t) => t.id === masterId) ?? item;
  // 5267: with „Wie oft am Tag" the day is finished at its count; without
  // one a multi-tap habit stays on the card.
  if (isMultiTapTask(master) && taskTicksNeeded(master) <= 1) return false;
  // 5267x: taken in turns, the day is finished when the one up did it (or the creator ticked it for them).
  const occ = parseTaskOccurrenceId(item.id);
  const turn = occ && master.turns ? taskTurn(master, occ.date) : null;
  if (turn) return turn.done;
  return effectiveStatus(item, myDeviceId, own) === "done";
}

/** When a finished task was finished — completion, call-off, or the occurrence's own stamp. */
function finishedStamp(item: Task, allTasks: Task[]): string | undefined {
  const occ = parseTaskOccurrenceId(item.id);
  if (occ) {
    const master = allTasks.find((t) => t.id === occ.masterId);
    return item.cancelledAt ?? master?.occStamps?.[occ.date];
  }
  return item.cancelledAt ?? item.completedAt;
}

/**
 * „Erledigte Aufgaben" (3300c): a fold under „Blockierte Aufgaben" with
 * what was done or called off today — each with „Wieder öffnen".
 */
function FinishedTasksFold({
  items,
  allTasks,
  myDeviceId,
  onReopen,
}: {
  items: Task[];
  allTasks: Task[];
  myDeviceId: string;
  onReopen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const ownIds = useOwnIds(myDeviceId);
  /** Somebody else called this shared task off (3300n) — their name, else null. */
  const cancelledByOther = (item: Task): string | null => {
    const occ = parseTaskOccurrenceId(item.id);
    const master = occ ? allTasks.find((tk) => tk.id === occ.masterId) : item;
    const mark = master?.cancelMarks?.[occ ? occ.date : CANCEL_MARK_ONE_OFF];
    if (!mark || mark.lifted || isMineId(mark.by, myDeviceId, ownIds)) return null;
    // Name cascade (0.1.60): what this device knows of the member, else the
    // name the call-off brought along, else „Unbekannt".
    return resolveKnownMemberName(mark.by, myDeviceId) ?? (mark.name || resolveMemberName(mark.by, myDeviceId));
  };
  const [open, setOpen] = useState(false);
  const timeOf = (item: Task): string | null => {
    const stamp = finishedStamp(item, allTasks);
    if (!stamp) return null;
    const d = new Date(stamp);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" });
  };
  return (
    <div className="border-t border-line px-2 py-2 bg-background">
      <CollapsibleSection
        variant="inline"
        title={t("day.finishedTitle")}
        summary={items.length > 0 ? t("day.finishedCount", { count: items.length }) : t("day.finishedNone")}
        isOpen={open}
        onToggle={() => setOpen((v) => !v)}
        leading={<Check size={12} aria-hidden="true" />}
      >
        <ul className="space-y-1" aria-label={t("day.finishedTitle")}>
          {items.length === 0 && (
            <li className="text-sm text-fg-muted italic px-2 py-1.5">{t("day.finishedEmpty")}</li>
          )}
          {items.map((item) => {
            const time = timeOf(item);
            const cancelled = !!item.cancelledAt;
            const by = cancelled ? cancelledByOther(item) : null;
            return (
              <li key={item.id} className="flex items-center gap-2 ps-2 rounded-xl bg-surface border border-line">
                <span className="flex-1 min-w-0 py-1.5">
                  <span className="block text-sm text-fg truncate">{item.title}</span>
                  <span className="block text-xs text-fg-muted">
                    {by
                      ? t("day.finishedCancelledBy", { name: by })
                      : cancelled
                      ? (time ? t("day.finishedCancelledAt", { time }) : t("day.finishedCancelled"))
                      : (time ? t("day.finishedDoneAt", { time }) : t("day.finishedDone"))}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onReopen(item.id)}
                  aria-label={t("day.reopenAria", { title: item.title })}
                >
                  {t("day.reopen")}
                </Button>
              </li>
            );
          })}
        </ul>
      </CollapsibleSection>
    </div>
  );
}

/**
 * The line a task leaves behind for a moment after „Erledigt" or „Absagen"
 * (3300c): at its place, saying what happened, with „Rückgängig". The answer
 * to one's own tap stands where the tap was (0.1.20/0.1.56 — not a toast).
 * It stays until the view is left; the task itself is in „Erledigte Aufgaben".
 */
function FinishedUndoRow({ item, onUndo, height }: { item: Task; onUndo: () => void; height?: number }) {
  const { t } = useTranslation();
  const cancelled = !!item.cancelledAt;
  // At the card's height (3300j): the list below does not jump when the card goes.
  return (
    <div
      className="flex items-center gap-2 ps-3 pe-1 rounded-2xl border border-dashed border-line-strong text-sm"
      style={height ? { minHeight: height } : undefined}
    >
      <Check size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />
      <span className="flex-1 min-w-0 truncate text-fg-muted">
        {cancelled ? t("day.undoCancelled", { title: item.title }) : t("day.undoDone", { title: item.title })}
      </span>
      <Button variant="ghost" size="sm" onClick={onUndo} aria-label={t("day.undoAria", { title: item.title })}>
        <Undo2 size={14} aria-hidden="true" />
        {t("day.undo")}
      </Button>
    </div>
  );
}

/** The three card buttons in the template's size (12 px, narrow padding) — one row at 360 px. */
const CARD_BUTTON = "px-2.5 text-xs";

/**
 * A task as a card (3300c, 3240o): no tick box any more. The title opens the
 * editor; below stand „Erledigt · Verschieben · Absagen". A habit counted
 * several times a day carries its pill at the title („2× | −1", 0.1.83).
 * A shared task has „Absagen" too, and it ends the task for everyone (Aras
 * 3300m): the others find it under „Erledigte Aufgaben" as „Abgesagt von …".
 */
/** A sub-heading in the card „Aufgaben" (4698): own tasks, a group, a house. */
export interface TaskCardSection {
  key: string;
  title: string;
  icon: "user" | "users" | "home";
}

export function TaskSectionHeading({ section }: { section: TaskCardSection }) {
  const Icon = section.icon === "home" ? Home : section.icon === "users" ? Users : UserIcon;
  return (
    <p className="text-xs font-bold text-fg-muted flex items-center gap-1 pt-1">
      <Icon size={12} aria-hidden="true" />
      {section.title}
    </p>
  );
}

export function TaskCard({
  item,
  allTasks,
  subs,
  timeBlockById,
  blockTypeCatalog,
  myDeviceId,
  day,
  todayIso,
  calendarEvents,
  onDone,
  onIncrement,
  onDecrement,
  onSnooze,
  onCancel,
  onWithdrawReport,
  onOpenItem,
  onOpenApproval,
  onKeepRevoked,
  onDeleteRevoked,
  onSubDone,
  showOccurrenceDay = false,
  lookOnly = false,
  waitingHint,
}: {
  item: Task;
  allTasks: Task[];
  subs: Task[];
  timeBlockById: Map<string, TimeBlock>;
  blockTypeCatalog: BlockTypeDef[];
  myDeviceId: string;
  day: string;
  todayIso: string;
  calendarEvents: CalendarEvent[];
  /** `height`: the card's height at the tap, for the undo line at its place (3300j). */
  onDone: (id: string, height?: number) => void;
  onIncrement: (id: string) => void;
  onDecrement: (id: string) => void;
  onSnooze: (id: string, until: string) => void;
  onCancel?: (id: string, height?: number) => void;
  /** Own report of a confirmation task still waiting — take it back. */
  onWithdrawReport: (id: string) => void;
  onOpenItem: (task: Task) => void;
  onOpenApproval?: (task: Task, member: TaskInvitedMember, occDate?: string) => void;
  onKeepRevoked?: (id: string) => void;
  onDeleteRevoked?: (id: string) => void;
  onSubDone: (id: string) => void;
  /**
   * 5261l: a series' occurrence names its day in the person line, as a one-off
   * task does — on the group card and its page, where the next open one may lie
   * ahead. Alltag leaves it off (an occurrence there is the day shown).
   */
  showOccurrenceDay?: boolean;
  /**
   * 5310: only to look at — „Kommend" on the group-tasks page (Aras Q1121):
   * no Erledigt/Verschieben/Absagen, no sub ticks, no count pill, no report
   * or revoke rows. The creator's tap on the title still opens the editor.
   */
  lookOnly?: boolean;
  /** 5310: „Wartet auf: …" under the person line of a task that waits on a trigger. */
  waitingHint?: string;
}) {
  const openTaskId = useContext(OpenTaskContext);
  const { t } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);
  // 5812ar (0.1.124): „Verschieben" opens a page of its own, no menu.
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const occ = parseTaskOccurrenceId(item.id);
  const masterId = occ ? occ.masterId : item.id;
  const master = allTasks.find((tk) => tk.id === masterId) ?? item;
  const ownIds = useOwnIds(myDeviceId);
  const ownMember = ownEntryOf(master, myDeviceId, ownIds);
  const isInvited = (master.invitedMembers?.length ?? 0) > 0;
  const ownerAssignedOnly = ownerNotParticipating(master, myDeviceId, ownIds);
  // 4115t: a viewer only looks — no Erledigt/Später/Absagen, no sub ticks.
  const viewOnly = taskViewOnly(master);
  const allowMultiTap = isMultiTapTask(master) && !isInvited;
  const completedCount = master.completedDates?.[day] ?? 0;
  const isApprovalTask = !!master.requiresApproval && isInvited;
  const ownPendingApproval = !isApprovalTask
    ? undefined
    : (master.recurrence ? ownMember?.pendingApprovals?.[day] : ownMember?.pendingApproval);
  const becameVisibleDate = getTaskBecameVisibleDate(master, allTasks, calendarEvents);
  const isNew = taskDependencies(master).length > 0 && becameVisibleDate === todayIso && day === todayIso;
  const assignedBlock = master.timeBlockId ? timeBlockById.get(master.timeBlockId) : undefined;
  const openSubs = subs.filter((sub) => sub.status !== "done");
  const doneSubs = subs.length - openSubs.length;

  // 4698 (0.1.119): the creator taps to „Aufgabe bearbeiten"; for everyone
  // else nothing opens — the buttons below still work.
  const canEdit = !isContentLockedFor(master, myDeviceId);
  const photos = master.photos ?? [];
  // 5267x (Aras Q1098/Q1141/Q1142): taken in turns — who is up and who after;
  // only the one up and the creator have buttons.
  const turn = occ && master.turns ? taskTurn(master, occ.date) : null;
  const turnName = (id: string) =>
    isMineId(id, myDeviceId, ownIds) ? ownDisplayName() : (master.invitedMembers?.find((m) => m.deviceId === id)?.name || resolvePeerLabel(id));
  const turnBlocked = !!turn && !canEdit && !isMineId(turn.up, myDeviceId, ownIds);
  const head = (
    <>
      <span className="text-sm font-semibold text-fg flex items-center gap-1.5 flex-wrap">
        <span className="truncate">{item.title}</span>
        {occ && (
          <span className="text-[10px] text-accent shrink-0" title={t("day.taskRecurring")}>↻</span>
        )}
        {!!master.reminder && (
          <AlarmClock size={11} className="text-warning shrink-0" aria-label={t("day.taskHasReminder")} />
        )}
      </span>
      <TaskPersonLine task={master} myDeviceId={myDeviceId} ownIds={ownIds} dueDate={occ ? (showOccurrenceDay ? occ.date : undefined) : master.dueDate} />
      <span className="text-xs text-fg-muted flex items-center gap-1.5 flex-wrap empty:hidden">
        {assignedBlock && <TimeBlockPill block={assignedBlock} catalog={blockTypeCatalog} />}
        {ownPendingApproval && (
          <span className="inline-flex items-center gap-1 h-4 px-1.5 rounded-full text-[10px] font-semibold bg-warning-soft border border-warning/30 text-warning shrink-0">
            <Clock3 size={9} aria-hidden="true" />
            {t("day.approvalPendingPill")}
          </span>
        )}
        {isNew && (
          <span className="inline-flex items-center gap-1 h-4 px-1.5 rounded-full text-[10px] font-semibold bg-icon-cyan-soft border border-icon-cyan/30 text-icon-cyan shrink-0">
            <Sparkles size={9} aria-hidden="true" />
            {t("day.newForYou")}
          </span>
        )}
        {ownerAssignedOnly && <span>{t("day.taskAssignedByMe")}</span>}
        {viewOnly && <span>{t("day.taskViewOnly")}</span>}
      </span>
      {waitingHint && <span className="text-xs text-fg-muted italic">{waitingHint}</span>}
      {turn && (
        <span className="text-xs text-fg-muted flex flex-col">
          <span className="font-semibold text-fg">{t("day.turnUp", { name: turnName(turn.up) })}</span>
          <span>{t("day.turnNext", { name: turnName(turn.next) })}</span>
        </span>
      )}
      {/* 5267w: only the creator sees it, until a button changes the task. */}
      {canEdit && master.dueTime && taskDeadlinePassed(master) && (
        <span className="text-xs font-semibold text-warning">{t("day.taskDeadlineMissed", { time: formatClockStamp(master.dueTime) })}</span>
      )}
    </>
  );

  return (
    <div
      ref={cardRef}
      data-task-card=""
      data-photos={photos.length > 0 ? "" : undefined}
      className={`rounded-2xl border border-line bg-surface overflow-hidden ${master.color ? `border-s-4 ${isFreeColor(master.color) ? "" : PALETTE_BORDER_CLASS[toPaletteTone(master.color)]}` : ""}`}
      style={master.color && isFreeColor(master.color) ? { borderInlineStartColor: toEventColor(master.color) } : undefined}
    >
      {photos.length > 0 && <TaskPhotoStrip photos={photos} />}
      <div className="px-3 py-2">
      <div className="flex items-start gap-1">
        {canEdit ? (
          <button
            type="button"
            onClick={() => onOpenItem(item)}
            aria-label={t("day.taskOpenEditorNamed", { title: item.title })}
            aria-current={openTaskId === item.id ? "true" : undefined}
            // No rounding: a rounded corner is no hit area, and the pill beside it
            // must not lose those points to the row (multi-tap-counter.spec).
            className={`flex-1 min-w-0 min-h-[44px] flex flex-col justify-center text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${openTaskId === item.id ? "bg-surface-2" : ""}`}
          >
            {head}
          </button>
        ) : (
          <div className="flex-1 min-w-0 min-h-[44px] flex flex-col justify-center text-start">{head}</div>
        )}
        {!lookOnly && allowMultiTap && completedCount > 0 && (
          <MultiTapCounter
            count={completedCount}
            onIncrement={() => onIncrement(item.id)}
            onDecrement={() => onDecrement(item.id)}
          />
        )}
      </div>

      {!lookOnly && <TaskRowExtras
        master={master}
        myDeviceId={myDeviceId}
        day={day}
        onOpenApproval={onOpenApproval}
        onKeepRevoked={onKeepRevoked}
        onDeleteRevoked={onDeleteRevoked}
      />}

      {/* Unteraufgaben (3240o): die offenen mit eigenem „Erledigt", darunter
          wie viele schon erledigt sind. */}
      {!lookOnly && openSubs.map((sub) => (
        <div key={sub.id} className="flex items-center gap-2 ps-1">
          <CornerDownRight size={12} className="text-fg-muted shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={() => onOpenItem(sub)}
            aria-current={openTaskId === sub.id ? "true" : undefined}
            className={`flex-1 min-w-0 min-h-[44px] text-start text-sm text-fg-muted truncate rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${openTaskId === sub.id ? "bg-surface-2" : ""}`}
          >
            {sub.title}
          </button>
          <Button variant="secondary" size="sm" onClick={() => onSubDone(sub.id)} aria-label={t("day.cardDoneAria", { title: sub.title })}>
            {t("day.cardDone")}
          </Button>
        </div>
      ))}
      {doneSubs > 0 && (
        <p className="text-xs text-fg-muted mt-1">{t("day.subsDone", { done: doneSubs, total: subs.length })}</p>
      )}

      {!lookOnly && (!ownerAssignedOnly || (!!turn && canEdit)) && !viewOnly && !master.revoked && !turnBlocked && (
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {ownPendingApproval ? (
            <Button variant="secondary" size="sm" onClick={() => onWithdrawReport(item.id)}>
              {t("day.approvalWithdraw")}
            </Button>
          ) : (
            <>
              <Button size="sm" className={CARD_BUTTON} onClick={() => onDone(item.id, cardRef.current?.offsetHeight)} aria-label={t("day.cardDoneAria", { title: item.title })}>
                {t("day.cardDone")}
              </Button>
              <Button variant="secondary" size="sm" className={CARD_BUTTON} onClick={() => setSnoozeOpen(true)}>
                <span className="sr-only">{t("day.cardSnoozeAria", { title: item.title })}</span>
                <span aria-hidden="true">{t("day.cardSnooze")}</span>
              </Button>
              {snoozeOpen && (
                <SnoozePage
                  actions={snoozeActions(day, t, (until) => { setSnoozeOpen(false); onSnooze(item.id, until); })}
                  onClose={() => setSnoozeOpen(false)}
                />
              )}
              {onCancel && (
                <Button variant="soft" tone="danger" size="sm" className={CARD_BUTTON} onClick={() => onCancel(item.id, cardRef.current?.offsetHeight)} aria-label={t("day.cardCancelAria", { title: item.title })}>
                  {t("day.cardCancel")}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      </div>
    </div>
  );
}

/**
 * Zeitblock-Pille (5.58) — zeigt an der Aufgaben-Zeile, in welchem Zeitblock
 * die Aufgabe liegt: Typ-Icon (in Blockfarbe, dekorativ) + Blockname. Text
 * bleibt bewusst Theme-neutral (`text-fg-muted`), damit der Kontrast in beiden
 * Themes hält — nur das Icon trägt die Blockfarbe.
 */
function TimeBlockPill({
  block,
  catalog,
}: {
  block: TimeBlock;
  catalog: BlockTypeDef[];
}) {
  const { t } = useTranslation();
  // Legacy-Blöcke ohne `blockType` wie der CalendarScreen behandeln
  // (`effectiveBlockType`): Unterbrechbar → Arbeit, sonst festes Meeting.
  const typeId =
    block.blockType ?? (block.isInterruptible ? "work" : "fixed_meeting");
  const Icon = blockTypeIconComponent(getBlockTypeDef(typeId, catalog).icon);
  const toneClass = block.color ? PALETTE_TEXT_CLASS[toPaletteTone(block.color)] : "";
  return (
    <span
      className="inline-flex items-center gap-1 h-4 px-1.5 rounded-full text-[10px] font-medium bg-surface-2 border border-line text-fg-muted shrink-0 min-w-0"
      title={t("day.taskInTimeBlock", { name: block.name })}
    >
      <Icon size={9} aria-hidden="true" className={toneClass} />
      <span className="truncate max-w-[7em]">{block.name}</span>
    </span>
  );
}

/**
 * Multi-tap counter (0.1.83) — two targets side by side: the number is one
 * more, the named minus beside it one less. Each half owns 44 × 44 px (the
 * floor in px, so it does not shrink with the density levers); the face
 * inside stays the 16-px capsule, as wide as its target, centred in its
 * height. 4 px of ground between the halves keep both focus rings whole.
 * Keyboard: arrow up / down on the number (spinbutton convention), the minus
 * is a real button. The long press on the number stays as a shortcut only.
 * Rendered beside the tick box when `completedDates[day] > 0` (1161d).
 */
function MultiTapCounter({
  count,
  onIncrement,
  onDecrement,
}: {
  count: number;
  onIncrement: () => void;
  onDecrement: () => void;
}) {
  const { t } = useTranslation();
  const timer = useRef<number | null>(null);
  const heldRef = useRef(false);

  const start = () => {
    heldRef.current = false;
    timer.current = window.setTimeout(() => {
      heldRef.current = true;
      onDecrement();
    }, 500);
  };
  const cancel = () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (heldRef.current) {
      heldRef.current = false;
      return;
    }
    onIncrement();
  };
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      onIncrement();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      onDecrement();
    }
  };

  // Target = the 44-px button, picture = the face inside it. The face carries
  // the edge standard (`border-line-strong`, rest → hover → pressed) and the
  // focus ring, so what is seen is what is tapped.
  const target =
    "group min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center focus-visible:outline-none";
  const face =
    "flex items-center justify-center w-full h-4 px-1.5 rounded-full text-[10px] font-bold bg-accent-soft border border-line-strong text-accent group-hover:border-fg-muted group-active:border-fg group-focus-visible:ring-2 group-focus-visible:ring-accent";

  return (
    <span className="inline-flex gap-1 shrink-0">
      <button
        type="button"
        role="spinbutton"
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onMouseDown={(e) => { e.stopPropagation(); start(); }}
        onMouseUp={cancel}
        onMouseLeave={cancel}
        onTouchStart={(e) => { e.stopPropagation(); start(); }}
        onTouchEnd={cancel}
        // 2786f: the row's menu starts its hold on pointerdown, not on
        // mouse/touch — without this a long press here opened it as well.
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        className={target}
        aria-label={t("day.multiTapCountName")}
        aria-valuenow={count}
        aria-valuemin={0}
        aria-valuetext={t("day.multiTapCount", { count })}
      >
        <span className={face} aria-hidden="true">
          {t("day.multiTapCount", { count })}
        </span>
      </button>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDecrement(); }}
        // 2786f: a long press on the minus is no long press on the row — its
        // menu (hold on pointerdown, right click) stays shut, as at the number.
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        className={target}
        aria-label={t("day.multiTapDecrement")}
      >
        <span className={face} aria-hidden="true">
          <Minus size={10} strokeWidth={3} />
        </span>
      </button>
    </span>
  );
}

/**
 * Eine ausgegraute Item-Reihe für Trigger-blockierte Items. Zeigt den Titel +
 * den Hinweis „Wartet auf: …" mit den noch offenen Blockern. Klick öffnet den
 * Editor.
 */
function BlockedItemRow({
  item,
  allTasks,
  calendarEvents,
  day,
  onOpenItem,
}: {
  item: Task;
  allTasks: Task[];
  calendarEvents: CalendarEvent[];
  day: string;
  onOpenItem: (task: Task) => void;
}) {
  const openTaskId = useContext(OpenTaskContext);
  const { t } = useTranslation();
  const masterId = parseTaskOccurrenceId(item.id)?.masterId ?? item.id;
  const master = allTasks.find((t) => t.id === masterId) ?? item;
  const hint = blockedHint(master, allTasks, calendarEvents, day, t);
  return (
    <button
      type="button"
      onClick={() => onOpenItem(item)}
      aria-current={openTaskId === item.id ? "true" : undefined}
      className={`w-full flex items-start gap-2 px-2 py-1.5 rounded-xl text-start opacity-60 hover:opacity-90 hover:bg-surface ${openTaskId === item.id ? "bg-surface-2" : ""}`}
    >
      <div className="mt-0.5 w-4 h-4 rounded border-2 border-line shrink-0" aria-hidden="true" />
      <div className="flex-1 min-w-0">
        <div className="text-sm text-fg-muted truncate">{item.title}</div>
        <div className="text-xs text-fg-muted italic">{hint}</div>
      </div>
    </button>
  );
}

/**
 * Formuliert den Hinweis-Text für blockierte Items: „Wartet auf: …" mit den
 * noch UNERFÜLLTEN Blockern beim Namen (805) — Aufgaben/Listen-Einträge ggf.
 * mit Rest-Zählung, Zeit-Schwellen mit Rest-Tagen, Termine mit Datum.
 */
function blockedHint(
  task: Task,
  allTasks: Task[],
  calendarEvents: CalendarEvent[],
  today: string,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  const deps = taskDependencies(task);
  const parts: string[] = [];
  for (const dep of deps) {
    if (isTaskDependencyMet(dep, allTasks, today, calendarEvents)) continue;
    if (dep.sourceEventId) {
      const ev = calendarEvents.find((e) => e.id === dep.sourceEventId);
      if (!ev) continue;
      const date = dep.sourceEventDate ?? ev.date;
      parts.push(
        t("day.blockedPartEvent", {
          title: ev.title,
          date: new Date(`${date}T00:00:00`).toLocaleDateString(appLocale()),
        }),
      );
      continue;
    }
    const source = allTasks.find((s) => s.id === dep.sourceTaskId);
    if (!source) continue;
    if (dep.intervalDays != null && dep.intervalDays > 0) {
      // Rest-Tage über das Einzel-Eintrag-Datum (Pseudo-Task mit nur diesem
      // Blocker — getTaskBecameVisibleDate rechnet den Zeit-Anker aus).
      const becameVisible = getTaskBecameVisibleDate(
        { ...task, dependsOn: [dep] },
        allTasks,
        calendarEvents,
      );
      const dueMs = becameVisible ? Date.parse(`${becameVisible}T00:00:00Z`) : NaN;
      const todayMs = Date.parse(`${today}T00:00:00Z`);
      if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) {
        parts.push(source.title);
      } else {
        const daysLeft = Math.max(1, Math.ceil((dueMs - todayMs) / 86_400_000));
        parts.push(t("day.blockedPartDays", { title: source.title, count: daysLeft }));
      }
      continue;
    }
    const wanted = dep.threshold != null && dep.threshold > 0 ? dep.threshold : 1;
    const anchor = dep.lastResolvedAt;
    let have = 0;
    if (source.completedDates) {
      for (const [date, count] of Object.entries(source.completedDates)) {
        if (anchor && date <= anchor.slice(0, 10)) continue;
        have += count;
      }
    } else if (source.status === 'done') {
      have = 1;
    }
    const missing = Math.max(1, wanted - have);
    parts.push(
      missing > 1
        ? t("day.blockedPartTaskCount", { title: source.title, count: missing })
        : source.title,
    );
  }
  if (parts.length === 0) return t("day.blockedHintGeneric");
  return t("day.blockedWaitingOn", { items: parts.join(", ") });
}

/** 5310: the same „Wartet auf: …" for a waiting task under „Kommend" (group-tasks page). */
export const taskBlockedHint = blockedHint;

/**
 * 961 — Anzeigename eines eingeladenen Mitglieds fürs Rendern.
 *
 * `m.name` ist der Name, den das andere Gerät mitgeschickt hat. Verlassen kann
 * man sich darauf nicht: bei einem Konto ohne gesetzten Namen fehlt er (und war
 * früher die rohe Geräte-Kennung, die so als „Name" mitreiste). Der bisherige
 * Rückfall `m.name || m.deviceId` schrieb die Kennung damit direkt in Chip,
 * Initial und Tooltip — genau das, was nie in der Oberfläche stehen darf
 * (439k/711). Stattdessen die übliche Kaskade: Kontakte/Profil → AL-ID →
 * „Unbekannt". Aufgelöst wird beim RENDERN, nicht beim Empfang, damit ein später
 * gelernter Name auch für alte Einträge greift.
 */
function invitedMemberName(m: { deviceId: string; name: string }, myDeviceId: string): string {
  return m.name && !isDeviceId(m.name) ? m.name : resolveMemberName(m.deviceId, myDeviceId);
}

/**
 * Inline-Status-Marker direkt am Item (1149): zeigt nur andere Mitglieder
 * (nicht den eigenen User), die das geteilte Item bereits auf done/snoozed
 * gesetzt haben. Eigene Erledigung bleibt durch die Checkbox sichtbar.
 *
 * Eine Person → kompakte Pille mit Häkchen/Snooze-Icon + Vorname/Initial.
 * Mehrere → Bubble-Stack max 3 + „+N", jeweils Initial mit Status-Punkt.
 */
function InlineMemberStatus({
  members,
  myDeviceId,
  ownIds,
  date,
}: {
  members: TaskInvitedMember[];
  myDeviceId: string;
  ownIds: Set<string>;
  /** Vorkommen einer Serie (2944 e6): der Stand DIESES Tages. */
  date?: string;
}) {
  const { t } = useTranslation();
  const others = members
    .filter((m) => !isMineId(m.deviceId, myDeviceId, ownIds))
    .map((m) => ({ ...m, status: memberStatusOn(m, date) }))
    .filter((m) => m.status === "done" || m.status === "snoozed");
  if (others.length === 0) return null;

  const statusGlyph = (status: "done" | "snoozed") => (status === "done" ? "✓" : "⏸");
  const statusLabel = (status: "done" | "snoozed") =>
    status === "done" ? t("day.memberStatusDone") : t("day.memberStatusSnoozed");

  if (others.length === 1) {
    const m = others[0];
    const status = m.status as "done" | "snoozed";
    const displayName = invitedMemberName(m, myDeviceId).split(" ")[0];
    return (
      <span
        title={`${invitedMemberName(m, myDeviceId)}: ${statusLabel(status)}`}
        className={`inline-flex items-center gap-0.5 h-4 px-1.5 rounded-full text-[10px] font-semibold border shrink-0 ${
          status === "done"
            ? "bg-accent-soft border-accent/30 text-accent"
            : "bg-warning-soft border-warning/30 text-warning"
        }`}
      >
        <span className="leading-none">{statusGlyph(status)}</span>
        <span className="leading-none truncate max-w-[6em]">{displayName}</span>
      </span>
    );
  }

  const visible = others.slice(0, 3);
  const overflow = others.length - visible.length;
  return (
    <span className="inline-flex items-center -space-x-1.5 shrink-0">
      {visible.map((m) => {
        const initial = invitedMemberName(m, myDeviceId).slice(0, 1).toUpperCase();
        const status = m.status as "done" | "snoozed";
        return (
          <span
            key={m.deviceId}
            title={`${invitedMemberName(m, myDeviceId)}: ${statusLabel(status)}`}
            className={`relative inline-flex items-center justify-center w-5 h-5 rounded-full text-[9px] font-bold border-2 border-line ${
              status === "done" ? "bg-accent text-accent-fg" : "bg-warning text-warning-fg"
            }`}
          >
            {initial}
            <span className="absolute -end-0.5 -bottom-0.5 w-2.5 h-2.5 rounded-full bg-background flex items-center justify-center text-[7px] text-fg">
              {statusGlyph(status)}
            </span>
          </span>
        );
      })}
      {overflow > 0 && (
        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-surface-2 border-2 border-line text-[9px] font-bold text-fg-muted">
          +{overflow}
        </span>
      )}
    </span>
  );
}

/**
 * Avatar-Reihe für eingeladene Aufgaben (1108d). Zeigt pro Mitglied einen
 * runden Initial-Avatar mit Status-Punkt: ✓ erledigt, ⏸ snoozed, leer offen.
 * Tooltip per `title` zeigt Name + Status + LWW-Datum.
 */
function MemberRow({
  members: rawMembers,
  myDeviceId,
  ownIds,
  invitedBy,
  date,
}: {
  members: TaskInvitedMember[];
  myDeviceId: string;
  ownIds: Set<string>;
  invitedBy?: string;
  /** Vorkommen einer Serie (2944 e6): der Stand DIESES Tages. */
  date?: string;
}) {
  const { t } = useTranslation();
  if (rawMembers.length === 0) return null;
  const members = rawMembers.map((m) => ({ ...m, status: memberStatusOn(m, date) }));
  const doneCount = members.filter((m) => m.status === 'done').length;
  const totalCount = members.length;
  const inviter = invitedBy && !isMineId(invitedBy, myDeviceId, ownIds)
    ? members.find((m) => m.deviceId === invitedBy)
    : undefined;
  return (
    <div className="mt-1.5 flex items-center gap-2 flex-wrap">
      <div className="flex items-center -space-x-1.5">
        {members.slice(0, 5).map((m) => {
          const initial = invitedMemberName(m, myDeviceId).slice(0, 1).toUpperCase();
          const isMe = isMineId(m.deviceId, myDeviceId, ownIds);
          const statusLabel =
            m.status === 'done' ? t("day.memberStatusDone")
            : m.status === 'snoozed' ? t("day.memberStatusSnoozed")
            : t("day.memberStatusOpen");
          const tooltip = `${invitedMemberName(m, myDeviceId)}: ${statusLabel}`;
          return (
            <div
              key={m.deviceId}
              title={tooltip}
              className={`relative w-5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center border-2 ${
                isMe
                  ? "bg-accent border-accent-fg text-accent-fg"
                  : "bg-surface-2 border-line text-fg-muted"
              }`}
            >
              {initial}
              {m.status === 'done' && (
                <StatusDot size="sm" tone="bg-accent" ariaLabel={t('day.statusDone')}>✓</StatusDot>
              )}
              {m.status === 'snoozed' && (
                <StatusDot size="sm" tone="bg-warning" ariaLabel={t('day.statusSnoozed')}>⏸</StatusDot>
              )}
            </div>
          );
        })}
        {members.length > 5 && (
          <div className="w-5 h-5 rounded-full bg-surface-2 border-2 border-line text-[9px] font-bold flex items-center justify-center text-fg-muted">
            +{members.length - 5}
          </div>
        )}
      </div>
      <span className="text-xs text-fg-muted">
        {t("day.memberProgress", { done: doneCount, total: totalCount })}
      </span>
      {inviter && (
        <span className="text-xs text-fg-muted italic">
          {t("day.memberInvitedBy", { name: invitedMemberName(inviter, myDeviceId) })}
        </span>
      )}
    </div>
  );
}

/**
 * Schmaler Avatar-Streifen für Listen-Header — zeigt Mitglieder ohne
 * Status-Indikatoren (Stati gehören zu den Items, nicht zur Liste).
 */
function ListMemberStrip({
  members,
  myDeviceId,
  invitedBy,
}: {
  members: TaskListInvitedMember[];
  myDeviceId: string;
  invitedBy?: string;
}) {
  const { t } = useTranslation();
  const ownIds = useOwnIds(myDeviceId);
  const inviter = invitedBy && !isMineId(invitedBy, myDeviceId, ownIds)
    ? members.find((m) => m.deviceId === invitedBy)
    : undefined;
  return (
    <div className="mt-1 flex items-center gap-2">
      <div className="flex items-center -space-x-1.5">
        {members.slice(0, 5).map((m) => {
          const initial = invitedMemberName(m, myDeviceId).slice(0, 1).toUpperCase();
          const isMe = isMineId(m.deviceId, myDeviceId, ownIds);
          return (
            <div
              key={m.deviceId}
              title={invitedMemberName(m, myDeviceId)}
              className={`w-4 h-4 rounded-full text-[8px] font-bold flex items-center justify-center border ${
                isMe
                  ? "bg-accent border-accent-fg text-accent-fg"
                  : "bg-surface-2 border-line text-fg-muted"
              }`}
            >
              {initial}
            </div>
          );
        })}
        {members.length > 5 && (
          <div className="w-4 h-4 rounded-full bg-surface-2 border border-line text-[8px] font-bold flex items-center justify-center text-fg-muted">
            +{members.length - 5}
          </div>
        )}
      </div>
      {inviter && (
        <span className="text-[10px] text-fg-muted italic">
          {t("day.memberInvitedBy", { name: invitedMemberName(inviter, myDeviceId) })}
        </span>
      )}
    </div>
  );
}
