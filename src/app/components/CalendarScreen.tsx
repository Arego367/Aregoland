import { NO_NAME, wireName, type ShareableName } from "@/app/lib/shareable-name";
import { useState, useMemo, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import SelectField from "./SelectField";
import TextField from "./TextField";
import NumberField from "./NumberField";
import ColorPicker from "./ColorPicker";
import IconPicker from "./IconPicker";
import {
  PALETTE_BORDER_CLASS,
  PALETTE_NAME_KEYS,
  PALETTE_SOFT_CLASS,
  PALETTE_SOLID_CLASS,
  PALETTE_RING_CLASS,
  PALETTE_TEXT_CLASS,
  toPaletteTone,
  type PaletteTone,
} from "@/app/lib/palette-color";
import { useDraft } from "@/app/hooks/use-draft";
import { useTranslation } from "@/i18n/react";
import { ArrowLeft, CalendarRange, CalendarX2, RotateCcw, ChevronLeft, ChevronRight, X, Trash2, Edit2, Copy, Clock, CalendarPlus, Search, Repeat, UserPlus, Check, XCircle, Timer, GripVertical, Settings, ChevronDown, ChevronUp, Tag, Save, BellOff, Bell, Users, Cake, Import, PenLine, EyeOff, ListFilter, Briefcase, Lock, Dumbbell, CheckCircle2, AlertTriangle, ClipboardCheck } from "lucide-react";
import ProfileAvatar from "./ProfileAvatar";
import AppHeader, { FLUSH_EDGE, SCREEN_EDGE } from "./AppHeader";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { DAY_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import AddEntryButton from "./AddEntryButton";
import CollapsibleSection from "./CollapsibleSection";
import ChoicePills from "./ChoicePills";
import Tabs from "./Tabs";
import MultiSelect from "./MultiSelect";
import Badge from "./Badge";
import DurationInput from "./DurationInput";
import {
  loadDurationPresets, formatDurationMinutes,
} from "@/app/lib/duration-presets";
import NoticeBox from "./NoticeBox";
import { AnswerSendingLine, InvitationSendingLine, WithdrawalLine } from "./SendingLine";
import { useSendingRead, useWithdrawalEchoes } from "@/app/hooks/use-sending-state";
import { noteWithdrawalEcho, type EventEcho, type ShownEcho } from "@/app/lib/withdrawal-echo";
import { parseWithdrawnEventId, withdrawnCalendarEntries } from "@/app/lib/calendar-withdrawn-bridge";
import { readDeclinedAnswersOnTheirWay } from "@/app/lib/sending-read";
import GuardianHiddenSpacesNotice from "./GuardianHiddenSpacesNotice";
import CrisisHelpCard from "./CrisisHelpCard";
import { isCrisisQuery } from "@/app/lib/crisis-help";
import SettingsCard from "./SettingsCard";
import RadioCardGroup from "./RadioCardGroup";
import { CenteredDialog, BottomSheet, ConfirmDialog, FullScreenDialog, DialogTitle, OVERLAY_BG, type Layer } from "@/app/components/ui/AppDialog";
import Toggle, { ToggleTrack } from "@/app/components/Toggle";
import { motion, AnimatePresence } from "@/app/components/ui/motion";
import type { CalendarEvent, RecurrenceFreq, CalendarLayer, EventInvitee, InviteStatus, TimeBlock, TimeBlockType, BlockTypeDef, TimeBlockBuffer, TimeBlockReminder, TimeBlockException, CalendarLabel, CalendarEventDefaults, DoNotDisturbSettings, DndNotificationMode, Tab, Contact, CalendarBirthday, BirthdayReminder, BirthdayReminderPreset, EventReminder, EventReminderPreset } from "@/app/types";
import { DragArea, SortableList, moveItem, useDraggable, useDropTarget, useSortableItem, type DragMoveInfo } from "@/app/components/ui/DragDrop";
import { SwipeArea } from "@/app/components/ui/Swipe";
import { buildRRule, isRRuleEditableInForm, parseRRule, rruleLabel, type RecurrenceScope } from "@/app/lib/rrule";
import {
  toDateStr,
  parseDate,
  weekdayMon,
  getMonthGrid,
  computeRollingDates,
  computeRollingDatesBefore,
  YEAR_PICKER_ROW_H,
  YEAR_PICKER_TOTAL_HEIGHT,
  yearPickerScrollTop,
  visibleYearRange,
  yearsForRows,
} from "@/app/lib/calendar-grid";
import { shiftDate, daysBetween, resolveSpan, eventSegments, expandEventSegments, expandEventDisplay, segmentToDisplayEvent, hasSpan, fromMinutes, MINUTES_PER_DAY, occurrenceSkipDays, skippedDaySet, withMovedSkipDays, type DisplayEvent, type SpanInput } from "@/app/lib/event-span";
import { blocksOnDate, resolveBlockOnDate, stripSubstituteRefs } from "@/app/lib/block-substitute";
import { blockAtMinute, isBlockWindowValid } from "@/app/lib/block-dnd";
import { parseBirthdayDE, birthdayDateInYear, birthdayAges, isValidDayMonth } from "@/app/lib/calendar-birthdays";
import { scheduleReminder as scheduleSWReminder, cancelReminder, checkReminders, scheduleBirthdayReminder, cancelBirthdayReminder, scheduleBlockReminder, cancelBlockReminder, rescheduleAllTaskNudges } from "@/app/lib/reminder-scheduler";
import { loadTasks, loadTaskLists, addTask, addTaskList, setListMembers } from "@/app/lib/tasks";
import { declineConflictEvent, altApplyState, type AltApplyState } from "@/app/lib/calendar-conflict-actions";
import { loadInvitations, invitationsToEvents, answerInvitation, keepRevokedInvitation, deleteRevokedInvitation, uninvitedPersons, inviteTargets, shieldWhitelist, shieldWithheldDelivery, type ReceivedInvitation } from "@/app/lib/calendar-invitations";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { contactPersonRows, onePerPerson, togglePerson } from "@/app/lib/person-picker";
import { loadContactNotes } from "@/app/lib/contact-notes";
import { resolvePeerName, resolvePeerLabel, ownShareableName } from "@/app/lib/app-helpers";
import { loadIdentity, getVerwalter } from "@/app/auth/identity";
import { isChildAccount, isChildSelfDetermined } from "@/app/lib/child-lock";
import { subscribeSpacesChanged } from "@/app/lib/spaces-events";
import { loadSubscriptions, loadSubscribedEvents, subscribeSubscriptionsChanged, fetchSubscriptionFeed, type CalendarSubscription, type SubscribedEvent } from "@/app/lib/calendar-subscriptions";
import {
  stampUpdatedAt,
  broadcastEventUpsert,
  broadcastEventRemove,
  broadcastBlockUpsert,
  broadcastBlockRemove,
  broadcastBirthdayUpsert,
  broadcastBirthdayRemove,
  broadcastLabelUpsert,
  broadcastLabelRemove,
  broadcastBlockTypeUpsert,
} from "@/app/lib/calendar-sync";
// Die Schlüssel beim Eigentümer holen, nicht über `calendar-sync` (1685q).
import { TIME_BLOCKS_KEY, BIRTHDAYS_KEY, LAYERS_KEY, LABELS_KEY } from "@/app/lib/calendar-keys";
import {
  BLOCK_TYPE_ICON_KEYS,
  BLOCK_TYPE_ICON_NAME_KEYS,
  blockTypeIconComponent,
  resolveBlockTypes,
  getBlockTypeDef,
  blockTypeLabel,
  blockTypeLocksPriority,
  loadBlockTypeCatalog,
  saveBlockTypeCatalog,
} from "@/app/lib/block-types";
import DayView from "./DayView";
import {
  loadAlternativeProposals,
  resolveAlternativeProposal,
  subscribeAltProposalsChanged,
  type ReceivedEventAlternativeProposal,
} from "@/app/lib/event-alternative-proposals";
import SlotRequestForm from "./SlotRequestForm";
import SlotPickerModal from "./SlotPickerModal";
import SlotRequestManagerSheet from "./SlotRequestManagerSheet";
import CookbookManager from "./CookbookManager";
import ShoppingListManager from "./ShoppingListManager";
import { EventsOverviewSheet, TasksOverviewSheet, ListsOverviewSheet } from "./CalendarOverviews";
import type { SlotCandidate, TaskInviteMessage, TaskListInviteMessage } from "@/app/lib/p2p-manager";
import type { TaskInvitedMember, TaskList, TaskListInvitedMember, TaskStatus } from "@/app/types";
import {
  loadSlotRequests,
  loadSlotOutbox,
  removeSlotRequest,
  updateSlotRequestStatus,
  updateSlotOutboxStatus,
  removeSlotOutboxEntry,
  subscribeSlotRequestsChanged,
  type ReceivedSlotRequest,
  type OutboxSlotRequest,
} from "@/app/lib/slot-requests";
import { Inbox, ListOrdered, CheckSquare, ListChecks, Plus, Palmtree, CookingPot, ShoppingCart, CornerDownRight } from "lucide-react";
import { EntityManagerSheet, EntityManagerRow } from "./EntityManagerSheet";
import TaskEditorModal, { type TaskEditorPatch, type ContactPickerEntry } from "./TaskEditorModal";
import TaskListEditorModal, { type TaskListEditorPatch } from "./TaskListEditorModal";
import {
  buildRoomTaskCalendarEvents,
  buildChildRoomTaskCalendarEvents,
  isRoomTaskEventId,
  isRoomTaskChildEventId,
  parseRoomTaskEventId,
  parseRoomTaskChildEventId,
} from "@/app/lib/calendar-room-tasks-bridge";
import {
  buildDoneTaskCalendarEvents,
  isDoneTaskEventId,
  parseDoneTaskEventId,
} from "@/app/lib/calendar-done-tasks-bridge";
import { getChildDisplayName } from "@/app/lib/guardian-children";
import {
  loadOutbox as loadProposalOutbox,
  loadInbox as loadProposalInbox,
  addOutboxEntry as addProposalOutboxEntry,
  setOutboxStatus as setProposalOutboxStatus,
  removeInboxEntry as removeProposalInboxEntry,
  loadCalendarSpaceFilter,
  filterBySpaceFilter,
  type OutboxEntry as ProposalOutboxEntry,
  type InboxEntry as ProposalInboxEntry,
  type CalendarProposal,
} from "@/app/lib/calendar-proposals";
import { writeLocal, localKey, readLocal } from "@/app/lib/local-store";
import { CALENDAR_EVENTS_KEY as STORAGE_KEY, loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { occurrenceStartOf, seriesHasOccurrences, shiftRRuleAnchors, splitSeriesAt, truncateSeriesBefore } from "@/app/lib/rrule-split";
import { compactWeekdays } from "@/app/lib/weekday-summary";
import { generateId as generateRandomId } from "@/app/lib/random-id";
import { showAppToast } from "@/app/lib/app-toast";

// ── Persistence ──────────────────────────────────────────────────────────────


/**
 * Forgejo #69: Anzeigbarer Name eines Kontakts/Peers für Termin-Einladungen,
 * Aufgaben-Zuweisungen und die Suche — nie die rohe Geräte-ID. Ein bereits
 * gespeicherter echter Name (`snapshot`) gewinnt; ist er selbst eine Geräte-ID
 * (namenloses Konto / Alt-Kontakt vor der Namensfreigabe), greift die zentrale
 * Auflösung {@link resolvePeerName} (Kontakt → geteiltes Profil → Spitzname →
 * AL-ID → „Unbekannt"), die die ID nie durchreicht. 1187: dieselbe Auflösung
 * nutzen inzwischen auch die Termin-Anfragen, darum liegt sie in `app-helpers`.
 *
 * 732: Diese Fassung enthält BEWUSST NICHT meinen eigenen lokalen Spitznamen.
 * Ihr Ergebnis wird als `TaskInvitedMember.name` / `EventInvitee.displayName`
 * GESPEICHERT und mit der Aufgabe bzw. Einladung VERSCHICKT — der Spitzname ist
 * rein lokal (`contact-notes.ts`) und darf da nicht hinein. Für alles, was nur
 * angezeigt wird, gibt es {@link pickerLabel}.
 */
function pickerName(deviceId: string, snapshot?: string): ShareableName {
  return resolvePeerName(deviceId, snapshot);
}

/**
 * Anzeige-Fassung von {@link pickerName}: mein eigener lokaler Spitzname gewinnt
 * (732, Forgejo #70 — „mein Eintrag soll angezeigt werden, nicht was der Kontakt
 * bei sich hat"). Nur für Text, der auf dem Bildschirm landet — nie für Werte,
 * die gespeichert oder gesendet werden.
 */
function pickerLabel(deviceId: string, snapshot?: string): string {
  return resolvePeerLabel(deviceId, snapshot);
}

/** The one shared loader (`calendar-events-store`), shelf-aware (2944b #8). */
const loadEvents = loadCalendarEvents;

/**
 * A stored list read through the shelf (`readLocal`, 2944b #8). Anything that
 * is not an array counts as empty.
 */
function readStoredList<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch { return []; }
}

/**
 * Notify same-document listeners (DayView, day-widget) that calendar data in
 * localStorage changed. The `storage` event only fires across documents, so an
 * in-app write needs this explicit signal — otherwise the Alltag view keeps its
 * stale copy until it remounts (Support #65: added/deleted events showed up only
 * after switching month↔Alltag).
 */
function notifyCalendarChanged() {
  window.dispatchEvent(new CustomEvent("aregoland-calendar-changed"));
}

/** Bis-Datum eines Termins, dessen Anfang auf `newStart` rückt — die Spanne behält ihre Länge. */
function shiftEndDate(ev: Pick<CalendarEvent, "date" | "endDate">, newStart: string): string | undefined {
  if (!ev.endDate || ev.endDate <= ev.date) return undefined;
  return shiftDate(newStart, daysBetween(ev.date, ev.endDate));
}

/**
 * Den aktuellen Stand eines Termins an seine Eingeladenen schicken (142b) —
 * WER ihn bekommt, sagt `inviteTargets` (1389). Der Empfänger upsertet seine
 * Einladung per eventId; ihr RSVP-Status bleibt erhalten.
 */
function dispatchInviteUpdate(ev: CalendarEvent, myDeviceId: string | undefined) {
  if (!myDeviceId) return;
  const ids = inviteTargets(ev, myDeviceId);
  if (ids.length === 0) return;
  window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', {
    detail: { event: ev, inviteeDeviceIds: ids },
  }));
}

function saveEvents(events: CalendarEvent[]) {
  writeLocal(STORAGE_KEY, JSON.stringify(events));
  notifyCalendarChanged();
}

// ── Labels Persistence ──────────────────────────────────────────────────────


function loadLabels(): CalendarLabel[] {
  return readStoredList<CalendarLabel>(LABELS_KEY);
}

function saveLabels(labels: CalendarLabel[]) {
  writeLocal(LABELS_KEY, JSON.stringify(labels));
}

// ── Event Defaults Persistence ──────────────────────────────────────────────

const DEFAULTS_KEY = localKey("aregoland_calendar_event_defaults", {
  stays: "unserved",
  why: "Die Termin-Voreinstellungen gehören dem Menschen, reisen aber zu keinem seiner anderen Geräte.",
});

// Erinnerung bewusst auf "none": Der Vorgabewert stand auf "10min", womit JEDER
// neu angelegte Termin ungefragt eine Erinnerung bekam — der Nutzer hatte keine
// eingeschaltet und bekam sie trotzdem (Support #101). Wer eine Vorgabe will,
// stellt sie in den Termin-Voreinstellungen ein; loadDefaults nimmt den
// gespeicherten Wert dann vor diesen hier.
const INITIAL_DEFAULTS: CalendarEventDefaults = {
  duration: "1h",
  reminder: "none",
  recurrence: "none",
  color: "blue",
};

function loadDefaults(): CalendarEventDefaults {
  try {
    const raw = readLocal(DEFAULTS_KEY);
    return raw ? { ...INITIAL_DEFAULTS, ...JSON.parse(raw) } : INITIAL_DEFAULTS;
  } catch { return INITIAL_DEFAULTS; }
}

function saveDefaults(defaults: CalendarEventDefaults) {
  writeLocal(DEFAULTS_KEY, JSON.stringify(defaults));
}

// ── Birthday Persistence ────────────────────────────────────────────────────


function loadBirthdays(): CalendarBirthday[] {
  return readStoredList<CalendarBirthday>(BIRTHDAYS_KEY);
}

function saveBirthdays(birthdays: CalendarBirthday[]) {
  writeLocal(BIRTHDAYS_KEY, JSON.stringify(birthdays));
  notifyCalendarChanged();
}

const DEFAULT_BIRTHDAY_REMINDERS: BirthdayReminder[] = [
  { preset: '1week' },
  { preset: '1day' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

const REMINDERS: { value: CalendarEvent["reminder"]; labelKey: string }[] = [
  { value: "none", labelKey: "calendar.remNone" },
  { value: "10min", labelKey: "calendar.rem10min" },
  { value: "30min", labelKey: "calendar.rem30min" },
  { value: "1h", labelKey: "calendar.rem1h" },
  { value: "1day", labelKey: "calendar.rem1day" },
];

const RECURRENCES: { value: RecurrenceFreq | "none"; labelKey: string }[] = [
  { value: "none", labelKey: "calendar.recurNone" },
  { value: "DAILY", labelKey: "calendar.recurDaily" },
  { value: "WEEKLY", labelKey: "calendar.recurWeekly" },
  { value: "MONTHLY", labelKey: "calendar.recurMonthly" },
  { value: "YEARLY", labelKey: "calendar.recurYearly" },
];

// BYDAY weekday codes in Monday-first display order (index matches
// calendar.weekdaysShort, which supplies the button labels — no separate
// label constant needed). Used by the WEEKLY BYDAY picker in EventFormModal.
const BYDAY_ORDER = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

function durationMinutes(dur: CalendarEvent["duration"], customMinutes?: number): number {
  switch (dur) {
    case "15min": return 15;
    case "30min": return 30;
    case "1h": return 60;
    case "2h": return 120;
    case "allday": return 0;
    case "custom": return customMinutes ?? 60;
  }
}

/** Map a duration in minutes to the CalendarEvent duration union — canonical
 *  presets keep their union value, everything else becomes `custom`. */
function minutesToDuration(mins: number): { duration: CalendarEvent["duration"]; customDurationMinutes?: number } {
  switch (mins) {
    case 15: return { duration: "15min" };
    case 30: return { duration: "30min" };
    case 60: return { duration: "1h" };
    case 120: return { duration: "2h" };
    default: return { duration: "custom", customDurationMinutes: mins };
  }
}


/** Add minutes to a HH:mm time string and return the result as HH:mm */
function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = Math.min(h * 60 + m + minutes, 24 * 60 - 1);
  const rh = Math.floor(total / 60);
  const rm = total % 60;
  return `${String(rh).padStart(2, "0")}:${String(rm).padStart(2, "0")}`;
}

/** Convert start + end time strings to duration in minutes */
function timeDiffMinutes(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return Math.max(0, (eh * 60 + em) - (sh * 60 + sm));
}

/** Ist das ein vollständiges Datum in der Speicher-Form YYYY-MM-DD? */
function isDateStr(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/**
 * Länge eines Tages-Fensters in Minuten (5.4.4). Anders als `timeDiffMinutes`
 * ist eine Bis-Zeit VOR der Start-Zeit kein Fehler, sondern der Lauf über
 * Mitternacht: 20:00–06:00 sind 10 Stunden. Gleiche Zeit = 0 (unverändert).
 */
function dayWindowMinutes(start: string, end: string): number {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (e > s) return e - s;
  if (e < s) return e + MINUTES_PER_DAY - s;
  return 0;
}

/** Bis-Uhrzeit eines Tages-Fensters — läuft es über Mitternacht, steht dort die
 *  Uhrzeit am Folgetag (20:00 + 10 Std = „06:00", nicht „23:59"). */
function dayWindowEndTime(start: string, minutes: number): string {
  const total = toMinutes(start) + Math.max(0, minutes);
  return fromMinutes(total > MINUTES_PER_DAY ? total - MINUTES_PER_DAY : total);
}

/** „3. August" — Tag und Monatsname aus einem YYYY-MM-DD. */
function formatDayMonth(dateStr: string, months: string[]): string {
  const d = parseDate(dateStr);
  return `${d.getDate()}. ${months[d.getMonth()] ?? ''}`.trim();
}

/**
 * Der eine Satz, der eine Spanne (5.4.4) in Worte fasst — im Termin-Formular
 * unter den vier Feldern und im Detail-Dialog. Eintägig ohne Mitternachts-
 * Überlauf: kein Satz, dann gibt es nichts zu erklären.
 */
function spanHintText(
  input: SpanInput,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string | null {
  const span = resolveSpan(input);
  const from = fromMinutes(span.startMin);
  const to = fromMinutes(span.endMin);
  if (span.dayCount > 1) {
    if (span.allDay) return t('calendar.spanAllDayHint', { days: span.dayCount });
    if (span.continuous) return t('calendar.spanContinuousHint', { days: span.dayCount, from, to });
    if (span.overnight) return t('calendar.spanOvernightHint', { days: span.dayCount - 1, from, to });
    return t('calendar.spanDailyHint', { days: span.dayCount, from, to });
  }
  // Ein Tag, aber das Fenster endet nach Mitternacht (Nachtschicht).
  if (span.overnight || (span.continuous && !span.allDay && span.endMin <= span.startMin)) {
    return t('calendar.overnightHint', { to });
  }
  return null;
}

/** Termin-/Aufgaben-Farbe → Klassen eines Palette-Tons (0.1.42). Nimmt sowohl
 *  einen Ton-Namen als auch die Bestands-Formen (alter Farb-Name, freie
 *  Hex-Farbe) entgegen — `toPaletteTone` ist der eine Weg dorthin. */
function getColor(id: string | undefined): { tone: PaletteTone; bg: string; dot: string; ring: string } {
  const tone = toPaletteTone(id);
  const solid = PALETTE_SOLID_CLASS[tone];
  return { tone, bg: solid, dot: solid, ring: PALETTE_RING_CLASS[tone] };
}

function colorBgClass(id: string | undefined): string {
  return PALETTE_SOLID_CLASS[toPaletteTone(id)];
}

/**
 * Geburtstags-Pille je nach gewählter Farbe: Tönung, Rand und Schrift aus
 * EINEM Palette-Ton (0.1.42). Ohne gesetzte Farbe bleibt es bei Pink.
 */
function birthdayPillClass(color?: string): string {
  const tone = color ? toPaletteTone(color) : "pink";
  return `${PALETTE_SOFT_CLASS[tone]} ${PALETTE_BORDER_CLASS[tone]} ${PALETTE_TEXT_CLASS[tone]}`;
}

// 2944c #17: Kennungen, die über die Leitung reisen und dort wie ein Schlüssel
// wirken (Termin-Wunsch, Anfrage, Gegenvorschlag), sind nicht mehr aus dem
// Zeitpunkt ableitbar — `crypto.randomUUID` (`random-id.ts`).
const generateId = (): string => generateRandomId();

// 159c — Synthetische / fremde Termine sind nicht verschiebbar: Raum-Termine
// (`space-`), abonnierte Kalender (`sub-`), empfangene Einladungen (`invite-`)
// und Aufgaben-Bridges (`room-task…`) liegen nicht in der eigenen `events`-Liste,
// die handleEventDragEnd durchsucht. Drag-Optik daher gar nicht erst aktivieren,
// sonst wirkt die Pille ziehbar (durchsichtig, blaues Band), tut aber nichts.
// Eigene Event-IDs sind `${Date.now()}-…` und tragen keinen dieser Präfixe.
const FOREIGN_EVENT_ID_PREFIXES = ['space-', 'sub-', 'invite-', 'room-task', 'withdrawn-event:'];
function isDraggableOwnEvent(id: string): boolean {
  return !FOREIGN_EVENT_ID_PREFIXES.some((p) => id.startsWith(p));
}

/**
 * 2076 (0.1.68): the Nachklang of a cancelled appointment in a pill — the sign
 * takes the place of the colour (a neutral pill), the title is struck through at
 * full opacity, and the pill is read out as „‹Titel›, Absage in Zustellung".
 */
const WITHDRAWN_PILL_BG = "bg-surface-2";
function WithdrawnSign({ state, size }: { state: "in-delivery" | "not-delivered"; size: number }) {
  const Icon = state === "in-delivery" ? Clock : X;
  return <Icon size={size} strokeWidth={2.25} className="shrink-0 text-fg-muted" aria-hidden="true" />;
}
function withdrawnPillLabel(t: (k: string, o?: Record<string, unknown>) => string, ev: { title: string; withdrawal?: "in-delivery" | "not-delivered" }): string {
  return t(ev.withdrawal === "not-delivered" ? "calendar.withdrawnPillNotDelivered" : "calendar.withdrawnPillInDelivery", { title: ev.title });
}

// 309c — Jahres-Picker (Monatsansicht): Konstanten + Virtualisierungs-Mathe leben
// jetzt in @/app/lib/calendar-grid (unit-getestet, Aufgabe 324).

// ── Linear Time-Axis Layout (Aufgabe 482) ───────────────────────────────────
// Die Tage-Ansicht legt Termine + Zeitblöcke lagegenau auf eine durchgehende
// Zeitleiste (30-Min-Raster) statt sie in proportionale Zeilen zu packen.

const SLOT_MIN = 30;          // Raster-Schrittweite in Minuten
const MIN_EVENT_PX = 16;      // Mindesthöhe einer Termin-Pille (Lesbarkeit/Touch)
const TIME_GUTTER_W = 22;     // Breite des Stunden-Label-Streifens (px). 648: liegt als OVERLAY über der linken Kante des Rasters (kein reservierter Spalten-Platz mehr), damit die Tage-Spalten links bündig am Rand sitzen wie rechts — gleicher Abstand beidseitig. Nur die Termin-Pillen der ersten Spalte werden um diese Breite eingerückt, damit die Uhrzeiten nichts überdecken.
const MIN_LABEL_GAP_PX = 26;  // Mindestabstand zweier Stunden-Labels im Gutter

// 648: flache Navigations-Pfeile im Alltag-Kopf — kein Ballon-Hintergrund (früher
// `Button size="icon"` mit rundem Hover-Kreis). Nur das Icon, Hover als
// Farb-Tönung.
//
// BEIDE Maße sind abgesichert (0.3): `min-w-[44px] min-h-[44px]`. Die Breite
// stand als `w-9` (36 px) darin — als einzige Stelle der App mit halbem
// Tap-Ziel; die Reiter direkt daneben tragen `min-w-[44px]` (Tabs.tsx). Die
// Begründung dafür war Platz: 2 × 8 px in einer Leiste mit wenig Luft. Sie trägt
// nicht — 0.3 sagt, was schrumpfen darf, und die Trefferfläche steht nicht auf
// der Liste. Sie war auch als Begründung falsch herum: der „Pfoten"-Hinweis
// (finger-freundlich, nicht schmaler stauchen) zielt auf 44 px, nicht auf 36.
//
// Kein durchsichtiger Trefferbereich mit negativem Außenabstand (0.1.4): der
// linke Pfeil liefe waagerecht in die Reiter-Leiste daneben — echte 44 px.
const NAV_ARROW_CLS =
  "inline-flex items-center justify-center min-w-[44px] min-h-[44px] shrink-0 text-fg-muted hover:text-fg transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

function formatMinuteOfDay(m: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(m)));
  const h = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

// Termin mit aufgelöstem Minuten-Bereich.
interface TimedEvent {
  event: CalendarEvent;
  startMin: number;
  endMin: number;
}

/** Termine eines Tages auf ihren Minuten-Bereich abbilden (ganztägige raus). */
function timedEventsOf(events: CalendarEvent[]): TimedEvent[] {
  return events
    .filter((e) => e.duration !== "allday")
    .map((e) => {
      const startMin = toMinutes(e.startTime);
      const endMin = Math.min(24 * 60, startMin + Math.max(1, durationMinutes(e.duration, e.customDurationMinutes)));
      return { event: e, startMin, endMin };
    })
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
}

/**
 * Effektives Stunden-Fenster (in Minuten) für die Tage-Ansicht. Geht vom
 * eingestellten Fenster aus und dehnt sich automatisch so weit, dass jeder
 * Termin/Zeitblock außerhalb vollständig sichtbar wird (Aufgabe 482, Punkt 3).
 * Gedehnte Kanten werden auf 30-Min-Grenzen gerundet, damit das Raster sauber bleibt.
 */
function computeDaysWindow(
  startHour: number,
  endHour: number,
  bounds: { startMin: number; endMin: number }[],
): { startMin: number; endMin: number } {
  let startMin = startHour * 60;
  let endMin = endHour * 60;
  for (const b of bounds) {
    if (b.startMin < startMin) startMin = b.startMin;
    if (b.endMin > endMin) endMin = b.endMin;
  }
  startMin = Math.max(0, Math.floor(startMin / SLOT_MIN) * SLOT_MIN);
  endMin = Math.min(24 * 60, Math.ceil(endMin / SLOT_MIN) * SLOT_MIN);
  if (endMin <= startMin) { startMin = 0; endMin = 24 * 60; } // Sicherheitsnetz
  return { startMin, endMin };
}

/**
 * Überlappende Termine in nebeneinanderliegende Spuren legen (Intervall-Partition).
 * Jeder Termin bekommt `lane` (Spalten-Index) und `lanes` (Spaltenzahl seines
 * Überlapp-Clusters) — daraus ergeben sich Breite/Position der Pille auf der Leiste.
 */
function assignLanes(timed: TimedEvent[]): { ev: TimedEvent; lane: number; lanes: number }[] {
  const out: { ev: TimedEvent; lane: number; lanes: number }[] = [];
  let cluster: { ev: TimedEvent; lane: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = cluster.reduce((m, c) => Math.max(m, c.lane + 1), 1);
    for (const c of cluster) out.push({ ev: c.ev, lane: c.lane, lanes });
    cluster = [];
    clusterEnd = -1;
  };
  for (const ev of timed) {
    if (cluster.length > 0 && ev.startMin >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.ev.endMin > ev.startMin).map((c) => c.lane));
    let lane = 0;
    while (used.has(lane)) lane++;
    cluster.push({ ev, lane });
    clusterEnd = Math.max(clusterEnd, ev.endMin);
  }
  if (cluster.length > 0) flush();
  return out;
}

/**
 * Zeiger-Y → die 30-Min-Zelle, IN der der Zeiger steht (Tage-Raster, 1251).
 *
 * Bewusst abgerundet statt gerundet wie `snapPointerToWindow`: Ein Zug legt
 * eine Pille an die nächste Rasterlinie — dort ist die nächstgelegene Linie
 * gemeint. Ein Tipp meint dagegen die Zeile, in der er gelandet ist. Gerundet
 * läge ein Tipp knapp über der 15-Uhr-Linie schon bei 15:00, obwohl er sichtbar
 * im 14-Uhr-Band steht. Abgerundet trifft er dieselbe Zelle, die früher der
 * Knopf an dieser Stelle war — der Ausgang bleibt also Zeichen für Zeichen der
 * von vorher.
 */
function pointerToSlotOfWindow(
  pointerY: number,
  rect: { top: number; height: number },
  windowStartMin: number,
  windowEndMin: number,
): { startMin: number; endMin: number } {
  const range = Math.max(1, windowEndMin - windowStartMin);
  if (rect.height <= 0) {
    return { startMin: windowStartMin, endMin: Math.min(windowEndMin, windowStartMin + SLOT_MIN) };
  }
  const ratio = Math.max(0, Math.min(1, (pointerY - rect.top) / rect.height));
  const floored = Math.floor((windowStartMin + ratio * range) / SLOT_MIN) * SLOT_MIN;
  // Der Tipp auf die unterste Kante ergäbe sonst eine Zelle hinter dem Fenster.
  const startMin = Math.min(Math.max(windowStartMin, floored), Math.max(windowStartMin, windowEndMin - SLOT_MIN));
  return { startMin, endMin: Math.min(startMin + SLOT_MIN, windowEndMin) };
}

/** Pointer-Y → 30-Min-Slot, linear auf dem sichtbaren Stunden-Fenster. */
function snapPointerToWindow(
  pointerY: number,
  rect: { top: number; height: number },
  windowStartMin: number,
  windowEndMin: number,
): { startMin: number; endMin: number } {
  const range = Math.max(1, windowEndMin - windowStartMin);
  if (rect.height <= 0) return { startMin: windowStartMin, endMin: windowStartMin + SLOT_MIN };
  const ratio = Math.max(0, Math.min(1, (pointerY - rect.top) / rect.height));
  const raw = windowStartMin + ratio * range;
  const snapped = Math.round(raw / SLOT_MIN) * SLOT_MIN;
  const clamped = Math.min(24 * 60 - SLOT_MIN, Math.max(0, snapped));
  return { startMin: clamped, endMin: clamped + SLOT_MIN };
}

function useElementHeight<T extends HTMLElement>(
  ref: React.RefObject<T>,
): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setH(el.getBoundingClientRect().height);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setH(e.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return h;
}

interface DayTimeColumnProps {
  events: CalendarEvent[];
  onSelectEvent: (ev: CalendarEvent) => void;
  onClickFreeSlot?: (startMin: number, endMin: number) => void;
  height: number;
  /** sichtbares Stunden-Fenster (in Minuten) — bereits auto-erweitert in DaysView */
  windowStartMin: number;
  windowEndMin: number;
  density?: "normal" | "compact";
  timeBlocks?: TimeBlock[];
  /** dragHoverSlot: aktuell gehoverter 15-Min-Slot in dieser Spalte (für visuelles Feedback während Drag); null wenn nicht aktiv */
  dragHoverSlot?: { startMin: number; endMin: number } | null;
  /** Drag-Snap: Klick-Datum dieser Spalte — wird in EventPill als Daten-Attribut zur Master-Erkennung mitgegeben */
  dateStr: string;
  /** 648: linke Einrückung der Termin-Pillen/Bänder (px), damit der Stunden-Label-Overlay
   *  in der ersten Spalte nichts überdeckt. 0 für alle übrigen Spalten. */
  labelInsetPx?: number;
}

/** Drag-fähige Event-Pille — absolut auf der Zeitleiste positioniert (Aufgabe 482). */
interface DraggableEventPillProps {
  event: CalendarEvent;
  dateStr: string;
  compact: boolean;
  onSelectEvent: (ev: CalendarEvent) => void;
  /** Lage auf der Leiste (px / %) */
  topPx: number;
  heightPx: number;
  leftPct: number;
  widthPct: number;
}

function DraggableEventPill({ event, dateStr, compact, onSelectEvent, topPx, heightPx, leftPct, widthPct }: DraggableEventPillProps) {
  const { t } = useTranslation();
  // 159c: fremde/synthetische Termine bleiben klick-only (kein scheinbarer Drag).
  const enableDrag = isDraggableOwnEvent(event.id);
  const dragId = `event:${event.id}:${dateStr}`;
  const { setNodeRef, handleProps, isDragging } = useDraggable({
    id: dragId,
    // `pieceStartTime`: wo DIESES Tages-Stück beginnt — der Zug verschiebt den
    // Termin um die Strecke vom Stück zum Ziel (2944b #22).
    data: { eventId: event.id, instanceDate: dateStr, pieceStartTime: event.startTime },
    disabled: !enableDrag,
  });

  const hasAddr = !!event.address?.trim();
  const showTime = heightPx >= 26;
  const showAddr = hasAddr && !compact && heightPx >= 42;

  // 485b: Titel-Schrift skaliert mit der Pillen-Höhe — kleine Blöcke bleiben
  // kompakt, große Blöcke bekommen gut lesbaren Text. Gedeckelt, damit die
  // Schrift bei sehr hohen Blöcken nicht übertrieben groß wird.
  const baseFontPx = compact ? 11 : 12;
  const maxFontPx = compact ? 15 : 18;
  const titleFontPx = Math.round(Math.min(maxFontPx, Math.max(baseFontPx, heightPx * 0.16)));
  // 2076 (0.1.68): a cancelled appointment on its way — neutral, sign, struck through.
  const withdrawal = (event as DisplayEvent).withdrawal;

  return (
    <button
      ref={enableDrag ? setNodeRef : undefined}
      {...(enableDrag ? handleProps : {})}
      onClick={() => onSelectEvent(event)}
      aria-label={withdrawal ? withdrawnPillLabel(t, { title: event.title, withdrawal }) : undefined}
      className={`absolute flex flex-col justify-start ${compact ? "px-1" : "px-1.5"} py-0.5 text-start ${withdrawal ? `text-fg ${WITHDRAWN_PILL_BG}` : `text-white ${colorBgClass(event.color)}`} rounded-md overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-fg/70 ${enableDrag ? "touch-none" : ""}`}
      style={{
        top: topPx, height: heightPx, insetInlineStart: `${leftPct}%`, width: `calc(${widthPct}% - 2px)`,
        zIndex: 2, opacity: isDragging ? 0.4 : 1,
      }}
    >
      <span className="flex items-baseline gap-1 min-w-0 leading-tight" style={{ fontSize: titleFontPx }}>
        {withdrawal && <WithdrawnSign state={withdrawal} size={Math.max(10, titleFontPx - 1)} />}
        {showTime && !compact && (
          <span className="font-semibold opacity-80 shrink-0 tabular-nums">{event.startTime}</span>
        )}
        <span className={`truncate font-semibold ${withdrawal ? "line-through" : ""}`}>{event.title}</span>
      </span>
      {showAddr && (
        <span className="truncate opacity-90 text-[10px] leading-tight">📍 {event.address}</span>
      )}
    </button>
  );
}

/** Stunden-Beschriftung als OVERLAY über der linken Raster-Kante (648). Liegt
 *  absolut auf dem Raster, nimmt keinen eigenen Spalten-Platz weg → Tage-Spalten
 *  sitzen links so eng am Rand wie rechts. `pointer-events-none`, damit Klicks auf
 *  die freien Slots darunter durchgehen. Labels links-bündig. */
function TimeGutter({ windowStartMin, windowEndMin, height }: { windowStartMin: number; windowEndMin: number; height: number }) {
  const range = windowEndMin - windowStartMin;
  if (height <= 0 || range <= 0) return null;
  const pxPerMin = height / range;
  const hourPx = 60 * pxPerMin;
  const labelStep = Math.max(1, Math.ceil(MIN_LABEL_GAP_PX / Math.max(1, hourPx)));
  const firstHour = Math.ceil(windowStartMin / 60);
  const labels: number[] = [];
  for (let h = firstHour; h * 60 <= windowEndMin; h++) {
    if ((h - firstHour) % labelStep === 0) labels.push(h);
  }
  return (
    <div
      className="absolute inset-y-0 pointer-events-none z-[3]"
      style={{ insetInlineStart: 0, width: TIME_GUTTER_W }}
      aria-hidden="true"
    >
      {labels.map((h) => (
        <span
          key={h}
          className="absolute start-0.5 text-[10px] leading-none tabular-nums text-fg-muted"
          style={{ top: Math.max(0, (h * 60 - windowStartMin) * pxPerMin) }}
        >
          {String(h).padStart(2, "0")}
        </span>
      ))}
    </div>
  );
}

function DayTimeColumn({
  events,
  onSelectEvent,
  onClickFreeSlot,
  height,
  windowStartMin,
  windowEndMin,
  density = "normal",
  timeBlocks,
  dragHoverSlot,
  dateStr,
  labelInsetPx = 0,
}: DayTimeColumnProps) {
  const range = windowEndMin - windowStartMin;
  const timed = useMemo(() => timedEventsOf(events), [events]);
  const laid = useMemo(() => assignLanes(timed), [timed]);
  // 1251 — eigener Ref auf die Tipp-Fläche: die Uhrzeit kommt aus der Lage des
  // Zeigers, dafür braucht es die Lage GENAU dieser Fläche (nicht die der
  // Spalte, die oben noch Kopfzeilen trägt).
  const surfaceRef = useRef<HTMLDivElement>(null);
  // Vorschau unter der Maus: welcher 30-Min-Schlitz getroffen würde und ob er
  // in einem gesperrten Block liegt. Das leistete früher das `hover:` bzw. das
  // `cursor-not-allowed` des einzelnen Knopfes.
  const [hover, setHover] = useState<{ startMin: number; blocked: boolean } | null>(null);

  if (height <= 0 || range <= 0) return null;
  const compact = density === "compact";
  const pxPerMin = height / range;
  const yOf = (min: number) => (Math.max(windowStartMin, Math.min(windowEndMin, min)) - windowStartMin) * pxPerMin;

  // Block, der eine Minute abdeckt — dieselbe Vorrang-Regel wie Nicht-stören
  // (`blockAtMinute`): `timeBlocks` steht in Rangfolge, der ERSTE passende gewinnt.
  const tbAt = (mid: number): TimeBlock | undefined => blockAtMinute(timeBlocks ?? [], mid);

  // Zeitblock-Bänder als durchgehender Hintergrund mit einem Namens-Label.
  // Umgekehrt gezeichnet: der vorrangige Block liegt bei Überlappung oben —
  // sichtbar ist, was auch gilt.
  const bands = (timeBlocks ?? [])
    .map((tb) => {
      const s = Math.max(toMinutes(tb.startTime), windowStartMin);
      const e = Math.min(toMinutes(tb.endTime), windowEndMin);
      if (e <= s) return null;
      return { tb, top: yOf(s), height: (e - s) * pxPerMin };
    })
    .filter(Boolean)
    .reverse() as { tb: TimeBlock; top: number; height: number }[];

  // 30-Min-Raster-Zellen — seit 1251 nur noch Raster-Linien (border-t); der
  // Tipp läuft über die Fläche darunter.
  const cells: { start: number; end: number }[] = [];
  for (let m = windowStartMin; m < windowEndMin; m += SLOT_MIN) {
    cells.push({ start: m, end: Math.min(m + SLOT_MIN, windowEndMin) });
  }

  // Liegt der Schlitz in einem nicht-unterbrechbaren Block? Genau die Rechnung,
  // die vorher jede Zelle für ihr `disabled` gemacht hat — auch die
  // Prioritäts-Auflösung (`tbAt`: der vorrangige passende Block gewinnt, wie
  // bei Nicht-stören); ein unterbrechbarer Ersatz-Block macht die Zeit frei.
  const isBlocked = (startMin: number, endMin: number): boolean => {
    const tb = tbAt(startMin + (endMin - startMin) / 2);
    return !!tb && !tb.isInterruptible;
  };

  /** Zeiger-Lage → getroffener Schlitz. `null`, solange die Fläche nicht steht. */
  const slotAtPointer = (clientY: number) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const slot = pointerToSlotOfWindow(clientY, rect, windowStartMin, windowEndMin);
    return { ...slot, blocked: isBlocked(slot.startMin, slot.endMin) };
  };

  const hoverOverlay = dragHoverSlot ? (() => {
    const top = yOf(dragHoverSlot.startMin);
    const h = Math.max(8, (Math.min(dragHoverSlot.endMin, windowEndMin) - Math.max(dragHoverSlot.startMin, windowStartMin)) * pxPerMin);
    return (
      <div
        className="absolute start-0 end-0 bg-accent-soft border-y border-accent/50 pointer-events-none"
        style={{ top, height: h, zIndex: 5 }}
      />
    );
  })() : null;

  return (
    <div className="relative w-full overflow-hidden" style={{ height }}>
      {/* Zeitblock-Bänder (Hintergrund) */}
      {bands.map(({ tb, top, height: h }, i) => {
        const tc = tbColor(tb.color);
        return (
          <div
            key={`band:${tb.id}:${i}`}
            className={`absolute end-0 overflow-hidden ${tc.bgFaint}`}
            style={{ top, height: h, insetInlineStart: labelInsetPx, zIndex: 0 }}
          >
            <span className={`block truncate px-1.5 pt-0.5 text-[10px] leading-none ${tc.textFaint}`}>
              {tb.name}
            </span>
          </div>
        );
      })}

      {/* Tipp-Fläche (1251) — EIN Ziel über der ganzen Spalte statt einem Knopf
          je halber Stunde. Bis dahin war jede Raster-Zeile ein eigener
          `<button>`: 48 Stück je Spalte, auf Handy-Breite 124 x 12 px, nötig
          sind 44 x 44 (R5). Größer ging nicht — die Höhe einer Zeile IST ihre
          halbe Stunde; für 44 px dürfte das Tages-Fenster höchstens 6,5 Stunden
          umfassen. Also nimmt die Spalte den Tipp entgegen und rechnet die
          Uhrzeit aus der Zeiger-Lage.

          Die Fläche ist ein ZEIGER-Weg und gibt sich bewusst nicht als
          Tastatur-Weg aus (`aria-hidden`, kein Tabstopp, kein Name): ein Ziel,
          das „frei 14:00" hieße, aber je nach Tipp-Ort etwas anderes tut, wäre
          für die Sprachausgabe schlechter als gar keins. Der gleichwertige Weg
          mit vollem Ziel ist „Termine" im Kopf-Menü → „Neuer Termin" — dort
          steht ein tippbares Uhrzeit-Feld.

          Liegt UNTER den Termin-Pillen (zIndex 2): ein Tipp auf eine Pille
          öffnet weiterhin den Termin, nicht die Anlege-Maske. */}
      {onClickFreeSlot && (
        <div
          ref={surfaceRef}
          aria-hidden="true"
          className="absolute inset-0"
          style={{ zIndex: 1, cursor: hover?.blocked ? "not-allowed" : "pointer" }}
          onClick={(e) => {
            const slot = slotAtPointer(e.clientY);
            // Über einem nicht-unterbrechbaren Zeitblock passiert nichts —
            // dieselbe Sperre, die vorher `disabled` am Knopf war.
            if (!slot || slot.blocked) return;
            onClickFreeSlot(slot.startMin, slot.endMin);
          }}
          onPointerMove={(e) => {
            // Nur die Maus bekommt die Vorschau: ein Finger ließe sie stehen,
            // nachdem er längst weg ist.
            if (e.pointerType !== "mouse") return;
            const slot = slotAtPointer(e.clientY);
            const next = slot ? { startMin: slot.startMin, blocked: slot.blocked } : null;
            setHover((prev) =>
              prev?.startMin === next?.startMin && prev?.blocked === next?.blocked ? prev : next,
            );
          }}
          onPointerLeave={() => setHover(null)}
        />
      )}

      {/* Vorschau unter der Maus (1251): der Schlitz, den ein Tipp trifft — das,
          was früher das `hover:` des einzelnen Knopfes leistete. Während eines
          Zuges hat dessen eigenes Band Vorrang. */}
      {hover && !hover.blocked && !dragHoverSlot && (
        <div
          className="absolute start-0 end-0 bg-surface-2 pointer-events-none"
          style={{
            top: yOf(hover.startMin),
            height: (Math.min(hover.startMin + SLOT_MIN, windowEndMin) - hover.startMin) * pxPerMin,
            zIndex: 1,
          }}
          aria-hidden="true"
        />
      )}

      {/* 30-Min-Raster — reine Optik, liegt über der Tipp-Fläche, damit die
          Linien auch auf der Vorschau sichtbar bleiben. */}
      <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 1 }} aria-hidden="true">
        {cells.map(({ start, end }) => (
          <div
            key={start}
            className="absolute start-0 end-0 border-t border-line"
            style={{ top: yOf(start), height: (end - start) * pxPerMin }}
          />
        ))}
      </div>

      {/* Termin-Pillen — im eingerückten Container (648): in der ersten Spalte um den
          Stunden-Label-Overlay eingerückt, sonst volle Breite (insetInlineStart 0). */}
      <div className="absolute inset-y-0" style={{ insetInlineStart: labelInsetPx, insetInlineEnd: 0 }}>
        {laid.map(({ ev, lane, lanes }) => {
          const s = Math.max(ev.startMin, windowStartMin);
          const e = Math.min(ev.endMin, windowEndMin);
          const widthPct = 100 / lanes;
          return (
            <DraggableEventPill
              key={ev.event.id}
              event={ev.event}
              dateStr={dateStr}
              compact={compact}
              onSelectEvent={onSelectEvent}
              topPx={yOf(s)}
              heightPx={Math.max(MIN_EVENT_PX, (e - s) * pxPerMin)}
              leftPct={lane * widthPct}
              widthPct={widthPct}
            />
          );
        })}
      </div>

      {hoverOverlay}
    </div>
  );
}

// ── Time Blocks ─────────────────────────────────────────────────────────────


/** Migrate legacy DND: merge allowedMessagers + allowedCallers → allowedContacts */
function migrateDnd(dnd?: DoNotDisturbSettings): DoNotDisturbSettings | undefined {
  if (!dnd) return undefined;
  if (dnd.allowedContacts !== undefined && !dnd.allowedMessagers && !dnd.allowedCallers) return dnd;
  const merged = new Set([...(dnd.allowedMessagers ?? []), ...(dnd.allowedCallers ?? [])]);
  return { enabled: dnd.enabled, allowedContacts: [...merged], notificationMode: dnd.notificationMode };
}

/** Migrate old TimeBlock format (single dayOfWeek, type-based) to new format */
function migrateTimeBlock(b: TimeBlock & { dayOfWeek?: number; type?: TimeBlockType }): TimeBlock {
  const base: TimeBlock = (b.daysOfWeek && b.name !== undefined && b.priority !== undefined)
    ? b
    : {
        id: b.id,
        name: b.name ?? (b.type === "work" ? "Arbeit" : b.type === "interruptible" ? "Unterbrechbar" : b.type === "buffer" ? "Puffer" : "Verfügbar"),
        daysOfWeek: b.daysOfWeek ?? (b.dayOfWeek !== undefined ? [b.dayOfWeek] : [0]),
        startTime: b.startTime,
        endTime: b.endTime,
        isInterruptible: b.isInterruptible ?? (b.type === "interruptible"),
        priority: b.priority ?? 0,
        bufferBefore: b.bufferBefore,
        bufferAfter: b.bufferAfter,
      };
  return { ...base, doNotDisturb: migrateDnd(base.doNotDisturb) };
}

function loadTimeBlocks(): TimeBlock[] {
  try {
    const raw: TimeBlock[] = JSON.parse(readLocal(TIME_BLOCKS_KEY) ?? "[]");
    const migrated = raw.map(migrateTimeBlock);
    // Ensure unique priorities
    migrated.forEach((b, i) => { if (b.priority === 0 && i > 0) b.priority = i; });
    return migrated.sort((a, b) => a.priority - b.priority);
  } catch { return []; }
}

function saveTimeBlocks(blocks: TimeBlock[]) {
  // Re-index priorities before saving
  const indexed = blocks.map((b, i) => ({ ...b, priority: i }));
  writeLocal(TIME_BLOCKS_KEY, JSON.stringify(indexed));
  // Gleicher Event-Name wie der Sync-Empfangspfad (calendar-sync.ts), damit die
  // offene Alltag-Ansicht Block-Pillen/Picker live nachzieht (5.58). Der
  // CalendarScreen hört auch darauf, lädt aber nur neu und schreibt nicht —
  // keine Schleife.
  window.dispatchEvent(new Event("aregoland-calendar-time-blocks-changed"));
}

/** Zeitblock-Farbe: gespeicherter Wert (Ton-Name, alter Farb-Name oder alte
 *  Hex-Farbe) → Tönung, Rand und Schrift eines Palette-Tons (0.1.2/0.1.42).
 *  `bgFaint` ist derselbe Ton, nur ohne eigene Abstufung: eine zweite, noch
 *  blassere Stufe hätte die Kontrast-Norm gerissen. */
function tbColor(color?: string): { bg: string; bgFaint: string; border: string; text: string; textFaint: string } {
  const tone = toPaletteTone(color);
  const soft = PALETTE_SOFT_CLASS[tone];
  const text = PALETTE_TEXT_CLASS[tone];
  return {
    bg: soft,
    bgFaint: soft,
    border: PALETTE_BORDER_CLASS[tone],
    text,
    textFaint: text,
  };
}

// ── Days-View Config Persistence ────────────────────────────────────────────

const DAYS_CONFIG_KEY = localKey("aregoland_calendar_days_config", {
  stays: "device",
  why: "Spaltenzahl und Stunden-Fenster der Tage-Ansicht passen sich dem Bildschirm dieses Geräts an.",
});

interface DaysConfig {
  count: number;          // 1–5
  selectedDays: number[]; // 0=Mo … 6=So (subset)
  startHour: number;      // 0–23 — untere Kante des sichtbaren Stunden-Fensters
  endHour: number;        // 1–24 — obere Kante (> startHour)
}

const DEFAULT_DAYS_CONFIG: DaysConfig = { count: 3, selectedDays: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 };

function loadDaysConfig(): DaysConfig {
  try {
    const raw = JSON.parse(readLocal(DAYS_CONFIG_KEY) ?? "null");
    if (raw && typeof raw.count === "number" && Array.isArray(raw.selectedDays)) {
      // Stunden-Fenster: clampen + sicherstellen, dass end > start (sonst Default 0–24).
      let startHour = typeof raw.startHour === "number" ? Math.max(0, Math.min(23, Math.round(raw.startHour))) : 0;
      let endHour = typeof raw.endHour === "number" ? Math.max(1, Math.min(24, Math.round(raw.endHour))) : 24;
      if (endHour <= startHour) { startHour = 0; endHour = 24; }
      // Ganze Zahl 1–5 und nur echte Wochentage 0–6, je einmal (2944b #24) —
      // ein fremder oder kaputter Stand ließe sonst die Tage-Ansicht leer laufen.
      const count = Number.isFinite(raw.count) ? Math.max(1, Math.min(5, Math.round(raw.count))) : DEFAULT_DAYS_CONFIG.count;
      const days = [...new Set((raw.selectedDays as unknown[]).filter(
        (d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6,
      ))].sort((a, b) => a - b);
      return {
        count,
        selectedDays: days.length > 0 ? days : [0],
        startHour,
        endHour,
      };
    }
  } catch { /* ignore */ }
  return DEFAULT_DAYS_CONFIG;
}

function saveDaysConfig(cfg: DaysConfig) {
  writeLocal(DAYS_CONFIG_KEY, JSON.stringify(cfg));
  // 2944d #14: das Alltag-Widget zeigt dieselbe Tage-Anzahl — neu spiegeln.
  try { window.dispatchEvent(new Event("aregoland-calendar-days-config-changed")); } catch { /* kein window */ }
}

/** Format days array as compact string: Mo–Fr, Di, etc. */
function formatDays(days: number[], weekdays: string[]): string {
  if (days.length === 0) return "";
  if (days.length === 7) return `${weekdays[0]}–${weekdays[6]}`;
  const sorted = [...days].sort((a, b) => a - b);
  // Check for consecutive ranges
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (i < sorted.length && sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? weekdays[start] : `${weekdays[start]}–${weekdays[end]}`);
      if (i < sorted.length) { start = sorted[i]; end = sorted[i]; }
    }
  }
  return ranges.join(", ");
}

// ── Reminder Scheduling (delegated to Service Worker) ───────────────────────

// ── Calendar Layers (Space Events) ──────────────────────────────────────────


function loadLayers(): CalendarLayer[] {
  try {
    return JSON.parse(readLocal(LAYERS_KEY) ?? "[]");
  } catch { return []; }
}

function saveLayers(layers: CalendarLayer[]) {
  writeLocal(LAYERS_KEY, JSON.stringify(layers));
}

interface SpaceMeta {
  id: string;
  name: string;
  color: string;
}

function loadSpacesMeta(): SpaceMeta[] {
  try {
    const spaces = JSON.parse(readLocal("aregoland_spaces") ?? "[]");
    return Array.isArray(spaces)
      ? spaces.map((s: { id: string; name: string; color?: string }) => ({
          id: s.id,
          name: s.name,
          color: s.color ?? "blue",
        }))
      : [];
  } catch { return []; }
}

interface SpaceEventData {
  spaceId: string;
  spaceName: string;
  spaceColor: string;
  postId: string;
  title: string;
  date: string;
  time?: string;
  location?: string;
}

function loadSpaceEvents(): SpaceEventData[] {
  try {
    const spaces = JSON.parse(readLocal("aregoland_spaces") ?? "[]");
    const events: SpaceEventData[] = [];
    for (const space of spaces) {
      if (!space.posts) continue;
      for (const post of space.posts) {
        if (post.badge === "event" && post.eventDate) {
          events.push({
            spaceId: space.id,
            spaceName: space.name,
            spaceColor: space.color || "blue",
            postId: post.id,
            title: post.title,
            date: post.eventDate,
            // Ohne Uhrzeit ist der Haus-Termin ganztägig (wie im Feed, 2944c #10).
            time: post.eventTime || undefined,
            location: post.eventLocation,
          });
        }
      }
    }
    return events;
  } catch { return []; }
}

/** Map space color to a CalendarEvent-compatible color (hex pass-through). */
function mapSpaceColor(spaceColor: string): string {
  if (spaceColor.startsWith("#")) return spaceColor;
  const map: Record<string, string> = {
    blue: "blue", red: "pink", green: "green", purple: "purple",
    orange: "orange", teal: "teal", yellow: "orange", pink: "pink",
  };
  return map[spaceColor] || "blue";
}

/**
 * Start and length of a house event, read the way the feed writes it
 * (server.js buildSpaceIcs): no start time = all day; no (valid) end time =
 * one hour; an end at or before the start runs over midnight.
 */
function houseEventTiming(
  start: string | null | undefined,
  end: string | null | undefined,
): Pick<CalendarEvent, "startTime" | "duration" | "customDurationMinutes"> {
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!start || !hhmm.test(start)) return { startTime: "00:00", duration: "allday" };
  if (!end || !hhmm.test(end)) return { startTime: start, duration: "1h" };
  let minutes = toMinutes(end) - toMinutes(start);
  if (minutes <= 0) minutes += MINUTES_PER_DAY;
  return { startTime: start, duration: "custom", customDurationMinutes: minutes };
}

/**
 * Visible room events (`space-…`) + subscribed community calendars (`sub-…`)
 * as a flat CalendarEvent list. Single source for both the calendar render
 * (eventsMap) and the slot-picker conflict detection (1080a / Aufgabe 157) —
 * so both stay in sync and the `space-`/`sub-` layer keys reach the picker.
 */
function buildSpaceSubEvents(
  spaceEvents: SpaceEventData[],
  subscriptions: CalendarSubscription[],
  subscribedEvents: Record<string, SubscribedEvent[]>,
  layers: CalendarLayer[],
): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const layerBySpaceId = new Map(layers.map((l) => [l.spaceId, l]));
  for (const se of spaceEvents) {
    const layer = layerBySpaceId.get(se.spaceId);
    if (!layer || !layer.visible) continue;
    out.push({
      id: `space-${se.spaceId}-${se.postId}`,
      title: `[${se.spaceName}] ${se.title}`,
      date: se.date,
      ...houseEventTiming(se.time, null),
      reminder: "none",
      color: mapSpaceColor(layer.colorOverride ?? layer.color),
      address: se.location,
    });
  }
  for (const sub of subscriptions) {
    if (!sub.visible) continue;
    const subEvents = subscribedEvents[sub.spaceId];
    if (!subEvents || subEvents.length === 0) continue;
    for (const ev of subEvents) {
      if (!ev.event_date) continue;
      // Wiederholung, Ende und Beschreibung, wie der Server sie liefert
      // (2944c #10) — vorher stand jeder Haus-Termin einmal, eine Stunde lang.
      const rrule = ev.rrule && parseRRule(ev.rrule) ? ev.rrule : undefined;
      out.push({
        id: `sub-${sub.spaceId}-${ev.post_id}`,
        title: `[${sub.spaceName}] ${ev.title}`,
        date: ev.event_date,
        ...houseEventTiming(ev.event_time, ev.event_end_time),
        reminder: "none",
        color: mapSpaceColor(sub.spaceColor),
        address: ev.event_location || undefined,
        note: ev.description || undefined,
        rrule,
      });
    }
  }
  return out;
}

// ── Konflikt-Management (Welle D / 1080b) ─────────────────────────────────────

const CONFLICT_DISMISSAL_KEY = localKey("aregoland_calendar_conflict_dismissals", {
  stays: "unserved",
  why: "Weggeklickte Termin-Konflikte sind eine Entscheidung des Menschen; auf seinen anderen Geräten tauchen sie wieder auf.",
});

function loadConflictDismissals(): Set<string> {
  try {
    const raw = readLocal(CONFLICT_DISMISSAL_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    return new Set(list);
  } catch { return new Set(); }
}

function saveConflictDismissals(dismissals: Set<string>) {
  writeLocal(CONFLICT_DISMISSAL_KEY, JSON.stringify(Array.from(dismissals)));
}

/** Konflikt-Pärchen-Schlüssel: stabile Sortierung der IDs + Datum. */
function conflictPairKey(aId: string, bId: string, date: string): string {
  return aId < bId ? `${aId}|${bId}|${date}` : `${bId}|${aId}|${date}`;
}

type ConflictKind = 'fixed_vs_flexible' | 'fixed_vs_fixed' | 'flexible_vs_flexible' | 'with_proposal';

interface EventConflict {
  date: string;
  a: CalendarEvent;
  b: CalendarEvent;
  kind: ConflictKind;
  key: string;
}

function eventPriority(ev: CalendarEvent): 'fixed' | 'flexible' | 'proposal' {
  return ev.priority ?? 'flexible';
}

function classifyConflict(a: CalendarEvent, b: CalendarEvent): ConflictKind {
  const pa = eventPriority(a);
  const pb = eventPriority(b);
  if (pa === 'proposal' || pb === 'proposal') return 'with_proposal';
  if (pa === 'fixed' && pb === 'fixed') return 'fixed_vs_fixed';
  if (pa === 'flexible' && pb === 'flexible') return 'flexible_vs_flexible';
  return 'fixed_vs_flexible';
}

// Auf welchem Event können Ablehnen/Alternative überhaupt etwas bewirken?
// True, wenn das Event von jemand anderem organisiert wird (eingeladen)
// oder eigener Termin mit mindestens einem anderen Eingeladenen ist.
function isActionableTarget(ev: CalendarEvent, myDeviceId: string | undefined): boolean {
  if (ev.organizerDeviceId && ev.organizerDeviceId !== myDeviceId) return true;
  if (ev.invitees && ev.invitees.some((i) => i.deviceId !== myDeviceId)) return true;
  return false;
}

// Ziel für Ablehnen/Alternative: den eingeladenen/ablehnbaren Termin bevorzugen,
// nicht den nach Uhrzeit späteren. Sind beide oder keiner aktionierbar, gilt der
// frühere Default (flexiblen bevorzugen, sonst b).
function pickConflictTarget(c: EventConflict, myDeviceId: string | undefined): CalendarEvent {
  const aActionable = isActionableTarget(c.a, myDeviceId);
  const bActionable = isActionableTarget(c.b, myDeviceId);
  if (aActionable && !bActionable) return c.a;
  if (bActionable && !aActionable) return c.b;
  if (c.kind === 'fixed_vs_flexible') return eventPriority(c.a) === 'fixed' ? c.b : c.a;
  return c.b;
}

/** Tage ab heute, über die der Konflikt-Detektor schaut (Audit P6-4). */
const CONFLICT_WINDOW_DAYS = 90;

// ── Component ────────────────────────────────────────────────────────────────

type View = "month" | "days" | "alltag";

interface CalendarScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /**
   * 1155d: Deep-Link aus einer Hauptchat-Diskussions-Pille zur passenden
   * Container-Bubble — reicht App.tsx → CalendarScreen → DayView durch.
   */
  miniChatDeepLink?: { containerId: string; messageId: string } | null;
  onMiniChatDeepLinkConsumed?: () => void;
  /**
   * Tap auf eine Erinnerungs-/Termin-Benachrichtigung. `date` springt auf den
   * Tag, `eventId` öffnet zusätzlich das Termin-Detail — beide optional, je
   * nachdem was sich lokal auflösen ließ. App.tsx setzt das Ziel und schaltet
   * auf den Alltag-Screen.
   */
  notificationDeepLink?: { date?: string; eventId?: string } | null;
  onNotificationDeepLinkConsumed?: () => void;
  /**
   * Kreis → Tap auf eine Aufgaben-/Listen-Zeile einer Gruppen-Karte: den
   * Eintrag im Alltag zum Bearbeiten aufschlagen. `date` springt zusätzlich auf
   * den Fälligkeitstag, damit die Aufgabe auch in ihrer Tages-Blase steht.
   * Termine laufen über `notificationDeepLink` — dort steckt der Weg zum
   * Termin-Detail schon.
   */
  entryDeepLink?: { kind: "task" | "list"; id: string; date?: string } | null;
  onEntryDeepLinkConsumed?: () => void;
  /** 1155d: Mini-Chat-Header „Im Chat öffnen"-Link öffnet 1:1-Chat. */
  onOpenContainerChat?: (peerDeviceId: string) => void;
  /**
   * 1158c: Tap auf eine Reihe in der „Aus Räumen"-Sektion des Alltag-Tabs
   * springt in den Aufgaben-Tab des Raums. Reicht nur durch — App.tsx setzt
   * den `spaceDeepLink` und schaltet auf den Räume-Screen.
   */
  onOpenSpaceTasks?: (spaceId: string) => void;
  /**
   * Kreis → „+ Termin/Aufgabe/Liste": öffnet beim Mount direkt die passende
   * Anlege-Maske mit den Kreis-Mitgliedern vorbelegt (einmalig, danach consumed).
   */
  circleCreatePreset?: { kind: "event" | "task" | "list"; memberIds: string[]; includeSelf?: boolean } | null;
  onCircleCreatePresetConsumed?: () => void;
  /**
   * Diese Maske ist wieder zu — angelegt oder abgebrochen. Nur für den Weg aus
   * dem Kreis: der Alltag war hier bloß die Durchreise, also gehört der Nutzer
   * danach zurück in den Kreis. App.tsx schaltet um.
   */
  onCircleCreateDone?: () => void;
}

export default function CalendarScreen({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  miniChatDeepLink = null,
  onMiniChatDeepLinkConsumed,
  notificationDeepLink = null,
  onNotificationDeepLinkConsumed,
  entryDeepLink = null,
  onEntryDeepLinkConsumed,
  onOpenContainerChat,
  onOpenSpaceTasks,
  circleCreatePreset = null,
  onCircleCreatePresetConsumed,
  onCircleCreateDone,
}: CalendarScreenProps) {
  const { t, i18n } = useTranslation();
  const [events, setEvents] = useState<CalendarEvent[]>(loadEvents);
  // 2944b #7/#8 — Termin-Änderungen rechnen den nächsten Stand aus dem
  // AKTUELLEN (`eventsRef`), speichern ihn, setzen ihn — und erst DANACH laufen
  // Senden, Erinnerungen und Absagen. Nichts davon steht mehr in einem
  // `setEvents`-Updater: den darf React zurückstellen oder zweimal rufen, und
  // dann fehlte eine Absage, die Sende-Art stimmte nicht oder ein Termin bekam
  // eine zweite Kennung. `persistedEventsRef` ist, was schon im Speicher liegt:
  // der Speicher-Effekt unten schreibt nur, was davon abweicht — also beim
  // Öffnen nichts (kein veralteter oder leerer Stand über einen neueren).
  const eventsRef = useRef(events);
  const persistedEventsRef = useRef(events);
  useLayoutEffect(() => { eventsRef.current = events; }, [events]);
  const commitEvents = useCallback((next: CalendarEvent[]) => {
    eventsRef.current = next;
    persistedEventsRef.current = next;
    saveEvents(next);
    setEvents(next);
  }, []);
  /** Den Stand aus dem Speicher übernehmen (Empfangs-Pfade schreiben dorthin). */
  const reloadEvents = useCallback(() => {
    const loaded = loadEvents();
    eventsRef.current = loaded;
    persistedEventsRef.current = loaded;
    setEvents(loaded);
  }, []);
  // 1158d — RoomTasks mit Fälligkeit als virtuelle, read-only CalendarEvents.
  // Quelle ist der Cross-Raum-Aggregator (1158c); die Bridge filtert auf
  // `dueDate && status !== 'done'`. Status-Wechsel auf `done` (eigene oder
  // empfangen) lässt das Event automatisch verschwinden.
  const [roomTaskEvents, setRoomTaskEvents] = useState<CalendarEvent[]>(() =>
    buildRoomTaskCalendarEvents(loadIdentity()?.deviceId ?? ""),
  );
  // 1158f — Eltern-Sicht: virtuelle Events aus RoomTasks der verknüpften Kinder.
  // Read-only, eigenes ID-Präfix (`room-task-child:`), Tap springt zum Raum.
  const [childRoomTaskEvents, setChildRoomTaskEvents] = useState<CalendarEvent[]>(() =>
    buildChildRoomTaskCalendarEvents(loadIdentity()?.deviceId ?? ""),
  );
  // Forgejo #63 — erledigte Aufgaben am Erledigungstag im Kalender. Kein eigener
  // Event-State: die virtuellen Events werden im eventsMap-Memo bereichsgenau
  // gebaut (calendar-done-tasks-bridge); dieser Zähler zieht das Memo bei jeder
  // Aufgaben-Änderung nach.
  const [tasksVersion, setTasksVersion] = useState(0);
  // 1110: Default-Tab beim Klick auf die Alltag-Kachel ist „Alltag" — das ist
  // der Modul-Sinn („was mache ich heute"), Monat/Tage sind Detail-Ansichten.
  const [view, setView] = useState<View>("alltag");
  const switchToDayView = (d: Date) => {
    const cfg: DaysConfig = { ...daysConfig, count: 1 };
    setDaysConfig(cfg);
    saveDaysConfig(cfg);
    setDaysAnchor(d);
    setView("days");
  };
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [daysConfig, setDaysConfig] = useState<DaysConfig>(loadDaysConfig);
  const [daysAnchor, setDaysAnchor] = useState<Date | null>(null); // null = rolling from today
  // 1112 — Alltag-Tag wird hier gehalten, damit der Datums-Switcher in der Tab-Bar leben kann (vorher in DayView lokal).
  const [alltagDay, setAlltagDay] = useState<string>(() => toDateStr(new Date()));
  const [showForm, setShowForm] = useState(false);
  // Forgejo #53 — Plus-Dropdown „Aufgaben"/„Listen" und die jeweiligen Stifte
  // öffnen die Erstellungs-Maske jetzt DIREKT (kein add-only Zwischen-Sheet mehr,
  // analog Termin). Beim Öffnen frisch geladene Listen/Tasks/Kontakte für die
  // Editor-Props.
  const [showNewTask, setShowNewTask] = useState(false);
  // Kreis → „+ Aufgabe": vorbelegte Mitglieder des Aufgaben-Editors (Kontakt-IDs).
  const [taskDefaultMembers, setTaskDefaultMembers] = useState<string[] | undefined>(undefined);
  const [showNewList, setShowNewList] = useState(false);
  // Kreis → „+ Liste": vorbelegte Mitglieder des Listen-Editors (Kontakt-IDs).
  const [listDefaultMembers, setListDefaultMembers] = useState<string[] | undefined>(undefined);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  // Termin duplizieren: `editingEvent` ist eine vorausgefüllte Kopie mit frischer
  // ID, die beim Speichern als NEUER Termin angelegt wird (Form-Labels zeigen
  // „Erstellen" statt „Bearbeiten").
  const [duplicating, setDuplicating] = useState(false);
  const [formDefaultStartTime, setFormDefaultStartTime] = useState<string | undefined>(undefined);
  // Forgejo #56 — Vorbelegtes Datum der Termin-Maske. Wird beim Öffnen auf den
  // aktuell angezeigten Tag gesetzt (Alltag: `alltagDay`, Tage: Anker, Monat:
  // `selectedDate`), damit ein aus einem anderen Tag heraus erstellter Termin
  // gleich auf diesem Tag liegt statt auf heute.
  const [formDefaultDate, setFormDefaultDate] = useState<string | undefined>(undefined);
  // Kreis → „+ Termin": vorbelegte Eingeladene der Termin-Maske (Kontakt-IDs).
  const [formDefaultInvitees, setFormDefaultInvitees] = useState<string[] | undefined>(undefined);
  // Kreis → „+ Termin/Aufgabe/Liste": habe ich mich in der Zuweisung selbst
  // ausgetragen (5.66)? Vorbelegung für den „Ich mache selbst mit"-Schalter.
  const [formDefaultIncludeSelf, setFormDefaultIncludeSelf] = useState<boolean | undefined>(undefined);
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  // 2076 (0.1.68): the Nachklänge on their way, and the one whose card is open.
  const echoes = useWithdrawalEchoes();
  const [withdrawnDetailId, setWithdrawnDetailId] = useState<string | null>(null);
  const withdrawnDetail = withdrawnDetailId
    ? (echoes.find((e): e is ShownEcho<EventEcho> => e.object === "event" && e.id === withdrawnDetailId) ?? null)
    : null;
  // Klick-Datum der Instanz (bei wiederkehrenden Terminen) — bleibt mit detailEvent/editingEvent gepaart.
  const [detailInstanceDate, setDetailInstanceDate] = useState<string | null>(null);
  // Welches Benachrichtigungs-Ziel schon verbraucht ist (siehe Konsum-Effekt).
  const consumedNotificationLinkRef = useRef<object | null>(null);
  const consumedEntryLinkRef = useRef<object | null>(null);
  const [editingInstanceDate, setEditingInstanceDate] = useState<string | null>(null);
  const [calSearchOpen, setCalSearchOpen] = useState(false);
  const [calSearchQuery, setCalSearchQuery] = useState("");
  const [calSearchFiltersOpen, setCalSearchFiltersOpen] = useState(false);
  const [searchDateFrom, setSearchDateFrom] = useState("");
  const [searchDateTo, setSearchDateTo] = useState("");
  const [searchLabels, setSearchLabels] = useState<string[]>([]);
  const [searchInvitees, setSearchInvitees] = useState<string[]>([]);
  const calSearchRef = useRef<HTMLInputElement>(null);
  const searchLabelsList = useMemo<CalendarLabel[]>(() => loadLabels(), [calSearchOpen]);
  // One chip per person — an event may carry any of the person's devices.
  const searchPeople = useMemo(() => contactPersonRows(), [calSearchOpen]);
  const searchContactsList = searchPeople.rows;
  const resetSearchFilters = useCallback(() => {
    setSearchDateFrom("");
    setSearchDateTo("");
    setSearchLabels([]);
    setSearchInvitees([]);
  }, []);
  const hasActiveSearchFilters =
    searchDateFrom !== "" || searchDateTo !== "" || searchLabels.length > 0 || searchInvitees.length > 0;
  const [layers, setLayers] = useState<CalendarLayer[]>(loadLayers);
  // 144b — Versions-Counter, der bei jedem `aregoland:spaces-changed` hochzählt
  // und in den `spaceEvents`-useMemo-Deps steht. Ohne ihn rechnet das useMemo
  // nicht neu, wenn ein neuer Termin-Post in einen Raum kommt, ohne dass sich
  // die Raum-Stammdaten (Name/Farbe/Anzahl) ändern → neue Posts erschienen erst
  // nach Reload.
  const [spacesVersion, setSpacesVersion] = useState(0);
  const [subscriptions, setSubscriptions] = useState<CalendarSubscription[]>(loadSubscriptions);
  const [subscribedEvents, setSubscribedEvents] = useState<Record<string, SubscribedEvent[]>>(loadSubscribedEvents);
  const [invitations, setInvitations] = useState<ReceivedInvitation[]>(loadInvitations);
  const [timeBlocks, setTimeBlocks] = useState<TimeBlock[]>(loadTimeBlocks);
  // Zeitblock-Verwaltung. Aus dem Menü ein eigenes Blatt; aus einem
  // Aufgaben-Dialog heraus ein GESTAPELTES Blatt darüber, damit die halb
  // ausgefüllte Aufgabe stehen bleibt (Support #103).
  const [blockEditor, setBlockEditor] = useState<null | { stacked: boolean }>(null);
  /** Wohin die Id eines frisch angelegten Blocks gemeldet wird. */
  const blockCreatedRef = useRef<((blockId: string) => void) | null>(null);
  /** Zuletzt aus dem Aufgaben-Dialog heraus angelegter Block. */
  const lastCreatedBlockRef = useRef<string | null>(null);
  const [birthdays, setBirthdays] = useState<CalendarBirthday[]>(loadBirthdays);
  // Wie bei den Terminen (2944b #7): nächster Stand aus dem aktuellen, dann
  // speichern + setzen, dann die Nebenwirkungen — nie im Updater.
  const birthdaysRef = useRef(birthdays);
  useLayoutEffect(() => { birthdaysRef.current = birthdays; }, [birthdays]);
  const commitBirthdays = useCallback((next: CalendarBirthday[]) => {
    birthdaysRef.current = next;
    saveBirthdays(next);
    setBirthdays(next);
  }, []);
  const [birthdayManager, setBirthdayManager] = useState<null | { defaultOpenId: string | null }>(null);
  // 1080a — Persönliche Terminanfragen (Slot-Requests)
  const [slotRequests, setSlotRequests] = useState<ReceivedSlotRequest[]>(loadSlotRequests);
  const [slotOutbox, setSlotOutbox] = useState<OutboxSlotRequest[]>(loadSlotOutbox);
  const [showSlotRequestForm, setShowSlotRequestForm] = useState(false);
  const [slotFormPreset, setSlotFormPreset] = useState<StoredContact | null>(null);
  // Aktiver SlotPicker. Generischer Deskriptor (172e), damit derselbe Picker
  // sowohl für empfangene Anfragen (Inbox) als auch für die Reaktion auf einen
  // Gegenvorschlag bei eigenen gesendeten Anfragen (Outbox / Ping-Pong) dient.
  // `source` entscheidet, welcher Store nach dem Versenden aktualisiert wird;
  // `initialCounterMode` öffnet das Modal direkt im Gegenvorschlag-Editor.
  const [activeSlotPicker, setActiveSlotPicker] = useState<{
    requestId: string;
    peerDeviceId: string;
    peerName: string;
    candidates: SlotCandidate[];
    note?: string;
    allowCounter: boolean;
    initialCounterMode: boolean;
    source: "inbox" | "outbox";
  } | null>(null);
  const [showSlotRequestManager, setShowSlotRequestManager] = useState(false);
  // Kochbuch-Manager (5.61) — geöffnet aus dem Plus-Dropdown.
  const [showCookbook, setShowCookbook] = useState(false);
  // Einkaufslisten-Manager (5.62) — geöffnet aus dem Plus-Dropdown.
  const [showShopping, setShowShopping] = useState(false);
  // Gesamt-Listen (842) — Vollbild-Überblick aus dem Drei-Punkte-Menü über
  // ALLE Termine / Aufgaben / Listen (5.65).
  const [overview, setOverview] = useState<"events" | "tasks" | "lists" | null>(null);
  // Deep-Link aus einer Gesamt-Liste in die DayView-Bearbeiten-Maske (842).
  const [pendingOpenTaskId, setPendingOpenTaskId] = useState<string | null>(null);
  const [pendingOpenListId, setPendingOpenListId] = useState<string | null>(null);
  const isChild = useMemo(() => isChildAccount(), []);
  // 3023: Nur ein Kind UNTER 12 schlägt seine Termine dem Verwalter vor (1190).
  // Ab 12 legt es sie selbst an wie jeder andere, und nichts davon geht an
  // einen Verwalter (Aras 3022 Q27) — bis dahin lief JEDER Termin eines Kindes,
  // auch mit 15, als Vorschlag samt Titel und Notiz zu ihm.
  const proposesToGuardian = useMemo(() => isChild && !isChildSelfDetermined(), [isChild]);
  const [proposalOutbox, setProposalOutbox] = useState<ProposalOutboxEntry[]>(loadProposalOutbox);
  const [proposalInbox, setProposalInbox] = useState<ProposalInboxEntry[]>(loadProposalInbox);
  const [showProposalForm, setShowProposalForm] = useState(false);
  const [proposalFormDefaults, setProposalFormDefaults] = useState<{ date?: string; startTime?: string }>({});
  const [showProposalInbox, setShowProposalInbox] = useState(false);
  const [visibleSpaceIds, setVisibleSpaceIdsState] = useState<string[] | null>(() => loadCalendarSpaceFilter());
  // 1110: Tage-Tab Settings-Dropdown (Tagesanzahl + Wochentag-Auswahl) — wird
  // beim zweiten Klick auf den bereits aktiven Tage-Tab geöffnet.
  const [showDaysTabMenu, setShowDaysTabMenu] = useState(false);
  const [showYearPicker, setShowYearPicker] = useState(false);
  const yearPickerRef = useRef<HTMLDivElement>(null);
  // 309c — virtualized year grid: only render rows within the visible scroll window
  // instead of all 9999 year buttons. `yearPickerScroll` tracks scrollTop.
  const [yearPickerScroll, setYearPickerScroll] = useState(0);
  const MONTHS = t('calendar.months', { returnObjects: true }) as string[];
  const WEEKDAYS_SHORT = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  const WEEKDAYS_FULL = t('calendar.weekdaysFull', { returnObjects: true }) as string[];

  // Stand der Tage-Ansicht als kurzer Text fuer die zugeklappte Titelzeile
  // („5 Tage · Mo, Di, Mi · 08:00–20:00"). Farbe allein traegt nie die
  // Bedeutung (0.3) — zugeklappt muss lesbar sein, was eingestellt ist.
  const daysConfigSummary = useMemo(() => {
    const parts = [t('calendar.daysCountSummary', { count: daysConfig.count })];
    if (daysConfig.count > 1) {
      // Kurz gesagt (2840 C): „täglich“, „Mo–Fr“ — der Titel daneben behält Vorrang.
      parts.push(compactWeekdays(daysConfig.selectedDays, WEEKDAYS_SHORT, t('calendar.daysEveryDay')));
    }
    if (daysConfig.startHour !== 0 || daysConfig.endHour !== 24) {
      parts.push(
        `${String(daysConfig.startHour).padStart(2, '0')}:00\u2013${String(daysConfig.endHour).padStart(2, '0')}:00`,
      );
    }
    return parts.join(' \u00b7 ');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daysConfig, t]);

  // Persist — nur, was noch nicht im Speicher liegt (siehe `persistedEventsRef`).
  useEffect(() => {
    if (events === persistedEventsRef.current) return;
    persistedEventsRef.current = events;
    saveEvents(events);
  }, [events]);

  // Auto-scroll year picker to selected year. With the virtualized grid the
  // selected button may not be rendered yet, so we compute scrollTop directly
  // from its row index instead of relying on scrollIntoView.
  useEffect(() => {
    if (showYearPicker && yearPickerRef.current) {
      const el = yearPickerRef.current;
      const top = yearPickerScrollTop(selectedDate.getFullYear(), el.clientHeight);
      el.scrollTop = top;
      setYearPickerScroll(top);
    }
  }, [showYearPicker, selectedDate]);

  // Sync layers with current spaces (reactive: re-runs on save in other screens)
  // 1190 — Kind-Konten filtern Raum-Events/Layer durch die Verwalter-Whitelist (`visibleSpaceIds`).
  // `null` = keine Whitelist gesetzt = alle Räume sichtbar; `[]` = nichts.
  // Der Filter wirkt nur auf die ANZEIGE (`spaceEvents`, `shownLayers`). Der
  // Abgleich unten schreibt die Ebenen gegen ALLE Häuser des Kindes — sonst
  // löschte schon das Ansehen die Einträge der ausgeblendeten Häuser samt
  // Sichtbarkeits- und Farbwahl.
  const spaceEvents = useMemo(
    () => filterBySpaceFilter(loadSpaceEvents(), visibleSpaceIds),
    [events, visibleSpaceIds, spacesVersion],
  );
  const shownLayers = useMemo(() => filterBySpaceFilter(layers, visibleSpaceIds), [layers, visibleSpaceIds]);
  // 2944c #20: dieselbe Verwalter-Auswahl gilt für abonnierte Haus-Kalender —
  // vorher zeigte ein Abo, was die Auswahl ausblendete. Ein vom Verwalter
  // ausdrücklich freigegebenes Abo (`guardianApproved`) ist selbst eine Auswahl.
  const shownSubscriptions = useMemo(
    () => (visibleSpaceIds === null
      ? subscriptions
      : subscriptions.filter((s) => s.guardianApproved || visibleSpaceIds.includes(s.spaceId))),
    [subscriptions, visibleSpaceIds],
  );
  useEffect(() => {
    const sync = () => {
      const meta = loadSpacesMeta();
      setLayers((prev) => {
        const existing = new Map(prev.map((l) => [l.spaceId, l]));
        const next: CalendarLayer[] = meta.map((s) => {
          const cur = existing.get(s.id);
          return cur
            // Existing layer: preserve user's visibility + colorOverride; refresh name/color (default) in case of rename.
            // 144b — `updatedAt` mitnehmen: ohne den LWW-Anker (calendar-sync.ts, internalSaveLayer)
            // zählt der Layer als ältest und ein stale Remote-Update könnte die lokale Sichtbar/Farb-Wahl überschreiben.
            ? { spaceId: s.id, spaceName: s.name, color: s.color, colorOverride: cur.colorOverride, visible: cur.visible, updatedAt: cur.updatedAt }
            // New space: default to NOT visible — user opts in.
            : { spaceId: s.id, spaceName: s.name, color: s.color, visible: false };
        });
        // Cheap structural compare to avoid pointless re-renders.
        if (next.length === prev.length && next.every((n, i) =>
          n.spaceId === prev[i].spaceId &&
          n.spaceName === prev[i].spaceName &&
          n.color === prev[i].color &&
          n.colorOverride === prev[i].colorOverride &&
          n.visible === prev[i].visible
        )) return prev;
        saveLayers(next);
        return next;
      });
    };
    sync();
    // 144b — bei jedem spaces-Event zusätzlich den Versions-Counter hochzählen,
    // damit `spaceEvents` neu rechnet (neue Raum-Termin-Posts live anzeigen),
    // auch wenn die Raum-Stammdaten gleich bleiben und `sync` via setLayers
    // `prev` zurückgibt.
    // 1774: der Filter hängt auch an den Mitglieder-Listen (ein Verwalter tritt
    // einem Haus bei oder aus) — darum hier mit neu lesen.
    const onSpacesChanged = () => { sync(); setSpacesVersion((v) => v + 1); setVisibleSpaceIdsState(loadCalendarSpaceFilter()); };
    const unsubscribe = subscribeSpacesChanged(onSpacesChanged);
    return unsubscribe;
  }, []);

  // 1174: Layer-Picker-Panel (Stack-Icon im Header) ist mit dieser Aufgabe in
  // `CalendarSettingsTab` umgezogen (Sektion „Räume-Termine im Alltag"). Die
  // Toggle-/Color-Override-Logik lebt jetzt in `calendar-sync.ts`
  // (`toggleLayerVisibility`, `setLayerColorOverride`). Hier wird der lokale
  // `layers`-State über das `aregoland-calendar-layers-changed`-Event
  // synchronisiert (siehe useEffect weiter unten).

  // Aufgabe 1082: abonnierte Community-Kalender (Layer ohne Mitgliedschaft).
  useEffect(() => {
    const refresh = () => {
      setSubscriptions(loadSubscriptions());
      setSubscribedEvents(loadSubscribedEvents());
    };
    refresh();
    const unsubscribe = subscribeSubscriptionsChanged(refresh);
    // Beim Mount alle Abos auffrischen — falls Server-Updates verpasst wurden.
    loadSubscriptions().forEach(s => { fetchSubscriptionFeed(s).catch(() => {}); });
    return unsubscribe;
  }, []);

  // 1174: lokalen Layer-State auf externe Änderungen reagieren lassen — das
  // Setting-UI (CalendarSettingsTab) schreibt direkt nach localStorage und
  // feuert `aregoland-calendar-layers-changed`. Ohne diesen Listener würden
  // Settings-Änderungen erst beim nächsten Modul-Wechsel sichtbar.
  useEffect(() => {
    const refresh = () => setLayers(loadLayers());
    window.addEventListener('aregoland-calendar-layers-changed', refresh);
    return () => window.removeEventListener('aregoland-calendar-layers-changed', refresh);
  }, []);

  // 3192: Zeitblöcke, die ein anderes Gerät angelegt, geändert oder gelöscht
  // hat (calendar-sync.ts), sofort übernehmen. Sonst schriebe der nächste
  // Speicher-Zug im Zeitblock-Editor die beim Öffnen geladene Liste zurück:
  // fremde neue Blöcke verschwänden, gelöschte stünden wieder auf.
  useEffect(() => {
    const refresh = () => setTimeBlocks(loadTimeBlocks());
    window.addEventListener('aregoland-calendar-time-blocks-changed', refresh);
    return () => window.removeEventListener('aregoland-calendar-time-blocks-changed', refresh);
  }, []);

  // 1190 — Proposal-Outbox/Inbox auf storage-events reagieren lassen.
  useEffect(() => {
    const refreshOutbox = () => setProposalOutbox(loadProposalOutbox());
    const refreshInbox = () => setProposalInbox(loadProposalInbox());
    window.addEventListener('aregoland-calendar-proposals-outbox-changed', refreshOutbox);
    window.addEventListener('aregoland-calendar-proposals-inbox-changed', refreshInbox);
    return () => {
      window.removeEventListener('aregoland-calendar-proposals-outbox-changed', refreshOutbox);
      window.removeEventListener('aregoland-calendar-proposals-inbox-changed', refreshInbox);
    };
  }, []);

  // 1190 — visibleSpaceIds-Whitelist auf Kind-Seite reagiert auf Verwalter-Updates.
  useEffect(() => {
    const refresh = () => setVisibleSpaceIdsState(loadCalendarSpaceFilter());
    window.addEventListener('aregoland-child-settings-changed', refresh);
    return () => window.removeEventListener('aregoland-child-settings-changed', refresh);
  }, []);

  // Schedule reminders via Service Worker on load (events + birthdays + time blocks)
  useEffect(() => {
    // 586at: Kein ungefragter Permission-Dialog für Kind-Konten beim App-Start.
    // Kind-Push-Default ist AUS (DSA Art. 28); für Kinder kommt die Erlaubnis erst
    // kontextbezogen über den Schalter in den Benachrichtigungs-Einstellungen
    // (NotificationsTab), nicht ungefragt hier beim Laden. Erwachsene unverändert.
    if (!isChild && typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
    events.forEach(scheduleSWReminder);
    birthdays.forEach((bd) => { scheduleBirthdayReminder(bd).catch(() => {}); });
    timeBlocks.forEach((tb) => { scheduleBlockReminder(tb).catch(() => {}); });
    // 160b — Task-Nudges beim App-Start nachziehen, damit der 7-Tage-Horizont
    // (NUDGE_HORIZON_DAYS) nachwächst und snooze-abgelaufene Tasks wieder
    // eingeplant werden. Ohne dies verstummt eine offene, nicht mehr angefasste
    // Task nach 7 Tagen (scheduleTaskNudge lief nur per Task-Mutation).
    rescheduleAllTaskNudges(loadTasks()).catch(() => {});
    checkReminders();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Reaktive Sync wenn App.tsx die Stores aus P2P-Empfang aktualisiert hat
  useEffect(() => {
    const refreshInvitations = () => setInvitations(loadInvitations());
    // 2944b #24: die Empfangs-Pfade (RSVP, Kind-Wunsch-Antwort, Geräte-Sync)
    // schreiben den Speicher; der Bildschirm übernimmt ihn hier ganz.
    const refreshEvents = () => reloadEvents();
    // Geräte-Sync (calendar-sync.ts) feuert beim Eintreffen eines Geburtstags
    // vom Zweitgerät `aregoland-calendar-birthdays-changed` — offene Ansicht
    // nachziehen, analog zu refreshEvents.
    const refreshBirthdays = () => setBirthdays(loadBirthdays());
    const refreshSlots = () => {
      setSlotRequests(loadSlotRequests());
      setSlotOutbox(loadSlotOutbox());
    };
    // 1158d — RoomTask-Bridge: virtuelle Events aus mir zugewiesenen
    // RoomTasks mit Fälligkeit. Quelle ist `loadMyAssignedRoomTasks` (1158c).
    const refreshRoomTasks = () => {
      const myId = loadIdentity()?.deviceId ?? "";
      setRoomTaskEvents(buildRoomTaskCalendarEvents(myId));
      setChildRoomTaskEvents(buildChildRoomTaskCalendarEvents(myId));
    };
    // Forgejo #63 — erledigte Aufgaben im Kalender: Aufgaben-Änderung zieht das
    // eventsMap-Memo nach (die Done-Task-Bridge liest localStorage direkt).
    const bumpTasks = () => setTasksVersion((v) => v + 1);
    window.addEventListener('aregoland-calendar-invitations-changed', refreshInvitations);
    window.addEventListener('aregoland-calendar-events-changed', refreshEvents);
    window.addEventListener('aregoland-calendar-birthdays-changed', refreshBirthdays);
    window.addEventListener('aregoland:room-tasks-changed', refreshRoomTasks);
    window.addEventListener('aregoland:spaces-changed', refreshRoomTasks);
    window.addEventListener('aregoland-linked-children-updated', refreshRoomTasks);
    window.addEventListener('storage', refreshRoomTasks);
    window.addEventListener('aregoland-tasks-changed', bumpTasks);
    // Auch auf Listen hören: die Neu-Anlegen-Maske liest ihre Listen beim
    // Rendern frisch aus dem Speicher (`loadTaskLists()`), und ohne einen
    // Anlass zum Neuzeichnen bliebe eine gerade angelegte Liste unsichtbar —
    // sichtbar geworden am Anlege-Knopf im Aufgaben-Editor (Support #103).
    window.addEventListener('aregoland-task-lists-changed', bumpTasks);
    window.addEventListener('storage', bumpTasks);
    const unsubscribeSlots = subscribeSlotRequestsChanged(refreshSlots);

    // 1080a — Slot-Request-Form aus ContactDetailModal öffnen
    const openSlotForm = (e: Event) => {
      const detail = (e as CustomEvent<{ contact: { deviceId?: string; displayName: string; id: string; type?: string } }>).detail;
      if (!detail?.contact?.deviceId) return;
      const c = loadContacts().find((x) => x.deviceId === detail.contact.deviceId);
      setSlotFormPreset(c ?? null);
      setShowSlotRequestForm(true);
    };
    window.addEventListener('aregoland-open-slot-request', openSlotForm);

    // 1080a — Antwort empfangen → Outbox-Refresh
    const onSlotResponse = () => refreshSlots();
    window.addEventListener('aregoland-receive-slot-response', onSlotResponse);

    return () => {
      window.removeEventListener('aregoland-calendar-invitations-changed', refreshInvitations);
      window.removeEventListener('aregoland-calendar-events-changed', refreshEvents);
      window.removeEventListener('aregoland-calendar-birthdays-changed', refreshBirthdays);
      window.removeEventListener('aregoland:room-tasks-changed', refreshRoomTasks);
      window.removeEventListener('aregoland:spaces-changed', refreshRoomTasks);
      window.removeEventListener('aregoland-linked-children-updated', refreshRoomTasks);
      window.removeEventListener('storage', refreshRoomTasks);
      window.removeEventListener('aregoland-tasks-changed', bumpTasks);
      window.removeEventListener('aregoland-task-lists-changed', bumpTasks);
      window.removeEventListener('storage', bumpTasks);
      window.removeEventListener('aregoland-open-slot-request', openSlotForm);
      window.removeEventListener('aregoland-receive-slot-response', onSlotResponse);
      unsubscribeSlots();
    };
  }, []);

  // Compute a visible range for recurrence expansion based on current view
  const expansionRange = useMemo(() => {
    const d = new Date(selectedDate);
    if (view === "month") {
      const start = new Date(d.getFullYear(), d.getMonth(), 1);
      start.setDate(start.getDate() - 7);
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
      end.setDate(end.getDate() + 7);
      return { start: toDateStr(start), end: toDateStr(end) };
    } else if (view === "days") {
      // Pad generously: rolling days may span weeks when weekdays are skipped
      const anchor = daysAnchor ?? new Date();
      const start = new Date(anchor);
      start.setDate(start.getDate() - 30);
      const end = new Date(anchor);
      end.setDate(end.getDate() + 60);
      return { start: toDateStr(start), end: toDateStr(end) };
    } else {
      return { start: toDateStr(d), end: toDateStr(d) };
    }
  }, [selectedDate, view, daysAnchor, daysConfig]);

  // 1834 (0.1.68): eine abgesagte Einladung bleibt stehen, solange ihre Antwort
  // noch unterwegs oder nicht zugestellt ist — sonst hätte die Antwort-Zeile
  // keinen Ort. Als sortierte Kennungen, damit die Karte unten nur dann neu
  // rechnet, wenn sich an dieser Menge wirklich etwas ändert.
  const declinedIds = invitations.filter((i) => i.myStatus === "declined").map((i) => i.eventId).sort().join(",");
  const declinedOnTheirWay = useSendingRead(
    `declined|${declinedIds}`,
    (now) => readDeclinedAnswersOnTheirWay(declinedIds ? declinedIds.split(",") : [], now),
    { eventIds: [] as string[], nextChangeAt: null as number | null },
  );
  const keepDeclinedKey = declinedOnTheirWay.eventIds.join(",");

  const eventsMap = useMemo(() => {
    const keepDeclined = new Set(keepDeclinedKey ? keepDeclinedKey.split(",") : []);
    const m = new Map<string, DisplayEvent[]>();
    // Wiederholung UND Spanne in einem Durchgang (5.4.4): ein mehrtägiger
    // Termin liefert je Tag ein Stück, ein Fenster über Mitternacht auch am
    // Folgetag. Jedes Stück ist eine Anzeige-Kopie mit eigener Uhrzeit/Dauer —
    // die `id` bleibt die des echten Termins, Antippen trifft die ganze Spanne.
    for (const ev of events) {
      const segs = expandEventSegments(ev, expansionRange.start, expansionRange.end);
      if (segs.length === 0) {
        // Nichts im sichtbaren Bereich. Einmal-Termine liegen trotzdem an ihrem
        // Tag in der Karte — so war es immer, und Abfragen jenseits des
        // Bereichs (z.B. im Alltag-Tab) verlassen sich darauf.
        if (!ev.rrule) {
          const list = m.get(ev.date) ?? [];
          list.push(ev);
          m.set(ev.date, list);
        }
        continue;
      }
      for (const seg of segs) {
        const list = m.get(seg.date) ?? [];
        list.push(segmentToDisplayEvent(ev, seg));
        m.set(seg.date, list);
      }
    }
    // Merge visible space events (space-…) + subscribed community calendars
    // (sub-…, Aufgabe 1082) — shared with the slot-picker via buildSpaceSubEvents.
    // Wie die eigenen Termine aufgefächert: Haus-Termine tragen Wiederholung
    // und Ende (2944c #10).
    for (const calEv of buildSpaceSubEvents(spaceEvents, shownSubscriptions, subscribedEvents, shownLayers)) {
      const segs = expandEventSegments(calEv, expansionRange.start, expansionRange.end);
      if (segs.length === 0 && !calEv.rrule) {
        const list = m.get(calEv.date) ?? [];
        list.push(calEv);
        m.set(calEv.date, list);
      }
      for (const seg of segs) {
        const list = m.get(seg.date) ?? [];
        list.push(segmentToDisplayEvent(calEv, seg));
        m.set(seg.date, list);
      }
    }
    // Merge received invitations (not declined). Sie tragen Serie und Spanne
    // (2944c #9) und werden darum wie die Haus-Termine aufgefächert (3190).
    for (const invEv of invitationsToEvents(invitations, (id) => keepDeclined.has(id))) {
      const segs = expandEventSegments(invEv, expansionRange.start, expansionRange.end);
      if (segs.length === 0 && !invEv.rrule) {
        const list = m.get(invEv.date) ?? [];
        list.push(invEv);
        m.set(invEv.date, list);
      }
      for (const seg of segs) {
        const list = m.get(seg.date) ?? [];
        list.push(segmentToDisplayEvent(invEv, seg));
        m.set(seg.date, list);
      }
    }
    // 1158d — Räume-Aufgaben mit Fälligkeit als virtuelle Allday-Events.
    // Render-Variante erkennt die Bridge-Events am `room-task:`-ID-Präfix.
    for (const rtEv of roomTaskEvents) {
      const list = m.get(rtEv.date) ?? [];
      list.push(rtEv);
      m.set(rtEv.date, list);
    }
    // 1158f — Kind-RoomTasks mit Fälligkeit im Eltern-Kalender.
    // Eigenes ID-Präfix `room-task-child:` für Render-Differenzierung.
    for (const rtEv of childRoomTaskEvents) {
      const list = m.get(rtEv.date) ?? [];
      list.push(rtEv);
      m.set(rtEv.date, list);
    }
    // Forgejo #63 — erledigte Aufgaben als virtuelle Allday-Events am
    // Erledigungstag. Bewusst als LETZTE gemerged, damit sie in der Tageszelle
    // hinter den echten Terminen stehen (klar getrennt, nicht vermischt).
    // Render-Variante erkennt sie am `done-task:`-ID-Präfix (Haken +
    // Durchstreichung); Konflikt-Erkennung ignoriert Allday ohnehin.
    for (const dtEv of buildDoneTaskCalendarEvents(expansionRange.start, expansionRange.end)) {
      const list = m.get(dtEv.date) ?? [];
      list.push(dtEv);
      m.set(dtEv.date, list);
    }
    // 2076 (0.1.68): cancelled appointments whose cancellation is not over
    // there yet — the Nachklang, at their day and time.
    for (const wEv of withdrawnCalendarEntries(echoes)) {
      const list = m.get(wEv.date) ?? [];
      list.push(wEv);
      m.set(wEv.date, list);
    }
    return m;
    // tasksVersion zieht das Memo bei Aufgaben-Änderungen nach (Bridge liest localStorage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, expansionRange, shownLayers, spaceEvents, invitations, shownSubscriptions, subscribedEvents, roomTaskEvents, childRoomTaskEvents, tasksVersion, keepDeclinedKey, echoes]);

  // 1080a / Aufgabe 157 — Termine für die Slot-Picker-Konflikterkennung, auf die
  // Kandidaten-Tage der aktiven Anfrage aufgefächert: wiederkehrende eigene Events
  // expandiert (sonst trägt eine Serie nur ihr Start-Datum und ein Konflikt an
  // einem späteren Wochentag bleibt unentdeckt) + sichtbare Raum-/Abo-Events
  // (`space-`/`sub-`, sonst kommt der Layer-/Prioritäts-Pfad nie zum Tragen).
  const slotPickerEvents = useMemo<CalendarEvent[]>(() => {
    if (!activeSlotPicker) return [];
    const candidateDates = new Set(activeSlotPicker.candidates.map((c) => c.date));
    if (candidateDates.size === 0) return [];
    const sorted = [...candidateDates].sort();
    const rangeStart = sorted[0];
    const rangeEnd = sorted[sorted.length - 1];
    const out: CalendarEvent[] = [];
    // Eigene Events — wiederkehrende UND mehrtägige (5.4.4) auf die
    // Kandidaten-Tage auffächern. Ohne die Spanne bliebe ein Vorschlag mitten
    // in einer dreitägigen Schulung unbeanstandet, weil dort nur der erste Tag
    // als belegt gälte.
    for (const ev of events) {
      for (const disp of expandEventDisplay(ev, rangeStart, rangeEnd)) {
        if (candidateDates.has(disp.date)) out.push(disp);
      }
    }
    // Sichtbare Raum-/Abo-Events — auf die Kandidaten-Tage beschränkt.
    for (const calEv of buildSpaceSubEvents(spaceEvents, shownSubscriptions, subscribedEvents, shownLayers)) {
      for (const disp of expandEventDisplay(calEv, rangeStart, rangeEnd)) {
        if (candidateDates.has(disp.date)) out.push(disp);
      }
    }
    return out;
  }, [activeSlotPicker, events, spaceEvents, shownSubscriptions, subscribedEvents, shownLayers]);

  // 172e/172g — Anfragen, die meine Aktion brauchen, auf beiden Seiten:
  // Inbox: offene (`pending`) plus offene Gegenvorschläge der Gegenseite.
  // Outbox: eingehende Gegenvorschläge (`countered` & counterFromMe===false) —
  // der Empfänger hat gekontert, der Steller ist am Zug (Ping-Pong, 172g).
  const slotActionCount = useMemo(
    () =>
      slotRequests.filter(
        (r) => r.status === 'pending' || (r.status === 'countered' && r.counterFromMe === false),
      ).length +
      slotOutbox.filter(
        (o) => o.status === 'countered' && o.counterFromMe === false,
      ).length,
    [slotRequests, slotOutbox],
  );

  // ── Konflikt-Management (Welle D / 1080b) ──────────────────────────────────
  // Erkennt überlappende eigene/persönliche Termine pro Tag. Allday, Spaces-
  // und Subscription-Events bleiben außen vor — die teilen sich keine echte
  // Zeitachse mit dem Nutzer-Kalender.
  const [conflictDismissals, setConflictDismissals] = useState<Set<string>>(loadConflictDismissals);
  const [showConflictModal, setShowConflictModal] = useState(false);
  const [altProposals, setAltProposals] = useState<ReceivedEventAlternativeProposal[]>(loadAlternativeProposals);

  useEffect(() => {
    const refresh = () => setAltProposals(loadAlternativeProposals());
    return subscribeAltProposalsChanged(refresh);
  }, []);
  // Audit P6-2: offene Gegenvorschläge öffnen die Pille auch ohne eigenen
  // Konflikt — das Modal ist ihr einziger Ort.
  const openAltProposals = useMemo(() => altProposals.filter((p) => !p.resolved), [altProposals]);

  // Audit P6-4: Konflikte über EIN festes Fenster ab heute, in jeder Ansicht
  // dasselbe — nicht über den Bereich der Ansicht (der in Alltag am
  // `selectedDate` hing, nicht am gezeigten Tag) und ohne die Einmal-Termine,
  // die eventsMap jenseits des Bereichs an ihrem Tag führt (vergangene
  // Überschneidungen standen sonst für immer in der Pille). Eigene Termine und
  // nicht abgesagte Einladungen; Haus, Abos und Aufgaben belegen meine Zeit nicht.
  const conflictFrom = toDateStr(new Date());
  const conflictDays = useMemo(() => {
    const to = shiftDate(conflictFrom, CONFLICT_WINDOW_DAYS - 1);
    const m = new Map<string, DisplayEvent[]>();
    for (const ev of [...events, ...invitationsToEvents(invitations)]) {
      for (const seg of expandEventSegments(ev, conflictFrom, to)) {
        const list = m.get(seg.date) ?? [];
        list.push(segmentToDisplayEvent(ev, seg));
        m.set(seg.date, list);
      }
    }
    return m;
  }, [events, invitations, conflictFrom]);

  const conflicts = useMemo<EventConflict[]>(() => {
    const all: EventConflict[] = [];
    for (const [date, dayEvs] of conflictDays.entries()) {
      if (dayEvs.length < 2) continue;
      const personal = dayEvs.filter((e) =>
        e.duration !== 'allday' &&
        !e.withdrawal &&
        !e.id.startsWith('space-') &&
        !e.id.startsWith('sub-') &&
        // Selbst-Teilnahme (5.66): ein Termin, den ich nur für andere gestellt
        // habe, belegt meine Zeit nicht — er kann mit nichts kollidieren.
        e.organizerAttending !== false
      );
      personal.sort((a, b) => a.startTime.localeCompare(b.startTime));
      for (let i = 0; i < personal.length; i++) {
        const a = personal[i];
        const aStart = toMinutes(a.startTime);
        const aEnd = aStart + durationMinutes(a.duration, a.customDurationMinutes);
        for (let j = i + 1; j < personal.length; j++) {
          const b = personal[j];
          const bStart = toMinutes(b.startTime);
          if (bStart >= aEnd) break;
          const bEnd = bStart + durationMinutes(b.duration, b.customDurationMinutes);
          if (bEnd <= aStart) continue;
          const key = conflictPairKey(a.id, b.id, date);
          if (conflictDismissals.has(key)) continue;
          all.push({ date, a, b, kind: classifyConflict(a, b), key });
        }
      }
    }
    return all;
  }, [conflictDays, conflictDismissals]);

  const conflictEventIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of conflicts) { ids.add(c.a.id); ids.add(c.b.id); }
    return ids;
  }, [conflicts]);

  const dismissConflict = useCallback((c: EventConflict) => {
    setConflictDismissals((prev) => {
      const next = new Set(prev);
      next.add(c.key);
      saveConflictDismissals(next);
      return next;
    });
  }, []);

  // Build a map of date-string -> birthdays for the visible range
  const birthdaysMap = useMemo(() => {
    const m = new Map<string, CalendarBirthday[]>();
    if (birthdays.length === 0) return m;
    // Determine year range from expansion range
    const startYear = parseInt(expansionRange.start.slice(0, 4), 10);
    const endYear = parseInt(expansionRange.end.slice(0, 4), 10);
    for (const bd of birthdays) {
      for (let y = startYear; y <= endYear; y++) {
        // Before the birth year there is no birthday to show.
        if (bd.year && y < bd.year) continue;
        // bd.date ist MM-DD; der 29.02. steht in Nicht-Schaltjahren am 28.02.
        const ds = birthdayDateInYear(bd.date, y);
        if (ds && ds >= expansionRange.start && ds <= expansionRange.end) {
          const list = m.get(ds) ?? [];
          list.push(bd);
          m.set(ds, list);
        }
      }
    }
    return m;
  }, [birthdays, expansionRange]);

  const searchResults = useMemo(() => {
    const q = calSearchQuery.toLowerCase().trim();
    if (!q && !hasActiveSearchFilters) return [];
    const labelNamesById = new Map(searchLabelsList.map((l) => [l.id, l.name.toLowerCase()]));
    const selectedLabelNames = new Set(
      searchLabels.map((id) => labelNamesById.get(id)).filter((n): n is string => !!n)
    );
    // Der Zeitraum fragt nach dem VORKOMMEN (2944b #23): eine vorher begonnene
    // Serie oder Spanne passt, wenn sie im Zeitraum stattfindet. Der Treffer
    // zeigt den ersten Tag im Zeitraum. Ohne Ende reicht der Blick fünf Jahre.
    const hitDate = (ev: CalendarEvent): string | null => {
      if (!searchDateFrom && !searchDateTo) return ev.date;
      const lo = searchDateFrom || ev.date;
      const hi = searchDateTo || shiftDate(lo, 5 * 366);
      if (hi < lo) return null;
      if (!ev.rrule && !hasSpan(ev)) return ev.date >= lo && ev.date <= hi ? ev.date : null;
      return expandEventSegments(ev, lo, hi)[0]?.date ?? null;
    };
    const out: { ev: CalendarEvent; date: string }[] = [];
    for (const ev of events) {
      if (q) {
        const matches =
          ev.title.toLowerCase().includes(q) || (ev.note ?? "").toLowerCase().includes(q)
          || (ev.address ?? "").toLowerCase().includes(q);
        if (!matches) continue;
      }
      if (selectedLabelNames.size > 0) {
        const evLabel = (ev.label ?? "").toLowerCase();
        if (!selectedLabelNames.has(evLabel)) continue;
      }
      if (searchInvitees.length > 0) {
        const invitees = ev.invitees ?? [];
        if (!searchInvitees.some((id) => invitees.some((i) => searchPeople.samePerson(id, i.deviceId)))) continue;
      }
      const date = hitDate(ev);
      if (date) out.push({ ev, date });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [events, calSearchQuery, searchDateFrom, searchDateTo, searchLabels, searchInvitees, searchPeople, searchLabelsList, hasActiveSearchFilters]);

  const todayStr = toDateStr(new Date());

  // Bei Klick auf einen Termin: Master-Event aus events laden + Klick-Datum (Instanz) merken.
  // displayEv kommt aus eventsMap mit date = Instanz-Datum, id = Master-ID.
  const openDetail = useCallback((displayEv: CalendarEvent) => {
    // 1158d — Bridge-Events haben kein editierbares Master-Event. Tap springt
    // in den Aufgaben-Tab des Raums (Spec: „oder springt in den Raum").
    const parsed = parseRoomTaskEventId(displayEv.id);
    if (parsed) {
      onOpenSpaceTasks?.(parsed.spaceId);
      return;
    }
    // 1158f — Kind-Bridge-Events: gleicher Sprungpfad, der Raum hat den Eltern
    // bereits als Mitglied (sonst wäre das Event nicht im Aggregator).
    const parsedChild = parseRoomTaskChildEventId(displayEv.id);
    if (parsedChild) {
      onOpenSpaceTasks?.(parsedChild.spaceId);
      return;
    }
    // Forgejo #63 — Erledigt-Bridge-Events haben kein Master-Event. Tap springt
    // in den Alltag-Tab des Erledigungstags; dort steht die Aufgabe abgehakt in
    // ihrer Bubble (inkl. Wieder-Öffnen/Editor).
    const parsedDone = parseDoneTaskEventId(displayEv.id);
    if (parsedDone) {
      setAlltagDay(parsedDone.date);
      setView('alltag');
      return;
    }
    // 2076 — a cancelled appointment on its way opens its Nachklang card.
    const withdrawnId = parseWithdrawnEventId(displayEv.id);
    if (withdrawnId) {
      setWithdrawnDetailId(withdrawnId);
      return;
    }
    const master = events.find((e) => e.id === displayEv.id) ?? displayEv;
    setDetailEvent(master);
    setDetailInstanceDate(displayEv.date);
  }, [events, onOpenSpaceTasks]);

  // Tap auf eine Erinnerungs-/Termin-Benachrichtigung (Ziel rein lokal
  // aufgelöst, siehe notification-target.ts). Führt so weit, wie das Ziel
  // trägt: Tag → Alltag-Ansicht, Termin → zusätzlich das Detail. Findet sich
  // der Termin nicht mehr (inzwischen gelöscht), bleibt der Tages-Sprung
  // stehen — nie ein Sackgassen-Sprung ins Nichts.
  useEffect(() => {
    if (!notificationDeepLink) return;
    // Jedes Ziel genau einmal verbrauchen — der Effekt hängt an `events`, und die
    // laden bei jedem Storage-/P2P-Refresh neu. Ohne die Sperre risse eine
    // Kalender-Aktualisierung den Nutzer erneut auf den Tag zurück und klappte
    // das Detail wieder auf, während er längst woanders liest.
    if (consumedNotificationLinkRef.current === notificationDeepLink) return;
    consumedNotificationLinkRef.current = notificationDeepLink;
    const { date, eventId } = notificationDeepLink;
    // Eigene Termine zuerst; findet sich dort nichts, kann es eine empfangene
    // Einladung sein (`invite-…`, aus dem Kreis angetippt). Die liegt nicht in
    // `events`, sondern nur in `invitations`.
    const master = eventId
      ? (events.find((e) => e.id === eventId)
        ?? invitationsToEvents(invitations).find((e) => e.id === eventId))
      : undefined;
    // Ohne Datum im Ziel den Tag des Termins nehmen (Einmal-Termin mit genau
    // einer Erinnerung trägt nur die blanke Termin-Kennung).
    const day = date ?? master?.date;
    if (day) {
      setAlltagDay(day);
      setSelectedDate(parseDate(day));
      setView("alltag");
    }
    if (master) {
      setDetailEvent(master);
      setDetailInstanceDate(day ?? master.date);
    }
    onNotificationDeepLinkConsumed?.();
  }, [notificationDeepLink, events, invitations, onNotificationDeepLinkConsumed]);

  // Kreis → Aufgaben-/Listen-Zeile einer Gruppen-Karte. Gleiches Versprechen wie
  // beim Termin oben: die Zeile schlägt IHREN Eintrag auf, nicht bloß den
  // Kalender. Einmal verbrauchen, sonst risse ein Refresh den Editor erneut auf.
  useEffect(() => {
    if (!entryDeepLink) return;
    if (consumedEntryLinkRef.current === entryDeepLink) return;
    consumedEntryLinkRef.current = entryDeepLink;
    if (entryDeepLink.date) {
      setAlltagDay(entryDeepLink.date);
      setSelectedDate(parseDate(entryDeepLink.date));
    }
    setView("alltag");
    if (entryDeepLink.kind === "task") setPendingOpenTaskId(entryDeepLink.id);
    else setPendingOpenListId(entryDeepLink.id);
    onEntryDeepLinkConsumed?.();
  }, [entryDeepLink, onEntryDeepLinkConsumed]);

  // Öffnet die Termin-Erstellungs-Maske DIREKT (Forgejo #53). Der frühere
  // Zwischenschritt — Plus-/Stift-Einstieg öffnete den add-only
  // EventManagerSheet, in dem man nochmal „+ Termin hinzufügen" tippen musste —
  // ist damit weg. Kind bleibt beim Vorschlag-Form (wie der Frei-Slot-Klick).
  const openNewEventForm = (presetInviteeIds?: string[], presetIncludeSelf?: boolean) => {
    // Forgejo #56 — der aktuell angezeigte Tag wird vorbelegt, nicht heute.
    const displayDay =
      view === "alltag" ? alltagDay
      : view === "days" ? toDateStr(daysAnchor ?? new Date())
      : toDateStr(selectedDate);
    if (proposesToGuardian) {
      setProposalFormDefaults({ date: displayDay });
      setShowProposalForm(true);
      return;
    }
    setEditingEvent(null);
    setDuplicating(false);
    setEditingInstanceDate(null);
    setFormDefaultStartTime(undefined);
    setFormDefaultDate(displayDay);
    setFormDefaultInvitees(presetInviteeIds?.length ? presetInviteeIds : undefined);
    setFormDefaultIncludeSelf(presetIncludeSelf);
    setShowForm(true);
  };

  // Der Alltag ist auf dem Kreis-Weg nur die Durchreise: er hält die Maske, die
  // im Kreis angestoßen wurde. Hier steht, welche das war und ob sie schon
  // aufgegangen ist — der Wächter darunter meldet ihr Zufallen.
  const circleReturn = useRef<{ kind: "event" | "task" | "list"; opened: boolean } | null>(null);

  // Kreis → „+ Termin/Aufgabe/Liste": beim Mount mit Preset direkt die passende
  // Anlege-Maske öffnen, Kreis-Mitglieder vorbelegt. Kind-Konten laufen beim
  // Termin über den Vorschlags-Zweig von openNewEventForm (ohne Vorbelegung).
  useEffect(() => {
    // Auch ohne gewählte Mitglieder öffnen: „nur ich" ist eine gültige Zuweisung
    // (5.66) — dann entsteht schlicht eine ungeteilte Sache.
    if (circleCreatePreset) {
      const self = circleCreatePreset.includeSelf;
      if (circleCreatePreset.kind === "event") openNewEventForm(circleCreatePreset.memberIds, self);
      else if (circleCreatePreset.kind === "task") openNewTaskForm(circleCreatePreset.memberIds, self);
      else if (circleCreatePreset.kind === "list") openNewListForm(circleCreatePreset.memberIds, self);
      circleReturn.current = { kind: circleCreatePreset.kind, opened: false };
      onCircleCreatePresetConsumed?.();
    }
    // Bewusst nur beim Mount — das Preset wird beim Navigieren gesetzt.
  }, []);

  // Fällt die Maske zu — angelegt oder abgebrochen —, geht es zurück in den
  // Kreis; App.tsx schaltet um. `opened` sorgt dafür, dass wir erst ab dem
  // wirklichen Aufgehen zählen: beim Aufbau steht das Öffnen noch als
  // Zustands-Änderung an, die Maske ist in diesem Durchgang also noch zu und
  // wäre sonst sofort als „fertig" gelesen.
  useEffect(() => {
    const pending = circleReturn.current;
    if (!pending) return;
    // Ein Kind bekommt beim Termin die Vorschlags-Maske statt der Anlege-Maske
    // — für die Rückkehr zählt beides gleich.
    const stillOpen =
      pending.kind === "event" ? (showForm || showProposalForm)
      : pending.kind === "task" ? showNewTask
      : showNewList;
    if (stillOpen) { pending.opened = true; return; }
    if (!pending.opened) return;
    circleReturn.current = null;
    onCircleCreateDone?.();
  }, [showForm, showProposalForm, showNewTask, showNewList, onCircleCreateDone]);

  // ── Forgejo #53: Aufgabe/Liste direkt anlegen ─────────────────────────────
  // Öffnen die Erstellungs-Maske DIREKT — der frühere Umweg über den add-only
  // Manager-Sheet („+ Aufgabe/Liste hinzufügen" nochmal tippen) ist weg, analog
  // zu Termin. Aufgaben/Listen haben keinen Kind-Vorschlag-Dialog (nur Termine),
  // daher keine Kind-Sonderbehandlung.
  const openNewTaskForm = (presetMemberIds?: string[], presetIncludeSelf?: boolean) => {
    setTaskDefaultMembers(presetMemberIds?.length ? presetMemberIds : undefined);
    setFormDefaultIncludeSelf(presetIncludeSelf);
    setShowNewTask(true);
  };
  const openNewListForm = (presetMemberIds?: string[], presetIncludeSelf?: boolean) => {
    setListDefaultMembers(presetMemberIds?.length ? presetMemberIds : undefined);
    setFormDefaultIncludeSelf(presetIncludeSelf);
    setShowNewList(true);
  };

  // Erstellt eine neue Aufgabe aus dem Editor-Patch inkl. Mitglieder-Vererbung
  // aus der Liste und Invite-Broadcast an frische Mitglieder (gleicher
  // Mitglieder-/Invite-Pfad wie DayViews Update-Handler, 1108d).
  const handleCreateTask = (patch: TaskEditorPatch) => {
    const identity = loadIdentity();
    const myDeviceId = identity?.deviceId ?? "";
    // Der eigene Name reist mit (Einladung, Mitglieder-Liste): eigener Name,
    // sonst AL-ID, nie der rohe Blob-Wert und nie „Unbekannt" (0.1.60).
    const myName = ownShareableName();
    if (!myDeviceId) return;
    const contacts = loadContacts();
    const lists = loadTaskLists();
    const memberIds = patch.invitedMemberIds ?? [];
    const list = patch.listId ? lists.find((l) => l.id === patch.listId) : undefined;
    const inheritedIds = list?.invitedMembers
      ?.filter((m) => m.deviceId !== myDeviceId)
      .map((m) => m.deviceId) ?? [];
    const allMemberIds = Array.from(new Set([...memberIds, ...inheritedIds]));
    const stamp = new Date().toISOString();
    // Selbst-Teilnahme (5.66): Default an; `includeSelf === false` → der Ersteller
    // stellt die Aufgabe nur (bleibt Urheber `invitedBy`), ist aber kein Erlediger.
    // Ohne eigene Angabe (der Schalter erscheint nur bei selbst gewählten
    // Mitgliedern) entscheidet die Liste: wer sich aus einer geteilten Liste
    // ausgetragen hat, steht auch in ihren Einträgen nicht als Erlediger.
    const listOptedOutOfSelf = !!list?.invitedMembers?.length
      && !list.invitedMembers.some((m) => m.deviceId === myDeviceId);
    const includeSelf = patch.includeSelf ?? !listOptedOutOfSelf;
    const otherMembers = allMemberIds
      .filter((id) => id !== myDeviceId)
      .map((id) => {
        const c = contacts.find((ct) => ct.deviceId === id);
        return {
          deviceId: id,
          name: pickerName(id, c?.displayName),
          status: "open" as TaskStatus,
          updatedAt: stamp,
        };
      });
    const invitedMembers: TaskInvitedMember[] | undefined =
      allMemberIds.length > 0
        ? [
            ...(includeSelf
              ? [{ deviceId: myDeviceId, name: myName, status: "open" as TaskStatus, updatedAt: stamp }]
              : []),
            ...otherMembers,
          ]
        : undefined;
    const created = addTask({
      title: patch.title,
      dueDate: patch.dueDate,
      listId: patch.listId,
      description: patch.description,
      color: patch.color,
      reminder: patch.reminder,
      recurrence: patch.recurrence,
      invitedMembers,
      invitedBy: invitedMembers ? myDeviceId : undefined,
      dependsOn: patch.dependsOn === null ? undefined : patch.dependsOn,
      allowMultiTap: patch.recurrence ? patch.allowMultiTap : undefined,
      timeBlockId: patch.timeBlockId,
      priority: patch.priority,
      priorityEscalation: patch.recurrence ? patch.priorityEscalation : undefined,
      // Freigabe-Schalter (5.60): nur geteilt. Wiederkehrend ist erlaubt — dann
      // pro Vorkommen gemeldet/bestätigt (11.24), wie in DayView/Editor.
      requiresApproval:
        invitedMembers ? patch.requiresApproval : undefined,
    });
    if (invitedMembers && allMemberIds.length > 0) {
      const recipients = allMemberIds.filter((id) => id !== myDeviceId);
      if (recipients.length > 0) {
        const msg: TaskInviteMessage = {
          _t: "task_invite",
          taskId: created.id,
          senderDeviceId: myDeviceId,
          senderName: myName,
          task: created,
          members: created.invitedMembers ?? [],
        };
        window.dispatchEvent(
          new CustomEvent("aregoland-send-task-invite", {
            detail: { msg, recipientDeviceIds: recipients },
          }),
        );
      }
    }
  };

  // Schnell-Anlage aus dem Blocker-Picker (805): legt den Draft-Eintrag als
  // Listen-Item (mit Mitglieder-Vererbung geteilter Listen, gleicher Invite-
  // Pfad wie handleCreateTask) bzw. als freistehende Aufgabe an — der Editor
  // verknüpft ihn dann als Blocker der gerade angelegten Aufgabe.
  const handleCreateBlockerTask = (draft: { title: string; listId?: string }) => {
    const identity = loadIdentity();
    const myDeviceId = identity?.deviceId ?? "";
    // Der eigene Name reist mit (Einladung, Mitglieder-Liste): eigener Name,
    // sonst AL-ID, nie der rohe Blob-Wert und nie „Unbekannt" (0.1.60).
    const myName = ownShareableName();
    // Gleicher Guard wie handleCreateTask: ohne Identity entsteht auch die
    // Hauptaufgabe nie — sonst blieben verwaiste Draft-Einträge zurück.
    if (!myDeviceId) return undefined;
    const lists = loadTaskLists();
    const list = draft.listId ? lists.find((l) => l.id === draft.listId) : undefined;
    const inheritedIds = list?.invitedMembers
      ?.filter((m) => m.deviceId !== myDeviceId)
      .map((m) => m.deviceId) ?? [];
    const stamp = new Date().toISOString();
    const contacts = loadContacts();
    // Selbst-Teilnahme (5.66): der Eintrag erbt die Liste — wer sich aus ihr
    // ausgetragen hat, steht auch hier nicht als Erlediger.
    const includeSelf = !list?.invitedMembers?.length
      || list.invitedMembers.some((m) => m.deviceId === myDeviceId);
    const invitedMembers: TaskInvitedMember[] | undefined =
      myDeviceId && inheritedIds.length > 0
        ? [
            ...(includeSelf
              ? [{ deviceId: myDeviceId, name: myName, status: "open" as TaskStatus, updatedAt: stamp }]
              : []),
            ...inheritedIds.map((id) => {
              const c = contacts.find((ct) => ct.deviceId === id);
              return {
                deviceId: id,
                name: pickerName(id, c?.displayName),
                status: "open" as TaskStatus,
                updatedAt: stamp,
              };
            }),
          ]
        : undefined;
    const created = addTask({
      title: draft.title,
      listId: draft.listId,
      invitedMembers,
      invitedBy: invitedMembers ? myDeviceId : undefined,
    });
    if (invitedMembers && inheritedIds.length > 0) {
      const msg: TaskInviteMessage = {
        _t: "task_invite",
        taskId: created.id,
        senderDeviceId: myDeviceId,
        senderName: myName,
        task: created,
        members: created.invitedMembers ?? [],
      };
      window.dispatchEvent(
        new CustomEvent("aregoland-send-task-invite", {
          detail: { msg, recipientDeviceIds: inheritedIds },
        }),
      );
    }
    return created;
  };

  // Erstellt eine neue Liste + optionale Mitglieder-Einladung (gleicher
  // Invite-Pfad wie DayViews Listen-Update-Handler, 1108d).
  const handleCreateList = (patch: TaskListEditorPatch): TaskList | undefined => {
    const identity = loadIdentity();
    const myDeviceId = identity?.deviceId ?? "";
    // Der eigene Name reist mit (Einladung, Mitglieder-Liste): eigener Name,
    // sonst AL-ID, nie der rohe Blob-Wert und nie „Unbekannt" (0.1.60).
    const myName = ownShareableName();
    if (!myDeviceId) return undefined;
    const contacts = loadContacts();
    const list = addTaskList({ title: patch.title });
    const memberIds = patch.invitedMemberIds ?? [];
    if (memberIds.length > 0) {
      // Selbst-Teilnahme (5.66): `includeSelf === false` → ich stelle die Liste
      // nur für die Gewählten und stehe selbst nicht als Mitglied drin. Urheber
      // (`invitedBy`) bleibe ich, die Liste und ihr Stand bleiben mir sichtbar.
      const members: TaskListInvitedMember[] = [
        ...(patch.includeSelf === false
          ? []
          : [{ deviceId: myDeviceId, name: myName, role: "editor" as const }]),
        ...memberIds
          .filter((id) => id !== myDeviceId)
          .map((id) => {
            const c = contacts.find((ct) => ct.deviceId === id);
            return {
              deviceId: id,
              name: pickerName(id, c?.displayName),
              role: "editor" as const,
            };
          }),
      ];
      const updated = setListMembers(list.id, members);
      const recipients = memberIds.filter((id) => id !== myDeviceId);
      if (recipients.length > 0) {
        const msg: TaskListInviteMessage = {
          _t: "task_list_invite",
          listId: list.id,
          senderDeviceId: myDeviceId,
          senderName: myName,
          list: updated ?? { ...list, invitedMembers: members, invitedBy: myDeviceId },
        };
        window.dispatchEvent(
          new CustomEvent("aregoland-send-task-list-invite", {
            detail: { msg, recipientDeviceIds: recipients },
          }),
        );
      }
    }
    // Zurückgegeben, damit der Aufgaben-Editor die frisch angelegte Liste
    // gleich auswählen kann (Support #103).
    return list;
  };

  const addOrUpdateEvent = useCallback((ev: CalendarEvent, opts?: { scope?: RecurrenceScope; instanceDate?: string; originalMasterId?: string }) => {
    const myDeviceId = loadIdentity()?.deviceId;
    const scope: RecurrenceScope = opts?.scope ?? 'all';
    setDuplicating(false);

    // Helper: dispatch invite events to new invitees.
    // WER den Termin bekommt, steht in `inviteTargets` (1389) — hier und im
    // Haupt-Pfad unten dieselbe Frage, darum dieselbe Stelle. „Privat"
    // (`shielded`) hält die Zustellung nicht mehr zurück; die Whitelist
    // entscheidet je Empfänger Voll-Invite vs blocked-only (App.tsx routet).
    // 142b: an ALLE Eingeladenen senden (nicht nur neue), damit Datum/Uhrzeit-
    // Änderungen bereits Eingeladene erreichen.
    const notifyInvitees = (forEvent: CalendarEvent) => dispatchInviteUpdate(forEvent, myDeviceId);

    // Erinnerungen eines geänderten Termins neu planen (der alte Satz geht weg).
    const replan = (forEvent: CalendarEvent) => {
      cancelReminder(forEvent.id).then(() => scheduleSWReminder(forEvent)).catch(() => {});
    };
    // 142b/817h: Wer aus einem Termin herausfällt, bekommt die Absage samt
    // Behalten/Löschen-Banner (origin 'removed').
    const cancelForRemoved = (forEvent: CalendarEvent, before: CalendarEvent | undefined) => {
      if (!myDeviceId || !before) return;
      const removedIds = uninvitedPersons(
        (before.invitees ?? []).map((i) => i.deviceId),
        (forEvent.invitees ?? []).map((i) => i.deviceId),
        myDeviceId,
      );
      if (removedIds.length === 0) return;
      window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
        detail: {
          eventId: forEvent.id,
          inviteeDeviceIds: removedIds,
          origin: 'removed',
          senderDeviceId: forEvent.organizerDeviceId ?? myDeviceId,
          deletedAt: new Date().toISOString(),
        },
      }));
    };

    if (scope !== 'all' && opts?.instanceDate && opts?.originalMasterId) {
      // 'one' / 'future' arbeiten am ursprünglichen Master. Nächster Stand aus
      // dem aktuellen, speichern, setzen — die Nebenwirkungen danach (2944b #7).
      const prev = eventsRef.current;
      const idx = prev.findIndex((e) => e.id === opts.originalMasterId);
      setShowForm(false);
      setEditingEvent(null);
      setEditingInstanceDate(null);
      if (idx < 0) {
        // Die Serie wurde inzwischen gelöscht (anderes Gerät, Audit P6-7) —
        // das Getippte geht nicht stumm verloren: es wird ein einzelner Termin
        // mit eigener ID (die alte trägt den Grabstein der Serie), und ein
        // Hinweis sagt es.
        const standalone: CalendarEvent = stampUpdatedAt({
          ...ev,
          id: generateId(),
          rrule: undefined,
          exdates: undefined,
          skipDays: undefined,
          organizerDeviceId: ev.organizerDeviceId ?? myDeviceId,
        });
        commitEvents([...prev, standalone]);
        scheduleSWReminder(standalone);
        broadcastEventUpsert(standalone, 'add');
        notifyInvitees(standalone);
        showAppToast({ text: i18n.t('calendar.seriesGoneSavedSingle'), type: 'warning' });
        return;
      }
      const master = prev[idx];
      // Das VORKOMMEN, nicht der angetippte Tag einer mehrtägigen Instanz
      // (2944b #22) — Ausfall-Tag und Schnitt hängen an seinem Anfang.
      const instanceDate = occurrenceStartOf(master, opts.instanceDate);
      const organizerDeviceId = ev.organizerDeviceId ?? master.organizerDeviceId ?? myDeviceId;
      const next = [...prev];
      // Was danach gesendet/geplant wird: geänderte und neue Termine.
      const changed: { event: CalendarEvent; before?: CalendarEvent }[] = [];

      if (scope === 'one') {
        // Datum, Bis-Datum und Uhrzeit kommen aus der Maske bzw. dem Zug
        // (2944b #1) — nicht mehr stur das angetippte Vorkommen.
        const exdates = Array.from(new Set([...(master.exdates ?? []), instanceDate])).sort();
        const reducedMaster: CalendarEvent = { ...master, exdates };
        if (seriesHasOccurrences(reducedMaster)) {
          // (1) Master: das Vorkommen fällt aus. (2) Neuer Einzeltermin mit den
          // geänderten Werten — eigene ID, ohne rrule/exdates.
          next[idx] = stampUpdatedAt(reducedMaster);
          const standalone: CalendarEvent = stampUpdatedAt({
            ...ev,
            id: generateId(),
            rrule: undefined,
            exdates: undefined,
            // Die ausgefallenen Tage DIESES Vorkommens wandern mit (3196).
            skipDays: occurrenceSkipDays(master, instanceDate, ev.date),
            organizerDeviceId,
            // 3195f: der Eingeladene kennt die Serie — keine zweite Abfrage.
            splitFrom: master.id,
          });
          next.push(standalone);
          changed.push({ event: next[idx], before: master }, { event: standalone });
        } else {
          // Das war das letzte sichtbare Vorkommen — dann wird die Serie selbst
          // zu diesem Termin (gleiche ID), statt als leere Hülle weiterzureisen.
          next[idx] = stampUpdatedAt({
            ...ev, id: master.id, rrule: undefined, exdates: undefined,
            skipDays: occurrenceSkipDays(master, instanceDate, ev.date), organizerDeviceId,
          });
          changed.push({ event: next[idx], before: master });
        }
      } else if (scope === 'future') {
        // Schnitt mit allem, was dazugehört (2944b #5): Ausfall-Tage nach dem
        // Schnitt wandern mit, COUNT zählt weiter statt neu, und ab dem ersten
        // Vorkommen gibt es keinen leeren Kopf — die Serie ändert sich dann
        // einfach selbst.
        const { head, tail } = splitSeriesAt(master, instanceDate, { ...ev, organizerDeviceId }, generateId());
        if (head) {
          next[idx] = stampUpdatedAt(head);
          const newMaster = stampUpdatedAt({ ...tail, splitFrom: master.id });
          next.push(newMaster);
          changed.push({ event: next[idx], before: master }, { event: newMaster });
        } else {
          next[idx] = stampUpdatedAt(tail);
          changed.push({ event: next[idx], before: master });
        }
      }
      commitEvents(next);
      for (const { event, before } of changed) {
        if (before) replan(event); else scheduleSWReminder(event);
        // 1079: Multi-Device-Sync.
        broadcastEventUpsert(event, before ? 'update' : 'add');
        // 2944b #6: die Eingeladenen erfahren auch die Änderung am Master
        // (Ausfall-Tag, Ende der Serie) — nicht nur den neuen Termin.
        notifyInvitees(event);
        if (before && before.id === event.id) cancelForRemoved(event, before);
      }
      return;
    }

    // scope === 'all' (Default für non-recurring & "Alle Termine der Serie")
    // 1079: updatedAt-Stempel als Last-Write-Wins-Anker für Multi-Device-Sync.
    let eventWithOrganizer: CalendarEvent = stampUpdatedAt(
      ev.organizerDeviceId ? ev : { ...ev, organizerDeviceId: myDeviceId }
    );

    const prev = eventsRef.current;
    const exists = prev.findIndex((e) => e.id === ev.id);
    const before = exists >= 0 ? prev[exists] : undefined;
    // Ausgefallene Tage kommen vom gespeicherten Stand und rücken mit dem
    // Anfang (Audit P7-12) — vorher blieben sie am alten Datum stehen, und
    // nach dem Verschieben fiel ein anderer Tag aus.
    if (before) eventWithOrganizer = withMovedSkipDays(before, eventWithOrganizer);
    commitEvents(exists >= 0
      ? prev.map((e, i) => (i === exists ? eventWithOrganizer : e))
      : [...prev, eventWithOrganizer]);
    scheduleSWReminder(eventWithOrganizer);
    broadcastEventUpsert(eventWithOrganizer, before ? 'update' : 'add');
    // 142b: An ALLE aktuellen Eingeladenen senden — neu Eingeladene werden
    // eingeladen, bereits Eingeladene bekommen Datum/Uhrzeit-Änderungen (der
    // Empfänger upsertet seine Einladung per eventId, RSVP-Status bleibt erhalten).
    notifyInvitees(eventWithOrganizer);
    // Beim Bearbeiten entfernte Eingeladene erhalten eine Absage.
    cancelForRemoved(eventWithOrganizer, before);

    setShowForm(false);
    setEditingEvent(null);
    setEditingInstanceDate(null);
  }, [commitEvents, i18n]);

  // 1190 — Kind sendet Termin-Vorschlag an alle Verwalter. Ein Outbox-Eintrag pro
  // Empfänger; App.tsx routet via `aregoland-send-calendar-proposal` weiter.
  const submitProposal = useCallback((draft: {
    title: string;
    date: string;
    startTime: string;
    duration: CalendarEvent["duration"];
    customDurationMinutes?: number;
    note?: string;
  }) => {
    const me = loadIdentity();
    if (!me) return;
    const guardians = getVerwalter();
    // 2944c #20: ohne verknüpften Verwalter geht kein Vorschlag hinaus — das
    // sagen, statt das Formular still offen stehen zu lassen.
    if (guardians.length === 0) {
      showAppToast({ text: i18n.t('calendar.proposal.noGuardian'), type: 'warning' });
      return;
    }
    // 154i — alle Vorschläge eines Absendens teilen sich eine groupId, damit
    // die Kind-Seite mehrfache Annahmen (zwei Verwalter) auf einen Termin
    // bündeln kann.
    const proposalGroupId = generateId();
    for (const guardianId of guardians) {
      const proposal: CalendarProposal = {
        proposalId: generateId(),
        proposalGroupId,
        childDeviceId: me.deviceId,
        childName: ownShareableName(),
        parentDeviceId: guardianId,
        title: draft.title,
        date: draft.date,
        startTime: draft.startTime,
        duration: draft.duration,
        customDurationMinutes: draft.customDurationMinutes,
        note: draft.note,
        createdAt: new Date().toISOString(),
      };
      addProposalOutboxEntry(proposal);
      window.dispatchEvent(new CustomEvent('aregoland-send-calendar-proposal', {
        detail: { proposal },
      }));
    }
    setShowProposalForm(false);
    setProposalFormDefaults({});
  }, []);

  // 1190 — Verwalter beantwortet Kind-Vorschlag.
  // Bei Annahme: legt einen normalen `CalendarEvent` lokal an (mit Kind als
  // `invitees[0].status='accepted'`) und schickt `proposal_response` zurück.
  // Bei Ablehnung: nur Response mit optionaler Notiz.
  const respondToProposal = useCallback((entry: ProposalInboxEntry, approved: boolean, declineNote?: string) => {
    const me = loadIdentity();
    if (!me) return;
    let approvedEventId: string | undefined;
    if (approved) {
      const newEvent = stampUpdatedAt<CalendarEvent>({
        id: generateId(),
        title: entry.title,
        date: entry.date,
        startTime: entry.startTime,
        duration: entry.duration,
        customDurationMinutes: entry.customDurationMinutes,
        reminder: "none",
        reminders: [],
        color: "pink",
        note: entry.note,
        organizerDeviceId: me.deviceId,
        invitees: [{
          deviceId: entry.childDeviceId,
          displayName: entry.childName ?? NO_NAME,
          status: 'accepted',
        }],
      });
      commitEvents([...eventsRef.current, newEvent]);
      scheduleSWReminder(newEvent);
      broadcastEventUpsert(newEvent, 'add');
      approvedEventId = newEvent.id;
    }
    window.dispatchEvent(new CustomEvent('aregoland-send-calendar-proposal-response', {
      detail: {
        proposalId: entry.proposalId,
        childDeviceId: entry.childDeviceId,
        approved,
        declineNote: approved ? undefined : declineNote,
        // 2944c #6: das Kind legt DIESEN Termin ab (als meine Einladung),
        // statt eine zweite, unverbundene Kopie anzulegen.
        ...(approvedEventId ? { eventId: approvedEventId } : {}),
      },
    }));
    removeProposalInboxEntry(entry.proposalId);
  }, []);

  // 1190 — Kind empfängt Antwort des Verwalters. DIE ARBEIT STEHT SEIT 1975 IM
  // SPEICHER (`applyReceivedProposalResponse`), nicht mehr hier: stand das Kind
  // gerade woanders in der App, hörte auf das Fenster-Ereignis niemand zu, und
  // die Antwort war weg — der Absender hatte seinen Eintrag da schon geräumt
  // (**P16**). Dieser Bildschirm zieht jetzt wie bei jedem anderen Empfang über
  // `aregoland-calendar-events-changed` und
  // `aregoland-calendar-proposals-outbox-changed` nach (oben verdrahtet).

  /**
   * Einen einzelnen Tag einer Spanne (5.4.4) ausfallen lassen oder ihn wieder
   * aufnehmen. Die Spanne bleibt dabei bestehen — sie wird NICHT in zwei
   * Termine zerschnitten. Der Tag geht in `skipDays`, NICHT in `exdates`
   * (Audit P7-2): `exdates` nimmt ein ganzes Vorkommen heraus, und der erste
   * Tag einer Serien-Spanne war dort das Vorkommen selbst — samt allen
   * übrigen Tagen, für alle Eingeladenen. Zurücknehmen räumt beide Töpfe:
   * vor 3196 lagen ausgefallene Tage in `exdates`.
   */
  const setDayExcluded = useCallback((id: string, date: string, excluded: boolean) => {
    const prev = eventsRef.current;
    const idx = prev.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const master = prev[idx];
    const skipDays = excluded
      ? Array.from(new Set([...(master.skipDays ?? []), date])).sort()
      : (master.skipDays ?? []).filter((d) => d !== date);
    const exdates = excluded ? (master.exdates ?? []) : (master.exdates ?? []).filter((d) => d !== date);
    const updated = stampUpdatedAt({
      ...master,
      exdates: exdates.length > 0 ? exdates : undefined,
      skipDays: skipDays.length > 0 ? skipDays : undefined,
    });
    commitEvents(prev.map((e, i) => (i === idx ? updated : e)));
    // Erinnerungen neu planen: der ausgefallene Tag darf nicht mehr wecken,
    // ein wieder aufgenommener wieder.
    cancelReminder(id).then(() => scheduleSWReminder(updated)).catch(() => {});
    broadcastEventUpsert(updated, 'update');
    dispatchInviteUpdate(updated, loadIdentity()?.deviceId);
  }, [commitEvents]);

  const deleteEvent = useCallback((id: string, opts?: { scope?: RecurrenceScope; instanceDate?: string }) => {
    const scope: RecurrenceScope = opts?.scope ?? 'all';
    const myDeviceId = loadIdentity()?.deviceId;
    const prev = eventsRef.current;
    const target = prev.find((e) => e.id === id);
    setDetailEvent(null);
    setDetailInstanceDate(null);
    if (!target) return;
    if (scope !== 'all' && opts?.instanceDate && target.rrule) {
      // Das Vorkommen, nicht der angetippte Tag einer mehrtägigen Instanz (2944b #22).
      const instanceDate = occurrenceStartOf(target, opts.instanceDate);
      let remaining: CalendarEvent | null;
      if (scope === 'one') {
        const reduced = { ...target, exdates: Array.from(new Set([...(target.exdates ?? []), instanceDate])).sort() };
        remaining = seriesHasOccurrences(reduced) ? reduced : null;
      } else {
        // Ab dem ersten Vorkommen bleibt nichts — dann geht die ganze Serie
        // (2944b #5), statt als unsichtbare Hülle weiterzureisen.
        remaining = truncateSeriesBefore(target, instanceDate);
      }
      if (remaining) {
        const updated = stampUpdatedAt(remaining);
        commitEvents(prev.map((e) => (e.id === id ? updated : e)));
        cancelReminder(id).then(() => scheduleSWReminder(updated)).catch(() => {});
        // 1079: partielles Löschen ist tatsächlich ein Master-Update.
        broadcastEventUpsert(updated, 'update');
        // 2944b #6: die Eingeladenen bekommen den geänderten Stand der Serie.
        dispatchInviteUpdate(updated, myDeviceId);
        return;
      }
      // Nichts Sichtbares mehr übrig — die ganze Serie wird gelöscht (unten).
    }
    const deleted = target;
    const organizerId = target.organizerDeviceId;
    const removedInviteeIds = (target.invitees ?? [])
      .map((i) => i.deviceId)
      .filter((iid) => iid !== myDeviceId);
    commitEvents(prev.filter((e) => e.id !== id));
    cancelReminder(id);
    broadcastEventRemove(id);
    // 142b/817h: Eingeladene über die Löschung informieren. Statt still zu löschen
    // bekommt der Empfänger den Behalten/Löschen-Banner (origin 'deleted').
    if (myDeviceId && removedInviteeIds.length > 0) {
      const cancel = {
        eventId: id,
        origin: 'deleted' as const,
        senderDeviceId: organizerId ?? myDeviceId,
        deletedAt: new Date().toISOString(),
      };
      // 2076 (0.1.68): the cancelled appointment stays at its day and time,
      // struck through, until the cancellation is over there — the snapshot
      // is what it stands on. The day is the one it was opened at.
      if (deleted) {
        noteWithdrawalEcho({
          object: 'event',
          id,
          title: deleted.title,
          at: Date.now(),
          date: opts?.instanceDate ?? deleted.date,
          startTime: deleted.startTime,
          duration: deleted.duration,
          customDurationMinutes: deleted.customDurationMinutes,
          cancel,
        });
      }
      window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
        detail: { ...cancel, inviteeDeviceIds: removedInviteeIds },
      }));
    }
  }, [commitEvents]);

  // Geburtstage: nächster Stand aus dem aktuellen, speichern + setzen, dann
  // Erinnerung und Sync (2944b #7) — nie im Updater.
  const saveBirthdayEntry = useCallback((bd: CalendarBirthday) => {
    const stamped = stampUpdatedAt(bd);
    const prev = birthdaysRef.current;
    const exists = prev.findIndex((b) => b.id === stamped.id);
    const wasUpdate = exists >= 0;
    commitBirthdays(wasUpdate
      ? [...prev.slice(0, exists), stamped, ...prev.slice(exists + 1)]
      : [...prev, stamped]);
    // Re-schedule SW reminders for this birthday's next occurrence.
    cancelBirthdayReminder(stamped.id).then(() => scheduleBirthdayReminder(stamped)).catch(() => {});
    broadcastBirthdayUpsert(stamped, wasUpdate ? 'update' : 'add');
  }, [commitBirthdays]);

  const saveBirthdayBatch = useCallback((bds: CalendarBirthday[]) => {
    const prev = birthdaysRef.current;
    const existingIds = new Set(prev.map(b => b.id));
    // Also skip duplicates by contactId
    const existingContactIds = new Set(prev.filter(b => b.contactId).map(b => b.contactId));
    const added = bds
      .filter(b => !existingIds.has(b.id))
      .filter(b => !b.contactId || !existingContactIds.has(b.contactId))
      .map(b => stampUpdatedAt(b));
    if (added.length === 0) return;
    commitBirthdays([...prev, ...added]);
    for (const bd of added) {
      scheduleBirthdayReminder(bd).catch(() => {});
      broadcastBirthdayUpsert(bd, 'add');
    }
  }, [commitBirthdays]);

  const deleteBirthday = useCallback((id: string) => {
    commitBirthdays(birthdaysRef.current.filter((b) => b.id !== id));
    cancelBirthdayReminder(id).catch(() => {});
    broadcastBirthdayRemove(id);
  }, [commitBirthdays]);

  // Wrap setTimeBlocks/saveTimeBlocks so SW reminders are reconciled.
  // Cancel reminders for removed blocks, then re-schedule for the new full set.
  const persistTimeBlocks = useCallback((next: TimeBlock[]) => {
    const prev = timeBlocks;
    const prevById = new Map(prev.map((b) => [b.id, b] as const));
    const nextIds = new Set(next.map((b) => b.id));
    const removed = prev.map((b) => b.id).filter((id) => !nextIds.has(id));
    // 1079: nur tatsächlich geänderte / neue Blöcke stempeln + broadcasten,
    // damit Last-Write-Wins auf anderen Geräten greift ohne unnötigen Traffic.
    // 2944b #15: die Rangfolge VOR dem Vergleich neu durchzählen — so, wie
    // `saveTimeBlocks` sie ablegt. Vorher zählte erst das Speichern um, der
    // Vergleich sah beim Umsortieren keine Änderung, und die anderen Geräte
    // erfuhren die neue Reihenfolge nie.
    const stamped = next.map((b, i) => ({ ...b, priority: i })).map((b) => {
      const before = prevById.get(b.id);
      if (before && JSON.stringify({ ...before, updatedAt: undefined }) === JSON.stringify({ ...b, updatedAt: undefined })) {
        return before;
      }
      const s = stampUpdatedAt(b);
      broadcastBlockUpsert(s, before ? 'update' : 'add');
      return s;
    });
    setTimeBlocks(stamped);
    saveTimeBlocks(stamped);
    for (const id of removed) {
      cancelBlockReminder(id).catch(() => {});
      broadcastBlockRemove(id);
    }
    for (const block of stamped) {
      cancelBlockReminder(block.id).then(() => scheduleBlockReminder(block)).catch(() => {});
    }
  }, [timeBlocks]);

  /**
   * Den Zeitblock-Editor aus einem Aufgaben-Dialog heraus öffnen (Support #103).
   * Der Dialog reicht herein, wohin die Id des neuen Blocks gemeldet werden soll.
   */
  const openTimeBlockCreator = useCallback((onCreated: (blockId: string) => void) => {
    blockCreatedRef.current = onCreated;
    lastCreatedBlockRef.current = null;
    setBlockEditor({ stacked: true });
  }, []);

  /**
   * Speichern aus dem Zeitblock-Editor. Er meldet immer die GANZE Liste —
   * Anlegen, Ändern, Löschen und Umsortieren sehen von hier gleich aus. Neu ist,
   * was vorher nicht da war; der erste Neuzugang ist der Block, den der Nutzer
   * gerade angelegt hat (etwaige Ersatz-Blöcke der Urlaubs-Box hängen dahinter,
   * 5.10.3). Löscht er ihn im selben Zug wieder, wird die Zuordnung zurück-
   * genommen — sonst zeigte die Aufgabe auf einen Block, den es nicht gibt.
   */
  const handleBlockEditorSave = useCallback((next: TimeBlock[]) => {
    const known = new Set(timeBlocks.map((b) => b.id));
    const fresh = next.find((b) => !known.has(b.id));
    persistTimeBlocks(next);
    if (!blockCreatedRef.current) return;
    if (fresh) {
      lastCreatedBlockRef.current = fresh.id;
      blockCreatedRef.current(fresh.id);
    } else if (lastCreatedBlockRef.current && !next.some((b) => b.id === lastCreatedBlockRef.current)) {
      lastCreatedBlockRef.current = null;
      blockCreatedRef.current("");
    }
  }, [timeBlocks, persistTimeBlocks]);

  const goToday = () => {
    // 1110/1112: Heute-Verhalten pro aktivem Tab.
    //  - Monat → springt zum heutigen Monat
    //  - Tage  → springt zum heutigen Tag im Raster (rolling-Reset)
    //  - Alltag → setzt alltagDay auf heute (DayView re-rendert via Prop)
    if (view === "month") {
      setSelectedDate(new Date());
    } else if (view === "days") {
      setSelectedDate(new Date());
      setDaysAnchor(null);
    } else {
      setAlltagDay(toDateStr(new Date()));
    }
  };

  /**
   * Einen Schritt in der Zeit weiter — die EINE Stelle dafür. Sowohl die
   * Vor/Zurück-Pfeile im Kopf als auch der Wisch über die Fläche (5.68) rufen
   * hier hinein: zwei Wege auf denselben Code, damit sie nicht auseinander
   * laufen können. Die Schrittweite gehört der Ansicht — Monat einen Monat,
   * Tage eine Tage-Seite, Alltag einen Tag.
   */
  const navigate = (dir: -1 | 1) => {
    const d = new Date(selectedDate);
    if (view === "alltag") {
      const day = parseDate(alltagDay);
      day.setDate(day.getDate() + dir);
      setAlltagDay(toDateStr(day));
    } else if (view === "month") {
      const currentDay = d.getDate();
      const currentMonth = d.getMonth();
      const currentYear = d.getFullYear();
      const targetMonth = currentMonth + dir;
      const targetYear = currentYear + Math.floor(targetMonth / 12);
      const normalizedMonth = ((targetMonth % 12) + 12) % 12;
      const daysInTarget = new Date(targetYear, normalizedMonth + 1, 0).getDate();
      const newDay = currentDay > daysInTarget ? daysInTarget : currentDay;
      d.setFullYear(targetYear, normalizedMonth, newDay);
      setSelectedDate(d);
    } else {
      // days view (including count=1)
      const anchor = daysAnchor ?? new Date();
      if (dir === 1) {
        const visible = computeRollingDates(anchor, daysConfig.count, daysConfig.selectedDays);
        if (visible.length > 0) {
          const next = new Date(visible[visible.length - 1]);
          next.setDate(next.getDate() + 1);
          setDaysAnchor(next);
        }
      } else {
        const prev = computeRollingDatesBefore(anchor, daysConfig.count, daysConfig.selectedDays);
        if (prev.length > 0) {
          setDaysAnchor(prev[0]);
        }
      }
    }
  };

  // Steht ein Dialog/Blatt dieses Screens offen, blättert ein Wisch die
  // Ansicht dahinter nicht (5.68). Die DOM-Prüfung in `SwipeArea` fängt schon
  // Portale ab; das hier deckt auch die von Hand gebauten Overlays ab.
  const swipeBlockedByDialog =
    showForm || showNewTask || showNewList || !!detailEvent || !!withdrawnDetail ||
    !!blockEditor || !!birthdayManager || showSlotRequestForm || !!activeSlotPicker ||
    showSlotRequestManager || showCookbook || showShopping || overview !== null ||
    showProposalForm || showProposalInbox || showYearPicker ||
    showConflictModal;
  // Die Dialoge der Alltag-Ansicht meldet DayView selbst (2944b #14).
  const dayDialogOpenRef = useRef(false);
  const handleDayDialogOpenChange = useCallback((open: boolean) => { dayDialogOpenRef.current = open; }, []);
  const swipeBlockedByDialogRef = useRef(swipeBlockedByDialog);
  swipeBlockedByDialogRef.current = swipeBlockedByDialog;

  // ── 1085: Drag & Drop für Termine im Zeitraster ────────────────────────────
  // Long-Press-Activation (Touch + Desktop einheitlich) — Klick auf die Pille bleibt
  // erhalten, Drag startet erst nach 250 ms gehaltenem Druck.
  const eventDragActivation = { delay: 250, tolerance: 5 };
  /**
   * Läuft gerade ein Termin-Zug? Der Wisch (5.68) fragt das WÄHREND seiner
   * Geste ab und merkt sich ein Ja: beide Gesten kommen mit demselben Finger
   * und legen denselben Weg zurück, und der Zug hat Vorrang. Ein Ref, kein
   * State — die Antwort muss im Ereignis-Handler sofort stimmen, nicht erst
   * nach dem nächsten Rendern.
   */
  const eventDragActiveRef = useRef(false);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [dragHoverSlot, setDragHoverSlot] = useState<{ startMin: number; endMin: number } | null>(null);
  const [pendingDragMove, setPendingDragMove] = useState<{
    masterEvent: CalendarEvent;
    instanceDate: string;
    newDate: string;
    newStartTime: string;
  } | null>(null);

  /**
   * Pointer-Y → 30-Min-Slot, linear auf dem sichtbaren Stunden-Fenster dieser
   * Spalte (Aufgabe 482). `overData` liefert die Fenster-Grenzen (windowStartMin/
   * windowEndMin), die der DayTimeColumn ebenfalls nutzt — Drop landet exakt auf
   * der angepeilten Raster-Position.
   */
  const computeSnappedSlot = (
    pointerY: number,
    rect: { top: number; height: number },
    overData: { windowStartMin?: number; windowEndMin?: number } | undefined,
  ): { startMin: number; endMin: number } => {
    return snapPointerToWindow(pointerY, rect, overData?.windowStartMin ?? 0, overData?.windowEndMin ?? 24 * 60);
  };

  const handleEventDragStart = useCallback((_e: DragMoveInfo) => {
    eventDragActiveRef.current = true;
    setDragOverDate(null);
    setDragHoverSlot(null);
  }, []);

  const handleEventDragMove = useCallback((e: DragMoveInfo) => {
    const overData = e.over?.data as { dateStr?: string; windowStartMin?: number; windowEndMin?: number } | undefined;
    const dateStr = overData?.dateStr;
    if (!dateStr || !e.over) {
      setDragOverDate(null);
      setDragHoverSlot(null);
      return;
    }
    const slot = computeSnappedSlot(e.pointer.y, { top: e.over.rect.top, height: e.over.rect.height }, overData);
    setDragOverDate(dateStr);
    setDragHoverSlot(slot);
  }, []);

  const handleEventDragEnd = useCallback((e: DragMoveInfo) => {
    eventDragActiveRef.current = false;
    const dragData = e.active.data as { eventId?: string; instanceDate?: string; pieceStartTime?: string } | undefined;
    const overData = e.over?.data as { dateStr?: string; windowStartMin?: number; windowEndMin?: number } | undefined;
    setDragOverDate(null);
    setDragHoverSlot(null);
    if (!dragData?.eventId || !dragData.instanceDate || !overData?.dateStr || !e.over) return;
    const slot = computeSnappedSlot(e.pointer.y, { top: e.over.rect.top, height: e.over.rect.height }, overData);
    const master = eventsRef.current.find((ev) => ev.id === dragData.eventId);
    if (!master) return;
    // Gezogen wird ein Tages-Stück (5.4.4) — verschoben wird das VORKOMMEN, zu
    // dem es gehört, um genau die Strecke vom Stück zum Ziel (2944b #22).
    // Vorher setzte der Zug das Stück-Datum als Termin-Anfang: ein am zweiten
    // Tag gezogener Mehrtages-Termin schrumpfte, und „nur dieser" fiel auf den
    // falschen Tag.
    const occStart = occurrenceStartOf(master, dragData.instanceDate);
    const dayShift = daysBetween(dragData.instanceDate, overData.dateStr);
    let newDate: string;
    let newStartTime: string;
    if (master.duration === 'allday') {
      newDate = shiftDate(occStart, dayShift);
      newStartTime = master.startTime;
    } else {
      const pieceStart = toMinutes(dragData.pieceStartTime ?? master.startTime);
      const absStart = toMinutes(master.startTime) + dayShift * MINUTES_PER_DAY + slot.startMin - pieceStart;
      const days = Math.floor(absStart / MINUTES_PER_DAY);
      newDate = shiftDate(occStart, days);
      newStartTime = formatMinuteOfDay(absStart - days * MINUTES_PER_DAY);
    }
    // No-op-Schutz: gleiche Position → nichts tun (Befund 159c) — sonst würde
    // identisch neu geschrieben, an Eingeladene gesendet und neu geplant.
    if (newDate === occStart && newStartTime === master.startTime) return;
    // Jede Serie fragt nach dem Umfang — auch ihr erstes Vorkommen (2944b #4);
    // vorher verschob ein Zug am ersten Vorkommen still die ganze Serie.
    if (master.rrule) {
      setPendingDragMove({
        masterEvent: master,
        instanceDate: occStart,
        newDate,
        newStartTime,
      });
      return;
    }
    // Einzeltermin: Anfang und Bis-Datum wandern zusammen.
    addOrUpdateEvent({ ...master, date: newDate, endDate: shiftEndDate(master, newDate), startTime: newStartTime });
  }, [addOrUpdateEvent]);

  /** 1085 — Scope-Wahl nach Drag-Drop einer Recurrence-Instanz. Spiegelt den Edit-Pfad. */
  const applyDragMoveWithScope = (scope: RecurrenceScope) => {
    if (!pendingDragMove) return;
    const { masterEvent, instanceDate, newDate, newStartTime } = pendingDragMove;
    if (scope === 'all') {
      // Die ganze Serie rückt um dieselbe Strecke wie das gezogene Vorkommen —
      // Anfang, Bis-Datum, Ausfall-Tage und die Wochentage/Monatstage der Regel
      // (2944b #1; vorher blieb ein anderer Tag still unbeachtet).
      const delta = daysBetween(instanceDate, newDate);
      addOrUpdateEvent({
        ...masterEvent,
        startTime: newStartTime,
        date: shiftDate(masterEvent.date, delta),
        endDate: shiftEndDate(masterEvent, shiftDate(masterEvent.date, delta)),
        rrule: masterEvent.rrule && delta !== 0 ? shiftRRuleAnchors(masterEvent.rrule, instanceDate, newDate) : masterEvent.rrule,
        exdates: masterEvent.exdates?.map((d) => shiftDate(d, delta)),
      });
    } else {
      // 'one' oder 'future': addOrUpdateEvent splittet via opts; Anfang, Bis-Datum
      // und Uhrzeit sind die des verschobenen Vorkommens.
      const eventForSave: CalendarEvent = {
        ...masterEvent,
        date: newDate,
        endDate: shiftEndDate(masterEvent, newDate),
        startTime: newStartTime,
        rrule: scope === 'one' ? undefined : masterEvent.rrule,
        exdates: undefined,
      };
      addOrUpdateEvent(eventForSave, { scope, instanceDate, originalMasterId: masterEvent.id });
    }
    setPendingDragMove(null);
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={t('calendar.title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        actions={[
          // „Heute" steht NICHT hier, sondern als Knopf in der Werkzeug-Leiste
          // darunter. Es war von August bis 28.08.2026 ein Menü-Eintrag an
          // dieser Stelle — Aras hat es zurückgeholt, weil er es dort nicht
          // gefunden hat (Support #118: „der heute button ist weg aus alltag").
          // Ein Weg dorthin, nicht zwei; die Rechnung, was der Knopf die Leiste
          // kostet, steht an ihr.
          // Slot-Anfragen-Postfach: nur sichtbar wenn etwas ansteht; Zähler steht
          // im Label. Wandert wie jede Seiten-Aktion ins Überlauf-Menü (0.1.1).
          ...(slotActionCount > 0
            ? [{
                id: "slotInbox",
                label: `${t('calendar.inbox.title')} (${slotActionCount})`,
                icon: Inbox,
                onClick: () => setShowSlotRequestManager(true),
              }]
            : []),
          // 842: Kein „Neu hinzufügen"-Untermenü mehr — Termine/Aufgaben/Listen
          // öffnen je eine Gesamt-Liste (5.65), die übrigen Einträge bleiben als
          // flache Aktionen. Kind-Konten behalten den einzelnen Vorschlag-Knopf.
          ...(proposesToGuardian
            ? [{
                id: "suggest",
                label: t('calendar.proposal.suggest'),
                icon: Plus,
                onClick: () => openNewEventForm(),
              }]
            : [
                { id: "events", label: t('calendar.menu.events'), icon: CalendarPlus, onClick: () => setOverview("events") },
                { id: "tasks", label: t('calendar.menu.tasks'), icon: CheckSquare, onClick: () => setOverview("tasks") },
                { id: "lists", label: t('calendar.menu.lists'), icon: ListChecks, onClick: () => setOverview("lists") },
                { id: "timeblocks", label: t('calendar.menu.timeblocks'), icon: Timer, separatorBefore: true, onClick: () => setBlockEditor({ stacked: false }) },
                { id: "birthdays", label: t('calendar.menu.birthdays'), icon: Cake, onClick: () => setBirthdayManager({ defaultOpenId: null }) },
                { id: "slotRequest", label: t('calendar.menu.slotRequest'), icon: UserPlus, separatorBefore: true, onClick: () => setShowSlotRequestManager(true) },
                { id: "cookbook", label: t('calendar.menu.cookbook'), icon: CookingPot, onClick: () => setShowCookbook(true) },
                { id: "shopping", label: t('calendar.menu.shopping'), icon: ShoppingCart, onClick: () => setShowShopping(true) },
              ]),
          {
            id: "search",
            label: t('common.search'),
            icon: Search,
            active: calSearchOpen,
            onClick: () => {
              if (calSearchOpen) {
                setCalSearchOpen(false);
                setCalSearchQuery("");
                resetSearchFilters();
                setCalSearchFiltersOpen(false);
              } else {
                setCalSearchOpen(true);
                setCalSearchQuery("");
                setTimeout(() => calSearchRef.current?.focus(), 100);
              }
            },
          },
        ]}
      />

      {/* 1445: Termine, Aufgaben, Rezepte, Essensplan und Einkaufsliste liegen
          auf diesem Gerät; ein voller Speicher nimmt sie nicht an, und der
          Eintrag stünde nur bis zum nächsten Start auf dem Schirm. EINE Karte
          fürs ganze Modul, auch für die Unter-Ansichten (`ShoppingListManager`,
          `CookbookManager` rendern hier drin): der Speicher ist nicht nach
          Ansicht getrennt, und je Ansicht eine eigene Karte hieße dieselbe
          Auskunft mehrfach — das drängt, statt zu informieren (**P13**).
          Der Zustand bleibt stehen, bis wieder etwas durchgeht. */}
      <StorageFailureNotice
        keys={DAY_STORAGE_KEYS}
        title={t('calendar.storageFullTitle')}
        fullBody={t('calendar.storageFullBody')}
        className="mx-4 mt-3"
      />

      {/* 1774: Fehlen dem Kind Haus-Termine, weil ein Verwalter sie nicht
          freigegeben hat, steht der Grund HIER — dort, wo sie fehlen (P14) —
          und nicht erst vier Tipps weiter in den Einstellungen. Der Baustein
          steht immer da und entscheidet selbst (nur Kind-Konten, nur wirklich
          fehlende Häuser) — so hält sein Ansage-Rahmen schon, wenn der Hinweis
          kommt (0.1.64). */}
      <GuardianHiddenSpacesNotice className="mx-4 mt-3" />

      {/* 1190 — Eltern-Banner: pending Kind-Vorschläge */}
      {!isChild && proposalInbox.filter((p) => !p.resolved).length > 0 && (
        <Button
          variant="soft"
          tone="accent"
          block
          onClick={() => setShowProposalInbox(true)}
          className="justify-between rounded-none border-0 border-b border-accent/30 font-medium"
        >
          <span className="flex items-center gap-2 text-sm font-medium min-w-0 truncate">
            <Inbox size={16} className="shrink-0" aria-hidden="true" />
            {t('calendar.proposal.bannerLabel', { count: proposalInbox.filter((p) => !p.resolved).length })}
          </span>
          <span className="min-w-[20px] h-5 bg-accent text-accent-fg text-[11px] font-bold rounded-full flex items-center justify-center px-1.5 shrink-0">
            {proposalInbox.filter((p) => !p.resolved).length}
          </span>
        </Button>
      )}

      {/* Expandable search bar */}
      <AnimatePresence>
        {calSearchOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-b border-line bg-background">
            {hasActiveSearchFilters && (
              <div className="px-4 pt-2.5 flex flex-wrap gap-1.5">
                {/* Schildchen mit Entfernen-Kreuz (0.1.39). Vorher war die GANZE
                    Pille der Entfernen-Knopf — sowas trifft man beim Tippen
                    versehentlich, und dass sie löscht, sah man ihr nicht an
                    (derselbe Gedanke wie beim Löschen-Kreuz mitten in einer
                    Auswahl-Liste, 0.1.32). Jetzt löscht nur das Kreuz, und es
                    misst 44 px statt 11. */}
                {(searchDateFrom || searchDateTo) && (() => {
                  const text = `${t('calendar.searchFilterDate')}: ${searchDateFrom || '…'} – ${searchDateTo || '…'}`;
                  return (
                    <Badge
                      tone="accent"
                      onRemove={() => { setSearchDateFrom(""); setSearchDateTo(""); }}
                      removeLabel={t('calendar.searchFilterRemove', { filter: text })}
                    >
                      {text}
                    </Badge>
                  );
                })()}
                {searchLabels.map((id) => {
                  const lbl = searchLabelsList.find((l) => l.id === id);
                  if (!lbl) return null;
                  const text = `${t('calendar.searchFilterLabel')}: ${lbl.name}`;
                  return (
                    <Badge
                      key={`pill-label-${id}`}
                      tone="accent"
                      onRemove={() => setSearchLabels((prev) => prev.filter((x) => x !== id))}
                      removeLabel={t('calendar.searchFilterRemove', { filter: text })}
                    >
                      {text}
                    </Badge>
                  );
                })}
                {searchInvitees.map((id) => {
                  const c = searchContactsList.find((sc) => sc.deviceId === id);
                  if (!c) return null;
                  const text = `${t('calendar.searchFilterInvitee')}: ${pickerLabel(c.deviceId, c.displayName)}`;
                  return (
                    <Badge
                      key={`pill-inv-${id}`}
                      tone="accent"
                      onRemove={() => setSearchInvitees((prev) => prev.filter((x) => x !== id))}
                      removeLabel={t('calendar.searchFilterRemove', { filter: text })}
                    >
                      {text}
                    </Badge>
                  );
                })}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={resetSearchFilters}
                  className="text-[11px] font-normal"
                >
                  {t('calendar.searchFilterClearAll')}
                </Button>
              </div>
            )}
            {/* Suchzeile. Lupe und Leeren-Kreuz gehören der Such-Form des
                Bausteins (0.1.37); die eigene Lupe, die früher über dem Feld
                lag, fällt darum weg. Die beiden übrigen Knöpfe (Filter
                auf/zu, Suche verlassen) sassen ebenfalls ÜBER dem Feld und
                schnitten sich mit dessen Innenleben — sie stehen jetzt daneben
                und halten dort ihr 44-px-Tap-Ziel. */}
            <div className="px-4 py-2.5 flex items-center gap-1">
              <TextField
                form="search"
                ref={calSearchRef}
                ariaLabel={t('calendar.searchPlaceholder')}
                value={calSearchQuery}
                onChange={setCalSearchQuery}
                placeholder={t('calendar.searchPlaceholder')}
                className="flex-1 min-w-0"
              />
              {/* Werkzeug-Knopf mit Zustand: „aus" leise (`ghost`), „an" weiche
                  Akzent-Tönung — dieselbe Rolle wie der Formatier-Schalter
                  (0.1.25). Vorher nackte Akzent-Schrift ohne Fläche (0.1.7). */}
              <Button
                variant={calSearchFiltersOpen || hasActiveSearchFilters ? "soft" : "ghost"}
                tone="accent"
                size="icon"
                onClick={() => setCalSearchFiltersOpen((v) => !v)}
                aria-label={t('calendar.searchFiltersToggle')}
                aria-expanded={calSearchFiltersOpen}
                className="rounded-xl"
              >
                <ListFilter size={16} aria-hidden="true" />
              </Button>
              <button
                onClick={() => { setCalSearchOpen(false); setCalSearchQuery(""); resetSearchFilters(); setCalSearchFiltersOpen(false); }}
                aria-label={t('common.close')}
                className="shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-fg-muted hover:text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <AnimatePresence>
              {calSearchFiltersOpen && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <div className="px-4 pb-3 space-y-3 border-t border-line pt-3">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-fg-muted mb-1.5">{t('calendar.searchFilterDate')}</div>
                      {/* `min-w-0`: without it each date field keeps its input's
                          min-content width and the „bis" field runs off the right
                          edge on a phone (2845). */}
                      <div className="flex items-center gap-2">
                        <TextField
                          form="date"
                          size="sm"
                          value={searchDateFrom}
                          onChange={setSearchDateFrom}
                          className="flex-1 min-w-0"
                          ariaLabel={t('calendar.searchFilterDateFrom')}
                        />
                        <span className="shrink-0 text-xs text-fg-muted">–</span>
                        <TextField
                          form="date"
                          size="sm"
                          value={searchDateTo}
                          onChange={setSearchDateTo}
                          className="flex-1 min-w-0"
                          ariaLabel={t('calendar.searchFilterDateTo')}
                        />
                      </div>
                    </div>
                    {searchLabelsList.length > 0 && (
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-fg-muted mb-1.5">{t('calendar.searchFilterLabel')}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {searchLabelsList.map((lbl) => {
                            const active = searchLabels.includes(lbl.id);
                            return (
                              <button
                                key={lbl.id}
                                onClick={() =>
                                  setSearchLabels((prev) =>
                                    prev.includes(lbl.id) ? prev.filter((x) => x !== lbl.id) : [...prev, lbl.id]
                                  )
                                }
                                aria-pressed={active}
                                className={`inline-flex items-center min-h-[44px] min-w-[44px] text-[11px] px-3 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                                  active
                                    ? "bg-accent-soft border-accent/50 text-accent"
                                    : "bg-surface border-line text-fg-muted hover:text-fg"
                                }`}
                              >
                                <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full me-1.5 shrink-0" style={{ backgroundColor: lbl.color }} />
                                {lbl.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {searchContactsList.length > 0 && (
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-fg-muted mb-1.5">{t('calendar.searchFilterInvitee')}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {searchContactsList.map((c) => {
                            const active = searchInvitees.includes(c.deviceId);
                            return (
                              <button
                                key={c.deviceId}
                                onClick={() =>
                                  setSearchInvitees((prev) =>
                                    prev.includes(c.deviceId) ? prev.filter((x) => x !== c.deviceId) : [...prev, c.deviceId]
                                  )
                                }
                                aria-pressed={active}
                                className={`inline-flex items-center min-h-[44px] min-w-[44px] text-[11px] px-3 rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                                  active
                                    ? "bg-accent-soft border-accent/50 text-accent"
                                    : "bg-surface border-line text-fg-muted hover:text-fg"
                                }`}
                              >
                                {pickerLabel(c.deviceId, c.displayName)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            {/* 555e: Krisen-Suchanfrage → Notfall-Hilfe statt Treffer. Der
                Baustein steht unbedingt da und sagt die Karte an, sobald sie
                erscheint (1745c, 0.1.64) — kein Tor davor. */}
            <CrisisHelpCard show={isCrisisQuery(calSearchQuery)} className="px-4 pb-3" />
            {/* Search results */}
            {!isCrisisQuery(calSearchQuery) && (calSearchQuery.trim() || hasActiveSearchFilters) && (
              <div className="px-4 pb-3 max-h-64 overflow-y-auto space-y-1.5">
                {searchResults.length === 0 ? (
                  <p className="text-xs text-fg-muted text-center py-3">{t('calendar.noSearchResults')}</p>
                ) : (
                  searchResults.map(({ ev, date }) => {
                    const [y, m, d] = date.split("-").map(Number);
                    return (
                      <button key={ev.id}
                        onClick={() => {
                          setSelectedDate(parseDate(date));
                          switchToDayView(parseDate(date));
                          setCalSearchOpen(false);
                          setCalSearchQuery("");
                          resetSearchFilters();
                          setCalSearchFiltersOpen(false);
                        }}
                        className="w-full flex items-center gap-3 p-2.5 bg-surface rounded-xl hover:bg-surface transition-colors text-start">
                        <div className={`w-2 h-8 rounded-full ${colorBgClass(ev.color)} shrink-0`} />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">{ev.title}</div>
                          <div className="text-[11px] text-fg-muted">{d}. {MONTHS[m - 1]} {y}{ev.startTime !== "00:00" ? ` · ${ev.startTime}` : ""}</div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 1174: Layer-Picker-Panel ist nach `CalendarSettingsTab` umgezogen
          (Sektion „Räume-Termine im Alltag"). Header-Toolbar bleibt aufgeräumt:
          Plus, Heute, Suche, Avatar. */}

      {/* Kopf-Zeile: EINE Zeile — links der Ansichts-Umschalter, rechts die
          Datums-Steuerung; `flex-wrap` bricht die Datums-Gruppe nur dort um, wo
          der Platz wirklich nicht reicht. Möglich wird das durch die schmale
          Form der Reiter-Leiste (0.1.35, `size="compact"`): sie ist so breit
          wie ihre Beschriftungen statt wie der Bildschirm. Die volle Form hatte
          hier über die ganze Breite gestanden und die Datums-Gruppe in eine
          halbleere zweite Zeile gedrückt. */}
      <div className={`${SCREEN_EDGE} pt-2 pb-2 flex flex-wrap items-center justify-between gap-1 bg-background`}>
        {/* Ansicht wählen — Reiter-Leiste (0.1.35). Vorher ein seiten-eigener
            Segment-Block (`divide-x`, eigene Rundung, `text-xs`) ohne
            Pfeiltasten-Bedienung und ohne Reiter-Rollen; der Katalog lässt
            keine zweite Reiter-Umsetzung zu. Die volle Akzent-Fläche bleibt:
            der aktive Reiter setzt sie IM Baustein (0.1.7).

            Der frühere Doppel-Tipp auf „Tage" ist dabei weggefallen — ein
            zweiter Tipp auf denselben Reiter darf nicht etwas anderes bedeuten
            als der erste (dieselbe Überlegung wie bei der doppelt belegten
            Pille, 0.1.15). Verloren geht nichts: die Ansichts-Einstellungen
            stehen im Tage-Modus ohnehin als eigener, immer sichtbarer
            Aufklapper darunter, und genau der war der Grund, warum der
            unsichtbare Doppel-Tipp nicht mehr der einzige Weg sein musste. */}
        <Tabs<View>
          size="compact"
          value={view}
          onChange={(v) => { setView(v); setShowDaysTabMenu(false); setShowYearPicker(false); }}
          ariaLabel={t('calendar.viewSwitchLabel')}
          options={[
            { value: "month", label: t('calendar.month') },
            { value: "days", label: t('calendar.days') },
            { value: "alltag", label: t('calendar.alltag') },
          ]}
        />

        {/* Rechte Gruppe derselben Zeile: „Heute", dann die Datums-Steuerung.
            Monat: Pfeile + Monat/Jahr; Tage: Pfeile + Anker-Datum;
            Alltag: Pfeile + Wochentag/Tag/Monat (1112). 1356: 44×44 Icon-Knoepfe.

            EINE Gruppe für beides, damit `justify-between` oben die Reiter und
            diese Gruppe auseinanderzieht — nicht „Heute" einzeln in die Mitte.

            „Heute" lag von August bis 28.08.2026 im Profil-Menü und ist hierher
            zurückgeholt: Aras hat es dort nicht gefunden und den Knopf zurück
            verlangt (Support #118, 1388). Er kennt den Preis, und der ist der
            Umbruch — nicht der Seitenrand:

              - Der Rand bleibt bei 16 px (0.1.50). Der krumme 4-px-Rand, auf dem
                die Leiste bis 06.08.2026 stand, kommt NICHT zurück: gestaltbarer
                Inhalt macht nicht die Kante krumm, das ist der Prüfstein der
                Regel. Neu ist allein, dass wir den Umbruch in Kauf nehmen statt
                den Knopf.
              - Die Leiste ist damit auf 360 px wieder ZWEIZEILIG — Reiter (152)
                + „Heute" (48) + Datums-Gruppe (bis 166) + Lücken sind 372 px und
                passen erst ab 404 px Fensterbreite in eine Zeile. Das ist
                bewusst so: eine umbrechende Leiste ist bedienbar. Was NICHT
                passiert, ist am Knopf zu sparen — er trägt seine 44 × 44 px wie
                die Pfeile daneben (0.3, R5).

            ZWEI Dinge bestimmen mit, wo genau die Schwelle liegt, und beide
            stehen nicht im Code (1047):
              - die Schrift, die wirklich zeichnet. Gemessen wird in Atkinson
                Hyperlegible; in einer breiten Ersatz-Schrift wie DejaVu Sans
                liegt die Schwelle höher.
              - das DATUM. In der Referenz-Schrift läuft die Beschriftung von
                53 px („Fr, 5. Mai") bis 74 px („Mo, 25. Sept.") — die Leiste ist
                an manchen Tagen des Jahres 21 px breiter als an anderen, ohne
                dass sich hier etwas ändert.
            Die Spec dazu (im Schnitt 2870a69d gelöscht) maß deshalb in der
            gebündelten Schrift und rechnete den breitesten Tag des Jahres mit.
            Die Schwelle bleibt trotzdem fest: wer der Leiste noch etwas hinzufügt, schiebt sie nach oben und
            wird rot. */}
        <div className="flex items-center gap-0.5">
        {/* Flache Pille, Datum in gleicher Typo wie die Pfeile daneben. Die
            Trefferfläche ist der KNOPF (44 × 44), nicht die sichtbare Pille —
            dieselbe Trennung wie bei den Reitern (0.3, „Die 44 px sind die
            Trefferfläche"). Kein `aria-label`: der sichtbare Text IST der Name,
            ein zweiter danebengestellter könnte nur auseinanderlaufen. */}
        <button
          type="button"
          onClick={goToday}
          className="shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-xs font-semibold whitespace-nowrap border border-line text-fg hover:bg-fg/10 transition-colors">
            {t('calendar.today')}
          </span>
        </button>

        {/* Datums-Steuerung — Pfeile + Anzeige, eigene Untergruppe. */}
        <div className="flex items-center gap-0.5">
        {view === "month" && (
          <>
            <button type="button" className={NAV_ARROW_CLS} onClick={() => navigate(-1)} aria-label={t('common.previous', { defaultValue: 'Vorheriger' })}>
              <ChevronLeft className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
            {/* Monat UND Jahr öffnen den Jahres-Auswähler. Vorher war nur die
                Jahreszahl anklickbar — nackte Akzent-Schrift ohne Fläche mitten
                im Text (0.1.7), und ein Tap-Ziel von der Breite einer Zahl. */}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowYearPicker(!showYearPicker)}
              aria-expanded={showYearPicker}
              className="px-2 text-xs font-bold whitespace-nowrap"
            >
              {/* Kurzform aus `Intl`, nicht als deutscher Text festgeschrieben:
                  `month: "short"` + `year: "2-digit"` — auf Deutsch „Aug. 26",
                  in jeder anderen Sprache das, was dort üblich ist. Der volle
                  Monatsname („August 2026") machte die Datums-Gruppe 35 px
                  breiter als in Tage/Alltag und war der Grund, warum der Kopf
                  ausgerechnet im Monat nicht einzeilig stand. */}
              {selectedDate.toLocaleDateString(i18n.language, { month: 'short', year: '2-digit' })}
            </Button>
            <button type="button" className={NAV_ARROW_CLS} onClick={() => navigate(1)} aria-label={t('common.next', { defaultValue: 'Naechster' })}>
              <ChevronRight className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
          </>
        )}
        {view === "days" && (
          <>
            <button type="button" className={NAV_ARROW_CLS} onClick={() => navigate(-1)} aria-label={t('common.previous', { defaultValue: 'Vorheriger' })}>
              <ChevronLeft className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
            <span className="text-xs font-bold text-fg-muted whitespace-nowrap">
              {(() => {
                const a = daysAnchor ?? new Date();
                const vis = computeRollingDates(a, daysConfig.count, daysConfig.selectedDays);
                if (vis.length === 0) return "";
                const first = vis[0];
                // Kurzer Monat aus `Intl` wie in Monat/Alltag — kein abgeschnittener
                // Monatsname (in manchen Schriften wäre `slice(0, 3)` Unsinn).
                return `${t('calendar.daysFrom')} ${first.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })}`;
              })()}
            </span>
            <button type="button" className={NAV_ARROW_CLS} onClick={() => navigate(1)} aria-label={t('common.next', { defaultValue: 'Naechster' })}>
              <ChevronRight className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
          </>
        )}
        {view === "alltag" && (
          <>
            <button
              type="button"
              className={NAV_ARROW_CLS}
              aria-label={t('common.previous', { defaultValue: 'Vorheriger' })}
              onClick={() => navigate(-1)}
            >
              <ChevronLeft className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
            <span className="text-xs font-bold text-fg-muted whitespace-nowrap">
              {(() => {
                const d = parseDate(alltagDay);
                const weekday = d.toLocaleDateString(i18n.language, { weekday: 'short' }).replace(/\.$/, '');
                // Kurzer Monat (z.B. „2. Jul."), damit die ganze Kopf-Leiste auch auf
                // schmalen Handys in EINE Zeile passt (653).
                const dayMonth = d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' });
                return `${weekday}, ${dayMonth}`;
              })()}
            </span>
            <button
              type="button"
              className={NAV_ARROW_CLS}
              aria-label={t('common.next', { defaultValue: 'Naechster' })}
              onClick={() => navigate(1)}
            >
              <ChevronRight className="rtl-mirror" size={18} aria-hidden="true" />
            </button>
          </>
        )}
        </div>
        </div>
      </div>

      {/* Ansichts-Einstellungen der Tage-Ansicht (0.1.36): sie bleiben AN ihrer
          Ansicht — nicht in einem Menü (dort sind Einstellungen verboten,
          0.1.33) und nicht auf einer Einstellungs-Seite (Struktur A ist für
          das, was dauerhaft fürs ganze Modul gilt). Der Nutzer stellt hier beim
          Hinschauen um und sieht das Ergebnis sofort.
          Bauform fest: Karte (0.1.29) + Aufklapp-Bereich Variante `inline`,
          Inhalt nur aus den kanonischen Bausteinen. Zugeklappt steht der Stand
          in der Titelzeile — vorher war überhaupt nicht zu sehen, DASS es diese
          Einstellungen gibt (sie hingen an einem unsichtbaren Doppel-Tipp). */}
      {view === "days" && (
        <div className="mx-1 mb-2 bg-surface border border-line rounded-2xl px-3 py-1">
          <CollapsibleSection
            variant="inline"
            title={t('calendar.daysViewSettings')}
            summary={daysConfigSummary}
            isOpen={showDaysTabMenu}
            onToggle={() => setShowDaysTabMenu(!showDaysTabMenu)}
          >
            {/* Wie viele Tage nebeneinander — genau eine Wahl aus wenigen. */}
            <div>
              <p id="days-count-label" className="text-xs font-semibold text-fg-muted mb-1.5">
                {t('calendar.daysCount')}
              </p>
              <ChoicePills
                ariaLabel={t('calendar.daysCount')}
                value={String(daysConfig.count)}
                onChange={(v) => {
                  const cfg = { ...daysConfig, count: Number(v) };
                  setDaysConfig(cfg);
                  saveDaysConfig(cfg);
                }}
                options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
              />
            </div>

            {/* Welche Wochentage — mehrere aus einer festen Menge. Mindestens
                einer muss stehen bleiben, sonst zeigte die Ansicht nichts. */}
            {daysConfig.count > 1 && (
              <div>
                <p className="text-xs font-semibold text-fg-muted mb-1.5">{t('calendar.daysWhich')}</p>
                <MultiSelect<number>
                  ariaLabel={t('calendar.daysWhich')}
                  form="pills"
                  requireOne
                  value={daysConfig.selectedDays}
                  onChange={(selectedDays) => {
                    const cfg = { ...daysConfig, selectedDays: [...selectedDays].sort((a, b) => a - b) };
                    setDaysConfig(cfg);
                    saveDaysConfig(cfg);
                  }}
                  options={WEEKDAYS_FULL.map((name, i) => ({
                    value: i,
                    label: name,
                    shortLabel: WEEKDAYS_SHORT[i],
                  }))}
                  summary={t('calendar.daysWhichSummary', {
                    count: daysConfig.selectedDays.length,
                    total: WEEKDAYS_FULL.length,
                  })}
                />
              </div>
            )}

            {/* Sichtbares Stunden-Fenster (Aufgabe 482) */}
            <div>
              <p className="text-xs font-semibold text-fg-muted mb-1.5">{t('calendar.daysHours')}</p>
              <div className="flex items-center gap-2">
                <SelectField<number>
                  ariaLabel={t('calendar.from')}
                  value={daysConfig.startHour}
                  onChange={(startHour) => {
                    const endHour = Math.max(startHour + 1, daysConfig.endHour);
                    const cfg = { ...daysConfig, startHour, endHour };
                    setDaysConfig(cfg);
                    saveDaysConfig(cfg);
                  }}
                  size="sm"
                  className="flex-1 min-w-0"
                  options={Array.from({ length: 24 }, (_, h) => ({
                    value: h,
                    label: `${String(h).padStart(2, "0")}:00`,
                  }))}
                />
                <span className="text-xs text-fg-muted" aria-hidden="true">–</span>
                <SelectField<number>
                  ariaLabel={t('calendar.to')}
                  value={daysConfig.endHour}
                  onChange={(endHour) => {
                    const startHour = Math.min(endHour - 1, daysConfig.startHour);
                    const cfg = { ...daysConfig, startHour, endHour };
                    setDaysConfig(cfg);
                    saveDaysConfig(cfg);
                  }}
                  size="sm"
                  className="flex-1 min-w-0"
                  options={Array.from({ length: 24 }, (_, i) => i + 1).map((h) => ({
                    value: h,
                    label: `${String(h).padStart(2, "0")}:00`,
                  }))}
                />
              </div>
              {(daysConfig.startHour !== 0 || daysConfig.endHour !== 24) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1.5 -ms-3 text-accent"
                  onClick={() => {
                    const cfg = { ...daysConfig, startHour: 0, endHour: 24 };
                    setDaysConfig(cfg);
                    saveDaysConfig(cfg);
                  }}
                >
                  {t('calendar.daysHoursReset')}
                </Button>
              )}
            </div>
          </CollapsibleSection>
        </div>
      )}

      {/* Year Picker Grid */}
      {showYearPicker && view === "month" && (() => {
        const currentYear = new Date().getFullYear();
        const selectedYear = selectedDate.getFullYear();
        const totalHeight = YEAR_PICKER_TOTAL_HEIGHT;
        // Sichtbares Zeilenfenster aus Scroll-Position + Viewport-Höhe ableiten.
        const viewportH = yearPickerRef.current?.clientHeight || 360;
        const { firstRow, lastRow } = visibleYearRange(yearPickerScroll, viewportH);
        const visibleYears = yearsForRows(firstRow, lastRow);
        return (
          <CenteredDialog
            open
            onClose={() => setShowYearPicker(false)}
            size="sm"
            padding="compact"
            className="flex flex-col max-h-[60vh]"
          >
              <DialogTitle className="text-xs font-bold text-fg-muted uppercase mb-3 text-center shrink-0">{t('calendar.selectYear', 'Jahr wählen')}</DialogTitle>
              <div
                ref={yearPickerRef}
                onScroll={(e) => setYearPickerScroll(e.currentTarget.scrollTop)}
                className="overflow-y-auto min-h-0 flex-1"
              >
                {/* Platzhalter mit voller Höhe, damit die Scrollbar das gesamte Jahres-Spektrum abbildet. */}
                <div style={{ height: totalHeight, position: "relative" }}>
                  <div
                    className="grid grid-cols-4 gap-1.5 absolute start-0 end-0"
                    style={{ top: firstRow * YEAR_PICKER_ROW_H }}
                  >
                    {visibleYears.map((y) => (
                      <button
                        key={y}
                        data-selected-year={y === selectedYear ? "true" : undefined}
                        onClick={() => {
                          // `setFullYear` statt `new Date(y, …)`: der Konstruktor
                          // macht aus den Jahren 0..99 1900..1999.
                          const newDate = new Date(2000, 0, 1);
                          newDate.setFullYear(y, y === currentYear ? new Date().getMonth() : 0, 1);
                          setSelectedDate(newDate);
                          setShowYearPicker(false);
                        }}
                        className={`h-11 px-1 rounded-lg text-xs font-bold flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          y === selectedYear
                            ? "bg-accent text-accent-fg"
                            : y === currentYear
                              ? "bg-surface-2 text-accent ring-1 ring-accent"
                              : "bg-surface-2 text-fg-muted hover:text-fg"
                        }`}
                      >
                        {y}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
          </CenteredDialog>
        );
      })()}

      {/* Konflikt-Pille (Welle D / 1080b) — über dem Tagesraster */}
      {(conflicts.length > 0 || openAltProposals.length > 0) && (
        <Button
          variant="soft"
          tone={conflicts.length > 0 ? "danger" : "warning"}
          size="sm"
          onClick={() => setShowConflictModal(true)}
          className="mx-4 mb-2 justify-between"
        >
          <span className="text-xs font-bold flex items-center gap-2">
            <AlertTriangle size={14} aria-hidden="true" />
            {conflicts.length > 0
              ? t('calendar.conflictPill', { count: conflicts.length })
              : t('calendar.altPill', { count: openAltProposals.length })}
          </span>
          <ChevronRight className="rtl-mirror" size={14} aria-hidden="true" />
        </Button>
      )}

      {/* Content — die Fläche ist zugleich die Wisch-Fläche (5.68): waagerecht
          streichen blättert in der Zeit, genau einen Schritt wie die Pfeile im
          Kopf, und über dieselbe `navigate()`. Die Pfeile bleiben; die Geste ist
          eine Abkürzung, nie der einzige Weg (R5). Senkrechtes Scrollen bleibt
          unangetastet — der Baustein setzt kein `touch-action`. */}
      {view === "alltag" ? (
        <SwipeArea className="flex-1 min-h-0 flex flex-col" onSwipe={navigate} isBlocked={() => swipeBlockedByDialogRef.current || dayDialogOpenRef.current}>
        <DayView
          onDialogOpenChange={handleDayDialogOpenChange}
          onOpenEvent={openDetail}
          day={alltagDay}
          miniChatDeepLink={miniChatDeepLink}
          onMiniChatDeepLinkConsumed={onMiniChatDeepLinkConsumed}
          onOpenContainerChat={onOpenContainerChat}
          onOpenSpaceTasks={onOpenSpaceTasks}
          onCreateTask={() => openNewTaskForm()}
          onCreateEvent={() => openNewEventForm()}
          onCreateList={() => openNewListForm()}
          onCreateTaskList={handleCreateList}
          onCreateTimeBlock={openTimeBlockCreator}
          openTaskId={pendingOpenTaskId}
          onOpenTaskConsumed={() => setPendingOpenTaskId(null)}
          openListId={pendingOpenListId}
          onOpenListConsumed={() => setPendingOpenListId(null)}
        />
        </SwipeArea>
      ) : view === "days" ? (
        // 648: px-2 gibt links wie rechts denselben schmalen Rand; das Tage-Raster füllt
        // die Fensterbreite symmetrisch. Die Stunden-Labels liegen als Overlay über der
        // linken Kante (kein reservierter Gutter-Platz), darum sitzen die Spalten links
        // so eng am Rand wie rechts.
        <SwipeArea
          className="flex-1 min-h-0 px-2 pb-4 flex flex-col"
          onSwipe={navigate}
          isBlocked={() => eventDragActiveRef.current || swipeBlockedByDialogRef.current}
        >
          {/* 1085 — Zieh-Fläche für Termin-Verschiebung im Zeitraster */}
          <DragArea
            activation={eventDragActivation}
            onDragStart={handleEventDragStart}
            onDragMove={handleEventDragMove}
            onDragEnd={handleEventDragEnd}
            onDragCancel={() => { eventDragActiveRef.current = false; setDragOverDate(null); setDragHoverSlot(null); }}
          >
            <DaysView
              anchor={daysAnchor}
              config={daysConfig}
              todayStr={todayStr}
              eventsMap={eventsMap}
              birthdaysMap={birthdaysMap}
              timeBlocks={timeBlocks}
              onSelectEvent={openDetail}
              onSelectBirthday={(bd) => setBirthdayManager({ defaultOpenId: bd.id })}
              onClickFreeSlot={(dateStr, startMin) => {
                const hour = Math.floor(startMin / 60);
                const roundedTime = `${String(hour).padStart(2, "0")}:00`;
                setSelectedDate(new Date(dateStr + "T00:00:00"));
                if (proposesToGuardian) {
                  setProposalFormDefaults({ date: dateStr, startTime: roundedTime });
                  setShowProposalForm(true);
                } else {
                  setFormDefaultStartTime(roundedTime);
                  setFormDefaultDate(dateStr);
                  setEditingEvent(null);
                  setShowForm(true);
                }
              }}
              dragOverDate={dragOverDate}
              dragHoverSlot={dragHoverSlot}
            />
          </DragArea>
        </SwipeArea>
      ) : (
        <SwipeArea className="flex-1 min-h-0 overflow-y-auto px-4 pb-4" onSwipe={navigate} isBlocked={() => swipeBlockedByDialogRef.current}>
          <MonthView
            date={selectedDate}
            todayStr={todayStr}
            eventsMap={eventsMap}
            birthdaysMap={birthdaysMap}
            onSelectDate={(d) => switchToDayView(d)}
            onSelectBirthday={(bd) => setBirthdayManager({ defaultOpenId: bd.id })}
          />
        </SwipeArea>
      )}

      {/* Event Form Modal */}
      <AnimatePresence>
        {showForm && (
          <EventFormModal
            initial={editingEvent}
            isDuplicate={duplicating}
            instanceDate={editingInstanceDate}
            defaultDate={formDefaultDate ?? toDateStr(selectedDate)}
            defaultStartTime={formDefaultStartTime}
            defaultInviteeIds={formDefaultInvitees}
            defaultIncludeSelf={formDefaultIncludeSelf}
            onSave={addOrUpdateEvent}
            onClose={() => { setShowForm(false); setEditingEvent(null); setEditingInstanceDate(null); setFormDefaultStartTime(undefined); setFormDefaultDate(undefined); setFormDefaultInvitees(undefined); setFormDefaultIncludeSelf(undefined); setDuplicating(false); }}
            timeBlocks={timeBlocks}
            onUpdateTimeBlocks={(blocks) => persistTimeBlocks(blocks)}
          />
        )}
      </AnimatePresence>

      {/* Neue Aufgabe — direkte Erstellungs-Maske (Forgejo #53) */}
      {showNewTask && (() => {
        const identity = loadIdentity();
        const myDeviceId = identity?.deviceId ?? "";
        const lists = loadTaskLists();
        const allTasks = loadTasks();
        // Eine Zeile je MENSCH, nicht je Gerät (1967b) — die Aufgabe meint den
        // Menschen, so wie der Termin seit 1645k. `samePerson` reist mit, weil
        // eine ältere Auswahl noch eine Geschwister-Kennung tragen kann.
        const people = contactPersonRows();
        const contacts: ContactPickerEntry[] = people.rows.map((c) => ({
          deviceId: c.deviceId,
          // `displayName` wird als Mitglieds-Name gespeichert/verschickt (ohne
          // Spitznamen), `label` ist die reine Anzeige (mit Spitzname, 732).
          displayName: pickerName(c.deviceId, c.displayName),
          label: pickerLabel(c.deviceId, c.displayName),
        }));
        const today = toDateStr(new Date());
        const defaultDue = alltagDay && alltagDay !== today ? alltagDay : undefined;
        return (
          <TaskEditorModal
            initial={null}
            defaultDueDate={defaultDue}
            defaultInvitedMemberIds={taskDefaultMembers}
            defaultIncludeSelf={formDefaultIncludeSelf}
            lists={lists}
            timeBlocks={timeBlocks}
            myDeviceId={myDeviceId}
            contacts={contacts}
            samePerson={people.samePerson}
            allTasks={allTasks}
            calendarEvents={events}
            onCreateBlockerTask={handleCreateBlockerTask}
            onCreateTaskList={handleCreateList}
            onCreateTimeBlock={openTimeBlockCreator}
            onSave={(patch) => { handleCreateTask(patch); setShowNewTask(false); setTaskDefaultMembers(undefined); setFormDefaultIncludeSelf(undefined); }}
            onClose={() => { setShowNewTask(false); setTaskDefaultMembers(undefined); setFormDefaultIncludeSelf(undefined); }}
          />
        );
      })()}

      {/* Neue Liste — direkte Erstellungs-Maske (Forgejo #53) */}
      {showNewList && (() => {
        const identity = loadIdentity();
        const myDeviceId = identity?.deviceId ?? "";
        // Eine Zeile je MENSCH, nicht je Gerät (1967b) — die Aufgabe meint den
        // Menschen, so wie der Termin seit 1645k. `samePerson` reist mit, weil
        // eine ältere Auswahl noch eine Geschwister-Kennung tragen kann.
        const people = contactPersonRows();
        const contacts: ContactPickerEntry[] = people.rows.map((c) => ({
          deviceId: c.deviceId,
          // `displayName` wird als Mitglieds-Name gespeichert/verschickt (ohne
          // Spitznamen), `label` ist die reine Anzeige (mit Spitzname, 732).
          displayName: pickerName(c.deviceId, c.displayName),
          label: pickerLabel(c.deviceId, c.displayName),
        }));
        return (
          <TaskListEditorModal
            initial={null}
            defaultInvitedMemberIds={listDefaultMembers}
            defaultIncludeSelf={formDefaultIncludeSelf}
            myDeviceId={myDeviceId}
            contacts={contacts}
            samePerson={people.samePerson}
            onSave={(patch) => { handleCreateList(patch); setShowNewList(false); setListDefaultMembers(undefined); setFormDefaultIncludeSelf(undefined); }}
            onClose={() => { setShowNewList(false); setListDefaultMembers(undefined); setFormDefaultIncludeSelf(undefined); }}
          />
        );
      })()}

      {/* 1085 — Recurrence-Scope-Dialog nach Drag-Drop einer Serien-Instanz */}
      <BottomSheet
        open={!!pendingDragMove}
        onClose={() => setPendingDragMove(null)}
        className="max-w-lg mx-auto"
      >
        <div className="p-6">
          <div className="flex items-center justify-between mb-4">
            <DialogTitle className="text-lg font-bold">{t('calendar.dragMovePrompt')}</DialogTitle>
            <Button variant="ghost" size="icon" onClick={() => setPendingDragMove(null)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></Button>
          </div>
          <p className="text-sm text-fg-muted mb-5">{t('calendar.recurEditPromptHint')}</p>
          <div className="flex flex-col gap-2">
            <button
              onClick={() => applyDragMoveWithScope('one')}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeOne')}
            </button>
            <button
              onClick={() => applyDragMoveWithScope('future')}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeFuture')}
            </button>
            <button
              onClick={() => applyDragMoveWithScope('all')}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeAll')}
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Time Block Editor Modal */}
      <AnimatePresence>
        {blockEditor && (
          <TimeBlockEditor
            blocks={timeBlocks}
            onSave={handleBlockEditorSave}
            layer={blockEditor.stacked ? "stacked" : undefined}
            onClose={() => {
              blockCreatedRef.current = null;
              lastCreatedBlockRef.current = null;
              setBlockEditor(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* Birthday Manager Sheet (1148e) — merged Form + Detail */}
      <AnimatePresence>
        {birthdayManager && (
          <BirthdayManagerSheet
            birthdays={birthdays}
            defaultOpenId={birthdayManager.defaultOpenId}
            onSave={saveBirthdayEntry}
            onSaveBatch={saveBirthdayBatch}
            onDelete={deleteBirthday}
            onClose={() => setBirthdayManager(null)}
          />
        )}
      </AnimatePresence>

      {/* 1080a — Slot-Request: Sender-Form */}
      {showSlotRequestForm && (
        <SlotRequestForm
          presetRecipient={slotFormPreset}
          outboxTotal={slotOutbox.length}
          outboxPendingCount={slotOutbox.filter((o) => o.status === 'pending').length}
          onOpenOutbox={() => {
            setShowSlotRequestForm(false);
            setSlotFormPreset(null);
            setShowSlotRequestManager(true);
          }}
          onClose={() => { setShowSlotRequestForm(false); setSlotFormPreset(null); }}
        />
      )}

      {/* 1080a — Slot-Request: Empfangs-Modal (Slot-Picker) */}
      {activeSlotPicker && (
        <SlotPickerModal
          requestId={activeSlotPicker.requestId}
          peerDeviceId={activeSlotPicker.peerDeviceId}
          peerName={activeSlotPicker.peerName}
          candidates={activeSlotPicker.candidates}
          note={activeSlotPicker.note}
          allowCounter={activeSlotPicker.allowCounter}
          timeBlocks={timeBlocks}
          allEvents={slotPickerEvents}
          initialCounterMode={activeSlotPicker.initialCounterMode}
          onResponded={(kind, slot) => {
            // 172e — Status im richtigen Store persistieren. Ein eigener
            // Gegenvorschlag setzt counterFromMe=true (warten auf Gegenseite).
            const status = kind === "accept" ? "accepted" : kind === "decline" ? "declined" : "countered";
            const counterFromMe = kind === "counter" ? true : undefined;
            if (activeSlotPicker.source === "inbox") {
              updateSlotRequestStatus(activeSlotPicker.requestId, status, slot, counterFromMe);
            } else {
              updateSlotOutboxStatus(activeSlotPicker.requestId, status, slot, undefined, counterFromMe);
            }
          }}
          onClose={() => {
            setActiveSlotPicker(null);
            setSlotRequests(loadSlotRequests());
            setSlotOutbox(loadSlotOutbox());
          }}
        />
      )}

      {/* 1148f — Termin-Anfragen-Manager (kombiniert Inbox + Outbox) */}
      {showSlotRequestManager && (
        <SlotRequestManagerSheet
          inbox={slotRequests}
          outbox={slotOutbox}
          onRespondIncoming={(request, mode) => {
            setShowSlotRequestManager(false);
            // Bei einem offenen Gegenvorschlag der Gegenseite steht nur der eine
            // vorgeschlagene Slot zur Wahl, sonst die ursprünglichen Kandidaten.
            const isCounter = request.status === "countered" && request.counterFromMe === false;
            const candidates = isCounter && request.resolvedSlot ? [request.resolvedSlot] : request.candidates;
            setActiveSlotPicker({
              requestId: request.requestId,
              peerDeviceId: request.requesterDeviceId,
              // 1187: der mitgereiste Name kann die Kennung oder leer sein.
              peerName: pickerLabel(request.requesterDeviceId, request.requesterName),
              candidates,
              note: request.note,
              allowCounter: request.allowCounter !== false,
              initialCounterMode: mode === "counter",
              source: "inbox",
            });
          }}
          onRespondOutgoing={(entry, mode) => {
            setShowSlotRequestManager(false);
            // Reaktion auf einen Gegenvorschlag des Empfängers (Ping-Pong): nur
            // der vorgeschlagene Slot steht zur Wahl.
            const candidates = entry.responseSlot ? [entry.responseSlot] : entry.candidates;
            setActiveSlotPicker({
              requestId: entry.requestId,
              peerDeviceId: entry.recipientDeviceId,
              peerName: pickerLabel(entry.recipientDeviceId, entry.recipientName),
              candidates,
              note: entry.note,
              allowCounter: entry.allowCounter !== false,
              initialCounterMode: mode === "counter",
              source: "outbox",
            });
          }}
          onOpenNewRequest={() => {
            setShowSlotRequestManager(false);
            setSlotFormPreset(null);
            setShowSlotRequestForm(true);
          }}
          onChanged={() => {
            setSlotRequests(loadSlotRequests());
            setSlotOutbox(loadSlotOutbox());
          }}
          onRemoveIncoming={(requestId) => {
            removeSlotRequest(requestId);
            setSlotRequests(loadSlotRequests());
          }}
          onRemoveOutgoing={(requestId) => {
            removeSlotOutboxEntry(requestId);
            setSlotOutbox(loadSlotOutbox());
          }}
          onClose={() => setShowSlotRequestManager(false)}
        />
      )}

      {/* 5.61 — Kochbuch-Manager (Rezepte verwalten) */}
      {showCookbook && (
        <CookbookManager onClose={() => setShowCookbook(false)} />
      )}

      {/* 5.62 — Einkaufslisten-Manager */}
      {showShopping && (
        <ShoppingListManager onClose={() => setShowShopping(false)} />
      )}

      {/* 5.65 — Gesamt-Listen (842): Vollbild-Überblick über ALLE Termine /
          Aufgaben / Listen. Antippen schließt den Überblick und führt zum
          Eintrag (Termin-Detail bzw. Bearbeiten-Maske über den DayView-Deep-
          Link); der Anlege-Knopf öffnet die jeweilige Erstellungs-Maske. */}
      {overview === "events" && (
        <EventsOverviewSheet
          events={events}
          onOpenEvent={(ev) => { setOverview(null); openDetail(ev); }}
          onCreateEvent={() => { setOverview(null); openNewEventForm(); }}
          onClose={() => setOverview(null)}
        />
      )}
      {overview === "tasks" && (
        <TasksOverviewSheet
          onOpenTask={(task) => { setOverview(null); setView("alltag"); setPendingOpenTaskId(task.id); }}
          onCreateTask={() => { setOverview(null); openNewTaskForm(); }}
          onClose={() => setOverview(null)}
        />
      )}
      {overview === "lists" && (
        <ListsOverviewSheet
          onOpenList={(list) => { setOverview(null); setView("alltag"); setPendingOpenListId(list.id); }}
          onCreateList={() => { setOverview(null); openNewListForm(); }}
          onClose={() => setOverview(null)}
        />
      )}

      {/* 1190 — Kind: Termin-Vorschlag-Form */}
      <AnimatePresence>
        {showProposalForm && (
          <ProposalFormModal
            defaultDate={proposalFormDefaults.date ?? toDateStr(selectedDate)}
            defaultStartTime={proposalFormDefaults.startTime}
            outbox={proposalOutbox}
            onSubmit={submitProposal}
            onClose={() => { setShowProposalForm(false); setProposalFormDefaults({}); }}
          />
        )}
      </AnimatePresence>

      {/* 1190 — Verwalter: Vorschlags-Inbox */}
      <AnimatePresence>
        {showProposalInbox && (
          <ProposalsInboxModal
            inbox={proposalInbox.filter((p) => !p.resolved)}
            onApprove={(entry) => respondToProposal(entry, true)}
            onDecline={(entry, note) => respondToProposal(entry, false, note)}
            onClose={() => setShowProposalInbox(false)}
          />
        )}
      </AnimatePresence>

      {/* Konflikt-Management Modal (Welle D / 1080b) */}
      <AnimatePresence>
        {showConflictModal && (
          <ConflictModal
            conflicts={conflicts}
            altProposals={openAltProposals}
            altApplyState={(prop) => altApplyState(eventsRef.current, prop)}
            onAccept={(c) => dismissConflict(c)}
            onIgnore={(c) => dismissConflict(c)}
            onDecline={(c, target) => {
              // 1988: the invited appointment's answer goes by the bare id (`declineConflictEvent`).
              if (declineConflictEvent(target, loadIdentity()?.deviceId, generateId) === 'answer') {
                setInvitations(loadInvitations());
              }
              dismissConflict(c);
            }}
            onPropose={(c, target, alt) => {
              const myDeviceId = loadIdentity()?.deviceId;
              const ev = target;
              // Audit P6-5: nur eine Einladung bekommt eine Alternative — an
              // ihren Organizer. Den eigenen Termin verschiebt man selbst.
              const targetDeviceId = ev.organizerDeviceId && ev.organizerDeviceId !== myDeviceId
                ? ev.organizerDeviceId
                : undefined;
              if (targetDeviceId) {
                window.dispatchEvent(new CustomEvent('aregoland-send-event-alternative-proposal', {
                  detail: {
                    targetDeviceId,
                    // 1988: bare id — the organizer files the appointment without `invite-`.
                    eventId: ev.id.replace("invite-", ""),
                    proposalId: generateId(),
                    kind: 'counter',
                    counterDate: alt.date,
                    counterStartTime: alt.startTime,
                    counterDurationMinutes: alt.durationMinutes,
                    // Audit P6-3: bei einer Serie das Vorkommen, um das der
                    // Konflikt ging — der Organizer verschiebt nur dieses.
                    ...(ev.rrule ? { occurrenceDate: (ev as DisplayEvent).segment?.instanceDate ?? ev.date } : {}),
                    note: alt.note,
                  },
                }));
              }
              dismissConflict(c);
            }}
            onApplyIncomingAlt={(prop) => {
              // Organizer-Seite: Vorschlag eines Eingeladenen übernehmen → den
              // eigenen Termin verschieben. Was nicht passt, bietet das Modal
              // gar nicht an (`altApplyState`); hier dieselbe Frage am Stand.
              const prev = eventsRef.current;
              if (prop.kind !== 'counter' || !prop.counterDate || !prop.counterStartTime
                || altApplyState(prev, prop) !== 'ok') {
                return;
              }
              const master = prev.find((e) => e.id === prop.eventId)!;
              const moved: CalendarEvent = {
                ...master,
                date: prop.counterDate,
                // Die Spanne wandert mit (Audit P6-3) — vorher blieb das
                // Bis-Datum stehen und ein Mehrtages-Termin schrumpfte.
                endDate: shiftEndDate(master, prop.counterDate),
                startTime: prop.counterStartTime,
                ...(prop.counterDurationMinutes
                  ? { duration: 'custom' as const, customDurationMinutes: prop.counterDurationMinutes }
                  : {}),
              };
              // Speichern, Sync, Erinnerung und die Eingeladenen laufen über
              // den einen Speicher-Weg. Eine Serie verschiebt NUR das Vorkommen
              // des Vorschlags (Audit P6-3: vorher rückte die ganze Serie, die
              // früheren Vorkommen verschwanden für alle Eingeladenen).
              if (master.rrule && prop.occurrenceDate) {
                addOrUpdateEvent(
                  { ...moved, rrule: undefined, exdates: undefined },
                  { scope: 'one', instanceDate: prop.occurrenceDate, originalMasterId: master.id },
                );
              } else {
                addOrUpdateEvent(moved);
              }
              resolveAlternativeProposal(prop.proposalId);
            }}
            onDismissIncomingAlt={(prop) => resolveAlternativeProposal(prop.proposalId)}
            onClose={() => setShowConflictModal(false)}
          />
        )}
      </AnimatePresence>

      {/* 2076 — the Nachklang card of a cancelled appointment. It closes by
          itself once the cancellation is over there: the echo is gone then. */}
      <AnimatePresence>
        {withdrawnDetail && (
          <WithdrawnEventModal echo={withdrawnDetail} onClose={() => setWithdrawnDetailId(null)} />
        )}
      </AnimatePresence>

      {/* Event Detail Modal */}
      <AnimatePresence>
        {detailEvent && (
          <EventDetailModal
            event={detailEvent}
            instanceDate={detailInstanceDate}
            myRsvp={invitations.find((i) => `invite-${i.eventId}` === detailEvent.id)?.myStatus}
            onClose={() => { setDetailEvent(null); setDetailInstanceDate(null); }}
            onEdit={() => {
              setEditingEvent(detailEvent);
              setDuplicating(false);
              // Das Vorkommen, nicht der angetippte Tag einer mehrtägigen
              // Instanz (2944b #22) — die Maske zeigt sonst einen verkürzten Termin.
              setEditingInstanceDate(detailInstanceDate ? occurrenceStartOf(detailEvent, detailInstanceDate) : null);
              setDetailEvent(null);
              setDetailInstanceDate(null);
              setFormDefaultStartTime(undefined);
              setShowForm(true);
            }}
            onDuplicate={() => {
              // Kopie als neuer Termin: frische ID → Speichern legt an statt zu
              // aktualisieren. Eingeladene bleiben vorausgewählt, aber mit Status
              // „pending" (es ist eine neue Einladung); im Form abwählbar.
              const me = loadIdentity()?.deviceId;
              const copy: CalendarEvent = {
                ...detailEvent,
                id: generateId(),
                title: `${detailEvent.title} ${t('calendar.copySuffix')}`,
                organizerDeviceId: me || detailEvent.organizerDeviceId,
                invitees: detailEvent.invitees?.map((inv) => ({ ...inv, status: "pending" as InviteStatus })),
              };
              setEditingEvent(copy);
              setDuplicating(true);
              setEditingInstanceDate(null);
              setDetailEvent(null);
              setDetailInstanceDate(null);
              setFormDefaultStartTime(undefined);
              setShowForm(true);
            }}
            onDelete={(scope) => deleteEvent(detailEvent.id, scope ? { scope, instanceDate: detailInstanceDate ?? undefined } : undefined)}
            onSkipDay={(date) => {
              setDayExcluded(detailEvent.id, date, true);
              setDetailEvent(null);
              setDetailInstanceDate(null);
            }}
            onRestoreDay={(date) => {
              setDayExcluded(detailEvent.id, date, false);
              // Der Dialog bleibt offen, aber mit frischem Stand — sonst stünde
              // der wieder aufgenommene Tag weiter als ausgefallen darin.
              setDetailEvent((prev) => (prev ? {
                ...prev,
                exdates: (prev.exdates ?? []).filter((d) => d !== date),
                skipDays: (prev.skipDays ?? []).filter((d) => d !== date),
              } : prev));
            }}
            onRsvp={(eventId, status) => {
              // Store + answer to the organizer (1988: one way for every answer).
              answerInvitation(eventId, status);
              setInvitations(loadInvitations());
              // 1834 (0.1.68): die Karte bleibt nach dem Antippen OFFEN — die Zeile
              // unter der Antwort-Reihe zeigt an Ort und Stelle erst die Uhr, dann
              // den Haken. Eine Karte, die sich im Augenblick der Antwort schließt,
              // zeigt den Zustand niemandem.
            }}
            onKeepRevoked={(eventId) => {
              keepRevokedInvitation(eventId);
              setInvitations(loadInvitations());
              reloadEvents();
              setDetailEvent(null);
              setDetailInstanceDate(null);
            }}
            onDeleteRevoked={(eventId) => {
              deleteRevokedInvitation(eventId);
              setInvitations(loadInvitations());
              setDetailEvent(null);
              setDetailInstanceDate(null);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Month View ───────────────────────────────────────────────────────────────

/** Support #71 — Monats-Tageszelle nach Termin-Uhrzeit ordnen (wie die
 *  Tagesansicht), NICHT nach Anlege-/Einfügereihenfolge. Getimte Termine zuerst
 *  aufsteigend nach `startTime`; Allday zuletzt in ihrer stabilen Einfüge-
 *  reihenfolge — hält das bewusste „Done-/Room-Tasks hinter den echten Terminen"
 *  aus dem eventsMap-Merge (siehe dort) erhalten. Kopiert, mutiert eventsMap nicht. */
/**
 * React-Schlüssel einer Anzeige-Kopie (5.4.4). Ein Termin über Mitternacht
 * liegt an einem Tag mit ZWEI Stücken (00–06 und 20–24) — beide tragen dieselbe
 * Termin-Kennung, brauchen aber eigene Schlüssel.
 */
function displayKey(ev: DisplayEvent): string {
  return ev.segment ? `${ev.id}@${ev.segment.date}#${ev.segment.startMin}` : ev.id;
}

/** Ein Eintrag je Termin und Tag — für Ansichten, die nur den Titel zeigen.
 *  Zwei Zeilen „Nachtschicht" am selben Tag wären dort nur Lärm. */
function oncePerEvent(evs: DisplayEvent[]): DisplayEvent[] {
  const seen = new Set<string>();
  return evs.filter((ev) => (seen.has(ev.id) ? false : (seen.add(ev.id), true)));
}

function sortMonthCellEvents(evs: DisplayEvent[]): DisplayEvent[] {
  return oncePerEvent([...evs]).sort((a, b) => {
    const aAll = a.duration === 'allday';
    const bAll = b.duration === 'allday';
    if (aAll !== bAll) return aAll ? 1 : -1;
    if (aAll && bAll) return 0; // stabile Einfügereihenfolge unter Allday-Terminen
    return a.startTime.localeCompare(b.startTime);
  });
}

/** Height of the date number label area (px). */
const MONTH_DATE_H = 18;
/** Height of one event/birthday pill including gap (px). Pills are pinned to
 *  `h-4` (16px) and the column uses `gap-0.5` (2px) → 18px. Keep in sync. */
const MONTH_EVENT_H = 18;
/** Height of the "+X more" overflow label (px). */
const MONTH_OVERFLOW_H = 14;
/** Cell vertical padding (px). */
const MONTH_CELL_PAD = 4;

function MonthView({
  date, todayStr, eventsMap, birthdaysMap, onSelectDate, onSelectBirthday,
}: {
  date: Date; todayStr: string;
  eventsMap: Map<string, DisplayEvent[]>;
  birthdaysMap: Map<string, CalendarBirthday[]>;
  onSelectDate: (d: Date) => void;
  onSelectBirthday: (bd: CalendarBirthday) => void;
}) {
  const { t, i18n } = useTranslation();
  const WEEKDAYS_SHORT = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  const grid = useMemo(() => getMonthGrid(date.getFullYear(), date.getMonth()), [date]);

  // Measure row height to compute max visible events
  const rowRef = useRef<HTMLDivElement>(null);
  const rowHeight = useElementHeight(rowRef);

  // 309c — Pill-Budget der Tageszelle. `slotsFit` = wie viele Pills ganz ohne
  // "+X mehr"-Label passen, `slotsWithOverflow` = wie viele bei reserviertem
  // Label-Platz passen. Geburtstags-Pills zählen mit ins Budget (siehe unten),
  // damit sie zusammen mit Terminen nicht über die Zelle hinauslaufen.
  const { slotsFit, slotsWithOverflow } = useMemo(() => {
    if (rowHeight <= 0) return { slotsFit: 2, slotsWithOverflow: 2 }; // fallback before measurement
    const available = rowHeight - MONTH_CELL_PAD - MONTH_DATE_H;
    if (available <= 0) return { slotsFit: 0, slotsWithOverflow: 0 };
    return {
      slotsFit: Math.max(0, Math.floor(available / MONTH_EVENT_H)),
      slotsWithOverflow: Math.max(0, Math.floor((available - MONTH_OVERFLOW_H) / MONTH_EVENT_H)),
    };
  }, [rowHeight]);

  return (
    <div className="flex flex-col h-full">
      {/* Weekday headers */}
      <div className="grid grid-cols-7 mb-1">
        {WEEKDAYS_SHORT.map((wd) => (
          <div key={wd} className="text-center text-[11px] font-bold text-fg-muted py-1">{wd}</div>
        ))}
      </div>
      {/* Days */}
      {grid.map((row, ri) => (
        <div key={ri} ref={ri === 0 ? rowRef : undefined} className="grid grid-cols-7 gap-px flex-1 min-w-[44px]">
          {row.map((cell, ci) => {
            if (!cell) return <div key={ci} />;
            const ds = toDateStr(cell);
            const isToday = ds === todayStr;
            const dayEvents = sortMonthCellEvents(eventsMap.get(ds) ?? []);
            const dayBirthdays = birthdaysMap.get(ds) ?? [];
            const hasBirthday = dayBirthdays.length > 0;
            // 309c — Budget über Geburtstage UND Termine zusammen rechnen.
            // Geburtstage zuerst (wichtiger Indikator), dann Termine auffüllen,
            // Rest landet im "+X mehr"-Label.
            const totalItems = dayBirthdays.length + dayEvents.length;
            const allFit = totalItems <= slotsFit;
            const cap = allFit ? totalItems : Math.max(1, slotsWithOverflow);
            const visibleBirthdays = dayBirthdays.slice(0, cap);
            const eventCap = Math.max(0, cap - visibleBirthdays.length);
            const visible = dayEvents.slice(0, eventCap);
            const overflow = totalItems - visibleBirthdays.length - visible.length;
            // Kein Knopf im Knopf: die Zelle ist ein Behälter, der Tipp auf den
            // Tag läuft über einen eigenen Knopf, der die ganze Zelle deckt; die
            // Geburtstags-Pillen sind eigene Knöpfe DARÜBER (Geschwister, nicht
            // verschachtelt). Der Rest des Inhalts lässt den Zeiger durch.
            return (
              <div
                key={ci}
                className={`flex flex-col items-stretch p-0.5 rounded-lg transition-colors relative ${
                  isToday ? "bg-accent-soft ring-1 ring-accent"
                    : hasBirthday ? "bg-icon-pink-soft" : "hover:bg-surface"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectDate(cell)}
                  aria-label={cell.toLocaleDateString(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' })}
                  aria-current={isToday ? "date" : undefined}
                  className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
                <span aria-hidden="true" className={`pointer-events-none text-[11px] font-bold text-center mb-0.5 ${isToday ? "text-accent" : hasBirthday ? "text-icon-pink" : "text-fg-muted"}`}>
                  {cell.getDate()}
                </span>
                <div className="pointer-events-none flex flex-col gap-0.5 flex-1 min-w-0">
                  {visibleBirthdays.map((bd) => {
                    const pillClass = birthdayPillClass(bd.color);
                    return (
                      <button
                        type="button"
                        key={`bd-${bd.id}`}
                        onClick={() => onSelectBirthday(bd)}
                        className={`${pillClass} pointer-events-auto relative border rounded px-1 h-4 flex items-center truncate text-[11px] leading-none font-semibold text-start cursor-pointer hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                      >
                        <span className="truncate">{bd.name}</span>
                      </button>
                    );
                  })}
                  {visible.map((ev) => {
                    if (ev.withdrawal) {
                      return (
                        <div
                          key={displayKey(ev)}
                          className={`${WITHDRAWN_PILL_BG} rounded px-1 h-4 truncate text-[11px] leading-none font-semibold text-fg flex items-center gap-1 min-w-0`}
                        >
                          <WithdrawnSign state={ev.withdrawal} size={10} />
                          <span className="sr-only">{withdrawnPillLabel(t, ev)}</span>
                          <span className="truncate line-through" aria-hidden="true">{ev.title}</span>
                        </div>
                      );
                    }
                    const isRoomTask = isRoomTaskEventId(ev.id);
                    const isDoneTask = isDoneTaskEventId(ev.id);
                    const childParsed = parseRoomTaskChildEventId(ev.id);
                    const childName = childParsed ? getChildDisplayName(childParsed.childId) : null;
                    return (
                      <div
                        key={displayKey(ev)}
                        className={`${colorBgClass(ev.color)} rounded px-1 h-4 truncate text-[11px] leading-none font-semibold text-white flex items-center gap-1 min-w-0 ${isDoneTask ? "opacity-60" : ""}`}
                       
                        title={childName ? t('calendar.roomTaskChildTitle', { name: childName, title: ev.title }) : undefined}
                      >
                        {(isRoomTask || childParsed) && (
                          <ClipboardCheck
                            size={10}
                            className="shrink-0 opacity-90"
                            aria-hidden="true"
                          />
                        )}
                        {/* Forgejo #63 — erledigte Aufgabe am Erledigungstag: Haken + Durchstreichung, gedämpft */}
                        {isDoneTask && (
                          <Check size={10} className="shrink-0" aria-hidden="true" />
                        )}
                        {/* 1101a: nie die rohe Kind-ID als Name — Platzhalter statt Kennung. */}
                        {childParsed && (
                          <ChildAvatarPill name={childName ?? t("menschen.unknownLabel")} />
                        )}
                        <span className={`truncate ${isDoneTask ? "line-through" : ""}`}>
                          {isDoneTask && <span className="sr-only">{t('calendar.doneTaskSr')} </span>}
                          {ev.title}
                        </span>
                      </div>
                    );
                  })}
                  {overflow > 0 && (
                    <span className="text-[10px] text-fg-muted font-bold text-center leading-none">
                      {t('calendar.moreEvents', { count: overflow })}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ── Days View (replaces old Week View) ──────────────────────────────────────

/** 1085 — Tagsspalte als Ablege-Fläche, damit der ganze Bereich Drop-Ziel ist und die Zeiger-Y-Berechnung über `over.rect` läuft. */
function DroppableDayColumn({
  dateStr, isToday, children, dragOverActive, windowStartMin, windowEndMin,
}: {
  dateStr: string;
  isToday: boolean;
  children: React.ReactNode;
  dragOverActive: boolean;
  /** Aufgabe 482 — sichtbares Stunden-Fenster, damit der Drop-Handler linear
   * auf dieselbe Raster-Position snappt wie die DayTimeColumn darstellt. */
  windowStartMin: number;
  windowEndMin: number;
}) {
  const { setNodeRef } = useDropTarget({ id: `day-col:${dateStr}`, data: { dateStr, windowStartMin, windowEndMin } });
  return (
    <div
      ref={setNodeRef}
      data-day-col={dateStr}
      className={`flex-1 min-w-0 border-e border-line last:border-e-0 min-h-0 transition-colors ${
        dragOverActive ? (isToday ? "bg-accent-soft" : "bg-accent-soft") : ""
      }`}
    >
      {children}
    </div>
  );
}

function DaysView({
  anchor, config, todayStr, eventsMap, birthdaysMap, onSelectEvent, onSelectBirthday, onClickFreeSlot, timeBlocks, dragOverDate, dragHoverSlot,
}: {
  anchor: Date | null;
  config: DaysConfig;
  todayStr: string;
  eventsMap: Map<string, DisplayEvent[]>;
  birthdaysMap: Map<string, CalendarBirthday[]>;
  onSelectEvent: (ev: CalendarEvent) => void;
  onSelectBirthday: (bd: CalendarBirthday) => void;
  onClickFreeSlot?: (dateStr: string, startMin: number, endMin: number) => void;
  timeBlocks?: TimeBlock[];
  /** 1085 — aktuell gehoverte Tagsspalte während Drag */
  dragOverDate?: string | null;
  /** 1085 — gehoverter 15-Min-Slot (relativ zu dragOverDate) */
  dragHoverSlot?: { startMin: number; endMin: number } | null;
}) {
  const { t } = useTranslation();
  const WEEKDAYS_SHORT = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  const MONTHS = t('calendar.months', { returnObjects: true }) as string[];
  const visibleDates = useMemo(
    () => computeRollingDates(anchor ?? new Date(), config.count, config.selectedDays),
    [anchor, config.count, config.selectedDays],
  );

  const gridRef = useRef<HTMLDivElement>(null);
  const gridHeight = useElementHeight(gridRef);

  // Pro sichtbarem Tag: getimte Termine + an diesem Tag geltende Zeitblöcke.
  const perDay = useMemo(() => visibleDates.map((d) => {
    const ds = toDateStr(d);
    const dayEvs = eventsMap.get(ds) ?? [];
    const timed = dayEvs.filter((e) => e.duration !== "allday").sort((a, b) => a.startTime.localeCompare(b.startTime));
    const dayOfWeek = weekdayMon(d);
    // Ausnahme-Tage: entweder steht der Ersatz-Block im Fenster oder gar nichts
    // (5.10.3) — beides entscheidet `blocksOnDate`.
    const dayTbs = timeBlocks ? blocksOnDate(timeBlocks, ds, dayOfWeek) : undefined;
    return { d, ds, isToday: ds === todayStr, timed, dayTbs };
  }), [visibleDates, eventsMap, timeBlocks, todayStr]);

  // Effektives Stunden-Fenster: eingestelltes Fenster, auto-erweitert um alle
  // Termine/Zeitblöcke, die außerhalb liegen (Aufgabe 482, Punkt 2+3). Gilt für
  // alle Spalten gemeinsam, damit eine durchgehende Zeitleiste entsteht.
  const windowMin = useMemo(() => {
    const bounds: { startMin: number; endMin: number }[] = [];
    for (const day of perDay) {
      for (const te of timedEventsOf(day.timed)) bounds.push({ startMin: te.startMin, endMin: te.endMin });
      for (const tb of day.dayTbs ?? []) bounds.push({ startMin: toMinutes(tb.startTime), endMin: toMinutes(tb.endTime) });
    }
    return computeDaysWindow(config.startHour, config.endHour, bounds);
  }, [perDay, config.startHour, config.endHour]);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Horizontal column layout */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Column headers row — 648: kein Gutter-Platzhalter mehr, Spalten volle Breite
            (der Stunden-Label-Overlay liegt erst im Raster darunter). */}
        <div className="shrink-0 flex flex-row">
          {/* Day column headers */}
          {visibleDates.map((d) => {
            const ds = toDateStr(d);
            const isToday = ds === todayStr;
            return (
              <div
                key={ds}
                className={`flex-1 min-w-0 flex flex-col items-center py-1 ${isToday ? "text-accent" : "text-fg-muted"}`}
              >
                <span className="text-[10px] font-medium uppercase">{WEEKDAYS_SHORT[weekdayMon(d)]}</span>
                <span className={`text-sm font-bold leading-tight ${isToday ? "bg-accent text-accent-fg w-7 h-7 rounded-full flex items-center justify-center" : ""}`}>
                  {d.getDate()}
                </span>
              </div>
            );
          })}
        </div>

        {/* Birthday banner row */}
        {visibleDates.some((d) => (birthdaysMap.get(toDateStr(d)) ?? []).length > 0) && (
          <div className="shrink-0 flex flex-row border-b border-icon-pink/30 bg-icon-pink-soft">
            {visibleDates.map((d) => {
              const ds = toDateStr(d);
              const dayBds = birthdaysMap.get(ds) ?? [];
              return (
                <div key={ds} className="flex-1 min-w-0 px-0.5 py-0.5 border-e border-line last:border-e-0">
                  {dayBds.map((bd) => {
                    const age = bd.year && d.getFullYear() >= bd.year ? (d.getFullYear() - bd.year) : null;
                    const pillClass = birthdayPillClass(bd.color);
                    return (
                      <button
                        key={bd.id}
                        type="button"
                        onClick={() => onSelectBirthday(bd)}
                        className={`w-full text-start px-1.5 py-0.5 rounded text-[10px] font-semibold border truncate mb-0.5 cursor-pointer hover:brightness-125 ${pillClass}`}
                      >
                        {bd.name}{age !== null ? ` (${age})` : ''}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        {/* All-day row (if any day has all-day events) */}
        {visibleDates.some((d) => (eventsMap.get(toDateStr(d)) ?? []).some((e) => e.duration === "allday")) && (
          <div className="shrink-0 flex flex-row border-b border-line">
            {visibleDates.map((d) => {
              const ds = toDateStr(d);
              const allDay = (eventsMap.get(ds) ?? []).filter((e) => e.duration === "allday");
              return (
                <div key={ds} className="flex-1 min-w-0 px-0.5 py-0.5 border-e border-line last:border-e-0">
                  {allDay.map((ev) => {
                    if (ev.withdrawal) {
                      return (
                        <button
                          key={displayKey(ev)}
                          onClick={() => onSelectEvent(ev)}
                          className={`w-full text-start px-1.5 py-0.5 rounded text-[10px] font-semibold text-fg truncate ${WITHDRAWN_PILL_BG} mb-0.5 flex items-center gap-1 min-w-0`}
                          aria-label={withdrawnPillLabel(t, ev)}
                        >
                          <WithdrawnSign state={ev.withdrawal} size={11} />
                          <span className="truncate line-through">{ev.title}</span>
                        </button>
                      );
                    }
                    const isRoomTask = isRoomTaskEventId(ev.id);
                    const isDoneTask = isDoneTaskEventId(ev.id);
                    const childParsed = parseRoomTaskChildEventId(ev.id);
                    const childName = childParsed ? getChildDisplayName(childParsed.childId) : null;
                    return (
                      <button
                        key={displayKey(ev)}
                        onClick={() => onSelectEvent(ev)}
                        // Mehrtägig ganztägig (5.4.4/5.26): die Pille läuft über
                        // die Spanne durch — nur an ihrem echten Anfang und Ende
                        // ist die Kante rund, dazwischen stößt sie an die
                        // Nachbarspalte an.
                        className={`w-full text-start px-1.5 py-0.5 rounded text-[10px] font-semibold text-white truncate ${colorBgClass(ev.color)} mb-0.5 flex items-center gap-1 min-w-0 ${isDoneTask ? "opacity-60" : ""} ${ev.segment && !ev.segment.startsHere ? "rounded-s-none" : ""} ${ev.segment && !ev.segment.endsHere ? "rounded-e-none" : ""}`}
                       
                        title={childName ? t('calendar.roomTaskChildTitle', { name: childName, title: ev.title }) : undefined}
                        aria-label={isDoneTask ? t('calendar.doneTaskAria', { title: ev.title }) : undefined}
                      >
                        {(isRoomTask || childParsed) && (
                          <ClipboardCheck
                            size={11}
                            className="shrink-0 opacity-90"
                            aria-hidden="true"
                          />
                        )}
                        {/* Forgejo #63 — erledigte Aufgabe am Erledigungstag: Haken + Durchstreichung, gedämpft */}
                        {isDoneTask && (
                          <Check size={11} className="shrink-0" aria-hidden="true" />
                        )}
                        {/* 1101a: nie die rohe Kind-ID als Name — Platzhalter statt Kennung. */}
                        {childParsed && (
                          <ChildAvatarPill name={childName ?? t("menschen.unknownLabel")} />
                        )}
                        <span className={`truncate ${isDoneTask ? "line-through" : ""}`}>{ev.title}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        {/* Time grid: day columns span die volle Breite; die Stunden-Labels liegen als
            Overlay über der linken Kante (648) — links so eng am Rand wie rechts. Nur
            die Termin-Pillen der ERSTEN Spalte werden um TIME_GUTTER_W eingerückt, damit
            die Uhrzeiten nichts überdecken. */}
        <div ref={gridRef} className="relative flex-1 min-h-0 flex flex-row overflow-hidden">
          {perDay.map(({ ds, isToday, timed, dayTbs }, colIdx) => (
            <DroppableDayColumn
              key={ds}
              dateStr={ds}
              isToday={isToday}
              dragOverActive={dragOverDate === ds}
              windowStartMin={windowMin.startMin}
              windowEndMin={windowMin.endMin}
            >
              <DayTimeColumn
                events={timed}
                onSelectEvent={onSelectEvent}
                onClickFreeSlot={onClickFreeSlot ? (startMin, endMin) => onClickFreeSlot(ds, startMin, endMin) : undefined}
                height={gridHeight}
                windowStartMin={windowMin.startMin}
                windowEndMin={windowMin.endMin}
                density={config.count === 1 ? "normal" : "compact"}
                timeBlocks={dayTbs}
                dateStr={ds}
                dragHoverSlot={dragOverDate === ds ? dragHoverSlot ?? null : null}
                labelInsetPx={colIdx === 0 ? TIME_GUTTER_W : 0}
              />
            </DroppableDayColumn>
          ))}
          <TimeGutter windowStartMin={windowMin.startMin} windowEndMin={windowMin.endMin} height={gridHeight} />
        </div>
      </div>
    </div>
  );
}

// ── Reminder unit helpers ────────────────────────────────────────────────────

type ReminderUnit = 'minutes' | 'hours' | 'days' | 'weeks';

function reminderUnitKey(unit: ReminderUnit): string {
  return `calendar.unit${unit.charAt(0).toUpperCase()}${unit.slice(1)}`;
}

function toCustomReminderMinutes(value: number, unit: ReminderUnit): number {
  switch (unit) {
    case 'minutes': return value;
    case 'hours': return value * 60;
    case 'days': return value * 60 * 24;
    case 'weeks': return value * 60 * 24 * 7;
  }
}

function fromCustomReminderMinutes(minutes: number): { value: number; unit: ReminderUnit } {
  if (minutes >= 10080 && minutes % 10080 === 0) return { value: minutes / 10080, unit: 'weeks' };
  if (minutes >= 1440 && minutes % 1440 === 0) return { value: minutes / 1440, unit: 'days' };
  if (minutes >= 60 && minutes % 60 === 0) return { value: minutes / 60, unit: 'hours' };
  return { value: minutes, unit: 'minutes' };
}

// ── Recurrence unit helpers ─────────────────────────────────────────────────

type RecurrenceUnit = 'days' | 'weeks' | 'months' | 'years';

function recurrenceUnitToFreq(unit: RecurrenceUnit): RecurrenceFreq {
  switch (unit) {
    case 'days': return 'DAILY';
    case 'weeks': return 'WEEKLY';
    case 'months': return 'MONTHLY';
    case 'years': return 'YEARLY';
  }
}

function freqToRecurrenceUnit(freq: RecurrenceFreq): RecurrenceUnit {
  switch (freq) {
    case 'DAILY': return 'days';
    case 'WEEKLY': return 'weeks';
    case 'MONTHLY': return 'months';
    case 'YEARLY': return 'years';
  }
}

function recurrenceUnitKey(unit: RecurrenceUnit): string {
  return `calendar.unit${unit.charAt(0).toUpperCase()}${unit.slice(1)}`;
}

// ── Reminder label helper ───────────────────────────────────────────────────

function reminderSummary(
  reminder: CalendarEvent["reminder"],
  customMinutes: number | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (reminder === "custom") {
    const { value, unit } = fromCustomReminderMinutes(customMinutes || 15);
    return t('calendar.customReminderValue', { value, unit: t(reminderUnitKey(unit)) });
  }
  const found = REMINDERS.find((r) => r.value === reminder);
  return found ? t(found.labelKey) : t('calendar.remNone');
}

function singleReminderLabel(
  r: EventReminder,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (r.preset === 'custom') {
    const { value, unit } = fromCustomReminderMinutes(r.customMinutes || 15);
    return t('calendar.customReminderValue', { value, unit: t(reminderUnitKey(unit)) });
  }
  const found = REMINDERS.find((rem) => rem.value === r.preset);
  return found ? t(found.labelKey) : t('calendar.remNone');
}

function multiReminderSummary(
  reminders: EventReminder[],
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (reminders.length === 0) return t('calendar.remNone');
  if (reminders.length === 1) return singleReminderLabel(reminders[0], t);
  return `${reminders.length} ${t('calendar.remMultiple')}`;
}

const TB_REMINDER_LABELS: Record<string, string> = {
  none: 'calendar.remNone', '5min': 'calendar.tbRem5min', '10min': 'calendar.rem10min',
  '30min': 'calendar.rem30min', '1h': 'calendar.rem1h', custom: 'calendar.remCustom',
};

function tbReminderSummary(
  reminders: TimeBlockReminder[],
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (reminders.length === 0) return t('calendar.remNone');
  if (reminders.length === 1) {
    const r = reminders[0];
    if (r.preset === 'custom') {
      const { value, unit } = fromCustomReminderMinutes(r.customMinutes || 15);
      return t('calendar.customReminderValue', { value, unit: t(reminderUnitKey(unit)) });
    }
    return t(TB_REMINDER_LABELS[r.preset] ?? 'calendar.remNone');
  }
  return `${reminders.length} ${t('calendar.remMultiple')}`;
}

// ── Recurrence label helper ─────────────────────────────────────────────────

function recurrenceSummary(
  recurrence: RecurrenceFreq | "none" | "custom",
  customInterval: number | undefined,
  customUnit: RecurrenceUnit | undefined,
  t: (key: string, opts?: Record<string, unknown>) => string,
  end?: { mode: 'never' | 'count' | 'until'; count: number; until: string },
): string {
  let base: string;
  if (recurrence === "custom" && customInterval && customUnit) {
    base = t('calendar.customRecurrenceValue', { value: customInterval, unit: t(recurrenceUnitKey(customUnit)) });
  } else {
    const found = RECURRENCES.find((r) => r.value === recurrence);
    base = found ? t(found.labelKey) : t('calendar.recurNone');
  }
  if (recurrence === "none" || !end || end.mode === 'never') return base;
  if (end.mode === 'count') return `${base} · ${t('calendar.recurEndAfterValue', { n: Math.max(1, end.count) })}`;
  if (end.mode === 'until' && end.until) {
    const [y, m, d] = end.until.split("-");
    return `${base} · ${t('calendar.recurEndOnValue', { date: `${d}.${m}.${y}` })}`;
  }
  return base;
}

// ── Color/label summary helper ──────────────────────────────────────────────

function colorLabelSummary(
  color: string,
  label: string | undefined,
  t: (key: string) => string,
): string {
  if (label) return label;
  // Derselbe Ton und derselbe Name, die der Farbwähler gerade als gewählt
  // zeigt (0.1.42) — nicht die alte Kalender-Liste, die „violet" & Co. nicht kennt.
  return t(PALETTE_NAME_KEYS[toPaletteTone(color)]);
}

// ── Pill Section Component ──────────────────────────────────────────────────

type PillSection = 'reminder' | 'recurrence' | 'colorLabel' | 'priority';

/**
 * 1158f — Kompakte Kind-Markierung neben einem Kalender-Eintrag im
 * Eltern-Kalender. Zeigt das erste Zeichen des Kind-Namens als Pill —
 * günstig in der schmalen Monatszelle, deutlich genug als „das ist die
 * Aufgabe von [Kind]"-Hinweis.
 */
function ChildAvatarPill({ name }: { name: string }) {
  const initial = name.trim().slice(0, 1).toUpperCase() || '?';
  return (
    <span
      className="shrink-0 inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-icon-violet-solid text-[8px] font-bold text-white"
      aria-hidden="true"
      title={name}
    >
      {initial}
    </span>
  );
}

/**
 * Aufklapper im Termin-Formular (Erinnerung, Wiederholung, Farbe & Etikett).
 * Nur noch eine dünne Hülle um `CollapsibleSection` Variante `inline`
 * (0.1.36) — Pfeil, Auf-/Zu-Geste, `aria-expanded`, die Verbindung zum Inhalt
 * und das 44-px-Tap-Ziel gehören dem Baustein. Eigen bleibt hier allein der
 * Farb-Punkt vor dem Titel (er sagt, welche Farbe der Termin gerade trägt).
 */
function SectionPill({
  label,
  summary,
  isOpen,
  onToggle,
  colorDot,
  children,
}: {
  label: string;
  summary: string;
  isOpen: boolean;
  onToggle: () => void;
  colorDot?: string;
  children: React.ReactNode;
}) {
  return (
    <CollapsibleSection
      variant="inline"
      className="mb-3"
      title={label}
      summary={summary}
      isOpen={isOpen}
      onToggle={onToggle}
      leading={
        colorDot ? (
          <span
            className={`w-3 h-3 rounded-full shrink-0 block ${colorDot.startsWith("#") ? "" : getColor(colorDot).bg}`}
            style={colorDot.startsWith("#") ? { backgroundColor: colorDot } : undefined}
            aria-hidden="true"
          />
        ) : undefined
      }
    >
      <div className="px-1">{children}</div>
    </CollapsibleSection>
  );
}

// ── Event Form Modal ─────────────────────────────────────────────────────────

// Exportiert wie `TimeBlockEditor`, damit ein Test (`tests/event-duration.mount.ts`) das
// Formular allein mounten kann — die Verdrahtung Dauer-Feld ↔ „Bis"-Zeit sieht
// man nur am gerenderten Formular, nicht am Code.
export function EventFormModal({
  initial, instanceDate, defaultDate, defaultStartTime, defaultInviteeIds, defaultIncludeSelf, onSave, onClose, timeBlocks, onUpdateTimeBlocks, isDuplicate,
}: {
  initial: CalendarEvent | null;
  instanceDate?: string | null;
  defaultDate: string;
  defaultStartTime?: string;
  /** Vorbelegte Eingeladene beim NEU-Anlegen (z.B. Kreis-Mitglieder) — abwählbar. */
  defaultInviteeIds?: string[];
  /**
   * Vorbelegung für „Ich bin selbst dabei" beim NEU-Anlegen (5.66) — kommt aus
   * der Kreis-Zuweisung, in der ich mich schon ausgetragen habe. Default an.
   */
  defaultIncludeSelf?: boolean;
  onSave: (ev: CalendarEvent, opts?: { scope?: RecurrenceScope; instanceDate?: string; originalMasterId?: string }) => void;
  onClose: () => void;
  timeBlocks?: TimeBlock[];
  onUpdateTimeBlocks?: (blocks: TimeBlock[]) => void;
  /** Termin duplizieren: `initial` ist vorausgefüllte Vorlage, gespeichert wird
   *  ein NEUER Termin (frische ID). Header/Button zeigen „Erstellen", nicht „Bearbeiten". */
  isDuplicate?: boolean;
}) {
  const { t } = useTranslation();
  const defaults = useMemo(() => loadDefaults(), []);

  // Recurrence-Scope-Wahl bei Klick auf eine Instanz einer wiederkehrenden Serie:
  // null = noch nicht gewählt → Vor-Dialog rendern; sonst: 'one'/'future'/'all' bestimmt Save-Verhalten.
  // Auch das ERSTE Vorkommen fragt (2944b #4) — vorher änderte es ohne Frage
  // die ganze Serie.
  const isSeriesInstance = !!(initial?.rrule && instanceDate);
  const [recurrenceScope, setRecurrenceScope] = useState<RecurrenceScope | null>(isSeriesInstance ? null : 'all');

  // Support #91: Bei einem NEUEN Termin überleben Titel und Notiz das Schließen
  // des Formulars und einen Neuaufbau der Oberfläche. Beim Bearbeiten eines
  // bestehenden Termins bewusst nicht — dort steht der Text schon im Termin,
  // und ein wiederhergestellter Entwurf landete später als NEUER Termin.
  const eventDraftKey = initial ? null : "calendar-event";
  const [title, setTitle, clearTitleDraft] = useDraft(
    eventDraftKey ? `${eventDraftKey}-title` : null,
    initial?.title ?? "",
  );
  // Bei Serien-Instanzen: Default-Datum = Klick-Datum (mental „diesen Termin"); bei 'all' setzt der Scope-Picker zurück.
  const [date, setDate] = useState(isSeriesInstance && instanceDate ? instanceDate : (initial?.date ?? defaultDate));
  // Bis-Datum (5.4.4). Ohne Spanne steht hier das Start-Datum — gespeichert wird
  // `endDate` nur, wenn es dahinter liegt, damit ein eintägiger Termin
  // unverändert ohne das Feld auskommt. Bei einer Serien-Instanz wandert die
  // Spanne mit dem angeklickten Vorkommen mit.
  const [endDate, setEndDate] = useState(() => {
    const base = isSeriesInstance && instanceDate ? instanceDate : (initial?.date ?? defaultDate);
    if (!initial?.endDate || initial.endDate <= initial.date) return base;
    return shiftDate(base, daysBetween(initial.date, initial.endDate));
  });
  // Durchgehend statt Tages-Fenster: kommt aus dem .ics-Import (5.19), nicht aus
  // der Bedienung. Beim Bearbeiten unverändert weitergereicht — sonst deutete ein
  // Öffnen+Speichern einen importierten Termin still in ein Tages-Fenster um.
  const spanMode = initial?.spanMode;
  const [startTime, setStartTime] = useState(initial?.startTime ?? defaultStartTime ?? "09:00");
  const [duration, setDuration] = useState<CalendarEvent["duration"]>(initial?.duration ?? defaults.duration);
  const [customDurationMinutes, setCustomDurationMinutes] = useState<number>(initial?.customDurationMinutes ?? 60);
  const [customEndTimeInput, setCustomEndTimeInput] = useState<string>(() =>
    initial?.duration === "custom" && initial.customDurationMinutes
      ? addMinutesToTime(initial.startTime, initial.customDurationMinutes)
      : ""
  );
  // „Eigene Dauer…" gewählt? Dann steht der DurationInput daneben offen.
  const [customDurationOpen, setCustomDurationOpen] = useState(false);
  // Nutzer-eigene Dauer-Werte (Support #73) — lokal je Nutzer gespeichert.
  // Nur LESEN — angelegt und gelöscht wird in den Kalender-Einstellungen
  // (0.1.32 „Selbst verwaltete Möglichkeiten: Wählen und Verwalten trennen").
  const durationPresets = useMemo(() => loadDurationPresets(), []);
  // Multiple reminders state
  const [eventReminders, setEventReminders] = useState<EventReminder[]>(() => {
    if (initial?.reminders && initial.reminders.length > 0) return initial.reminders;
    // Fallback to legacy single reminder
    const legacyPreset = initial?.reminder ?? defaults.reminder;
    if (legacyPreset === 'none') return [];
    return [{ preset: legacyPreset, customMinutes: initial?.customReminderMinutes ?? defaults.customReminderMinutes }];
  });
  // Legacy compat — kept for defaults save (uses first reminder or 'none')
  const reminder: EventReminderPreset = eventReminders.length > 0 ? eventReminders[0].preset : 'none';
  const customReminderValue = (() => {
    const first = eventReminders.find(r => r.preset === 'custom');
    const mins = first?.customMinutes;
    return mins ? fromCustomReminderMinutes(mins).value : 15;
  })();
  const customReminderUnit: ReminderUnit = (() => {
    const first = eventReminders.find(r => r.preset === 'custom');
    const mins = first?.customMinutes;
    return mins ? fromCustomReminderMinutes(mins).unit : 'minutes';
  })();
  const [color, setColor] = useState(initial?.color ?? defaults.color);
  const [labelText, setLabelText] = useState(initial?.label ?? defaults.label ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [note, setNote, clearNoteDraft] = useDraft(
    eventDraftKey ? `${eventDraftKey}-note` : null,
    initial?.note ?? "",
  );
  // Neue Termine: der Schalter standardmäßig AN (App-Default, Aufgabe 484).
  // Bearbeiten: gespeicherten Wert bewahren (Bestand ohne Flag = false).
  // Er regelt seit 1389 den INHALT, nicht die Zustellung — wen der Nutzer
  // einlädt, bekommt den Termin.
  const [shielded, setShielded] = useState<boolean>(initial ? (initial.shielded ?? false) : true);
  // Privacy-Shield Voll (1179) — Freigabe-Liste: wer den Inhalt sehen darf.
  // `undefined` = noch keine eigene Auswahl → alle Eingeladenen (1389).
  // `[]`        = blocked-only an alle Eingeladenen, keiner sieht Title/Ort.
  // `[id, ...]` = Voll-Invite an die Ausgewählten, blocked-only an den Rest.
  const [shieldedRecipients, setShieldedRecipients] = useState<string[] | undefined>(initial?.shieldedRecipients);
  // Welle D / 1080b — priority. User darf 'fixed' / 'flexible' wählen;
  // 'proposal' kommt aus Sub a (slot_request) und ist im Form nicht selektierbar.
  const [priority, setPriority] = useState<'fixed' | 'flexible'>(() => {
    if (initial?.priority === 'fixed') return 'fixed';
    if (initial?.priority === 'flexible') return 'flexible';
    return 'flexible';
  });
  // True sobald der Nutzer die Pille manuell umgelegt hat — verhindert dass
  // der fixed_meeting-Auto-Default die explizite Wahl überschreibt.
  const [priorityTouched, setPriorityTouched] = useState<boolean>(initial?.priority !== undefined);

  // Recurrence state — den kompletten rrule einmal parsen, damit COUNT/UNTIL/BYDAY
  // beim Bearbeiten erhalten bleiben (früher las die Form nur FREQ+INTERVAL per
  // Regex und verwarf den Rest beim Speichern still — Audit 141 Bug 4).
  const initialParsed = useMemo(() => (initial?.rrule ? parseRRule(initial.rrule) : null), [initial?.rrule]);
  // A rule the fields cannot express (imported "last weekday", BYMONTHDAY, …)
  // stays as it is: rebuilding it from the fields would silently change the series.
  const rruleLocked = !!initial?.rrule && !isRRuleEditableInForm(initial.rrule);
  const initialFreq = (() => {
    if (!initialParsed) return defaults.recurrence ?? "none";
    if (initialParsed.interval > 1) return "custom" as const;
    return initialParsed.freq as RecurrenceFreq;
  })();
  const [recurrence, setRecurrence] = useState<RecurrenceFreq | "none" | "custom">(initialFreq);
  const [customRecInterval, setCustomRecInterval] = useState<number>(
    initialParsed && initialParsed.interval > 1 ? initialParsed.interval : (defaults.customRecurrenceInterval ?? 2),
  );
  const [customRecUnit, setCustomRecUnit] = useState<RecurrenceUnit>(
    initialParsed ? freqToRecurrenceUnit(initialParsed.freq) : (defaults.customRecurrenceUnit ?? 'days'),
  );
  // BYDAY-Wochentage (nur WEEKLY): beim Edit aus parseRRule(initial.rrule).byday vorbelegt.
  const [selectedWeekdays, setSelectedWeekdays] = useState<string[]>(initialParsed?.byday ?? []);
  // Ende der Serie: 'never' (kein COUNT/UNTIL), 'count' (nach N Malen → COUNT),
  // 'until' (am Datum → UNTIL). Beim Edit aus dem vorhandenen rrule vorbelegt.
  const [recEnd, setRecEnd] = useState<'never' | 'count' | 'until'>(
    initialParsed?.count !== undefined ? 'count' : initialParsed?.until ? 'until' : 'never',
  );
  const [recCount, setRecCount] = useState<number>(initialParsed?.count ?? 10);
  const [recUntil, setRecUntil] = useState<string>(initialParsed?.until ?? '');
  const weekdaysShort = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  // Vollform fuer die Sprachausgabe — die Mehrfachauswahl (0.1.38) zeigt die
  // Kurzform auf der Pille und liest die Vollform vor.
  const weekdaysFull = t('calendar.weekdaysFull', { returnObjects: true }) as string[];
  const showWeekdayPicker = recurrence === 'WEEKLY' || (recurrence === 'custom' && customRecUnit === 'weeks');

  // Labels
  const [labels, setLabels] = useState<CalendarLabel[]>(() => loadLabels());

  // Invitees — one row per PERSON (the appointment invites the person; it is
  // delivered to their proven devices, row `calendar`). `contacts` stays the
  // name source for ids that are not a row, e.g. a sibling id from before.
  const contacts = useMemo(() => loadContacts(), []);
  const people = useMemo(() => contactPersonRows(), []);
  const [selectedInvitees, setSelectedInvitees] = useState<string[]>(
    initial?.invitees?.map((i) => i.deviceId) ?? defaultInviteeIds ?? []
  );
  const inviteePersons = onePerPerson(selectedInvitees, people.samePerson);
  // Die Freigabe-Liste, wie sie gespeichert wird (1389): ohne eigene Auswahl
  // sind alle Eingeladenen freigegeben. Der alte Lite-Zustand — abgeschirmt mit
  // Eingeladenen und ohne Liste — ist von hier aus nicht mehr erreichbar.
  const effectiveShieldedRecipients = shieldWhitelist(shielded, inviteePersons, shieldedRecipients);
  const [showInviteePicker, setShowInviteePicker] = useState(false);
  // „Ich bin selbst dabei" (5.66): beim Bearbeiten aus dem Bestand (Feld fehlt =
  // dabei wie bisher), beim Neu-Anlegen greift die Vorbelegung aus der Kreis-
  // Zuweisung, sonst Default an.
  const [includeSelf, setIncludeSelf] = useState<boolean>(() =>
    initial ? initial.organizerAttending !== false : defaultIncludeSelf !== false,
  );

  // Accordion state — only one pill open at a time
  const [openSection, setOpenSection] = useState<PillSection | null>(null);
  const toggleSection = (section: PillSection) => {
    setOpenSection((prev) => (prev === section ? null : section));
  };

  const selectedDurationMins = duration === "allday" ? null : durationMinutes(duration, customDurationMinutes);
  const fmtDurationMins = (mins: number) =>
    formatDurationMinutes(mins, t('calendar.hourShort'), t('calendar.minShort'));
  const selectDurationMins = (mins: number) => {
    const d = minutesToDuration(mins);
    setDuration(d.duration);
    if (d.duration === "custom") setCustomDurationMinutes(mins);
    // Eine zuvor von Hand getippte „Bis"-Zeit muss weichen, sonst bliebe sie
    // stehen und widerspräche der frisch gewählten Dauer.
    setCustomEndTimeInput("");
  };

  // Die Möglichkeiten des Dauer-Feldes. Steht die aktuelle Dauer nicht in der
  // Liste (der Nutzer hat die Ende-Uhrzeit von Hand getippt), kommt sie als
  // eigene Möglichkeit dazu — sonst zeigte das Feld einen leeren Platzhalter,
  // obwohl eine Dauer gesetzt ist.
  const durationFieldOptions = useMemo(() => {
    const mins = Array.from(
      new Set(selectedDurationMins === null ? durationPresets : [...durationPresets, selectedDurationMins]),
    ).sort((a, b) => a - b);
    return [
      ...mins.map((m) => ({ value: String(m), label: fmtDurationMins(m) })),
      { value: "allday", label: t('calendar.allDay') },
      { value: "custom", label: t('calendar.durationCustom') },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [durationPresets, selectedDurationMins, t]);

  const durationFieldValue = duration === "allday"
    ? "allday"
    : customDurationOpen
      ? "custom"
      : selectedDurationMins === null ? null : String(selectedDurationMins);

  const pickDurationOption = (v: string) => {
    if (v === "allday") {
      setCustomDurationOpen(false);
      setDuration("allday");
      setCustomEndTimeInput("");
      return;
    }
    if (v === "custom") {
      // Nur DIESEN Termin frei einstellen — dauerhafte Vorschläge pflegt der
      // Nutzer in den Kalender-Einstellungen, nicht mitten in der Auswahl.
      setCustomDurationOpen(true);
      return;
    }
    setCustomDurationOpen(false);
    selectDurationMins(Number(v));
  };

  // Defaults saved flash
  const [showDefaultsSaved, setShowDefaultsSaved] = useState(false);

  // Zeitblock overlap detection (Weg A)
  const [dismissedTbHints, setDismissedTbHints] = useState<Set<string>>(new Set());
  const overlappingBlocks = useMemo(() => {
    if (!timeBlocks || timeBlocks.length === 0 || !date || !startTime) return [];
    // Über die Tages-Stücke der Spanne (5.4.4) statt über den einen Starttag:
    // ein mehrtägiger Termin trifft Blöcke an jedem seiner Tage, und ein Fenster
    // über Mitternacht auch am Folgetag. Ohne Spanne ist das genau ein Stück,
    // also unverändert zum Bestand.
    const segments = eventSegments({
      date,
      endDate: isDateStr(endDate) && endDate > date ? endDate : undefined,
      startTime,
      duration,
      customDurationMinutes,
      spanMode,
    });
    if (segments.length === 0) return [];
    // Je Treffer zwei Blöcke: der Block, DEM das Zeitfenster gehört (`source` —
    // an ihm hängt das Pausieren), und der, der an dem Tag wirklich dort steht
    // (`block` — bei einer Unterbrechung mit Ersatz ist das ein anderer, 5.10.3).
    const hits: { source: TimeBlock; block: TimeBlock }[] = [];
    for (const tb of timeBlocks) {
      const tbStart = toMinutes(tb.startTime);
      const tbEnd = toMinutes(tb.endTime);
      let hit: TimeBlock | null = null;
      for (const seg of segments) {
        // 0=Mon..6=Sun mapping (JS: 0=Sun..6=Sat → shift)
        const jsDay = parseDate(seg.date).getDay();
        const dayOfWeek = jsDay === 0 ? 6 : jsDay - 1;
        if (!tb.daysOfWeek.includes(dayOfWeek)) continue;
        // Ganztags-Stück überdeckt den vollen Tag (00:00–24:00).
        if (seg.startMin >= tbEnd || seg.endMin <= tbStart) continue;
        // An einem Ausnahme-Tag steht hier der Ersatz — oder gar nichts.
        const effective = resolveBlockOnDate(tb, seg.date, timeBlocks);
        if (!effective) continue;
        // Bei einer Spanne (5.4.4) trifft der Termin mehrere Tage, an denen
        // verschiedene Blöcke stehen können. Gemeldet wird der, der wirklich
        // sperrt — sonst verschluckte ein unterbrechbarer erster Tag den
        // Hinweis auf einen gesperrten zweiten.
        if (!hit || (hit.isInterruptible && !effective.isInterruptible)) hit = effective;
        if (!hit.isInterruptible) break;
      }
      if (hit) hits.push({ source: tb, block: hit });
    }
    return hits;
  }, [timeBlocks, date, endDate, startTime, duration, customDurationMinutes, spanMode]);

  const handlePauseBlock = (blockId: string) => {
    if (!timeBlocks || !onUpdateTimeBlocks) return;
    const updated = timeBlocks.map(tb => {
      if (tb.id !== blockId) return tb;
      // Bei einer Spanne (5.4.4) die ganzen Tage aussetzen, nicht nur den ersten —
      // sonst stünde der Block ab dem zweiten Tag wieder quer im Termin.
      const lastDay = isDateStr(endDate) && endDate > date ? endDate : date;
      const newException: TimeBlockException = { id: `exc-${Date.now()}`, startDate: date, endDate: lastDay };
      // Nach VORNE: für einen Tag gilt die erste passende Ausnahme (5.10.3).
      // Liegt der Tag schon in einer Ausnahme MIT Ersatz-Block, würde ein
      // Eintrag am Ende nichts bewirken — der Ersatz stünde weiter im Weg.
      return { ...tb, exceptions: [newException, ...(tb.exceptions ?? [])] };
    });
    onUpdateTimeBlocks(updated);
    setDismissedTbHints(prev => new Set(prev).add(blockId));
  };

  const toggleInvitee = (deviceId: string) => {
    setSelectedInvitees((prev) => togglePerson(prev, deviceId, people.samePerson));
  };

  const handleSaveDefaults = () => {
    const newDefaults: CalendarEventDefaults = {
      duration,
      customDurationMinutes: duration === 'custom' ? customDurationMinutes : undefined,
      reminder,
      customReminderMinutes: reminder === 'custom' ? toCustomReminderMinutes(customReminderValue, customReminderUnit) : undefined,
      recurrence,
      customRecurrenceInterval: recurrence === 'custom' ? customRecInterval : undefined,
      customRecurrenceUnit: recurrence === 'custom' ? customRecUnit : undefined,
      color,
      label: labelText.trim() || undefined,
    };
    saveDefaults(newDefaults);
    setShowDefaultsSaved(true);
    setTimeout(() => setShowDefaultsSaved(false), 2000);
  };

  const handleSaveLabel = () => {
    if (!labelText.trim()) return;
    const existing = labels.find((l) => l.name.toLowerCase() === labelText.trim().toLowerCase());
    // An existing label keeps its colour: one red „Sport" event must not re-colour
    // the saved label on every device.
    if (!existing) {
      const newLabel = stampUpdatedAt<CalendarLabel>({ id: generateId(), name: labelText.trim(), color });
      const updated = [...labels, newLabel];
      setLabels(updated);
      saveLabels(updated);
      broadcastLabelUpsert(newLabel, 'add');
    }
  };

  const handleSelectLabel = (label: CalendarLabel) => {
    setLabelText(label.name);
    setColor(label.color);
  };

  const handleDeleteLabel = (labelId: string) => {
    const updated = labels.filter((l) => l.id !== labelId);
    setLabels(updated);
    saveLabels(updated);
    broadcastLabelRemove(labelId);
  };

  // ── Spanne (5.4.4) ────────────────────────────────────────────────────────
  /** Start-Datum umlegen: das Bis-Datum wandert mit, damit eine eingestellte
   *  Spannenlänge beim Verschieben erhalten bleibt. */
  const changeDate = (next: string) => {
    const len = isDateStr(date) && isDateStr(endDate) && endDate > date ? daysBetween(date, endDate) : 0;
    setDate(next);
    setEndDate(len > 0 && isDateStr(next) ? shiftDate(next, len) : next);
  };
  const endDateInvalid = isDateStr(date) && isDateStr(endDate) && endDate < date;
  /** Der eine Satz unter den Datums-/Zeit-Feldern: was die vier Angaben
   *  zusammen bedeuten. Eintägig ohne Mitternachts-Überlauf → kein Satz. */
  const spanHint = useMemo(() => {
    if (endDateInvalid || !isDateStr(date) || !isDateStr(endDate)) return null;
    return spanHintText(
      { date, endDate: endDate > date ? endDate : undefined, startTime, duration, customDurationMinutes, spanMode },
      t,
    );
  }, [date, endDate, startTime, duration, customDurationMinutes, spanMode, endDateInvalid, t]);

  // Pflichtfelder: Titel, Datum, Start-Uhrzeit. Ohne Datum würde der Termin angelegt,
  // aber nirgends im Kalender auftauchen (309a / Audit 140) → wie Datenverlust.
  // Dazu das Bis-Datum: ein Datum VOR dem Start wäre eine Spanne, die es nicht
  // gibt — der Termin verschwände (5.4.4).
  // Serien-Ende „am Datum" (2944b #21): ohne Datum wäre es eine endlose Serie,
  // ein Datum vor dem Anfang eine Serie ohne ein einziges Vorkommen — die
  // trotzdem gespeichert und an alle Geräte verteilt würde.
  const recUntilError: string | null = !rruleLocked && recurrence !== 'none' && recEnd === 'until'
    ? (!isDateStr(recUntil)
        ? t('calendar.recurEndUntilMissing')
        : isDateStr(date) && recUntil < date ? t('calendar.recurEndUntilBeforeStart') : null)
    : null;
  const canSave = title.trim().length > 0
    && isDateStr(date)
    && /^\d{2}:\d{2}$/.test(startTime)
    && !endDateInvalid
    && !recUntilError;

  const handleSave = () => {
    if (!canSave) return;
    let rrule: string | undefined;
    // BYDAY nur bei WEEKLY-Wiederholung; in kanonischer Mo-erst-Reihenfolge + dedupliziert.
    if (rruleLocked) {
      rrule = initial?.rrule;
    } else {
    const orderedWeekdays = showWeekdayPicker
      ? BYDAY_ORDER.filter((c) => selectedWeekdays.includes(c))
      : [];
    // Ende-Bedingung: COUNT und UNTIL schließen sich gegenseitig aus (RFC 5545).
    const endCount = recEnd === 'count' ? Math.max(1, recCount) : undefined;
    const endUntil = recEnd === 'until' && recUntil ? recUntil : undefined;
    if (recurrence === "custom") {
      rrule = buildRRule({
        freq: recurrenceUnitToFreq(customRecUnit),
        interval: customRecInterval,
        count: endCount,
        until: endUntil,
        byday: orderedWeekdays.length > 0 ? [...orderedWeekdays] : undefined,
      });
    } else if (recurrence !== "none") {
      rrule = buildRRule({
        freq: recurrence,
        count: endCount,
        until: endUntil,
        byday: orderedWeekdays.length > 0 ? [...orderedWeekdays] : undefined,
      });
    }
    }
    const customReminderMinutes = reminder === 'custom'
      ? toCustomReminderMinutes(customReminderValue, customReminderUnit)
      : undefined;
    // Auto-save label if new
    if (labelText.trim()) handleSaveLabel();
    const invitees: EventInvitee[] | undefined = selectedInvitees.length > 0
      ? selectedInvitees.map((id) => {
          const existing = initial?.invitees?.find((i) => i.deviceId === id);
          const contact = contacts.find((c) => c.deviceId === id);
          return {
            deviceId: id,
            displayName: pickerName(id, existing?.displayName ?? contact?.displayName),
            status: existing?.status ?? ("pending" as InviteStatus),
          };
        })
      : undefined;
    const effectiveScope: RecurrenceScope = recurrenceScope ?? 'all';
    // 'one' → Standalone-Event ohne rrule; Container splittet weiter.
    const draftRrule = effectiveScope === 'one' ? undefined : rrule;
    // Welle D / 1080b: bei Termin in einem Block mit Vorrang-Eigenschaft (früher
    // exklusiv 'fixed_meeting', jetzt setzbar pro Typ) — Default-Vorschlag 'fixed'.
    // Manuelle Wahl im Form überschreibt (priorityTouched-Flag).
    const finalPriority: 'fixed' | 'flexible' = (!priorityTouched && overlappingBlocks.some(({ block }) => blockTypeLocksPriority(effectiveBlockType(block))))
      ? 'fixed'
      : priority;
    // Entwurf VOR `onSave` abschließen: `onSave` schließt das Formular, und ein
    // State-Setzer danach liefe auf einer bereits ausgehängten Komponente ins
    // Leere — der abgeschickte Text stünde beim nächsten Öffnen wieder da.
    clearTitleDraft();
    clearNoteDraft();
    onSave({
      id: initial?.id ?? generateId(),
      title: title.trim(),
      date,
      // Spanne (5.4.4): nur festhalten, wenn sie über einen Tag hinausgeht —
      // ein eintägiger Termin bleibt genau so gespeichert wie bisher.
      endDate: isDateStr(endDate) && endDate > date ? endDate : undefined,
      // Durchgehend bleibt durchgehend: der Dialog stellt den Modus nicht ein,
      // reicht ihn aber unverändert weiter (importierte Termine, 5.19).
      spanMode,
      startTime,
      duration,
      customDurationMinutes: duration === "custom" ? customDurationMinutes : undefined,
      reminder,
      customReminderMinutes,
      reminders: eventReminders,
      color,
      label: labelText.trim() || undefined,
      address: address.trim() || undefined,
      note: note.trim() || undefined,
      rrule: draftRrule,
      exdates: effectiveScope === 'all' ? initial?.exdates : undefined,
      invitees,
      // Selbst-Teilnahme (5.66): nur die Abwahl wird festgehalten. Ohne
      // Eingeladene gibt es nichts abzuwählen — dann bleibt das Feld leer, damit
      // an einem privaten Termin keine tote Angabe hängen bleibt.
      organizerAttending: invitees && !includeSelf ? false : undefined,
      shielded,
      // Privacy-Shield Voll (1179) — nur persistieren wenn shielded aktiv ist;
      // sonst stale-Whitelists am ungeschützten Termin vermeiden. Mit
      // Eingeladenen steht hier immer eine Liste (1389).
      shieldedRecipients: effectiveShieldedRecipients,
      priority: finalPriority,
    }, isSeriesInstance ? {
      scope: effectiveScope,
      instanceDate: instanceDate ?? undefined,
      originalMasterId: initial?.id,
    } : undefined);
  };

  // Vor-Dialog: Bei Klick auf Instanz einer wiederkehrenden Serie zuerst Scope wählen.
  if (isSeriesInstance && recurrenceScope === null) {
    return (
      <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
        <div className="p-6">
          <div className="flex items-center justify-between mb-4">
            <DialogTitle className="text-lg font-bold">{t('calendar.recurEditPrompt')}</DialogTitle>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></Button>
          </div>
          <p className="text-sm text-fg-muted mb-5">{t('calendar.recurEditPromptHint')}</p>
          <div className="flex flex-col gap-2">
            <button
              onClick={() => { setRecurrenceScope('one'); if (instanceDate) changeDate(instanceDate); }}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeOne')}
            </button>
            <button
              onClick={() => { setRecurrenceScope('future'); if (instanceDate) changeDate(instanceDate); }}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeFuture')}
            </button>
            <button
              onClick={() => { setRecurrenceScope('all'); if (initial?.date) changeDate(initial.date); }}
              className="w-full min-h-[44px] py-3 rounded-xl bg-surface hover:bg-surface-2 text-fg text-sm font-bold transition-colors text-start px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {t('calendar.recurScopeAll')}
            </button>
          </div>
        </div>
      </BottomSheet>
    );
  }

  const formBody = (
    <>
        {/* Title */}
        <TextField
          ariaLabel={t('calendar.eventTitle')}
          value={title}
          onChange={setTitle}
          placeholder={t('calendar.eventTitle')}
          autoFocus
          className="mb-4"
        />

        {/* Datum + Bis-Datum (die Spanne, 5.4.4) und darunter Uhrzeit + Bis (das
            Tages-Fenster, das an jedem Tag der Spanne gilt).
            Umbrechend statt drei starrer Spalten: jedes
            der drei Felder traegt zusaetzlich ein Symbol (Kalender, Uhr, Uhr)
            und schrumpft darunter nicht weiter. Zu dritt nebeneinander blieben
            dem Datum auf 390 px Handy-Breite 63 px bei 96 px Inhalt — im Feld
            stand „04.08.:" statt des Datums, der Termin-Tag war nicht mehr
            ablesbar. Das Datum nimmt darum die ganze Zeile, die beiden
            Uhrzeiten teilen sich die naechste und rutschen bei Bedarf
            untereinander (`basis` = Breite, ab der umgebrochen wird). */}
        <div className={`flex flex-wrap gap-2 ${spanHint || endDateInvalid ? 'mb-1' : 'mb-4'}`}>
          <div className="basis-full">
            <TextField
              form="date"
              label={t('calendar.date')}
              value={date}
              onChange={changeDate}
            />
          </div>
          {/* Bis-Datum (5.4.4): steht direkt unter dem Datum, weil die beiden
              zusammen die SPANNE bilden — die Uhrzeiten darunter sind das
              Tages-Fenster, das an jedem Tag der Spanne gilt. Ohne Spanne steht
              hier dasselbe Datum, dann ändert sich für den Nutzer nichts. */}
          <div className="basis-full">
            <TextField
              form="date"
              label={t('calendar.endDate')}
              value={endDate}
              onChange={setEndDate}
            />
          </div>
          <div className="flex-1 basis-32">
            {/* Uhrzeit: eigene Form des Bausteins (0.1.37) — Tippen in der
                Reihenfolge der Sprache, Auswähler daneben. Das frühere Feld war
                ein `type="text"` mit `formatTimeInput` beim Verlassen; die
                Maskierung und die Abwehr unmöglicher Werte (25:99) macht jetzt
                der Baustein. */}
            <TextField
              form="time"
              label={t('calendar.time')}
              value={startTime}
              onChange={setStartTime}
              disabled={duration === "allday"}
            />
          </div>
          <div className="flex-1 basis-32">
            {/* Ende: aus Startzeit + Dauer gerechnet, überschreibbar. Eine
                getippte Endzeit setzt die Dauer auf „eigene". Ganztägig hat
                keine Endzeit — dann steht das Wort da, gesperrt. */}
            {duration === "allday" ? (
              <TextField
                label={t('calendar.endTime')}
                value={t('calendar.allDay')}
                onChange={() => {}}
                disabled
              />
            ) : (
              <TextField
                form="time"
                label={t('calendar.endTime')}
                value={customEndTimeInput || dayWindowEndTime(startTime, durationMinutes(duration, customDurationMinutes))}
                onChange={(next) => {
                  setCustomEndTimeInput(next);
                  // Eine Bis-Zeit VOR der Startzeit ist kein Fehler mehr, sondern
                  // das Fenster über Mitternacht (20:00–06:00 = 10 Std, 5.4.4).
                  const mins = next ? dayWindowMinutes(startTime, next) : 0;
                  if (mins > 0) {
                    setDuration("custom");
                    setCustomDurationMinutes(mins);
                    setCustomDurationOpen(false);
                  }
                }}
              />
            )}
          </div>
        </div>

        {/* Was die vier Angaben zusammen bedeuten — in einem Satz. Ohne Spanne
            und ohne Mitternachts-Überlauf steht hier nichts. */}
        {spanHint && <p className="text-xs text-fg-muted mb-4">{spanHint}</p>}
        {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt beim Ändern
            des Datums — sonst bliebe sie beim Erscheinen stumm. */}
        <LiveRegion tone="assertive">
          {endDateInvalid && (
            <p className="text-xs text-danger mb-4">{t('calendar.endDateBeforeStart')}</p>
          )}
        </LiveRegion>

        {/* Dauer — kanonisches Auswahl-Feld (0.1.32) statt der früheren
            Eigenbau-Liste am kleinen Pfeil. Hier wird nur GEWÄHLT: kein
            Löschen-Kreuz an der Zeile, kein Anlege-Feld unten in der Liste
            (0.1.32 „Selbst verwaltete Möglichkeiten"). Eigene Vorschläge legt
            der Nutzer in den Kalender-Einstellungen an, „Eigene Dauer…" stellt
            nur diesen einen Termin frei ein. */}
        <div className="mb-4">
          <SelectField
            id="event-duration"
            label={t('calendar.duration')}
            value={durationFieldValue}
            onChange={pickDurationOption}
            options={durationFieldOptions}
            placeholder={t('calendar.durationCustom')}
          />
          {customDurationOpen && duration !== "allday" && (
            <DurationInput
              className="mt-2"
              ariaLabel={t('calendar.duration')}
              units={["min", "h"]}
              minMs={60_000}
              maxMs={1440 * 60_000}
              valueMs={(selectedDurationMins ?? 60) * 60_000}
              onChange={(ms) => selectDurationMins(Math.round(ms / 60_000))}
            />
          )}
        </div>

        {/* ── Collapsible Pill Sections ─────────────────────────────────── */}

        <div>
        {/* Reminder Pill — multiple reminders */}
        <SectionPill
          label={t('calendar.reminder')}
          summary={multiReminderSummary(eventReminders, t)}
          isOpen={openSection === 'reminder'}
          onToggle={() => toggleSection('reminder')}
        >
          <div className="space-y-2 mb-2">
            {eventReminders.map((r, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <SelectField<EventReminderPreset>
                  value={r.preset}
                  onChange={(preset) => {
                    const next = [...eventReminders];
                    // The number field shows 15 for an untouched „Eigene" — store it, or the reminder fires at the start.
                    next[idx] = preset === 'custom' && !r.customMinutes ? { ...r, preset, customMinutes: 15 } : { ...r, preset };
                    setEventReminders(next);
                  }}
                  ariaLabel={t('calendar.reminder')}
                  className="flex-1"
                  options={[
                    ...REMINDERS.filter(rem => rem.value !== 'none').map((rem) => ({
                      value: rem.value as EventReminderPreset,
                      label: t(rem.labelKey),
                    })),
                    { value: 'custom' as EventReminderPreset, label: t('calendar.remCustom') },
                  ]}
                />
                {r.preset === 'custom' && (
                  <>
                    <NumberField
                      ariaLabel={t('calendar.reminderCustomValue')}
                      min={1}
                      max={999}
                      value={r.customMinutes ? fromCustomReminderMinutes(r.customMinutes).value : 15}
                      onChange={(raw) => {
                        const val = Math.max(1, Math.round(raw ?? 1));
                        const unit = r.customMinutes ? fromCustomReminderMinutes(r.customMinutes).unit : 'minutes';
                        const next = [...eventReminders];
                        next[idx] = { ...r, customMinutes: toCustomReminderMinutes(val, unit) };
                        setEventReminders(next);
                      }}
                      className="w-20 shrink-0"
                    />
                    <SelectField<ReminderUnit>
                      value={r.customMinutes ? fromCustomReminderMinutes(r.customMinutes).unit : 'minutes'}
                      onChange={(unit) => {
                        const val = r.customMinutes ? fromCustomReminderMinutes(r.customMinutes).value : 15;
                        const next = [...eventReminders];
                        next[idx] = { ...r, customMinutes: toCustomReminderMinutes(val, unit) };
                        setEventReminders(next);
                      }}
                      ariaLabel={t('calendar.reminderCustomValue')}
                      className="w-auto"
                      options={[
                        { value: 'minutes', label: t('calendar.unitMinutes') },
                        { value: 'hours', label: t('calendar.unitHours') },
                        { value: 'days', label: t('calendar.unitDays') },
                        { value: 'weeks', label: t('calendar.unitWeeks') },
                      ]}
                    />
                  </>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setEventReminders(prev => prev.filter((_, i) => i !== idx))}
                  aria-label={t('common.delete')}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
          <Button
            onClick={() => setEventReminders(prev => [...prev, { preset: '10min' }])}
            variant="ghost"
            size="sm"
            className="text-xs font-medium"
          >
            + {t('calendar.bdAddReminder')}
          </Button>
        </SectionPill>
        </div>

        <div>
        {/* Recurrence Pill */}
        <SectionPill
          label={t('calendar.recurrence')}
          summary={rruleLocked && initial?.rrule
            ? rruleLabel(initial.rrule, t)
            : recurrenceSummary(recurrence, customRecInterval, customRecUnit, t, { mode: recEnd, count: recCount, until: recUntil })}
          isOpen={openSection === 'recurrence'}
          onToggle={() => toggleSection('recurrence')}
        >
          {rruleLocked ? (
            <p className="text-sm text-fg-muted">{t('calendar.recurLockedHint')}</p>
          ) : (<>
          {/* Auswahl-FELD (0.1.32), nicht Pillen: sechs Möglichkeiten, darunter
              „Wöchentlich" und „Monatlich" — die Reihe stand vorher auf
              `flex-wrap`, und genau das ist das Erkennungszeichen, dass hier ein
              Auswahl-Feld hingehört (0.1.15). „Eigene" ist dabei der dokumentierte
              letzte Eintrag, der daneben die freien Felder freischaltet; die
              Knöpfe massen zudem mit `py-1.5` nur 30 px. */}
          <SelectField<RecurrenceFreq | "none" | "custom">
            className="mb-3"
            value={recurrence}
            onChange={setRecurrence}
            ariaLabel={t('calendar.recurrence')}
            options={[
              ...RECURRENCES.map((r) => ({ value: r.value, label: t(r.labelKey) })),
              { value: 'custom' as const, label: t('calendar.recurCustom') },
            ]}
          />
          {recurrence === 'custom' && (
            <div className="flex items-center gap-2">
              <NumberField
                ariaLabel={t('calendar.recurrenceIntervalValue')}
                min={1}
                max={999}
                value={customRecInterval}
                onChange={(raw) => setCustomRecInterval(Math.max(1, Math.round(raw ?? 1)))}
                className="w-20 shrink-0"
              />
              <SelectField<RecurrenceUnit>
                value={customRecUnit}
                onChange={setCustomRecUnit}
                ariaLabel={t('calendar.recurrenceIntervalValue')}
                className="flex-1"
                options={[
                  { value: 'days', label: t('calendar.unitDays') },
                  { value: 'weeks', label: t('calendar.unitWeeks') },
                  { value: 'months', label: t('calendar.unitMonths') },
                  { value: 'years', label: t('calendar.unitYears') },
                ]}
              />
            </div>
          )}
          {showWeekdayPicker && (
            <div className="mt-3">
              <p className="text-xs font-bold text-fg-muted mb-2">{t('calendar.recurWeekdays')}</p>
              {/* Mehrfachauswahl (0.1.38), Form `pills`: mehrere Tage gleichzeitig
                  aus einer festen Menge von sieben. Vorher eine eigene Knopf-Reihe,
                  deren gewählte Tage voll tönten — „ausgewählt" ist die weiche
                  Akzent-Tönung (0.1.7). Der Baustein bringt ausserdem die Vollform
                  für die Sprachausgabe mit: vorher stand dort nur „Mo". */}
              <MultiSelect<string>
                options={BYDAY_ORDER.map((code, i) => ({
                  value: code as string,
                  label: weekdaysFull[i] ?? weekdaysShort[i],
                  shortLabel: weekdaysShort[i],
                }))}
                value={selectedWeekdays}
                onChange={setSelectedWeekdays}
                ariaLabel={t('calendar.recurWeekdays')}
                summary={t('calendar.recurWeekdaysSummary', { count: selectedWeekdays.length })}
              />
            </div>
          )}
          {recurrence !== 'none' && (
            <div className="mt-3">
              <p className="text-xs font-bold text-fg-muted mb-2">{t('calendar.recurEnd')}</p>
              {/* Auswahl-Pillen (0.1.15): drei kurze Beschriftungen, eine Wahl.
                  Gemessen auf 375 px — „Nach Anzahl" braucht 84 px und bekommt 98.
                  Der gewählte Eintrag tönt weich statt voll (0.1.7). */}
              <ChoicePills
                options={[
                  { value: 'never' as const, label: t('calendar.recurEndNever') },
                  { value: 'count' as const, label: t('calendar.recurEndAfter') },
                  { value: 'until' as const, label: t('calendar.recurEndOn') },
                ]}
                value={recEnd}
                onChange={setRecEnd}
                ariaLabel={t('calendar.recurEnd')}
              />
              {recEnd === 'count' && (
                <div className="mt-3 flex items-center gap-2">
                  <NumberField
                    ariaLabel={t('calendar.recurEndCountLabel')}
                    min={1}
                    max={999}
                    value={recCount}
                    onChange={(raw) => setRecCount(Math.max(1, Math.round(raw ?? 1)))}
                    className="w-20 shrink-0"
                  />
                  <span className="text-sm text-fg-muted">{t('calendar.recurEndCountSuffix')}</span>
                </div>
              )}
              {recEnd === 'until' && (
                <div className="mt-3">
                  <TextField
                    form="date"
                    ariaLabel={t('calendar.recurEndUntilLabel')}
                    value={recUntil}
                    onChange={setRecUntil}
                    error={recUntilError ?? undefined}
                  />
                </div>
              )}
            </div>
          )}
          </>)}
        </SectionPill>
        </div>

        {/* Color & Label Pill */}
        <SectionPill
          label={t('calendar.colorAndLabel')}
          summary={colorLabelSummary(color, labelText.trim() || undefined, t)}
          isOpen={openSection === 'colorLabel'}
          onToggle={() => toggleSection('colorLabel')}
          colorDot={color}
        >
          <ColorPicker
            value={toPaletteTone(color)}
            onChange={setColor}
            ariaLabel={t('calendar.colorPickerTitle')}
            className="mb-3"
          />

          {/* Label name */}
          <TextField
            ariaLabel={t('calendar.labelNamePlaceholder')}
            value={labelText}
            onChange={setLabelText}
            placeholder={t('calendar.labelNamePlaceholder')}
            className="mb-3"
          />

          {/* Saved labels */}
          {labels.length > 0 && (
            <div>
              <p className="text-xs text-fg-muted font-bold mb-1.5">{t('calendar.savedLabels')}</p>
              <div className="flex flex-wrap gap-1.5">
                {/* Kein Knopf im Knopf: Auswählen und Löschen sind Geschwister
                    in einem gemeinsamen Schildchen. */}
                {labels.map((l) => (
                  <span
                    key={l.id}
                    className={`inline-flex items-center rounded-full text-xs font-medium transition-colors ${
                      labelText === l.name ? "bg-surface-2 text-fg" : "bg-surface text-fg-muted hover:bg-surface-2"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectLabel(l)}
                      className="inline-flex items-center gap-1.5 ps-2.5 pe-1 py-1"
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${l.color.startsWith("#") ? "" : getColor(l.color).bg}`}
                        style={l.color.startsWith("#") ? { backgroundColor: l.color } : undefined}
                      />
                      {l.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLabel(l.id)}
                      aria-label={t('common.delete')}
                      className="pe-2.5 ps-0.5 py-1 text-fg-muted hover:text-danger"
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </SectionPill>

        {/* Invitees */}
        {people.rows.length > 0 && (
          <div className="mb-4">
            <label className="text-xs text-fg-muted font-bold mb-2 block">{t('calendar.invitees')}</label>
            {inviteePersons.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {/* Schildchen mit Entfernen-Kreuz (0.1.39). Vorher eine selbst
                    gebaute Mini-Pille, deren Kreuz 12 × 12 px maß und an jedem
                    Chip gleich „Löschen" hieß — bei fünf Kreuzen nebeneinander
                    sagte die Sprachausgabe fünfmal dasselbe. Der Baustein macht
                    das Schildchen 44 px hoch und der Name nennt den Menschen. */}
                {inviteePersons.map((id) => {
                  const c = contacts.find((ct) => ct.deviceId === id);
                  const name = pickerLabel(id, c?.displayName);
                  return (
                    <Badge
                      key={id}
                      tone="accent"
                      onRemove={() => toggleInvitee(id)}
                      removeLabel={t('calendar.inviteeRemove', { name })}
                    >
                      {name}
                    </Badge>
                  );
                })}
              </div>
            )}
            {/* Eingeladene wählen — Aufklapper (0.1.36). Vorher ein Knopf mit
                eigener Höhen-Animation, ohne `aria-expanded` und ohne Verbindung
                zum Inhalt: die Sprachausgabe erfuhr nicht, dass sich hier etwas
                auf- und zuklappt. */}
            <CollapsibleSection
              variant="inline"
              title={t('calendar.addInvitees')}
              summary={inviteePersons.length > 0 ? String(inviteePersons.length) : undefined}
              isOpen={showInviteePicker}
              onToggle={() => setShowInviteePicker(!showInviteePicker)}
              leading={<UserPlus size={14} aria-hidden="true" />}
            >
              <div className="max-h-40 overflow-y-auto space-y-1 bg-surface rounded-xl p-2">
                {people.rows.map((c) => {
                  const selected = selectedInvitees.some((id) => people.samePerson(id, c.deviceId));
                  return (
                    <button
                      key={c.deviceId}
                      onClick={() => toggleInvitee(c.deviceId)}
                      aria-pressed={selected}
                      className={`w-full flex items-center justify-between p-2 min-h-[44px] rounded-lg text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        selected ? "bg-accent-soft text-accent" : "text-fg-muted hover:bg-surface-2"
                      }`}
                    >
                      <span className="truncate">{pickerLabel(c.deviceId, c.displayName)}</span>
                      {selected && <Check size={14} className="text-accent shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </CollapsibleSection>

            {/* „Ich bin selbst dabei" (5.66) — nur bei geteilten Terminen. Aus =
                ich stelle den Termin nur für die Eingeladenen: keine eigene
                Erinnerung, kein Zeit-Konflikt, in der Liste als „von dir
                gestellt" markiert. Gleiche Form wie im Aufgaben-Editor. */}
            {selectedInvitees.length > 0 && (
              <div className="mt-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeSelf}
                  onClick={() => setIncludeSelf(!includeSelf)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-line text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="text-sm text-fg-muted">
                    {t('calendar.includeSelf')}
                  </span>
                  <ToggleTrack checked={includeSelf} />
                </button>
                <p className="text-xs text-fg-muted mt-1">{t('calendar.includeSelfHint')}</p>
              </div>
            )}
          </div>
        )}

        {/* Address */}
        <TextField
          ariaLabel={t('calendar.addressOptional')}
          value={address}
          onChange={setAddress}
          placeholder={t('calendar.addressOptional')}
          className="mb-3"
        />

        {/* Note */}
        <TextField
          form="multiline"
          ariaLabel={t('calendar.noteOptional')}
          value={note}
          onChange={setNote}
          placeholder={t('calendar.noteOptional')}
          rows={2}
          className="mb-4"
        />

        {/* Zeitblock overlap hint (Weg A) — nur fuer nicht-unterbrechbare Bloecke (siehe Doku 5.10.2) */}
        {overlappingBlocks.filter(({ source, block }) => !block.isInterruptible && !dismissedTbHints.has(source.id)).map(({ source, block }) => (
          <div key={source.id} className="mb-3 p-3 rounded-xl bg-warning-soft border border-warning/30 text-sm">
            {/* Name des Blocks, der an dem Tag WIRKLICH dort steht — pausiert
                wird aber der Block, dem das Zeitfenster gehört. */}
            <p className="text-warning mb-2">{t('calendar.tbHintInBlock', { name: block.name })}</p>
            <div className="flex gap-2">
              <Button variant="soft" tone="warning" size="sm" onClick={() => handlePauseBlock(source.id)} className="flex-1 text-xs">
                {t('calendar.tbHintPause')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setDismissedTbHints(prev => new Set(prev).add(source.id))} className="flex-1 text-xs">
                {t('calendar.tbHintIgnore')}
              </Button>
            </div>
          </div>
        ))}

        {/* Priority-Pille (Welle D / 1080b) — fest vs. flexibel bei Konflikt */}
        {(() => {
          const autoFixed = !priorityTouched && overlappingBlocks.some(({ block }) => blockTypeLocksPriority(effectiveBlockType(block)));
          const effective: 'fixed' | 'flexible' = autoFixed ? 'fixed' : priority;
          return (
            <div className="mb-3 px-4 py-2.5 rounded-xl bg-surface border border-line">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold text-fg-muted">{t('calendar.priorityLabel')}</span>
                {autoFixed && <span className="text-[10px] text-warning font-bold">{t('calendar.priorityAutoFixed')}</span>}
              </div>
              {/* Eine aus wenigen → ChoicePills (0.1.15). Die beiden
                  seiten-eigenen Pillen waren 28 px hoch; der Baustein bringt
                  das 44-px-Maß selbst mit. Das Schloss-Symbol und das Rot am
                  „Fest" fallen dabei weg — der Baustein kennt nur Beschriftung
                  und einen Aktiv-Zustand. Beides war Zierde: was „Fest"
                  bedeutet, sagt die Zeile darunter. */}
              <ChoicePills<'fixed' | 'flexible'>
                ariaLabel={t('calendar.priorityLabel')}
                value={effective}
                onChange={(next) => { setPriority(next); setPriorityTouched(true); }}
                options={[
                  { value: 'fixed', label: t('calendar.priorityFixed') },
                  { value: 'flexible', label: t('calendar.priorityFlexible') },
                ]}
              />
              <p className="text-[11px] text-fg-muted mt-2">{t('calendar.priorityHint')}</p>
            </div>
          );
        })()}

        {/* Der Abschirm-Schalter (Privacy-Shield) — andere sehen nur, dass die
            Zeit belegt ist, nicht was da ist. Verschickt wird der Termin
            trotzdem an alle Eingeladenen (1389).
            Die ganze Karte schaltet, darum `ToggleTrack` (0.1.4) statt `Toggle`:
            ein Knopf im Knopf wäre ungültiges HTML. Vorher hing hier eine
            selbst gebaute Spur mit zwei harten Farben im `style`-Attribut
            (`rgba(168,85,247,0.35)` / `#374151`) — die kippten mit dem
            Erscheinungsbild nicht mit. */}
        <button
          type="button"
          role="switch"
          aria-checked={shielded}
          onClick={() => setShielded((s) => !s)}
          className={`w-full mb-3 px-4 py-3 rounded-xl border text-sm transition-colors flex items-start gap-3 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            shielded
              ? "bg-accent-soft border-accent/30 text-accent"
              : "bg-surface border-line text-fg-muted hover:bg-surface-2"
          }`}
        >
          <span className="mt-0.5 shrink-0">
            <ToggleTrack checked={shielded} />
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 font-bold">
              <EyeOff size={14} aria-hidden="true" />
              {t('calendar.shieldedToggle')}
            </div>
            <p className="text-xs text-fg-muted mt-0.5">
              {t('calendar.shieldedDesc')}
            </p>
          </div>
        </button>

        {/* Privacy-Shield Voll (1179) — die Freigabe-Liste: wer den INHALT sehen
            darf. Quelle ist die Eingeladenen-Liste (selectedInvitees), alle
            vorbelegt (1389). Wer hier abgewählt ist, bekommt den Termin
            trotzdem — als „Geblockt"-Zeitfenster ohne Titel und Ort.
            Der Ein/Aus-Knopf davor ist weg: er schaltete auf den Zustand
            „niemand freigegeben, nichts verschickt", und den gibt es nicht
            mehr. */}
        {shielded && effectiveShieldedRecipients !== undefined && (
          <div className="mb-3 p-3 rounded-xl border border-accent/30 bg-accent-soft">
            <div className="mb-2">
              <p className="text-xs font-bold text-accent">{t('calendar.shieldedRecipientsTitle')}</p>
              <p className="text-[11px] text-fg-muted mt-0.5">{t('calendar.shieldedRecipientsDesc')}</p>
            </div>
            <div className="space-y-1">
              {inviteePersons.map((id) => {
                const c = contacts.find((ct) => ct.deviceId === id);
                const checked = effectiveShieldedRecipients.some((x) => people.samePerson(x, id));
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      setShieldedRecipients(togglePerson(effectiveShieldedRecipients, id, people.samePerson))
                    }
                    aria-pressed={checked}
                    className={`w-full flex items-center justify-between p-2 min-h-[44px] rounded-lg text-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                      checked ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface-2'
                    }`}
                  >
                    <span className="truncate">{pickerLabel(id, c?.displayName)}</span>
                    {checked && <Check size={14} className="text-accent shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
              {effectiveShieldedRecipients.length === 0 && (
                <p className="text-[11px] text-warning mt-1">{t('calendar.shieldedRecipientsAllBlocked')}</p>
              )}
            </div>
          </div>
        )}

        {/* Save Event */}
        <Button onClick={handleSave} disabled={!canSave} block className="font-bold mb-3">
          {initial && !isDuplicate ? t('common.save') : t('calendar.createEvent')}
        </Button>

        {/* Save as Default */}
        {/* Standard-Knopf (0.1.7) statt eines eigenen: der war 38 px hoch,
            der Baustein bringt die 44 px mit. */}
        <Button variant="secondary" block onClick={handleSaveDefaults} className="text-fg-muted">
          {showDefaultsSaved ? (
            <>
              <Check size={14} className="text-accent" aria-hidden="true" />
              <span className="text-accent">{t('calendar.defaultsSaved')}</span>
            </>
          ) : (
            <>
              <Save size={14} aria-hidden="true" />
              {t('calendar.saveAsDefault')}
            </>
          )}
        </Button>
    </>
  );

  return (
    <FullScreenDialog
      open
      onClose={onClose}
      title={initial && !isDuplicate ? t('calendar.editEvent') : t('calendar.newEvent')}
    >
      {formBody}
    </FullScreenDialog>
  );
}

// ── Event Detail Modal ───────────────────────────────────────────────────────

/** Exportiert für Tests, wie `EventFormModal` (die Spec dazu fiel im Schnitt 2870a69d). */
/**
 * 2076 (0.1.68): the card of a cancelled appointment whose cancellation is not
 * over there yet — title (struck through), time and ONE line. No invitee list:
 * an „Ausstehend" beside a cancellation would be false. No edit, no delete, no
 * „wiederherstellen". At the X, „Erneut senden" below the line sends the same
 * cancellation again to exactly the ones it ended for.
 */
function WithdrawnEventModal({ echo, onClose }: { echo: ShownEcho<EventEcho>; onClose: () => void }) {
  const { t } = useTranslation();
  const MONTHS = t('calendar.months', { returnObjects: true }) as string[];
  const dateObj = parseDate(echo.date);
  const resend = echo.endedTargets.length === 0 ? null : () => {
    window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
      detail: { ...echo.cancel, inviteeDeviceIds: echo.endedTargets },
    }));
  };
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className={`inset-visible z-50 ${OVERLAY_BG} flex items-center justify-center p-4`}
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.9, opacity: 0 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-background rounded-3xl border border-line p-6 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={echo.title}
      >
        <h2 className="text-xl font-bold text-fg mb-1 line-through">{echo.title}</h2>
        <p className="text-sm text-fg-muted mb-4">
          {dateObj.getDate()}. {MONTHS[dateObj.getMonth()]} {dateObj.getFullYear()}
          {echo.duration !== "allday" && ` | ${t('calendar.atTime', { time: echo.startTime })}`}
        </p>
        <WithdrawalLine state={echo.state} kind="cancel" onResend={resend} />
        <div className="mt-6">
          <Button variant="secondary" block onClick={onClose}>{t('common.close')}</Button>
        </div>
      </motion.div>
    </motion.div>
  );
}

export function EventDetailModal({
  event, instanceDate, onClose, onEdit, onDuplicate, onDelete, onRsvp, onKeepRevoked, onDeleteRevoked,
  onSkipDay, onRestoreDay, myRsvp,
}: {
  event: CalendarEvent;
  instanceDate?: string | null;
  onClose: () => void;
  onEdit: () => void;
  onDuplicate?: () => void;
  onDelete: (scope?: RecurrenceScope) => void;
  onRsvp?: (eventId: string, status: Exclude<InviteStatus, "pending">) => void;
  /** 2842g: meine gespeicherte Antwort auf diese Einladung — die Pille, die leuchtet. */
  myRsvp?: InviteStatus;
  /** 817h: „Behalten"/„Löschen" auf einer zurückgezogenen Einladung (Termin-Rückzug). */
  onKeepRevoked?: (eventId: string) => void;
  onDeleteRevoked?: (eventId: string) => void;
  /** 5.4.4: diesen Tag einer Spanne ausfallen lassen bzw. wieder aufnehmen. */
  onSkipDay?: (date: string) => void;
  onRestoreDay?: (date: string) => void;
}) {
  const { t } = useTranslation();
  const MONTHS = t('calendar.months', { returnObjects: true }) as string[];
  // Bei Klick auf eine Serien-Instanz: Datum + Confirm-Scope beziehen sich auf das Klick-Datum, nicht das Master-Datum.
  const displayDateStr = instanceDate ?? event.date;
  // Auch das erste Vorkommen bekommt die Umfang-Wahl (2944b #4) — vorher
  // löschte ein Bestätigen dort die ganze Serie.
  const isSeriesInstance = !!(event.rrule && instanceDate);
  const [showConfirm, setShowConfirm] = useState(false);
  // 3276: der Umfang einer Serie wird in Stufe 1 gewählt (0.1.8) — vorgewählt
  // ist der kleinste, „nur diesen Termin".
  const [deleteScope, setDeleteScope] = useState<RecurrenceScope>('one');
  // Bearbeiten/Löschen/Duplizieren nur am eigenen Termin (Audit P7-4): eine
  // empfangene Einladung, ein Haus- oder Abo-Termin liegt nicht in `events` —
  // Löschen fand nichts, Bearbeiten legte eine `invite-…`-Kopie bei mir an.
  // Eine zurückgezogene Einladung behält/löscht man über ihr Banner.
  const isOwn = isDraggableOwnEvent(event.id);
  const c = getColor(event.color);
  const dateObj = parseDate(displayDateStr);
  // Spanne (5.4.4): Bei einer Serien-Instanz wandert sie auf das angeklickte
  // Vorkommen — der angeklickte TAG ist dabei nicht ihr Anfang (er kann mitten
  // in der Spanne liegen), darum kommt der Anfang aus dem Stück dieses Tages.
  const instanceStart = expandEventSegments(event, displayDateStr, displayDateStr)[0]?.instanceDate ?? event.date;
  const span = resolveSpan(event, instanceStart);
  const spanRangeLabel = span.dayCount > 1
    ? t(span.continuous ? 'calendar.spanRangeContinuous' : 'calendar.spanRange', {
        from: formatDayMonth(span.startDate, MONTHS),
        to: formatDayMonth(span.endDate, MONTHS),
        days: span.dayCount,
      })
    : null;
  const spanHint = spanHintText(event, t);
  // Ausgefallene Tage (5.4.4): nur die aus DIESER Spanne — bei einer Serie
  // gehören die anderer Vorkommen nicht hierher. `exdates` zählen mit: vor
  // 3196 lagen ausgefallene Tage dort.
  const skipped = skippedDaySet(event);
  const skippedDays = span.dayCount > 1
    ? [...skipped].filter((d) => d >= span.startDate && d <= span.endDate).sort()
    : [];
  // Ausfallen lassen geht nur an einem Tag, der wirklich zur Spanne gehört, und
  // nur bei eigenen Terminen (fremde/synthetische ändern wir nicht). Der letzte
  // noch stehende Tag bleibt (3196): sonst stünde die Spanne nirgends mehr im
  // Kalender, und ihr Zurücknehmen wäre nicht mehr zu erreichen.
  const canSkipDay = span.dayCount > 1
    && isOwn
    && displayDateStr >= span.startDate
    && displayDateStr <= span.endDate
    && !skipped.has(displayDateStr)
    && new Set(eventSegments(event, instanceStart).map((seg) => seg.date).filter((d) => !skipped.has(d))).size > 1;
  // Bestand, bei dem „Privat" die Einladung zurückhielt (1389): eine empfangene
  // Einladung („invite-…") trägt dieselben Felder und ist trotzdem nicht
  // gemeint — was bei MIR nie losging, kann nur mein eigener Termin sein.
  const neverSent = !event.id.startsWith("invite-") && shieldWithheldDelivery(event);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className={`inset-visible z-50 ${OVERLAY_BG} flex items-center justify-center p-4`}
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.9, opacity: 0 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-background rounded-3xl border border-line p-6 shadow-2xl"
      >
        {/* Color bar */}
        <div className={`w-full h-1.5 rounded-full ${colorBgClass(event.color)} mb-4`} />

        <h2 className="text-xl font-bold text-fg mb-1">{event.title}</h2>
        {event.shielded && (
          <p className="flex items-center gap-1.5 text-xs text-icon-violet mb-1">
            <EyeOff size={14} className="shrink-0" aria-hidden="true" />
            {t('calendar.shieldedBadge')}
          </p>
        )}
        <p className="text-sm text-fg-muted mb-4">
          {dateObj.getDate()}. {MONTHS[dateObj.getMonth()]} {dateObj.getFullYear()}
          {event.duration !== "allday" && ` | ${t('calendar.atTime', { time: event.startTime })}`}
        </p>

        <div className="flex items-center gap-2 text-sm text-fg-muted mb-2">
          <Clock size={14} />
          <span>
            {event.duration === "allday"
              ? t('calendar.allDay')
              : `${event.startTime} – ${dayWindowEndTime(event.startTime, durationMinutes(event.duration, event.customDurationMinutes))}`}
          </span>
        </div>

        {/* Spanne (5.4.4): über welche Tage der Termin geht und was die
            Uhrzeiten darin bedeuten. Steht nur da, wenn es etwas zu sagen gibt —
            ein normaler Ein-Tages-Termin zeigt die Zeile nicht. */}
        {spanRangeLabel && (
          <div className="flex items-center gap-2 text-sm text-fg-muted mb-2">
            <CalendarRange size={14} aria-hidden="true" />
            <span>{spanRangeLabel}</span>
          </div>
        )}
        {spanHint && <p className="text-xs text-fg-muted mb-2">{spanHint}</p>}

        {((event.reminders && event.reminders.length > 0) || event.reminder !== "none") && (
          <div className="flex items-center gap-2 text-sm text-fg-muted mb-2">
            <span>{t('calendar.reminderLabel', { label: event.reminders && event.reminders.length > 0 ? multiReminderSummary(event.reminders, t) : reminderSummary(event.reminder, event.customReminderMinutes, t) })}</span>
          </div>
        )}

        {event.label && (
          <div className="flex items-center gap-2 text-sm text-fg-muted mb-2">
            <Tag size={14} />
            <span>{event.label}</span>
          </div>
        )}

        {event.rrule && (
          <div className="flex items-center gap-2 text-sm text-fg-muted mb-2">
            <Repeat size={14} />
            <span>{rruleLabel(event.rrule, t)}</span>
          </div>
        )}

        {/* Ausgefallene Tage einer Spanne (5.4.4): die Spanne bleibt bestehen,
            der Tag verschwindet nur aus dem Kalender. Weil er dort nicht mehr
            auftaucht, steht das Zurücknehmen hier — an jedem anderen Tag
            derselben Spanne erreichbar. */}
        {skippedDays.length > 0 && onRestoreDay && (
          <div className="flex items-start gap-2 text-sm text-fg-muted mb-2">
            <CalendarX2 size={14} className="mt-1 shrink-0" aria-hidden="true" />
            <div className="flex flex-wrap gap-1.5">
              {skippedDays.map((d) => (
                <button
                  key={d}
                  onClick={() => onRestoreDay(d)}
                  className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-xl bg-surface hover:bg-surface-2 text-xs text-fg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  aria-label={t('calendar.restoreDay', { date: formatDayMonth(d, MONTHS) })}
                >
                  <span className="line-through">{formatDayMonth(d, MONTHS)}</span>
                  <RotateCcw size={12} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}

        {event.address && (
          <div className="flex items-start gap-2 text-sm text-fg-muted mt-3 p-3 rounded-xl bg-surface">
            <span className="shrink-0">📍</span>
            <span className="whitespace-pre-wrap break-words">{event.address}</span>
          </div>
        )}

        {event.note && (
          <p className="text-sm text-fg-muted mt-3 p-3 rounded-xl bg-surface whitespace-pre-wrap break-words">{event.note}</p>
        )}

        {/* Selbst-Teilnahme (5.66): der Termin läuft nur für die Eingeladenen —
            ihren Stand sehe ich weiter unten, mein eigener Kalender bleibt
            davon unberührt (keine Erinnerung, kein Zeit-Konflikt). */}
        {event.organizerAttending === false && (
          <div className="flex items-center gap-2 text-sm text-fg-muted mt-3">
            <CornerDownRight size={14} aria-hidden="true" />
            <span>{t('calendar.eventAssignedByMe')}</span>
          </div>
        )}

        {/* Invitees display */}
        {event.invitees && event.invitees.length > 0 && (
          <div className="mt-3">
            <p className="text-xs text-fg-muted font-bold mb-1.5">{t('calendar.invitees')}</p>
            {/* 1834 (0.1.68): EINE Zeile über den Eingeladenen — der Zustand
                meiner Einladung, nie an den einzelnen Namen. Nur an meinem
                eigenen Termin; eine empfangene Einladung trägt keine Liste. */}
            {!event.id.startsWith("invite-") && (
              <InvitationSendingLine event={event} myDeviceId={loadIdentity()?.deviceId ?? ""} />
            )}
            <div className="space-y-1">
              {event.invitees.map((inv) => (
                <div key={inv.deviceId} className="flex items-center gap-2 text-sm">
                  <span className={`w-2 h-2 rounded-full ${
                    inv.status === "accepted" ? "bg-accent" :
                    inv.status === "declined" ? "bg-danger" :
                    inv.status === "maybe" ? "bg-warning" : "bg-surface-2"
                  }`} />
                  <span className="text-fg-muted">{pickerLabel(inv.deviceId, inv.displayName)}</span>
                  {/* „Ausstehend" heißt: die Einladung liegt beim Menschen und
                      die Antwort fehlt. Beim Bestand, bei dem nie etwas
                      losging (1389), wäre das eine falsche Aussage — dort steht
                      der Satz EINMAL in der Zeile darüber und nicht am Namen. */}
                  {!neverSent && (
                    <span className="text-xs text-fg-muted">{t(`calendar.rsvp${inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}`)}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 817h: Rückzugs-Banner — der Organizer hat den geteilten Termin gelöscht
            oder mich entfernt → Behalten (eigener Termin) / Löschen. Statt RSVP. */}
        {event.id.startsWith("invite-") && event.revoked && (
          <div className="mt-4">
            <NoticeBox tone="warning" icon={<AlertTriangle size={16} aria-hidden="true" />}>
              <p className="font-semibold">
                {event.revoked.origin === "removed"
                  ? t('calendar.eventRevokedRemovedTitle')
                  : t('calendar.eventRevokedDeletedTitle')}
              </p>
              <p className="mt-0.5">
                {event.revoked.origin === "removed"
                  ? t('calendar.eventRevokedRemovedBody')
                  : t('calendar.eventRevokedDeletedBody')}
              </p>
              <div className="flex flex-wrap gap-2 mt-2.5">
                {!event.shielded && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onKeepRevoked?.(event.id.replace("invite-", ""))}
                    aria-label={t('calendar.eventRevokedKeepAria', { title: event.title })}
                  >
                    {t('calendar.eventRevokedKeep')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => onDeleteRevoked?.(event.id.replace("invite-", ""))}
                  aria-label={t('calendar.eventRevokedDeleteAria', { title: event.title })}
                >
                  {t('calendar.eventRevokedDelete')}
                </Button>
              </div>
            </NoticeBox>
          </div>
        )}

        {/* RSVP buttons for received invitations */}
        {event.id.startsWith("invite-") && onRsvp && !event.revoked && (
          <div className="mt-4">
            <p className="text-xs text-fg-muted font-bold mb-2">{t('calendar.yourResponse')}</p>
            {/* 2842g: eine aus wenigen → ChoicePills (0.1.15, „The invitee's own
                answer is this row too"). Die gespeicherte Antwort leuchtet — auch die
                Zusage, die „Annehmen" an der Teilen-Zustimmung schon geschickt hat
                (1988). Ohne Farbton und Symbol: das Wort sagt, welche Antwort, die
                Kante, dass sie gewählt ist. Die schon gewählte noch einmal antippen
                schickt nichts — eine Pille wählt, sie wiederholt nicht. */}
            <ChoicePills<Exclude<InviteStatus, "pending">>
              ariaLabel={t('calendar.yourResponse')}
              options={[
                { value: "accepted", label: t('calendar.rsvpAccept') },
                { value: "maybe", label: t('calendar.rsvpMaybe') },
                { value: "declined", label: t('calendar.rsvpDecline') },
              ]}
              value={myRsvp && myRsvp !== "pending" ? myRsvp : null}
              onChange={(status) => {
                if (status === myRsvp) return;
                onRsvp(event.id.replace("invite-", ""), status);
              }}
            />
            {/* 1834 (0.1.68): EINE Zeile UNTER der Antwort-Reihe. Vor der ersten
                Antwort sagt sie, was die Reihe ohne leuchtende Pille heißt; danach
                ist sie der Zustand meiner Antwort. Nie beide. */}
            {!myRsvp || myRsvp === "pending" ? (
              <p className="mt-2 mb-1.5 text-xs text-fg-muted">{t('calendar.notAnsweredYet')}</p>
            ) : (
              <AnswerSendingLine eventId={event.id.replace("invite-", "")} organizerDeviceId={event.organizerDeviceId} />
            )}
          </div>
        )}

        {/* „Diesen Tag ausfallen lassen" (5.4.4): nur bei einer Spanne, und nur
            am angetippten Tag. Löscht nichts — der Termin läuft weiter, dieser
            eine Tag fällt nur aus (Schulung 3.–7., Dienstag fällt aus). */}
        {canSkipDay && onSkipDay && (
          <Button variant="secondary" onClick={() => onSkipDay(displayDateStr)} block className="mt-6 font-bold">
            <CalendarX2 size={16} aria-hidden="true" /> {t('calendar.skipDay')}
          </Button>
        )}

        {onDuplicate && isOwn && (
          <Button variant="secondary" onClick={onDuplicate} block className={canSkipDay && onSkipDay ? "mt-3 font-bold" : "mt-6 font-bold"}>
            <Copy size={16} aria-hidden="true" /> {t('calendar.duplicate')}
          </Button>
        )}

        {isOwn && (
          <div className={`flex gap-3 ${onDuplicate ? "mt-3" : "mt-6"}`}>
            <Button variant="secondary" onClick={onEdit} className="flex-1 font-bold">
              <Edit2 size={16} /> {t('common.edit')}
            </Button>
            <Button
              variant="soft"
              tone="danger"
              onClick={() => { setDeleteScope('one'); setShowConfirm(true); }}
              className="flex-1 font-bold"
            >
              <Trash2 size={16} aria-hidden="true" /> {t('common.delete')}
            </Button>
          </div>
        )}

        {/* 3276: Löschen fragt zweimal (0.1.8). Bei einer Serien-Instanz steht
            die Umfang-Wahl in Stufe 1, und Stufe 2 sagt, was danach weg ist. */}
        <ConfirmDialog
          open={isOwn && showConfirm}
          onOpenChange={setShowConfirm}
          layer="stacked"
          title={t('calendar.deleteTitle', { title: event.title })}
          description={isSeriesInstance ? t('calendar.recurDeletePrompt') : undefined}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          variant="delete"
          finalDescription={!isSeriesInstance ? t('calendar.deleteFinalOne')
            : deleteScope === 'future' ? t('calendar.deleteFinalFuture')
            : deleteScope === 'all' ? t('calendar.deleteFinalAll')
            : t('calendar.deleteFinalOne')}
          onConfirm={() => { if (isSeriesInstance) onDelete(deleteScope); else onDelete(); }}
        >
          {isSeriesInstance && (
            <RadioCardGroup<RecurrenceScope>
              ariaLabel={t('calendar.recurDeletePrompt')}
              options={[
                { value: 'one', label: t('calendar.recurScopeOne') },
                { value: 'future', label: t('calendar.recurScopeFuture') },
                { value: 'all', label: t('calendar.recurScopeAll') },
              ]}
              value={deleteScope}
              onChange={setDeleteScope}
            />
          )}
        </ConfirmDialog>
      </motion.div>
    </motion.div>
  );
}

// ── Time Block Editor ───────────────────────────────────────────────────────

const WEEKDAY_INDICES = [0, 1, 2, 3, 4, 5, 6]; // Mon-Sun

// ── Contact/List helpers for DND picker ───────────────────────────────────

const DEFAULT_TABS: Tab[] = [
  { id: "all", label: "Alle" },
  { id: "family", label: "Familie" },
  { id: "friends", label: "Freunde" },
  { id: "work", label: "Arbeit" },
  { id: "child", label: "Kinder" },
  { id: "other", label: "Sonstige" },
];

function loadTabs(): Tab[] {
  try {
    const saved = JSON.parse(localStorage.getItem('aregoland_tabs') ?? '');
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch { /* ignore */ }
  return DEFAULT_TABS;
}

interface PickerEntry {
  id: string;
  label: string;
  kind: 'contact' | 'list';
}

function loadPickerEntries(): PickerEntry[] {
  const savedCats: Record<string, string[]> = (() => { try { return JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}'); } catch { return {}; } })();
  const contacts: PickerEntry[] = loadContacts().map((c) => ({
    id: c.deviceId,
    label: pickerLabel(c.deviceId, c.displayName),
    kind: 'contact' as const,
  }));
  const tabs = loadTabs().filter(t => t.id !== 'all' && !t.hidden);
  const lists: PickerEntry[] = tabs.map((t) => ({
    id: `list:${t.id}`,
    label: t.label,
    kind: 'list' as const,
  }));
  return [...lists, ...contacts];
}

// ── Do-Not-Disturb Settings Sub-Form ──────────────────────────────────────

function DndSettingsForm({
  dnd, onChange,
}: {
  dnd: DoNotDisturbSettings;
  onChange: (dnd: DoNotDisturbSettings) => void;
}) {
  const { t } = useTranslation();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const entries = useMemo(() => loadPickerEntries(), []);

  const modes: { value: DndNotificationMode; label: string }[] = [
    { value: 'silent', label: t('calendar.dndSilent') },
    { value: 'vibration', label: t('calendar.dndVibration') },
    { value: 'normal', label: t('calendar.dndNormal') },
  ];

  const selected = dnd.allowedContacts ?? [];
  const toggleEntry = (id: string) => {
    const next = selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
    onChange({ ...dnd, allowedContacts: next });
  };
  const removeEntry = (id: string) => {
    onChange({ ...dnd, allowedContacts: selected.filter(x => x !== id) });
  };

  // 1187: Fehlt der Eintrag (Kontakt oder Liste inzwischen gelöscht), stand hier
  // die rohe Geräte-Kennung — eine gelöschte Person bleibt ja in `allowedContacts`
  // stehen. Die Auflösung endet bei der AL-ID bzw. „Unbekannt"; eine verwaiste
  // Listen-Kennung (`list:…`) findet dort ohnehin nichts und bekommt denselben
  // Platzhalter.
  const labelFor = (id: string) => entries.find(e => e.id === id)?.label ?? resolvePeerLabel(id);
  const kindFor = (id: string) => entries.find(e => e.id === id)?.kind ?? 'contact';

  const filtered = entries.filter(e =>
    !pickerSearch || e.label.toLowerCase().includes(pickerSearch.toLowerCase())
  );

  return (
    <div className="space-y-3 mt-2">
      {/* Wer darf mich erreichen? — Contact/List Picker */}
      <div>
        <label className="text-xs text-fg-muted mb-1 flex items-center gap-1.5">
          <Users size={12} /> {t('calendar.dndAllowedContacts')}
        </label>

        {/* Selected tags/pills */}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={pickerOpen}
          aria-haspopup="listbox"
          aria-label={t('calendar.dndAllowedContacts')}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPickerOpen(!pickerOpen); } }}
          className={`min-h-[44px] flex flex-wrap items-center gap-1.5 p-1.5 rounded-lg border border-line bg-surface cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${pickerOpen ? 'border-accent' : ''}`}
          onClick={() => setPickerOpen(!pickerOpen)}
        >
          {selected.length === 0 && (
            <span className="text-xs text-fg-muted px-1 py-1">{t('calendar.dndContactsPlaceholder')}</span>
          )}
          {/* Schildchen mit Entfernen-Kreuz (0.1.39) — 44 px statt der früheren
              10 px, und der Name sagt, WEN das Kreuz wegnimmt. Der Ton bleibt
              die Kennung „Liste oder Mensch", die auch die Users-Glyphe trägt.
              Der Kasten darum öffnet beim Klick die Liste; der Baustein reicht
              kein Ereignis an `onRemove` durch, darum fängt die Hülle den Klick
              ab, sobald er aus einem Knopf kommt — sonst klappte die Liste beim
              Entfernen zusätzlich auf. */}
          {selected.map((id) => (
            <span
              key={id}
              onClick={(e) => { if ((e.target as HTMLElement).closest('button')) e.stopPropagation(); }}
            >
              <Badge
                tone={kindFor(id) === 'list' ? 'violet' : 'accent'}
                icon={kindFor(id) === 'list' ? Users : undefined}
                onRemove={() => removeEntry(id)}
                removeLabel={t('calendar.dndEntryRemove', { name: labelFor(id) })}
              >
                {labelFor(id)}
              </Badge>
            </span>
          ))}
        </div>

        {/* Dropdown picker */}
        {pickerOpen && (
          <div className="mt-1 rounded-lg border border-line bg-background overflow-hidden max-h-48 flex flex-col">
            <div onClick={(e) => e.stopPropagation()}>
              <TextField
                form="search"
                size="sm"
                ariaLabel={t('calendar.dndContactsPlaceholder')}
                value={pickerSearch}
                onChange={setPickerSearch}
                placeholder={t('calendar.dndContactsPlaceholder')}
                autoFocus
              />
            </div>
            {/* Randbündig (0.1.50, Stufe 0) in der Auswahl-Karte — Zeile trägt ihren Rand selbst. */}
            <div className={`overflow-y-auto flex-1 ${FLUSH_EDGE}`}>
              {filtered.length === 0 && (
                <p className="text-xs text-fg-muted text-center py-3">—</p>
              )}
              {filtered.map((e) => {
                const isSelected = selected.includes(e.id);
                return (
                  <button
                    key={e.id}
                    onClick={(ev) => { ev.stopPropagation(); toggleEntry(e.id); }}
                    aria-pressed={isSelected}
                    className={`w-full flex items-center gap-2 px-3 min-h-[44px] text-xs text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                      isSelected ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-surface'
                    }`}
                  >
                    {/* Die Users-Glyphe bleibt im Modul-Ton: sie kennzeichnet
                        „das ist eine Liste" und ist damit eine Kennung, keine
                        Knopf-Farbe (0.1.7). */}
                    {e.kind === 'list' && <Users size={12} className="text-icon-violet shrink-0" aria-hidden="true" />}
                    <span className="flex-1 truncate">{e.label}</span>
                    {isSelected && <Check size={12} className="text-accent shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Benachrichtigungsmodus */}
      <div>
        <span className="text-xs text-fg-muted mb-1 block">{t('calendar.dndNotificationMode')}</span>
        <ChoicePills<DndNotificationMode>
          options={modes}
          value={dnd.notificationMode}
          onChange={(notificationMode) => onChange({ ...dnd, notificationMode })}
          ariaLabel={t('calendar.dndNotificationMode')}
        />
      </div>
    </div>
  );
}

// ── Urlaub / Auszeit + Ersatz-Block (5.10.3) ────────────────────────────────

/** Wert im „Stattdessen gilt"-Feld, der die Anlege-Form aufklappt. */
const SUBSTITUTE_NEW = "__new__";

/** Entwurf eines direkt in der Urlaubs-Box angelegten Ersatz-Blocks. */
interface SubstituteDraft {
  name: string;
  color: string;
  blockType: string;
  isInterruptible: boolean;
}

/**
 * Die „Urlaub / Auszeit"-Box eines Zeitblocks: Datumsbereiche plus je Eintrag
 * das Feld „Stattdessen gilt" (Ersatz-Block, 5.10.3). Leer heißt wie bisher:
 * der Block fällt an diesen Tagen aus. Gefüllt heißt: der gewählte Block steht
 * im Zeitfenster des Originals.
 *
 * Bearbeiten-Form und Anlegen-Form teilen sich diese Box, damit beide Wege
 * gleich aussehen und gleich viel können.
 */
/** A vacation range that ends before it starts matches no day — the block would not pause and nothing would say why. */
function exceptionsValid(exceptions: TimeBlockException[]): boolean {
  return exceptions.every((ex) => ex.endDate >= ex.startDate);
}

function VacationSection({
  exceptions,
  onChange,
  selectableBlocks,
  selfId,
  blockTypeDefs,
  onCreateBlock,
}: {
  exceptions: TimeBlockException[];
  onChange: (next: TimeBlockException[]) => void;
  /** Als Ersatz wählbare Blöcke — inkl. der hier gerade neu angelegten. */
  selectableBlocks: TimeBlock[];
  /** Eigene ID: ein Block kann nicht sein eigener Ersatz sein. */
  selfId?: string;
  blockTypeDefs: BlockTypeDef[];
  /** Legt einen Ersatz-Block an und liefert dessen ID zurück. */
  onCreateBlock: (draft: SubstituteDraft) => string;
}) {
  const { t } = useTranslation();
  // Für welchen Ausnahme-Eintrag steht die Anlege-Form offen (immer höchstens einer).
  const [newFor, setNewFor] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftType, setDraftType] = useState("leisure");
  const [draftColor, setDraftColor] = useState("green");
  const [draftInterruptible, setDraftInterruptible] = useState(true);

  const choices = selectableBlocks.filter((b) => b.id !== selfId);

  const patch = (id: string, fields: Partial<TimeBlockException>) =>
    onChange(exceptions.map((e) => (e.id === id ? { ...e, ...fields } : e)));

  const resetDraft = () => {
    setNewFor(null);
    setDraftName("");
    setDraftType("leisure");
    setDraftColor("green");
    setDraftInterruptible(true);
  };

  const createFor = (exId: string) => {
    const name = draftName.trim();
    if (!name) return;
    const id = onCreateBlock({
      name,
      color: draftColor,
      blockType: draftType,
      isInterruptible: draftInterruptible,
    });
    patch(exId, { substituteBlockId: id });
    resetDraft();
  };

  return (
    <div>
      <p className="text-xs text-fg-muted mb-2">{t('calendar.vacationHint')}</p>
      {exceptions.length === 0 && (
        <p className="text-xs text-fg-muted italic mb-1">{t('calendar.noVacation')}</p>
      )}
      {exceptions.map((ex) => {
        // Zeigt der Verweis ins Leere (Block inzwischen gelöscht, z.B. vom
        // anderen Gerät weggesynct), steht hier wieder „Nichts" — und genau das
        // passiert an diesen Tagen dann auch: der Block fällt aus.
        const current = choices.some((b) => b.id === ex.substituteBlockId)
          ? (ex.substituteBlockId as string)
          : "";
        const labelId = `tb-sub-label-${ex.id}`;
        return (
          <div key={ex.id} className="rounded-xl border border-line p-2 mb-2 space-y-2">
            {/* Die Datums-Felder behalten die volle Breite — der Entfernen-Knopf
                sitzt in der Zeile darunter, sonst schneidet er das Datum ab. */}
            <div className="grid grid-cols-2 gap-2">
              <TextField
                form="date"
                label={t('calendar.exceptionFrom')}
                value={ex.startDate}
                onChange={(next) => patch(ex.id, { startDate: next, endDate: ex.endDate < next ? next : ex.endDate })}
              />
              <TextField
                form="date"
                label={t('calendar.exceptionTo')}
                value={ex.endDate}
                onChange={(next) => patch(ex.id, { endDate: next })}
                error={ex.endDate < ex.startDate ? t('calendar.exceptionEndBeforeStart') : undefined}
              />
            </div>

            {/* Stattdessen gilt: vorhandenen Block wählen oder neuen anlegen */}
            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <label id={labelId} className="text-xs text-fg-muted mb-1 block">
                  {t('calendar.substituteLabel')}
                </label>
                <SelectField
                  ariaLabelledBy={labelId}
                  value={newFor === ex.id ? SUBSTITUTE_NEW : current}
                  onChange={(v) => {
                    if (v === SUBSTITUTE_NEW) {
                      setNewFor(ex.id);
                      return;
                    }
                    if (newFor === ex.id) resetDraft();
                    patch(ex.id, { substituteBlockId: v || undefined });
                  }}
                  options={[
                    { value: "", label: t('calendar.substituteNone') },
                    ...choices.map((b) => ({
                      value: b.id,
                      label: b.name,
                      icon: <BlockTypeGlyph typeId={effectiveBlockType(b)} defs={blockTypeDefs} size={14} />,
                    })),
                    { value: SUBSTITUTE_NEW, label: t('calendar.substituteNew') },
                  ]}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('common.delete')}
                className="shrink-0"
                onClick={() => {
                  if (newFor === ex.id) resetDraft();
                  onChange(exceptions.filter((e) => e.id !== ex.id));
                }}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </div>

            {newFor === ex.id && (
              <div className="rounded-xl border border-line bg-surface p-2 space-y-2">
                <TextField
                  label={t('calendar.blockName')}
                  value={draftName}
                  onChange={setDraftName}
                  placeholder={t('calendar.substituteNamePlaceholder')}
                />
                <div>
                  <label className="text-xs text-fg-muted mb-1 block">{t('calendar.blockType')}</label>
                  <SelectField
                    ariaLabel={t('calendar.blockType')}
                    value={draftType}
                    onChange={(id) => {
                      setDraftType(id);
                      const def = blockTypeDefs.find((d) => d.id === id);
                      if (def?.color) setDraftColor(def.color);
                    }}
                    options={blockTypeDefs.map((d) => ({
                      value: d.id,
                      label: blockTypeLabel(d, t),
                      icon: <BlockTypeGlyph typeId={d.id} defs={blockTypeDefs} size={14} />,
                    }))}
                  />
                </div>
                <div>
                  <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
                  <ColorPicker
                    value={toPaletteTone(draftColor)}
                    onChange={setDraftColor}
                    ariaLabel={t('calendar.colorPickerTitle')}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={draftInterruptible} onChange={setDraftInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
                <p className="text-xs text-fg-muted">{t('calendar.substituteNewHint')}</p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => createFor(ex.id)} disabled={!draftName.trim()} className="flex-1">
                    {t('calendar.substituteCreate')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={resetDraft} className="flex-1">
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <Button
        onClick={() => {
          const today = toDateStr(new Date());
          onChange([...exceptions, { id: `exc-${Date.now()}`, startDate: today, endDate: today }]);
        }}
        variant="ghost"
        size="sm"
        className="text-xs font-medium"
      >
        + {t('calendar.addVacation')}
      </Button>
    </div>
  );
}

/** Ein in der Urlaubs-Box angelegter Ersatz-Block: gilt nur als Ersatz, hat
 *  darum keine eigenen Wochentage (siehe 5.10.3). Zeiten erbt er vom Block, in
 *  dem er angelegt wurde — sie zählen erst, wenn ihm jemand Wochentage gibt. */
function buildSubstituteBlock(draft: SubstituteDraft, startTime: string, endTime: string): TimeBlock {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: draft.name,
    daysOfWeek: [],
    startTime,
    endTime,
    isInterruptible: draft.isInterruptible,
    blockType: draft.blockType,
    priority: 0,
    color: draft.color,
  };
}

// ── Sortable Block Item (Drag & Drop + Expandable Edit) ─────────────────

function SortableBlockItem({
  block, index, weekdays, weekdaysFull, weekdayIndices, onRemove, onUpdate,
  blockTypeDefs, onManageTypes, allBlocks,
}: {
  block: TimeBlock; index: number; weekdays: string[]; weekdaysFull: string[]; weekdayIndices: number[];
  onRemove: (id: string) => void;
  /** `created`: in der Urlaubs-Box neu angelegte Ersatz-Blöcke — sie werden im
   *  selben Zug wie die Änderung gespeichert, sonst zeigt die Ausnahme auf
   *  einen Block, den es noch nicht gibt. */
  onUpdate: (updated: TimeBlock, created?: TimeBlock[]) => void;
  blockTypeDefs: BlockTypeDef[];
  onManageTypes: () => void;
  /** Alle Blöcke des Editors — Auswahl für „Stattdessen gilt" (5.10.3). */
  allBlocks: TimeBlock[];
}) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition } = useSortableItem(block.id);
  const style = { transform, transition };
  const [expanded, setExpanded] = useState(false);

  // Local edit state — initialized from block, synced on save
  const [editName, setEditName] = useState(block.name);
  const [editDays, setEditDays] = useState<number[]>([...block.daysOfWeek]);
  const [editStart, setEditStart] = useState(block.startTime);
  const [editEnd, setEditEnd] = useState(block.endTime);
  const [editInterruptible, setEditInterruptible] = useState(block.isInterruptible);
  const [editBufferBefore, setEditBufferBefore] = useState(block.bufferBefore?.minutes?.toString() ?? "");
  const [editBufferBeforeName, setEditBufferBeforeName] = useState(block.bufferBefore?.name ?? "");
  const [editBufferAfter, setEditBufferAfter] = useState(block.bufferAfter?.minutes?.toString() ?? "");
  const [editBufferAfterName, setEditBufferAfterName] = useState(block.bufferAfter?.name ?? "");
  const [showBuffer, setShowBuffer] = useState(!!(block.bufferBefore || block.bufferAfter));
  const [showInterruptible, setShowInterruptible] = useState(false);
  const [editExceptions, setEditExceptions] = useState<TimeBlockException[]>(block.exceptions ?? []);
  const [showVacation, setShowVacation] = useState((block.exceptions?.length ?? 0) > 0);
  // Ersatz-Blöcke, die in der Urlaubs-Box angelegt, aber noch nicht gespeichert
  // wurden — sie reisen mit dem Speichern des Blocks mit.
  const [pendingBlocks, setPendingBlocks] = useState<TimeBlock[]>([]);
  const [editDnd, setEditDnd] = useState<DoNotDisturbSettings>(
    block.doNotDisturb ?? { enabled: false, allowedContacts: [], notificationMode: 'silent' }
  );
  const [showDnd, setShowDnd] = useState(editDnd.enabled);
  const [editReminders, setEditReminders] = useState<TimeBlockReminder[]>(block.reminders ?? []);
  const [showReminders, setShowReminders] = useState(editReminders.length > 0);
  const [editColor, setEditColor] = useState(block.color ?? "blue");
  const [editBlockType, setEditBlockType] = useState<string>(effectiveBlockType(block));

  // Beim Aufklappen frisch vom Block füllen (3192): der Block kann sich seit dem
  // ersten Zeichnen geändert haben (anderes Gerät), und ein alter Feldstand
  // überschriebe diese Änderung beim Speichern.
  const seedFromBlock = () => {
    setEditName(block.name);
    setEditDays([...block.daysOfWeek]);
    setEditStart(block.startTime);
    setEditEnd(block.endTime);
    setEditInterruptible(block.isInterruptible);
    setEditBufferBefore(block.bufferBefore?.minutes?.toString() ?? "");
    setEditBufferBeforeName(block.bufferBefore?.name ?? "");
    setEditBufferAfter(block.bufferAfter?.minutes?.toString() ?? "");
    setEditBufferAfterName(block.bufferAfter?.name ?? "");
    setShowBuffer(!!(block.bufferBefore || block.bufferAfter));
    setShowInterruptible(false);
    setEditExceptions(block.exceptions ?? []);
    setShowVacation((block.exceptions?.length ?? 0) > 0);
    setPendingBlocks([]);
    const dnd = block.doNotDisturb ?? { enabled: false, allowedContacts: [], notificationMode: 'silent' as const };
    setEditDnd(dnd);
    setShowDnd(dnd.enabled);
    setEditReminders(block.reminders ?? []);
    setShowReminders((block.reminders?.length ?? 0) > 0);
    setEditColor(block.color ?? "blue");
    setEditBlockType(effectiveBlockType(block));
  };
  const toggleExpanded = () => {
    if (!expanded) seedFromBlock();
    setExpanded(!expanded);
  };


  // Blöcke laufen nicht über Mitternacht: Ende <= Beginn wäre nirgends aktiv
  // (Raster, Nicht-stören, Export) — darum gar nicht erst speicherbar.
  const editWindowValid = isBlockWindowValid(editStart, editEnd);
  const editExceptionsValid = exceptionsValid(editExceptions);

  const saveEdit = () => {
    // Wochentage dürfen leer sein: ein Block, der nur als Ersatz einer
    // Unterbrechung dient (5.10.3), taucht von sich aus in keiner Woche auf.
    if (!editName.trim() || !editWindowValid || !editExceptionsValid) return;
    onUpdate({
      ...block,
      name: editName.trim(),
      daysOfWeek: [...editDays].sort((a, b) => a - b),
      startTime: editStart,
      endTime: editEnd,
      isInterruptible: editInterruptible,
      blockType: editBlockType,
      bufferBefore: editBufferBefore ? { minutes: parseInt(editBufferBefore), name: editBufferBeforeName.trim() || undefined } : undefined,
      bufferAfter: editBufferAfter ? { minutes: parseInt(editBufferAfter), name: editBufferAfterName.trim() || undefined } : undefined,
      // Off keeps the contact list: folding the section away no longer drops it.
      doNotDisturb: editDnd.enabled || (editDnd.allowedContacts?.length ?? 0) > 0 ? editDnd : undefined,
      reminders: editReminders.length > 0 ? editReminders : undefined,
      exceptions: editExceptions.length > 0 ? editExceptions : undefined,
      color: editColor,
    }, pendingBlocks);
    setPendingBlocks([]);
    setExpanded(false);
  };

  const tbc = tbColor(block.color);

  return (
    <div ref={setNodeRef} style={style} className={`rounded-xl border ${tbc.bg} ${tbc.border} overflow-hidden`}>
      {/* Collapsed header */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={expanded ? t('common.close') : t('common.edit')}
        className="flex items-center gap-2 p-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onClick={toggleExpanded}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleExpanded();
          }
        }}
      >
        <button
          type="button"
          {...handleProps}
          // Der Griff sitzt im aufklappbaren Kopf: Tasten-Ereignisse dürfen
          // nicht weiter nach oben laufen, sonst würde die Leertaste den Block
          // zusätzlich auf-/zuklappen.
          onKeyDown={(e) => { e.stopPropagation(); handleProps.onKeyDown(e); }}
          aria-label={t('dragSort.handle', { name: block.name })}
          className="p-1 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <GripVertical size={14} aria-hidden="true" />
        </button>
        <div className="text-sm font-bold text-fg-muted w-5 text-center">{index + 1}.</div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium flex items-center gap-1.5">
            <span className="text-fg-muted shrink-0" title={blockTypeLabel(blockTypeDefs.find((d) => d.id === effectiveBlockType(block)) ?? getBlockTypeDef(effectiveBlockType(block)), t)}>
              <BlockTypeGlyph typeId={effectiveBlockType(block)} defs={blockTypeDefs} size={12} />
            </span>
            {/* Ohne eigene Wochentage taucht der Block von sich aus nirgends auf —
                er dient nur als Ersatz einer Unterbrechung (5.10.3). */}
            <span className="truncate">{block.name} | {block.daysOfWeek.length === 0 ? t('calendar.substituteOnly') : `${formatDays(block.daysOfWeek, weekdays)} ${block.startTime}–${block.endTime}`} | {block.isInterruptible ? t('calendar.interruptibleYes') : t('calendar.interruptibleNo')}</span>
          </div>
          {(block.bufferBefore || block.bufferAfter) && (
            <div className="text-xs text-fg-muted mt-0.5">
              {block.bufferBefore && <span>{t('calendar.bufferBefore')}: {block.bufferBefore.minutes} min{block.bufferBefore.name ? ` (${block.bufferBefore.name})` : ""} </span>}
              {block.bufferAfter && <span>{t('calendar.bufferAfter')}: {block.bufferAfter.minutes} min{block.bufferAfter.name ? ` (${block.bufferAfter.name})` : ""}</span>}
            </div>
          )}
          {block.exceptions && block.exceptions.length > 0 && (
            <div className="text-xs text-icon-teal mt-0.5">{t('calendar.vacationLabel')}: {block.exceptions.length}</div>
          )}
          {block.doNotDisturb?.enabled && (
            <div className="text-xs text-icon-violet mt-0.5 flex items-center gap-1"><BellOff size={10} /> {t('calendar.dndActive')}</div>
          )}
        </div>
        <div className="flex items-center gap-1">
          {expanded ? <ChevronUp size={14} className="text-fg-muted" aria-hidden="true" /> : <ChevronDown size={14} className="text-fg-muted" aria-hidden="true" />}
          <Button variant="ghost" size="icon" onClick={(e) => { e.stopPropagation(); onRemove(block.id); }}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={t('common.delete')} className="hover:text-danger">
            <Trash2 size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Expanded edit form */}
      {expanded && (
        <div className="border-t border-line p-4 space-y-3">
          {/* Name */}
          <div>
            <TextField
              label={t('calendar.blockName')}
              value={editName}
              onChange={setEditName}
              placeholder={t('calendar.blockNamePlaceholder')}
            />
          </div>

          {/* Block-Typ */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-fg-muted block">{t('calendar.blockType')}</label>
              <Button type="button" variant="ghost" size="sm" onClick={onManageTypes} className="text-xs font-medium">
                <Settings size={12} aria-hidden="true" /> {t('calendar.manageTypes')}
              </Button>
            </div>
            <SelectField
              ariaLabel={t('calendar.blockType')}
              value={blockTypeDefs.some((d) => d.id === editBlockType) ? editBlockType : ""}
              onChange={setEditBlockType}
              options={[
                // Unbekannter (z.B. geloeschter) Typ bleibt als gesperrter
                // Eintrag sichtbar, damit die Zeile nicht leer wirkt.
                ...(blockTypeDefs.some((d) => d.id === editBlockType)
                  ? []
                  : [{
                      value: "",
                      label: blockTypeLabel(getBlockTypeDef(editBlockType), t),
                      disabled: true,
                      icon: <BlockTypeGlyph typeId={editBlockType} defs={blockTypeDefs} size={14} />,
                    }]),
                ...blockTypeDefs.map((d) => ({
                  value: d.id,
                  label: blockTypeLabel(d, t),
                  icon: <BlockTypeGlyph typeId={d.id} defs={blockTypeDefs} size={14} />,
                })),
              ]}
            />
          </div>

          {/* Color picker */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <ColorPicker
              value={toPaletteTone(editColor)}
              onChange={setEditColor}
              ariaLabel={t('calendar.colorPickerTitle')}
            />
          </div>

          {/* Wochentage — mehrere aus einer festen Menge (0.1.38). */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.days')}</label>
            <MultiSelect<number>
              ariaLabel={t('calendar.days')}
              form="pills"
              value={editDays}
              onChange={(next) => setEditDays([...next].sort((a, b) => a - b))}
              options={weekdayIndices.map((i) => ({
                value: i,
                label: weekdaysFull[i] ?? weekdays[i],
                shortLabel: weekdays[i],
              }))}
              summary={t('calendar.daysWhichSummary', { count: editDays.length, total: weekdayIndices.length })}
            />
          </div>

          {/* Time range */}
          <div className="grid grid-cols-2 gap-2">
            <TextField form="time" label={t('calendar.from')} value={editStart} onChange={setEditStart} />
            <TextField form="time" label={t('calendar.to')} value={editEnd} onChange={setEditEnd}
              error={editWindowValid ? undefined : t('calendar.blockEndBeforeStart')} />
          </div>

          {/* Puffer — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.bufferPill')}
            summary={editBufferBefore || editBufferAfter
              ? [editBufferBefore && `${editBufferBefore} Min ${t('calendar.bufferBeforeShort')}`, editBufferAfter && `${editBufferAfter} Min ${t('calendar.bufferAfterShort')}`].filter(Boolean).join(", ")
              : t('calendar.bufferNone')}
            isOpen={showBuffer}
            onToggle={() => setShowBuffer(!showBuffer)}
            leading={<Timer size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferBefore')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferBefore')}
                      unit="min"
                      min={0}
                      value={editBufferBefore === "" ? null : Number(editBufferBefore)}
                      onChange={(raw) => setEditBufferBefore(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={editBufferBeforeName}
                    onChange={setEditBufferBeforeName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferAfter')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferAfter')}
                      unit="min"
                      min={0}
                      value={editBufferAfter === "" ? null : Number(editBufferAfter)}
                      onChange={(raw) => setEditBufferAfter(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={editBufferAfterName}
                    onChange={setEditBufferAfterName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
              </div>
          </CollapsibleSection>

          {/* Unterbrechbar — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.interruptiblePill')}
            summary={editInterruptible ? t('calendar.interruptibleYesPill') : t('calendar.interruptibleNoPill')}
            isOpen={showInterruptible}
            onToggle={() => setShowInterruptible(!showInterruptible)}
            leading={<Clock size={14} aria-hidden="true" />}
          >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={editInterruptible} onChange={setEditInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
              </div>
          </CollapsibleSection>

          {/* Urlaub / Auszeit — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.vacationPill')}
            summary={editExceptions.length > 0 ? String(editExceptions.length) : undefined}
            isOpen={showVacation || !editExceptionsValid}
            onToggle={() => setShowVacation(!showVacation)}
            leading={<Palmtree size={14} aria-hidden="true" />}
          >
              <VacationSection
                exceptions={editExceptions}
                onChange={setEditExceptions}
                selectableBlocks={[...allBlocks, ...pendingBlocks]}
                selfId={block.id}
                blockTypeDefs={blockTypeDefs}
                onCreateBlock={(draft) => {
                  const created = buildSubstituteBlock(draft, editStart, editEnd);
                  setPendingBlocks((prev) => [...prev, created]);
                  return created.id;
                }}
              />
          </CollapsibleSection>

          {/* Do Not Disturb — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.dndLabel')}
            summary={editDnd.enabled ? t('calendar.dndActive') : t('calendar.dndOff')}
            isOpen={showDnd}
            onToggle={() => setShowDnd(!showDnd)}
            leading={editDnd.enabled ? <BellOff size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          >
              <div className="flex items-center justify-between">
                <label className="text-sm text-fg-muted">{t('calendar.dndLabel')}</label>
                <Toggle checked={editDnd.enabled} onChange={(enabled) => setEditDnd(prev => ({ ...prev, enabled }))} aria-label={t('calendar.dndLabel')} />
              </div>
              {editDnd.enabled && <DndSettingsForm dnd={editDnd} onChange={setEditDnd} />}
          </CollapsibleSection>

          {/* Erinnerungen — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.reminder')}
            summary={tbReminderSummary(editReminders, t)}
            isOpen={showReminders}
            onToggle={() => setShowReminders(!showReminders)}
            leading={<Bell size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                {editReminders.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField<TimeBlockReminder['preset']>
                      value={r.preset}
                      onChange={(preset) => {
                        const next = [...editReminders];
                        next[idx] = preset === 'custom' && !r.customMinutes ? { ...r, preset, customMinutes: 15 } : { ...r, preset };
                        setEditReminders(next);
                      }}
                      ariaLabel={t('calendar.reminder')}
                      className="flex-1"
                      options={[
                        { value: '5min', label: t('calendar.tbRem5min') },
                        { value: '10min', label: t('calendar.rem10min') },
                        { value: '30min', label: t('calendar.rem30min') },
                        { value: '1h', label: t('calendar.rem1h') },
                        { value: 'custom', label: t('calendar.remCustom') },
                      ]}
                    />
                    {r.preset === 'custom' && (
                      <NumberField
                        ariaLabel={t('calendar.reminderCustomValue')}
                        min={1}
                        value={r.customMinutes ?? 15}
                        onChange={(raw) => {
                          const next = [...editReminders];
                          next[idx] = { ...r, customMinutes: Math.max(1, Math.round(raw ?? 15)) };
                          setEditReminders(next);
                        }}
                        className="w-24 shrink-0"
                      />
                    )}
                    <Button variant="ghost" size="icon"
                      onClick={() => setEditReminders(prev => prev.filter((_, i) => i !== idx))}
                      aria-label={t('common.delete')}
                      className="hover:text-danger">
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button
                  onClick={() => setEditReminders(prev => [...prev, { preset: '10min' }])}
                  variant="ghost"
                  size="sm"
                  className="text-xs font-medium"
                >
                  + {t('calendar.bdAddReminder')}
                </Button>
              </div>
          </CollapsibleSection>

          {/* Save button */}
          <Button
            size="sm"
            onClick={saveEdit}
            disabled={!editName.trim() || !editWindowValid || !editExceptionsValid}
            block
            className="font-bold"
          >
            <Save size={14} /> {t('common.save')}
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Time Block Editor ──────────────────────────────────────────────────────

// Icon eines Block-Typs aus dem Katalog rendern (per Typ-ID). `defs` ist die
// aufgelöste Typ-Liste; unbekannte IDs (Legacy/gelöscht) fallen über
// getBlockTypeDef auf einen neutralen Default zurück.
function BlockTypeGlyph({ typeId, defs, size = 12 }: { typeId: string; defs: BlockTypeDef[]; size?: number }) {
  const def = defs.find((d) => d.id === typeId) ?? getBlockTypeDef(typeId);
  const Icon = blockTypeIconComponent(def.icon);
  return <Icon size={size} aria-hidden="true" />;
}

// Leitet einen Default-blockType aus dem Legacy-`isInterruptible`-Flag ab,
// wenn `blockType` (noch) nicht gesetzt ist. Nur Read-Path — kein Persist.
// „interruptible" ist kein eigener Typ mehr → interruptible-Blöcke ohne Typ
// erben 'work' (gleiche Verfügbarkeits-Semantik: kontextabhängig, kein Vorrang).
function effectiveBlockType(b: TimeBlock): string {
  if (b.blockType) return b.blockType;
  return b.isInterruptible ? 'work' : 'fixed_meeting';
}

// ── Block-Typ-Verwaltung (eigene Typen anlegen/bearbeiten, Icons wählen) ─────
// Dialog über dem Zeitblock-Editor. Eingebaute Typen sind bearbeitbar (Name/
// Icon/Farbe/Vorrang als Override), eigene Typen zusätzlich löschbar.
function BlockTypeManager({
  defs, onPersist, onClose,
}: {
  defs: BlockTypeDef[];
  onPersist: (def: BlockTypeDef) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // null = Liste; "__new__" = neuer Typ; sonst = ID des bearbeiteten Typs.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("briefcase");
  const [color, setColor] = useState("blue");
  const [locksPriority, setLocksPriority] = useState(false);
  // Die 32 Symbole als Menge für die Symbol-Auswahl (0.1.47) — der lesbare
  // Name kommt vom Aufrufer, nicht vom Baustein.
  const iconOptions = useMemo(
    () => BLOCK_TYPE_ICON_KEYS.map((key) => ({
      key,
      icon: blockTypeIconComponent(key),
      label: t(BLOCK_TYPE_ICON_NAME_KEYS[key]),
    })),
    [t],
  );

  const startNew = () => {
    setEditingId("__new__"); setName(""); setIcon("briefcase"); setColor("blue"); setLocksPriority(false);
  };
  const startEdit = (d: BlockTypeDef) => {
    setEditingId(d.id);
    setName(d.name ?? (d.i18nKey ? t(d.i18nKey) : ""));
    setIcon(d.icon);
    setColor(d.color ?? "blue");
    setLocksPriority(!!d.locksPriority);
  };

  const save = () => {
    const trimmed = name.trim();
    if (editingId === "__new__") {
      if (!trimmed) return;
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      onPersist({ id, name: trimmed, builtin: false, icon, color, locksPriority, availability: 'context' });
    } else if (editingId) {
      const base = defs.find((d) => d.id === editingId);
      const isBuiltin = !!base?.builtin;
      if (!isBuiltin && !trimmed) return;
      const def: BlockTypeDef = {
        id: editingId,
        builtin: isBuiltin,
        icon,
        color,
        locksPriority,
        availability: base?.availability ?? 'context',
        i18nKey: base?.i18nKey,
      };
      // Bei eingebauten Typen nur einen Namens-Override setzen, wenn der Nutzer
      // den angezeigten Namen wirklich geändert hat (sonst bleibt die Übersetzung).
      if (isBuiltin) {
        if (trimmed && base?.i18nKey && trimmed !== t(base.i18nKey)) def.name = trimmed;
      } else {
        def.name = trimmed;
      }
      onPersist(def);
    }
    setEditingId(null);
  };

  const remove = (d: BlockTypeDef) => {
    onPersist({ id: d.id, builtin: false, icon: d.icon, deleted: true });
    setEditingId(null);
  };

  const CurrentIcon = blockTypeIconComponent(icon);

  return (
    <CenteredDialog open onClose={onClose} layer="stacked" size="md" ariaLabel={t('calendar.manageTypes')}>
      <div className="flex items-center justify-between mb-4">
        <DialogTitle className="text-lg font-bold text-fg">{t('calendar.manageTypes')}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close')}>
          <X size={18} aria-hidden="true" />
        </Button>
      </div>

      {editingId === null ? (
        <div className="space-y-2">
          {defs.map((d) => {
            const Glyph = blockTypeIconComponent(d.icon);
            return (
              <div key={d.id} className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2">
                <span className="text-fg-muted shrink-0"><Glyph size={16} aria-hidden="true" /></span>
                <span className="flex-1 min-w-0 truncate text-sm text-fg">{blockTypeLabel(d, t)}</span>
                {d.locksPriority && (
                  <span className="text-[10px] text-warning shrink-0" title={t('calendar.typeLocksPriorityHint')}>{t('calendar.typeLocksPriorityShort')}</span>
                )}
                <Button variant="ghost" size="icon" onClick={() => startEdit(d)} aria-label={t('common.edit')}>
                  <PenLine size={14} aria-hidden="true" />
                </Button>
                {!d.builtin && (
                  <Button variant="ghost" size="icon" onClick={() => remove(d)} aria-label={t('common.delete')} className="hover:text-danger focus-visible:ring-danger">
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                )}
              </div>
            );
          })}
          <AddEntryButton className="mt-2" label={t('calendar.addType')} onClick={startNew} />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Name. Das gewählte Symbol sass vorher IM Feld (absolut positioniert
              über einem `ps-8`-Innenabstand); das Eingabefeld (0.1.37) hat dafür
              keinen Platz und nimmt von aussen auch keinen — es steht jetzt
              daneben und zeigt weiterhin, welches Symbol gerade gewählt ist. */}
          <div className="flex items-end gap-2">
            <span className="text-fg-muted shrink-0 min-h-[44px] flex items-center">
              <CurrentIcon size={16} aria-hidden="true" />
            </span>
            <TextField
              label={t('calendar.typeName')}
              value={name}
              onChange={setName}
              placeholder={t('calendar.typeNamePlaceholder')}
              className="flex-1 min-w-0"
            />
          </div>

          {/* Icon-Auswahl */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.typeIcon')}</label>
            {/* Symbol-Auswahl (0.1.47). Das Raster fließt, darum keine feste
                Spaltenzahl mehr: die frühere `grid-cols-8` drückte die Kacheln
                auf einem schmalen Schirm unter 44 px. */}
            <div className="max-h-40 overflow-y-auto p-1">
              <IconPicker
                options={iconOptions}
                value={icon}
                onChange={setIcon}
                ariaLabel={t('calendar.typeIcon')}
              />
            </div>
          </div>

          {/* Farbe */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <ColorPicker
              value={toPaletteTone(color)}
              onChange={setColor}
              ariaLabel={t('calendar.colorPickerTitle')}
            />
          </div>

          {/* Vorrang */}
          <div className="rounded-xl border border-line px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <label className="text-sm text-fg-muted">{t('calendar.typeLocksPriority')}</label>
              <Toggle checked={locksPriority} onChange={setLocksPriority} aria-label={t('calendar.typeLocksPriority')} />
            </div>
            <p className="text-xs text-fg-muted mt-1">{t('calendar.typeLocksPriorityHint')}</p>
          </div>

          <div className="flex gap-2 pt-1">
            <Button variant="ghost" onClick={() => setEditingId(null)} className="flex-1">{t('common.cancel')}</Button>
            <Button onClick={save} disabled={editingId === "__new__" && !name.trim()} className="flex-1 font-bold">{t('common.save')}</Button>
          </div>
        </div>
      )}
    </CenteredDialog>
  );
}

export function TimeBlockEditor({
  blocks, onSave, onClose, layer,
}: {
  blocks: TimeBlock[];
  onSave: (blocks: TimeBlock[]) => void;
  onClose: () => void;
  /** `stacked`, wenn der Editor aus einem anderen Dialog heraus aufgeht (5.39). */
  layer?: Layer;
}) {
  const { t } = useTranslation();
  const WEEKDAYS_SHORT = t('calendar.weekdaysShort', { returnObjects: true }) as string[];
  // Vollnamen für die Sprachausgabe: auf der Pille steht „Mo", vorgelesen wird
  // „Montag" (0.1.38 `shortLabel`).
  const WEEKDAYS_FULL_ADD = t('calendar.weekdaysFull', { returnObjects: true }) as string[];
  // Keine eigene Kopie (3192): jede Änderung wird sofort gespeichert, und
  // `blocks` folgt dem Speicher — auch dem, was ein anderes Gerät schickt.
  // Eine beim Öffnen gezogene Kopie schriebe fremde Änderungen wieder weg.
  const editing = blocks;

  // Block-Typ-Katalog (eigene Typen + Overrides), lokal + P2P-synchronisiert.
  const [blockTypeCatalog, setBlockTypeCatalog] = useState<BlockTypeDef[]>(loadBlockTypeCatalog);
  const [showTypeManager, setShowTypeManager] = useState(false);
  const blockTypeDefs = useMemo(() => resolveBlockTypes(blockTypeCatalog), [blockTypeCatalog]);
  useEffect(() => {
    const refresh = () => setBlockTypeCatalog(loadBlockTypeCatalog());
    window.addEventListener('aregoland-calendar-block-types-changed', refresh);
    return () => window.removeEventListener('aregoland-calendar-block-types-changed', refresh);
  }, []);
  // Einen Typ speichern (add/update/tombstone) — stempeln, lokal sichern, broadcasten.
  const persistBlockType = useCallback((def: BlockTypeDef) => {
    const stamped: BlockTypeDef = { ...def, updatedAt: new Date().toISOString() };
    const next = loadBlockTypeCatalog();
    const idx = next.findIndex((d) => d.id === stamped.id);
    if (idx >= 0) next[idx] = stamped; else next.push(stamped);
    saveBlockTypeCatalog(next);
    setBlockTypeCatalog(next);
    broadcastBlockTypeUpsert(stamped);
  }, []);

  // New block form state
  const [addName, setAddName] = useState("");
  const [addDays, setAddDays] = useState<number[]>([]);
  const [addStart, setAddStart] = useState("09:00");
  const [addEnd, setAddEnd] = useState("17:00");
  const [addInterruptible, setAddInterruptible] = useState(false);
  const [addBufferBefore, setAddBufferBefore] = useState("");
  const [addBufferBeforeName, setAddBufferBeforeName] = useState("");
  const [addBufferAfter, setAddBufferAfter] = useState("");
  const [addBufferAfterName, setAddBufferAfterName] = useState("");
  const [addDnd, setAddDnd] = useState<DoNotDisturbSettings>({ enabled: false, allowedContacts: [], notificationMode: 'silent' });
  const [addShowDnd, setAddShowDnd] = useState(false);
  const [addShowReminders, setAddShowReminders] = useState(false);
  const [addReminders, setAddReminders] = useState<TimeBlockReminder[]>([]);
  const [addShowBuffer, setAddShowBuffer] = useState(false);
  const [addShowInterruptible, setAddShowInterruptible] = useState(false);
  const [addShowVacation, setAddShowVacation] = useState(false);
  const [addExceptions, setAddExceptions] = useState<TimeBlockException[]>([]);
  // In der Urlaubs-Box der Anlege-Form erzeugte Ersatz-Blöcke (5.10.3) — sie
  // werden zusammen mit dem neuen Block gespeichert.
  const [addPendingBlocks, setAddPendingBlocks] = useState<TimeBlock[]>([]);
  const [addColor, setAddColor] = useState("blue");
  const [addBlockType, setAddBlockType] = useState<string>('work');

  // Maus/Stift greifen nach 5 px Weg; die Tastatur-Bedienung steckt fest in
  // `SortableList` (Griff fokussieren, Leertaste greift, Pfeile verschieben).
  const blockDragActivation = { distance: 5 };


  // Wie beim Bearbeiten: Ende muss nach dem Beginn liegen (kein Lauf über Mitternacht).
  const addWindowValid = isBlockWindowValid(addStart, addEnd);
  const addExceptionsValid = exceptionsValid(addExceptions);

  const addBlock = () => {
    if (!addName.trim() || addDays.length === 0 || !addWindowValid || !addExceptionsValid) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newBlock: TimeBlock = {
      id,
      name: addName.trim(),
      daysOfWeek: [...addDays].sort((a, b) => a - b),
      startTime: addStart,
      endTime: addEnd,
      isInterruptible: addInterruptible,
      blockType: addBlockType,
      priority: editing.length,
      bufferBefore: addBufferBefore ? { minutes: parseInt(addBufferBefore), name: addBufferBeforeName.trim() || undefined } : undefined,
      bufferAfter: addBufferAfter ? { minutes: parseInt(addBufferAfter), name: addBufferAfterName.trim() || undefined } : undefined,
      doNotDisturb: addDnd.enabled ? addDnd : undefined,
      reminders: addReminders.length > 0 ? addReminders : undefined,
      exceptions: addExceptions.length > 0 ? addExceptions : undefined,
      color: addColor,
    };
    // Die hier angelegten Ersatz-Blöcke gehen im selben Zug mit — sonst zeigt
    // die Ausnahme auf einen Block, den es nicht gibt.
    const next = [
      ...editing,
      newBlock,
      ...addPendingBlocks.map((b, i) => ({ ...b, priority: editing.length + 1 + i })),
    ];
    onSave(next);
    setAddName(""); setAddDays([]); setAddStart("09:00"); setAddEnd("17:00");
    setAddInterruptible(false); setAddBufferBefore(""); setAddBufferBeforeName("");
    setAddBufferAfter(""); setAddBufferAfterName("");
    setAddDnd({ enabled: false, allowedContacts: [], notificationMode: 'silent' });
    setAddShowDnd(false); setAddReminders([]); setAddExceptions([]); setAddShowBuffer(false);
    setAddShowInterruptible(false); setAddShowVacation(false); setAddColor("blue"); setAddBlockType('work');
    setAddPendingBlocks([]);
  };

  // Jede bestätigte Änderung (Block-Speichern, Hinzufügen, Entfernen, Umsortieren)
  // wird sofort persistiert — es gibt keinen separaten „Speichern"-Knopf mehr, der
  // nichts tut. Auch keinen Fuß-Knopf: der hervorgehobene Knopf ist die Haupt-Aktion
  // (0.1.8), und Schließen ist keine. Verlassen wird über X, Zurück, Esc, Klick daneben.
  const updateBlock = (updated: TimeBlock, created: TimeBlock[] = []) => {
    const base = editing.map((b) => b.id === updated.id ? updated : b);
    const next = [...base, ...created.map((b, i) => ({ ...b, priority: base.length + i }))];
    onSave(next);
  };

  const removeBlock = (id: string) => {
    // Der gelöschte Block darf nirgends mehr als Ersatz stehen (5.10.3) —
    // sonst bliebe ein toter Verweis liegen. Die Anzeige verträgt ihn zwar
    // (sie fällt auf „Block fällt aus" zurück), aber die Daten sollen sauber
    // bleiben. Löscht ein ANDERES Gerät den Block, greift nur der Rückfall.
    const next = stripSubstituteRefs(editing.filter((b) => b.id !== id), id);
    onSave(next);
  };

  const handleReorder = (from: number, to: number) => {
    const next = moveItem(editing, from, to);
    onSave(next);
  };


  const renderAddBlockForm = (closeForm: () => void) => (
        <SettingsCard className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-fg-muted font-bold uppercase">{t('calendar.addTimeBlock')}</p>
            <Button variant="ghost" size="icon" onClick={closeForm} aria-label={t('common.close')}>
              <X size={14} aria-hidden="true" />
            </Button>
          </div>

          {/* Name */}
          <div>
            <TextField
              label={t('calendar.blockName')}
              value={addName}
              onChange={setAddName}
              placeholder={t('calendar.blockNamePlaceholder')}
            />
          </div>

          {/* Block-Typ */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-fg-muted block">{t('calendar.blockType')}</label>
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowTypeManager(true)} className="text-xs font-medium">
                <Settings size={12} aria-hidden="true" /> {t('calendar.manageTypes')}
              </Button>
            </div>
            <SelectField
              ariaLabel={t('calendar.blockType')}
              value={blockTypeDefs.some((d) => d.id === addBlockType) ? addBlockType : ""}
              onChange={(id) => {
                setAddBlockType(id);
                const def = blockTypeDefs.find((d) => d.id === id);
                if (def?.color) setAddColor(def.color);
              }}
              options={[
                ...(blockTypeDefs.some((d) => d.id === addBlockType)
                  ? []
                  : [{
                      value: "",
                      label: blockTypeLabel(getBlockTypeDef(addBlockType), t),
                      disabled: true,
                      icon: <BlockTypeGlyph typeId={addBlockType} defs={blockTypeDefs} size={14} />,
                    }]),
                ...blockTypeDefs.map((d) => ({
                  value: d.id,
                  label: blockTypeLabel(d, t),
                  icon: <BlockTypeGlyph typeId={d.id} defs={blockTypeDefs} size={14} />,
                })),
              ]}
            />
          </div>

          {/* Color picker */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.color', 'Farbe')}</label>
            <ColorPicker
              value={toPaletteTone(addColor)}
              onChange={setAddColor}
              ariaLabel={t('calendar.colorPickerTitle')}
            />
          </div>

          {/* Wochentage — mehrere aus einer festen Menge (0.1.38). */}
          <div>
            <label className="text-xs text-fg-muted mb-1 block">{t('calendar.days')}</label>
            <MultiSelect<number>
              ariaLabel={t('calendar.days')}
              form="pills"
              value={addDays}
              onChange={(next) => setAddDays([...next].sort((a, b) => a - b))}
              options={WEEKDAY_INDICES.map((i) => ({
                value: i,
                label: WEEKDAYS_FULL_ADD[i] ?? WEEKDAYS_SHORT[i],
                shortLabel: WEEKDAYS_SHORT[i],
              }))}
              summary={t('calendar.daysWhichSummary', { count: addDays.length, total: WEEKDAY_INDICES.length })}
            />
          </div>

          {/* Time range */}
          <div className="grid grid-cols-2 gap-2">
            <TextField form="time" label={t('calendar.from')} value={addStart} onChange={setAddStart} />
            <TextField form="time" label={t('calendar.to')} value={addEnd} onChange={setAddEnd}
              error={addWindowValid ? undefined : t('calendar.blockEndBeforeStart')} />
          </div>

          {/* Puffer — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.bufferPill')}
            summary={addBufferBefore || addBufferAfter
              ? [addBufferBefore && `${addBufferBefore} Min ${t('calendar.bufferBeforeShort')}`, addBufferAfter && `${addBufferAfter} Min ${t('calendar.bufferAfterShort')}`].filter(Boolean).join(", ")
              : t('calendar.bufferNone')}
            isOpen={addShowBuffer}
            onToggle={() => setAddShowBuffer(!addShowBuffer)}
            leading={<Timer size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferBefore')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferBefore')}
                      unit="min"
                      min={0}
                      value={addBufferBefore === "" ? null : Number(addBufferBefore)}
                      onChange={(raw) => setAddBufferBefore(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={addBufferBeforeName}
                    onChange={setAddBufferBeforeName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bufferAfter')}</label>
                    <NumberField
                      ariaLabel={t('calendar.bufferAfter')}
                      unit="min"
                      min={0}
                      value={addBufferAfter === "" ? null : Number(addBufferAfter)}
                      onChange={(raw) => setAddBufferAfter(raw === null ? "" : String(Math.max(0, Math.round(raw))))}
                      placeholder="0"
                    />
                  </div>
                  <TextField
                    label={t('calendar.bufferName')}
                    value={addBufferAfterName}
                    onChange={setAddBufferAfterName}
                    placeholder={t('calendar.bufferNamePlaceholder')}
                  />
                </div>
              </div>
          </CollapsibleSection>

          {/* Unterbrechbar — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.interruptiblePill')}
            summary={addInterruptible ? t('calendar.interruptibleYesPill') : t('calendar.interruptibleNoPill')}
            isOpen={addShowInterruptible}
            onToggle={() => setAddShowInterruptible(!addShowInterruptible)}
            leading={<Clock size={14} aria-hidden="true" />}
          >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm text-fg-muted">{t('calendar.interruptible')}</label>
                  <Toggle checked={addInterruptible} onChange={setAddInterruptible} aria-label={t('calendar.interruptible')} />
                </div>
              </div>
          </CollapsibleSection>

          {/* Urlaub / Auszeit — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.vacationPill')}
            summary={addExceptions.length > 0 ? String(addExceptions.length) : undefined}
            isOpen={addShowVacation || !addExceptionsValid}
            onToggle={() => setAddShowVacation(!addShowVacation)}
            leading={<Palmtree size={14} aria-hidden="true" />}
          >
              <VacationSection
                exceptions={addExceptions}
                onChange={setAddExceptions}
                selectableBlocks={[...editing, ...addPendingBlocks]}
                blockTypeDefs={blockTypeDefs}
                onCreateBlock={(draft) => {
                  const created = buildSubstituteBlock(draft, addStart, addEnd);
                  setAddPendingBlocks((prev) => [...prev, created]);
                  return created.id;
                }}
              />
          </CollapsibleSection>

          {/* Do Not Disturb — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.dndLabel')}
            summary={addDnd.enabled ? t('calendar.dndActive') : t('calendar.dndOff')}
            isOpen={addShowDnd}
            onToggle={() => setAddShowDnd(!addShowDnd)}
            leading={addDnd.enabled ? <BellOff size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          >
              <div className="flex items-center justify-between">
                <label className="text-sm text-fg-muted">{t('calendar.dndLabel')}</label>
                <Toggle checked={addDnd.enabled} onChange={(enabled) => setAddDnd(prev => ({ ...prev, enabled }))} aria-label={t('calendar.dndLabel')} />
              </div>
              {addDnd.enabled && <DndSettingsForm dnd={addDnd} onChange={setAddDnd} />}
          </CollapsibleSection>

          {/* Erinnerungen — Aufklapper (0.1.36) */}
          <CollapsibleSection
            variant="inline"
            title={t('calendar.reminder')}
            summary={tbReminderSummary(addReminders, t)}
            isOpen={addShowReminders}
            onToggle={() => setAddShowReminders(!addShowReminders)}
            leading={<Bell size={14} aria-hidden="true" />}
          >
              <div className="space-y-2">
                {addReminders.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <SelectField<TimeBlockReminder['preset']>
                      value={r.preset}
                      onChange={(preset) => {
                        const next = [...addReminders];
                        next[idx] = preset === 'custom' && !r.customMinutes ? { ...r, preset, customMinutes: 15 } : { ...r, preset };
                        setAddReminders(next);
                      }}
                      ariaLabel={t('calendar.reminder')}
                      className="flex-1"
                      options={[
                        { value: '5min', label: t('calendar.tbRem5min') },
                        { value: '10min', label: t('calendar.rem10min') },
                        { value: '30min', label: t('calendar.rem30min') },
                        { value: '1h', label: t('calendar.rem1h') },
                        { value: 'custom', label: t('calendar.remCustom') },
                      ]}
                    />
                    {r.preset === 'custom' && (
                      <NumberField
                        ariaLabel={t('calendar.reminderCustomValue')}
                        min={1}
                        value={r.customMinutes ?? 15}
                        onChange={(raw) => {
                          const next = [...addReminders];
                          next[idx] = { ...r, customMinutes: Math.max(1, Math.round(raw ?? 15)) };
                          setAddReminders(next);
                        }}
                        className="w-24 shrink-0"
                      />
                    )}
                    <Button variant="ghost" size="icon"
                      onClick={() => setAddReminders(prev => prev.filter((_, i) => i !== idx))}
                      aria-label={t('common.delete')}>
                      <X size={14} aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button
                  onClick={() => setAddReminders(prev => [...prev, { preset: '10min' }])}
                  variant="ghost"
                  size="sm"
                  className="text-xs font-medium"
                >
                  + {t('calendar.bdAddReminder')}
                </Button>
              </div>
          </CollapsibleSection>

          <Button variant="secondary" block className="font-bold"
            onClick={() => { addBlock(); closeForm(); }}
            disabled={!addName.trim() || addDays.length === 0 || !addWindowValid || !addExceptionsValid}>
            + {t('calendar.addTimeBlock')}
          </Button>
        </SettingsCard>
  );

  return (
    <EntityManagerSheet
      title={t('calendar.timeBlocks')}
      addLabel={t('calendar.addTimeBlock')}
      layer={layer}
      onClose={onClose}
      hint={editing.length > 0 ? t('calendar.priorityHint') : undefined}
      renderAddForm={renderAddBlockForm}
    >
      {editing.length === 0 && (
        <p className="text-sm text-fg-muted text-center py-4">{t('calendar.noTimeBlocks')}</p>
      )}
      <SortableList items={editing.map((b) => b.id)} onReorder={handleReorder} activation={blockDragActivation}>
        {editing.map((b, i) => (
          <SortableBlockItem key={b.id} block={b} index={i} weekdays={WEEKDAYS_SHORT} weekdaysFull={WEEKDAYS_FULL_ADD} weekdayIndices={WEEKDAY_INDICES} onRemove={removeBlock} onUpdate={updateBlock}
            blockTypeDefs={blockTypeDefs} onManageTypes={() => setShowTypeManager(true)} allBlocks={editing} />
        ))}
      </SortableList>
      {showTypeManager && (
        <BlockTypeManager
          defs={blockTypeDefs}
          onPersist={persistBlockType}
          onClose={() => setShowTypeManager(false)}
        />
      )}
    </EntityManagerSheet>
  );
}

// ── Birthday Manager (1148e) ────────────────────────────────────────────────

function birthdayToMMDD(day: number, month: number): string {
  return `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** „34 Jahre · wird 35" — Rechnung in `birthdayAges` (29.02. → 28.02., kein negatives Alter). */
function computeBirthdayAgeInfo(bd: CalendarBirthday, t: (key: string, opts?: Record<string, unknown>) => string): string | null {
  const ages = birthdayAges(bd.date, bd.year);
  if (!ages) return null;
  return t('calendar.bdAgeInfo', { count: ages.current, next: ages.next });
}

// ── BirthdayInlineForm ──────────────────────────────────────────────────────
//
// Felder für Geburtstag-Erstellung und -Bearbeitung in einem Form-Body — kein
// Modal-Hülle. Verwendet in `BirthdayManagerSheet` sowohl im Aufklapp pro
// Listen-Item als auch im manuellen Tab des Add-Forms.

function BirthdayInlineForm({
  initial, onSave, submitLabel, autoFocusName,
}: {
  initial: CalendarBirthday | null;
  onSave: (bd: CalendarBirthday) => void;
  submitLabel: string;
  autoFocusName?: boolean;
}) {
  const { t } = useTranslation();

  const [name, setName] = useState(initial?.name ?? '');
  const [dateStr, setDateStr] = useState(() => {
    if (!initial) return '';
    const [mm, dd] = initial.date.split('-');
    if (initial.year) return `${initial.year}-${mm}-${dd}`;
    return `2000-${mm}-${dd}`;
  });
  // Jahr optional (§5.11/§5.47): das HTML-Date-Input erzwingt immer ein Jahr,
  // darum trennt dieser Schalter „Geburtsjahr bekannt?" von der Eingabe. Beim
  // Bearbeiten eines jahrlosen Eintrags (Platzhalter-Jahr 2000 im Input) wird
  // so kein erfundenes Jahr gespeichert.
  const [hasYear, setHasYear] = useState(initial ? !!initial.year : true);
  const [note, setNote] = useState(initial?.note ?? '');
  const [color, setColor] = useState<string>(initial?.color ?? 'pink');
  const [reminders, setReminders] = useState<BirthdayReminder[]>(
    initial?.reminders && initial.reminders.length > 0
      ? initial.reminders
      : [...DEFAULT_BIRTHDAY_REMINDERS],
  );

  const REMINDER_PRESETS: { value: BirthdayReminderPreset; label: string }[] = [
    { value: 'none', label: t('calendar.remNone') },
    { value: '1day', label: t('calendar.rem1day') },
    { value: '1week', label: t('calendar.bdRem1week') },
    { value: 'custom', label: t('calendar.remCustom') },
  ];

  // 29.02. in a year without it: say so under the field instead of a save that does nothing.
  const dateParts = dateStr.split('-').map((p) => parseInt(p, 10));
  const dateImpossible = dateParts.length === 3 && dateParts.every((n) => !isNaN(n))
    && !isValidDayMonth(dateParts[2], dateParts[1], hasYear ? dateParts[0] : undefined);

  const handleSave = () => {
    if (!name.trim() || !dateStr) return;
    // Den HTML-Date-Wert ("YYYY-MM-DD") direkt zerlegen statt über `new Date`
    // (§5.47): ein reiner Datums-String gilt als UTC-Mitternacht und kippt in
    // West-Zeitzonen beim lokalen Auslesen auf den Vortag. Gleiche Zerlege-Logik
    // wie der Import-Pfad (parseBirthdayDE/birthdayToMMDD).
    const parts = dateStr.split('-');
    if (parts.length < 3) return;
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    if (isNaN(year) || !isValidDayMonth(day, month, hasYear ? year : undefined)) return;
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    onSave({
      id: initial?.id ?? crypto.randomUUID(),
      name: name.trim(),
      date: `${mm}-${dd}`,
      year: hasYear && year > 1900 ? year : undefined,
      contactId: initial?.contactId,
      note: note.trim() || undefined,
      color,
      reminders,
    });
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="text-xs text-fg-muted mb-1 block">{t('calendar.bdName')}</label>
        <TextField
          ariaLabel={t('calendar.bdNamePlaceholder')}
          value={name}
          onChange={setName}
          placeholder={t('calendar.bdNamePlaceholder')}
          autoFocus={autoFocusName}
        />
      </div>

      <div>
        <label className="text-xs text-fg-muted mb-1 block">{t('calendar.date')}</label>
        <TextField
          form="date"
          ariaLabel={t('calendar.date')}
          value={dateStr}
          onChange={setDateStr}
          error={dateImpossible ? t('calendar.bdDateImpossible') : undefined}
        />
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{t('calendar.bdYearKnown')}</span>
          <Toggle
            checked={hasYear}
            onChange={setHasYear}
            tone="pink"
            aria-label={t('calendar.bdYearKnown')}
          />
        </div>
        {!hasYear && (
          <p className="text-xs text-fg-muted mt-1">{t('calendar.bdYearIgnored')}</p>
        )}
      </div>

      <div>
        <label className="text-xs text-fg-muted mb-1 block">{t('calendar.noteOptional')}</label>
        <TextField
          ariaLabel={t('calendar.notePlaceholder')}
          value={note}
          onChange={setNote}
          placeholder={t('calendar.notePlaceholder')}
        />
      </div>

      <div>
        <label className="text-xs text-fg-muted mb-2 block">{t('calendarSettings.bdColor')}</label>
        <ColorPicker
          value={toPaletteTone(color)}
          onChange={setColor}
          ariaLabel={t('calendarSettings.bdColor')}
        />
      </div>

      <div>
        <label className="text-xs text-fg-muted mb-1 flex items-center gap-1.5">
          <Bell size={12} /> {t('calendar.reminder')}
        </label>
        <div className="space-y-2">
          {reminders.map((r, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <SelectField<BirthdayReminderPreset>
                value={r.preset}
                onChange={(preset) => setReminders(prev => prev.map((old, i) => i !== idx ? old
                  : preset === 'custom' && !old.customMinutes ? { ...old, preset, customMinutes: 60 } : { ...old, preset }))}
                ariaLabel={t('calendar.reminder')}
                className="flex-1"
                options={REMINDER_PRESETS.map(p => ({
                  value: p.value as BirthdayReminderPreset,
                  label: p.label,
                }))}
              />
              {r.preset === 'custom' && (
                <NumberField
                  ariaLabel={t('calendar.reminderCustomValue')}
                  min={1}
                  value={r.customMinutes ?? 60}
                  onChange={(raw) => setReminders(prev => prev.map((old, i) => i === idx ? { ...old, customMinutes: Math.max(1, Math.round(raw ?? 60)) } : old))}
                  className="w-24 shrink-0"
                />
              )}
              <Button variant="ghost" size="icon" onClick={() => setReminders(prev => prev.filter((_, i) => i !== idx))} aria-label={t('common.delete')}>
                <X size={14} aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button
            onClick={() => setReminders(prev => [...prev, { preset: '1day' }])}
            variant="ghost"
            size="sm"
            className="text-xs font-medium"
          >
            + {t('calendar.bdAddReminder')}
          </Button>
        </div>
      </div>

      <Button block onClick={handleSave} disabled={!name.trim() || !dateStr || dateImpossible}>
        <Check size={16} aria-hidden="true" />
        {submitLabel}
      </Button>
    </div>
  );
}

// ── BirthdayImportPanel ─────────────────────────────────────────────────────
//
// Import-Pfad aus Kontakten — Filterung, Mehrfach-Auswahl, Bulk-Save als Batch.

function BirthdayImportPanel({
  existingBirthdays, onSaveBatch, onDone,
}: {
  existingBirthdays: CalendarBirthday[];
  onSaveBatch: (bds: CalendarBirthday[]) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();

  const realContacts: Contact[] = useMemo(() => {
    // Geburtsdaten liegen in den lokalen Kontakt-Notizen (contact-notes.ts),
    // Kategorie-Zugehörigkeit in `aregoland_contact_categories` (deviceId →
    // Kategorie-Ids; Default für Kontakte ohne Eintrag: ["friends"]).
    const notes = loadContactNotes();
    const cats: Record<string, string[]> = (() => {
      try { return JSON.parse(localStorage.getItem('aregoland_contact_categories') ?? '{}'); } catch { return {}; }
    })();
    return loadContacts().map(sc => ({
      id: sc.deviceId,
      name: pickerName(sc.deviceId, sc.displayName),
      categories: cats[sc.deviceId] ?? ['friends'],
      avatar: '',
      type: 'individual' as const,
      birthday: notes[sc.deviceId]?.birthday,
    }));
  }, []);

  const contactsWithBirthday = useMemo(() => {
    const existingContactIds = new Set(existingBirthdays.filter(b => b.contactId).map(b => b.contactId));
    return realContacts
      .filter(c => c.type === 'individual' && c.birthday && !existingContactIds.has(c.id))
      .map(c => {
        const parsed = parseBirthdayDE(c.birthday!);
        return parsed ? { contact: c, parsed } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [existingBirthdays, realContacts]);

  const [selectedContactIds, setSelectedContactIds] = useState<Set<string>>(new Set());
  const [importFilter, setImportFilter] = useState('');
  const tabs = useMemo(() => loadTabs().filter(t => t.id !== 'all' && !t.hidden), []);
  const [filterCategory, setFilterCategory] = useState<string>('all');

  const filteredContacts = useMemo(() => {
    let list = contactsWithBirthday;
    if (filterCategory !== 'all') {
      list = list.filter(x => x.contact.categories.includes(filterCategory));
    }
    if (importFilter.trim()) {
      const q = importFilter.toLowerCase();
      list = list.filter(x => x.contact.name.toLowerCase().includes(q));
    }
    return list;
  }, [contactsWithBirthday, filterCategory, importFilter]);

  const toggleContact = (id: string) => {
    setSelectedContactIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    setSelectedContactIds(new Set(filteredContacts.map(x => x.contact.id)));
  };

  const handleImport = () => {
    const bds: CalendarBirthday[] = [];
    for (const { contact, parsed } of contactsWithBirthday) {
      if (!selectedContactIds.has(contact.id)) continue;
      bds.push({
        id: crypto.randomUUID(),
        name: contact.name,
        date: birthdayToMMDD(parsed.day, parsed.month),
        year: parsed.year,
        contactId: contact.id,
        reminders: [...DEFAULT_BIRTHDAY_REMINDERS],
      });
    }
    if (bds.length > 0) {
      onSaveBatch(bds);
      onDone();
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <TextField
          form="search"
          ariaLabel={t('calendar.bdSearchContacts')}
          value={importFilter}
          onChange={setImportFilter}
          placeholder={t('calendar.bdSearchContacts')}
          className="flex-1"
        />
        <SelectField
          value={filterCategory}
          onChange={setFilterCategory}
          ariaLabel={t('calendar.dndAllLists')}
          className="w-auto"
          options={[
            { value: 'all', label: t('calendar.dndAllLists') },
            ...tabs.map(tab => ({ value: tab.id, label: tab.label })),
          ]}
        />
      </div>

      <div className="max-h-[40vh] overflow-y-auto space-y-1">
        {filteredContacts.length === 0 ? (
          <p className="text-sm text-fg-muted text-center py-6">{t('calendar.bdNoContacts')}</p>
        ) : (
          <>
            {/* Vorher ein durchsichtiger Knopf aus nackter Palette-Schrift —
                ohne erkennbare Fläche und ohne Tap-Ziel (0.1.7). */}
            <Button variant="ghost" size="sm" onClick={selectAll} className="mb-1 text-xs font-medium">
              {t('calendar.bdSelectAll')}
            </Button>
            {filteredContacts.map(({ contact, parsed }) => {
              const selected = selectedContactIds.has(contact.id);
              return (
                <button
                  key={contact.id}
                  onClick={() => toggleContact(contact.id)}
                  aria-pressed={selected}
                  className={`w-full flex items-center gap-3 p-3 min-h-[44px] rounded-xl transition-colors text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    selected ? 'bg-accent-soft ring-1 ring-accent' : 'bg-surface hover:bg-surface-2'
                  }`}
                >
                  <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    selected ? 'border-accent bg-accent' : 'border-line'
                  }`}>
                    {selected && <Check size={12} className="text-accent-fg" aria-hidden="true" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-fg truncate">{contact.name}</p>
                    <p className="text-xs text-fg-muted">
                      {String(parsed.day).padStart(2, '0')}.{String(parsed.month).padStart(2, '0')}.
                      {parsed.year ?? '????'}
                    </p>
                  </div>
                  <Cake size={16} className="text-icon-pink shrink-0" />
                </button>
              );
            })}
          </>
        )}
      </div>

      <Button block onClick={handleImport} disabled={selectedContactIds.size === 0}>
        {t('calendar.bdImportBtn', { count: selectedContactIds.size })}
      </Button>
    </div>
  );
}

// ── BirthdayManagerSheet ────────────────────────────────────────────────────
//
// Verwaltungs-Sicht für alle Geburtstage. Foundation-Pattern (5.43): Liste pro
// Item mit Aufklapp; Aufklapp zeigt die gemergten Felder aus `BirthdayInlineForm`
// (Name/Datum/Farbe/Notiz/Erinnerungen). Add-Form (gestrichelter Button am Ende)
// schaltet zwischen „Aus Kontakten importieren" und „Manuell" um.
// Pille-Tap-Pfad öffnet den Manager mit `defaultOpenId` auf den geklickten Eintrag.

function BirthdayManagerSheet({
  birthdays, defaultOpenId, onSave, onSaveBatch, onDelete, onClose,
}: {
  birthdays: CalendarBirthday[];
  defaultOpenId: string | null;
  onSave: (bd: CalendarBirthday) => void;
  onSaveBatch: (bds: CalendarBirthday[]) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const sorted = useMemo(() => {
    return [...birthdays].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [birthdays]);

  const renderPreview = (bd: CalendarBirthday) => {
    const ageInfo = computeBirthdayAgeInfo(bd, t);
    const [mm, dd] = bd.date.split('-');
    const dateLabel = `${dd}.${mm}.${bd.year ?? ''}`.replace(/\.$/, '');
    // Derselbe Palette-Ton wie die Geburtstags-Pille (`birthdayPillClass`):
    // ohne Farbe Pink, jede gespeicherte Form über `toPaletteTone`.
    const dotClass = PALETTE_SOLID_CLASS[bd.color ? toPaletteTone(bd.color) : 'pink'];
    return (
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotClass}`}
          aria-hidden
        />
        <Cake size={14} className="text-icon-pink shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold truncate">{bd.name}</div>
          <div className="text-xs text-fg-muted truncate tabular-nums">
            {dateLabel}{ageInfo && <span className="ms-2">· {ageInfo}</span>}
          </div>
        </div>
      </div>
    );
  };

  const renderAddForm = (close: () => void) => (
    <BirthdayAddForm
      existingBirthdays={birthdays}
      onSave={(bd) => { onSave(bd); close(); }}
      onSaveBatch={onSaveBatch}
      onDone={close}
    />
  );

  return (
    <EntityManagerSheet
      title={t('calendar.manager.birthdaysTitle')}
      addLabel={t('calendar.manager.birthdaysAdd')}
      renderAddForm={renderAddForm}
      onClose={onClose}
    >
      {sorted.length === 0 ? (
        <p className="text-sm text-fg-muted py-6 text-center">{t('calendar.manager.birthdaysEmpty')}</p>
      ) : (
        sorted.map((bd) => (
          <EntityManagerRow
            key={bd.id}
            entryId={`geburtstag:${bd.id}`}
            preview={renderPreview(bd)}
            defaultOpen={bd.id === defaultOpenId}
            onDelete={() => onDelete(bd.id)}
            deleteTitle={t('calendar.manager.birthdayDeleteTitle', { name: bd.name })}
            deleteFinal={t('calendar.manager.birthdayDeleteFinal', { name: bd.name })}
            expandedContent={
              <BirthdayInlineForm
                initial={bd}
                onSave={onSave}
                submitLabel={t('common.save')}
              />
            }
          />
        ))
      )}
    </EntityManagerSheet>
  );
}

// Add-Form für den Geburtstags-Manager — Tab-Switcher Import / Manuell.

function BirthdayAddForm({
  existingBirthdays, onSave, onSaveBatch, onDone,
}: {
  existingBirthdays: CalendarBirthday[];
  onSave: (bd: CalendarBirthday) => void;
  onSaveBatch: (bds: CalendarBirthday[]) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'import' | 'manual'>('import');

  return (
    <div className="space-y-3">
      <Tabs<'import' | 'manual'>
        value={tab}
        onChange={setTab}
        ariaLabel={t('calendar.manager.birthdaysAdd')}
        options={[
          { value: 'import', label: t('calendar.bdImport'), icon: Import },
          { value: 'manual', label: t('calendar.bdManual'), icon: PenLine },
        ]}
      />

      {tab === 'import' ? (
        <BirthdayImportPanel
          existingBirthdays={existingBirthdays}
          onSaveBatch={onSaveBatch}
          onDone={onDone}
        />
      ) : (
        <BirthdayInlineForm
          initial={null}
          onSave={onSave}
          submitLabel={t('calendar.bdCreate')}
          autoFocusName
        />
      )}
    </div>
  );
}

// ── Konflikt-Modal (Welle D / 1080b) ─────────────────────────────────────────

function ConflictModal({
  conflicts,
  altProposals,
  altApplyState,
  onAccept,
  onIgnore,
  onDecline,
  onPropose,
  onApplyIncomingAlt,
  onDismissIncomingAlt,
  onClose,
}: {
  conflicts: EventConflict[];
  altProposals: ReceivedEventAlternativeProposal[];
  altApplyState: (prop: ReceivedEventAlternativeProposal) => AltApplyState;
  onAccept: (c: EventConflict) => void;
  onIgnore: (c: EventConflict) => void;
  onDecline: (c: EventConflict, target: CalendarEvent) => void;
  onPropose: (c: EventConflict, target: CalendarEvent, alt: { date: string; startTime: string; durationMinutes?: number; note?: string }) => void;
  onApplyIncomingAlt: (prop: ReceivedEventAlternativeProposal) => void;
  onDismissIncomingAlt: (prop: ReceivedEventAlternativeProposal) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const myDeviceId = loadIdentity()?.deviceId;
  const [proposeFor, setProposeFor] = useState<{ key: string; ev: CalendarEvent } | null>(null);
  const [propDate, setPropDate] = useState("");
  const [propStart, setPropStart] = useState("");
  const [propDuration, setPropDuration] = useState<number>(60);
  const [propNote, setPropNote] = useState("");

  const openPropose = (c: EventConflict, ev: CalendarEvent) => {
    setProposeFor({ key: c.key, ev });
    setPropDate(ev.date);
    setPropStart(ev.startTime);
    setPropDuration(durationMinutes(ev.duration, ev.customDurationMinutes));
    setPropNote("");
  };

  const sendProposal = (c: EventConflict) => {
    if (!proposeFor || !propDate || !propStart) return;
    onPropose(c, proposeFor.ev, {
      date: propDate,
      startTime: propStart,
      durationMinutes: propDuration,
      note: propNote.trim() || undefined,
    });
    setProposeFor(null);
  };

  // 3195e: die Priorität in Worten — vorher stand der rohe Wert („flexible") da.
  const priorityLabel = (ev: CalendarEvent) => {
    const p = eventPriority(ev);
    return p === 'fixed' ? t('calendar.priorityFixed')
      : p === 'proposal' ? t('calendar.priorityProposal')
      : t('calendar.priorityFlexible');
  };

  const kindLabel = (k: ConflictKind) =>
    k === 'fixed_vs_fixed' ? t('calendar.conflictKindFixedFixed')
      : k === 'flexible_vs_flexible' ? t('calendar.conflictKindFlexFlex')
      : k === 'with_proposal' ? t('calendar.conflictKindWithProposal')
      : t('calendar.conflictKindFixedFlex');

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className={`inset-visible z-50 ${OVERLAY_BG} flex items-end justify-center`}
      onClick={onClose}
    >
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 30, stiffness: 350 }}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg max-h-[90vh] overflow-y-auto bg-background rounded-t-3xl border-t border-line py-5 ${SCREEN_EDGE} pb-[calc(1.25rem_+_env(safe-area-inset-bottom))]`}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold flex items-center gap-2 text-danger">
            <AlertTriangle size={18} />
            {conflicts.length === 0 && altProposals.length > 0
              ? t('calendar.altInboxTitle')
              : t('calendar.conflictModalTitle')}
          </h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close')}><X size={18} aria-hidden="true" /></Button>
        </div>

        {altProposals.length > 0 && (
          <div className="mb-4">
            <div className="text-xs font-bold text-fg-muted uppercase mb-2">{t('calendar.altInboxTitle')}</div>
            <div className="space-y-2">
              {altProposals.map((p) => {
                const applyState = p.kind === 'counter' ? altApplyState(p) : null;
                return (
                <div key={p.proposalId} className="rounded-xl bg-warning-soft border border-warning/30 p-3">
                  <div className="text-xs text-warning font-bold mb-1">
                    {p.kind === 'counter' ? t('calendar.altKindCounter') : t('calendar.altKindDecline')} — {pickerLabel(p.fromDeviceId, p.fromName)}
                  </div>
                  {p.kind === 'counter' && p.counterDate && p.counterStartTime && (
                    <div className="text-sm text-fg">
                      {p.counterDate} · {p.counterStartTime}
                      {p.counterDurationMinutes ? ` (${p.counterDurationMinutes} Min)` : ''}
                    </div>
                  )}
                  {p.note && <div className="text-xs text-fg-muted mt-1">{p.note}</div>}
                  {applyState === 'series' && (
                    <div className="text-xs text-fg-muted mt-1">{t('calendar.altSeriesHint')}</div>
                  )}
                  {applyState === 'gone' && (
                    <div className="text-xs text-fg-muted mt-1">{t('calendar.altGoneHint')}</div>
                  )}
                  <div className="flex gap-2 mt-2">
                    {applyState === 'ok' && (
                      <Button size="sm" onClick={() => onApplyIncomingAlt(p)} className="text-xs font-bold">
                        {t('calendar.altApply')}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onDismissIncomingAlt(p)}
                      className="text-xs font-bold"
                    >
                      {t('calendar.altDismiss')}
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        )}

        {conflicts.length === 0 && altProposals.length === 0 && (
          <p className="text-sm text-fg-muted text-center py-6">{t('calendar.conflictNone')}</p>
        )}

        <div className="space-y-3">
          {conflicts.map((c) => {
            const advice = c.kind === 'fixed_vs_flexible' ? t('calendar.conflictAdviceFixedFlex')
              : c.kind === 'fixed_vs_fixed' ? t('calendar.conflictAdviceFixedFixed')
              : c.kind === 'with_proposal' ? t('calendar.conflictAdviceWithProposal')
              : t('calendar.conflictAdviceFlexFlex');
            const suggestedTarget: CalendarEvent = pickConflictTarget(c, myDeviceId);
            // Ablehnen/Alternative nur anbieten, wenn das Ziel wirklich eine
            // Aktion auslöst (eingeladener Termin oder eigener mit Eingeladenen).
            // Sonst würden die Knöpfe nur still wegwischen.
            const hasActionableTarget = isActionableTarget(suggestedTarget, myDeviceId);
            // Audit P6-5: „Alternative" nur auf einer Einladung — beim eigenen
            // Termin ginge sie an einen Eingeladenen, der sie nicht übernehmen kann.
            const canPropose = !!suggestedTarget.organizerDeviceId && suggestedTarget.organizerDeviceId !== myDeviceId;
            const proposeOpenFor = proposeFor?.key === c.key ? proposeFor.ev : null;

            return (
              <div key={c.key} className="rounded-xl bg-surface border border-line p-3">
                <div className="text-[10px] font-bold uppercase text-danger mb-1">{kindLabel(c.kind)} · {c.date}</div>
                <div className="text-sm text-fg">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold truncate">{c.a.title}</span>
                    <span className="tabular-nums text-fg-muted text-xs shrink-0">{c.a.startTime} ({priorityLabel(c.a)})</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold truncate">{c.b.title}</span>
                    <span className="tabular-nums text-fg-muted text-xs shrink-0">{c.b.startTime} ({priorityLabel(c.b)})</span>
                  </div>
                </div>
                <p className="text-[11px] text-fg-muted italic mt-2">{advice}</p>

                {!proposeOpenFor && (
                  <div className="grid grid-cols-2 gap-2 mt-3">
                    <Button size="sm" onClick={() => onAccept(c)} className="text-xs font-bold">
                      {t('calendar.conflictActionAccept')}
                    </Button>
                    {hasActionableTarget && (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => onDecline(c, suggestedTarget)}
                        className="text-xs font-bold"
                      >
                        {t('calendar.conflictActionDecline')}
                      </Button>
                    )}
                    {canPropose && (
                      <Button
                        size="sm"
                        onClick={() => openPropose(c, suggestedTarget)}
                        className="text-xs font-bold"
                      >
                        {t('calendar.conflictActionPropose')}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onIgnore(c)}
                      className="text-xs font-bold"
                    >
                      {t('calendar.conflictActionIgnore')}
                    </Button>
                  </div>
                )}

                {proposeOpenFor && (
                  <div className="mt-3 space-y-2 border-t border-line pt-3">
                    <div className="text-[11px] text-fg-muted">
                      {t('calendar.conflictProposeFor', { title: proposeOpenFor.title })}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <TextField
                        form="date"
                        size="sm"
                        ariaLabel={t('calendar.date')}
                        value={propDate}
                        onChange={setPropDate}
                      />
                      <TextField
                        form="time"
                        size="sm"
                        ariaLabel={t('calendar.time')}
                        value={propStart}
                        onChange={setPropStart}
                      />
                      <NumberField
                        ariaLabel={t('calendar.duration')}
                        min={5}
                        max={1440}
                        value={propDuration}
                        onChange={(raw) => setPropDuration(Math.max(5, Math.round(raw ?? 60)))}
                      />
                    </div>
                    <TextField
                      form="multiline"
                      size="sm"
                      ariaLabel={t('calendar.conflictProposeNote')}
                      value={propNote}
                      onChange={setPropNote}
                      placeholder={t('calendar.conflictProposeNote')}
                      rows={2}
                    />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => sendProposal(c)} className="flex-1 text-xs font-bold">
                        {t('calendar.conflictProposeSend')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setProposeFor(null)}
                        className="text-fg-muted text-xs font-bold"
                      >
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </motion.div>
    </motion.div>
  );
}

// ── 1190 — Kind-Modus: ProposalFormModal + ProposalsInboxModal ───────────────

interface ProposalFormModalProps {
  defaultDate: string;
  defaultStartTime?: string;
  outbox: ProposalOutboxEntry[];
  onSubmit: (draft: {
    title: string;
    date: string;
    startTime: string;
    duration: CalendarEvent["duration"];
    customDurationMinutes?: number;
    note?: string;
  }) => void;
  onClose: () => void;
}

function ProposalFormModal({ defaultDate, defaultStartTime, outbox, onSubmit, onClose }: ProposalFormModalProps) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState(defaultStartTime ?? "09:00");
  const [duration, setDuration] = useState<CalendarEvent["duration"]>("1h");
  const [note, setNote] = useState("");
  const canSubmit = title.trim().length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(startTime);
  const recent = outbox.slice(-3).reverse();

  const submit = () => {
    if (!canSubmit) return;
    onSubmit({
      title: title.trim(),
      date,
      startTime,
      duration,
      note: note.trim() || undefined,
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className={`inset-visible z-50 ${OVERLAY_BG} flex items-end sm:items-center justify-center p-0 sm:p-4`}
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        className="w-full sm:max-w-md bg-background border border-icon-pink/30 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`${SCREEN_EDGE} py-4 flex items-center justify-between bg-icon-pink-soft border-b border-icon-pink/30`}>
          <h2 className="text-base font-bold text-icon-pink">{t('calendar.proposal.title')}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close')} className="text-icon-pink hover:text-fg">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className={`${SCREEN_EDGE} py-4 space-y-3`}>
          <TextField
            label={t('calendar.proposal.fieldTitle')}
            value={title}
            onChange={setTitle}
            placeholder={t('calendar.proposal.placeholderTitle')}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              form="date"
              label={t('calendar.proposal.fieldDate')}
              value={date}
              onChange={setDate}
            />
            <TextField
              form="time"
              label={t('calendar.proposal.fieldStartTime')}
              value={startTime}
              onChange={setStartTime}
            />
          </div>
          <div>
            <span className="text-xs font-medium text-fg-muted">{t('calendar.proposal.fieldDuration')}</span>
            <ChoicePills<CalendarEvent["duration"]>
              className="mt-1"
              options={(["30min", "1h", "2h", "allday"] as const).map((d) => ({
                value: d,
                label: t(`calendar.proposal.duration.${d}`),
              }))}
              value={duration}
              onChange={setDuration}
              ariaLabel={t('calendar.proposal.fieldDuration')}
            />
          </div>
          <TextField
            form="multiline"
            label={t('calendar.proposal.fieldNote')}
            value={note}
            onChange={setNote}
            placeholder={t('calendar.proposal.placeholderNote')}
            rows={2}
          />
          {recent.length > 0 && (
            <div className="pt-2 border-t border-line">
              <div className="text-[11px] font-medium text-fg-muted mb-1.5">{t('calendar.proposal.recentLabel')}</div>
              <div className="space-y-1">
                {recent.map((entry) => (
                  <div key={entry.proposalId} className="flex items-center gap-2 text-xs text-fg-muted">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        entry.status === 'pending' ? 'bg-warning'
                        : entry.status === 'approved' ? 'bg-accent'
                        : 'bg-danger'
                      }`}
                      title={t(`calendar.proposal.status.${entry.status}`)}
                    />
                    <span className="truncate flex-1">
                      {entry.date} {entry.startTime} — {entry.title}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className={`${SCREEN_EDGE} py-3 bg-background border-t border-line flex gap-2 justify-end`}>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" onClick={submit} disabled={!canSubmit}>
            {t('calendar.proposal.send')}
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}

interface ProposalsInboxModalProps {
  inbox: ProposalInboxEntry[];
  onApprove: (entry: ProposalInboxEntry) => void;
  onDecline: (entry: ProposalInboxEntry, note?: string) => void;
  onClose: () => void;
}

function ProposalsInboxModal({ inbox, onApprove, onDecline, onClose }: ProposalsInboxModalProps) {
  const { t } = useTranslation();
  const [declineFor, setDeclineFor] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState("");

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className={`inset-visible z-50 ${OVERLAY_BG} flex items-end sm:items-center justify-center p-0 sm:p-4`}
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-background border border-icon-pink/30 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`${SCREEN_EDGE} py-4 flex items-center justify-between bg-icon-pink-soft border-b border-icon-pink/30`}>
          <h2 className="text-base font-bold text-icon-pink">{t('calendar.proposal.inboxTitle')}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close')} className="text-icon-pink hover:text-fg">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className={`${SCREEN_EDGE} py-4 space-y-3 overflow-y-auto`}>
          {inbox.length === 0 ? (
            <p className="text-sm text-fg-muted text-center py-6">{t('calendar.proposal.inboxEmpty')}</p>
          ) : inbox.map((entry) => {
            const isDeclining = declineFor === entry.proposalId;
            return (
              <div key={entry.proposalId} className="rounded-xl bg-surface border border-line p-3 space-y-2">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-sm font-bold text-fg truncate">{entry.title}</h3>
                  <span className="text-[11px] text-fg-muted shrink-0">{entry.date} {entry.startTime}</span>
                </div>
                <div className="text-xs text-fg-muted">
                  {t('calendar.proposal.fromChild', { name: entry.childName || getChildDisplayName(entry.childDeviceId) })}
                </div>
                {entry.note && (
                  <p className="text-xs text-fg-muted bg-background rounded-lg p-2 border border-line">{entry.note}</p>
                )}
                {!isDeclining ? (
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={() => onApprove(entry)} className="flex-1 text-xs font-bold">
                      <Check size={14} aria-hidden="true" />
                      {t('calendar.proposal.approve')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => { setDeclineFor(entry.proposalId); setDeclineNote(""); }}
                      className="flex-1 text-xs font-bold"
                    >
                      <XCircle size={14} aria-hidden="true" />
                      {t('calendar.proposal.decline')}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2 pt-1 border-t border-line">
                    <TextField
                      form="multiline"
                      size="sm"
                      ariaLabel={t('calendar.proposal.declinePlaceholder')}
                      value={declineNote}
                      onChange={setDeclineNote}
                      placeholder={t('calendar.proposal.declinePlaceholder')}
                      rows={2}
                    />
                    <div className="flex gap-2">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => { onDecline(entry, declineNote.trim() || undefined); setDeclineFor(null); }}
                        className="flex-1 text-xs font-bold"
                      >
                        {t('calendar.proposal.declineConfirm')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setDeclineFor(null)}
                        className="text-fg-muted text-xs font-bold"
                      >
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </motion.div>
    </motion.div>
  );
}
